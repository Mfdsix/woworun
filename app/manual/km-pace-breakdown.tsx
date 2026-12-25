"use client";

import { useMemo } from "react";
import { cumulativeDistancesM } from "@/lib/gpx";
import { formatPace } from "@/lib/format";
import type { RoutePoint } from "./route-map";

type Split = {
  km: number;
  paceSecPerKm: number;
  distanceKm: number;
};

/**
 * Per-kilometer pace splits for the walk detail, computed from the GPX
 * timestamps. Fastest and slowest kilometers are highlighted. Chips are
 * clickable: selecting one highlights that km slice on the route map.
 */
export function KmPaceBreakdown({
  points,
  activeKm = null,
  onSelectKm,
}: {
  points: RoutePoint[];
  activeKm?: number | null;
  onSelectKm?: (km: number) => void;
}) {
  const splits = useMemo<Split[]>(() => {
    if (points.length < 2) return [];
    const cum = cumulativeDistancesM(points);
    const total = cum[cum.length - 1];
    if (total < 1000) return [];

    // Index of each kilometer boundary, then the final (partial) segment.
    const boundaries: number[] = [];
    let km = 1;
    for (let i = 1; i < points.length - 1 && km * 1000 < total; i += 1) {
      if (cum[i] >= km * 1000) {
        boundaries.push(i);
        km += 1;
        i -= 1;
      }
    }
    const idxs = [0, ...boundaries, points.length - 1];

    const out: Split[] = [];
    for (let s = 0; s < idxs.length - 1; s += 1) {
      const fromIdx = idxs[s];
      const toIdx = idxs[s + 1];
      const distanceKm = (cum[toIdx] - cum[fromIdx]) / 1000;
      const seconds = points[toIdx][2] - points[fromIdx][2];
      out.push({
        km: s + 1,
        distanceKm,
        paceSecPerKm: seconds / Math.max(distanceKm, 0.05),
      });
    }
    return out;
  }, [points]);

  if (splits.length === 0) return null;

  const paces = splits.map((split) => split.paceSecPerKm);
  const fastest = Math.min(...paces);
  const slowest = Math.max(...paces);
  const hasSpread = slowest - fastest > 1;

  return (
    <div className="kmb">
      <div className="kmb-head">
        <span className="kmb-title">Pace / km</span>
        <div className="kmb-legend">
          <span>
            <i className="is-fast" />
            Fastest
          </span>
          <span>
            <i className="is-slow" />
            Slowest
          </span>
        </div>
      </div>
      <div className="kmb-row">
        {splits.map((split) => {
          const cls = !hasSpread
            ? ""
            : split.paceSecPerKm === fastest
              ? " is-fast"
              : split.paceSecPerKm === slowest
                ? " is-slow"
                : "";
          const label =
            split.distanceKm < 0.99
              ? `km ${split.km} · ${split.distanceKm.toFixed(1)}`
              : `km ${split.km}`;
          return (
            <button
              className={`kmb-chip${cls}${activeKm === split.km ? " is-active" : ""}`}
              key={split.km}
              type="button"
              aria-pressed={activeKm === split.km}
              aria-label={`Kilometer ${split.km}, pace ${formatPace(split.paceSecPerKm)}`}
              onClick={() => onSelectKm?.(split.km)}
            >
              <span className="kmb-km">{label}</span>
              <span className="kmb-pace">{formatPace(split.paceSecPerKm)}</span>
            </button>
          );
        })}
      </div>
      <p className="kmb-note">*Segments under 1.0 km follow the GPS points.</p>
    </div>
  );
}
