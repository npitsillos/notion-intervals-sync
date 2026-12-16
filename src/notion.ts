import { APIErrorCode, Client, isNotionClientError } from "@notionhq/client";
import { notionRefreshToken, notionToken, saveNotionTokens, type UserRow } from "./db.ts";
import { PROPS, type Env } from "./env.ts";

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
 * Find the workout database. Preferred: the copy of our template the user duplicated
 * during OAuth. Fallback: any shared data source that has the Date + Workout + Sync properties.
 */
export async function findWorkoutDatabase(
  accessToken: string,
  duplicatedTemplateId: string | null | undefined,
): Promise<{ databaseId: string | null; dataSourceId: string | null }> {
  const notion = new Client({ auth: accessToken });

  if (duplicatedTemplateId) {
    const children: any = await notion.blocks.children.list({ block_id: duplicatedTemplateId, page_size: 100 });
    const dbBlock = children.results.find((b: any) => b.type === "child_database");
    if (dbBlock) {
      const db: any = await notion.databases.retrieve({ database_id: dbBlock.id });
      return { databaseId: dbBlock.id, dataSourceId: db.data_sources?.[0]?.id ?? null };
    }
  }

  const found: any = await notion.search({
    filter: { property: "object", value: "data_source" },
    page_size: 50,
  } as any);
  for (const ds of found.results ?? []) {
    const props = ds.properties ?? {};
    if (PROPS.date in props && PROPS.workout in props && PROPS.sync in props) {
      return { databaseId: ds.parent?.database_id ?? null, dataSourceId: ds.id };
    }
  }
  return { databaseId: null, dataSourceId: null };
}

/** Run fn with a Notion client for this user, refreshing the access token once if it was rejected. */
export async function withNotion<T>(env: Env, user: UserRow, fn: (n: Client) => Promise<T>): Promise<T> {
  try {
    return await fn(new Client({ auth: await notionToken(env, user) }));
  } catch (err) {
    if (!(isNotionClientError(err) && err.code === APIErrorCode.Unauthorized)) throw err;
    const refresh = await notionRefreshToken(env, user);
    if (!refresh) throw err;
    const res: any = await new Client().oauth.token({
      client_id: env.NOTION_CLIENT_ID,
      client_secret: env.NOTION_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: refresh,
    });
    await saveNotionTokens(env, user.id, res.access_token, res.refresh_token ?? refresh);
    return fn(new Client({ auth: res.access_token }));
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
