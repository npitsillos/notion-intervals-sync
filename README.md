# Notion → Intervals.icu

Plan your training in Notion, tick **Sync** on a session, and it lands on your Intervals.icu calendar, and from there on Garmin, Wahoo, Coros, Zwift and the rest.

**[Copy the Season Planner template](https://pitsillos.notion.site/Season-Planner-4384039d583d81128e90cd8ab253662f)** · [Self-host it](#self-hosting) · [Privacy](PRIVACY.md) · [Support the project](https://buymeacoffee.com/pitsill0s)

## Use it

- **Hosted:** connect Notion and Intervals.icu in two clicks, nothing to install. _Coming soon._
- **Self-hosted:** run it yourself for just your own account, with your own keys. No approvals needed. See [Self-hosting](#self-hosting).

## The Notion template

[Copy the Season Planner](https://pitsillos.notion.site/Season-Planner-4384039d583d81128e90cd8ab253662f) (**Duplicate** at the top right), or build the same shape yourself:

```
Season Planner (page)
├── Seasons        one row per season; each row is a page created from the "New season" template
│   └── <season>   goals, plus its own
│       ├── Plan       one row per week (period, focus, planned hours)
│       └── Sessions   one row per session: this is what gets synced
└── Workouts       your workout library, shared by every season
```

Start a season with the arrow next to **New** → **New season** in Seasons. Each season gets its own Plan and Sessions, and the app picks up its sessions automatically: any table with **Date** and **Sync** columns counts as a Sessions table.

**Workouts** hold each workout once, in its standard form, with [Intervals.icu workout text](https://forum.intervals.icu/t/workout-builder/1163) in **Steps**. Use relative targets (`% FTP`, `Z2 HR`, `% Pace`) so workouts scale as your fitness changes in Intervals.icu. Building a workout in the Intervals.icu workout builder and pasting its text is the easiest way to get the syntax right.

**Writing Steps.** Type straight into the Steps cell, one line per step or set. Notion turns a typed `- ` into a bullet, and that's fine: the app reads bullets as steps.

- A line that starts with a duration or distance is a step: `10m Z2`, `30s 120%`, `1.5km Z3 Pace`, `400mtr 90% Pace`.
- A bulleted line with a duration anywhere is a step too, so cues can come first: `• Spin-up 30s 55% 100-120rpm`.
- Commas separate steps on one line: `10m Z2, 5m Z3`.
- `4x 4m Z4, 2m Z1` is a repeat block.
- Any other line is a section header: `Warm Up`, `Main`, `Cooldown`, `Main set 4x`.
- Blank lines between sections are added for you.

```
Warm Up
• 10m ramp Z1-Z2
Main
• 4x 4m Z4, 2m Z1
Cooldown
• 10m Z1
```

Text copied from the Intervals.icu builder works as it is. Without a bullet, a step must start with its duration (`Hard 5m 100%` reads as a header, `• Hard 5m 100%` is a step), and a comma followed by text that isn't a duration stays part of the step before it.

| Sessions column        | Type                | Notes                                                               |
| ---------------------- | ------------------- | ------------------------------------------------------------------- |
| _(title)_              | Title               | Any name; the session name on your calendar                         |
| Date                   | Date                | Day, or day + time                                                  |
| Sport                  | Select              | Swim, Bike, Run, Brick, Strength… Falls back to the workout's Sport |
| Workout                | Relation → Workouts | The library workout. Only the first linked workout is used          |
| Workout steps          | Rollup              | Shows the linked workout's Steps, so you can see what will be sent  |
| Steps                  | Text                | Optional. Overrides the workout's Steps for this session only       |
| Planned Duration (min) | Number              | Used as a timed workout when there are no Steps                     |
| Brick Run (min)        | Number              | Brick only: minutes of the run part                                 |
| Notes                  | Text                | Goes into the description, before the steps                         |
| Sync                   | Checkbox            | Only ticked sessions are pushed; untick to remove                   |
| Sync status            | Text                | Filled in by the app                                                |

How a session's workout is built: its own **Steps** → otherwise the linked workout's **Steps** → otherwise a timed workout using **Planned Duration (min)** (or the workout's **Duration (min)**).

To progress or tweak a workout for one day (5×8 instead of 4×8), copy **Workout steps** into the session's **Steps** and edit it. The library stays as it is.

**Bricks** become two workouts on Intervals.icu, a ride and a run. In Steps, a line that only says `Run` starts the run part. Without one, **Brick Run (min)** splits the planned duration.

**Simple setup:** a single database also works, as long as it has **Date**, **Sync**, and a text **Steps** (or **Workout**) column with the workout text.

## Self-hosting

One small app, your own Notion and Intervals.icu keys, no OAuth approvals, no database.

**1. Keys**

- **Notion:** at https://www.notion.so/profile/integrations create a **New integration** of type **Internal** with "Read content" and "Update content". Copy the secret. Then open the page holding your Seasons and Workouts (with the template: the Season Planner page) → **•••** → **Connections** → add your integration.
- **Intervals.icu:** **Settings → Developer Settings** → generate an API key.

**2. Settings**

| Setting                | Value                                                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `NOTION_TOKEN`         | The integration secret                                                                                                        |
| `INTERVALS_API_KEY`    | The Intervals.icu API key                                                                                                     |
| `NOTION_WEBHOOK_TOKEN` | `pending` for now; replaced in step 4                                                                                         |
| `NOTION_SEASONS_ID`    | Optional. Your Seasons database (id or URL): only sessions inside it sync. Without it, any shared table with Date + Sync does |

**3. Run it** on Cloudflare Workers (free) or as a container.

Cloudflare:

```bash
pnpm install
pnpm wrangler login
C="-c wrangler.selfhost.jsonc"
pnpm wrangler secret put NOTION_TOKEN $C
pnpm wrangler secret put INTERVALS_API_KEY $C
pnpm wrangler secret put NOTION_SEASONS_ID $C       # optional
echo pending | pnpm wrangler secret put NOTION_WEBHOOK_TOKEN $C
pnpm deploy:self
```

Container (amd64 and arm64), e.g. on a home server or Kubernetes. It needs a public HTTPS URL so Notion can reach it (a tunnel such as Cloudflare Tunnel or Tailscale Funnel works):

```bash
docker run -p 8080:8080 \
  -e NOTION_TOKEN=… -e INTERVALS_API_KEY=… -e NOTION_WEBHOOK_TOKEN=pending \
  -e NOTION_SEASONS_ID=… \
  ghcr.io/npitsillos/notion-intervals-sync:latest
```

Open the app's URL: it prints a ✓/✗ checklist for your settings, Notion (including the Sessions tables it can see) and Intervals.icu. `/healthz` is a cheap liveness check for container probes.

**4. Connect the webhook (once)**

1. In your Notion integration → **Webhooks** → add `https://YOUR-APP-URL/notion/events` and subscribe to `page.created`, `page.properties_updated`, `page.deleted`, `page.undeleted` and `page.moved`.
2. Notion sends a verification token to the app. Find the line `NOTION VERIFICATION TOKEN: …` in the app's logs (`pnpm wrangler tail $C` on Cloudflare, `docker logs` for a container).
3. Paste it into Notion's **Verify** dialog, set `NOTION_WEBHOOK_TOKEN` to the same value, and restart or redeploy.

Notion only lets you change the webhook URL before verification, so use your final URL.

Local development: `cp .dev.vars.selfhost.example .dev.vars`, fill it in, then `pnpm dev:self`. Tests: `pnpm test`, `pnpm typecheck`.

## How it works

```
Notion page edited ──webhook──▶ Worker /notion/events
                                  │ verify X-Notion-Signature
                                  │ find user(s) by workspace_id
                                  │ fetch page (user's Notion token, auto-refresh)
                                  │ a Sessions table (Date + Sync)? Sync ticked?
                                  ▼
                     Intervals.icu  POST /athlete/0/events/bulk?upsert=true
                     (external_id = Notion page id → edits update, never duplicate)
                                  │
                                  ▼
                     "Sync status" written back to the Notion page
```

- **Sync ticked** → workout created or updated
- **Sync unticked / page deleted** → workout removed from the calendar
- Our own write of `Sync status` is ignored (events authored only by our bot are skipped)
- Notion batches rapid edits, so a change shows up in roughly 1–2 minutes

## Security notes

- Self-hosted: your keys stay in your own secrets, and the app stores nothing.
- Webhooks are rejected unless the HMAC signature matches.
- Hosted: OAuth tokens are encrypted with AES-GCM before they go into D1.
- OAuth flows use a `state` cookie, and sessions are HMAC-signed, HttpOnly, SameSite=Lax cookies.
- **Disconnect** revokes the Intervals.icu token and deletes the user's row. Users should also remove the connection in Notion.

## Running the hosted version

Notes for operating the multi-user version (OAuth apps, D1, Cloudflare) are in [docs/hosting.md](docs/hosting.md).

## License

MIT
