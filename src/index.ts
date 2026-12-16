import { makeSession, randomId, readSession, safeEqual, verifyNotionSignature } from "./crypto.ts";
import { deleteUser, getUser, intervalsToken, saveIntervalsConnection, upsertNotionConnection } from "./db.ts";
import type { Env } from "./env.ts";
import { exchangeIntervalsCode, intervalsAuthorizeUrl, revokeIntervals } from "./intervals.ts";
import { exchangeNotionCode, findWorkoutDatabase, notionAuthorizeUrl } from "./notion.ts";
import { landingPage, messagePage, setupPage } from "./pages.ts";
import { handleNotionEvent } from "./hosted-sync.ts";
import type { NotionEvent } from "./sync.ts";

// ---- cookies -----------------------------------------------------------------

function getCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("Cookie") ?? "";
  for (const part of header.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return undefined;
}

function cookie(name: string, value: string, maxAgeSec: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

async function currentUser(req: Request, env: Env) {
  const id = await readSession(getCookie(req, "sid"), env.SESSION_SECRET);
  return id ? getUser(env, id) : null;
}

/** Start an OAuth flow with a CSRF state stored in a short-lived cookie. */
function startOAuth(url: (state: string) => string): Response {
  const state = randomId();
  return redirect(url(state), [cookie("oauth_state", state, 600)]);
}

function stateOk(req: Request, url: URL): boolean {
  const expected = getCookie(req, "oauth_state");
  const got = url.searchParams.get("state");
  return Boolean(expected && got && safeEqual(expected, got));
}

// ---- routes ------------------------------------------------------------------

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const route = `${req.method} ${url.pathname}`;

    try {
      switch (route) {
        case "GET /": {
          const user = await currentUser(req, env);
          return user ? redirect("/account") : landingPage(env);
        }

        case "GET /connect/notion":
          return startOAuth((s) => notionAuthorizeUrl(env, s));

        case "GET /oauth/notion/callback": {
          if (url.searchParams.get("error")) {
            return messagePage(env, "Notion not connected", "You cancelled on Notion's screen. Try again any time.");
          }
          if (!stateOk(req, url)) return messagePage(env, "Link expired", "Please start again.", 400);

          const tok = await exchangeNotionCode(env, url.searchParams.get("code") ?? "");
          const { databaseId, dataSourceId } = await findWorkoutDatabase(tok.access_token, tok.duplicated_template_id);
          const userId = await upsertNotionConnection(env, {
            botId: tok.bot_id,
            workspaceId: tok.workspace_id,
            workspaceName: tok.workspace_name,
            accessToken: tok.access_token,
            refreshToken: tok.refresh_token ?? null,
            databaseId,
            dataSourceId,
          });
          return redirect("/account", [
            cookie("sid", await makeSession(userId, env.SESSION_SECRET), 30 * 86400),
            cookie("oauth_state", "", 0),
          ]);
        }

        case "GET /connect/intervals": {
          if (!(await currentUser(req, env))) return redirect("/");
          return startOAuth((s) => intervalsAuthorizeUrl(env, s));
        }

        case "GET /oauth/intervals/callback": {
          const user = await currentUser(req, env);
          if (!user) return redirect("/");
          if (url.searchParams.get("error")) {
            return messagePage(env, "Intervals.icu not connected", "You cancelled on Intervals.icu's screen.");
          }
          if (!stateOk(req, url)) return messagePage(env, "Link expired", "Please start again.", 400);

          const tok = await exchangeIntervalsCode(env, url.searchParams.get("code") ?? "");
          await saveIntervalsConnection(env, user.id, tok.access_token, String(tok.athlete.id), tok.athlete.name ?? null);
          return redirect("/account", [cookie("oauth_state", "", 0)]);
        }

        case "GET /account": {
          const user = await currentUser(req, env);
          return user ? setupPage(env, user) : redirect("/");
        }

        case "POST /disconnect": {
          const user = await currentUser(req, env);
          if (user) {
            const token = await intervalsToken(env, user).catch(() => null);
            if (token) await revokeIntervals(token).catch(() => {});
            await deleteUser(env, user.id);
          }
          const res = messagePage(
            env,
            "Disconnected",
            "Your data has been deleted. To fully remove access, also remove the connection in Notion (Settings → Connections).",
          );
          res.headers.append("Set-Cookie", cookie("sid", "", 0));
          return res;
        }

        case "POST /notion/events": {
          const raw = await req.text();
          const body = JSON.parse(raw);

          // One-time subscription verification: copy this token from `wrangler tail`,
          // paste it into Notion's Verify dialog, and save it as NOTION_WEBHOOK_TOKEN.
          if (typeof body.verification_token === "string") {
            console.log("NOTION VERIFICATION TOKEN:", body.verification_token);
            return new Response("ok");
          }

          if (!(await verifyNotionSignature(raw, req.headers.get("X-Notion-Signature"), env.NOTION_WEBHOOK_TOKEN))) {
            return new Response("bad signature", { status: 401 });
          }

          // Acknowledge fast; do the work after responding.
          ctx.waitUntil(handleNotionEvent(env, body as NotionEvent));
          return new Response("ok");
        }

        default:
          return messagePage(env, "Not found", "That page doesn't exist.", 404);
      }
    } catch (err) {
      console.error("request failed", route, String(err));
      return messagePage(env, "Something went wrong", "Please try again in a minute.", 500);
    }
  },
} satisfies ExportedHandler<Env>;
