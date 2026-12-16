import type { Env } from "./env.ts";
import type { IntervalsEvent } from "./mapping.ts";

const API = "https://intervals.icu/api/v1";

export class IntervalsAuthError extends Error {}

/** Authorization header for an OAuth access token (hosted version). */
export const bearerAuth = (token: string) => `Bearer ${token}`;

/** Authorization header for a personal API key (self-hosted): Basic auth, username "API_KEY". */
export const apiKeyAuth = (key: string) => `Basic ${btoa(`API_KEY:${key}`)}`;

export function intervalsAuthorizeUrl(env: Env, state: string): string {
  const u = new URL("https://intervals.icu/oauth/authorize");
  u.searchParams.set("client_id", env.INTERVALS_CLIENT_ID);
  u.searchParams.set("redirect_uri", `${env.APP_URL}/oauth/intervals/callback`);
  u.searchParams.set("scope", "CALENDAR:WRITE");
  u.searchParams.set("state", state);
  return u.toString();
}

/** Exchange the code (must happen within ~2 minutes of the redirect). */
export async function exchangeIntervalsCode(env: Env, code: string) {
  const res = await fetch("https://intervals.icu/api/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.INTERVALS_CLIENT_ID,
      client_secret: env.INTERVALS_CLIENT_SECRET,
      code,
    }),
  });
  if (!res.ok) throw new Error(`Intervals.icu token exchange failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as {
    access_token: string;
    scope: string;
    athlete: { id: string; name?: string };
  };
}

/** `auth` is a full Authorization header value: see bearerAuth / apiKeyAuth. */
async function call(auth: string, method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 || res.status === 403) {
    throw new IntervalsAuthError(`Intervals.icu rejected the credentials (${res.status})`);
  }
  if (!res.ok) throw new Error(`Intervals.icu ${method} ${path} failed: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Create or update planned workouts, matched on external_id (derived from the Notion page id). */
export async function upsertWorkouts(auth: string, events: IntervalsEvent[]): Promise<{ id: number }[]> {
  return call(auth, "POST", "/athlete/0/events/bulk?upsert=true", events);
}

/** Remove workouts by external_id. Ids that don't exist are ignored. */
export async function deleteWorkouts(auth: string, externalIds: string[]): Promise<void> {
  await call(
    auth,
    "PUT",
    "/athlete/0/events/bulk-delete",
    externalIds.map((external_id) => ({ external_id })),
  );
}

/** Cheap authenticated call, used by the self-hosted health check. */
export async function checkIntervals(auth: string): Promise<void> {
  await call(auth, "GET", "/athlete/0");
}

export async function revokeIntervals(token: string): Promise<void> {
  await fetch(`${API}/disconnect-app`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
}
