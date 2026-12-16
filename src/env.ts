export interface Env {
  DB: D1Database;

  APP_URL: string;
  SUPPORT_URL: string;
  /** Public Notion link of the Season Planner template (Share → Publish → allow duplicate). Optional. */
  TEMPLATE_URL?: string;

  NOTION_CLIENT_ID: string;
  NOTION_CLIENT_SECRET: string;
  NOTION_WEBHOOK_TOKEN: string;

  INTERVALS_CLIENT_ID: string;
  INTERVALS_CLIENT_SECRET: string;

  ENCRYPTION_KEY: string;
  SESSION_SECRET: string;
}

/**
 * Property names in the workout database. Two template shapes are supported:
 *  - simple: one database, the workout text in a "Workout" text property
 *  - full: Plan / Sessions / Workouts, where Sessions links to a Workouts library via a
 *    "Workout" relation and the workout text lives in "Steps" (on the session or the library)
 * The title property is found by type, whatever it is called.
 */
export const PROPS = {
  date: "Date",
  sport: "Sport",
  /** Workout text: the first of these that is a text property. */
  steps: ["Steps", "Workout"],
  /** Relation from a session to its library workout. */
  workoutLink: "Workout",
  /** Planned duration in minutes: the first of these that is a number. */
  duration: ["Planned Duration (min)", "Duration (min)"],
  brickRun: "Brick Run (min)",
  notes: "Notes",
  sync: "Sync",
  status: "Sync status",
} as const;
