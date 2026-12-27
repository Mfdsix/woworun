import type { WalkSession } from "./types";

export type ActivityKind = "race" | "training";

/** Races are 5 km and up — matches the ≥5k streak logic. */
export const RACE_MIN_METERS = 5000;

/**
 * Walks before this year are legacy data and default to "race" — the
 * training/race split only applies to activities from 2027 onward.
 */
export const RACE_DEFAULT_YEAR = 2027;

/**
 * Two-way activity split:
 * - "race"     — 5 km and up (and everything logged before 2027)
 * - "training" — everything under 5 km from 2027 onward
 */
export function activityKind(
  walk: Pick<WalkSession, "startLocal" | "distanceM">,
): ActivityKind {
  const year = Number(walk.startLocal.slice(0, 4));
  if (Number.isFinite(year) && year < RACE_DEFAULT_YEAR) return "race";
  return walk.distanceM >= RACE_MIN_METERS ? "race" : "training";
}
