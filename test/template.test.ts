// The full template: Sessions linked to a Workouts library, steps fallback, bricks.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isWorkoutSchema,
  libraryWorkout,
  linkedWorkoutId,
  pageToAction,
  splitBrickSteps,
  type IntervalsEvent,
} from "../src/mapping.ts";

const title = (t: string) => ({ type: "title", title: [{ plain_text: t }] });
const text = (t: string) => ({ type: "rich_text", rich_text: t ? [{ plain_text: t }] : [] });
const select = (n: string) => ({ type: "select", select: { name: n } });
const date = (d: string) => ({ type: "date", date: { start: d } });
const check = (c: boolean) => ({ type: "checkbox", checkbox: c });
const num = (n: number | null) => ({ type: "number", number: n });
const rel = (...ids: string[]) => ({ type: "relation", relation: ids.map((id) => ({ id })) });

const ID = "s-1";
const session = (props: Record<string, any>) => ({
  id: ID,
  properties: {
    Session: title("Threshold ride"),
    Date: date("2027-01-05"),
    Sport: select("Bike"),
    "Planned Duration (min)": num(null),
    "Brick Run (min)": num(null),
    Steps: text(""),
    Notes: text(""),
    Sync: check(true),
    Workout: rel("lib-1"),
    ...props,
  },
});

const library = libraryWorkout({
  id: "lib-1",
  properties: {
    Workout: title("Bike · Threshold 4×8"),
    Sport: select("Bike"),
    Steps: text("4x\n- 8m 95-100%\n- 3m 55%"),
    "Duration (min)": num(69),
  },
});

function upsert(r: ReturnType<typeof pageToAction>): { events: IntervalsEvent[]; removeIds: string[] } {
  assert.equal(r.action, "upsert", JSON.stringify(r));
  return r as any;
}

test("library workout is read by property type", () => {
  assert.deepEqual(library, {
    name: "Bike · Threshold 4×8",
    sport: "Bike",
    steps: "4x\n- 8m 95-100%\n- 3m 55%",
    durationMin: 69,
  });
});

test("session links to its library workout", () => {
  assert.equal(linkedWorkoutId(session({})), "lib-1");
  assert.equal(linkedWorkoutId(session({ Workout: rel() })), null);
  assert.equal(linkedWorkoutId(session({ Workout: text("- 10m 60%") })), null); // simple template
});

test("session without steps uses the library steps, keeps its own name", () => {
  const { events, removeIds } = upsert(pageToAction(session({}), library));
  assert.equal(events.length, 1);
  assert.equal(events[0].name, "Threshold ride");
  assert.equal(events[0].description, "4x\n- 8m 95-100%\n- 3m 55%");
  assert.equal(events[0].moving_time, undefined, "structured steps: Intervals.icu works out the duration");
  assert.deepEqual(removeIds, ["s-1-run"], "clears a run half left from when this was a brick");
});

test("session steps override the library", () => {
  const { events } = upsert(pageToAction(session({ Steps: text("3x\n- 8m 95-100%\n- 3m 55%") }), library));
  assert.match(events[0].description, /^3x/);
});

test("no steps anywhere: timed workout from the planned duration", () => {
  const { events } = upsert(
    pageToAction(session({ Sport: select("Strength"), "Planned Duration (min)": num(40), Workout: rel() }), null),
  );
  assert.equal(events[0].type, "WeightTraining");
  assert.equal(events[0].moving_time, 2400);
  assert.equal(events[0].description, "");
});

test("notes come first and their bullets can't be read as steps", () => {
  const { events } = upsert(pageToAction(session({ Notes: text("Keep cadence high\n- no surging") }), library));
  assert.equal(events[0].description, "Keep cadence high\n• no surging\n\n4x\n- 8m 95-100%\n- 3m 55%");
});

test("brick with a Run section becomes a ride and a run", () => {
  const steps = "Bike\n- 10m ramp 50-70%\n- 50m 70-80%\n\nRun\n- 20m Z3 HR";
  const { events, removeIds } = upsert(
    pageToAction(session({ Session: title("Brick"), Sport: select("Brick"), Steps: text(steps), Workout: rel() })),
  );
  assert.deepEqual(removeIds, []);
  assert.deepEqual(
    events.map((e) => [e.type, e.name, e.external_id, e.description]),
    [
      ["Ride", "Brick (bike)", "s-1", "Bike\n- 10m ramp 50-70%\n- 50m 70-80%"],
      ["Run", "Brick (run)", "s-1-run", "- 20m Z3 HR"],
    ],
  );
});

test("brick with only durations splits the time", () => {
  const { events } = upsert(
    pageToAction(
      session({
        Sport: select("Brick"),
        "Planned Duration (min)": num(80),
        "Brick Run (min)": num(20),
        Workout: rel(),
      }),
    ),
  );
  assert.deepEqual(
    events.map((e) => [e.type, e.moving_time]),
    [
      ["Ride", 3600],
      ["Run", 1200],
    ],
  );
});

test("brick with nothing to split stays one ride", () => {
  const { events } = upsert(
    pageToAction(session({ Sport: select("Brick"), Steps: text("- 60m 70%"), Workout: rel() })),
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "Ride");
});

test("splitBrickSteps only splits on a line that is just 'Run'", () => {
  assert.deepEqual(splitBrickSteps("- 60m 70%\nrun:\n- 20m Z2 HR"), { bike: "- 60m 70%", run: "- 20m Z2 HR" });
  assert.deepEqual(splitBrickSteps("Run off the bike\n- 20m Z2 HR"), {
    bike: "Run off the bike\n- 20m Z2 HR",
    run: "",
  });
});

test("workout database detection by schema", () => {
  assert.ok(isWorkoutSchema({ Session: {}, Date: {}, Sync: {} }));
  assert.ok(!isWorkoutSchema({ Week: {}, "Week Start": {}, Period: {} })); // Plan
  assert.ok(!isWorkoutSchema({ Workout: {}, Steps: {}, Sport: {} })); // Workouts library
});
