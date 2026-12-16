// Hosted version: turn each connected user in the event's workspace into a SyncTarget.

import type { Client } from "@notionhq/client";
import { intervalsToken, setIntervalsStatus, usersForWorkspace, type UserRow } from "./db.ts";
import type { Env } from "./env.ts";
import { bearerAuth } from "./intervals.ts";
import { withNotion as withUserNotion } from "./notion.ts";
import { authoredOnlyBy, isPageEvent, syncPage, type NotionEvent, type SyncTarget } from "./sync.ts";

function userTarget(env: Env, user: UserRow): SyncTarget {
  return {
    label: `user ${user.id}`,
    botId: user.notion_bot_id,
    // Holds the duplicated template page (new connections) or a Sessions database (older ones).
    scopeId: user.notion_database_id,
    async intervalsAuth() {
      const token = await intervalsToken(env, user);
      return token ? bearerAuth(token) : null;
    },
    withNotion<T>(fn: (notion: Client) => Promise<T>) {
      return withUserNotion(env, user, fn);
    },
    async onIntervalsAuthError() {
      await setIntervalsStatus(env, user.id, "expired");
      return `Reconnect Intervals.icu at ${env.APP_URL}/account`;
    },
  };
}

export async function handleNotionEvent(env: Env, event: NotionEvent): Promise<void> {
  if (!isPageEvent(event)) return;
  const users = await usersForWorkspace(env, event.workspace_id);

  // Skip if only our bots (any user's connection in this workspace) made the change.
  if (authoredOnlyBy(event, new Set(users.map((u) => u.notion_bot_id)))) return;

  for (const user of users) {
    if (user.intervals_status !== "connected") continue;
    await syncPage(userTarget(env, user), event);
  }
}
