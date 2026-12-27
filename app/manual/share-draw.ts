import type { DashboardData, WalkSession } from "@/lib/strava/types";
import type { Medal } from "./medals";
import type { RoutePoint } from "./route-map";

export type ShareFormat = "4:5" | "9:16";

export const SHARE_SIZES: Record<ShareFormat, { width: number; height: number }> = {
  "4:5": { width: 1080, height: 1350 },
  "9:16": { width: 1080, height: 1920 },
};

export type ShareMode = "card" | "full" | "minimal";

export const SHARE_MODE_ORDER: ShareMode[] = ["card", "full", "minimal"];

export type ShareStickerLayer = {
  img: HTMLImageElement;
  /** center position as a fraction of the canvas */
  cx: number;
  cy: number;
  /** sticker width as a fraction of the canvas width */
  scale: number;
};

export type ShareFonts = { sans: string; mono: string };

export type ShareDrawOptions = {
  width: number;
  height: number;
  data: DashboardData;
  selectedWalk: WalkSession | null;
  selectedPoints: number;
  photo: HTMLImageElement | null;
  sticker: ShareStickerLayer | null;
  fonts: ShareFonts;
  route: RoutePoint[] | null;
  medals: Medal[];
};

export function shareCanvasSize(
  format: ShareFormat,
  _mode: ShareMode = "card",
): { width: number; height: number } {
  // Every layout honours the chosen ratio — only the content differs.
  return SHARE_SIZES[format];
}

export function shareFileName(
  dateISO: string,
  format: ShareFormat,
  mode: ShareMode = "card",
): string {
  const ratio = format === "9:16" ? "story" : "post";
  const date = dateISO.slice(0, 10);
  if (mode === "full") return `walk-log-${date}-${ratio}-full.png`;
  if (mode === "minimal") return `walk-log-${date}-${ratio}-minimal.png`;
  return `walk-log-${date}-${ratio}.png`;
}

export function clampRange(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function coverFit(
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(dstWidth / srcWidth, dstHeight / srcHeight);
  const width = srcWidth * scale;
  const height = srcHeight * scale;
  return { x: (dstWidth - width) / 2, y: (dstHeight - height) / 2, width, height };
}

export function stickerRect(
  params: { canvasWidth: number; canvasHeight: number; scale: number; cx: number; cy: number },
  image: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  const width = params.scale * params.canvasWidth;
  const height = width * (image.height / image.width);
  const x = params.cx * params.canvasWidth - width / 2;
  const y = params.cy * params.canvasHeight - height / 2;
  return { x, y, width, height };
}

const BG = "#0b0b0c";
const LINE = "rgba(255,255,255,0.08)";
const TEXT = "#f4f4f5";
const MUTED = "#a1a1aa";
const ACCENT = "#fc4c02";

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

type DrawTextOptions = {
  size: number;
  weight?: number;
  family: string;
  color: string;
  align?: CanvasTextAlign;
};

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: DrawTextOptions,
): number {
  ctx.font = `${options.weight ?? 600} ${options.size}px ${options.family}`;
  ctx.fillStyle = options.color;
  ctx.textAlign = options.align ?? "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x, y);
  return ctx.measureText(text).width;
}

