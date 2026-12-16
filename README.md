# Notion → Intervals.icu

Plan workouts in a Notion database, tick **Sync**, and they land on your Intervals.icu calendar, and from there on Garmin, Wahoo, Coros, Zwift and the rest.

Two ways to run it:

- **Self-hosted, just for you** (below): one small Worker, your own Notion and Intervals.icu keys, no database, no OAuth apps.
- **Hosted, for other people** ([Setup](#setup)): a multi-user Worker with D1, OAuth sign-in and a few server-rendered pages.

Both share the same sync code (`src/sync.ts`, `src/mapping.ts`).

## How it works

```
Notion page edited ──webhook──▶ Worker /notion/events
                                  │ verify X-Notion-Signature
                                  │ find user(s) by workspace_id
                                  │ fetch page (user's Notion token, auto-refresh)
                                  │ page in their workout DB? Sync ticked?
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

## Self-hosting (single user)

You need a free Cloudflare account and about 10 minutes.

1. **Workout database.** Build the database described in [The Notion template](#the-notion-template), or duplicate the template.
2. **Notion internal integration.** At https://www.notion.so/profile/integrations click **New integration**, choose type **Internal**, and enable "Read content" and "Update content". Copy the secret.
   Then open the page that holds your Seasons and Workouts → **•••** → **Connections** → add your integration.
3. **Intervals.icu API key.** Go to **Settings → Developer Settings** and generate an API key.
4. **Deploy.**

   ```bash
   pnpm install
   pnpm wrangler login
   C="-c wrangler.selfhost.jsonc"
   pnpm wrangler secret put NOTION_TOKEN $C           # the integration secret
   pnpm wrangler secret put NOTION_SEASONS_ID $C      # optional: your Seasons database URL or id
   pnpm wrangler secret put INTERVALS_API_KEY $C
   echo pending | pnpm wrangler secret put NOTION_WEBHOOK_TOKEN $C   # replaced in step 6
   pnpm deploy:self
   ```

5. **Check.** Open the Worker URL. It prints a ✓/✗ line for your secrets, Notion and Intervals.icu.
6. **Webhook.** Follow [step 4 of the hosted setup](#4-verify-the-notion-webhook-once-ever), but run `pnpm wrangler tail $C` and `pnpm wrangler secret put NOTION_WEBHOOK_TOKEN $C`, and add the webhook in your _internal_ integration.

Local dev: `cp .dev.vars.selfhost.example .dev.vars`, fill it in, then run `pnpm dev:self`.

## The Notion template

Two shapes work. The app finds the database by its properties: it needs **Date** and a **Sync** checkbox.

### Full template (recommended): Plan · Sessions · Workouts

One page with three inline databases:

- **Workouts**: a library. Each workout is defined once, with its [Intervals.icu workout text](https://forum.intervals.icu/t/workout-builder/1163) in **Steps**.
- **Plan**: one row per week (period, focus, planned hours).
- **Sessions**: what actually gets synced. Each session has a **Date**, links to a **Workout** and a **Week**, and has a **Sync** checkbox.

| Sessions property      | Type                | Notes                                                               |
| ---------------------- | ------------------- | ------------------------------------------------------------------- |
| _(title)_              | Title               | Any name; the session name on your calendar                         |
| Date                   | Date                | Day, or day + time                                                  |
| Sport                  | Select              | Swim, Bike, Run, Brick, Strength… Falls back to the workout's Sport |
| Workout                | Relation → Workouts | Where Steps and duration come from                                  |
| Steps                  | Text                | Optional. Overrides the workout's Steps for this session only       |
| Planned Duration (min) | Number              | Used as a timed workout when there are no Steps                     |
| Brick Run (min)        | Number              | Brick only: minutes of the run part                                 |
| Notes                  | Text                | Goes into the description, before the steps                         |
| Sync                   | Checkbox            | Only ticked sessions are pushed                                     |
| Sync status            | Text                | Filled in by the app                                                |

How the workout is built: session **Steps** → otherwise the linked workout's **Steps** → otherwise a timed workout using **Planned Duration (min)** (or the workout's **Duration (min)**).

**Bricks** become two workouts on Intervals.icu, a ride and a run. In Steps, a line that only says `Run` starts the run part. Without one, **Brick Run (min)** splits the planned duration.

All three databases must live on the same page, so Notion re-links the relations when someone duplicates it. Share that page (not just Sessions) with the integration so the app can read the library. Self-hosters: nothing to configure per season. Any shared table with **Date** and **Sync** columns is a Sessions table, so each new season syncs by itself. Set `NOTION_SEASONS_ID` to your **Seasons** database to sync only sessions inside it (the older `NOTION_DATABASE_ID` still works the same way).

### Simple template: one database

| Property    | Type     | Notes                                                |
| ----------- | -------- | ---------------------------------------------------- |
| _(title)_   | Title    | Workout name                                         |
| Date        | Date     | Day (or day + time) of the session                   |
| Sport       | Select   | Ride, Run, Swim, Strength, Virtual Ride, Open Water… |
| Workout     | Text     | Intervals.icu workout text, e.g. `- 10m 60%`         |
| Sync        | Checkbox | Only ticked pages are pushed                         |
| Sync status | Text     | Filled in by the app                                 |

### Publishing the template

Publish the page to the web with **Allow duplicate as template** turned on. Then use that URL as **Notion URL for optional template** in your public integration, and link it in the self-hosting steps. Users who pick **Duplicate template** during sign-in get a copy, and the app finds the Sessions database automatically.

## Setup

### 1. Apply for an Intervals.icu OAuth app first

Approval is manual and can take a while, so do this now.

1. Logged in to Intervals.icu, fill in https://intervals.icu/oauth/apply
2. Once approved: **Settings → Apps → Manage App**. Copy the client id and secret and add the redirect URI
   `https://YOUR-WORKER-URL/oauth/intervals/callback`

### 2. Create the Notion public integration

At https://www.notion.so/profile/integrations → **New integration** → type **Public**.

- Redirect URI: `https://YOUR-WORKER-URL/oauth/notion/callback`
- Capabilities: read content, update content
- Configuration → **Notion URL for optional template**: your public template page
- Copy the OAuth client id and secret

### 3. Cloudflare

```bash
pnpm install
pnpm wrangler login
pnpm wrangler d1 create notion-intervals-sync      # paste database_id into wrangler.jsonc
pnpm db:init                                    # creates the users table
```

Edit `wrangler.jsonc`: set `APP_URL` (your workers.dev URL or custom domain, no trailing slash) and `SUPPORT_URL`.

Set the secrets:

```bash
pnpm wrangler secret put NOTION_CLIENT_ID
pnpm wrangler secret put NOTION_CLIENT_SECRET
pnpm wrangler secret put INTERVALS_CLIENT_ID
pnpm wrangler secret put INTERVALS_CLIENT_SECRET
openssl rand -base64 32 | pnpm wrangler secret put ENCRYPTION_KEY
openssl rand -hex 32    | pnpm wrangler secret put SESSION_SECRET
echo pending            | pnpm wrangler secret put NOTION_WEBHOOK_TOKEN   # replaced in step 4
pnpm run deploy                                    # not `pnpm deploy`: that is a pnpm built-in
```

### 4. Verify the Notion webhook (once, ever)

1. In another terminal: `pnpm wrangler tail`
2. In the Notion integration → **Webhooks** → add `https://YOUR-WORKER-URL/notion/events` and subscribe to page events
   (`page.created`, `page.properties_updated`, `page.deleted`, `page.undeleted`, `page.moved`)
3. The tail shows `NOTION VERIFICATION TOKEN: secret_…`. Paste it into Notion's **Verify** dialog, then
   `pnpm wrangler secret put NOTION_WEBHOOK_TOKEN` with the same value.

That single verification covers every user. Users only ever click "Connect Notion" and "Connect Intervals.icu".

Note: Notion only lets you change the webhook URL before verification, so use your final URL.

## Local development

```bash
cp .dev.vars.example .dev.vars    # fill in values; APP_URL=http://localhost:8787
pnpm db:init:local
pnpm dev
pnpm test                          # unit tests: mapping, signatures, encryption, sessions
pnpm typecheck
```

To receive real Notion webhooks locally, expose port 8787 with `cloudflared tunnel --url http://localhost:8787`.

## Security notes

- OAuth tokens are encrypted with AES-GCM before they go into D1.
- Webhooks are rejected unless the HMAC signature matches.
- OAuth flows use a `state` cookie, and sessions are HMAC-signed, HttpOnly, SameSite=Lax cookies.
- **Disconnect** revokes the Intervals.icu token and deletes the user's row. Users should also remove the connection in Notion.
- You're storing training data for EU users, so publish a short privacy policy before you launch.

## Known gaps / next steps

- Intervals.icu issues no refresh tokens. If a token stops working, the user sees "Reconnect Intervals.icu" in `Sync status` and on their account page.
- No retry queue: if Intervals.icu is down, the next edit of the page retries.
- Not yet tested against live Notion and Intervals.icu accounts. Do one full end-to-end run before inviting users.

## License

MIT
