"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cumulativeDistancesM } from "@/lib/gpx";
import { formatDuration, formatKm, formatPace } from "@/lib/format";
import type { WalkSession } from "@/lib/strava/types";

export type RoutePoint = [lat: number, lng: number, elapsedS: number];

const VIEW = 1000;
const PAD = 84;
const ACCENT = "#fc4c02";
const FAST = [52, 199, 89]; // #34C759
const SLOW = [255, 158, 102]; // #FF9E66

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/// Project [lat, lng] into a VIEW x VIEW square (y flipped), keeping aspect.
export function projectPoints(points: RoutePoint[]): { x: number; y: number }[] {
  let minLat = points[0][0];
  let maxLat = points[0][0];
  let minLng = points[0][1];
  let maxLng = points[0][1];
  for (const [lat, lng] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const centerLat = (minLat + maxLat) / 2;
  const k = Math.cos(toRad(centerLat));
  const spanX = Math.max((maxLng - minLng) * k, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const scale = (VIEW - PAD * 2) / Math.max(spanX, spanY);
  const offsetX = (VIEW - spanX * scale) / 2;
  const offsetY = (VIEW - spanY * scale) / 2;

  return points.map(([lat, lng]) => ({
    x: offsetX + (lng - minLng) * k * scale,
    y: VIEW - (offsetY + (lat - minLat) * scale),
  }));
}

export type KmSlice = {
  km: number;
  fromIdx: number;
  toIdx: number;
};

/** Index range of each kilometer (the last one partial), from GPS timestamps. */
export function kmSlices(points: RoutePoint[]): KmSlice[] {
  if (points.length < 2) return [];
  const cum = cumulativeDistancesM(points);
  const total = cum[cum.length - 1];
  if (total < 1000) return [];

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
  const out: KmSlice[] = [];
  for (let s = 0; s < idxs.length - 1; s += 1) {
    out.push({ km: s + 1, fromIdx: idxs[s], toIdx: idxs[s + 1] });
  }
  return out;
}

function pointAtDistance(
  cum: number[],
  points: RoutePoint[],
  projected: { x: number; y: number }[],
  meters: number,
): { x: number; y: number; t: number } {
  const total = cum[cum.length - 1];
  if (meters <= 0) return { x: projected[0].x, y: projected[0].y, t: 0 };
  if (meters >= total) {
    const last = points.length - 1;
    return { x: projected[last].x, y: projected[last].y, t: points[last][2] };
  }
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= meters) lo = mid;
    else hi = mid;
  }
  const span = Math.max(cum[hi] - cum[lo], 1e-6);
  const f = (meters - cum[lo]) / span;
  return {
    x: projected[lo].x + (projected[hi].x - projected[lo].x) * f,
    y: projected[lo].y + (projected[hi].y - projected[lo].y) * f,
    t: points[lo][2] + (points[hi][2] - points[lo][2]) * f,
  };
}

function lerpColor(from: number[], to: number[], t: number): string {
  const mix = from.map((c, i) => Math.round(c + (to[i] - c) * Math.min(1, Math.max(0, t))));
  return `rgb(${mix[0]}, ${mix[1]}, ${mix[2]})`;
}

/// Deterministic PRNG so street scenery is stable between renders.
function mulberry32(seed: number): () => number {
  return function next() {
    let t = seed += 0x6d2b79f5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type StreetProp = {
  kind: "building" | "tree";
  /** world position in projected-unit space */
  x: number;
  y: number;
  /** distance along the route in the same units */
  f: number;
  /** height in camera-height units */
  h: number;
  /** footprint width in units */
  w: number;
  tint: number;
};

function pathTo(points: { x: number; y: number }[], from: number, to: number): string {
  let d = "";
  for (let i = from; i <= to; i += 1) {
    d += `${i === from ? "M" : "L"}${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)} `;
  }
  return d;
}

function indexAtDistance(cum: number[], meters: number): number {
  const last = cum.length - 1;
  if (meters >= cum[last]) return last;
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= meters) lo = mid;
    else hi = mid;
  }
  return lo;
}

/* ------------------------------------------------------------------ */
/* Flat mini person that walks the route                               */
/* ------------------------------------------------------------------ */

const WALKER = {
  hipDrop: 24, // hip height above the ground line
  thigh: 12.5,
  shin: 12.5,
  torso: 15, // hip → shoulder
  headR: 6.2,
  armUpper: 7.5,
  armFore: 7.5,
  jacket: "#fc4c02",
  jacketDark: "#c23a02",
  pants: "#2b2b31",
  pantsDark: "#1d1d22",
  shoe: "#f4f4f5",
  skin: "#e5b48f",
  hair: "#3a3a41",
};

type WalkerPt = { x: number; y: number };

function walkerOffset(angle: number, length: number): WalkerPt {
  return { x: Math.sin(angle) * length, y: Math.cos(angle) * length };
}

function walkerAdd(a: WalkerPt, b: WalkerPt): WalkerPt {
  return { x: a.x + b.x, y: a.y + b.y };
}

function polylineOf(points: WalkerPt[]): string {
  return points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
}

