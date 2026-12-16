# Privacy policy

_Last updated: 16 December 2026_

This policy covers **Notion → Intervals.icu Sync** ("the app"): the hosted version run by Nikolas Pitsillos, and the open-source code you can run yourself.

## In short

- The app copies the training sessions you mark **Sync** in Notion to your Intervals.icu calendar. That's all it does.
- It **never reads** your activities, health, wellness or fitness data from Intervals.icu. It only asks for permission to write to your calendar (`CALENDAR:WRITE`).
- It doesn't store the content of your Notion pages. It stores only what it needs to stay connected: encrypted access tokens and a few ids.
- **Disconnect** on your account page deletes everything the app stores about you.
- No ads, no analytics, no tracking, and your data is never sold or shared for marketing.

## Self-hosted

If you run the app yourself, your data goes directly between your Notion workspace, your copy of the app and Intervals.icu. Nothing passes through the hosted version or its operator. You control your own keys and logs, and the rest of this policy doesn't apply to you.

## What the hosted version stores

One record per connection:

| Data                                                        | Why                                                         |
| ----------------------------------------------------------- | ----------------------------------------------------------- |
| Notion access and refresh tokens, **encrypted** (AES-GCM)   | To read your sessions and write the Sync status back        |
| Notion workspace id and name, the app's Notion bot id       | To match incoming Notion notifications to your account      |
| The id of the template copy or Sessions table you connected | To sync only the tables you chose                           |
| Intervals.icu access token, **encrypted**                   | To add, update and remove planned workouts on your calendar |
| Intervals.icu athlete id and name                           | To show who is connected on your account page               |
| Connection status and timestamps                            | To tell you when you need to reconnect                      |

## What it processes but doesn't store

When you change a page that the app has access to, Notion notifies the app. The app then:

1. Reads that page. If it's a session with **Sync** ticked, it also reads the workout it links to.
2. Sends the workout (name, date, sport, steps, duration, notes) to your Intervals.icu calendar.
3. Writes a short **Sync status** back to the Notion page.

The page content is held in memory only while this happens, and isn't saved. The app ignores pages that aren't sessions.

## Cookies

Only cookies that are needed for the app to work. There are no tracking cookies.

- `sid`: keeps you signed in to your account page (30 days).
- `oauth_state` and `pkce`: protect the Notion and Intervals.icu connection steps (10 minutes).

## Logs

The hosting provider keeps short-lived technical logs (requests and errors) to keep the service running and to fix problems. They may contain Notion page ids and error messages, but not your access tokens. They're deleted automatically after a short period.

## Who else is involved

- **Notion** and **Intervals.icu**: the services you connect. Their own privacy policies apply to the data they hold.
- **Cloudflare**: hosts the app and its database.

Data isn't shared with anyone else, unless the law requires it.

## Deleting your data

- **Disconnect** on your account page revokes the app's Intervals.icu access and deletes your record straight away.
- To remove the app's access to Notion as well, remove the connection in Notion (**Settings → Connections**).
- Workouts already on your Intervals.icu calendar stay there until you delete them. To remove them first, untick **Sync** on those sessions before you disconnect.

## Your rights

If you're in the EU or UK, you can ask to access, correct or delete your data, or object to how it's processed. The app processes your data only to provide the service you asked for. Disconnecting deletes it, which also covers erasure. For anything else, open an issue at https://github.com/npitsillos/notion-intervals-sync/issues and ask for a private contact. You can also complain to your local data protection authority.

## Changes

Changes to this policy are published in this file, and the history is kept in the repository.
