import { APIErrorCode, Client, isNotionClientError } from "@notionhq/client";
import { getUser, notionRefreshToken, notionToken, saveNotionTokens, type UserRow } from "./db.ts";
import { PROPS, type Env } from "./env.ts";
import { isWorkoutSchema } from "./mapping.ts";

export function notionAuthorizeUrl(env: Env, state: string): string {
  const u = new URL("https://api.notion.com/v1/oauth/authorize");
  u.searchParams.set("client_id", env.NOTION_CLIENT_ID);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("owner", "user");
  u.searchParams.set("redirect_uri", `${env.APP_URL}/oauth/notion/callback`);
  u.searchParams.set("state", state);
  return u.toString();
}

export async function exchangeNotionCode(env: Env, code: string) {
  const anon = new Client();
  const res = await anon.oauth.token({
    client_id: env.NOTION_CLIENT_ID,
    client_secret: env.NOTION_CLIENT_SECRET,
    grant_type: "authorization_code",
    code,
    redirect_uri: `${env.APP_URL}/oauth/notion/callback`,
  });
  return res as {
    access_token: string;
    refresh_token?: string | null;
    bot_id: string;
    workspace_id: string;
    workspace_name: string | null;
    duplicated_template_id?: string | null;
  };
}

/**
 * Find the workout database. Preferred: the copy of our template the user duplicated during
 * OAuth. The full template holds several databases (Plan, Sessions, Workouts), so pick the one
 * whose schema is a workout database, not the first. Fallback: any shared data source that is.
 */
export async function findWorkoutDatabase(
  accessToken: string,
  duplicatedTemplateId: string | null | undefined,
): Promise<{ databaseId: string | null; dataSourceId: string | null }> {
  const notion = new Client({ auth: accessToken });

  if (duplicatedTemplateId) {
    const children: any = await notion.blocks.children.list({ block_id: duplicatedTemplateId, page_size: 100 });
    for (const block of children.results.filter((b: any) => b.type === "child_database")) {
      const found = await workoutDataSource(notion, block.id);
      if (found) return { databaseId: block.id, dataSourceId: found };
    }
  }

  const found: any = await notion.search({
    filter: { property: "object", value: "data_source" },
    page_size: 50,
  } as any);
  for (const ds of found.results ?? []) {
    if (isWorkoutSchema(ds.properties)) {
      return { databaseId: ds.parent?.database_id ?? null, dataSourceId: ds.id };
    }
  }
  return { databaseId: null, dataSourceId: null };
}

/** The id of this database's data source that has the workout properties, if any. */
export async function workoutDataSource(notion: Client, databaseId: string): Promise<string | null> {
  const db: any = await notion.databases.retrieve({ database_id: databaseId });
  for (const { id } of db.data_sources ?? []) {
    const ds: any = await notion.dataSources.retrieve({ data_source_id: id });
    if (isWorkoutSchema(ds.properties)) return id;
  }
  return null;
}

/** Run fn with a Notion client for this user, getting a fresh access token once if it was rejected. */
export async function withNotion<T>(env: Env, user: UserRow, fn: (n: Client) => Promise<T>): Promise<T> {
  const token = await notionToken(env, user);
  try {
    return await fn(new Client({ auth: token }));
  } catch (err) {
    if (!(isNotionClientError(err) && err.code === APIErrorCode.Unauthorized)) throw err;
    const fresh = await freshNotionToken(env, user.id, token);
    if (!fresh) throw err;
    return fn(new Client({ auth: fresh }));
  }
}

/**
 * A working access token after `stale` was rejected. Webhook events run concurrently, so another
 * request may already have refreshed (and so invalidated the refresh token we hold): always check
 * the stored token before refreshing, and again if our refresh fails.
 */
async function freshNotionToken(env: Env, userId: string, stale: string): Promise<string | null> {
  const stored = async () => {
    const row = await getUser(env, userId);
    return row ? { row, access: await notionToken(env, row) } : null;
  };

  const current = await stored();
  if (!current) return null; // user disconnected meanwhile
  if (current.access !== stale) return current.access; // someone else already refreshed

  const refresh = await notionRefreshToken(env, current.row);
  if (!refresh) return null;
  try {
    const res: any = await new Client().oauth.token({
      client_id: env.NOTION_CLIENT_ID,
      client_secret: env.NOTION_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: refresh,
    });
    await saveNotionTokens(env, userId, res.access_token, res.refresh_token ?? refresh);
    return res.access_token;
  } catch (err) {
    // Lost the race between our two reads: use the token the winner saved.
    const after = await stored();
    if (after && after.access !== stale) return after.access;
    throw err;
  }
}

/** Write a short status line back to the page. Ignored if the property doesn't exist. */
export async function writeStatus(notion: Client, pageId: string, text: string) {
  try {
    await notion.pages.update({
      page_id: pageId,
      properties: { [PROPS.status]: { rich_text: [{ text: { content: text.slice(0, 1900) } }] } },
    } as any);
  } catch (err) {
    console.warn("writeStatus failed", pageId, String(err));
  }
}
