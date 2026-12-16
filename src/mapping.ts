// Pure functions (no Worker or SDK imports) so they can be unit-tested with plain Node.

import { PROPS } from "./env.ts";

type AnyProp = { type?: string; [k: string]: any } | undefined;
type Props = Record<string, AnyProp>;

export function propText(prop: AnyProp): string {
  if (!prop) return "";
  switch (prop.type) {
    case "title":
    case "rich_text":
      return (prop[prop.type] ?? []).map((p: any) => p.plain_text ?? "").join("");
    case "select":
      return prop.select?.name ?? "";
    case "status":
      return prop.status?.name ?? "";
    case "date":
      return prop.date?.start ?? "";
    default:
      return "";
  }
}

export function propChecked(prop: AnyProp): boolean {
  return prop?.type === "checkbox" ? Boolean(prop.checkbox) : false;
}

export function propNumber(prop: AnyProp): number | null {
  return prop?.type === "number" && typeof prop.number === "number" ? prop.number : null;
}

/** The page title, whatever the title property is called ("Name", "Session", "Workout"…). */
export function pageTitle(props: Props): string {
  return propText(Object.values(props).find((p) => p?.type === "title"));
}

/** First of `names` that exists with the given type. */
function firstOfType(props: Props, names: readonly string[], type: string): AnyProp {
  for (const n of names) if (props[n]?.type === type) return props[n];
  return undefined;
}

/** Notion sport names → Intervals.icu activity types. Anything else is passed through. */
const SPORT_TYPES: Record<string, string> = {
  bike: "Ride",
  ride: "Ride",
  cycling: "Ride",
  "virtual ride": "VirtualRide",
  run: "Run",
  running: "Run",
  swim: "Swim",
  swimming: "Swim",
  "open water": "OpenWaterSwim",
  strength: "WeightTraining",
  gym: "WeightTraining",
  brick: "Ride",
};

export function sportToType(sport: string): string {
  const key = sport.trim().toLowerCase();
  return SPORT_TYPES[key] ?? (sport.trim() || "Ride");
}

export interface IntervalsEvent {
  category: "WORKOUT";
  start_date_local: string;
  type: string;
  name: string;
  description: string;
  external_id: string;
  /** Planned duration in seconds; only sent when there are no structured steps. */
  moving_time?: number;
}

export interface PageLike {
  id: string;
  in_trash?: boolean;
  archived?: boolean;
  properties: Props;
}

/** What a session inherits from its linked library workout. */
export interface LibraryWorkout {
  name: string;
  sport: string;
  steps: string;
  durationMin: number | null;
}

export function libraryWorkout(page: PageLike): LibraryWorkout {
  const p = page.properties ?? {};
  return {
    name: pageTitle(p),
    sport: propText(p[PROPS.sport]),
    steps: propText(firstOfType(p, PROPS.steps, "rich_text")),
    durationMin: propNumber(firstOfType(p, PROPS.duration, "number")),
  };
}

/** Id of the library workout a session links to, if any. */
export function linkedWorkoutId(page: PageLike): string | null {
  const rel = page.properties?.[PROPS.workoutLink];
  return rel?.type === "relation" ? (rel.relation?.[0]?.id ?? null) : null;
}

/** A brick's run half is a second Intervals.icu event with its own external_id. */
export const brickRunId = (pageId: string) => `${pageId}-run`;
/** Every event id a page can own, for removal. */
export const allEventIds = (pageId: string) => [pageId, brickRunId(pageId)];

export type MapResult =
  | { action: "upsert"; events: IntervalsEvent[]; removeIds: string[] }
  | { action: "remove"; reason: string }
  | { action: "skip"; reason: string };

/**
 * Session notes go before the steps. Intervals.icu reads lines starting with "- " as steps,
 * so bullets in notes are turned into "• " to keep them as plain text.
 */
function describe(steps: string, notes: string): string {
  const safeNotes = notes
    .split("\n")
    .map((l) => l.replace(/^(\s*)-\s+/, "$1• "))
    .join("\n")
    .trim();
  return [safeNotes, steps.trim()].filter(Boolean).join("\n\n");
}

/** Split brick steps at a line that only says "Run" (the bike part may start with "Bike"). */
export function splitBrickSteps(steps: string): { bike: string; run: string } {
  const m = steps.match(/^[ \t]*run[ \t]*:?[ \t]*$/im);
  if (!m || m.index === undefined) return { bike: steps.trim(), run: "" };
  return { bike: steps.slice(0, m.index).trim(), run: steps.slice(m.index + m[0].length).trim() };
}

