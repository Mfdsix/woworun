"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import {
  elevationGainM,
  GpxParseError,
  parseGpx,
  simplifyTrack,
  trackDistanceM,
  withTimes,
} from "@/lib/gpx";
import { parseStored, STORAGE_KEY } from "@/lib/import/activity-store";
import {
  formatDuration,
  formatKm,
  formatMonthLabel,
  formatPace,
  formatShortDate,
} from "@/lib/format";
import { addDays, jakartaToday, monthKey } from "@/lib/strava/dates";
import { activityKind } from "@/lib/strava/activity-kind";
import type { DashboardData, WalkSession } from "@/lib/strava/types";
import { CalendarCard } from "./calendar-card";
import { RoutePreview, RouteExplorer, type RoutePoint } from "./route-map";
import { useMediaQuery } from "@/lib/use-media-query";
import { HistoryList, type HistorySort } from "./history-list";
import { DistanceBreakdown } from "./distance-breakdown";
import { BottomNav } from "./bottom-nav";
import { medalMap } from "./medals";
import { KmPaceBreakdown } from "./km-pace-breakdown";
import {
  addMonths,
  endOfMonth,
  filterWalksByRange,
  monthLabel,
  type CalendarView,
} from "./calendar-utils";
import { MonthRouteReport } from "./month-route-report";
import { ShareSheet } from "./share-sheet";

const SAMPLE = `16 Nov 2026
16 Nov 2026, 16.54
16 Nov 2026, 18.16
Diterima
Easy 6k
Walking
+3
1j 21m
7,07 km
0 kkal

12 Nov 2026
12 Nov 2026, 16.45
12 Nov 2026, 17.55
Diterima
3rd 5k
Walking
+3
1j 9m
5,47 km
0 kkal

9 Nov 2026
9 Nov 2026, 17.05
9 Nov 2026, 18.03
Diterima
2nd 5k
Walking
+3
58m
5,25 km
0 kkal`;

type AddResult = {
  added?: number;
  duplicates?: number;
  rejected?: number;
  otherSport?: number;
  invalid?: number;
  error?: string;
};

type Modal = "add" | "clear" | null;

function todayInJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}

function skippedLabel(result: AddResult): string {
  return [
    (result.rejected ?? 0) > 0 ? `${result.rejected} rejected` : "",
    (result.otherSport ?? 0) > 0 ? `${result.otherSport} other sports` : "",
    (result.invalid ?? 0) > 0 ? `${result.invalid} invalid` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function HomeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
      <path d="M10 21v-6h4v6" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 15V3" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 12v7h14v-7" />
    </svg>
  );
}

function RouteIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 17.66 8.7l-8.58 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

function WalkIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="15" cy="4" r="2" />
      <path d="m10 21 3-6 2 2 4-1" />
      <path d="m7 11 4-2 3 3 3-2" />
      <path d="m5 18 4-3 1-4" />
    </svg>
  );
}

function ReportIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" />
      <path d="M14 2v5h5" />
      <path d="M8 16c1.6-2.2 4.4 2.2 6-1.4" />
      <circle cx="8.5" cy="10.5" r="1" />
    </svg>
  );
}

function StatCard({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="wl-stat">
      <span className="wl-stat-label">{label}</span>
      <span className={`wl-stat-value${accent ? " is-accent" : ""}`}>{value}</span>
    </div>
  );
}

function paceSecPerKm(walk: WalkSession): number {
  return walk.movingTimeS / (walk.distanceM / 1000);
}

type ChartDay = {
  date: string;
  meters: number;
  seconds: number;
  label: string;
  isToday: boolean;
};

function paceOf(seconds: number, meters: number): string {
  return meters > 0 ? formatPace(seconds / (meters / 1000)) : "";
}

function chartDay(
  date: string,
  walks: WalkSession[],
  label: string,
): ChartDay {
  const dayWalks = walks.filter((walk) => walk.startLocal.slice(0, 10) === date);
  return {
    date,
    meters: dayWalks.reduce((sum, walk) => sum + walk.distanceM, 0),
    seconds: dayWalks.reduce((sum, walk) => sum + walk.movingTimeS, 0),
    label,
    isToday: date === jakartaToday(),
  };
}

