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

/** How many library workouts a session links to. Only the first is used. */
export function linkedWorkoutCount(page: PageLike): number {
  const rel = page.properties?.[PROPS.workoutLink];
  return rel?.type === "relation" ? (rel.relation?.length ?? 0) : 0;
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

/** A duration or distance at the start of a step: 10m, 30s, 1h30m, 1.5km, 400mtr, 10', 30". */
const DURATION = /^\d+(?:\.\d+)?(?:h|m|s|min|sec|km|mtr|mi|yd|yrd|'|")(?=$|[\s\d])/i;
/** A duration or distance anywhere in a line, for steps with a cue first: "Spin-up 30s 55%". */
const HAS_DURATION = /(?:^|\s)\d+(?:\.\d+)?(?:h|m|s|min|sec|km|mtr|mi|yd|yrd|'|")(?=$|[\s\d,])/i;
/** Bullet markers Notion stores in a text cell (it turns a typed "- " into "•"), plus "-" and "*". */
const BULLET = /^[•◦▪‣·*\-–]\s*/;
/** "4x 4m Z4, 2m Z1": a repeat with its steps on one line. */
const REPEAT = /^(\d+)\s*x\s+(.+)$/i;

/**
 * Split on commas into steps. A part without a duration belongs to the step before it, so a
 * cue like "5m Z2 easy, relaxed" stays one step.
 */
function commaSteps(line: string): string[] {
  const steps: string[] = [];
  for (const part of line.split(",").map((p) => p.trim())) {
    if (!part) continue;
    if (HAS_DURATION.test(part) || steps.length === 0) steps.push(part);
    else steps[steps.length - 1] += `, ${part}`;
  }
  return steps;
}

/**
 * Turn the Steps text people write in Notion into Intervals.icu workout text:
 *  - bullets (Notion's "•" too) become "- "
 *  - a line starting with a duration is a step; so is a bulleted line with a duration anywhere
 *    ("- Spin-up 30s 55%"); commas separate steps ("10m Z2, 5m Z3")
 *  - "4x 4m Z4, 2m Z1" becomes a "4x" block
 *  - any other line ("Warm Up", "Main set 4x", "Run") is a header, unchanged
 * Blank lines are added before headers and around one-line repeats, so Intervals.icu doesn't
 * fold the next step into a repeat. Text already in Intervals.icu format comes out the same.
 */
export function parseSteps(text: string): string {
  type Kind = "blank" | "step" | "repeatStep" | "header";
  const out: string[] = [];
  let prev = "blank" as Kind; // "as": emit() changes it, which TS narrowing can't see
  const emit = (line: string, kind: Kind) => {
    out.push(line);
    prev = kind;
  };
  const gap = () => prev !== "blank" && emit("", "blank");

  for (const raw of text.split("\n")) {
    const bulleted = BULLET.test(raw.trim());
    const line = raw.trim().replace(BULLET, "").trim();
    if (!line) {
      gap();
      continue;
    }
    const repeat = line.match(REPEAT);
    if (repeat && DURATION.test(repeat[2].trim())) {
      gap();
      emit(`${repeat[1]}x`, "header");
      for (const s of commaSteps(repeat[2])) emit(`- ${s}`, "repeatStep");
      gap();
    } else if (DURATION.test(line) || (bulleted && HAS_DURATION.test(line))) {
      if (prev === "repeatStep") gap();
      for (const s of commaSteps(line)) emit(`- ${s}`, "step");
    } else {
      if (prev === "step" || prev === "repeatStep") gap();
      emit(line, "header");
    }
  }
  return out.join("\n").trim();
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
  const steps = parseSteps(propText(firstOfType(p, PROPS.steps, "rich_text")) || library?.steps || "");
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
