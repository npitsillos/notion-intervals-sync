export interface Env {
  DB: D1Database;

  APP_URL: string;
  SUPPORT_URL: string;

  NOTION_CLIENT_ID: string;
  NOTION_CLIENT_SECRET: string;
  NOTION_WEBHOOK_TOKEN: string;

  INTERVALS_CLIENT_ID: string;
  INTERVALS_CLIENT_SECRET: string;

  ENCRYPTION_KEY: string;
  SESSION_SECRET: string;
}

/** Names of the properties in the workout database (match the Notion template). */
export const PROPS = {
  name: "Name",
  date: "Date",
  sport: "Sport",
  workout: "Workout",
  sync: "Sync",
  status: "Sync status",
} as const;