function Last7Chart({
  walks,
  anchorDate,
  onSelectDate,
}: {
  walks: WalkSession[];
  /** month shown by the hero — the expanded view spans this month */
  anchorDate: string;
  onSelectDate: (date: string) => void;
}) {
  const today = jakartaToday();
  const [expanded, setExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const holdTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(false);
  // Bars only rise on the very first render — mode switches stay still.
  const [rise, setRise] = useState(true);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    setRise(false);
    const timer = window.setTimeout(() => setRise(true), 600);
    return () => window.clearTimeout(timer);
  }, [expanded]);

  useEffect(() => () => {
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
  }, []);

  const isCurrentMonth = monthKey(anchorDate) === monthKey(today);
  const monthStart = `${monthKey(anchorDate)}-01`;
  const monthEnd = isCurrentMonth ? today : endOfMonth(anchorDate);

  // Default: rolling last 7 days ending today.
  const weekDays = useMemo(() => {
    const days: ChartDay[] = [];
    for (let i = 6; i >= 0; i -= 1) {
      const date = addDays(today, -i);
      const weekday = new Date(
        Number(date.slice(0, 4)),
        Number(date.slice(5, 7)) - 1,
        Number(date.slice(8, 10)),
      ).getDay();
      days.push(chartDay(date, walks, "SMTWTFS"[weekday]));
    }
    return days;
  }, [walks, today]);

  // Expanded: one slot per date, from the 1st to today (or the month's end
  // when browsing a past month).
  const monthDays = useMemo(() => {
    const days: ChartDay[] = [];
    for (let date = monthStart; date <= monthEnd; date = addDays(date, 1)) {
      days.push(chartDay(date, walks, String(Number(date.slice(8, 10)))));
    }
    return days;
  }, [walks, monthStart, monthEnd]);

  const days = expanded ? monthDays : weekDays;

  const walked = days.filter((day) => day.meters > 0);
  const avg = walked.length
    ? walked.reduce((sum, day) => sum + day.meters, 0) / walked.length
    : 0;
  // Calibrated scale so sparse weeks still read well.
  const maxKm = Math.max(8.5, (avg / 1000) * 1.2);
  const SLOT = 88;
  const avgPx = Math.round((avg / 1000 / maxKm) * SLOT);
  const avgBottom = 12 + avgPx;

  // Land on today when the month view opens.
  useEffect(() => {
    if (!expanded) return;
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [expanded, monthStart, monthEnd]);

  // Mode switch gestures: long-press anywhere on the plot, or a decisive
  // left scroll (expand) / right scroll at the left edge (collapse).
  function onPlotPointerDown(event: React.PointerEvent) {
    dragRef.current = { startX: event.clientX, moved: false };
    clearHold();
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      dragRef.current = null;
      suppressClickRef.current = true;
      setExpanded((current) => !current);
    }, 450);
  }

  function clearHold() {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  function onPlotPointerMove(event: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dx) > 12) {
      drag.moved = true;
      clearHold();
    }
    if (!expanded && dx < -48) {
      clearHold();
      dragRef.current = null;
      suppressClickRef.current = true;
      setExpanded(true);
      return;
    }
    if (
      expanded &&
      dx > 48 &&
      scrollRef.current &&
      scrollRef.current.scrollLeft <= 0
    ) {
      clearHold();
      dragRef.current = null;
      suppressClickRef.current = true;
      setExpanded(false);
    }
  }

  function onPlotPointerUp() {
    clearHold();
    dragRef.current = null;
  }

  function onPlotClickCapture(event: React.MouseEvent) {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.stopPropagation();
    event.preventDefault();
  }

  return (
    <div className="l7">
      <div className="l7-head">
        <div className="l7-head-left">
          <span className="l7-title">{expanded ? monthLabel(anchorDate) : "Last 7 Days"}</span>
          <button
            className="l7-toggle"
            type="button"
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? "Last 7 days" : "Full month"}
          </button>
        </div>
        <span className="l7-badge">
          {walked.length}/{days.length} active · avg {formatKm(avg)} km
        </span>
      </div>
      <div
        className={`l7-plot${expanded ? " is-month" : ""}`}
        onPointerDown={onPlotPointerDown}
        onPointerMove={onPlotPointerMove}
        onPointerUp={onPlotPointerUp}
        onPointerCancel={onPlotPointerUp}
        onClickCapture={onPlotClickCapture}
      >
        {avg > 0 && (
          <div className="l7-avg-line" style={{ bottom: `${avgBottom}px` }}>
            <span className="l7-avg-tag">avg {formatKm(avg)}</span>
          </div>
        )}
        {expanded ? (
          <div className="l7-scroll" ref={scrollRef}>
            <div className={`l7-grid is-month${rise ? "" : " no-rise"}`}>
              {days.map((day) => (
                <ChartColumn key={day.date} day={day} maxKm={maxKm} slot={SLOT} onSelectDate={onSelectDate} />
              ))}
            </div>
          </div>
        ) : (
          <div className={`l7-grid${rise ? "" : " no-rise"}`}>
            {days.map((day, index) => (
              <ChartColumn
                key={day.date}
                day={day}
                maxKm={maxKm}
                slot={SLOT}
                delay={index * 45}
                onSelectDate={onSelectDate}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ChartColumn({
  day,
  maxKm,
  slot,
  delay = 0,
  onSelectDate,
}: {
  day: ChartDay;
  maxKm: number;
  slot: number;
  delay?: number;
  onSelectDate: (date: string) => void;
}) {
  const km = day.meters / 1000;
  const height = day.meters > 0 ? Math.max(18, Math.round((km / maxKm) * slot)) : 0;
  const pace = paceOf(day.seconds, day.meters);
  return (
    <div className="l7-col">
      <div className="l7-slot">
        {day.meters > 0 ? (
          <>
            <span className="l7-val">{formatKm(day.meters)}</span>
            <button
              type="button"
              className="l7-bar"
              style={{ height: `${height}px`, animationDelay: `${delay}ms` }}
              onClick={() => onSelectDate(day.date)}
              aria-label={`${formatShortDate(day.date)} · ${formatKm(day.meters)} km`}
            >
              <span className="l7-tip">
                <b>
                  {formatShortDate(day.date)} · {formatKm(day.meters)} km
                </b>
                <small>
                  {formatDuration(day.seconds)} · {pace}/km
                </small>
              </span>
            </button>
          </>
        ) : (
          <span className="l7-rest" title={`${formatShortDate(day.date)} · no walk`} />
        )}
      </div>
      <div className="l7-day">
        {day.isToday ? (
          <span className="is-today" title={`Today · ${formatShortDate(day.date)}`}>
            {day.label}
          </span>
        ) : (
          <span className={day.meters > 0 ? "is-active" : "is-rest"}>{day.label}</span>
        )}
      </div>
    </div>
  );
}

export function ManualClient({
  userId,
  data,
  walks,
  walkCount,
  points,
  pointsByWalk,
}: {
  userId: string;
  data: DashboardData | null;
  walks: WalkSession[];
  walkCount: number;
  points: number;
  pointsByWalk: Record<string, number>;
}) {
  const router = useRouter();
  const [modal, setModal] = useState<Modal>(null);
  const [tab, setTab] = useState<"quick" | "paste">("quick");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(() => {
    // Default home: if today has an activity, land on it (the hero shows the
    // latest walk of the day); otherwise fall back to the month overview.
    const today = jakartaToday();
    return walks.some((walk) => walk.startLocal.slice(0, 10) === today) ? today : null;
  });
  const [shareOpen, setShareOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [calView, setCalView] = useState<CalendarView>("month");
  const [anchorDate, setAnchorDate] = useState(() => jakartaToday());
  const [heroAnchor, setHeroAnchor] = useState(() => jakartaToday());
  const [sortBy, setSortBy] = useState<"recent" | "distance" | "duration" | "pace">("recent");
  const [quick, setQuick] = useState({
    title: "",
    km: "",
    mins: "",
    elev: "",
    date: todayInJakarta(),
    time: "17:00",
  });
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const routeFileRef = useRef<HTMLInputElement>(null);
  const heroRef = useRef<HTMLElement | null>(null);
  const [routes, setRoutes] = useState<Record<string, RoutePoint[] | null>>({});
  const routesRef = useRef(routes);
  routesRef.current = routes;
  const [routeBusy, setRouteBusy] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(false);
  // Kilometer selected from the pace chips — reflected on the route maps.
  const [activeSplitKm, setActiveSplitKm] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [overlayHistory, setOverlayHistory] = useState(false);
  const isMobile = useMediaQuery("(max-width: 599px)");

  useEffect(() => {
    let cancelled = false;

    async function migrateBrowserData() {
      const keys = [`${STORAGE_KEY}:${userId}`, STORAGE_KEY];

      for (const key of keys) {
        let raw: string | null = null;
        try {
          raw = window.localStorage.getItem(key);
        } catch {
          continue;
        }
        if (!raw) continue;

        const items = parseStored(raw);
        if (items.length === 0) {
          try {
            window.localStorage.removeItem(key);
          } catch {
            // ignore
          }
          continue;
        }

        try {
          const response = await fetch("/api/manual-activities/import", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              items: items.map(({ walk, points }) => ({ walk, points })),
            }),
          });
          if (!response.ok) continue;

          const result = (await response.json()) as AddResult;
          window.localStorage.removeItem(key);
          if (cancelled) return;

          if ((result.added ?? 0) > 0) {
            setToast(
              `${result.added} browser entr${result.added === 1 ? "y" : "ies"} imported to your PIN account.`,
            );
            router.refresh();
          }
        } catch {
          // Offline: keep the key and retry next time.
        }
      }
    }

    void migrateBrowserData();
    return () => {
      cancelled = true;
    };
  }, [router, userId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (selectedDate && !walks.some((walk) => walk.startLocal.slice(0, 10) === selectedDate)) {
      // keep the selection even if the day has no walk — history shows the empty state
    }
  }, [walks, selectedDate]);

  useEffect(() => {
    if (!modal) return;

    // Body lock with a shared counter — safe when another overlay
    // (e.g. the share sheet) holds its own lock.
    const w = window as typeof window & { __bodyLocks?: number };
    w.__bodyLocks = (w.__bodyLocks ?? 0) + 1;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModal(null);
    };
    window.addEventListener("keydown", onKey);
    const timer = window.setTimeout(() => {
      if (modal === "add") {
        if (tab === "paste") textareaRef.current?.focus();
        else titleRef.current?.focus();
      }
    }, 40);

    return () => {
      w.__bodyLocks = Math.max(0, (w.__bodyLocks ?? 1) - 1);
      if (!w.__bodyLocks) document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(timer);
    };
  }, [modal, tab]);

  async function fetchRoute(activityId: string): Promise<RoutePoint[] | null> {
    const cached = routesRef.current[activityId];
    if (cached !== undefined) return cached;

    try {
      const response = await fetch(`/api/manual-activities/${activityId}/route`);
      if (response.status === 404) {
        setRoutes((current) => ({ ...current, [activityId]: null }));
        return null;
      }
      if (!response.ok) return null;
      const payload = (await response.json()) as { points?: unknown };
      const points = payload.points;
      if (
        !Array.isArray(points) ||
        points.length < 2 ||
        !Array.isArray(points[0]) ||
        typeof points[0][0] !== "number"
      ) {
        setRoutes((current) => ({ ...current, [activityId]: null }));
        return null;
      }
      const route = points as RoutePoint[];
      setRoutes((current) => ({ ...current, [activityId]: route }));
      return route;
    } catch {
      return null;
    }
  }

  async function attachGpx(
    activityId: string,
    file: File,
    fallbackSeconds: number,
  ): Promise<void> {
    if (routeBusy) return;
    setRouteBusy(true);
    try {
      const parsed = parseGpx(await file.text());
      const points = withTimes(simplifyTrack(parsed, 900, 3), Math.max(60, fallbackSeconds));
      const distance = trackDistanceM(points);
      if (distance < 50) {
        setToast("The GPX track is too short to draw.");
        return;
      }
      // The GPX is the authoritative elevation source — fill the column when
      // the track carries <ele> readings.
      const gain = elevationGainM(parsed.map((point) => point.ele));

      const response = await fetch(`/api/manual-activities/${activityId}/route`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          points,
          ...(gain != null ? { elevationGainM: gain } : {}),
        }),
      });
      if (!response.ok) {
        setToast("Could not save the route. Try again.");
        return;
      }
      setRoutes((current) => ({ ...current, [activityId]: points }));
      setToast(
        gain != null
          ? `Route attached · elevation gain ${gain} m`
          : "Route attached to this walk.",
      );
      if (gain != null) router.refresh();
    } catch (error) {
      if (error instanceof GpxParseError) {
        setToast(error.message);
        return;
      }
      setToast("Network error. Try again.");
    } finally {
      setRouteBusy(false);
      if (routeFileRef.current) routeFileRef.current.value = "";
    }
  }

  function openAdd(options?: { tab?: "quick" | "paste"; date?: string }) {
    const date = options?.date;
    setTab(options?.tab ?? "quick");
    if (date) {
      setQuick((current) => ({ ...current, date }));
    }
    setError(null);
    setModal("add");
  }

  function toggleDate(date: string) {
    setSelectedDate((current) => (current === date ? null : date));
  }

  function handleToday() {
    setAnchorDate(jakartaToday());
    setSelectedDate(null);
  }

  function handleMonthNav(delta: number) {
    if (calView === "day") {
      setAnchorDate(addDays(anchorDate, delta));
      return;
    }
    if (calView === "week") {
      setAnchorDate(addDays(anchorDate, delta * 7));
      return;
    }
    setAnchorDate(addMonths(anchorDate, delta));
  }

  function handleHeroMonthNav(delta: number) {
    setHeroAnchor((current) => addMonths(current, delta));
  }

  async function postJson(url: string, body: unknown) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => null)) as AddResult | null;
    return { response, payload };
  }

  function finishAdd(payload: AddResult | null) {
    if (!payload || (payload.added ?? 0) === 0) {
      setError(
        (payload?.duplicates ?? 0) > 0
          ? `Already saved — ${payload?.duplicates} duplicate${
              payload?.duplicates === 1 ? "" : "s"
            } skipped.`
          : "No walking rows found. Check the field order and try again.",
      );
      return;
    }

    setModal(null);
    setError(null);
    const skipped = skippedLabel(payload);
    setToast(
      `${payload.added} walk${payload.added === 1 ? "" : "s"} added${
        (payload.duplicates ?? 0) > 0 ? ` · ${payload.duplicates} duplicates skipped` : ""
      }${skipped ? ` · ${skipped}` : ""}.`,
    );
    router.refresh();
  }

  async function addPaste() {
    if (!text.trim()) {
      setError("Paste a few rows first.");
      return;
    }

    if (/<\?xml|<gpx[\s>]|<trkpt|<TrainingCenterDatabase|<Trackpoint/i.test(text)) {
      setError(
        "This looks like a GPX/TCX file, not table rows. Open the walk detail and use Attach GPX route instead.",
      );
      return;
    }

    setBusy(true);
    try {
      const { response, payload } = await postJson("/api/manual-activities", { text });
      if (!response.ok) {
        setError(payload?.error ?? "Could not save activities.");
        return;
      }
      finishAdd(payload);
      setText("");
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function addQuick() {
    const title = quick.title.trim();
    const km = Number(quick.km);
    const mins = Number(quick.mins);
    const elev = quick.elev.trim() === "" ? null : Number(quick.elev);

    if (!title || !quick.date || !quick.time || !Number.isFinite(km) || km <= 0) {
      setError("Fill the title, date, time, and a positive distance.");
      return;
    }
    if (!Number.isFinite(mins) || mins <= 0) {
      setError("Duration must be a positive number of minutes.");
      return;
    }
    if (elev !== null && (!Number.isFinite(elev) || elev < 0)) {
      setError("Elevation gain must be a positive number of meters.");
      return;
    }

    const startLocal = `${quick.date}T${quick.time}:00+07:00`;
    const distanceM = Math.round(km * 1000);
    const seconds = Math.round(mins * 60);

    setBusy(true);
    try {
      const { response, payload } = await postJson("/api/manual-activities/import", {
        items: [
          {
            walk: {
              id: `quick-${Date.now()}`,
              name: title,
              startLocal,
              distanceM,
              movingTimeS: seconds,
              elapsedTimeS: seconds,
              ...(elev !== null ? { elevationGainM: Math.round(elev) } : {}),
            },
            points: Math.max(1, Math.round(km / 2)),
          },
        ],
      });
      if (!response.ok) {
        setError(payload?.error ?? "Could not save the walk.");
        return;
      }
      finishAdd(payload);
      setQuick((current) => ({ ...current, title: "", km: "", mins: "", elev: "" }));
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    if (!window.confirm("Delete all manual activities from your PIN account?")) return;

    setBusy(true);
    try {
      const response = await fetch("/api/manual-activities", { method: "DELETE" });
      if (!response.ok) {
        setError("Could not clear activities.");
        return;
      }
      setModal(null);
      setToast("All activities cleared.");
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function loadSample() {
    setBusy(true);
    try {
      const { response, payload } = await postJson("/api/manual-activities", { text: SAMPLE });
      if (!response.ok) {
        setError(payload?.error ?? "Could not load the sample.");
        return;
      }
      if ((payload?.added ?? 0) === 0) {
        setToast("Sample already saved.");
        setModal(null);
        return;
      }
      setModal(null);
      setToast(`${payload?.added} sample walks added.`);
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const month = data?.month ?? null;
  const historyWalks = useMemo(() => {
    const base = selectedDate
      ? filterWalksByRange(walks, { start: selectedDate, end: selectedDate })
      : filterWalksByRange(walks, { start: "0000-01-01", end: "9999-12-31" });

    if (selectedDate) return base;

    const sorted = [...base];
    if (sortBy === "distance") sorted.sort((a, b) => b.distanceM - a.distanceM);
    else if (sortBy === "duration") sorted.sort((a, b) => b.movingTimeS - a.movingTimeS);
    else if (sortBy === "pace") sorted.sort((a, b) => paceSecPerKm(a) - paceSecPerKm(b));
    return sorted;
  }, [walks, selectedDate, sortBy]);
  const avgWalk = month && month.walkCount > 0 ? month.distanceM / month.walkCount : 0;
  const longest = data?.records.longestMonthM ?? 0;
  const streak = data?.records.fiveKStreak ?? 0;

  // Month overview in the hero is browsable: stats come from the client-side
  // walks list, bounded by the first month with walks and the current month.
  const currentMonthKey = monthKey(jakartaToday());
  const heroMonthKey = monthKey(heroAnchor);
  const firstMonthKey = useMemo(() => {
    let earliest: string | null = null;
    for (const walk of walks) {
      const key = monthKey(walk.startLocal);
      if (earliest === null || key < earliest) earliest = key;
    }
    return earliest ?? currentMonthKey;
  }, [walks, currentMonthKey]);
  const hasPrevHeroMonth = heroMonthKey > firstMonthKey;
  const hasNextHeroMonth = heroMonthKey < currentMonthKey;
  const viewedMonth = useMemo(() => {
    const inMonth = walks.filter((walk) => monthKey(walk.startLocal) === heroMonthKey);
    const distanceM = inMonth.reduce((sum, walk) => sum + walk.distanceM, 0);
    const movingTimeS = inMonth.reduce((sum, walk) => sum + walk.movingTimeS, 0);
    const label =
      formatMonthLabel(heroAnchor) +
      (heroMonthKey.slice(0, 4) === currentMonthKey.slice(0, 4) ? "" : ` ${heroMonthKey.slice(0, 4)}`);
    return {
      label,
      distanceM,
      movingTimeS,
      walkCount: inMonth.length,
      avgPaceSecPerKm: distanceM > 0 ? movingTimeS / (distanceM / 1000) : 0,
    };
  }, [walks, heroAnchor, heroMonthKey, currentMonthKey]);
  const viewedAvgWalk = viewedMonth.walkCount > 0 ? viewedMonth.distanceM / viewedMonth.walkCount : 0;
  const viewedAvgBarWidth = longest > 0 ? Math.min(100, Math.max(12, (viewedAvgWalk / longest) * 100)) : 0;
  // Walks of the browsed month, newest first — feeds the distance breakdown.
  const viewedMonthWalks = useMemo(
    () =>
      walks
        .filter((walk) => monthKey(walk.startLocal) === heroMonthKey)
        .sort((a, b) => (a.startLocal < b.startLocal ? 1 : -1)),
    [walks, heroMonthKey],
  );
  const selected = useMemo(() => {
    if (!selectedDate) return null;
    const dayWalks = walks.filter((walk) => walk.startLocal.slice(0, 10) === selectedDate);
    if (dayWalks.length === 0) return null;
    return dayWalks.reduce((latest, walk) => (walk.startLocal > latest.startLocal ? walk : latest));
  }, [walks, selectedDate]);
  const selectedPoints = selected ? (pointsByWalk[selected.id] ?? 0) : 0;
  const selectedDelta = selected ? selected.distanceM - avgWalk : 0;
  const selectedRoute = selected ? (routes[selected.id] ?? null) : null;
  // Average speed for the detail metric card (replaces the start-time card).
  const selectedAvgSpeed =
    selected && selected.movingTimeS > 0
      ? selected.distanceM / 1000 / (selected.movingTimeS / 3600)
      : 0;
  const selectedKind = selected ? activityKind(selected) : "training";

  // Sharing the month overview must reflect the browsed month, not just the
  // current one; activity shares are untouched.
  const shareData = useMemo(() => {
    if (!data) return null;
    if (selected) return data;
    return {
      ...data,
      month: {
        ...data.month,
        label: viewedMonth.label,
        distanceM: viewedMonth.distanceM,
        movingTimeS: viewedMonth.movingTimeS,
        walkCount: viewedMonth.walkCount,
        avgPaceSecPerKm: viewedMonth.avgPaceSecPerKm,
        previous: null,
      },
    };
  }, [data, selected, viewedMonth]);

  // Swipe navigation between activities (mobile home).
  const medals = useMemo(() => medalMap(walks), [walks]);
  const selectedMedals = selected ? (medals.get(selected.id) ?? []) : [];
  const navWalks = useMemo(
    () => [...walks].sort((a, b) => (a.startLocal < b.startLocal ? 1 : -1)),
    [walks],
  );
  const navIndex = selected ? navWalks.findIndex((w) => w.id === selected.id) : -1;
  const suppressClickRef = useRef(false);

  // Swipe navigation between activities (mobile home). The card transform is
  // driven directly through a ref so dragging never triggers a re-render —
  // it follows the finger 1:1 at 60fps.
  const swipe = useRef({
    active: false,
    animating: false,
    mode: "idle" as "idle" | "horizontal" | "vertical",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastT: 0,
    vx: 0, // px/ms — lets a quick flick commit even on a short drag
    dx: 0,
  });

  const SWIPE_DISTANCE = 72; // px of drag to commit
  const SWIPE_FLICK_V = 0.55; // px/ms of velocity to commit a short drag
  const SWIPE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

  function setHeroTransform(x: number, transition?: string, opacity?: number) {
    const el = heroRef.current;
    if (!el) return;
    el.style.transition = transition ?? "";
    if (opacity === undefined) el.style.opacity = "";
    else el.style.opacity = String(opacity);
    el.style.transform = x === 0 ? "" : `translateX(${x}px)`;
  }

  function handleSwipeNavigate(dir: 1 | -1) {
    const nextIndex = navIndex + dir;
    if (nextIndex < -1 || nextIndex >= navWalks.length) return; // boundary
    if (nextIndex === -1) {
      setSelectedDate(null); // back to month overview
      return;
    }
    setSelectedDate(navWalks[nextIndex].startLocal.slice(0, 10));
  }

  function onCardPointerDown(event: React.PointerEvent) {
    if (!isMobile || swipe.current.animating) return;
    const s = swipe.current;
    s.active = true;
    s.mode = "idle";
    s.startX = event.clientX;
    s.startY = event.clientY;
    s.lastX = event.clientX;
    s.lastT = event.timeStamp;
    s.vx = 0;
    s.dx = 0;
  }

  function onCardPointerMove(event: React.PointerEvent) {
    const s = swipe.current;
    if (!s.active || s.animating) return;
    const dx = event.clientX - s.startX;
    const dy = event.clientY - s.startY;
    if (s.mode === "idle") {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      s.mode = Math.abs(dx) > Math.abs(dy) * 1.2 ? "horizontal" : "vertical";
      if (s.mode === "vertical") {
        s.active = false; // let the page scroll normally
        return;
      }
      // Lock the gesture so the card keeps tracking even if the finger
      // drifts off the card.
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* noop */
      }
    }
    if (s.mode !== "horizontal") return;

    const dt = Math.max(event.timeStamp - s.lastT, 1);
    s.vx = (event.clientX - s.lastX) / dt;
    s.lastX = event.clientX;
    s.lastT = event.timeStamp;

    const dir = dx < 0 ? 1 : -1;
    const inRange = navIndex + dir >= -1 && navIndex + dir < navWalks.length;
    suppressClickRef.current = true;
    // Boundary resistance: past the ends the card only follows a fifth,
    // and never more than 90px, so the page never gets pushed sideways.
    s.dx = inRange ? dx : Math.max(-90, Math.min(90, dx * 0.2));
    setHeroTransform(s.dx, "none");
  }

  function settleHero() {
    const s = swipe.current;
    setHeroTransform(0, `transform 0.3s ${SWIPE_EASE}`);
    window.setTimeout(() => {
      if (!s.active && !s.animating) setHeroTransform(0);
    }, 320);
  }

  function onCardPointerUp() {
    const s = swipe.current;
    if (!s.active || s.animating) return;
    s.active = false;
    s.mode = "idle";
    const { dx, vx } = s;
    const dir: 1 | -1 = dx < 0 ? 1 : -1;
    const canGo = navIndex + dir >= -1 && navIndex + dir < navWalks.length;
    const far = Math.abs(dx) > SWIPE_DISTANCE;
    const flick = Math.abs(dx) > 24 && Math.abs(vx) > SWIPE_FLICK_V;
    if (canGo && (far || flick)) {
      animateSwipe(dir);
    } else {
      settleHero();
    }
  }

  function onCardPointerCancel() {
    const s = swipe.current;
    if (s.animating) return;
    s.active = false;
    s.mode = "idle";
    if (s.dx !== 0) {
      s.dx = 0;
      settleHero();
    }
  }

  function animateSwipe(dir: 1 | -1) {
    const el = heroRef.current;
    const s = swipe.current;
    if (!el) return;
    s.animating = true;
    s.dx = 0;
    const w = el.offsetWidth || 360;
    el.style.pointerEvents = "none";
    // Slide the current card out the way the finger went, then bring the
    // next card in from the opposite side with a soft spring.
    setHeroTransform(-dir * w * 0.5, `transform 0.2s cubic-bezier(0.4, 0, 1, 1), opacity 0.2s ease`, 0);
    window.setTimeout(() => {
      flushSync(() => handleSwipeNavigate(dir));
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setHeroTransform(dir * w * 0.4, "none", 0);
          requestAnimationFrame(() => {
            setHeroTransform(0, `transform 0.34s ${SWIPE_EASE}`, 1);
            window.setTimeout(() => {
              el.style.pointerEvents = "";
              if (!s.active) setHeroTransform(0);
              s.animating = false;
            }, 360);
          });
        });
      });
    }, 200);
  }

  useEffect(() => {
    const id = selected?.id;
    if (!id) return;
    void fetchRoute(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // A new walk resets the km-chip selection.
  useEffect(() => {
    setActiveSplitKm(null);
  }, [selected?.id]);

  // The inline map lives in the right column — close it when the day changes.
  useEffect(() => {
    setExplorerOpen(false);
  }, [selectedDate]);

  return (
    <div className="wl-shell">
      {!data || !month ? (
        <section className="wl-empty">
          <span className="wl-kicker">No activities yet</span>
          <h2 className="wl-empty-title">Add your first walk</h2>
          <p className="wl-empty-copy">
            Quick add one walk, or paste rows from the activity table. Entries are saved to your
            PIN account and follow you across devices.
          </p>
          <div className="wl-actions">
            <button className="wl-btn wl-btn-accent" type="button" onClick={() => openAdd({ tab: "quick" })}>
              + Add Walk
            </button>
            <button className="wl-btn wl-btn-ghost" type="button" onClick={() => openAdd({ tab: "paste" })}>
              Paste rows
            </button>
          </div>
        </section>
      ) : (
        <main className="wl-main">
          <section
            className="wl-hero"
            ref={heroRef}
            onPointerDown={onCardPointerDown}
            onPointerMove={onCardPointerMove}
            onPointerUp={onCardPointerUp}
            onPointerCancel={onCardPointerCancel}
            onClickCapture={(event) => {
              if (suppressClickRef.current) {
                event.stopPropagation();
                event.preventDefault();
                suppressClickRef.current = false;
              }
            }}
          >
            <div className="wl-accent-line" />

            {selected ? (
              <>
                <div className="wl-row">
                  <div className="wl-row-left">
                    <span className="wl-activity-pill">
                      <WalkIcon />
                      Walk
                    </span>
                    <span
                      className={`wl-kind-pill${selectedKind === "race" ? " is-race" : " is-training"}`}
                    >
                      {selectedKind === "race" ? "Race" : "Training"}
                    </span>
                  </div>
                  <div className="wl-actions">
                    <button
                      className={`wl-home${selectedRoute ? " is-active" : ""}`}
                      type="button"
                      aria-label="Attach GPX route"
                      title="Attach GPX route"
                      disabled={routeBusy}
                      onClick={() => routeFileRef.current?.click()}
                    >
                      <RouteIcon />
                    </button>
                    <input
                      ref={routeFileRef}
                      className="share-file"
                      type="file"
                      accept=".gpx,application/gpx+xml,text/xml"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file && selected) {
                          void attachGpx(selected.id, file, selected.movingTimeS);
                        }
                      }}
                    />
                    <button
                      className="wl-home"
                      type="button"
                      aria-label="Share image"
                      onClick={() => setShareOpen(true)}
                    >
                      <ShareIcon />
                    </button>
                    <button
                      className="wl-home"
                      type="button"
                      aria-label="Back to month overview"
                      title="Back to month overview"
                      onClick={() => setSelectedDate(null)}
                    >
                      <HomeIcon />
                    </button>
                  </div>
                </div>

                <div className="wl-detail-main">
                  <h2 className="wl-detail-title">{selected.name}</h2>
                  <p className="wl-detail-meta">
                    {formatShortDate(selected.startLocal)} · {selected.startLocal.slice(11, 16)}
                  </p>

                  {selectedMedals.length > 0 && (
                    <div className="wl-medals">
                      {selectedMedals.map((medal) => (
                        <span
                          className={`wl-medal${medal.id === "longest-run" ? " is-longest" : " is-tenk"}`}
                          key={medal.id}
                          title={medal.title}
                        >
                          {medal.icon} {medal.label}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="wl-hero-line">
                    <span className="wl-hero-number">{formatKm(selected.distanceM)}</span>
                    <span className="wl-unit">km</span>
                  </div>

                  <div className="wl-stats">
                    <StatCard label="Duration" value={formatDuration(selected.movingTimeS)} />
                    <StatCard
                      label="Pace (/km)"
                      value={formatPace(selected.movingTimeS / (selected.distanceM / 1000))}
                      accent
                    />
                    <StatCard label="Avg speed" value={`${selectedAvgSpeed.toFixed(1)} km/h`} />
                  </div>

                  <div className="wl-substats">
                    <div className="wl-substat">
                      <span className="wl-stat-label">vs avg / walk</span>
                      <span className="wl-substat-value">
                        {selectedDelta >= 0 ? "+" : "-"}
                        {formatKm(Math.abs(selectedDelta))} km
                      </span>
                    </div>
                    <div className="wl-substat is-peak">
                      <span className="wl-stat-label">Points</span>
                      <span className="wl-peak-value">+{selectedPoints} pts</span>
                    </div>
                    {selected.elevationGainM != null && (
                      <div className="wl-substat">
                        <span className="wl-stat-label">Elev gain</span>
                        <span className="wl-substat-value">
                          {Math.round(selected.elevationGainM)} m
                        </span>
                      </div>
                    )}
                  </div>

                  {selectedRoute && (
                    <div className="wl-route-block">
                      <RoutePreview
                        points={selectedRoute}
                        activeKm={activeSplitKm}
                        onExpand={() => setExplorerOpen(true)}
                      />
                    </div>
                  )}

                  {selectedRoute ? (
                    <KmPaceBreakdown
                      points={selectedRoute}
                      activeKm={activeSplitKm}
                      onSelectKm={(km) =>
                        setActiveSplitKm((current) => (current === km ? null : km))
                      }
                    />
                  ) : (
                    <p className="wl-detail-hint">
                      Tap the paperclip icon to attach a GPX route for this walk.
                    </p>
                  )}
                </div>
              </>
            ) : selectedDate ? (
              <div className="wl-detail-main">
                <div className="wl-row">
                  <div className="wl-row-left">
                    <span className="wl-kicker">No walk logged</span>
                    <span className="wl-badge">
                      {formatShortDate(selectedDate)}
                    </span>
                  </div>
                  <div className="wl-actions">
                    <button
                      className="wl-home"
                      type="button"
                      aria-label="Back to month overview"
                      title="Back to month overview"
                      onClick={() => setSelectedDate(null)}
                    >
                      <HomeIcon />
                    </button>
                  </div>
                </div>

                <div className="wl-hero-line">
                  <span className="wl-hero-number">0.0</span>
                  <span className="wl-unit">km</span>
                </div>

                <p className="wl-detail-meta">
                  {formatShortDate(selectedDate ?? jakartaToday())} · rest day
                </p>

                <div className="wl-actions">
                  <button
                    className="wl-btn wl-btn-accent"
                    type="button"
                    onClick={() => openAdd({ date: selectedDate ?? undefined })}
                  >
                    + Log this day
                  </button>
                  <button
                    className="wl-btn wl-btn-ghost"
                    type="button"
                    onClick={() => setSelectedDate(null)}
                  >
                    Back to month overview
                  </button>
                </div>

                <p className="wl-detail-hint">
                  No walk recorded on this date. Log one, or pick a day with a walk.
                </p>
              </div>
            ) : (
              <>
                <div className="wl-row">
                  <div className="wl-row-left">
                    <span className="wl-month-name">{viewedMonth.label}</span>
                  </div>
                  <div className="wl-actions">
                    {hasPrevHeroMonth && (
                      <button
                        className="wl-home"
                        type="button"
                        aria-label="Previous month"
                        title="Previous month"
                        onClick={() => handleHeroMonthNav(-1)}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M15 18l-6-6 6-6" />
                        </svg>
                      </button>
                    )}
                    <button
                      className="wl-home"
                      type="button"
                      aria-label="GPX route report"
                      title="GPX route report"
                      onClick={() => setReportOpen(true)}
                    >
                      <ReportIcon />
                    </button>
                    <button
                      className="wl-home"
                      type="button"
                      aria-label="Share image"
                      onClick={() => setShareOpen(true)}
                    >
                      <ShareIcon />
                    </button>
                    {hasNextHeroMonth && (
                      <button
                        className="wl-home"
                        type="button"
                        aria-label="Next month"
                        title="Next month"
                        onClick={() => handleHeroMonthNav(1)}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M9 18l6-6-6-6" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>

                <div className="wl-detail-main">
                  <div className="wl-hero-line">
                    <span className="wl-hero-number">{formatKm(viewedMonth.distanceM)}</span>
                    <span className="wl-unit">km</span>
                  </div>

                  <div className="wl-stats">
                    <StatCard label="Walks" value={String(viewedMonth.walkCount)} />
                    <StatCard label="Duration" value={formatDuration(viewedMonth.movingTimeS)} />
                    <StatCard
                      label="Avg pace"
                      value={`${formatPace(viewedMonth.avgPaceSecPerKm)}/km`}
                      accent
                    />
                  </div>

                  <div className="wl-substats">
                    <div className="wl-substat">
                      <div className="wl-row">
                        <span className="wl-stat-label">Avg / walk</span>
                        <span className="wl-substat-value">{formatKm(viewedAvgWalk)} km</span>
                      </div>
                      <div className="wl-avg-track">
                        <span style={{ width: `${viewedAvgBarWidth}%` }} />
                      </div>
                    </div>
                    <div className="wl-substat is-peak">
                      <span className="wl-stat-label">Peak</span>
                      <span className="wl-peak-value">{formatKm(longest)} km</span>
                    </div>
                  </div>

                  <Last7Chart
                    walks={walks}
                    anchorDate={heroAnchor}
                    onSelectDate={(date) => setSelectedDate(date)}
                  />

                  {/* Keyed by month so the breakdown drawer resets on month nav. */}
                  <DistanceBreakdown
                    key={heroMonthKey}
                    walks={viewedMonthWalks}
                    monthLabel={viewedMonth.label}
                    onSelectDate={(date) => setSelectedDate(date)}
                  />
                </div>
              </>
            )}
          </section>

          {!isMobile && explorerOpen && selected && selectedRoute ? (
            <div className="wl-side wl-side-explorer">
              <RouteExplorer
                variant="inline"
                points={selectedRoute}
                walk={selected}
                initialActiveKm={activeSplitKm}
                onClose={() => setExplorerOpen(false)}
              />
            </div>
          ) : !isMobile ? (
          <div className="wl-side">
            <CalendarCard
              walks={walks}
              view={calView}
              anchorDate={anchorDate}
              selectedDate={selectedDate}
              streak={data.records.fiveKStreak}
              onSelectDate={toggleDate}
              onViewChange={setCalView}
              onMonthNav={handleMonthNav}
              onToday={handleToday}
              onAddForDate={(date) => openAdd({ date })}
            />

            <section className="wl-card wl-history">
              <HistoryList
                walks={historyWalks}
                selectedDate={selectedDate}
                walkCount={walkCount}
                sortBy={sortBy}
                onSort={(key) => {
                  setSortBy(key);
                  setSelectedDate(null);
                }}
                onToggleDate={toggleDate}
                onShowAll={() => setSelectedDate(null)}
                medals={medals}
              />
            </section>
          </div>
          ) : null}
        </main>
      )}

      <BottomNav
        open={menuOpen}
        walkCount={walkCount}
        points={points}
        compact={!isMobile}
        onToggle={() => setMenuOpen((current) => !current)}
        onHome={() => {
          setMenuOpen(false);
          setExplorerOpen(false);
          setSelectedDate(null);
        }}
        onCalendar={() => {
          setMenuOpen(false);
          setExplorerOpen(false);
          setOverlayHistory(false);
          setCalendarOpen(true);
        }}
        onAdd={() => {
          setMenuOpen(false);
          openAdd({ tab: "quick" });
        }}
        onClear={() => {
          setMenuOpen(false);
          setModal("clear");
        }}
        onClose={() => setMenuOpen(false)}
      />

      {isMobile && calendarOpen && (
        <div className="mobile-calendar">
          <div className="mobile-overlay-head">
            {overlayHistory && (
              <button
                className="wl-home"
                type="button"
                aria-label="Back to calendar"
                onClick={() => {
                  setSelectedDate(null);
                  setOverlayHistory(false);
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
            )}
            <span className="wl-kicker">{overlayHistory ? "History" : "Calendar"}</span>
            <button
              className="wl-home"
              type="button"
              aria-label="Close"
              onClick={() => {
                setCalendarOpen(false);
                setOverlayHistory(false);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {overlayHistory && selectedDate ? (
            historyWalks.length > 0 ? (
              <section className="wl-card wl-history mobile-history">
                <HistoryList
                  walks={historyWalks}
                  selectedDate={selectedDate}
                  walkCount={walkCount}
                  sortBy={sortBy}
                  onSort={setSortBy}
                  onToggleDate={toggleDate}
                  onShowAll={() => {
                    setSelectedDate(null);
                    setOverlayHistory(false);
                  }}
                  onRowSelect={() => {
                    setCalendarOpen(false);
                    setOverlayHistory(false);
                  }}
                  medals={medals}
                />
              </section>
            ) : (
              <section className="wl-card mobile-history-empty">
                <p className="wl-empty-note">
                  No walk logged on {formatShortDate(selectedDate)}.
                </p>
                <div className="wl-actions">
                  <button
                    className="wl-btn wl-btn-accent"
                    type="button"
                    onClick={() => {
                      setCalendarOpen(false);
                      setOverlayHistory(false);
                      openAdd({ date: selectedDate });
                    }}
                  >
                    + Log this day
                  </button>
                  <button
                    className="wl-btn wl-btn-ghost"
                    type="button"
                    onClick={() => {
                      setSelectedDate(null);
                      setOverlayHistory(false);
                    }}
                  >
                    Back to calendar
                  </button>
                </div>
              </section>
            )
          ) : (
            <CalendarCard
              walks={walks}
              view={calView}
              anchorDate={anchorDate}
              selectedDate={selectedDate}
              streak={data?.records.fiveKStreak ?? 0}
              onSelectDate={(date) => {
                const wasSelected = selectedDate === date;
                toggleDate(date);
                setOverlayHistory(!wasSelected);
              }}
              onViewChange={setCalView}
              onMonthNav={handleMonthNav}
              onToday={handleToday}
              onAddForDate={(date) => openAdd({ date })}
            />
          )}
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}

      {shareOpen && shareData && (
        <ShareSheet
          data={shareData}
          selectedWalk={selected}
          selectedPoints={selectedPoints}
          route={selectedRoute}
          medals={selectedMedals}
          onClose={() => setShareOpen(false)}
        />
      )}

      {reportOpen && !selected && data && (
        <MonthRouteReport
          walks={viewedMonthWalks}
          monthLabel={viewedMonth.label}
          routes={routes}
          onFetchRoute={fetchRoute}
          onDataChanged={() => router.refresh()}
          onClose={() => setReportOpen(false)}
        />
      )}

      {explorerOpen && selected && selectedRoute && (
        <RouteExplorer
          points={selectedRoute}
          walk={selected}
          initialActiveKm={activeSplitKm}
          onClose={() => setExplorerOpen(false)}
        />
      )}

      {modal === "add" && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setModal(null);
          }}
        >
          <div className="modal wl-modal" role="dialog" aria-modal="true" aria-labelledby="add-title">
            <div className="modal-head">
              <div>
                <p className="wl-kicker">Add activity</p>
                <h2 className="heading" id="add-title">
                  Add Walk
                </h2>
              </div>
              <button className="wl-btn wl-btn-ghost" type="button" onClick={() => setModal(null)}>
                Close
              </button>
            </div>

            <div className="wl-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "quick"}
                className={tab === "quick" ? "is-active" : ""}
                onClick={() => {
                  setTab("quick");
                  setError(null);
                }}
              >
                Quick add
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "paste"}
                className={tab === "paste" ? "is-active" : ""}
                onClick={() => {
                  setTab("paste");
                  setError(null);
                }}
              >
                Paste rows
              </button>
            </div>

            {tab === "quick" ? (
              <div className="wl-form">
                <label className="wl-field wl-field-wide">
                  <span>Activity title</span>
                  <input
                    ref={titleRef}
                    className="wl-input"
                    value={quick.title}
                    onChange={(event) =>
                      setQuick((current) => ({ ...current, title: event.target.value }))
                    }
                    placeholder="e.g. Evening 6k"
                  />
                </label>
                <div className="wl-form-grid">
                  <label className="wl-field">
                    <span>Date</span>
                    <input
                      className="wl-input"
                      type="date"
                      value={quick.date}
                      onChange={(event) =>
                        setQuick((current) => ({ ...current, date: event.target.value }))
                      }
                    />
                  </label>
                  <label className="wl-field">
                    <span>Start</span>
                    <input
                      className="wl-input"
                      type="time"
                      value={quick.time}
                      onChange={(event) =>
                        setQuick((current) => ({ ...current, time: event.target.value }))
                      }
                    />
                  </label>
                  <label className="wl-field">
                    <span>Distance (km)</span>
                    <input
                      className="wl-input"
                      type="number"
                      min="0.1"
                      max="200"
                      step="0.1"
                      value={quick.km}
                      onChange={(event) =>
                        setQuick((current) => ({ ...current, km: event.target.value }))
                      }
                      placeholder="5.4"
                    />
                  </label>
                  <label className="wl-field">
                    <span>Duration (min)</span>
                    <input
                      className="wl-input"
                      type="number"
                      min="1"
                      max="1440"
                      value={quick.mins}
                      onChange={(event) =>
                        setQuick((current) => ({ ...current, mins: event.target.value }))
                      }
                      placeholder="62"
                    />
                  </label>
                  <label className="wl-field">
                    <span>Elev gain (m)</span>
                    <input
                      className="wl-input"
                      type="number"
                      min="0"
                      max="5000"
                      step="1"
                      value={quick.elev}
                      onChange={(event) =>
                        setQuick((current) => ({ ...current, elev: event.target.value }))
                      }
                      placeholder="optional"
                    />
                  </label>
                </div>
              </div>
            ) : (
              <textarea
                ref={textareaRef}
                className="paste-input"
                value={text}
                onChange={(event) => setText(event.target.value)}
                spellCheck={false}
                aria-label="Activity rows"
                placeholder={`16 Nov 2026\n16 Nov 2026, 16.54\n16 Nov 2026, 18.16\nDiterima\nEasy 6k\nWalking\n+3\n1j 21m\n7,07 km\n0 kkal`}
              />
            )}

            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}

            <div className="modal-actions">
              <button
                className="wl-btn wl-btn-accent"
                type="button"
                onClick={tab === "quick" ? addQuick : addPaste}
                disabled={busy}
              >
                {busy ? "Saving…" : "Save Walk"}
              </button>
              {tab === "paste" ? (
                <button
                  className="wl-btn wl-btn-ghost"
                  type="button"
                  onClick={() => setText(SAMPLE)}
                  disabled={busy}
                >
                  Load sample
                </button>
              ) : null}
              <button
                className="wl-btn wl-btn-ghost"
                type="button"
                onClick={() => setModal(null)}
                disabled={busy}
              >
                Cancel
              </button>
            </div>

            <p className="hint">
              {tab === "quick"
                ? "Saved as Walking at +07:00. Points follow the same rule as the sample (1 point per 2 km, minimum 1)."
                : "Order: date, start, end, status, activity, sport, points, duration, distance, calories. Headers and calories are optional."}
            </p>
          </div>
        </div>
      )}

      {modal === "clear" && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setModal(null);
          }}
        >
          <div className="modal wl-modal wl-modal-sm" role="dialog" aria-modal="true">
            <div className="modal-head">
              <div>
                <p className="wl-kicker">Danger zone</p>
                <h2 className="heading">Clear or restore</h2>
              </div>
            </div>
            <p className="sub">
              Clear all manual walks from your PIN account, or load the November sample again.
            </p>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button className="btn btn-danger" type="button" onClick={clearAll} disabled={busy}>
                {busy ? "Working…" : "Clear all"}
              </button>
              <button className="wl-btn wl-btn-ghost" type="button" onClick={loadSample} disabled={busy}>
                Load sample
              </button>
              <button className="wl-btn wl-btn-ghost" type="button" onClick={() => setModal(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