function projectRoute(
  points: RoutePoint[],
  x: number,
  y: number,
  width: number,
  height: number,
  pad: number,
): { x: number; y: number }[] {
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
  const k = Math.cos((centerLat * Math.PI) / 180);
  const spanX = Math.max((maxLng - minLng) * k, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
  const offsetX = x + (width - spanX * scale) / 2;
  const offsetY = y + (height - spanY * scale) / 2;

  return points.map(([lat, lng]) => ({
    x: offsetX + (lng - minLng) * k * scale,
    y: y + height - (offsetY - y + (lat - minLat) * scale),
  }));
}

/**
 * Row of translucent medal pills (icon + label, e.g. "🏆 Longest run").
 * Left-anchored at anchorX, or centered on it when align is "center".
 * Shrinks the text until the whole row fits maxWidth.
 */
function drawMedalPills(
  ctx: CanvasRenderingContext2D,
  medals: Medal[],
  anchorX: number,
  y: number,
  options: {
    family: string;
    size: number;
    pillHeight: number;
    maxWidth: number;
    align?: "left" | "center";
  },
): void {
  if (medals.length === 0) return;

  const gap = 16;
  const padX = 24;
  let size = options.size;
  let widths: number[] = [];
  let total = 0;
  for (;;) {
    ctx.font = `700 ${size}px ${options.family}`;
    widths = medals.map((medal) => Math.ceil(ctx.measureText(`${medal.icon} ${medal.label}`).width));
    total =
      widths.reduce((sum, w) => sum + w, 0) + padX * 2 * medals.length + gap * (medals.length - 1);
    if (total <= options.maxWidth || size <= 18) break;
    size -= 2;
  }

  let x = options.align === "center" ? anchorX - total / 2 : anchorX;
  for (let i = 0; i < medals.length; i++) {
    const pillWidth = widths[i] + padX * 2;
    ctx.fillStyle = "rgba(252,76,2,0.16)";
    roundRect(ctx, x, y, pillWidth, options.pillHeight, options.pillHeight / 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(252,76,2,0.45)";
    ctx.lineWidth = 2;
    ctx.stroke();
    drawText(ctx, `${medals[i].icon} ${medals[i].label}`, x + padX, y + options.pillHeight / 2 + size * 0.36, {
      size,
      weight: 700,
      family: options.family,
      color: TEXT,
    });
    x += pillWidth + gap;
  }
}

function drawRouteWatermark(
  ctx: CanvasRenderingContext2D,
  points: RoutePoint[],
  width: number,
  height: number,
  cardY: number,
): void {
  // Gray watermark route, slightly smaller so it breathes above the card.
  const x = width * 0.14;
  const y = Math.max(72, height * 0.06);
  const w = width * 0.72;
  const h = Math.max((cardY - y) * 0.72, height * 0.16);
  const projected = projectRoute(points, x, y, w, h, Math.min(w, h) * 0.12);
  const path = projected
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Soft gray under-glow, then the watermark track itself.
  ctx.strokeStyle = "rgba(160, 160, 166, 0.16)";
  ctx.lineWidth = 22;
  ctx.stroke(new Path2D(path));
  ctx.strokeStyle = "rgba(196, 196, 202, 0.34)";
  ctx.lineWidth = 10;
  ctx.stroke(new Path2D(path));

  const start = projected[0];
  const end = projected[projected.length - 1];
  ctx.fillStyle = "rgba(196, 196, 202, 0.42)";
  ctx.beginPath();
  ctx.arc(start.x, start.y, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(end.x, end.y, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawShareImage(
  ctx: CanvasRenderingContext2D,
  options: ShareDrawOptions,
): void {
  const { width, height, data, selectedWalk, selectedPoints, photo, sticker, fonts, route, medals } =
    options;
  const sans = fonts.sans;
  const mono = fonts.mono;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (photo) {
    const fit = coverFit(photo.width, photo.height, width, height);
    ctx.drawImage(photo, fit.x, fit.y, fit.width, fit.height);
    const overlay = ctx.createLinearGradient(0, 0, 0, height);
    overlay.addColorStop(0, "rgba(9,9,11,0.1)");
    overlay.addColorStop(0.5, "rgba(9,9,11,0.32)");
    overlay.addColorStop(1, "rgba(9,9,11,0.8)");
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, width, height);
  } else {
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#18181c");
    bg.addColorStop(1, BG);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    const glow = ctx.createRadialGradient(
      width * 0.2,
      height * 0.12,
      0,
      width * 0.2,
      height * 0.12,
      width * 0.6,
    );
    glow.addColorStop(0, "rgba(252,76,2,0.14)");
    glow.addColorStop(1, "rgba(252,76,2,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
  }

  // Gray route watermark behind everything.
  if (route && route.length >= 2) {
    drawRouteWatermark(ctx, route, width, height, height - 52 - 470);
  }

  // Compact glass card pinned to the bottom.
  const cardX = 48;
  const cardW = width - 96;
  const cardH = 470;
  const cardY = height - 52 - cardH;
  const p = 52;

  ctx.fillStyle = photo ? "rgba(18,18,21,0.66)" : "rgba(18,18,21,0.88)";
  roundRect(ctx, cardX, cardY, cardW, cardH, 40);
  ctx.fill();
  ctx.strokeStyle = photo ? "rgba(255,255,255,0.12)" : LINE;
  ctx.lineWidth = 2;
  ctx.stroke();

  const accent = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
  accent.addColorStop(0, ACCENT);
  accent.addColorStop(1, "rgba(252,76,2,0)");
  ctx.fillStyle = accent;
  ctx.fillRect(cardX, cardY, cardW, 5);

  const isWalk = Boolean(selectedWalk);

  // Card kicker = the activity title (walk) or the month (overview).
  const kicker = isWalk && selectedWalk ? selectedWalk.name : data.month.label ?? "";
  const kickerMaxWidth = cardW - 2 * p - 150;
  let kickerSize = 30;
  while (kickerSize > 20) {
    ctx.font = `700 ${kickerSize}px ${mono}`;
    if (ctx.measureText(kicker).width <= kickerMaxWidth) break;
    kickerSize -= 2;
  }
  drawText(ctx, kicker, cardX + p, cardY + 74, {
    size: kickerSize,
    weight: 700,
    family: mono,
    color: TEXT,
  });
  const contextText = isWalk && selectedWalk
    ? `${shortDate(selectedWalk.startLocal)} · ${selectedWalk.startLocal.slice(11, 16)}`
    : `${data.month.walkCount} walks`;
  drawText(ctx, contextText, cardX + cardW - p, cardY + 74, {
    size: 26,
    weight: 500,
    family: mono,
    color: photo ? "#e4e4e7" : MUTED,
    align: "right",
  });

  // Medal chips right under the kicker row (activity medals only).
  drawMedalPills(ctx, medals, cardX + p, cardY + 98, {
    family: mono,
    size: 28,
    pillHeight: 40,
    maxWidth: cardW - 2 * p,
  });

  const numberSize = 150;
  const numberY = cardY + 264;
  const meters = isWalk && selectedWalk ? selectedWalk.distanceM : data.month.distanceM;
  const numberWidth = drawText(ctx, km(meters), cardX + p, numberY, {
    size: numberSize,
    weight: 900,
    family: sans,
    color: TEXT,
  });
  drawText(ctx, "km", cardX + p + numberWidth + 22, numberY, {
    size: 60,
    weight: 800,
    family: sans,
    color: ACCENT,
  });

  const statLabelY = cardY + 336;
  const statValueY = cardY + 398;
  const statGap = 44;
  const statWidth = (cardW - 2 * p - 2 * statGap) / 3;
  const stats = isWalk && selectedWalk
    ? [
        { label: "DURATION", value: formatSeconds(selectedWalk.movingTimeS) },
        {
          label: "PACE",
          value: paceText(selectedWalk.movingTimeS / (selectedWalk.distanceM / 1000)),
        },
        { label: "POINTS", value: `+${selectedPoints}` },
      ]
    : [
        { label: "WALKS", value: String(data.month.walkCount) },
        { label: "DURATION", value: formatSeconds(data.month.movingTimeS) },
        { label: "AVG PACE", value: paceText(data.month.avgPaceSecPerKm) },
      ];

  stats.forEach((stat, index) => {
    const x = cardX + p + index * (statWidth + statGap);
    drawText(ctx, stat.label, x, statLabelY, { size: 24, weight: 600, family: mono, color: MUTED });
    drawText(ctx, stat.value, x, statValueY, { size: 48, weight: 700, family: sans, color: TEXT });
  });

  if (sticker) {
    const rect = stickerRect(
      {
        canvasWidth: width,
        canvasHeight: height,
        scale: sticker.scale,
        cx: sticker.cx,
        cy: sticker.cy,
      },
      sticker.img,
    );
    ctx.drawImage(sticker.img, rect.x, rect.y, rect.width, rect.height);
  }

  ctx.restore();
}

/** Full-bleed photo with a blur — used as the glass-card background. */
function drawBlurredCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number,
  blurPx = 28,
): void {
  const fit = coverFit(img.width, img.height, width, height);
  const supportsFilter = typeof ctx.filter === "string";

  if (supportsFilter) {
    ctx.save();
    // Overscan so blurred edges don't reveal transparent gaps.
    const bleed = blurPx * 2;
    ctx.filter = `blur(${blurPx}px)`;
    ctx.drawImage(
      img,
      fit.x - bleed,
      fit.y - bleed,
      fit.width + bleed * 2,
      fit.height + bleed * 2,
    );
    ctx.restore();
    return;
  }

  // Fallback for browsers without ctx.filter (older Safari): downscale then
  // upscale with smoothing — a cheap blur that keeps the effect on old iOS.
  const factor = Math.max(2, Math.round(blurPx / 6));
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(width / factor));
  small.height = Math.max(1, Math.round(height / factor));
  const sctx = small.getContext("2d");
  if (!sctx) return;
  const smallFit = coverFit(img.width, img.height, small.width, small.height);
  sctx.drawImage(img, smallFit.x, smallFit.y, smallFit.width, smallFit.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, width, height);
}

export type FullCardDrawOptions = {
  width: number;
  height: number;
  data: DashboardData;
  selectedWalk: WalkSession | null;
  selectedPoints: number;
  /** optional custom photo — drawn blurred behind the card (glass style) */
  photo: HTMLImageElement | null;
  fonts: ShareFonts;
  medals: Medal[];
};

/** Mode "full": a faithful replica of the wl-hero card shown on the page. */
export function drawFullCardShare(
  ctx: CanvasRenderingContext2D,
  options: FullCardDrawOptions,
): void {
  const { width, height, data, selectedWalk, selectedPoints, photo, fonts, medals } = options;
  const sans = fonts.sans;
  const mono = fonts.mono;
  const isWalk = Boolean(selectedWalk);

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (photo) {
    // Custom image background: blur + dark overlay (same style as card mode).
    drawBlurredCover(ctx, photo, width, height, 28);
    const overlay = ctx.createLinearGradient(0, 0, 0, height);
    overlay.addColorStop(0, "rgba(9,9,11,0.2)");
    overlay.addColorStop(0.5, "rgba(9,9,11,0.42)");
    overlay.addColorStop(1, "rgba(9,9,11,0.8)");
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, width, height);
  } else {
    // Solid background + glow when there is no photo.
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#18181c");
    bg.addColorStop(1, BG);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    const glow = ctx.createRadialGradient(
      width * 0.2,
      height * 0.12,
      0,
      width * 0.2,
      height * 0.12,
      width * 0.6,
    );
    glow.addColorStop(0, "rgba(252,76,2,0.14)");
    glow.addColorStop(1, "rgba(252,76,2,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
  }

  // Full-bleed card mirroring .wl-hero: border, accent line on top. Glass
  // when a photo sits behind it, solid otherwise.
  const pad = 48;
  const cardX = pad;
  const cardY = pad;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  ctx.fillStyle = photo ? "rgba(18,18,21,0.66)" : "#141416";
  roundRect(ctx, cardX, cardY, cardW, cardH, 36);
  ctx.fill();
  ctx.strokeStyle = photo ? "rgba(255,255,255,0.12)" : LINE;
  ctx.lineWidth = 2;
  ctx.stroke();
  const accent = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
  accent.addColorStop(0, ACCENT);
  accent.addColorStop(1, "rgba(252,76,2,0)");
  ctx.fillStyle = accent;
  ctx.fillRect(cardX, cardY, cardW, 6);

  const p = 64;

  // Kicker "WALK LOG" + label (month / activity name).
  drawText(ctx, "WALK LOG", cardX + p, cardY + 96, {
    size: 26,
    weight: 700,
    family: mono,
    color: ACCENT,
  });
  const label = isWalk && selectedWalk ? selectedWalk.name : data.month.label ?? "";
  let labelSize = 64;
  while (labelSize > 34) {
    ctx.font = `700 ${labelSize}px ${mono}`;
    if (ctx.measureText(label).width <= cardW - 2 * p) break;
    labelSize -= 2;
  }
  drawText(ctx, label, cardX + p, cardY + 170, {
    size: labelSize,
    weight: 700,
    family: mono,
    color: TEXT,
  });

  const contextText = isWalk && selectedWalk
    ? `${shortDate(selectedWalk.startLocal)} · ${selectedWalk.startLocal.slice(11, 16)}`
    : `${data.month.walkCount} walks`;
  drawText(ctx, contextText, cardX + p, cardY + 216, {
    size: 30,
    weight: 500,
    family: mono,
    color: photo ? "#e4e4e7" : MUTED,
  });

  // Giant number.
  const meters = isWalk && selectedWalk ? selectedWalk.distanceM : data.month.distanceM;
  const numberSize = 300;
  const numberY = cardY + cardH * 0.52;
  const numberWidth = drawText(ctx, km(meters), cardX + p, numberY, {
    size: numberSize,
    weight: 900,
    family: sans,
    color: TEXT,
  });
  drawText(ctx, "km", cardX + p + numberWidth + 28, numberY, {
    size: 120,
    weight: 800,
    family: sans,
    color: ACCENT,
  });

  // Stat trio.
  const statLabelY = cardY + cardH * 0.68;
  const statValueY = cardY + cardH * 0.75;
  const statGap = 56;
  const statWidth = (cardW - 2 * p - 2 * statGap) / 3;
  const stats = isWalk && selectedWalk
    ? [
        { label: "DURATION", value: formatSeconds(selectedWalk.movingTimeS) },
        {
          label: "PACE",
          value: paceText(selectedWalk.movingTimeS / (selectedWalk.distanceM / 1000)),
        },
        { label: "POINTS", value: `+${selectedPoints}` },
      ]
    : [
        { label: "WALKS", value: String(data.month.walkCount) },
        { label: "DURATION", value: formatSeconds(data.month.movingTimeS) },
        { label: "AVG PACE", value: paceText(data.month.avgPaceSecPerKm) },
      ];
  stats.forEach((stat, index) => {
    const x = cardX + p + index * (statWidth + statGap);
    drawText(ctx, stat.label, x, statLabelY, {
      size: 28,
      weight: 600,
      family: mono,
      color: MUTED,
    });
    drawText(ctx, stat.value, x, statValueY, {
      size: 64,
      weight: 700,
      family: sans,
      color: TEXT,
    });
  });

  // Medal chips between the stat trio and the footer brand.
  drawMedalPills(ctx, medals, cardX + p, cardY + cardH * 0.8, {
    family: mono,
    size: 30,
    pillHeight: 56,
    maxWidth: cardW - 2 * p,
  });

  // Footer brand.
  drawText(ctx, "walk log · manual", cardX + p, cardY + cardH - 56, {
    size: 24,
    weight: 500,
    family: mono,
    color: MUTED,
  });

  ctx.restore();
}

export type MinimalDrawOptions = {
  width: number;
  height: number;
  photo: HTMLImageElement | null;
  route: RoutePoint[] | null;
  fonts: ShareFonts;
  medals: Medal[];
};

/** Mode "minimal": custom image full-bleed + GPX route centered as the accent. */
export function drawMinimalShare(
  ctx: CanvasRenderingContext2D,
  options: MinimalDrawOptions,
): void {
  const { width, height, photo, route, fonts, medals } = options;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (photo) {
    const fit = coverFit(photo.width, photo.height, width, height);
    ctx.drawImage(photo, fit.x, fit.y, fit.width, fit.height);
    const overlay = ctx.createLinearGradient(0, 0, 0, height);
    overlay.addColorStop(0, "rgba(9,9,11,0.05)");
    overlay.addColorStop(1, "rgba(9,9,11,0.45)");
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, width, height);
  } else {
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#18181c");
    bg.addColorStop(1, BG);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
  }

  // GPX route centered, orange with a soft glow (accent, not watermark).
  if (route && route.length >= 2) {
    const x = width * 0.1;
    const y = height * 0.3;
    const w = width * 0.8;
    const h = height * 0.4;
    const projected = projectRoute(route, x, y, w, h, Math.min(w, h) * 0.14);
    const path = projected
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(252,76,2,0.25)"; // glow
    ctx.lineWidth = 36;
    ctx.stroke(new Path2D(path));
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 14;
    ctx.stroke(new Path2D(path));
    const start = projected[0];
    const end = projected[projected.length - 1];
    ctx.fillStyle = ACCENT;
    ctx.beginPath();
    ctx.arc(start.x, start.y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(end.x, end.y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Medal chips centered just above the brand.
  drawMedalPills(ctx, medals, width / 2, height - 148, {
    family: fonts.mono,
    size: 28,
    pillHeight: 44,
    maxWidth: width - 96,
    align: "center",
  });

  // Small brand under the center.
  drawText(ctx, "WALK LOG", width / 2, height - 72, {
    size: 28,
    weight: 700,
    family: fonts.mono,
    color: MUTED,
    align: "center",
  });

  ctx.restore();
}

// ---------- Multi-walk GPX route report ----------

export type RouteReportItem = {
  name: string;
  date: string;
  kmM: number;
  seconds: number;
  elevationM: number | null;
  route: RoutePoint[];
};

export type RouteReportDrawOptions = {
  width: number;
  height: number;
  monthLabel: string;
  items: RouteReportItem[];
  fonts: ShareFonts;
};

export function routeReportFileName(dateISO: string, format: ShareFormat): string {
  const ratio = format === "9:16" ? "story" : "post";
  return `walk-log-routes-${dateISO.slice(0, 10)}-${ratio}.png`;
}

/**
 * Share image for a hand-picked set of walks: every selected GPX route as a
 * mini map, plus the combined totals — km, moving time, and elevation gain.
 */
export function drawRouteReportShare(
  ctx: CanvasRenderingContext2D,
  options: RouteReportDrawOptions,
): void {
  const { width, height, monthLabel, items, fonts } = options;
  const sans = fonts.sans;
  const mono = fonts.mono;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, "#18181c");
  bg.addColorStop(1, BG);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(
    width * 0.2,
    height * 0.12,
    0,
    width * 0.2,
    height * 0.12,
    width * 0.6,
  );
  glow.addColorStop(0, "rgba(252,76,2,0.14)");
  glow.addColorStop(1, "rgba(252,76,2,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Card mirroring the "full" layout.
  const pad = 48;
  const cardX = pad;
  const cardY = pad;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  ctx.fillStyle = "#141416";
  roundRect(ctx, cardX, cardY, cardW, cardH, 36);
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.stroke();
  const accent = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
  accent.addColorStop(0, ACCENT);
  accent.addColorStop(1, "rgba(252,76,2,0)");
  ctx.fillStyle = accent;
  ctx.fillRect(cardX, cardY, cardW, 6);

  const p = 56;

  drawText(ctx, "GPX ROUTE REPORT", cardX + p, cardY + 96, {
    size: 26,
    weight: 700,
    family: mono,
    color: ACCENT,
  });

  let labelSize = 64;
  while (labelSize > 34) {
    ctx.font = `700 ${labelSize}px ${mono}`;
    if (ctx.measureText(monthLabel).width <= cardW - 2 * p) break;
    labelSize -= 2;
  }
  drawText(ctx, monthLabel, cardX + p, cardY + 170, {
    size: labelSize,
    weight: 700,
    family: mono,
    color: TEXT,
  });
  drawText(ctx, `${items.length} walk${items.length === 1 ? "" : "s"} with GPX`, cardX + p, cardY + 216, {
    size: 30,
    weight: 500,
    family: mono,
    color: MUTED,
  });

  // Combined totals of the selection.
  const totalMeters = items.reduce((sum, item) => sum + item.kmM, 0);
  const totalSeconds = items.reduce((sum, item) => sum + item.seconds, 0);
  const totalElevationM = items.reduce((sum, item) => sum + (item.elevationM ?? 0), 0);
  const hasElevation = items.some((item) => item.elevationM != null);

  const numberSize = 220;
  const numberY = cardY + cardH * 0.33;
  const numberWidth = drawText(ctx, km(totalMeters), cardX + p, numberY, {
    size: numberSize,
    weight: 900,
    family: sans,
    color: TEXT,
  });
  drawText(ctx, "km", cardX + p + numberWidth + 22, numberY, {
    size: 88,
    weight: 800,
    family: sans,
    color: ACCENT,
  });

  const statGap = 44;
  const statWidth = (cardW - 2 * p - 2 * statGap) / 3;
  const stats = [
    { label: "WALKS", value: String(items.length) },
    { label: "DURATION", value: formatSeconds(totalSeconds) },
    { label: "ELEVATION", value: hasElevation ? `${Math.round(totalElevationM)} m` : "—" },
  ];
  const statLabelY = cardY + cardH * 0.415;
  const statValueY = cardY + cardH * 0.465;
  stats.forEach((stat, index) => {
    const x = cardX + p + index * (statWidth + statGap);
    drawText(ctx, stat.label, x, statLabelY, { size: 24, weight: 600, family: mono, color: MUTED });
    drawText(ctx, stat.value, x, statValueY, { size: 52, weight: 700, family: sans, color: TEXT });
  });

  // Mini route grid fills the space between the stats and the brand. The
  // column count is chosen to make the cells as large as possible.
  if (items.length > 0) {
    const gridX = cardX + p;
    const gridY = cardY + cardH * 0.52;
    const gridW = cardW - 2 * p;
    const gridH = Math.max(cardY + cardH - 96 - gridY, 120);
    const gapCell = 16;
    const captionH = 40;

    let bestCols = 1;
    let bestCell = 0;
    for (let cols = 1; cols <= 6; cols++) {
      const rows = Math.ceil(items.length / cols);
      const cw = (gridW - gapCell * (cols - 1)) / cols;
      const ch = (gridH - gapCell * (rows - 1)) / rows - captionH;
      const cell = Math.min(cw, ch);
      if (cell > bestCell) {
        bestCell = cell;
        bestCols = cols;
      }
    }
    const cols = bestCols;
    const cell = bestCell;
    const rows = Math.ceil(items.length / cols);
    const usedH = rows * (cell + captionH) + (rows - 1) * gapCell;
    const startY = gridY + Math.max(0, (gridH - usedH) / 2);
    const capSize = Math.max(18, Math.min(28, cell * 0.1));

    items.forEach((item, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = gridX + col * (cell + gapCell);
      const y = startY + row * (cell + captionH + gapCell);

      ctx.fillStyle = "#0f0f12";
      roundRect(ctx, x, y, cell, cell + captionH, 12);
      ctx.fill();
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 2;
      ctx.stroke();

      const inset = Math.max(8, cell * 0.08);
      const projected = projectRoute(
        item.route,
        x + inset,
        y + inset,
        cell - inset * 2,
        cell - inset * 2,
        inset,
      );
      const path = projected
        .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
        .join(" ");
      const dotR = Math.max(5, cell * 0.03);
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(252,76,2,0.25)"; // glow
      ctx.lineWidth = Math.max(9, cell * 0.07);
      ctx.stroke(new Path2D(path));
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = Math.max(3.5, cell * 0.028);
      ctx.stroke(new Path2D(path));
      const first = projected[0];
      const last = projected[projected.length - 1];
      ctx.fillStyle = "#34c759";
      ctx.beginPath();
      ctx.arc(first.x, first.y, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f4f4f5";
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = Math.max(2, dotR * 0.4);
      ctx.beginPath();
      ctx.arc(last.x, last.y, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      drawText(ctx, km(item.kmM), x + 18, y + cell + captionH * 0.7, {
        size: capSize,
        weight: 700,
        family: mono,
        color: ACCENT,
      });
      drawText(ctx, shortDate(item.date), x + cell - 18, y + cell + captionH * 0.7, {
        size: capSize,
        weight: 500,
        family: mono,
        color: MUTED,
        align: "right",
      });
    });
  }

  drawText(ctx, "walk log · manual", cardX + p, cardY + cardH - 56, {
    size: 24,
    weight: 500,
    family: mono,
    color: MUTED,
  });

  ctx.restore();
}

function km(meters: number): string {
  return (meters / 1000).toFixed(1);
}

function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds / 60));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function paceText(secondsPerKm: number): string {
  const total = Math.max(0, Math.round(secondsPerKm));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}'${String(seconds).padStart(2, "0")}"/km`;
}

function shortDate(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!year || !month || !day) return iso.slice(0, 10);
  return `${day} ${months[month - 1]}`;
}
