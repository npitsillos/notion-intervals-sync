// Self-hosted, single-user Worker: one Notion database → one Intervals.icu account.
// No OAuth, no D1, no pages. Credentials are Worker secrets (see wrangler.selfhost.jsonc).

import { Client } from "@notionhq/client";
import { verifyNotionSignature } from "./crypto.ts";
import { apiKeyAuth, checkIntervals } from "./intervals.ts";
import { extractNotionId } from "./mapping.ts";
import { syncPage, type NotionEvent, type SyncTarget } from "./sync.ts";

export interface SelfHostEnv {
  NOTION_TOKEN: string; // internal integration secret (ntn_…)
  NOTION_DATABASE_ID: string; // database id or its URL
  NOTION_WEBHOOK_TOKEN: string; // verification_token from Notion's one-time POST
  INTERVALS_API_KEY: string; // Intervals.icu → Settings → Developer Settings
}

const REQUIRED: (keyof SelfHostEnv)[] = ["NOTION_TOKEN", "NOTION_DATABASE_ID", "NOTION_WEBHOOK_TOKEN", "INTERVALS_API_KEY"];

// The bot id and data source id never change, so look them up once per isolate.
let lookup: Promise<{ databaseId: string; botId: string; dataSourceId: string | null }> | undefined;

function resolve(env: SelfHostEnv, notion: Client) {
  if (!lookup) {
    lookup = (async () => {
      const databaseId = extractNotionId(env.NOTION_DATABASE_ID ?? "");
      if (!databaseId) throw new Error("NOTION_DATABASE_ID is not a Notion database id or URL");
      const [me, db]: any[] = await Promise.all([
        notion.users.me({}),
        notion.databases.retrieve({ database_id: databaseId }),
      ]);
      return { databaseId, botId: me.id, dataSourceId: db.data_sources?.[0]?.id ?? null };
    })();
    lookup.catch(() => (lookup = undefined)); // don't cache failures: retry on the next request
  }
  return lookup;
}

async function buildTarget(env: SelfHostEnv): Promise<SyncTarget> {
  const notion = new Client({ auth: env.NOTION_TOKEN });
  const { databaseId, botId, dataSourceId } = await resolve(env, notion);
  return {
    label: "self-hosted",
    botId,
    databaseId,
    dataSourceId,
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

  try {
    await buildTarget(env);
    lines.push("✓ Notion: token works and the database is shared with the integration");
  } catch (err) {
    lines.push(`✗ Notion: ${String(err)}  (is the database shared with your integration? ••• → Connections)`);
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

    if (req.method === "POST" && url.pathname === "/notion/events") {
      const raw = await req.text();
      let body: any;
      try {
        body = JSON.parse(raw);
      } catch {
        return new Response("bad json", { status: 400 });
      }

      // One-time subscription verification (arrives unsigned, before the token is set).
      if (typeof body.verification_token === "string") {
        console.log("NOTION VERIFICATION TOKEN:", body.verification_token);
        return new Response("ok");
      }

      if (!(await verifyNotionSignature(raw, req.headers.get("X-Notion-Signature"), env.NOTION_WEBHOOK_TOKEN))) {
        return new Response("bad signature", { status: 401 });
      }

      ctx.waitUntil(handle(env, body as NotionEvent));
      return new Response("ok");
    }

    return new Response("not found", { status: 404 });
  },
} satisfies ExportedHandler<SelfHostEnv>;
