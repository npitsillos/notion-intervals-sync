// Sync core shared by the hosted (index.ts) and self-hosted (selfhost.ts) Workers.
// Knows nothing about D1 or OAuth: callers describe a connection as a SyncTarget.

import { APIErrorCode, isNotionClientError, type Client } from "@notionhq/client";
import { deleteWorkout, IntervalsAuthError, upsertWorkout } from "./intervals.ts";
import { isInWorkoutDb, pageToAction } from "./mapping.ts";
import { writeStatus } from "./notion.ts";

export interface NotionEvent {
  id: string;
  timestamp: string;
  workspace_id: string;
  type: string;
  authors?: { id: string; type: string }[];
  entity?: { id: string; type: string };
  data?: { parent?: { id: string; type: string } };
}

/** One Notion workout database ↔ one Intervals.icu calendar. */
export interface SyncTarget {
  /** For logs only. */
  label: string;
  /** Our integration's bot user id. Events authored only by it are ignored. */
  botId: string;
  databaseId: string | null;
  dataSourceId: string | null;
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
    await deleteWorkout(auth, pageId).catch((e) => intervalsErrorMessage(target, e));
    return;
  }

  await target.withNotion(async (notion) => {
    let page: any;
    try {
      page = await notion.pages.retrieve({ page_id: pageId });
    } catch (err) {
      // Page not shared with this connection: not ours.
      if (isNotionClientError(err) && err.code === APIErrorCode.ObjectNotFound) return;
      throw err;
    }

    if (!isInWorkoutDb(page.parent, target.databaseId, target.dataSourceId)) return;

    const result = pageToAction(page);
    try {
      if (result.action === "upsert") {
        await upsertWorkout(auth, result.event);
        await writeStatus(notion, pageId, `✓ On Intervals.icu · ${stamp()}`);
      } else if (result.action === "remove") {
        await deleteWorkout(auth, pageId);
        if (result.reason === "sync unticked") await writeStatus(notion, pageId, "Not synced");
      } else {
        await writeStatus(notion, pageId, `Not synced: ${result.reason}`);
      }
    } catch (err) {
      await writeStatus(notion, pageId, `⚠ ${await intervalsErrorMessage(target, err)}`);
    }
  });
}

async function intervalsErrorMessage(target: SyncTarget, err: unknown): Promise<string> {
  if (err instanceof IntervalsAuthError) return target.onIntervalsAuthError();
  console.error("intervals error", String(err));
  return `Intervals.icu error, will retry on next edit (${String(err).slice(0, 200)})`;
}
