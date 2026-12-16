# Running the hosted version

Operator notes for the multi-user version (`src/index.ts`): OAuth sign-in, D1, a few server-rendered pages. Users only ever click "Connect Notion" and "Connect Intervals.icu"; everything below is done once, by you.

## Publishing the template

Publish the Season Planner page to the web with **Allow duplicate as template** turned on. Use that URL as **Notion URL for optional template** in the public integration (step 2) and as `TEMPLATE_URL` in `wrangler.jsonc`. Users who pick **Duplicate template** during sign-in get a copy, and the app limits syncing to that copy.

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

Edit `wrangler.jsonc`: set `APP_URL` (your workers.dev URL or custom domain, no trailing slash), `SUPPORT_URL` and `TEMPLATE_URL`.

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

## Before launch

- You're storing training data for EU users, so publish a short privacy policy.
- Do one full end-to-end run against live Notion and Intervals.icu accounts.
- Read the [Intervals.icu API Terms](https://www.intervals.icu/api-terms/) (in force from 31 Dec 2026): multi-user apps must use OAuth, and Intervals.icu can approve, limit or revoke apps.
- Once it works, email support@intervals.icu to get listed in the public app directory, and upload a logo on the app page.

## Known gaps / next steps

- Intervals.icu issues no refresh tokens. If a token stops working, the user sees "Reconnect Intervals.icu" in `Sync status` and on their account page.
- No retry queue: if Intervals.icu is down, the next edit of the page retries.
- Intervals.icu rate limits for OAuth apps: 100 requests per user per day by default (minimum 5000 a day in total), 1/8 of that per 15 minutes, and 10 calls a second per IP. A sync is 1–2 calls, so this is plenty; a short `Retry-After` is waited for once, otherwise the next edit retries.
- `external_id` only matches events created by the same app. A user who moves between self-hosted (API key) and hosted (OAuth) gets duplicates for already-synced sessions; they should untick Sync first or delete the old events.
- Delivery to Garmin depends on Intervals.icu's own Garmin integration, which is being renegotiated under Garmin's new developer terms (decision expected before April 2027). Calendar, Zwift, Wahoo and Coros are unaffected.
- OAuth token lifetime is undocumented. 401/403 marks the user's Intervals.icu connection as expired and asks them to reconnect.
