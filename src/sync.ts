// Sync core shared by the hosted (index.ts) and self-hosted (selfhost.ts) Workers.
// Knows nothing about D1 or OAuth: callers describe a connection as a SyncTarget.

import { APIErrorCode, isNotionClientError, type Client } from "@notionhq/client";
import { deleteWorkouts, IntervalsAuthError, upsertWorkouts } from "./intervals.ts";
import {
  allEventIds,
  isWorkoutSchema,
  libraryWorkout,
  linkedWorkoutCount,
  linkedWorkoutId,
  pageToAction,
  propChecked,
  type LibraryWorkout,
} from "./mapping.ts";
import { PROPS } from "./env.ts";
import { isUnderScope, writeStatus } from "./notion.ts";

export interface NotionEvent {
  id: string;
  timestamp: string;
  workspace_id: string;
  type: string;
  authors?: { id: string; type: string }[];
  entity?: { id: string; type: string };
  data?: { parent?: { id: string; type: string } };
}

/** One Notion connection's Sessions tables ↔ one Intervals.icu calendar. */
export interface SyncTarget {
  /** For logs only. */
  label: string;
  /** Our integration's bot user id. Events authored only by it are ignored. */
  botId: string;
  /**
   * Only sync Sessions tables inside this database, data source or page (e.g. Seasons), or that
   * table itself. null: any table with Date + Sync that the connection can see.
   */
  scopeId: string | null;
  /** Authorization header for Intervals.icu, or null if not connected. */
  intervalsAuth(): Promise<string | null>;
  /** Run fn with an authenticated Notion client. */
  withNotion<T>(fn: (notion: Client) => Promise<T>): Promise<T>;
  /** Called when Intervals.icu rejects the credentials. Returns the text for "Sync status". */
  onIntervalsAuthError(): Promise<string>;
}

const PAGE_EVENTS = new Set([
  "page.created",
  "page.properties_updated",
  "page.undeleted",
  "page.moved",
  "page.deleted",
]);

export function isPageEvent(event: NotionEvent): boolean {
  return PAGE_EVENTS.has(event.type) && event.entity?.type === "page";
}

/**
 * Changes made by our own bots (e.g. writing "Sync status") must not trigger another sync.
 * Pass every bot id of ours that can see the page: with one id per user, two users sharing a
 * database would answer each other's status writes forever.
 */
export function authoredOnlyBy(event: NotionEvent, botIds: ReadonlySet<string>): boolean {
  const authors = event.authors ?? [];
  return authors.length > 0 && authors.every((a) => a.type === "bot" && botIds.has(a.id));
}

function stamp(): string {
  return new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

/** Apply one webhook event to one target. Never throws: failures are logged. */
export async function syncPage(target: SyncTarget, event: NotionEvent): Promise<void> {
  if (!isPageEvent(event) || authoredOnlyBy(event, new Set([target.botId]))) return;
  try {
    await run(target, event);
  } catch (err) {
    console.error("sync failed", { target: target.label, page: event.entity?.id, err: String(err) });
  }
}

async function run(target: SyncTarget, event: NotionEvent): Promise<void> {
  const pageId = event.entity!.id;
  const auth = await target.intervalsAuth();
  if (!auth) return;

  // Deleted pages can't be fetched; remove the workout (a no-op if we never created it).
  if (event.type === "page.deleted") {
    await deleteWorkouts(auth, allEventIds(pageId)).catch((e) => intervalsErrorMessage(target, e));
    return;
  }

  await target.withNotion(async (notion) => {
    const page = await retrieveIfShared(notion, pageId);
    if (!page) return;
    // A Sessions table is any table with Date + Sync (page properties mirror the table's).
    // That keeps Plan, Workouts and Seasons rows out, and picks up each new season by itself.
    if (!isWorkoutSchema(page.properties)) return;
    if (!(await isUnderScope(notion, target.botId, page.parent, target.scopeId))) return;

    // Only follow the link to the library when we're actually going to upsert.
    const libId = propChecked(page.properties?.[PROPS.sync]) ? linkedWorkoutId(page) : null;
    const libPage = libId ? await retrieveIfShared(notion, libId) : null;
    const library: LibraryWorkout | null = libPage ? libraryWorkout(libPage) : null;

    const result = pageToAction(page, library);
    try {
      if (result.action === "upsert") {
        await upsertWorkouts(auth, result.events);
        if (result.removeIds.length) await deleteWorkouts(auth, result.removeIds);
        const what = result.events.length > 1 ? " (ride + run)" : "";
        const extra = libId && linkedWorkoutCount(page) > 1 ? " · ⚠ more than one workout linked, used the first" : "";
        await writeStatus(notion, pageId, `✓ On Intervals.icu${what} · ${stamp()}${extra}`);
      } else if (result.action === "remove") {
        await deleteWorkouts(auth, allEventIds(pageId));
        if (result.reason === "sync unticked") await writeStatus(notion, pageId, "Not synced");
      } else {
        await writeStatus(notion, pageId, `Not synced: ${result.reason}`);
      }
    } catch (err) {
      await writeStatus(notion, pageId, `⚠ ${await intervalsErrorMessage(target, err)}`);
    }
  });
}

/** Fetch a page, or null if it isn't shared with this connection. */
async function retrieveIfShared(notion: Client, pageId: string): Promise<any | null> {
  try {
    return await notion.pages.retrieve({ page_id: pageId });
  } catch (err) {
    if (isNotionClientError(err) && err.code === APIErrorCode.ObjectNotFound) return null;
    throw err;
  }
}

async function intervalsErrorMessage(target: SyncTarget, err: unknown): Promise<string> {
  if (err instanceof IntervalsAuthError) return target.onIntervalsAuthError();
  console.error("intervals error", String(err));
  return `Intervals.icu error, will retry on next edit (${String(err).slice(0, 200)})`;
}
