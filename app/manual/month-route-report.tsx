"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatDuration, formatKm, formatPace, formatShortDate } from "@/lib/format";
import type { WalkSession } from "@/lib/strava/types";
import { projectPoints, RouteExplorer, type RoutePoint } from "./route-map";

const VIEW = 1000;
const ACCENT = "#fc4c02";

/** Tiny flat map of one route — the "report photo" of a walk. */
function MiniRoute({ points }: { points: RoutePoint[] }) {
  const projected = useMemo(() => projectPoints(points), [points]);
  const path = projected
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const first = projected[0];
  const last = projected[projected.length - 1];

  return (
    <svg
      className="report-mini"
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="Route mini map"
    >
      <path
        d={path}
        fill="none"
        stroke={ACCENT}
        strokeWidth={34}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.9}
      />
      <circle cx={first.x} cy={first.y} r={28} fill="#34c759" />
      <circle cx={last.x} cy={last.y} r={28} fill="#f4f4f5" stroke={ACCENT} strokeWidth={12} />
    </svg>
  );
}

/**
 * Monthly GPX report: every walk of the browsed month with its attached
 * route drawn as a mini map, plus the walk's stats. Rows with a route open
 * the full interactive explorer.
 */
export function MonthRouteReport({
  walks,
  monthLabel,
  routes,
  onFetchRoute,
  onClose,
}: {
  /** walks of the browsed month, newest first */
  walks: WalkSession[];
  monthLabel: string;
  /** route cache from the dashboard — undefined = not fetched, null = no GPX */
  routes: Record<string, RoutePoint[] | null>;
  onFetchRoute: (activityId: string) => Promise<RoutePoint[] | null>;
  onClose: () => void;
}) {
  const [explorerId, setExplorerId] = useState<string | null>(null);
  const triedRef = useRef<Set<string>>(new Set());
  const explorerOpenRef = useRef(false);
  explorerOpenRef.current = explorerId !== null;

  // Fetch every missing route of the month once the report is open.
  useEffect(() => {
    for (const walk of walks) {
      if (triedRef.current.has(walk.id)) continue;
      triedRef.current.add(walk.id);
      void onFetchRoute(walk.id);
    }
  }, [walks, onFetchRoute]);

  // Body lock with a shared counter — safe when another overlay holds one.
  useEffect(() => {
    const w = window as typeof window & { __bodyLocks?: number };
    w.__bodyLocks = (w.__bodyLocks ?? 0) + 1;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      // Explorer handles its own Escape — don't close the report behind it.
      if (event.key === "Escape" && !explorerOpenRef.current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      w.__bodyLocks = Math.max(0, (w.__bodyLocks ?? 1) - 1);
      if (!w.__bodyLocks) document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const routed = walks.filter((walk) => (routes[walk.id] ?? null) !== null);
  const routedKm = routed.reduce((sum, walk) => sum + walk.distanceM, 0);
  const explorerWalk = explorerId ? (walks.find((walk) => walk.id === explorerId) ?? null) : null;
  const explorerRoute = explorerId ? (routes[explorerId] ?? null) : null;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="report-dialog" role="dialog" aria-modal="true" aria-label="Monthly GPX route report">
        <div className="modal-head">
          <div>
            <p className="wl-kicker">GPX route report</p>
            <h2 className="heading">{monthLabel}</h2>
          </div>
          <button className="wl-btn wl-btn-ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <p className="report-meta">
          {routed.length}/{walks.length} walks with GPX · {formatKm(routedKm)} km tracked
        </p>

        <div className="report-list">
          {walks.map((walk) => {
            const route = routes[walk.id];
            const pace = walk.movingTimeS / (walk.distanceM / 1000);
            return (
              <button
                key={walk.id}
                type="button"
                className="report-row"
                disabled={!route}
                title={route ? "Open interactive route" : route === undefined ? "Loading route…" : "No GPX attached"}
                onClick={() => route && setExplorerId(walk.id)}
              >
                {route ? (
                  <MiniRoute points={route} />
                ) : (
                  <span className="report-mini-empty">
                    {route === undefined ? "Loading…" : "No GPX"}
                  </span>
                )}
                <span className="report-info">
                  <span className="report-name">{walk.name}</span>
                  <span className="report-date">
                    {formatShortDate(walk.startLocal)} · {walk.startLocal.slice(11, 16)}
                  </span>
                  <span className="report-stats">
                    {formatKm(walk.distanceM)} km · {formatDuration(walk.movingTimeS)} ·{" "}
                    {formatPace(pace)}/km
                  </span>
                </span>
                {route && (
                  <svg
                    className="report-chevron"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m9 18 6-6-6-6" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {explorerWalk && explorerRoute && (
        <RouteExplorer
          points={explorerRoute}
          walk={explorerWalk}
          onClose={() => setExplorerId(null)}
        />
      )}
    </div>
  );
}
