import { makeSession, pkcePair, randomId, readSession, safeEqual } from "./crypto.ts";
import { deleteUser, getUser, intervalsToken, saveIntervalsConnection, upsertNotionConnection } from "./db.ts";
import type { Env } from "./env.ts";
import { exchangeIntervalsCode, intervalsAuthorizeUrl, revokeIntervals } from "./intervals.ts";
import { exchangeNotionCode, findSessions, notionAuthorizeUrl } from "./notion.ts";
import { landingPage, messagePage, setupPage } from "./pages.ts";
import { handleNotionEvent } from "./hosted-sync.ts";
import { readNotionWebhook } from "./webhook.ts";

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
function startOAuth(url: (state: string) => string, extraCookies: string[] = []): Response {
  const state = randomId();
  return redirect(url(state), [cookie("oauth_state", state, 600), ...extraCookies]);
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
          const { scopeId, dataSourceId } = await findSessions(tok.access_token, tok.duplicated_template_id);
          const userId = await upsertNotionConnection(env, {
            botId: tok.bot_id,
            workspaceId: tok.workspace_id,
            workspaceName: tok.workspace_name,
            accessToken: tok.access_token,
            refreshToken: tok.refresh_token ?? null,
            databaseId: scopeId,
            dataSourceId,
          });
          return redirect("/account", [
            cookie("sid", await makeSession(userId, env.SESSION_SECRET), 30 * 86400),
            cookie("oauth_state", "", 0),
          ]);
        }

        case "GET /connect/intervals": {
          if (!(await currentUser(req, env))) return redirect("/");
          // PKCE: the verifier waits in a short-lived HttpOnly cookie until the callback.
          const { verifier, challenge } = await pkcePair();
          return startOAuth((s) => intervalsAuthorizeUrl(env, s, challenge), [cookie("pkce", verifier, 600)]);
        }

        case "GET /oauth/intervals/callback": {
          const user = await currentUser(req, env);
          if (!user) return redirect("/");
          if (url.searchParams.get("error")) {
            return messagePage(env, "Intervals.icu not connected", "You cancelled on Intervals.icu's screen.");
          }
          const verifier = getCookie(req, "pkce");
          if (!stateOk(req, url) || !verifier) return messagePage(env, "Link expired", "Please start again.", 400);

          const tok = await exchangeIntervalsCode(env, url.searchParams.get("code") ?? "", verifier);
          await saveIntervalsConnection(
            env,
            user.id,
            tok.access_token,
            String(tok.athlete.id),
            tok.athlete.name ?? null,
          );
          return redirect("/account", [cookie("oauth_state", "", 0), cookie("pkce", "", 0)]);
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
          const hook = await readNotionWebhook(req, env.NOTION_WEBHOOK_TOKEN);
          if ("response" in hook) return hook.response;
          // Acknowledge fast; do the work after responding.
          ctx.waitUntil(handleNotionEvent(env, hook.event));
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