/// A small side-view walker, flat style, posed by `phase` (radians, one
/// full leg cycle = 2π) and `swing` (0 standing → 1 full stride).
function RouteWalker({
  x,
  y,
  flip,
  phase,
  swing,
}: {
  x: number;
  y: number;
  flip: 1 | -1;
  phase: number;
  swing: number;
}) {
  const s = Math.max(0, Math.min(1, swing));
  const lift = 2.2 * Math.abs(Math.cos(phase)) * s;

  const hip: WalkerPt = { x: 0, y: -(WALKER.hipDrop + lift) };
  const shoulder: WalkerPt = { x: 2.4 * s, y: hip.y - WALKER.torso };

  // Legs — the front leg leads with sin(phase); the knee bends hardest
  // mid-swing and straightens for footstrike.
  const thighA = 0.46 * Math.sin(phase) * s;
  const bendA = (0.1 + 0.5 * Math.max(0, Math.cos(phase))) * s;
  const kneeA = walkerAdd(hip, walkerOffset(thighA, WALKER.thigh));
  const footA = walkerAdd(kneeA, walkerOffset(thighA - bendA, WALKER.shin));

  const thighB = -thighA;
  const bendB = (0.1 + 0.5 * Math.max(0, -Math.cos(phase))) * s;
  const kneeB = walkerAdd(hip, walkerOffset(thighB, WALKER.thigh));
  const footB = walkerAdd(kneeB, walkerOffset(thighB - bendB, WALKER.shin));

  // Arms swing opposite the legs, elbows gently forward.
  const armA = -0.34 * Math.sin(phase) * s;
  const elbowA = walkerAdd(shoulder, walkerOffset(armA, WALKER.armUpper));
  const handA = walkerAdd(elbowA, walkerOffset(armA + 0.32 * s, WALKER.armFore));
  const shoulderB: WalkerPt = { x: shoulder.x - 1.5, y: shoulder.y + 0.5 };
  const armB = -armA;
  const elbowB = walkerAdd(shoulderB, walkerOffset(armB, WALKER.armUpper));
  const handB = walkerAdd(elbowB, walkerOffset(armB + 0.32 * s, WALKER.armFore));

  const head: WalkerPt = { x: shoulder.x + 1.3, y: shoulder.y - 8.6 };
  const jacketX = shoulder.x / 2 - 7.2;
  const jacketY = shoulder.y - 3.6;

  return (
    <g transform={`translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${flip} 1)`}>
      <ellipse
        cx={0.5}
        cy={2}
        rx={Math.max(6, 13.5 - lift * 1.2)}
        ry={3.4}
        fill="rgba(0,0,0,0.34)"
      />
      <polyline
        points={polylineOf([shoulderB, elbowB, handB])}
        fill="none"
        stroke={WALKER.jacketDark}
        strokeWidth={4.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <polyline
        points={polylineOf([hip, kneeB, footB])}
        fill="none"
        stroke={WALKER.pantsDark}
        strokeWidth={5.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1={footB.x}
        y1={footB.y}
        x2={footB.x + 4.2}
        y2={footB.y - 0.6}
        stroke={WALKER.shoe}
        strokeWidth={3.4}
        strokeLinecap="round"
        opacity={0.85}
      />
      <rect
        x={jacketX}
        y={jacketY}
        width={14.4}
        height={hip.y + 2 - jacketY}
        rx={5}
        fill={WALKER.jacket}
      />
      <line
        x1={shoulder.x / 2 + 0.8}
        y1={jacketY + 2.5}
        x2={shoulder.x / 2 + 0.8}
        y2={hip.y}
        stroke={WALKER.jacketDark}
        strokeWidth={1.4}
        opacity={0.8}
      />
      <polyline
        points={polylineOf([hip, kneeA, footA])}
        fill="none"
        stroke={WALKER.pants}
        strokeWidth={5.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1={footA.x}
        y1={footA.y}
        x2={footA.x + 4.6}
        y2={footA.y - 0.7}
        stroke={WALKER.shoe}
        strokeWidth={3.6}
        strokeLinecap="round"
      />
      <circle cx={head.x} cy={head.y} r={WALKER.headR} fill={WALKER.skin} />
      <path
        d={`M${(head.x - WALKER.headR).toFixed(2)} ${head.y.toFixed(2)} A${WALKER.headR} ${WALKER.headR} 0 0 1 ${(head.x + WALKER.headR).toFixed(2)} ${head.y.toFixed(2)} Z`}
        fill={WALKER.hair}
      />
      <polyline
        points={polylineOf([shoulder, elbowA, handA])}
        fill="none"
        stroke={WALKER.jacket}
        strokeWidth={4.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Minimal in-card preview — click to open the full explorer            */
/* ------------------------------------------------------------------ */

export function RoutePreview({
  points,
  onExpand,
  className,
  activeKm = null,
}: {
  points: RoutePoint[];
  onExpand: () => void;
  className?: string;
  /** selected kilometer — that slice is drawn orange, the rest dims to gray */
  activeKm?: number | null;
}) {
  const projected = useMemo(() => projectPoints(points), [points]);
  const basePath = useMemo(
    () => projected.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" "),
    [projected],
  );
  const slices = useMemo(() => kmSlices(points), [points]);
  const slice = activeKm != null ? (slices.find((s) => s.km === activeKm) ?? null) : null;
  const slicePath = slice ? pathTo(projected, slice.fromIdx, slice.toIdx) : "";
  const first = projected[0];
  const last = projected[projected.length - 1];

  return (
    <button
      type="button"
      className={className ? `route-preview-box ${className}` : "route-preview-box"}
      onClick={onExpand}
      aria-label="Expand interactive route map"
    >
      <span className="route-preview-gps">
        <i />
        GPS track
      </span>
      <svg viewBox={`0 0 ${VIEW} ${VIEW}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Route preview">
        {slice ? (
          <>
            <path d={basePath} className="route-base route-base-preview is-dim" />
            <path d={slicePath} className="route-base route-base-preview is-slice" />
          </>
        ) : (
          <path
            key={basePath}
            d={basePath}
            pathLength={1000}
            className="route-base route-base-preview"
          />
        )}
        <circle cx={first.x} cy={first.y} r={12} className="route-preview-dot-start" />
        <text x={first.x} y={first.y + 5} textAnchor="middle" className="route-preview-mark">
          S
        </text>
        <circle cx={last.x} cy={last.y} r={10} className="route-preview-dot-end" />
        <text x={last.x} y={last.y + 4} textAnchor="middle" className="route-preview-mark">
          F
        </text>
      </svg>
      <span className="route-expand-pill">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15"
          />
        </svg>
        Expand map
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Full interactive explorer modal                                     */
/* ------------------------------------------------------------------ */

type KmSegment = {
  km: number;
  fromIdx: number;
  toIdx: number;
  x: number;
  y: number;
  paceSecPerKm: number;
  elapsedS: number;
  color: string;
};

const SPEEDS = [1, 2, 5, 0.5] as const;
const ZOOM_MIN = 0.75;
const ZOOM_MAX = 2.6;

export function RouteExplorer({
  points,
  walk,
  onClose,
  variant = "overlay",
  initialActiveKm = null,
}: {
  points: RoutePoint[];
  walk: WalkSession;
  onClose: () => void;
  /** overlay = fixed full-screen (mobile) · inline = embedded panel (desktop right column) */
  variant?: "overlay" | "inline";
  /** kilometer pre-selected when the explorer opens (from the pace chips) */
  initialActiveKm?: number | null;
}) {
  const projected = useMemo(() => projectPoints(points), [points]);
  const cum = useMemo(() => cumulativeDistancesM(points), [points]);
  const totalMeters = cum[cum.length - 1];
  const totalSeconds = points[points.length - 1][2];
  const basePath = useMemo(
    () => projected.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" "),
    [projected],
  );

  const segments = useMemo<KmSegment[]>(() => {
    const boundaries: number[] = [];
    let km = 1;
    for (let i = 1; i < points.length - 1 && km * 1000 < totalMeters; i += 1) {
      if (cum[i] >= km * 1000) {
        boundaries.push(i);
        km += 1;
        i -= 1;
      }
    }
    const idxs = [0, ...boundaries, points.length - 1];
    const paces: number[] = [];
    const segs: KmSegment[] = [];
    for (let s = 0; s < idxs.length - 1; s += 1) {
      const fromIdx = idxs[s];
      const toIdx = idxs[s + 1];
      const distKm = (cum[toIdx] - cum[fromIdx]) / 1000;
      const pace = (points[toIdx][2] - points[fromIdx][2]) / Math.max(distKm, 0.05);
      paces.push(pace);
      const tipIdx = toIdx;
      segs.push({
        km: s + 1,
        fromIdx,
        toIdx,
        x: projected[tipIdx].x,
        y: projected[tipIdx].y,
        paceSecPerKm: pace,
        elapsedS: points[toIdx][2],
        color: "",
      });
    }
    const min = Math.min(...paces);
    const max = Math.max(...paces);
    for (const seg of segs) {
      const t = max > min ? (seg.paceSecPerKm - min) / (max - min) : 0.5;
      seg.color = lerpColor(FAST, SLOW, t);
    }
    return segs;
  }, [cum, points, projected, totalMeters]);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [is3d, setIs3d] = useState(false);
  const [pov, setPov] = useState(false);
  const [headingDeg, setHeadingDeg] = useState(0);
  const headingRef = useRef(0);
  const [lookOffset, setLookOffset] = useState(0);
  const lookDrag = useRef<{ startX: number; startOffset: number } | null>(null);
  const totalHeading = headingDeg + lookOffset;
  const [heatmap, setHeatmap] = useState(false);
  const [gridOn, setGridOn] = useState(true);
  const [activeKm, setActiveKm] = useState<number | null>(initialActiveKm);
  const [scrub, setScrub] = useState(0); // 0..100 percent of distance
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const playingRef = useRef(false);
  const swingRef = useRef(0);
  const swingRaf = useRef(0);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseRef = useRef(0);
  const [swing, setSwing] = useState(0);
  const [walkPhase, setWalkPhase] = useState(0);
  const dragRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const scrubMeters = (scrub / 100) * totalMeters;
  const puck = pointAtDistance(cum, points, projected, scrubMeters);
  const coveredKm = totalMeters / 1000 * (scrub / 100);
  const elapsedS = puck.t;
  const overallPace = totalSeconds / (totalMeters / 1000);
  const activeSeg = activeKm ? segments.find((s) => s.km === activeKm) : null;
  // Path of the selected km slice, for the orange highlight on the map.
  const activeSlicePath = activeSeg ? pathTo(projected, activeSeg.fromIdx, activeSeg.toIdx) : "";

  // Walker faces the direction of travel.
  const walkDirFrom = pointAtDistance(cum, points, projected, Math.max(0, scrubMeters - 5));
  const walkDirTo = pointAtDistance(cum, points, projected, Math.min(totalMeters, scrubMeters + 5));
  const walkerFlip: 1 | -1 = walkDirTo.x - walkDirFrom.x < -0.4 ? -1 : 1;

  // Trail walked so far: bright over the dim full route.
  const coveredPath = useMemo(() => {
    if (scrubMeters <= 0.5) return "";
    const lo = indexAtDistance(cum, scrubMeters);
    return pathTo(projected, 0, lo) + `L${puck.x.toFixed(1)} ${puck.y.toFixed(1)}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cum, projected, scrubMeters, puck.x, puck.y]);

  // Local walking speed (m/s of real time) around the puck, from the GPS
  // timestamps. This is what the walker's cadence follows.
  const localSpeedMps = useMemo(() => {
    const fromM = Math.max(0, scrubMeters - 8);
    const toM = Math.min(totalMeters, scrubMeters + 8);
    const from = pointAtDistance(cum, points, projected, fromM);
    const to = pointAtDistance(cum, points, projected, toM);
    const dt = to.t - from.t;
    if (dt > 1) return Math.max(0, (toM - fromM) / dt);
    // No usable timestamps (or a long gap): fall back to the average pace.
    return totalSeconds > 10 ? totalMeters / totalSeconds : 1.4;
  }, [cum, points, projected, scrubMeters, totalMeters, totalSeconds]);
  const localSpeedRef = useRef(localSpeedMps);
  localSpeedRef.current = localSpeedMps;

  // First-person camera: heading = direction of travel around the puck.
  // Asymmetric window (a little behind, mostly ahead) so the path ahead
  // stays centered on screen; easing smooths the sweep through turns.
  const lookBehind = pointAtDistance(cum, points, projected, Math.max(0, scrubMeters - 8));
  const lookAhead = pointAtDistance(cum, points, projected, Math.min(totalMeters, scrubMeters + 45));
  const headingVx = lookAhead.x - lookBehind.x;
  const headingVy = lookAhead.y - lookBehind.y;
  const headingTarget =
    Math.hypot(headingVx, headingVy) < 1e-6
      ? headingDeg
      : (-Math.atan2(headingVx, -headingVy) * 180) / Math.PI;

  // Ease the camera rotation toward the target heading.
  useEffect(() => {
    if (!pov) return;
    let raf = 0;
    const ease = () => {
      const current = headingRef.current;
      let diff = headingTarget - current;
      while (diff > 180) diff -= 360;
      while (diff < -180) diff += 360;
      if (Math.abs(diff) < 0.2) {
        headingRef.current = headingTarget;
        return;
      }
      headingRef.current = current + diff * 0.22;
      setHeadingDeg(headingRef.current);
      raf = window.requestAnimationFrame(ease);
    };
    raf = window.requestAnimationFrame(ease);
    return () => window.cancelAnimationFrame(raf);
  }, [pov, headingTarget]);

  const POV_SCALE = 2.3;
  const worldTransform = pov
    ? `translate(${VIEW / 2} ${VIEW * 0.76}) rotate(${headingDeg.toFixed(2)}) scale(${POV_SCALE}) translate(${-puck.x.toFixed(2)} ${-puck.y.toFixed(2)})`
    : `translate(${pan.x} ${pan.y}) scale(${zoom})`;

  function stopPlayback() {
    playingRef.current = false;
    setPlaying(false);
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    startSwing(0);
  }

  /// Ease the stride amplitude toward `target` (1 = walking, 0 = standing).
  const startSwing = useCallback((target: number) => {
    cancelAnimationFrame(swingRaf.current);
    if (settleTimer.current) {
      clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
    const ease = () => {
      const next = swingRef.current + (target - swingRef.current) * 0.18;
      if (Math.abs(next - target) < 0.02) {
        swingRef.current = target;
        setSwing(target);
        return;
      }
      swingRef.current = next;
      setSwing(next);
      swingRaf.current = window.requestAnimationFrame(ease);
    };
    swingRaf.current = window.requestAnimationFrame(ease);
  }, []);

  /// Keep the walker stepping while the user scrubs, then settle to standing.
  const bumpSwing = useCallback(() => {
    startSwing(1);
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      if (!playingRef.current) startSwing(0);
    }, 600);
  }, [startSwing]);

  useEffect(() => {
    return () => {
      stopPlayback();
      cancelAnimationFrame(swingRaf.current);
      if (settleTimer.current) clearTimeout(settleTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!playing) return;
    intervalRef.current = setInterval(() => {
      setScrub((current) => {
        const next = current + 0.35 * speed;
        if (next >= 100) {
          stopPlayback();
          return 100;
        }
        return next;
      });
    }, 45);
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [playing, speed]);

  // Step cadence runs on wall-clock time (not route meters) so the legs
  // never strobe on fast-forward. The cadence itself follows the local
  // GPS pace — brisk on fast splits, standing still wherever the track
  // shows the walk paused. Playback speed scales it for fast-forward feel.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let omega = Math.PI * 2 * 1.0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const pace = Math.max(0, localSpeedRef.current);
      // ~1.35 m of real ground per leg cycle; clamp so bursts never strobe.
      const targetOmega =
        Math.PI * 2 * Math.min(2.8, (pace / 1.35) * Math.sqrt(speed));
      omega += (targetOmega - omega) * Math.min(1, dt * 3.5);
      phaseRef.current = (phaseRef.current + omega * dt) % (Math.PI * 2);
      setWalkPhase(phaseRef.current);

      // Stride amplitude follows the pace too: a GPS pause = standing.
      const swingTarget = pace > 0.15 ? 1 : 0;
      const nextSwing =
        swingRef.current + (swingTarget - swingRef.current) * Math.min(1, dt * 5);
      const settled = Math.abs(nextSwing - swingTarget) < 0.02;
      swingRef.current = settled ? swingTarget : nextSwing;
      setSwing((current) =>
        Math.abs(current - swingRef.current) < 0.004 ? current : swingRef.current,
      );
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [playing, speed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function applyPan(dxPx: number, dyPx: number) {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const scale = VIEW / rect.width;
    setPan((current) => ({
      x: current.x + dxPx * scale,
      y: current.y + dyPx * scale,
    }));
  }

  function cycleSpeed() {
    const index = SPEEDS.indexOf(speed);
    setSpeed(SPEEDS[(index + 1) % SPEEDS.length]);
  }

  // ---- 360 walking view: real perspective projection of the ground ----
  const FOCAL = 760;
  const CAM_H = 5;
  const NEAR = 5.2;
  const HORIZON = 300;
  const FADE = 420;

  // Procedural street scenery (buildings + trees) along the route, in
  // projected-unit space, for the 360 walking view.
  const streetProps = useMemo<StreetProp[]>(() => {
    let pathUnits = 0;
    for (let i = 1; i < projected.length; i += 1) {
      pathUnits += Math.hypot(
        projected[i].x - projected[i - 1].x,
        projected[i].y - projected[i - 1].y,
      );
    }
    if (pathUnits < 10 || totalMeters <= 0) return [];

    const unitPerM = pathUnits / totalMeters;
    const totalUnits = totalMeters * unitPerM;
    const rand = mulberry32(Math.max(1, Math.round(totalMeters)));
    const props: StreetProp[] = [];

    // Corridor clearances (units): props must keep this distance from the
    // entire route polyline, so the walking camera never clips through one.
    const CLEAR_BUILDING = 8;
    const CLEAR_TREE = 6.5;
    const MIN_GAP = 3.5;

    const lastD = { 1: -99, [-1]: -99 } as Record<number, number>;
    let d = 5 + rand() * 4;
    while (d < totalUnits - 5) {
      const base = pointAtDistance(cum, points, projected, d / unitPerM);
      const ahead = pointAtDistance(cum, points, projected, (d + 5) / unitPerM);
      const dx = ahead.x - base.x;
      const dy = ahead.y - base.y;
      const len = Math.hypot(dx, dy) || 1;
      const px = -dy / len;
      const py = dx / len;
      const side = rand() < 0.5 ? 1 : -1;
      // Same-side spacing: no clumps the camera has to squeeze between.
      if (d - lastD[side] < MIN_GAP) {
        d += 1.5 + rand() * 2;
        continue;
      }

      const isBuilding = rand() < 0.45;
      const clear = isBuilding ? CLEAR_BUILDING : CLEAR_TREE;
      const lateral = isBuilding ? 9 + rand() * 9 : 6 + rand() * 4.5;
      const x = base.x + px * lateral * side;
      const y = base.y + py * lateral * side;

      // Distance to the nearest route point anywhere — reject props that
      // would sit on the path further along a curve.
      let minDist = Infinity;
      for (let i = 0; i < projected.length; i += 1) {
        const dist = Math.hypot(projected[i].x - x, projected[i].y - y);
        if (dist < minDist) minDist = dist;
      }
      if (minDist < clear) {
        d += 1.5 + rand() * 2;
        continue;
      }

      props.push({
        kind: isBuilding ? "building" : "tree",
        x,
        y,
        f: d,
        h: isBuilding ? 5 + rand() * 11 : 0.9 + rand() * 1.6,
        w: isBuilding ? 5 + rand() * 9 : 0.7 + rand() * 0.8,
        tint: rand(),
      });
      lastD[side] = d;
      d += 4.5 + rand() * 4.5;
    }
    return props;
  }, [cum, points, projected, totalMeters]);

  const ground = useMemo(() => {
    if (!pov) return null;
    const camX = puck.x;
    const camY = puck.y;
    const hr = (totalHeading * Math.PI) / 180;
    const cs = Math.cos(hr);
    const sn = Math.sin(hr);

    function proj360(wx: number, wy: number): { sx: number; sy: number; f: number } | null {
      const dx = wx - camX;
      const dy = wy - camY;
      const rx = dx * cs - dy * sn;
      const ry = dx * sn + dy * cs;
      const f = -ry;
      if (f <= NEAR) return null;
      const sx = VIEW / 2 + (rx * FOCAL) / f;
      const sy = HORIZON + (CAM_H * FOCAL) / f;
      return { sx, sy, f };
    }

    // Route split into drawable sub-paths (gaps where the track is behind us).
    const subpaths: { d: string; f: number }[] = [];
    let cur: { d: string; f: number; n: number } | null = null;
    for (let i = 0; i < projected.length; i += 1) {
      const p = proj360(projected[i].x, projected[i].y);
      if (p) {
        if (!cur) cur = { d: `M${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`, f: p.f, n: 1 };
        else {
          cur.d += ` L${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`;
          cur.f += p.f;
          cur.n += 1;
        }
      } else if (cur) {
        subpaths.push({ d: cur.d, f: cur.f / cur.n });
        cur = null;
      }
    }
    if (cur) subpaths.push({ d: cur.d, f: cur.f / cur.n });
    subpaths.sort((a, b) => b.f - a.f);

    // Ground grid receding to the horizon (aligned with the walking direction).
    const rows = [5.6, 7, 9, 12, 16, 21, 28, 38, 50, 66, 88, 116, 152, 200, 260, 340].map(
      (f) => ({ f, y: HORIZON + (CAM_H * FOCAL) / f }),
    );
    const latLines = [-64, -48, -32, -16, 0, 16, 32, 48, 64].map((L) => {
      const fNear = NEAR + 0.4;
      const fFar = 320;
      return {
        x1: VIEW / 2 + (L * FOCAL) / fNear,
        y1: HORIZON + (CAM_H * FOCAL) / fNear,
        x2: VIEW / 2 + (L * FOCAL) / fFar,
        y2: HORIZON + (CAM_H * FOCAL) / fFar,
      };
    });

    // km markers + start/finish projected into the ground view.
    const markers = segments
      .map((seg) => ({ seg, p: proj360(seg.x, seg.y) }))
      .filter((m): m is { seg: KmSegment; p: { sx: number; sy: number; f: number } } => m.p !== null)
      .sort((a, b) => b.p.f - a.p.f);

    const startP = proj360(projected[0].x, projected[0].y);
    const endP = proj360(projected[projected.length - 1].x, projected[projected.length - 1].y);

    // Project scenery, far first (painter's algorithm).
    const props3d = streetProps
      .map((prop) => {
        const p = proj360(prop.x, prop.y);
        return p ? { prop, sx: p.sx, sy: p.sy, f: p.f } : null;
      })
      .filter((x): x is { prop: StreetProp; sx: number; sy: number; f: number } => x !== null)
      .sort((a, b) => b.f - a.f);

    return { subpaths, rows, latLines, markers, startP, endP, props3d };
  }, [pov, puck.x, puck.y, totalHeading, projected, segments, streetProps]);

  return (
    <div
      className={variant === "inline" ? "map-inline" : "map-backdrop"}
      onMouseDown={
        variant === "inline"
          ? undefined
          : (event) => {
              if (event.target === event.currentTarget) {
                stopPlayback();
                onClose();
              }
            }
      }
    >
      <div
        className={`map-dialog${variant === "inline" ? " is-inline" : ""}`}
        role="dialog"
        aria-modal={variant === "overlay" ? true : undefined}
      >
        <div className="map-head">
          <div className="map-title-block">
            <h3 className="map-title">{walk.name}</h3>
            <p className="map-head-meta">
              {formatShortDate(walk.startLocal)} · {formatKm(walk.distanceM)} km ·{" "}
              {formatDuration(walk.movingTimeS)} ·{" "}
              <span className="map-head-pace">{formatPace(overallPace)}/km</span>
            </p>
          </div>
          <button
            className="map-close"
            type="button"
            aria-label="Close route map"
            onClick={() => {
              stopPlayback();
              onClose();
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div
          ref={viewportRef}
          className={`map-viewport ${gridOn ? "" : "no-grid"}`}
          onWheel={(event) => {
            event.preventDefault();
            if (pov) return;
            const delta = event.deltaY < 0 ? 0.15 : -0.15;
            setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number((z + delta).toFixed(2)))));
          }}
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest("button")) return;
            if (pov) {
              // Free-look: drag rotates the camera heading.
              lookDrag.current = { startX: event.clientX, startOffset: lookOffset };
              event.currentTarget.setPointerCapture(event.pointerId);
              return;
            }
            dragRef.current = {
              px: event.clientX,
              py: event.clientY,
              ox: pan.x,
              oy: pan.y,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const look = lookDrag.current;
            if (look) {
              setLookOffset(
                Math.max(
                  -180,
                  Math.min(180, look.startOffset + (event.clientX - look.startX) * 0.25),
                ),
              );
              return;
            }
            const drag = dragRef.current;
            if (!drag) return;
            setPan({
              x: drag.ox + (event.clientX - drag.px),
              y: drag.oy + (event.clientY - drag.py),
            });
          }}
          onPointerUp={() => {
            lookDrag.current = null;
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            lookDrag.current = null;
            dragRef.current = null;
          }}
        >
          <div className="map-ambient" />
          <div className={`map-plane ${pov ? "is-plain is-pov" : gridOn ? "is-grid" : "is-plain"}${is3d && !pov ? " is-3d" : ""}`}>
          <svg viewBox={`0 0 ${VIEW} ${VIEW}`} preserveAspectRatio="xMidYMid meet">
            <defs>
              <radialGradient id="vpGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="rgba(255,255,255,0.07)" />
                <stop offset="100%" stopColor="rgba(255,255,255,0)" />
              </radialGradient>
              <pattern id="checkerFinish" width="4" height="4" patternUnits="userSpaceOnUse">
                <rect width="2" height="2" fill="#f5f5f7" />
                <rect x="2" width="2" height="2" fill="#ef4444" />
                <rect y="2" width="2" height="2" fill="#ef4444" />
                <rect x="2" y="2" width="2" height="2" fill="#f5f5f7" />
              </pattern>
            </defs>
            {pov && ground ? (
              <g>
                <circle cx={VIEW / 2} cy={HORIZON} r={300} fill="url(#vpGlow)" />
                <line x1={0} x2={VIEW} y1={HORIZON} y2={HORIZON} stroke="rgba(255,255,255,0.09)" strokeWidth={1.5} />

                {gridOn && (
                  <g>
                    {ground.rows.map((row) => (
                      <line
                        key={`row-${row.f}`}
                        x1={0}
                        x2={VIEW}
                        y1={row.y}
                        y2={row.y}
                        stroke="rgba(255,255,255,0.055)"
                        strokeWidth={1.5}
                        opacity={Math.max(0, 1 - row.f / 360)}
                      />
                    ))}
                    {ground.latLines.map((l, i) => (
                      <line
                        key={`lat-${i}`}
                        x1={l.x1}
                        y1={l.y1}
                        x2={l.x2}
                        y2={l.y2}
                        stroke="rgba(255,255,255,0.045)"
                        strokeWidth={1.5}
                      />
                    ))}
                  </g>
                )}

                {ground.subpaths.map((sp, i) => (
                  <path
                    key={i}
                    d={sp.d}
                    fill="none"
                    stroke={ACCENT}
                    strokeWidth={Math.max(7, Math.min(30, 900 / sp.f))}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={Math.max(0.18, Math.min(1, 1.15 - sp.f / FADE))}
                  />
                ))}

                {ground.props3d.map(({ prop, sx, sy, f }, i) => {
                  const scale = FOCAL / f;
                  const groundY = HORIZON + CAM_H * scale;
                  const alpha = Math.max(0.12, Math.min(0.85, 1.05 - f / (FADE * 1.9)));
                  if (prop.kind === "building") {
                    const halfW = (prop.w / 2) * scale;
                    const topY = HORIZON + (CAM_H - prop.h) * scale;
                    const face = 26 + Math.round(prop.tint * 14);
                    return (
                      <g key={`s${i}`} opacity={alpha}>
                        <rect
                          x={sx - halfW}
                          y={topY}
                          width={halfW * 2}
                          height={Math.max(0, groundY - topY)}
                          fill={`rgb(${face}, ${face}, ${face + 6})`}
                          stroke="rgba(255,255,255,0.05)"
                          strokeWidth={1}
                        />
                        <line
                          x1={sx - halfW}
                          y1={topY}
                          x2={sx + halfW}
                          y2={topY}
                          stroke="rgba(255,255,255,0.15)"
                          strokeWidth={1.5}
                        />
                        <line
                          x1={sx - halfW}
                          y1={topY + (groundY - topY) * 0.38}
                          x2={sx + halfW}
                          y2={topY + (groundY - topY) * 0.38}
                          stroke="rgba(255,255,255,0.05)"
                          strokeWidth={scale > 30 ? 2 : 1}
                        />
                        <line
                          x1={sx - halfW}
                          y1={topY + (groundY - topY) * 0.7}
                          x2={sx + halfW}
                          y2={topY + (groundY - topY) * 0.7}
                          stroke="rgba(255,255,255,0.04)"
                          strokeWidth={scale > 30 ? 2 : 1}
                        />
                      </g>
                    );
                  }
                  const topY = HORIZON + (CAM_H - prop.h) * scale;
                  const canopyR = Math.max(2.5, prop.w * scale * 0.9);
                  const g = 42 + Math.round(prop.tint * 18);
                  return (
                    <g key={`s${i}`} opacity={alpha}>
                      <line
                        x1={sx}
                        y1={groundY}
                        x2={sx}
                        y2={topY + canopyR * 0.55}
                        stroke="#3d3226"
                        strokeWidth={Math.max(1.5, scale * 0.07)}
                        strokeLinecap="round"
                      />
                      <circle
                        cx={sx}
                        cy={topY}
                        r={canopyR}
                        fill={`rgb(${16 + Math.round(prop.tint * 10)}, ${g}, ${24 + Math.round(prop.tint * 8)})`}
                      />
                    </g>
                  );
                })}

                {ground.startP && (
                  <>
                    <circle
                      cx={ground.startP.sx}
                      cy={ground.startP.sy}
                      r={Math.max(6, Math.min(26, 420 / ground.startP.f)) * 2}
                      className="map-start-pulse"
                    />
                    <circle
                      cx={ground.startP.sx}
                      cy={ground.startP.sy}
                      r={Math.max(6, Math.min(26, 420 / ground.startP.f))}
                      className="map-start-dot"
                    />
                  </>
                )}
                {ground.endP && (
                  <circle
                    cx={ground.endP.sx}
                    cy={ground.endP.sy}
                    r={Math.max(6, Math.min(26, 420 / ground.endP.f))}
                    className="map-finish-dot"
                  />
                )}

                {ground.markers.map(({ seg, p }) => {
                  const r = Math.max(7, Math.min(38, 430 / p.f));
                  return (
                    <g
                      key={seg.km}
                      className="map-km-marker"
                      opacity={Math.max(0.25, Math.min(1, 1.15 - p.f / FADE))}
                      onMouseEnter={() => setActiveKm(seg.km)}
                      onClick={(event) => {
                        event.stopPropagation();
                        setActiveKm(seg.km);
                      }}
                    >
                      <circle
                        cx={p.sx}
                        cy={p.sy}
                        r={r}
                        fill={activeKm === seg.km ? ACCENT : "#141416"}
                        stroke={heatmap ? seg.color : ACCENT}
                        strokeWidth={2.5}
                      />
                      <text
                        x={p.sx}
                        y={p.sy + r * 0.42}
                        textAnchor="middle"
                        fontSize={r * 1.15}
                        className="map-km-marker-text"
                      >
                        {seg.km}
                      </text>
                    </g>
                  );
                })}

                <g>
                  <circle cx={VIEW / 2} cy={VIEW * 0.93} r={30} fill={ACCENT} fillOpacity={0.28} />
                  <circle cx={VIEW / 2} cy={VIEW * 0.93} r={14} fill={ACCENT} stroke="#fff" strokeWidth={4} />
                </g>
              </g>
            ) : (
            <g transform={worldTransform}>
              <path d={basePath} className="route-base-hidden" />
              <path d={basePath} className="route-underglow" />


              {heatmap ? (
                segments.map((seg) => (
                  <path
                    key={seg.km}
                    d={pathTo(projected, seg.fromIdx, seg.toIdx)}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={10}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))
              ) : activeSlicePath ? (
                <>
                  <path d={basePath} className="route-base route-base-preview is-dim" />
                  <path d={activeSlicePath} className="route-base route-base-preview is-slice" />
                </>
              ) : coveredPath ? (
                <>
                  <path d={basePath} className="route-base route-base-dim" />
                  <path d={coveredPath} className="route-base route-base-explorer" />
                </>
              ) : (
                <path
                  key={basePath}
                  d={basePath}
                  pathLength={1000}
                  className="route-base route-base-explorer"
                />
              )}

              {segments.map((seg) => (
                <g
                  key={seg.km}
                  className="map-km-marker"
                  transform={pov ? `rotate(${(-totalHeading).toFixed(2)} ${seg.x} ${seg.y})` : undefined}
                  onMouseEnter={() => setActiveKm(seg.km)}
                  onClick={(event) => {
                    event.stopPropagation();
                    setActiveKm(seg.km);
                  }}
                >
                  <circle
                    cx={seg.x}
                    cy={seg.y}
                    r={11}
                    fill={activeKm === seg.km ? ACCENT : "#141416"}
                    stroke={heatmap ? seg.color : ACCENT}
                    strokeWidth={2.5}
                  />
                  <text x={seg.x} y={seg.y + 4} textAnchor="middle" className="map-km-marker-text">
                    {seg.km}
                  </text>
                </g>
              ))}

              <circle
                cx={projected[0].x}
                cy={projected[0].y}
                r={18}
                className="map-start-pulse"
              />
              <circle cx={projected[0].x} cy={projected[0].y} r={8} className="map-start-dot" />
              <circle
                cx={projected[projected.length - 1].x}
                cy={projected[projected.length - 1].y}
                r={10}
                fill="#0d0d10"
                stroke="#f5f5f7"
                strokeWidth={2.5}
              />
              <circle
                cx={projected[projected.length - 1].x}
                cy={projected[projected.length - 1].y}
                r={7}
                fill="url(#checkerFinish)"
              />

              <circle cx={puck.x} cy={puck.y} r={17} className="map-active-pulse" />
              <circle cx={puck.x} cy={puck.y} r={17} fill={ACCENT} fillOpacity={0.16} />
              <RouteWalker
                x={puck.x}
                y={puck.y}
                flip={walkerFlip}
                phase={walkPhase}
                swing={swing}
              />
            </g>
            )}
          </svg>
          </div>

          <aside className="map-toolbar">
            {!pov && (
              <>
                <button
                  className="map-tool-btn"
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => setZoom((z) => Math.min(ZOOM_MAX, Number((z + 0.25).toFixed(2))))}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
                <button
                  className="map-tool-btn"
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => setZoom((z) => Math.max(ZOOM_MIN, Number((z - 0.25).toFixed(2))))}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                    <path d="M5 12h14" />
                  </svg>
                </button>
                <div className="map-tool-sep" />
              </>
            )}
            <button
              className="map-tool-btn"
              type="button"
              aria-label={pov ? "Recenter view" : "Reset pan and zoom"}
              onClick={() => {
                if (pov) {
                  setLookOffset(0);
                  return;
                }
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
              </svg>
            </button>
            <button
              className={`map-tool-btn${gridOn ? " is-active" : ""}`}
              type="button"
              aria-label="Toggle grid"
              aria-pressed={gridOn}
              onClick={() => setGridOn((current) => !current)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
              </svg>
            </button>
            <button
              className={`map-tool-btn${is3d ? " is-active" : ""}`}
              type="button"
              aria-label="Toggle 3D tilt"
              aria-pressed={is3d}
              onClick={() => setIs3d((current) => !current)}
            >
              3D
            </button>
            <button
              className={`map-tool-btn${pov ? " is-active" : ""}`}
              type="button"
              aria-label="Toggle 360 walking view"
              aria-pressed={pov}
              onClick={() => {
                const next = !pov;
                setPov(next);
                if (!next) setLookOffset(0);
              }}
            >
              360
            </button>
          </aside>

          <div className="route-legend map-legend">
            <span className="map-legend-item">
              <span className="map-legend-dot is-start" /> Start
            </span>
            <span className="map-legend-item">
              <span className="map-legend-dot is-finish" /> Finish
            </span>
            {heatmap && (
              <span className="map-legend-heat">
                <span>Slow</span>
                <span className="map-legend-gradient" />
                <span>Fast</span>
              </span>
            )}
          </div>

          <div className="map-hint">
            {pov
              ? "Drag to look around · Play to walk the route"
              : "Scroll to zoom · Drag to pan · Click km markers"}
          </div>
        </div>

        <div className="map-dock">
          <div className="map-mode-switch">
            <div className="map-mode-switch-inner">
              <button
                type="button"
                className={`map-mode-btn${!heatmap ? " is-active" : ""}`}
                onClick={() => setHeatmap(false)}
              >
                Solid
              </button>
              <button
                type="button"
                className={`map-mode-btn${heatmap ? " is-active" : ""}`}
                onClick={() => setHeatmap(true)}
              >
                Heatmap
              </button>
            </div>
          </div>

          <div className="map-stats">
            <div className="map-stat">
              <span className="map-stat-label">Distance</span>
              <span className="map-stat-value">
                {coveredKm.toFixed(1)}
                <small> / {formatKm(totalMeters)} km</small>
              </span>
            </div>
            <div className="map-stat">
              <span className="map-stat-label">Elapsed</span>
              <span className="map-stat-value">{formatElapsed(Math.round(elapsedS))}</span>
            </div>
            <div className="map-stat">
              <span className="map-stat-label">Pace</span>
              <span className="map-stat-value is-accent">
                {formatPace(activeSeg ? activeSeg.paceSecPerKm : overallPace)}/km
              </span>
            </div>
          </div>

          <div className="map-playback">
            <button
              className="map-play-btn"
              type="button"
              aria-label={playing ? "Pause route" : "Play route"}
              onClick={() => {
                if (playing) {
                  stopPlayback();
                  return;
                }
                if (scrub >= 100) {
                  setScrub(0);
                  phaseRef.current = 0;
                  setWalkPhase(0);
                }
                playingRef.current = true;
                startSwing(1);
                setPlaying(true);
              }}
            >
              {playing ? (
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="is-play">
                  <path d="M8 5.14v14l11-7-11-7z" />
                </svg>
              )}
            </button>

            <div className="map-scrub">
              <input
                className="map-scrubber"
                type="range"
                min={0}
                max={Math.max(0.1, Number((totalMeters / 1000).toFixed(2)))}
                step={0.05}
                value={Number(coveredKm.toFixed(2))}
                onChange={(event) => {
                  stopPlayback();
                  phaseRef.current = (phaseRef.current + 0.6) % (Math.PI * 2);
                  setWalkPhase(phaseRef.current);
                  bumpSwing();
                  setScrub((Number(event.target.value) / (totalMeters / 1000)) * 100);
                }}
                aria-label="Route position in kilometers"
              />
              <div className="map-scrub-labels">
                <span>0.0</span>
                <span>{formatKm(totalMeters)} km</span>
              </div>
            </div>

            <button className="map-speed" type="button" aria-label="Change playback speed" onClick={cycleSpeed}>
              {speed}×
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatShortDate(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!year || !month || !day) return iso.slice(0, 10);
  return `${day} ${months[month - 1]}`;
}

/** Clock-style elapsed time for the live stats row: mm:ss (or h:mm:ss). */
function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}