const seconds = (min: number | null) => (min && min > 0 ? { moving_time: Math.round(min * 60) } : {});

/**
 * Decide what to do with a workout page:
 *  - Sync ticked + has date  → upsert into Intervals.icu
 *  - Sync unticked / trashed → remove from Intervals.icu (no-op if never synced)
 * Steps come from the session, else its linked library workout. With no steps the event is a
 * timed workout using the planned duration. Bricks become a ride and a run.
 */
export function pageToAction(page: PageLike, library: LibraryWorkout | null = null): MapResult {
  if (page.in_trash || page.archived) return { action: "remove", reason: "page deleted" };

  const p = page.properties ?? {};
  if (!(PROPS.sync in p)) return { action: "skip", reason: `no "${PROPS.sync}" checkbox` };
  if (!propChecked(p[PROPS.sync])) return { action: "remove", reason: "sync unticked" };

  const date = propText(p[PROPS.date]);
  if (!date) return { action: "skip", reason: "no date set" };

  // Intervals.icu wants a local datetime without timezone: YYYY-MM-DDTHH:MM:SS
  const start = date.includes("T") ? date.slice(0, 19) : `${date}T00:00:00`;

  const name = pageTitle(p) || library?.name || "Workout";
  const sport = propText(p[PROPS.sport]) || library?.sport || "";
  const steps = propText(firstOfType(p, PROPS.steps, "rich_text")) || library?.steps || "";
  const durationMin = propNumber(firstOfType(p, PROPS.duration, "number")) ?? library?.durationMin ?? null;
  const notes = propText(p[PROPS.notes]);

  const event = (over: Partial<IntervalsEvent> & { steps: string; minutes: number | null }): IntervalsEvent => {
    const { steps: s, minutes, ...rest } = over;
    return {
      category: "WORKOUT",
      start_date_local: start,
      type: sportToType(sport),
      name,
      description: describe(s, notes),
      external_id: page.id,
      ...(s.trim() ? {} : seconds(minutes)),
      ...rest,
    };
  };

  if (sport.trim().toLowerCase() === "brick") {
    const { bike, run } = splitBrickSteps(steps);
    const runMin = propNumber(p[PROPS.brickRun]);
    if (run || runMin) {
      const bikeMin = durationMin !== null && runMin !== null ? durationMin - runMin : null;
      return {
        action: "upsert",
        events: [
          event({ steps: bike, minutes: bikeMin, type: "Ride", name: `${name} (bike)` }),
          event({ steps: run, minutes: runMin, type: "Run", name: `${name} (run)`, external_id: brickRunId(page.id) }),
        ],
        removeIds: [],
      };
    }
  }

  // If this page can be a brick, clear a run half left over from an earlier version of it.
  const removeIds = PROPS.brickRun in p ? [brickRunId(page.id)] : [];
  return { action: "upsert", events: [event({ steps, minutes: durationMin })], removeIds };
}

/** A database is a workout database if it has a date and the Sync checkbox. */
export function isWorkoutSchema(properties: Record<string, unknown> | undefined): boolean {
  return Boolean(properties && PROPS.date in properties && PROPS.sync in properties);
}

/** Accepts the page if its parent is the user's workout database / data source. */
export function isInWorkoutDb(
  parent: any,
  databaseId: string | null,
  dataSourceId: string | null,
): boolean {
  const norm = (s?: string | null) => (s ?? "").replace(/-/g, "");
  if (!parent) return false;
  if (databaseId && norm(parent.database_id) === norm(databaseId)) return true;
  if (dataSourceId && norm(parent.data_source_id) === norm(dataSourceId)) return true;
  return false;
}

/**
 * Accept a Notion id or a pasted Notion URL and return the 32-char id (no dashes).
 * Query strings are dropped first, because `?v=` holds a view id that looks the same.
 */
export function extractNotionId(input: string): string | null {
  const s = input.trim().split(/[?#]/)[0];
  const uuid = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuid) return uuid[0].replace(/-/g, "").toLowerCase();
  const tail = s.match(/([0-9a-f]{32})\/?$/i);
  return tail ? tail[1].toLowerCase() : null;
}
