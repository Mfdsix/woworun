"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatKm, formatShortDate } from "@/lib/format";
import type { WalkSession } from "@/lib/strava/types";
import { projectPoints, RouteExplorer, type RoutePoint } from "./route-map";
import { ReportShareSheet } from "./report-share-sheet";
import type { RouteReportItem } from "./share-draw";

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
 * route drawn as a mini map, plus the walk's stats. Tapping a tile opens
 * the full interactive explorer; the check button adds it to a selection
 * that can be shared as one image (routes + total km / time / elevation).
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
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [shareOpen, setShareOpen] = useState(false);
  const triedRef = useRef<Set<string>>(new Set());
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = explorerId !== null || shareOpen;

  // Fetch every missing route of the month once the report is open.
  useEffect(() => {
    for (const walk of walks) {
      if (triedRef.current.has(walk.id)) continue;
      triedRef.current.add(walk.id);
      void onFetchRoute(walk.id);
    }
  }, [walks, onFetchRoute]);

  // A new month means a new list — drop any stale selection.
  useEffect(() => {
    setSelectedIds(new Set());
  }, [walks]);

  // Body lock with a shared counter — safe when another overlay holds one.
  useEffect(() => {
    const w = window as typeof window & { __bodyLocks?: number };
    w.__bodyLocks = (w.__bodyLocks ?? 0) + 1;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      // The explorer and share sheet handle their own Escape — don't close
      // the report behind them.
      if (event.key === "Escape" && !overlayOpenRef.current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      w.__bodyLocks = Math.max(0, (w.__bodyLocks ?? 1) - 1);
      if (!w.__bodyLocks) document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  function toggleSelect(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function selectAll() {
    setSelectedIds(new Set(walks.filter((walk) => routes[walk.id]).map((walk) => walk.id)));
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  const routed = walks.filter((walk) => (routes[walk.id] ?? null) !== null);
  const routedKm = routed.reduce((sum, walk) => sum + walk.distanceM, 0);
  const explorerWalk = explorerId ? (walks.find((walk) => walk.id === explorerId) ?? null) : null;
  const explorerRoute = explorerId ? (routes[explorerId] ?? null) : null;

  // Selected walks with a fetched route, in walk order (newest first).
  const shareItems = useMemo<RouteReportItem[]>(() => {
    if (!shareOpen) return [];
    return walks
      .filter((walk) => selectedIds.has(walk.id) && (routes[walk.id] ?? null) !== null)
      .map((walk) => ({
        name: walk.name,
        date: walk.startLocal,
        kmM: walk.distanceM,
        seconds: walk.movingTimeS,
        elevationM: walk.elevationGainM ?? null,
        route: routes[walk.id] as RoutePoint[],
      }));
  }, [shareOpen, walks, selectedIds, routes]);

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
          {selectedIds.size > 0 ? ` · ${selectedIds.size} selected` : ""}
        </p>

        <div className="report-select-bar">
          <button className="wl-btn wl-btn-ghost" type="button" onClick={selectAll}>
            Select all
          </button>
          <button
            className="wl-btn wl-btn-ghost"
            type="button"
            disabled={selectedIds.size === 0}
            onClick={clearSelection}
          >
            Clear
          </button>
          <button
            className="wl-btn wl-btn-accent"
            type="button"
            disabled={selectedIds.size === 0}
            onClick={() => setShareOpen(true)}
          >
            Share selection{selectedIds.size > 0 ? ` (${selectedIds.size})` : ""}
          </button>
        </div>

        <div className="report-list">
          {walks.map((walk) => {
            const route = routes[walk.id];
            const isSelected = selectedIds.has(walk.id);
            return (
              <div key={walk.id} className={`report-cell${isSelected ? " is-selected" : ""}`}>
                <div className="report-thumb-wrap">
                  {route ? (
                    <button
                      type="button"
                      className="report-thumb"
                      title="Open interactive route"
                      onClick={() => setExplorerId(walk.id)}
                    >
                      <MiniRoute points={route} />
                    </button>
                  ) : (
                    <span className="report-mini-empty">
                      {route === undefined ? "…" : "No GPX"}
                    </span>
                  )}
                  {route && (
                    <button
                      type="button"
                      className={`report-check${isSelected ? " is-on" : ""}`}
                      aria-pressed={isSelected}
                      aria-label={isSelected ? `Deselect ${walk.name}` : `Select ${walk.name}`}
                      title={isSelected ? "Deselect" : "Select"}
                      onClick={() => toggleSelect(walk.id)}
                    >
                      {isSelected ? "✓" : ""}
                    </button>
                  )}
                </div>
                <span className="report-caption">
                  <span className="report-km">{formatKm(walk.distanceM)} km</span>
                  <span className="report-date">{formatShortDate(walk.startLocal)}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {shareOpen && (
        <ReportShareSheet
          monthLabel={monthLabel}
          items={shareItems}
          onClose={() => setShareOpen(false)}
        />
      )}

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
