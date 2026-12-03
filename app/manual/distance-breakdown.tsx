"use client";

import { useMemo, useState } from "react";
import { formatDuration, formatKm, formatPace, formatShortDate } from "@/lib/format";
import type { WalkSession } from "@/lib/strava/types";

type Tier = {
  id: string;
  label: string;
  minKm: number;
  maxKm: number;
};

const TIERS: Tier[] = [
  { id: "under5", label: "< 5 km", minKm: 0, maxKm: 5 },
  { id: "5to10", label: "5k – 10k", minKm: 5, maxKm: 10 },
  { id: "10to15", label: "10k – 15k", minKm: 10, maxKm: 15 },
  { id: "15plus", label: "15k+", minKm: 15, maxKm: Number.POSITIVE_INFINITY },
];

/**
 * Monthly distance breakdown: groups the viewed month's walks into distance
 * tiers, shows each tier's share, and expands a drawer listing the walks when
 * a tier is clicked. Selecting a walk jumps to that day's detail.
 */
export function DistanceBreakdown({
  walks,
  monthLabel,
  onSelectDate,
}: {
  walks: WalkSession[];
  monthLabel: string;
  onSelectDate?: (date: string) => void;
}) {
  const [openTierId, setOpenTierId] = useState<string | null>(null);

  const rows = useMemo(() => {
    const total = walks.length;
    return TIERS.map((tier) => {
      const matching = walks.filter((walk) => {
        const km = walk.distanceM / 1000;
        return km >= tier.minKm && km < tier.maxKm;
      });
      return {
        tier,
        matching: [...matching].sort((a, b) => (a.startLocal < b.startLocal ? 1 : -1)),
        pct: total > 0 ? Math.round((matching.length / total) * 100) : 0,
      };
    });
  }, [walks]);

  const openRow = rows.find((row) => row.tier.id === openTierId) ?? null;

  return (
    <section className="brk" aria-label="Distance breakdown">
      <div className="brk-head">
        <h3 className="brk-title">Distance Breakdown</h3>
        {openRow && (
          <button type="button" className="brk-clear" onClick={() => setOpenTierId(null)}>
            Clear filter
          </button>
        )}
      </div>

      <div className="brk-rows">
        {rows.map(({ tier, matching, pct }) => {
          const hasWalks = matching.length > 0;
          const isOpen = openTierId === tier.id;
          return (
            <button
              key={tier.id}
              type="button"
              className={`brk-row${isOpen ? " is-open" : ""}${hasWalks ? "" : " is-empty"}`}
              onClick={() => setOpenTierId(isOpen ? null : tier.id)}
              aria-expanded={isOpen}
              aria-label={`${tier.label}: ${matching.length} ${matching.length === 1 ? "walk" : "walks"} · ${pct}%`}
            >
              <span className="brk-row-top">
                <span className="brk-label">{tier.label}</span>
                <span className="brk-meta">
                  {matching.length} {matching.length === 1 ? "walk" : "walks"} · {pct}%
                </span>
              </span>
              <span className="brk-track">
                <span style={{ width: hasWalks ? `${Math.max(6, pct)}%` : "0%" }} />
              </span>
            </button>
          );
        })}
      </div>

      {openRow && (
        <div className="brk-drawer">
          <div className="brk-drawer-head">
            <span className="brk-drawer-title">
              Walks in {openRow.tier.label} ({openRow.matching.length})
            </span>
            <button type="button" className="brk-drawer-hide" onClick={() => setOpenTierId(null)}>
              Hide
            </button>
          </div>

          {openRow.matching.length === 0 ? (
            <p className="brk-empty">
              No walks recorded in the {openRow.tier.label} range for {monthLabel}.
            </p>
          ) : (
            <div className="brk-walk-list">
              {openRow.matching.map((walk) => (
                <button
                  key={walk.id}
                  type="button"
                  className="brk-walk"
                  onClick={() => onSelectDate?.(walk.startLocal.slice(0, 10))}
                  title={`${walk.name} · open detail`}
                >
                  <span className="brk-walk-left">
                    <span className="brk-walk-km">{formatKm(walk.distanceM)} km</span>
                    <span className="brk-walk-date">{formatShortDate(walk.startLocal)}</span>
                  </span>
                  <span className="brk-walk-meta">
                    {formatDuration(walk.movingTimeS)} ·{" "}
                    {formatPace(walk.movingTimeS / (walk.distanceM / 1000))}/km
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
