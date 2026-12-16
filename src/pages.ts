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
a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

/* ---- landing ---- */
:root{--z1:#9aa5b1;--z2:#4a90d9;--z3:#2f9e6e;--z4:#e0a030;--z5:#e2574c}
main.wide{max-width:1040px;padding-top:28px}
.nav{display:flex;justify-content:space-between;align-items:center;margin-bottom:56px;font-size:14px}
.brand{font-weight:700;letter-spacing:-.01em}.brand span{color:var(--accent)}
.nav a{color:var(--muted);text-decoration:none}.nav a:hover{color:var(--ink)}
.nav-links{display:flex;align-items:center;gap:18px}
.nav a.coffee,.coffee{display:inline-flex;align-items:center;gap:7px;background:#ffdd00;color:#1f1f1f;font-weight:600;padding:7px 13px;border-radius:999px;text-decoration:none}
.nav a.coffee:hover,.coffee:hover{color:#1f1f1f;filter:brightness(.95)}.coffee svg{width:18px;height:18px;flex:none}
.hero{display:grid;gap:48px;align-items:center}
@media (min-width:880px){.hero{grid-template-columns:1fr 1.05fr}}
.hero h1{font-size:clamp(34px,5vw,50px);line-height:1.05;letter-spacing:-.03em;margin:0 0 16px}
.hero h1 em{font-style:normal;color:var(--accent)}
.hero .lead{font-size:18px;margin-bottom:28px;max-width:34em}
.btn.big{padding:13px 22px;font-size:16px;border-radius:10px}
.actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}.cta .actions{justify-content:center}
.fine{color:var(--muted);font-size:13px;margin:12px 0 0}
.visual{position:relative;display:grid;gap:14px}
.mock{background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 32px -18px rgba(0,0,0,.35);overflow:hidden;font-size:13px}
.mock-head{display:flex;align-items:center;gap:6px;padding:10px 14px;border-bottom:1px solid var(--line);color:var(--muted);font-size:12px}
.mock-head i{width:9px;height:9px;border-radius:50%;background:var(--line)}
.mock-head b{margin-left:6px;color:var(--ink);font-weight:600}
.row{display:grid;grid-template-columns:1.7fr .8fr .7fr .5fr;gap:10px;align-items:center;padding:9px 14px}
.row.th{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.05em;border-bottom:1px solid var(--line)}
.row+.row:not(.th){border-top:1px solid var(--line)}
.chip{justify-self:start;display:inline-block;padding:1px 8px;border-radius:5px;background:rgba(74,144,217,.15);color:var(--z2);font-weight:600;font-size:12px}
.chip.run{background:rgba(47,158,110,.15);color:var(--z3)}
.box{width:16px;height:16px;border-radius:4px;border:1.5px solid var(--muted);display:grid;place-items:center}
.box.on{background:var(--z2);border-color:var(--z2);color:#fff;font-size:11px;font-weight:700}
.status{grid-column:1/-1;margin-top:-4px;color:var(--ok);font-size:12px;font-weight:600}
.flow{display:flex;justify-content:center;color:var(--muted);font-size:12px;gap:8px;align-items:center}
.flow::before,.flow::after{content:"";height:1px;width:40px;background:var(--line)}
.cal{padding:14px}
.cal-top{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:2px}
.cal-day{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.05em}
.cal h3{margin:0;font-size:15px}.cal p{margin:0 0 12px;color:var(--muted);font-size:12px}
.bars{display:flex;align-items:flex-end;gap:2px;height:64px}
.bars div{border-radius:3px 3px 0 0;transform-origin:bottom;animation:grow .6s cubic-bezier(.2,.8,.2,1) both}
@keyframes grow{from{transform:scaleY(0)}}
.devices{display:flex;flex-wrap:wrap;gap:6px;justify-content:center}
.devices span{border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:12px;color:var(--muted);background:var(--card)}
section{margin-top:96px}
section>h2{font-size:24px;letter-spacing:-.02em;margin:0 0 6px}
section>p.sub{color:var(--muted);margin:0 0 28px}
.steps{display:grid;gap:12px}
@media (min-width:760px){.steps{grid-template-columns:repeat(3,1fr)}}
.steps .card{margin:0}.steps h3{margin:10px 0 4px;font-size:16px}.steps p{margin:0;color:var(--muted);font-size:14px}
.code{display:grid;gap:12px}
@media (min-width:760px){.code{grid-template-columns:1fr 1fr}}
pre{margin:0;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;font:13px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace;overflow:auto}
details{border-top:1px solid var(--line);padding:14px 0}details:last-child{border-bottom:1px solid var(--line)}
summary{cursor:pointer;font-weight:600}details p{color:var(--muted);margin:8px 0 0;font-size:15px}
.cta{text-align:center;padding:40px 20px}.cta h2{font-size:26px;margin:0 0 18px;letter-spacing:-.02em}
@media (prefers-reduced-motion:reduce){.bars div{animation:none}}
`;

function layout(env: Env, title: string, body: string, opts: { wide?: boolean; description?: string } = {}): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${opts.description ? `<meta name="description" content="${esc(opts.description)}">` : ""}
<style>${CSS}</style></head>
<body><main${opts.wide ? ' class="wide"' : ""}>${body}
<footer>Free and open source. If it saves you time, <a href="${esc(env.SUPPORT_URL)}">support the project</a>.</footer>
</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

// The example workout shown on the landing page: [minutes, % of FTP].
const EXAMPLE: [number, number][] = [
  [10, 60],
  ...Array.from({ length: 3 }, (): [number, number][] => [
    [15, 90],
    [5, 55],
  ]).flat(),
  [10, 50],
];

const zone = (pct: number) => (pct < 56 ? 1 : pct < 76 ? 2 : pct < 88 ? 3 : pct < 106 ? 4 : 5);

/** Mini interval chart: width = duration, height = intensity, colour = zone. */
function workoutBars(steps: [number, number][]): string {
  return steps
    .map(
      ([min, pct], i) =>
        `<div style="flex:${min};height:${Math.round((pct / 110) * 100)}%;background:var(--z${zone(pct)});animation-delay:${i * 50}ms"></div>`,
    )
    .join("");
}

/** Buy Me a Coffee style pill linking to SUPPORT_URL. */
function coffeeButton(env: Env): string {
  if (!env.SUPPORT_URL) return "";
  return `<a class="coffee" href="${esc(env.SUPPORT_URL)}" target="_blank" rel="noopener">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 8h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8 2.5c-.6.8-.6 1.7 0 2.5M12 2.5c-.6.8-.6 1.7 0 2.5"/>
    </svg>Buy me a coffee</a>`;
}

/** "Copy the template" link, or nothing when no template is published. */
function templateButton(env: Env, cls = "btn secondary"): string {
  return env.TEMPLATE_URL
    ? `<a class="${cls}" href="${esc(env.TEMPLATE_URL)}" target="_blank" rel="noopener">Copy the Notion template</a>`
    : "";
}

export function landingPage(env: Env): Response {
  const total = EXAMPLE.reduce((m, [min]) => m + min, 0);
  const duration = `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, "0")}m`;

  return layout(
    env,
    "Notion → Intervals.icu: plan workouts in Notion, train from your watch",
    `<nav class="nav"><div class="brand">Notion <span>→</span> Intervals.icu</div>
  <div class="nav-links"><a href="#how">How it works</a>${coffeeButton(env)}</div></nav>

<div class="hero">
  <div>
    <h1>Plan in Notion.<br><em>Train from your watch.</em></h1>
    <p class="lead">Write your sessions in a Notion database and tick <b>Sync</b>. They show up on your
    Intervals.icu calendar, and from there on Garmin, Wahoo, Coros and Zwift.</p>
    <div class="actions"><a class="btn big" href="/connect/notion">Connect Notion, it's free</a>
    ${templateButton(env, "btn big secondary")}</div>
    <p class="fine">About a minute to set up · Open source · Disconnect any time</p>
  </div>

  <div class="visual" aria-label="Example: a Notion row with Sync ticked becomes a planned workout on Intervals.icu" role="img">
    <div class="mock" aria-hidden="true">
      <div class="mock-head"><i></i><i></i><i></i><b>Training plan</b></div>
      <div class="row th"><span>Name</span><span>Date</span><span>Sport</span><span>Sync</span></div>
      <div class="row"><span>Sweet spot 3×15</span><span>Dec 20</span><span class="chip">Ride</span><span class="box on">✓</span>
        <span class="status">✓ On Intervals.icu · 2 min ago</span></div>
      <div class="row"><span>Easy run 45′</span><span>Dec 21</span><span class="chip run">Run</span><span class="box"></span></div>
    </div>
    <div class="flow" aria-hidden="true">synced</div>
    <div class="mock cal" aria-hidden="true">
      <div class="cal-top"><h3>Sweet spot 3×15</h3><span class="cal-day">Sat 20 Dec</span></div>
      <p>Ride · ${duration} · planned</p>
      <div class="bars">${workoutBars(EXAMPLE)}</div>
    </div>
    <div class="devices" aria-hidden="true"><span>Garmin</span><span>Wahoo</span><span>Coros</span><span>Zwift</span><span>Suunto</span></div>
  </div>
</div>

<section id="how">
  <h2>How it works</h2>
  <p class="sub">Two connections, then you never leave Notion.</p>
  <div class="steps">
    <div class="card"><div class="num">1</div><h3>Connect Notion</h3>
      <p>Choose <b>Duplicate template</b> on Notion's screen to get a ready-made workout database.</p></div>
    <div class="card"><div class="num">2</div><h3>Connect Intervals.icu</h3>
      <p>Gives the app permission to add planned workouts to your calendar. It can't read or change anything else.</p></div>
    <div class="card"><div class="num">3</div><h3>Tick Sync</h3>
      <p>The workout is on your calendar within a minute or two. Edits update it, and unticking removes it.</p></div>
  </div>
</section>

<section>
  <h2>Write workouts as text</h2>
  <p class="sub">The <b>Workout</b> column uses <a href="https://forum.intervals.icu/t/workout-builder/1163" style="color:inherit">Intervals.icu workout text</a>, so your watch gets the real structure.</p>
  <div class="code">
    <pre>Warmup
- 10m 60%

3x
- 15m 90%
- 5m 55%

Cooldown
- 10m 50%</pre>
    <div class="mock cal" aria-label="The same workout as a chart" role="img">
      <div class="cal-top"><h3>Sweet spot 3×15</h3><span class="cal-day">${duration}</span></div>
      <p>Each block's width is its duration and its height is the intensity</p>
      <div class="bars" style="height:120px" aria-hidden="true">${workoutBars(EXAMPLE)}</div>
    </div>
  </div>
</section>

<section>
  <h2>Questions</h2>
  <details><summary>What can the app see in my Notion?</summary>
    <p>Only the pages you share with it during sign-in, usually just the workout database. It reads workouts and
    writes the <b>Sync status</b> column, nothing else.</p></details>
  <details><summary>What happens to my data if I disconnect?</summary>
    <p>Your Intervals.icu access is revoked and your account row is deleted. Workouts already on your calendar stay there.</p></details>
  <details><summary>Does it cost anything?</summary>
    <p>No. It's free and open source. You can also run your own copy on Cloudflare.</p></details>
  <details><summary>Which sports work?</summary>
    <p>Ride, Run, Swim, Strength, Virtual Ride, Open Water and any other Intervals.icu activity type.</p></details>
</section>

<section class="card cta">
  <h2>Your training plan, already on your watch.</h2>
  <div class="actions"><a class="btn big" href="/connect/notion">Connect Notion</a>
  ${templateButton(env, "btn big secondary")}</div>
</section>`,
    {
      wide: true,
      description:
        "Plan workouts in a Notion database, tick Sync, and they land on your Intervals.icu calendar and your watch.",
    },
  );
}

export function setupPage(env: Env, user: UserRow): Response {
  const dbOk = Boolean(user.notion_database_id || user.notion_data_source_id);
  const icu = user.intervals_status;
  const allDone = dbOk && icu === "connected";

  const notionStep = dbOk
    ? `<p class="ok">✓ Connected to ${esc(user.notion_workspace_name ?? "your workspace")}</p>`
    : `<p class="warn">Connected, but no workout database found.</p>
       <p>Reconnect and choose <b>Duplicate template</b>, or share a page whose sessions table has
       <code>Date</code> and <code>Sync</code> properties.</p>
       <div class="actions"><a class="btn secondary" href="/connect/notion">Reconnect Notion</a>${templateButton(env)}</div>`;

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
  const res = layout(
    env,
    title,
    `<h1>${esc(title)}</h1><p class="lead">${esc(message)}</p><a class="btn secondary" href="/">Back</a>`,
  );
  return new Response(res.body, { status, headers: res.headers });
}
