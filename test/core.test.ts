import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { decrypt, encrypt, makeSession, readSession, verifyNotionSignature } from "../src/crypto.ts";
import { pageToAction, sportToType } from "../src/mapping.ts";

const page = (props: Record<string, any>, extra: Record<string, any> = {}) => ({
  id: "1a2b3c4d-0000-0000-0000-000000000001",
  properties: props,
  ...extra,
});
const title = (t: string) => ({ type: "title", title: [{ plain_text: t }] });
const text = (t: string) => ({ type: "rich_text", rich_text: [{ plain_text: t }] });
const select = (n: string) => ({ type: "select", select: { name: n } });
const date = (d: string) => ({ type: "date", date: { start: d } });
const check = (c: boolean) => ({ type: "checkbox", checkbox: c });

test("ticked page with date becomes an Intervals.icu workout", () => {
  const r = pageToAction(
    page({
      Name: title("Sweet spot 3x15"),
      Date: date("2026-12-20"),
      Sport: select("Bike"),
      Workout: text("- 10m 60%\n3x\n- 15m 90%\n- 5m 55%"),
      Sync: check(true),
    }),
  );
  assert.equal(r.action, "upsert");
  if (r.action !== "upsert") return;
  assert.deepEqual(r.removeIds, []);
  assert.deepEqual(r.events[0], {
    category: "WORKOUT",
    start_date_local: "2026-12-20T00:00:00",
    type: "Ride",
    name: "Sweet spot 3x15",
    description: "- 10m 60%\n\n3x\n- 15m 90%\n- 5m 55%", // a blank line is added before each section
    external_id: "1a2b3c4d-0000-0000-0000-000000000001",
  });
});

test("datetime with timezone is trimmed to local time", () => {
  const r = pageToAction(page({ Date: date("2026-12-20T06:30:00.000+02:00"), Sync: check(true) }));
  assert.equal(r.action === "upsert" && r.events[0].start_date_local, "2026-12-20T06:30:00");
});

test("unticked, trashed, missing date, missing checkbox", () => {
  assert.equal(pageToAction(page({ Date: date("2026-12-20"), Sync: check(false) })).action, "remove");
  assert.equal(pageToAction(page({ Sync: check(true) }, { in_trash: true })).action, "remove");
  assert.equal(pageToAction(page({ Sync: check(true) })).action, "skip");
  assert.equal(pageToAction(page({ Date: date("2026-12-20") })).action, "skip");
});

test("sport mapping", () => {
  assert.equal(sportToType("Run"), "Run");
  assert.equal(sportToType("swim"), "Swim");
  assert.equal(sportToType("Strength"), "WeightTraining");
  assert.equal(sportToType("Rowing"), "Rowing");
  assert.equal(sportToType(""), "Ride");
});

test("Notion signature matches Node's HMAC", async () => {
  const token = "test-webhook-token-not-a-real-secret";
  const raw = '{"id":"e1","type":"page.created","workspace_id":"w1","entity":{"id":"p1","type":"page"}}';
  const header = "sha256=" + createHmac("sha256", token).update(raw).digest("hex");
  assert.ok(await verifyNotionSignature(raw, header, token));
  assert.ok(!(await verifyNotionSignature(raw + " ", header, token)));
  assert.ok(!(await verifyNotionSignature(raw, null, token)));
});

test("token encryption round-trips", async () => {
  const key = randomBytes(32).toString("base64");
  const blob = await encrypt("ntn_abc123", key);
  assert.notEqual(blob, "ntn_abc123");
  assert.equal(await decrypt(blob, key), "ntn_abc123");
  await assert.rejects(decrypt(blob, randomBytes(32).toString("base64")));
});

test("session cookie verifies and rejects tampering", async () => {
  const s = await makeSession("user1", "s3cret");
  assert.equal(await readSession(s, "s3cret"), "user1");
  assert.equal(await readSession(s.replace("user1", "user2"), "s3cret"), null);
  assert.equal(await readSession(s, "other"), null);
});

test("events written only by any of our bots are ignored (no ping-pong between users)", async () => {
  const { authoredOnlyBy } = await import("../src/sync.ts");
  const ours = new Set(["botA", "botB"]);
  const ev = (authors: { id: string; type: string }[]) => ({
    id: "e",
    timestamp: "",
    workspace_id: "w",
    type: "page.properties_updated",
    authors,
  });
  assert.ok(authoredOnlyBy(ev([{ id: "botB", type: "bot" }]), ours));
  assert.ok(
    authoredOnlyBy(
      ev([
        { id: "botA", type: "bot" },
        { id: "botB", type: "bot" },
      ]),
      ours,
    ),
  );
  assert.ok(
    !authoredOnlyBy(
      ev([
        { id: "botB", type: "bot" },
        { id: "u1", type: "person" },
      ]),
      ours,
    ),
  );
  assert.ok(!authoredOnlyBy(ev([{ id: "otherBot", type: "bot" }]), ours));
  assert.ok(!authoredOnlyBy(ev([]), ours));
});

test("webhook reader: bad json 400, verification 200, bad signature 401, valid → event", async () => {
  const { readNotionWebhook } = await import("../src/webhook.ts");
  const post = (body: string, sig?: string) =>
    new Request("https://x/notion/events", { method: "POST", body, headers: sig ? { "X-Notion-Signature": sig } : {} });
  const token = "secret_abc";
  const raw = '{"id":"e1","type":"page.created","workspace_id":"w1","entity":{"id":"p1","type":"page"}}';
  const sig = "sha256=" + createHmac("sha256", token).update(raw).digest("hex");

  const status = (r: any) => ("response" in r ? r.response.status : "event");
  assert.equal(status(await readNotionWebhook(post("{oops"), token)), 400);
  assert.equal(status(await readNotionWebhook(post('{"verification_token":"secret_x"}'), token)), 200);
  assert.equal(status(await readNotionWebhook(post(raw, "sha256=bad"), token)), 401);
  const ok = await readNotionWebhook(post(raw, sig), token);
  assert.equal("event" in ok && ok.event.entity?.id, "p1");
});

test("PKCE challenge is base64url(SHA-256(verifier))", async () => {
  const { pkcePair } = await import("../src/crypto.ts");
  const { createHash } = await import("node:crypto");
  const { verifier, challenge } = await pkcePair();
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"));
});
