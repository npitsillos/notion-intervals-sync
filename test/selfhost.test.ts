import { test } from "node:test";
import assert from "node:assert/strict";
import { apiKeyAuth, bearerAuth } from "../src/intervals.ts";
import { extractNotionId } from "../src/mapping.ts";
import { syncPage, type NotionEvent, type SyncTarget } from "../src/sync.ts";

const ID = "1a2b3c4d5e6f40718293a4b5c6d7e8f9";

test("extractNotionId accepts ids and pasted URLs", () => {
  assert.equal(extractNotionId(ID), ID);
  assert.equal(extractNotionId("1a2b3c4d-5e6f-4071-8293-a4b5c6d7e8f9"), ID);
  assert.equal(
    extractNotionId(`https://www.notion.so/me/Bad-Training-Plan-${ID}?v=ffffffffffffffffffffffffffffffff`),
    ID,
  );
  assert.equal(extractNotionId(`https://www.notion.so/${ID}`), ID);
  assert.equal(extractNotionId("not an id"), null);
});

test("Intervals.icu auth headers", () => {
  assert.equal(bearerAuth("tok"), "Bearer tok");
  assert.equal(apiKeyAuth("k3y"), "Basic " + Buffer.from("API_KEY:k3y").toString("base64"));
});

// ---- shared sync core, driven through a fake target --------------------------

const BOT = "bot-1";
const PAGE = "page-1";

function fakeTarget(statuses: string[]): SyncTarget {
  const notion: any = {
    pages: {
      retrieve: async () => ({
        id: PAGE,
        parent: { type: "database_id", database_id: "db1" },
        properties: {
          Name: { type: "title", title: [{ plain_text: "Easy run" }] },
          Date: { type: "date", date: { start: "2026-12-20" } },
          Sport: { type: "select", select: { name: "Run" } },
          Sync: { type: "checkbox", checkbox: true },
        },
      }),
      update: async (args: any) => statuses.push(args.properties["Sync status"].rich_text[0].text.content),
    },
  };
  return {
    label: "test",
    botId: BOT,
    scopeId: null,
    intervalsAuth: async () => apiKeyAuth("k3y"),
    withNotion: (fn) => fn(notion),
    onIntervalsAuthError: async () => "bad key",
  };
}

const event = (authors: NotionEvent["authors"]): NotionEvent => ({
  id: "e1",
  timestamp: "2026-12-16T10:00:00Z",
  workspace_id: "w1",
  type: "page.properties_updated",
  authors,
  entity: { id: PAGE, type: "page" },
});

function stubFetch(status: number) {
  const calls: { url: string; init: any }[] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    calls.push({ url, init });
    return new Response(status === 200 ? '[{"id":1}]' : "nope", { status });
  }) as any;
  return calls;
}

test("ticked page is upserted with the API key and status is written back", async () => {
  const calls = stubFetch(200);
  const statuses: string[] = [];
  await syncPage(fakeTarget(statuses), event([{ id: "person-1", type: "person" }]));

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/athlete\/0\/events\/bulk\?upsert=true$/);
  assert.equal(calls[0].init.headers.Authorization, apiKeyAuth("k3y"));
  assert.equal(JSON.parse(calls[0].init.body)[0].type, "Run");
  assert.match(statuses[0], /^✓ On Intervals\.icu/);
});

test("events authored only by our bot are ignored", async () => {
  const calls = stubFetch(200);
  await syncPage(fakeTarget([]), event([{ id: BOT, type: "bot" }]));
  assert.equal(calls.length, 0);
});

test("rejected credentials surface the target's message", async () => {
  stubFetch(401);
  const statuses: string[] = [];
  await syncPage(fakeTarget(statuses), event([{ id: "person-1", type: "person" }]));
  assert.deepEqual(statuses, ["⚠ bad key"]);
});

test("rate limited once with a short Retry-After: waits and retries", async () => {
  let n = 0;
  globalThis.fetch = (async (_url: string, init: any) => {
    n++;
    assert.match(init.headers["User-Agent"], /notion-intervals-sync/);
    return n === 1
      ? new Response("slow down", { status: 429, headers: { "Retry-After": "0" } })
      : new Response('[{"id":1}]', { status: 200 });
  }) as any;
  const statuses: string[] = [];
  await syncPage(fakeTarget(statuses), event([{ id: "person-1", type: "person" }]));
  assert.equal(n, 2);
  assert.match(statuses[0], /^✓ On Intervals\.icu/);
});

test("rate limited with a long Retry-After: no wait, status says so", async () => {
  let n = 0;
  globalThis.fetch = (async () => {
    n++;
    return new Response("slow down", { status: 429, headers: { "Retry-After": "900" } });
  }) as any;
  const statuses: string[] = [];
  await syncPage(fakeTarget(statuses), event([{ id: "person-1", type: "person" }]));
  assert.equal(n, 1);
  assert.match(statuses[0], /rate limit/);
});
