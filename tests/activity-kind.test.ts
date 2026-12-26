import assert from "node:assert/strict";
import test from "node:test";
import { activityKind, RACE_MIN_METERS } from "../lib/strava/activity-kind";

test("walks before 2027 default to race", () => {
  assert.equal(activityKind({ startLocal: "2026-11-16T16:54:00+07:00", distanceM: 3000 }), "race");
  assert.equal(activityKind({ startLocal: "2019-01-01T05:00:00+07:00", distanceM: 500 }), "race");
});

test("from 2027 on, race means 5 km and up", () => {
  assert.equal(activityKind({ startLocal: "2027-01-03T06:00:00+07:00", distanceM: RACE_MIN_METERS }), "race");
  assert.equal(activityKind({ startLocal: "2027-06-20T17:00:00+07:00", distanceM: 10_600 }), "race");
  assert.equal(activityKind({ startLocal: "2027-06-20T17:00:00+07:00", distanceM: 4999 }), "training");
});
