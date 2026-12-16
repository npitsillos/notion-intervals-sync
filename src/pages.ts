// The whole frontend: a few server-rendered HTML pages. No framework, no build step.

import type { UserRow } from "./db.ts";
import type { Env } from "./env.ts";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const CSS = `
:root{--bg:#f7f6f3;--card:#fff;--ink:#1f1f1f;--muted:#6b6b6b;--line:#e6e4df;--accent:#e2574c;--ok:#2f8f5b;--warn:#b7791f}
@media (prefers-color-scheme:dark){:root{--bg:#191919;--card:#232323;--ink:#ececec;--muted:#a0a0a0;--line:#333;--accent:#ff6b5f;--ok:#4cc38a;--warn:#e0a84a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:560px;margin:0 auto;padding:56px 20px}
h1{font-size:28px;line-height:1.2;margin:0 0 8px;letter-spacing:-.01em}
p.lead{color:var(--muted);margin:0 0 32px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;margin-bottom:12px}
.step{display:flex;gap:14px;align-items:flex-start}
.num{flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-weight:600;font-size:14px;background:var(--line)}
.num.done{background:var(--ok);color:#fff}
.step h2{font-size:16px;margin:2px 0 4px}.step p{margin:0 0 12px;color:var(--muted);font-size:14px}
.btn{display:inline-block;background:var(--ink);color:var(--bg);text-decoration:none;border:0;border-radius:8px;padding:10px 16px;font:inherit;font-weight:600;font-size:14px;cursor:pointer}
.btn.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
.btn.danger{background:transparent;color:var(--accent);border:1px solid var(--line)}
.ok{color:var(--ok);font-weight:600;font-size:14px}.warn{color:var(--warn);font-weight:600;font-size:14px}
code{background:var(--line);padding:1px 5px;border-radius:4px;font-size:13px}
footer{margin-top:40px;color:var(--muted);font-size:14px}footer a{color:inherit}
ul{padding-left:20px;margin:8px 0 0;color:var(--muted);font-size:14px}
`;

function layout(env: Env, title: string, body: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head>
<body><main>${body}
<footer>Free and open source. If it saves you time, <a href="${esc(env.SUPPORT_URL)}">support the project</a>.</footer>
</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export function landingPage(env: Env): Response {
  return layout(
    env,
    "Notion → Intervals.icu",
    `<h1>Plan workouts in Notion.<br>Ride them from your watch.</h1>
<p class="lead">Write a session in your Notion workout database, tick <b>Sync</b>, and it appears on your
Intervals.icu calendar, then on Garmin, Wahoo, Coros, Zwift and the rest.</p>
<div class="card step"><div class="num">1</div><div>
  <h2>Connect Notion</h2>
  <p>On Notion's screen, choose <b>Duplicate template</b> to get a ready-made workout database.</p>
  <a class="btn" href="/connect/notion">Connect Notion</a></div></div>
<div class="card step"><div class="num">2</div><div>
  <h2>Connect Intervals.icu</h2><p>Lets the app add planned workouts to your calendar. Nothing else.</p></div></div>`,
  );
}

export function setupPage(env: Env, user: UserRow): Response {
  const dbOk = Boolean(user.notion_database_id || user.notion_data_source_id);
  const icu = user.intervals_status;
  const allDone = dbOk && icu === "connected";

  const notionStep = dbOk
    ? `<p class="ok">✓ Connected to ${esc(user.notion_workspace_name ?? "your workspace")}</p>`
    : `<p class="warn">Connected, but no workout database found.</p>
       <p>Reconnect and choose <b>Duplicate template</b>, or share a database that has
       <code>Date</code>, <code>Workout</code> and <code>Sync</code> properties.</p>
       <a class="btn secondary" href="/connect/notion">Reconnect Notion</a>`;

  const icuStep =
    icu === "connected"
      ? `<p class="ok">✓ Connected as ${esc(user.intervals_athlete_name ?? `athlete ${user.intervals_athlete_id}`)}</p>`
      : `${icu === "expired" ? `<p class="warn">Intervals.icu access expired. Please reconnect.</p>` : ""}
         <a class="btn" href="/connect/intervals">Connect Intervals.icu</a>`;

  return layout(
    env,
    "Your connection",
    `<h1>${allDone ? "You're all set" : "Almost there"}</h1>
<p class="lead">${
      allDone
        ? "Add a workout in Notion, tick <b>Sync</b>, and it shows up on Intervals.icu within a minute or two."
        : "Finish both steps to start syncing."
    }</p>
<div class="card step"><div class="num ${dbOk ? "done" : ""}">1</div><div><h2>Notion</h2>${notionStep}</div></div>
<div class="card step"><div class="num ${icu === "connected" ? "done" : ""}">2</div><div><h2>Intervals.icu</h2>${icuStep}</div></div>
${
  allDone
    ? `<div class="card"><h2 style="font-size:16px;margin:0 0 4px">Writing workouts</h2>
<ul><li><b>Workout</b> uses Intervals.icu workout text, e.g. <code>- 10m 60%</code> then <code>4x</code> <code>- 5m 105%</code> <code>- 3m 55%</code></li>
<li><b>Sport</b>: Ride, Run, Swim, Strength…</li>
<li>Untick <b>Sync</b> or delete the page to remove it from your calendar.</li>
<li>The <b>Sync status</b> column tells you if something went wrong.</li></ul></div>`
    : ""
}
<form method="post" action="/disconnect" onsubmit="return confirm('Disconnect and delete your data?')">
  <button class="btn danger" type="submit">Disconnect and delete my data</button></form>`,
  );
}

export function messagePage(env: Env, title: string, message: string, status = 200): Response {
  const res = layout(env, title, `<h1>${esc(title)}</h1><p class="lead">${esc(message)}</p><a class="btn secondary" href="/">Back</a>`);
  return new Response(res.body, { status, headers: res.headers });
}
