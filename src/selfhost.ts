// Self-hosted, single-user Worker: your Notion Sessions tables → one Intervals.icu account.
// No OAuth, no D1, no pages. Credentials are secrets / environment variables.

import { Client } from "@notionhq/client";
import { apiKeyAuth, checkIntervals } from "./intervals.ts";
import { PROPS } from "./env.ts";
import { extractNotionId } from "./mapping.ts";
import { sessionsTables } from "./notion.ts";
import { syncPage, type NotionEvent, type SyncTarget } from "./sync.ts";
import { readNotionWebhook } from "./webhook.ts";

export interface SelfHostEnv {
  NOTION_TOKEN: string; // internal integration secret (ntn_…)
  NOTION_WEBHOOK_TOKEN: string; // verification_token from Notion's one-time POST
  INTERVALS_API_KEY: string; // Intervals.icu → Settings → Developer Settings
  /** Optional: only sync Sessions tables inside this database or page (your Seasons database). */
  NOTION_SEASONS_ID?: string;
  /** Older name for NOTION_SEASONS_ID. A single Sessions database id still works. */
  NOTION_DATABASE_ID?: string;
}

export const REQUIRED: (keyof SelfHostEnv)[] = ["NOTION_TOKEN", "NOTION_WEBHOOK_TOKEN", "INTERVALS_API_KEY"];
export const OPTIONAL: (keyof SelfHostEnv)[] = ["NOTION_SEASONS_ID", "NOTION_DATABASE_ID"];

/** The configured scope id, null if none, or an error if it isn't a Notion id. */
function scopeOf(env: SelfHostEnv): string | null {
  const raw = (env.NOTION_SEASONS_ID || env.NOTION_DATABASE_ID || "").trim();
  if (!raw) return null;
  const id = extractNotionId(raw);
  if (!id) throw new Error("NOTION_SEASONS_ID is not a Notion id or URL");
  return id;
}

// The bot id never changes, so look it up once per isolate.
let botLookup: Promise<string> | undefined;

function botId(notion: Client): Promise<string> {
  if (!botLookup) {
    botLookup = notion.users.me({}).then((me: any) => me.id);
    botLookup.catch(() => (botLookup = undefined)); // don't cache failures: retry on the next request
  }
  return botLookup;
}

async function buildTarget(env: SelfHostEnv): Promise<SyncTarget & { notion: Client }> {
  const notion = new Client({ auth: env.NOTION_TOKEN });
  const scopeId = scopeOf(env);
  return {
    label: "self-hosted",
    botId: await botId(notion),
    scopeId,
    notion,
    intervalsAuth: async () => apiKeyAuth(env.INTERVALS_API_KEY),
    withNotion: (fn) => fn(notion),
    onIntervalsAuthError: async () => "Intervals.icu rejected the API key. Update the INTERVALS_API_KEY secret.",
  };
}

async function handle(env: SelfHostEnv, event: NotionEvent): Promise<void> {
  try {
    await syncPage(await buildTarget(env), event);
  } catch (err) {
    console.error("self-host setup failed", String(err));
  }
}

/** GET / : plain-text checklist so you can see whether the secrets work. */
async function health(env: SelfHostEnv): Promise<Response> {
  const missing = REQUIRED.filter((k) => !env[k]);
  const lines = missing.length ? [`✗ Missing secrets: ${missing.join(", ")}`] : ["✓ All secrets set"];
  if (env.NOTION_WEBHOOK_TOKEN === "pending") {
    lines.push(
      "✗ Webhook not verified yet: add the webhook in Notion, find the verification token in this app's logs,",
      "  paste it into Notion's Verify dialog, then set NOTION_WEBHOOK_TOKEN to it and restart the app.",
    );
  }

  try {
    const target = await buildTarget(env);
    const tables = await sessionsTables(target.notion, target.scopeId, `health:${target.botId}`);
    const where = target.scopeId ? " inside NOTION_SEASONS_ID" : "";
    if (tables.length) {
      lines.push(`✓ Notion: token works; ${tables.length} Sessions table(s)${where}:`);
      for (const t of tables) lines.push(`    ${t.label}`);
    } else {
      lines.push(
        `✗ Notion: token works, but no table with "${PROPS.date}" and "${PROPS.sync}" columns${where} is shared with`,
        "  your integration. Share the page holding your Seasons and Workouts (••• → Connections).",
      );
    }
  } catch (err) {
    lines.push(`✗ Notion: ${String(err)}`);
  }

  try {
    await checkIntervals(apiKeyAuth(env.INTERVALS_API_KEY ?? ""));
    lines.push("✓ Intervals.icu: API key works");
  } catch (err) {
    lines.push(`✗ Intervals.icu: ${String(err)}`);
  }

  return new Response(lines.join("\n") + "\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export default {
  async fetch(req: Request, env: SelfHostEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/") return health(env);
    // Liveness for containers: no external calls, so probes can't hit API rate limits.
    if (req.method === "GET" && url.pathname === "/healthz") return new Response("ok");

    if (req.method === "POST" && url.pathname === "/notion/events") {
      const hook = await readNotionWebhook(req, env.NOTION_WEBHOOK_TOKEN);
      if ("response" in hook) return hook.response;
      ctx.waitUntil(handle(env, hook.event));
      return new Response("ok");
    }

    return new Response("not found", { status: 404 });
  },
} satisfies ExportedHandler<SelfHostEnv>;
