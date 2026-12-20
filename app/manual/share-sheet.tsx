"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  clampRange,
  coverFit,
  drawFullCardShare,
  drawMinimalShare,
  drawShareImage,
  SHARE_MODE_ORDER,
  shareCanvasSize,
  shareFileName,
  stickerRect,
  type ShareMode,
  type ShareStickerLayer,
} from "./share-draw";
import type { RoutePoint } from "./route-map";
import type { Medal } from "./medals";
import type { DashboardData, WalkSession } from "@/lib/strava/types";

type Format = "4:5" | "9:16";

const FORMATS: Record<Format, { width: number; height: number; label: string }> = {
  "4:5": { width: 1080, height: 1350, label: "4:5 post" },
  "9:16": { width: 1080, height: 1920, label: "9:16 story" },
};

const SHARE_MODE_LABELS: Record<ShareMode, string> = {
  card: "Card",
  full: "Full card",
  minimal: "Minimal",
};

function todayInJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}

type PhotoLayer = { img: HTMLImageElement; url: string };
type StickerLayer = ShareStickerLayer & { url: string };
type DragTarget = { startX: number; startY: number; cx: number; cy: number };

export function ShareSheet({
  data,
  selectedWalk,
  selectedPoints,
  route,
  medals,
  onClose,
}: {
  data: DashboardData;
  selectedWalk: WalkSession | null;
  selectedPoints: number;
  route: RoutePoint[] | null;
  medals: Medal[];
  onClose: () => void;
}) {
  const [format, setFormat] = useState<Format>("4:5");
  const [photo, setPhoto] = useState<PhotoLayer | null>(null);
  const [sticker, setSticker] = useState<StickerLayer | null>(null);
  const [routeOn, setRouteOn] = useState(true);
  const [fontsReady, setFontsReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const photoRearRef = useRef<HTMLInputElement>(null);
  const photoUserRef = useRef<HTMLInputElement>(null);
  const photoUploadRef = useRef<HTMLInputElement>(null);
  const stickerRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<DragTarget | null>(null);

  const [mode, setMode] = useState<ShareMode>("card");
  const stageRef = useRef<HTMLDivElement>(null);
  // Pager swipe state — driven through refs so dragging never re-renders.
  const stageSwipe = useRef({
    active: false,
    animating: false,
    axis: "idle" as "idle" | "horizontal" | "vertical",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastT: 0,
    vx: 0, // px/ms — a quick flick commits even on a short drag
    dx: 0,
  });

  const modeIndex = SHARE_MODE_ORDER.indexOf(mode);
  const { width, height } = shareCanvasSize(format, mode);
  const routeShown = Boolean(route && routeOn && selectedWalk);

  useEffect(() => {
    let cancelled = false;
    document.fonts.ready.then(() => {
      if (!cancelled) setFontsReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    // Body lock with a shared counter — safe when another overlay
    // (e.g. the add/clear modal) holds its own lock.
    const w = window as typeof window & { __bodyLocks?: number };
    w.__bodyLocks = (w.__bodyLocks ?? 0) + 1;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      w.__bodyLocks = Math.max(0, (w.__bodyLocks ?? 1) - 1);
      if (!w.__bodyLocks) document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const kicker = document.querySelector(".wl-kicker") ?? document.body;
    const fonts = {
      sans: getComputedStyle(document.body).fontFamily,
      mono: getComputedStyle(kicker).fontFamily,
    };

    if (mode === "full") {
      drawFullCardShare(ctx, {
        width,
        height,
        data,
        selectedWalk,
        selectedPoints,
        photo: photo?.img ?? null,
        fonts,
        medals,
      });
    } else if (mode === "minimal") {
      drawMinimalShare(ctx, {
        width,
        height,
        photo: photo?.img ?? null,
        route: routeShown ? route : null,
        fonts,
        medals,
      });
    } else {
      drawShareImage(ctx, {
        width,
        height,
        data,
        selectedWalk,
        selectedPoints,
        photo: photo?.img ?? null,
        sticker: sticker
          ? { img: sticker.img, cx: sticker.cx, cy: sticker.cy, scale: sticker.scale }
          : null,
        fonts,
        route: routeShown ? route : null,
        medals,
      });
    }
  }, [
    data,
    format,
    fontsReady,
    medals,
    mode,
    photo,
    route,
    routeShown,
    selectedPoints,
    selectedWalk,
    sticker,
    width,
    height,
  ]);

  useEffect(() => {
    return () => {
      if (photo) URL.revokeObjectURL(photo.url);
      if (sticker) URL.revokeObjectURL(sticker.url);
    };
  }, [photo, sticker]);

  const loadFile = useCallback((file: File | undefined, kind: "photo" | "sticker") => {
    if (!file) return;

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (kind === "photo") {
        setPhoto((current) => {
          if (current) URL.revokeObjectURL(current.url);
          return { img, url };
        });
        setToast("Photo added.");
      } else {
        setSticker((current) => {
          if (current) URL.revokeObjectURL(current.url);
          return { img, url, cx: 0.5, cy: 0.72, scale: 0.34 };
        });
        setToast("Sticker added. Drag it on the image, resize below.");
      }
      setError(null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError("Could not load that file.");
    };
    img.src = url;
  }, []);

  function removePhoto() {
    setPhoto((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  }

  function removeSticker() {
    setSticker((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (mode !== "card" || !sticker || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - rect.left) * (canvas.width / rect.width);
    const py = (event.clientY - rect.top) * (canvas.height / rect.height);

    const rectSticker = stickerRect(
      {
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        scale: sticker.scale,
        cx: sticker.cx,
        cy: sticker.cy,
      },
      sticker.img,
    );
    if (
      px >= rectSticker.x &&
      px <= rectSticker.x + rectSticker.width &&
      py >= rectSticker.y &&
      py <= rectSticker.y + rectSticker.height
    ) {
      dragRef.current = { startX: px, startY: py, cx: sticker.cx, cy: sticker.cy };
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const rect = event.currentTarget.getBoundingClientRect();
    const dx = (event.clientX - rect.left) * (canvas.width / rect.width) - drag.startX;
    const dy = (event.clientY - rect.top) * (canvas.height / rect.height) - drag.startY;

    setSticker((current) =>
      current
        ? {
            ...current,
            cx: clampRange(drag.cx + dx / canvas.width, 0.05, 0.95),
            cy: clampRange(drag.cy + dy / canvas.height, 0.05, 0.95),
          }
        : current,
    );
  }

  function onPointerUp() {
    dragRef.current = null;
  }

  // ---- Mode pager swipe (card · full card · minimal) ----

  const SWIPE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

  function setStageTransform(x: number, transition?: string, opacity?: number) {
    const el = stageRef.current;
    if (!el) return;
    el.style.transition = transition ?? "";
    if (opacity === undefined) el.style.opacity = "";
    else el.style.opacity = String(opacity);
    el.style.transform = x === 0 ? "" : `translateX(${x}px)`;
  }

  function onStagePointerDown(event: React.PointerEvent) {
    const s = stageSwipe.current;
    if (s.animating) return;
    // Sticker drags win over pager swipes in card mode.
    if (mode === "card" && sticker && canvasRef.current) {
      const canvas = canvasRef.current;
      const rect = canvas.getBoundingClientRect();
      const px = (event.clientX - rect.left) * (canvas.width / rect.width);
      const py = (event.clientY - rect.top) * (canvas.height / rect.height);
      const r = stickerRect(
        {
          canvasWidth: canvas.width,
          canvasHeight: canvas.height,
          scale: sticker.scale,
          cx: sticker.cx,
          cy: sticker.cy,
        },
        sticker.img,
      );
      if (px >= r.x && px <= r.x + r.width && py >= r.y && py <= r.y + r.height) return;
    }
    s.active = true;
    s.axis = "idle";
    s.startX = event.clientX;
    s.startY = event.clientY;
    s.lastX = event.clientX;
    s.lastT = event.timeStamp;
    s.vx = 0;
    s.dx = 0;
  }

  function onStagePointerMove(event: React.PointerEvent) {
    const s = stageSwipe.current;
    if (!s.active || s.animating) return;
    const dx = event.clientX - s.startX;
    const dy = event.clientY - s.startY;
    if (s.axis === "idle") {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      s.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? "horizontal" : "vertical";
      if (s.axis === "vertical") {
        s.active = false; // let the sheet scroll normally
        return;
      }
      // Lock the gesture so the pager keeps tracking off-stage drifts.
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* noop */
      }
    }
    if (s.axis !== "horizontal") return;
    const dt = Math.max(event.timeStamp - s.lastT, 1);
    s.vx = (event.clientX - s.lastX) / dt;
    s.lastX = event.clientX;
    s.lastT = event.timeStamp;
    const dir = dx < 0 ? 1 : -1;
    const inRange = modeIndex + dir >= 0 && modeIndex + dir < SHARE_MODE_ORDER.length;
    // Boundary resistance: past the ends the pager only follows a fifth,
    // capped so the sheet never gets pushed sideways.
    s.dx = inRange ? dx : Math.max(-120, Math.min(120, dx * 0.2));
    setStageTransform(s.dx, "none");
  }

  function settleStage() {
    const s = stageSwipe.current;
    setStageTransform(0, `transform 0.3s ${SWIPE_EASE}`);
    window.setTimeout(() => {
      if (!s.active && !s.animating) setStageTransform(0);
    }, 320);
  }

  function onStagePointerUp() {
    const s = stageSwipe.current;
    if (!s.active || s.animating) return;
    s.active = false;
    s.axis = "idle";
    const { dx, vx } = s;
    const dir: 1 | -1 = dx < 0 ? 1 : -1;
    const canGo = modeIndex + dir >= 0 && modeIndex + dir < SHARE_MODE_ORDER.length;
    const far = Math.abs(dx) > 64;
    const flick = Math.abs(dx) > 24 && Math.abs(vx) > 0.55;
    if (canGo && (far || flick)) {
      animateStage(dir);
    } else {
      settleStage();
    }
  }

  function animateStage(dir: 1 | -1) {
    const el = stageRef.current;
    const s = stageSwipe.current;
    if (!el) return;
    s.animating = true;
    s.dx = 0;
    const w = el.offsetWidth || 400;
    el.style.pointerEvents = "none";
    // Slide the current layout out the way the finger went, then bring the
    // next layout in from the opposite side with a soft spring.
    setStageTransform(
      -dir * w * 0.6,
      "transform 0.2s cubic-bezier(0.4, 0, 1, 1), opacity 0.2s ease",
      0,
    );
    window.setTimeout(() => {
      const next = SHARE_MODE_ORDER[modeIndex + dir];
      if (next) flushSync(() => setMode(next));
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setStageTransform(dir * w * 0.4, "none", 0);
          requestAnimationFrame(() => {
            setStageTransform(0, `transform 0.34s ${SWIPE_EASE}`, 1);
            window.setTimeout(() => {
              el.style.pointerEvents = "";
              if (!s.active) setStageTransform(0);
              s.animating = false;
            }, 360);
          });
        });
      });
    }, 200);
  }

  function download() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBusy(true);
    canvas.toBlob((blob) => {
      setBusy(false);
      if (!blob) {
        setError("Could not export the image.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = shareFileName(todayInJakarta(), format, mode);
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      setToast("Image downloaded.");
    }, "image/png");
  }

  async function nativeShare() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBusy(true);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    setBusy(false);
    if (!blob) return;

    const file = new File([blob], shareFileName(todayInJakarta(), format, mode), {
      type: "image/png",
    });
    const nav = navigator as Navigator & {
      canShare?: (data?: ShareData) => boolean;
    };

    if (typeof nav.canShare === "function" && nav.canShare({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: "Walk Log" });
        setToast("Shared.");
      } catch {
        // user cancelled
      }
    } else {
      download();
    }
  }

  const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean };
  const canShareFiles =
    typeof nav.canShare === "function" &&
    nav.canShare({ files: [new File([new Blob()], "t.png", { type: "image/png" })] });

  return (
    <div className="share-backdrop">
      <div className="share-sheet">
        <div className="share-head">
          <div>
            <span className="wl-kicker">Share</span>
            <h2 className="share-title">
              {selectedWalk ? `Walk: ${selectedWalk.name}` : "Month overview"}
            </h2>
          </div>
          <button className="wl-btn wl-btn-ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <div
          ref={stageRef}
          className="share-stage"
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerCancel={onStagePointerUp}
        >
          <canvas
            ref={canvasRef}
            className="share-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        </div>

        <div className="share-dots" role="tablist" aria-label="Share layout">
          {SHARE_MODE_ORDER.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              aria-label={SHARE_MODE_LABELS[m]}
              title={SHARE_MODE_LABELS[m]}
              className={mode === m ? "is-active" : ""}
              onClick={() => setMode(m)}
            />
          ))}
        </div>

        <div className="wl-tabs" role="tablist" aria-label="Image size">
          {(Object.keys(FORMATS) as Format[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={format === key}
              className={format === key ? "is-active" : ""}
              onClick={() => setFormat(key)}
            >
              {FORMATS[key].label}
            </button>
          ))}
        </div>

        {mode !== "full" && (
          <div className="share-toolbar">
            {mode === "card" && (
              <button
                className="wl-btn wl-btn-ghost"
                type="button"
                onClick={() => stickerRef.current?.click()}
              >
                Upload sticker
              </button>
            )}
            <button
              className="wl-btn wl-btn-ghost"
              type="button"
              onClick={() => photoRearRef.current?.click()}
            >
              Rear camera
            </button>
            <button
              className="wl-btn wl-btn-ghost"
              type="button"
              onClick={() => photoUserRef.current?.click()}
            >
              Selfie
            </button>
            <button
              className="wl-btn wl-btn-ghost"
              type="button"
              onClick={() => photoUploadRef.current?.click()}
            >
              Upload photo
            </button>
            {photo && (
              <button className="wl-btn wl-btn-ghost" type="button" onClick={removePhoto}>
                Remove photo
              </button>
            )}
            {mode === "card" && sticker && (
              <button className="wl-btn wl-btn-ghost" type="button" onClick={removeSticker}>
                Remove sticker
              </button>
            )}
            {route && selectedWalk && (
              <button
                className={`wl-btn ${routeShown ? "wl-btn-accent" : "wl-btn-ghost"}`}
                type="button"
                onClick={() => setRouteOn((current) => !current)}
              >
                {routeShown ? "Hide route" : "Show route"}
              </button>
            )}
          </div>
        )}

        {mode === "full" && (
          <div className="share-toolbar">
            <button
              className="wl-btn wl-btn-ghost"
              type="button"
              onClick={() => photoRearRef.current?.click()}
            >
              Rear camera
            </button>
            <button
              className="wl-btn wl-btn-ghost"
              type="button"
              onClick={() => photoUserRef.current?.click()}
            >
              Selfie
            </button>
            <button
              className="wl-btn wl-btn-ghost"
              type="button"
              onClick={() => photoUploadRef.current?.click()}
            >
              Upload photo
            </button>
            {photo && (
              <button className="wl-btn wl-btn-ghost" type="button" onClick={removePhoto}>
                Remove photo
              </button>
            )}
          </div>
        )}

        {mode === "card" && sticker && (
          <div className="share-row">
            <span className="wl-kicker">Sticker size</span>
            <input
              className="share-slider"
              type="range"
              min={0.08}
              max={0.7}
              step={0.01}
              value={sticker.scale}
              onChange={(event) =>
                setSticker((current) =>
                  current ? { ...current, scale: Number(event.target.value) } : current,
                )
              }
            />
          </div>
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <div className="share-row">
          <button className="wl-btn wl-btn-accent" type="button" onClick={download} disabled={busy}>
            Download PNG
          </button>
          {canShareFiles && (
            <button className="wl-btn wl-btn-ghost" type="button" onClick={nativeShare} disabled={busy}>
              Share
            </button>
          )}
        </div>

        <p className="share-hint">
          Swipe the preview sideways for other layouts — card, full card, or minimal. Photos,
          stickers, and camera shots stay in this browser — nothing is uploaded. Drag the sticker
          to move it.
        </p>

        <input
          ref={stickerRef}
          type="file"
          accept="image/png,image/webp,image/jpeg"
          className="share-file"
          onChange={(event) => {
            loadFile(event.target.files?.[0], "sticker");
            event.target.value = ""; // allow re-picking the same file
          }}
        />
        <input
          ref={photoRearRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="share-file"
          onChange={(event) => {
            loadFile(event.target.files?.[0], "photo");
            event.target.value = ""; // allow re-picking the same file
          }}
        />
        <input
          ref={photoUserRef}
          type="file"
          accept="image/*"
          capture="user"
          className="share-file"
          onChange={(event) => {
            loadFile(event.target.files?.[0], "photo");
            event.target.value = ""; // allow re-picking the same file
          }}
        />
        <input
          ref={photoUploadRef}
          type="file"
          accept="image/png,image/webp,image/jpeg"
          className="share-file"
          onChange={(event) => {
            loadFile(event.target.files?.[0], "photo");
            event.target.value = ""; // allow re-picking the same file
          }}
        />
      </div>
    </div>
  );
}
