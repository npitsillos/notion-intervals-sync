// Pure functions (no Worker or SDK imports) so they can be unit-tested with plain Node.

import { PROPS } from "./env.ts";

type AnyProp = { type?: string; [k: string]: any } | undefined;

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
}

export interface PageLike {
  id: string;
  in_trash?: boolean;
  archived?: boolean;
  properties: Record<string, AnyProp>;
}

export type MapResult =
  | { action: "upsert"; event: IntervalsEvent }
  | { action: "remove"; reason: string }
  | { action: "skip"; reason: string };

/**
 * Decide what to do with a workout page:
 *  - Sync ticked + has date  → upsert into Intervals.icu
 *  - Sync unticked / trashed → remove from Intervals.icu (no-op if never synced)
 */
export function pageToAction(page: PageLike): MapResult {
  if (page.in_trash || page.archived) return { action: "remove", reason: "page deleted" };

  const p = page.properties ?? {};
  if (!(PROPS.sync in p)) return { action: "skip", reason: `no "${PROPS.sync}" checkbox` };
  if (!propChecked(p[PROPS.sync])) return { action: "remove", reason: "sync unticked" };

  const date = propText(p[PROPS.date]);
  if (!date) return { action: "skip", reason: "no date set" };

  // Intervals.icu wants a local datetime without timezone: YYYY-MM-DDTHH:MM:SS
  const start = date.includes("T") ? date.slice(0, 19) : `${date}T00:00:00`;

  return {
    action: "upsert",
    event: {
      category: "WORKOUT",
      start_date_local: start,
      type: sportToType(propText(p[PROPS.sport])),
      name: propText(p[PROPS.name]) || "Workout",
      description: propText(p[PROPS.workout]),
      external_id: page.id,
    },
  };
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
