import assert from "node:assert/strict";
import test from "node:test";
import type { WalkSession } from "../lib/strava/types";
import { medalMap } from "../app/manual/medals";

function walk(id: string, startLocal: string, distanceM: number): WalkSession {
  return { id, name: id, startLocal, distanceM, movingTimeS: 3600, elapsedTimeS: 3600 };
}

test("10k medals count every walk reaching 10 km, oldest first", () => {
  const medals = medalMap([
    walk("a", "2026-11-01T17:00:00+07:00", 10_000),
    walk("b", "2026-11-02T17:00:00+07:00", 5_000),
    walk("c", "2026-11-03T17:00:00+07:00", 12_300),
    walk("d", "2026-11-04T17:00:00+07:00", 15_000),
  ]);

  assert.deepEqual(
    medals.get("a")?.map((medal) => medal.label),
    ["1st 10k"],
  );
  assert.equal(medals.get("b"), undefined);
  assert.deepEqual(
    medals.get("c")?.map((medal) => medal.label),
    ["2nd 10k"],
  );
  assert.deepEqual(
    medals.get("d")?.map((medal) => medal.label),
    ["Longest run", "3rd 10k"],
  );
});

test("longest run medal goes to the all-time longest walk", () => {
  const medals = medalMap([
    walk("a", "2026-11-01T17:00:00+07:00", 7_000),
    walk("b", "2026-11-02T17:00:00+07:00", 10_500),
    walk("c", "2026-11-03T17:00:00+07:00", 9_000),
  ]);

  assert.deepEqual(
    medals.get("b")?.map((medal) => medal.label),
    ["Longest run", "1st 10k"],
  );
  assert.equal(medals.has("a"), false);
  assert.equal(medals.has("c"), false);
});

test("ties for the longest distance all earn the medal", () => {
  const medals = medalMap([
    walk("a", "2026-11-01T17:00:00+07:00", 8_000),
    walk("b", "2026-11-02T17:00:00+07:00", 8_000),
  ]);

  assert.equal(medals.get("a")?.[0]?.label, "Longest run");
  assert.equal(medals.get("b")?.[0]?.label, "Longest run");
});

test("no medals without walks", () => {
  assert.equal(medalMap([]).size, 0);
});
