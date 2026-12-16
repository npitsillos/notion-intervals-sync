import { APIErrorCode, Client, isNotionClientError } from "@notionhq/client";
import { getUser, notionRefreshToken, notionToken, saveNotionTokens, type UserRow } from "./db.ts";
import { PROPS, type Env } from "./env.ts";
import { isWorkoutSchema, pageTitle } from "./mapping.ts";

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

/** Notion ids compare equal with or without dashes, in any case. */
const norm = (id: string | null | undefined) => (id ?? "").replace(/-/g, "").toLowerCase();

/**
 * What to remember for a new hosted connection. scopeId limits syncing to Sessions tables inside
 * the template copy the user duplicated during OAuth (null: any Sessions table they shared).
 * dataSourceId is just one Sessions table we could see, so the account page can say "found".
 */
export async function findSessions(
  accessToken: string,
  duplicatedTemplateId: string | null | undefined,
): Promise<{ scopeId: string | null; dataSourceId: string | null }> {
  const notion = new Client({ auth: accessToken });
  const scopeId = duplicatedTemplateId ?? null;
  const [first] = await sessionsTables(notion, scopeId, `connect:${accessToken.slice(-8)}`, 1);
  return { scopeId, dataSourceId: first?.id ?? null };
}

/**
 * Sessions tables this connection can see (data sources with Date + Sync), inside scopeId if set.
 * Notion search is eventually consistent: a table shared seconds ago may be missing.
 */
export async function sessionsTables(
  notion: Client,
  scopeId: string | null,
  cacheKey: string,
  limit = 20,
): Promise<{ id: string; label: string }[]> {
  const found: any = await notion.search({
    filter: { property: "object", value: "data_source" },
    page_size: 100,
  } as any);
  const out: { id: string; label: string }[] = [];
  for (const ds of found.results ?? []) {
    if (out.length >= limit) break;
    if (!isWorkoutSchema(ds.properties)) continue;
    const parent = { type: "data_source_id", data_source_id: ds.id, database_id: ds.parent?.database_id };
    if (!(await isUnderScope(notion, cacheKey, parent, scopeId))) continue;
    out.push({ id: ds.id, label: await tableLabel(notion, ds) });
  }
  return out;
}

/** "Season page › Sessions", so tables that are all called Sessions can be told apart. */
async function tableLabel(notion: Client, ds: any): Promise<string> {
  const name = (ds.title ?? []).map((t: any) => t.plain_text ?? "").join("") || "Untitled";
  try {
    const db: any = await notion.databases.retrieve({ database_id: ds.parent.database_id });
    if (db.parent?.type !== "page_id") return name;
    const page: any = await notion.pages.retrieve({ page_id: db.parent.page_id });
    const title = pageTitle(page.properties ?? {});
    return title ? `${title} › ${name}` : name;
  } catch {
    return name;
  }
}

// Where a table sits rarely changes, so remember the answer for a while. Keyed per connection:
// two connections can see different parts of the same workspace.
const scopeCache = new Map<string, { at: number; ok: Promise<boolean> }>();
const SCOPE_TTL_MS = 10 * 60_000;

/**
 * Is a page with this parent inside scopeId (a database, data source or page, at any depth)?
 * Always true without a scope. Walks up the parents: Sessions table → season page → Seasons…
 */
export function isUnderScope(notion: Client, cacheKey: string, parent: any, scopeId: string | null): Promise<boolean> {
  if (!scopeId) return Promise.resolve(true);
  const table = norm(parent?.data_source_id ?? parent?.database_id);
  if (!table) return Promise.resolve(false); // not a database row
  const key = `${cacheKey}:${table}:${norm(scopeId)}`;
  const hit = scopeCache.get(key);
  if (hit && Date.now() - hit.at < SCOPE_TTL_MS) return hit.ok;
  const ok = walkUp(notion, parent, norm(scopeId));
  scopeCache.set(key, { at: Date.now(), ok });
  ok.catch(() => scopeCache.delete(key)); // don't cache failures
  return ok;
}

async function walkUp(notion: Client, parent: any, scope: string): Promise<boolean> {
  for (let hop = 0; parent && hop < 12; hop++) {
    const ids = [parent.data_source_id, parent.database_id, parent.page_id, parent.block_id].map(norm);
    if (ids.includes(scope)) return true;
    try {
      parent = await parentOf(notion, parent);
    } catch (err) {
      // Above what's shared with us: the scope can't be up there.
      if (
        isNotionClientError(err) &&
        [APIErrorCode.ObjectNotFound, APIErrorCode.RestrictedResource].includes(err.code as any)
      ) {
        return false;
      }
      throw err;
    }
  }
  return false;
}

async function parentOf(notion: Client, p: any): Promise<any> {
  switch (p.type) {
    case "data_source_id":
      // A row's parent names its database too, which saves a call.
      if (p.database_id) return ((await notion.databases.retrieve({ database_id: p.database_id })) as any).parent;
      return ((await notion.dataSources.retrieve({ data_source_id: p.data_source_id })) as any).parent;
    case "database_id":
      return ((await notion.databases.retrieve({ database_id: p.database_id })) as any).parent;
    case "page_id":
      return ((await notion.pages.retrieve({ page_id: p.page_id })) as any).parent;
    case "block_id":
      return ((await notion.blocks.retrieve({ block_id: p.block_id })) as any).parent;
    default:
      return null; // workspace: the top
  }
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
