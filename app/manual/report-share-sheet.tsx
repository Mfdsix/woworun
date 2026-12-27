"use client";

import { useEffect, useRef, useState } from "react";
import {
  drawRouteReportShare,
  routeReportFileName,
  shareCanvasSize,
  type RouteReportItem,
  type ShareFormat,
} from "./share-draw";

const FORMATS: Record<ShareFormat, { label: string }> = {
  "4:5": { label: "4:5 post" },
  "9:16": { label: "9:16 story" },
};

function todayInJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}

/**
 * Share sheet for the GPX route report selection: renders the multi-route
 * layout (mini maps + total km / time / elevation) to a canvas and offers
 * download / native share.
 */
export function ReportShareSheet({
  monthLabel,
  items,
  onClose,
}: {
  monthLabel: string;
  items: RouteReportItem[];
  onClose: () => void;
}) {
  const [format, setFormat] = useState<ShareFormat>("4:5");
  const [fontsReady, setFontsReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const { width, height } = shareCanvasSize(format, "full");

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

  // Body lock with a shared counter — the report behind us holds one too.
  useEffect(() => {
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

    drawRouteReportShare(ctx, { width, height, monthLabel, items, fonts });
  }, [width, height, fontsReady, monthLabel, items]);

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
      anchor.download = routeReportFileName(todayInJakarta(), format);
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

    const file = new File([blob], routeReportFileName(todayInJakarta(), format), {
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
            <h2 className="share-title">Route report · {monthLabel}</h2>
          </div>
          <button className="wl-btn wl-btn-ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="share-stage">
          <canvas ref={canvasRef} className="share-canvas" />
        </div>

        <div className="wl-tabs" role="tablist" aria-label="Image size">
          {(Object.keys(FORMATS) as ShareFormat[]).map((key) => (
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

        <p className="share-hint" role="status">
          {toast ?? "Totals cover the selected walks. Everything stays in this browser — nothing is uploaded."}
        </p>
      </div>
    </div>
  );
}
