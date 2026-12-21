// Steps text as written in Notion → Intervals.icu workout text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pageToAction, parseSteps } from "../src/mapping.ts";

test("Notion bullets become steps, blank lines go between sections", () => {
  assert.equal(
    parseSteps("Warm Up\n  • 5m ramp Z1-Z2\nMain\n  • 45m Z2\nCooldown\n  • 5m Z1"),
    "Warm Up\n- 5m ramp Z1-Z2\n\nMain\n- 45m Z2\n\nCooldown\n- 5m Z1",
  );
});

test("one set per line: commas split steps, Nx makes a repeat block", () => {
  assert.equal(parseSteps("• 10m Z2\n• 4x 4m Z4, 2m Z1\n• 10m Z1"), "- 10m Z2\n\n4x\n- 4m Z4\n- 2m Z1\n\n- 10m Z1");
});

test("lines without bullets, and a one-step repeat", () => {
  assert.equal(parseSteps("10m Z2, 5m Z3\n5x 1m Z5"), "- 10m Z2\n- 5m Z3\n\n5x\n- 1m Z5");
});

test("text from the Intervals.icu builder comes out the same", () => {
  const native = "Warmup\n- 10m 55-65%\n\nMain set 4x\n- 8m 95-100%\n- 3m 55%\n\nCooldown\n- 10m 50%";
  assert.equal(parseSteps(native), native);
  assert.equal(parseSteps("4x\n- 8m 95-100%\n- 3m 55%"), "4x\n- 8m 95-100%\n- 3m 55%");
});

test("header followed by a one-line repeat", () => {
  assert.equal(
    parseSteps("Warm Up\n• 10m ramp Z1-Z2\nMain\n• 3x 10m Z3, 2m Z1"),
    "Warm Up\n- 10m ramp Z1-Z2\n\nMain\n\n3x\n- 10m Z3\n- 2m Z1",
  );
});

test("bulleted steps with a cue before the duration stay steps", () => {
  const native =
    "Warmup\n- Easy 12m Z1-Z2 HR\n\nCadence strides 6x\n- Quick feet 180 spm 20s\n- Recovery jog 1m40s Z1-Z2 HR";
  assert.equal(parseSteps(native), native);
  assert.equal(
    parseSteps("Spin-ups 6x\n  • Spin-up 30s 55% 100-120rpm\n  • Easy 2m30s 60%"),
    "Spin-ups 6x\n- Spin-up 30s 55% 100-120rpm\n- Easy 2m30s 60%",
  );
  assert.equal(parseSteps("• Hard 5m 100%, Easy 2m 50%"), "- Hard 5m 100%\n- Easy 2m 50%");
  assert.equal(parseSteps("Hard 5m 100%"), "Hard 5m 100%", "no bullet: still a header");
});

test("a comma part without a duration stays with its step", () => {
  assert.equal(parseSteps("• 5m Z2 easy, relaxed, 5m Z3"), "- 5m Z2 easy, relaxed\n- 5m Z3");
});

test("durations and distances", () => {
  for (const s of ["30s 120%", "1h30m Z2", "1.5km Z3 Pace", "400mtr 90% Pace", "100yd easy", "10' Z2"]) {
    assert.equal(parseSteps(`• ${s}`), `- ${s}`, s);
  }
  for (const h of ["4x", "3 x", "Main set 4x", "Spin-ups 6x"]) {
    assert.equal(parseSteps(`• ${h}`), h, h);
  }
});

test("extra blank lines collapse, nothing is added at the ends", () => {
  assert.equal(parseSteps("\n\n• 10m Z2\n\n\n\n• 5m Z1\n\n"), "- 10m Z2\n\n- 5m Z1");
  assert.equal(parseSteps(""), "");
});

test("bullet brick still splits into a ride and a run", () => {
  const r = pageToAction({
    id: "b-1",
    properties: {
      Session: { type: "title", title: [{ plain_text: "Brick" }] },
      Date: { type: "date", date: { start: "2027-01-05" } },
      Sport: { type: "select", select: { name: "Brick" } },
      Steps: { type: "rich_text", rich_text: [{ plain_text: "• 60m Z2\n• Run\n• 15m Z2, 5m Z3" }] },
      Sync: { type: "checkbox", checkbox: true },
    },
  });
  assert.equal(r.action, "upsert");
  assert.deepEqual(
    (r as any).events.map((e: any) => [e.type, e.description]),
    [
      ["Ride", "- 60m Z2"],
      ["Run", "- 15m Z2\n- 5m Z3"],
    ],
  );
});
