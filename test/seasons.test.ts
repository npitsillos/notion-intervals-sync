// Several seasons: each season page holds its own Sessions table, all inside one Seasons database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiKeyAuth } from "../src/intervals.ts";
import { syncPage, type NotionEvent, type SyncTarget } from "../src/sync.ts";

// Workspace layout, child → parent:
//   root page ─ Seasons db (ds) ─ season A page ─ Sessions A db (ds) ─ session rows
//                               └ season B page ─ Sessions B db (ds)
//                               └ season A page ─ Plan A db (ds) ─ week rows
//   other page ─ Stray db (ds), also with Date + Sync
const DBS: Record<string, any> = {
  seasons: { type: "page_id", page_id: "root" },
  sessionsA: { type: "page_id", page_id: "seasonA" },
  sessionsB: { type: "page_id", page_id: "seasonB" },
  planA: { type: "page_id", page_id: "seasonA" },
  stray: { type: "page_id", page_id: "other" },
};
const row = (db: string) => ({ type: "data_source_id", data_source_id: `${db}-ds`, database_id: db });
const sessionProps = (link: string[] = []) => ({
  Session: { type: "title", title: [{ plain_text: "Easy run" }] },
  Date: { type: "date", date: { start: "2027-01-05" } },
  Sport: { type: "select", select: { name: "Run" } },
  Sync: { type: "checkbox", checkbox: true },
  Workout: { type: "relation", relation: link.map((id) => ({ id })) },
});
const PAGES: Record<string, any> = {
  root: { parent: { type: "workspace", workspace: true }, properties: {} },
  other: { parent: { type: "workspace", workspace: true }, properties: {} },
  seasonA: { parent: row("seasons"), properties: { Season: { type: "title", title: [] } } },
  seasonB: { parent: row("seasons"), properties: { Season: { type: "title", title: [] } } },
  sessionA: { parent: row("sessionsA"), properties: sessionProps() },
  sessionB: { parent: row("sessionsB"), properties: sessionProps() },
  twoLinks: { parent: row("sessionsA"), properties: sessionProps(["w1", "w2"]) },
  week: { parent: row("planA"), properties: { Week: { type: "title", title: [] }, "Week Start": { type: "date" } } },
  strayRow: { parent: row("stray"), properties: sessionProps() },
  w1: {
    parent: { type: "page_id", page_id: "root" },
    properties: { Steps: { type: "rich_text", rich_text: [{ plain_text: "- 30m Z2 HR" }] } },
  },
  w2: { parent: { type: "page_id", page_id: "root" }, properties: {} },
};

function setup(scopeId: string | null, botId: string) {
  const statuses: Record<string, string> = {};
  const notion: any = {
    pages: {
      retrieve: async ({ page_id }: any) => ({ id: page_id, ...PAGES[page_id] }),
      update: async (a: any) => (statuses[a.page_id] = a.properties["Sync status"].rich_text[0].text.content),
    },
    databases: { retrieve: async ({ database_id }: any) => ({ id: database_id, parent: DBS[database_id] }) },
  };
  const target: SyncTarget = {
    label: "test",
    botId, // also the scope cache key: a fresh one per test
    scopeId,
    intervalsAuth: async () => apiKeyAuth("k"),
    withNotion: (fn) => fn(notion),
    onIntervalsAuthError: async () => "bad key",
  };
  const sent: any[] = [];
  globalThis.fetch = (async (_url: string, init: any) => {
    sent.push(...JSON.parse(init.body));
    return new Response("[]", { status: 200 });
  }) as any;
  const sync = (page: string) =>
    syncPage(target, {
      id: "e",
      timestamp: "",
      workspace_id: "w",
      type: "page.properties_updated",
      authors: [{ id: "me", type: "person" }],
      entity: { id: page, type: "page" },
    } satisfies NotionEvent);
  return { sync, sent, statuses };
}

test("with a Seasons scope, every season's sessions sync; Plan rows and stray tables don't", async () => {
  const { sync, sent } = setup("seasons", "bot-a");
  for (const p of ["sessionA", "sessionB", "week", "strayRow"]) await sync(p);
  assert.deepEqual(
    sent.map((e) => e.external_id),
    ["sessionA", "sessionB"],
  );
});

test("the scope can be the Seasons data source id, with dashes", async () => {
  const { sync, sent } = setup("seasons-ds", "bot-b");
  await sync("sessionB");
  assert.equal(sent.length, 1);
});

test("an old single-Sessions-database scope still works", async () => {
  const { sync, sent } = setup("sessionsA", "bot-c");
  await sync("sessionA");
  await sync("sessionB");
  assert.deepEqual(
    sent.map((e) => e.external_id),
    ["sessionA"],
  );
});

test("without a scope, any table with Date + Sync syncs; Plan rows still don't", async () => {
  const { sync, sent } = setup(null, "bot-d");
  for (const p of ["sessionA", "week", "strayRow"]) await sync(p);
  assert.deepEqual(
    sent.map((e) => e.external_id),
    ["sessionA", "strayRow"],
  );
});

test("two linked workouts: the first is used and the status warns", async () => {
  const { sync, sent, statuses } = setup("seasons", "bot-e");
  await sync("twoLinks");
  assert.match(sent[0].description, /30m Z2 HR/);
  assert.match(statuses.twoLinks, /more than one workout linked/);
});
