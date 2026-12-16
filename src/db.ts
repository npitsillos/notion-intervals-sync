import { decrypt, encrypt, randomId } from "./crypto.ts";
import type { Env } from "./env.ts";

export interface UserRow {
  id: string;
  notion_bot_id: string;
  notion_workspace_id: string;
  notion_workspace_name: string | null;
  notion_access_token: string;
  notion_refresh_token: string | null;
  notion_database_id: string | null;
  notion_data_source_id: string | null;
  intervals_athlete_id: string | null;
  intervals_athlete_name: string | null;
  intervals_token: string | null;
  intervals_status: "connected" | "disconnected" | "expired";
}

export async function getUser(env: Env, id: string): Promise<UserRow | null> {
  return env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<UserRow>();
}

export async function usersForWorkspace(env: Env, workspaceId: string): Promise<UserRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM users WHERE notion_workspace_id = ?")
    .bind(workspaceId)
    .all<UserRow>();
  return results;
}

/** Create or update the row for a Notion connection. Returns the user id. */
export async function upsertNotionConnection(
  env: Env,
  c: {
    botId: string;
    workspaceId: string;
    workspaceName: string | null;
    accessToken: string;
    refreshToken: string | null;
    databaseId: string | null;
    dataSourceId: string | null;
  },
): Promise<string> {
  const access = await encrypt(c.accessToken, env.ENCRYPTION_KEY);
  const refresh = c.refreshToken ? await encrypt(c.refreshToken, env.ENCRYPTION_KEY) : null;

  const existing = await env.DB.prepare("SELECT id FROM users WHERE notion_bot_id = ?")
    .bind(c.botId)
    .first<{ id: string }>();

  if (existing) {
    await env.DB.prepare(
      `UPDATE users SET notion_workspace_id = ?, notion_workspace_name = ?, notion_access_token = ?,
         notion_refresh_token = ?, notion_database_id = COALESCE(?, notion_database_id),
         notion_data_source_id = COALESCE(?, notion_data_source_id), updated_at = datetime('now')
       WHERE id = ?`,
    )
      .bind(c.workspaceId, c.workspaceName, access, refresh, c.databaseId, c.dataSourceId, existing.id)
      .run();
    return existing.id;
  }

  const id = randomId();
  await env.DB.prepare(
    `INSERT INTO users (id, notion_bot_id, notion_workspace_id, notion_workspace_name, notion_access_token,
       notion_refresh_token, notion_database_id, notion_data_source_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, c.botId, c.workspaceId, c.workspaceName, access, refresh, c.databaseId, c.dataSourceId)
    .run();
  return id;
}

export async function saveNotionTokens(env: Env, userId: string, access: string, refresh: string | null) {
  await env.DB.prepare(
    "UPDATE users SET notion_access_token = ?, notion_refresh_token = ?, updated_at = datetime('now') WHERE id = ?",
  )
    .bind(
      await encrypt(access, env.ENCRYPTION_KEY),
      refresh ? await encrypt(refresh, env.ENCRYPTION_KEY) : null,
      userId,
    )
    .run();
}

export async function saveIntervalsConnection(
  env: Env,
  userId: string,
  token: string,
  athleteId: string,
  athleteName: string | null,
) {
  await env.DB.prepare(
    `UPDATE users SET intervals_token = ?, intervals_athlete_id = ?, intervals_athlete_name = ?,
       intervals_status = 'connected', updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(await encrypt(token, env.ENCRYPTION_KEY), athleteId, athleteName, userId)
    .run();
}

export async function setIntervalsStatus(env: Env, userId: string, status: UserRow["intervals_status"]) {
  await env.DB.prepare("UPDATE users SET intervals_status = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(status, userId)
    .run();
}

export async function deleteUser(env: Env, userId: string) {
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();
}

export async function notionToken(env: Env, u: UserRow): Promise<string> {
  return decrypt(u.notion_access_token, env.ENCRYPTION_KEY);
}

export async function notionRefreshToken(env: Env, u: UserRow): Promise<string | null> {
  return u.notion_refresh_token ? decrypt(u.notion_refresh_token, env.ENCRYPTION_KEY) : null;
}

export async function intervalsToken(env: Env, u: UserRow): Promise<string | null> {
  return u.intervals_token ? decrypt(u.intervals_token, env.ENCRYPTION_KEY) : null;
}
