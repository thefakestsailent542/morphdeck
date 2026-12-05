import { useEffect, useRef, useState } from "react";
import {
  fmtTime,
  type PlanSnapshot,
  type TimelineSlot,
  type VenueOption,
} from "../strategyData";

export interface VenueSimCanvasProps {
  plan: PlanSnapshot;
  ghostPlan: PlanSnapshot | null;
  simTimeMin: number;
  isPlaying: boolean;
  splitRoom?: boolean;
  onClickVenue: () => void;
  onClickEntrance: () => void;
  onClickStage: () => void;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Point {
  x: number;
  y: number;
}

type InteractiveZone = "venue" | "entrance" | "stage" | null;

interface HitZones {
  venueHeader: Rect;
  entrance: Rect;
  stage: Rect;
  travelBar: Rect;
}

const COLORS = {
  paper: "#f8f4ec",
  gridLine: "rgba(184, 172, 150, 0.24)",
  gridMajor: "rgba(154, 140, 116, 0.36)",
  oak: "#ebe3d3",
  oakDark: "#cfc3ac",
  oakTrim: "#9e8c6e",
  floor: "#f6f1e6",
  ink: "#171719",
  muted: "#544f47",
  faint: "#7b7468",
  teal: "#0e645c",
  tealSoft: "#ccebe6",
  tealBg: "#edf8f6",
  crimson: "#b42318",
  crimsonSoft: "#fee4e2",
  amber: "#b0731a",
  amberSoft: "#fbf0d9",
  indigo: "#3730a3",
  indigoSoft: "#e0e7ff",
  white: "#fdfbf7",
  wall: "#1f1f22",
};

const GUEST_PALETTE = [
  "#0e645c", // architectural pine
  "#3730a3", // deep indigo
  "#334155", // drafting slate
  "#0369a1", // prussian blue
  "#4d6b22", // moss olive
  "#6d28d9", // plum ink
];

const SIM_START_MIN = 1020; // 5:00 PM

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOut(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function hitRect(pt: Point, r: Rect): boolean {
  return pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function shortSpeakerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length >= 2 && /^(dr|prof|mr|ms|mrs)\.?$/i.test(parts[0])) {
    return `${parts[0]} ${parts[1]}`;
  }
  return parts[0] || "Speaker";
}

function phaseLabelForSlot(slot: TimelineSlot | null): string {
  if (!slot) return "Between Sessions";
  switch (slot.kind) {
    case "logistics":
      return "Doors";
    case "food":
      return "Halal Buffet";
    case "keynote":
      return "Keynote";
    case "demos":
      return "Lightning Demos";
    case "wrap":
      return "Q&A";
  }
}

function getVenue(plan: PlanSnapshot): VenueOption {
  return (
    plan.venues.find((v) => v.id === plan.selected_venue_id) || plan.venues[0]
  );
}

function computeRoomScale(capacity: number): number {
  // Smoothly maps 40 -> 0.76, 70 -> 0.88, 85 -> 0.96, 90+ -> 1.0
  return clamp(0.62 + (capacity / 90) * 0.38, 0.72, 1.0);
}

function computeSeatLayout(
  capacity: number,
  area: Rect
): { seats: Point[]; seatSize: number } {
  const count = Math.max(1, capacity);
  const aspect = Math.max(0.5, area.w / Math.max(1, area.h));
  let bestCols = Math.max(1, Math.round(Math.sqrt(count * aspect)));
  let bestRows = Math.ceil(count / bestCols);

  // Refine cols/rows so the grid fills the seating area cleanly
  let bestScore = Infinity;
  for (let c = Math.max(4, bestCols - 3); c <= bestCols + 4; c++) {
    const r = Math.ceil(count / c);
    const cellW = area.w / c;
    const cellH = area.h / r;
    const ratioPenalty = Math.abs(cellW / cellH - 1.08);
    const wastePenalty = ((c * r - count) / count) * 0.6;
    const score = ratioPenalty + wastePenalty;
    if (score < bestScore) {
      bestScore = score;
      bestCols = c;
      bestRows = r;
    }
  }

  const cellW = area.w / bestCols;
  const cellH = area.h / bestRows;
  const seatSize = clamp(Math.min(cellW, cellH) * 0.56, 7, 16);

  const seats: Point[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / bestCols);
    const col = i % bestCols;
    const itemsInRow =
      row === bestRows - 1 ? count - row * bestCols : bestCols;
    const rowOffsetX = ((bestCols - itemsInRow) * cellW) / 2;
    seats.push({
      x: area.x + rowOffsetX + (col + 0.5) * cellW,
      y: area.y + (row + 0.5) * cellH,
    });
  }

  return { seats, seatSize };
}

function drawAirplane(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  color: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = color;
  ctx.beginPath();
  // Fuselage + swept wings pointing right
  ctx.moveTo(11, 0);
  ctx.lineTo(5, -2.2);
  ctx.lineTo(-1, -10);
  ctx.lineTo(-4, -10);
  ctx.lineTo(-0.5, -2.2);
  ctx.lineTo(-7, -2);
  ctx.lineTo(-10, -5.5);
  ctx.lineTo(-11.5, -5.5);
  ctx.lineTo(-9.5, 0);
  ctx.lineTo(-11.5, 5.5);
  ctx.lineTo(-10, 5.5);
  ctx.lineTo(-7, 2);
  ctx.lineTo(-0.5, 2.2);
  ctx.lineTo(-4, 10);
  ctx.lineTo(-1, 10);
  ctx.lineTo(5, 2.2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  color: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = color;
  // Car body
  roundRectPath(ctx, -10, -3.5, 20, 7.5, 2.5);
  ctx.fill();
  // Cabin roof
  ctx.beginPath();
  ctx.moveTo(-6, -3.5);
  ctx.lineTo(-3, -7.5);
  ctx.lineTo(4.5, -7.5);
  ctx.lineTo(7, -3.5);
  ctx.closePath();
  ctx.fill();
  // Windshield highlight
  ctx.fillStyle = COLORS.paper;
  ctx.beginPath();
  ctx.moveTo(-2.2, -6.3);
  ctx.lineTo(3.8, -6.3);
  ctx.lineTo(5.5, -3.6);
  ctx.lineTo(-4.2, -3.6);
  ctx.closePath();
  ctx.fill();
  // Wheels
  ctx.fillStyle = COLORS.ink;
  ctx.beginPath();
  ctx.arc(-5.5, 4.5, 2.4, 0, Math.PI * 2);
  ctx.arc(5.5, 4.5, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  opts: {
    bg: string;
    fg: string;
    border?: string;
    font?: string;
    padX?: number;
    height?: number;
    align?: "left" | "center" | "right";
  }
): Rect {
  const font = opts.font ?? '600 11px "Inter", system-ui, sans-serif';
  const padX = opts.padX ?? 9;
  const h = opts.height ?? 22;
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const w = tw + padX * 2;
  let rx = x;
  if (opts.align === "center") rx = x - w / 2;
  else if (opts.align === "right") rx = x - w;
  const ry = y - h / 2;

  roundRectPath(ctx, rx, ry, w, h, h / 2);
  ctx.fillStyle = opts.bg;
  ctx.fill();
  if (opts.border) {
    ctx.strokeStyle = opts.border;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  ctx.fillStyle = opts.fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, rx + w / 2, y + 0.5);

  return { x: rx, y: ry, w, h };
}

export function VenueSimCanvas({
  plan,
  ghostPlan,
  simTimeMin,
  isPlaying,
  splitRoom = false,
  onClickVenue,
  onClickEntrance,
  onClickStage,
}: VenueSimCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 960, h: 440 });
  const hoveredZoneRef = useRef<InteractiveZone>(null);
  const [cursorPointer, setCursorPointer] = useState(false);

  const propsRef = useRef({ plan, ghostPlan, simTimeMin, isPlaying, splitRoom });
  propsRef.current = { plan, ghostPlan, simTimeMin, isPlaying, splitRoom };

  const hitZonesRef = useRef<HitZones>({
    venueHeader: { x: 0, y: 0, w: 0, h: 0 },
    entrance: { x: 0, y: 0, w: 0, h: 0 },
    stage: { x: 0, y: 0, w: 0, h: 0 },
    travelBar: { x: 0, y: 0, w: 0, h: 0 },
  });

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(260, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      sizeRef.current = { w, h };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);

    let rafId = 0;

    const render = (nowMs: number) => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const { w: W, h: H } = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const {
        plan: currentPlan,
        ghostPlan: currentGhost,
        simTimeMin: simT,
        isPlaying: playing,
      } = propsRef.current;
      const hovered = hoveredZoneRef.current;
      const animSec = nowMs / 1000;

      const venue = getVenue(currentPlan);
      const ghostVenue =
        currentGhost &&
        currentGhost.selected_venue_id !== currentPlan.selected_venue_id
          ? getVenue(currentGhost)
          : null;

      // Timeline lookups
      const sortedSlots = [...currentPlan.timeline].sort(
        (a, b) => a.start_min - b.start_min
      );
      const doorsSlot =
        sortedSlots.find((s) => s.kind === "logistics") || sortedSlots[0];
      const foodSlot = sortedSlots.find((s) => s.kind === "food") || null;
      const activeSlot =
        sortedSlots.find(
          (s) => simT >= s.start_min && simT < s.start_min + s.duration_min
        ) || null;
      const lastEnd = Math.max(
        ...sortedSlots.map((s) => s.start_min + s.duration_min),
        1200
      );

      const speakerArrived = simT >= currentPlan.speaker_arrival_min;
      const keynoteWaiting =
        activeSlot?.kind === "keynote" && !speakerArrived;
      const overflowCount = Math.max(0, currentPlan.attendees - venue.capacity);
      const venueClosedNow =
        simT >= venue.closes_at_min &&
        (activeSlot !== null || lastEnd > venue.closes_at_min);

      // 1. Background paper, warm studio overhead wash & dual-scale drafting grid
      ctx.fillStyle = COLORS.paper;
      ctx.fillRect(0, 0, W, H);

      const studioGlow = ctx.createRadialGradient(
        W * 0.5,
        H * 0.25,
        24,
        W * 0.5,
        H * 0.45,
        Math.max(W, H) * 0.78
      );
      studioGlow.addColorStop(0, "rgba(255, 253, 248, 0.72)");
      studioGlow.addColorStop(0.65, "rgba(248, 244, 236, 0.1)");
      studioGlow.addColorStop(1, "rgba(222, 212, 194, 0.34)");
      ctx.fillStyle = studioGlow;
      ctx.fillRect(0, 0, W, H);

      const gridStep = 24;
      const majorStep = gridStep * 3;
      ctx.strokeStyle = COLORS.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = 0.5; gx < W; gx += gridStep) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
      }
      for (let gy = 0.5; gy < H; gy += gridStep) {
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
      }
      ctx.stroke();

      // Major drafting lines every 72px
      ctx.strokeStyle = COLORS.gridMajor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = 0.5; gx < W; gx += majorStep) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
      }
      for (let gy = 0.5; gy < H; gy += majorStep) {
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
      }
      ctx.stroke();

      // Subtle architectural corner registration marks
      ctx.strokeStyle = "rgba(158, 140, 110, 0.45)";
      ctx.lineWidth = 1;
      const cm = 7;
      const cl = 8;
      ctx.beginPath();
      ctx.moveTo(cm, cm + cl); ctx.lineTo(cm, cm); ctx.lineTo(cm + cl, cm);
      ctx.moveTo(W - cm - cl, cm); ctx.lineTo(W - cm, cm); ctx.lineTo(W - cm, cm + cl);
      ctx.moveTo(cm, H - cm - cl); ctx.lineTo(cm, H - cm); ctx.lineTo(cm + cl, H - cm);
      ctx.moveTo(W - cm - cl, H - cm); ctx.lineTo(W - cm, H - cm); ctx.lineTo(W - cm, H - cm - cl);
      ctx.stroke();

      // 2. Top Speaker Travel Bar
      const padX = 18;
      const travelBar: Rect = {
        x: padX,
        y: 12,
        w: W - padX * 2,
        h: 48,
      };
      hitZonesRef.current.travelBar = travelBar;

      ctx.save();
      ctx.shadowColor = "rgba(23, 23, 25, 0.06)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 2;
      roundRectPath(
        ctx,
        travelBar.x,
        travelBar.y,
        travelBar.w,
        travelBar.h,
        10
      );
      ctx.fillStyle =
        hovered === "stage" ? "#f5f0e4" : "rgba(253, 251, 247, 0.94)";
      ctx.fill();
      ctx.restore();

      roundRectPath(
        ctx,
        travelBar.x,
        travelBar.y,
        travelBar.w,
        travelBar.h,
        10
      );
      ctx.strokeStyle = keynoteWaiting
        ? COLORS.crimson
        : hovered === "stage"
          ? COLORS.indigo
          : COLORS.oakDark;
      ctx.lineWidth = keynoteWaiting ? 1.8 : 1.2;
      ctx.stroke();

      // Travel bar geometry
      const clockBoxW = 104;
      const trackLeft = travelBar.x + 128;
      const trackRight = travelBar.x + travelBar.w - clockBoxW - 138;
      const trackY = travelBar.y + travelBar.h / 2 + 2;
      const trackSpan = Math.max(80, trackRight - trackLeft);

      const travelDuration = Math.max(
        1,
        currentPlan.speaker_arrival_min - SIM_START_MIN
      );
      const travelProgress = clamp(
        (simT - SIM_START_MIN) / travelDuration,
        0,
        1
      );
      const speakerX = trackLeft + trackSpan * travelProgress;

      // Left node: Changi Airport
      ctx.fillStyle = COLORS.ink;
      ctx.font = '700 11px "Inter", system-ui, sans-serif';
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("CHANGI AIRPORT", travelBar.x + 14, travelBar.y + 18);
      ctx.fillStyle = COLORS.faint;
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText("SQ321 · Inbound", travelBar.x + 14, travelBar.y + 33);

      // Dashed base transit track (Mini Metro style)
      ctx.save();
      ctx.strokeStyle = COLORS.oakDark;
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(trackLeft, trackY);
      ctx.lineTo(trackRight, trackY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Completed progress segment
      ctx.strokeStyle = speakerArrived
        ? COLORS.teal
        : keynoteWaiting
          ? COLORS.amber
          : COLORS.indigo;
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(trackLeft, trackY);
      ctx.lineTo(speakerX, trackY);
      ctx.stroke();

      // Airport & Venue station circles
      ctx.fillStyle = COLORS.white;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(trackLeft, trackY, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = speakerArrived ? COLORS.teal : COLORS.white;
      ctx.strokeStyle = speakerArrived ? COLORS.teal : COLORS.ink;
      ctx.beginPath();
      ctx.arc(trackRight, trackY, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Mid-point landing tick (~60% flight, 40% car to central SG)
      const landX = trackLeft + trackSpan * 0.6;
      ctx.fillStyle = COLORS.oakTrim;
      ctx.beginPath();
      ctx.arc(landX, trackY, 2.5, 0, Math.PI * 2);
      ctx.fill();

      // Speaker icon on track
      const pulse = 0.5 + 0.5 * Math.sin(animSec * 6);
      if (!speakerArrived) {
        if (keynoteWaiting) {
          ctx.fillStyle = `rgba(185, 28, 28, ${0.14 + pulse * 0.18})`;
          ctx.beginPath();
          ctx.arc(speakerX, trackY, 15 + pulse * 3, 0, Math.PI * 2);
          ctx.fill();
        }
        // Subtle badge circle behind vehicle
        ctx.fillStyle = COLORS.white;
        ctx.strokeStyle = keynoteWaiting ? COLORS.crimson : COLORS.indigo;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(speakerX, trackY, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const iconColor = keynoteWaiting ? COLORS.crimson : COLORS.indigo;
        if (travelProgress < 0.6) {
          drawAirplane(ctx, speakerX, trackY, 0.72, iconColor);
        } else {
          drawCar(ctx, speakerX, trackY + 0.5, 0.72, iconColor);
        }

        // Speaker name label above/beside icon
        ctx.fillStyle = keynoteWaiting ? COLORS.crimson : COLORS.indigo;
        ctx.font = '600 9.5px "Inter", system-ui, sans-serif';
        ctx.textAlign = "center";
        ctx.fillText(
          shortSpeakerName(currentPlan.speaker_name),
          speakerX,
          travelBar.y + 11
        );
      } else {
        // Arrived badge at venue node
        ctx.fillStyle = COLORS.teal;
        ctx.beginPath();
        ctx.arc(trackRight, trackY, 9.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = COLORS.white;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(trackRight - 3.8, trackY + 0.2);
        ctx.lineTo(trackRight - 1, trackY + 3);
        ctx.lineTo(trackRight + 4.2, trackY - 3);
        ctx.stroke();
      }
      ctx.restore();

      // Right node label: Venue ETA / Arrived
      const etaX = trackRight + 14;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = speakerArrived
        ? COLORS.teal
        : keynoteWaiting
          ? COLORS.crimson
          : COLORS.ink;
      ctx.font = '700 11px "Inter", system-ui, sans-serif';
      ctx.fillText(
        speakerArrived
          ? `${shortSpeakerName(currentPlan.speaker_name)} On-Site`
          : `ETA ${fmtTime(currentPlan.speaker_arrival_min)}`,
        etaX,
        travelBar.y + 18
      );
      ctx.fillStyle = COLORS.faint;
      ctx.font = '500 10px "Inter", system-ui, sans-serif';
      ctx.fillText(
        speakerArrived ? "Ready for Keynote" : "Click track → Keynote",
        etaX,
        travelBar.y + 33
      );

      // Live Clock Box on far right of travel bar
      const clockX = travelBar.x + travelBar.w - clockBoxW;
      ctx.strokeStyle = COLORS.oak;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(clockX, travelBar.y + 8);
      ctx.lineTo(clockX, travelBar.y + travelBar.h - 8);
      ctx.stroke();

      ctx.fillStyle = playing ? COLORS.teal : COLORS.ink;
      ctx.font = '700 14px "JetBrains Mono", monospace';
      ctx.textAlign = "center";
      ctx.fillText(
        fmtTime(Math.round(simT)),
        clockX + clockBoxW / 2,
        travelBar.y + 20
      );
      ctx.fillStyle = playing ? COLORS.teal : COLORS.faint;
      ctx.font = '600 9.5px "Inter", system-ui, sans-serif';
      ctx.fillText(
        playing ? "● LIVE SIM" : "PAUSED",
        clockX + clockBoxW / 2,
        travelBar.y + 35
      );

      // 3. Main World Bounds (Entrance Plaza + Architectural Room)
      const worldTop = travelBar.y + travelBar.h + 14;
      const worldBottom = H - 14;
      const worldH = Math.max(180, worldBottom - worldTop);

      const plazaW = clamp(W * 0.2, 136, 210);
      const roomAreaX = padX + plazaW + 14;
      const roomAreaW = Math.max(240, W - roomAreaX - padX);

      // Scale venue room footprint dynamically by capacity
      const scale = computeRoomScale(venue.capacity);
      const roomW = Math.round(roomAreaW * scale);
      const roomH = Math.round(worldH * clamp(0.84 + (scale - 0.72) * 0.56, 0.84, 1.0));
      const roomX = roomAreaX;
      const roomY = worldTop + Math.round((worldH - roomH) / 2);

      // 3a. Ghost Venue Outline (if ghostPlan selects a different venue)
      if (ghostVenue) {
        const gScale = computeRoomScale(ghostVenue.capacity);
        const gW = Math.round(roomAreaW * gScale);
        const gH = Math.round(
          worldH * clamp(0.84 + (gScale - 0.72) * 0.56, 0.84, 1.0)
        );
        const gX = roomAreaX;
        const gY = worldTop + Math.round((worldH - gH) / 2);

        ctx.save();
        roundRectPath(ctx, gX - 3, gY - 3, gW + 6, gH + 6, 14);
        ctx.fillStyle = "rgba(67, 56, 202, 0.045)";
        ctx.fill();
        ctx.strokeStyle = "rgba(67, 56, 202, 0.55)";
        ctx.lineWidth = 2;
        ctx.setLineDash([7, 5]);
        ctx.stroke();
        ctx.setLineDash([]);

        drawPill(
          ctx,
          gX + gW - 10,
          gY + gH - 14,
          `Ghost: ${ghostVenue.name} (${ghostVenue.capacity} seats)`,
          {
            bg: COLORS.indigoSoft,
            fg: COLORS.indigo,
            border: "rgba(67, 56, 202, 0.35)",
            font: '600 10px "Inter", system-ui, sans-serif',
            height: 20,
            align: "right",
          }
        );
        ctx.restore();
      }

      // 3b. Entrance Plaza (Left outside area)
      const entranceZone: Rect = {
        x: padX,
        y: roomY,
        w: roomX - padX - 4,
        h: roomH,
      };
      hitZonesRef.current.entrance = entranceZone;

      roundRectPath(
        ctx,
        entranceZone.x,
        entranceZone.y,
        entranceZone.w,
        entranceZone.h,
        12
      );
      ctx.fillStyle =
        overflowCount > 0
          ? "rgba(254, 226, 226, 0.52)"
          : hovered === "entrance"
            ? "rgba(233, 227, 213, 0.65)"
            : "rgba(233, 227, 213, 0.3)";
      ctx.fill();
      ctx.strokeStyle =
        overflowCount > 0
          ? COLORS.crimson
          : hovered === "entrance"
            ? COLORS.ink
            : COLORS.oakDark;
      ctx.lineWidth = overflowCount > 0 ? 2.4 : hovered === "entrance" ? 1.8 : 1;
      ctx.setLineDash(overflowCount > 0 ? [] : [4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Entrance header label — larger & readable at a glance
      ctx.fillStyle = overflowCount > 0 ? COLORS.crimson : COLORS.muted;
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText("ENTRANCE", entranceZone.x + 10, entranceZone.y + 10);

      ctx.fillStyle = COLORS.ink;
      ctx.font = '700 13px "Inter", system-ui, sans-serif';
      ctx.fillText(
        `${currentPlan.attendees} guests arriving`,
        entranceZone.x + 10,
        entranceZone.y + 26
      );

      ctx.fillStyle = COLORS.muted;
      ctx.font = '500 11px "Inter", system-ui, sans-serif';
      ctx.fillText(
        "Each dot is one guest",
        entranceZone.x + 10,
        entranceZone.y + 44
      );

      // 4. Venue Floorplan Room Shell
      const headerH = 38;
      const venueHeader: Rect = {
        x: roomX,
        y: roomY,
        w: roomW,
        h: headerH,
      };
      hitZonesRef.current.venueHeader = venueHeader;

      // Soft architectural drop shadow (studio elevation)
      ctx.save();
      ctx.shadowColor = "rgba(23, 23, 25, 0.11)";
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 6;
      roundRectPath(ctx, roomX, roomY, roomW, roomH, 12);
      ctx.fillStyle = COLORS.floor;
      ctx.fill();
      ctx.restore();

      // Subtle architectural floor plank lines & studio floor wash inside room
      ctx.save();
      roundRectPath(ctx, roomX, roomY, roomW, roomH, 12);
      ctx.clip();

      const floorGrad = ctx.createLinearGradient(roomX, roomY + headerH, roomX + roomW, roomY + roomH);
      floorGrad.addColorStop(0, "rgba(255, 253, 248, 0.55)");
      floorGrad.addColorStop(1, "rgba(232, 223, 206, 0.32)");
      ctx.fillStyle = floorGrad;
      ctx.fillRect(roomX, roomY + headerH, roomW, roomH - headerH);

      ctx.strokeStyle = "rgba(196, 184, 160, 0.34)";
      ctx.lineWidth = 1;
      for (let fy = roomY + headerH + 18; fy < roomY + roomH; fy += 18) {
        ctx.beginPath();
        ctx.moveTo(roomX, fy);
        ctx.lineTo(roomX + roomW, fy);
        ctx.stroke();
      }

      // Room Header Strip (clickable to switch venue)
      ctx.fillStyle = hovered === "venue" ? "#e5decb" : COLORS.oak;
      ctx.fillRect(roomX, roomY, roomW, headerH);
      ctx.strokeStyle = COLORS.oakDark;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(roomX, roomY + headerH);
      ctx.lineTo(roomX + roomW, roomY + headerH);
      ctx.stroke();

      // Room Header Text (larger, clear, restrained color)
      ctx.fillStyle = COLORS.ink;
      ctx.font = '700 14.5px "Fraunces", Georgia, serif';
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const headerCenterY = roomY + headerH / 2;
      ctx.fillText(venue.name, roomX + 14, headerCenterY);

      // Right-side header pills: Separate Capacity vs Seated, Cost, Closing
      let pillCursorX = roomX + roomW - 12;
      const closePill = drawPill(
        ctx,
        pillCursorX,
        headerCenterY,
        `Closes ${venue.closes_label}`,
        {
          bg: venueClosedNow ? COLORS.crimsonSoft : COLORS.white,
          fg: venueClosedNow ? COLORS.crimson : COLORS.muted,
          border: venueClosedNow ? COLORS.crimson : COLORS.oakDark,
          font: '600 11px "JetBrains Mono", monospace',
          height: 23,
          align: "right",
        }
      );
      pillCursorX = closePill.x - 6;

      const totalCost = venue.cost + (currentPlan.extra_costs || 0);
      const overBudget = totalCost > currentPlan.budget;
      const costPill = drawPill(
        ctx,
        pillCursorX,
        headerCenterY,
        `Spent S$${totalCost.toLocaleString()} / S$${currentPlan.budget.toLocaleString()}`,
        {
          bg: overBudget ? COLORS.crimsonSoft : COLORS.white,
          fg: overBudget ? COLORS.crimson : COLORS.ink,
          border: overBudget ? COLORS.crimson : COLORS.oakDark,
          font: '600 11px "JetBrains Mono", monospace',
          height: 23,
          align: "right",
        }
      );
      pillCursorX = costPill.x - 6;

      const capPill = drawPill(
        ctx,
        pillCursorX,
        headerCenterY,
        `Capacity: ${venue.capacity}`,
        {
          bg: overflowCount > 0 ? COLORS.crimsonSoft : COLORS.white,
          fg: overflowCount > 0 ? COLORS.crimson : COLORS.ink,
          border: overflowCount > 0 ? COLORS.crimson : COLORS.oakDark,
          font: '700 11px "JetBrains Mono", monospace',
          height: 23,
          align: "right",
        }
      );
      pillCursorX = capPill.x - 6;

      const insideSeated = Math.min(currentPlan.attendees, venue.capacity);
      drawPill(
        ctx,
        pillCursorX,
        headerCenterY,
        `Seated: ${insideSeated}`,
        {
          bg: COLORS.white,
          fg: COLORS.muted,
          border: COLORS.oakDark,
          font: '600 11px "JetBrains Mono", monospace',
          height: 23,
          align: "right",
        }
      );

      // 5. Interior Functional Zones
      const innerTop = roomY + headerH + 12;
      const innerBottom = roomY + roomH - 12;
      const innerH = Math.max(110, innerBottom - innerTop);

      // Doorway on left wall (centered vertically in interior)
      const doorY = innerTop + innerH * 0.52;
      const doorHalfH = 20;
      const doorPoint: Point = { x: roomX, y: doorY };

      // Buffet Table (left-upper interior near entrance)
      const buffetW = clamp(roomW * 0.13, 58, 92);
      const buffetH = clamp(innerH * 0.42, 64, 108);
      const buffetRect: Rect = {
        x: roomX + 26,
        y: innerTop + 10,
        w: buffetW,
        h: buffetH,
      };
      const isBuffetActive = activeSlot?.kind === "food";

      roundRectPath(
        ctx,
        buffetRect.x,
        buffetRect.y,
        buffetRect.w,
        buffetRect.h,
        8
      );
      ctx.fillStyle = isBuffetActive ? "#e6d8b5" : COLORS.oak;
      ctx.fill();
      ctx.strokeStyle = isBuffetActive ? COLORS.teal : COLORS.oakTrim;
      ctx.lineWidth = isBuffetActive ? 2 : 1.4;
      ctx.stroke();

      // Buffet serving chafing trays
      const trayCount = 3;
      const trayGap = 6;
      const trayH = (buffetRect.h - 26 - trayGap * (trayCount - 1)) / trayCount;
      for (let t = 0; t < trayCount; t++) {
        const ty = buffetRect.y + 18 + t * (trayH + trayGap);
        roundRectPath(
          ctx,
          buffetRect.x + 10,
          ty,
          buffetRect.w - 20,
          Math.max(8, trayH),
          3
        );
        ctx.fillStyle = COLORS.white;
        ctx.fill();
        ctx.strokeStyle = COLORS.oakDark;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.fillStyle = isBuffetActive ? COLORS.teal : COLORS.muted;
      ctx.font = '700 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        "HALAL BUFFET",
        buffetRect.x + buffetRect.w / 2,
        buffetRect.y + 9
      );

      // Stage & Keynote Podium (Right side of room)
      const stageW = clamp(roomW * 0.22, 108, 168);
      const stageRect: Rect = {
        x: roomX + roomW - stageW - 12,
        y: innerTop + 6,
        w: stageW,
        h: innerH - 12,
      };
      hitZonesRef.current.stage = stageRect;

      roundRectPath(
        ctx,
        stageRect.x,
        stageRect.y,
        stageRect.w,
        stageRect.h,
        10
      );
      ctx.fillStyle = keynoteWaiting
        ? `rgba(254, 243, 199, ${0.65 + pulse * 0.35})`
        : hovered === "stage"
          ? "#e3e8f8"
          : "#ede8dc";
      ctx.fill();
      ctx.strokeStyle = keynoteWaiting
        ? COLORS.crimson
        : hovered === "stage"
          ? COLORS.indigo
          : COLORS.oakTrim;
      ctx.lineWidth = keynoteWaiting ? 2.2 : 1.5;
      ctx.stroke();

      // Stage front step line (left edge of stage)
      ctx.strokeStyle = COLORS.oakDark;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(stageRect.x + 8, stageRect.y + 12);
      ctx.lineTo(stageRect.x + 8, stageRect.y + stageRect.h - 12);
      ctx.stroke();

      // Active Phase Pill on Stage
      const phaseText = phaseLabelForSlot(activeSlot);
      const phaseBg =
        activeSlot?.kind === "keynote"
          ? keynoteWaiting
            ? COLORS.crimson
            : COLORS.indigo
          : activeSlot?.kind === "food"
            ? COLORS.teal
            : activeSlot?.kind === "demos"
              ? "#0369a1"
              : COLORS.ink;
      drawPill(
        ctx,
        stageRect.x + stageRect.w / 2,
        stageRect.y + 18,
        phaseText.toUpperCase(),
        {
          bg: phaseBg,
          fg: COLORS.white,
          font: '700 9.5px "JetBrains Mono", monospace',
          height: 20,
          padX: 8,
          align: "center",
        }
      );

      // Keynote Podium in center of stage
      const podiumX = stageRect.x + stageRect.w * 0.44;
      const podiumY = stageRect.y + stageRect.h * 0.52;
      const podiumW = 24;
      const podiumH = 38;

      if (keynoteWaiting) {
        // Pulsing amber/crimson alert aura around empty podium
        ctx.fillStyle = `rgba(185, 28, 28, ${0.12 + pulse * 0.22})`;
        ctx.beginPath();
        ctx.arc(podiumX, podiumY, 26 + pulse * 6, 0, Math.PI * 2);
        ctx.fill();
      }

      roundRectPath(
        ctx,
        podiumX - podiumW / 2,
        podiumY - podiumH / 2,
        podiumW,
        podiumH,
        5
      );
      ctx.fillStyle = keynoteWaiting
        ? pulse > 0.5
          ? COLORS.crimson
          : COLORS.amber
        : COLORS.ink;
      ctx.fill();

      // Mic dot on podium
      ctx.fillStyle = COLORS.paper;
      ctx.beginPath();
      ctx.arc(podiumX - 4, podiumY, 2.5, 0, Math.PI * 2);
      ctx.fill();

      // Presenter / Dr. Priya on stage
      if (activeSlot?.kind === "keynote") {
        if (speakerArrived) {
          // Dr. Priya avatar behind podium
          const spX = podiumX + 20;
          const spY = podiumY;
          ctx.fillStyle = COLORS.indigo;
          ctx.beginPath();
          ctx.arc(spX, spY, 8.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = COLORS.white;
          ctx.lineWidth = 2;
          ctx.stroke();

          // Live sound wave arcs radiating toward audience
          ctx.strokeStyle = `rgba(67, 56, 202, ${0.35 + pulse * 0.4})`;
          ctx.lineWidth = 1.6;
          for (let w = 1; w <= 2; w++) {
            ctx.beginPath();
            ctx.arc(
              podiumX - 8,
              podiumY,
              10 + w * 7,
              Math.PI * 0.72,
              Math.PI * 1.28
            );
            ctx.stroke();
          }

          ctx.fillStyle = COLORS.indigo;
          ctx.font = '700 10px "Inter", system-ui, sans-serif';
          ctx.textAlign = "center";
          ctx.fillText(
            `${shortSpeakerName(currentPlan.speaker_name)} Live`,
            stageRect.x + stageRect.w / 2,
            stageRect.y + stageRect.h - 18
          );
        } else {
          // Empty dashed speaker silhouette
          ctx.strokeStyle = COLORS.crimson;
          ctx.lineWidth = 1.6;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(podiumX + 20, podiumY, 8.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          // Pulsing "Waiting for Dr. Priya..." banner
          drawPill(
            ctx,
            stageRect.x + stageRect.w / 2,
            stageRect.y + stageRect.h - 20,
            `Waiting for ${shortSpeakerName(currentPlan.speaker_name)}...`,
            {
              bg: COLORS.crimson,
              fg: COLORS.white,
              font: '700 9.5px "Inter", system-ui, sans-serif',
              height: 20,
              padX: 7,
              align: "center",
            }
          );
        }
      } else if (activeSlot?.kind === "demos") {
        // Student demo presenter at podium
        ctx.fillStyle = "#0369a1";
        ctx.beginPath();
        ctx.arc(podiumX + 20, podiumY, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = COLORS.white;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = "#0369a1";
        ctx.font = '600 10px "Inter", system-ui, sans-serif';
        ctx.textAlign = "center";
        ctx.fillText(
          "5 Student Teams",
          stageRect.x + stageRect.w / 2,
          stageRect.y + stageRect.h - 18
        );
      } else if (activeSlot?.kind === "wrap") {
        ctx.fillStyle = COLORS.teal;
        ctx.beginPath();
        ctx.arc(podiumX + 20, podiumY - 7, 6.5, 0, Math.PI * 2);
        ctx.arc(podiumX + 20, podiumY + 9, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = COLORS.muted;
        ctx.font = '600 10px "Inter", system-ui, sans-serif';
        ctx.textAlign = "center";
        ctx.fillText(
          "Open Q&A",
          stageRect.x + stageRect.w / 2,
          stageRect.y + stageRect.h - 18
        );
      } else {
        ctx.fillStyle = COLORS.faint;
        ctx.font = '500 10px "Inter", system-ui, sans-serif';
        ctx.textAlign = "center";
        ctx.fillText(
          hovered === "stage" ? "Click → Keynote" : "Stage Ready",
          stageRect.x + stageRect.w / 2,
          stageRect.y + stageRect.h - 18
        );
      }

      // 6. Seat Grid Area (Between Buffet/Entry and Stage)
      const seatArea: Rect = {
        x: buffetRect.x + buffetRect.w + 18,
        y: innerTop + 8,
        w: Math.max(80, stageRect.x - (buffetRect.x + buffetRect.w + 34)),
        h: innerH - 16,
      };
      const { seats, seatSize } = computeSeatLayout(venue.capacity, seatArea);

      // Draw every architectural chair in the venue with subtle grounded shadow
      for (let s = 0; s < seats.length; s++) {
        const seat = seats[s];
        const half = seatSize / 2;

        // Grounded contact shadow under chair
        ctx.fillStyle = "rgba(23, 23, 25, 0.09)";
        roundRectPath(
          ctx,
          seat.x - half + 0.6,
          seat.y - half + 1.6,
          seatSize,
          seatSize,
          3
        );
        ctx.fill();

        // Seat cushion
        roundRectPath(
          ctx,
          seat.x - half,
          seat.y - half,
          seatSize,
          seatSize,
          3
        );
        ctx.fillStyle = COLORS.oak;
        ctx.fill();
        ctx.strokeStyle = COLORS.oakDark;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Subtle chair backrest on left (facing right toward stage)
        ctx.fillStyle = COLORS.oakTrim;
        ctx.fillRect(
          seat.x - half - 1.5,
          seat.y - half + 1.5,
          2.2,
          seatSize - 3
        );
      }

      // 7. Compute & Draw Deterministic Guest Avatars
      const doorsStart = doorsSlot?.start_min ?? SIM_START_MIN;
      const doorsDur = Math.max(15, doorsSlot?.duration_min ?? 30);
      const foodStart = foodSlot?.start_min ?? doorsStart + doorsDur;
      const foodDur = Math.max(15, foodSlot?.duration_min ?? 30);

      const avatarR = clamp(seatSize * 0.44, 4.2, 7.2);
      const totalGuests = Math.max(0, currentPlan.attendees);
      let seatedCount = 0;

      // Helper to compute inside guest position deterministically
      for (let i = 0; i < totalGuests; i++) {
        const isOverflow = i >= venue.capacity;
        const h1 = hash01(i * 3.1 + 1);
        const h2 = hash01(i * 7.3 + 2);
        const h3 = hash01(i * 11.7 + 5);

        // Staggered arrival so inside guests pass buffet & take seats cleanly by 5:26 PM
        const arriveMin = doorsStart + h1 * 12;

        if (!isOverflow) {
          const seat = seats[i];
          // Buffet waypoint around the bottom/right edge of buffet table
          const buffetPt: Point = {
            x: buffetRect.x + buffetRect.w + 7 + h2 * 10,
            y: buffetRect.y + 10 + h3 * (buffetRect.h - 16),
          };
          const spawnPt: Point = {
            x: entranceZone.x + 14 + h2 * (entranceZone.w * 0.45),
            y: doorY + (h3 - 0.5) * Math.min(80, entranceZone.h * 0.5),
          };

          const toDoorDur = 3;
          const toBuffetDur = 3.5;
          const buffetDepartMin = arriveMin + toDoorDur + toBuffetDur + 2.5;
          const toSeatDur = 4.5;

          let gx = spawnPt.x;
          let gy = spawnPt.y;
          let hasPlate = false;
          let isSeated = false;

          if (simT < arriveMin) {
            // Approaching in outer plaza
            const preT = clamp(
              1 - (arriveMin - simT) / Math.max(10, doorsDur),
              0,
              1
            );
            gx = lerp(entranceZone.x + 10, spawnPt.x, easeInOut(preT));
            gy = spawnPt.y;
          } else if (simT < arriveMin + toDoorDur) {
            const p = easeInOut((simT - arriveMin) / toDoorDur);
            gx = lerp(spawnPt.x, doorPoint.x + 8, p);
            gy = lerp(spawnPt.y, doorPoint.y + (h3 - 0.5) * 14, p);
          } else if (simT < arriveMin + toDoorDur + toBuffetDur) {
            const p = easeInOut(
              (simT - (arriveMin + toDoorDur)) / toBuffetDur
            );
            gx = lerp(doorPoint.x + 8, buffetPt.x, p);
            gy = lerp(doorPoint.y + (h3 - 0.5) * 14, buffetPt.y, p);
          } else if (simT < buffetDepartMin) {
            // Mingling gently near Halal Buffet
            const sway = playing ? Math.sin(animSec * 2.5 + i) * 1.4 : 0;
            gx = buffetPt.x + sway;
            gy = buffetPt.y + Math.cos(animSec * 2.1 + i) * (playing ? 1.1 : 0);
            hasPlate = true;
          } else if (simT < buffetDepartMin + toSeatDur) {
            const p = easeInOut((simT - buffetDepartMin) / toSeatDur);
            gx = lerp(buffetPt.x, seat.x, p);
            gy = lerp(buffetPt.y, seat.y, p);
            hasPlate = true;
          } else {
            // Seated!
            gx = seat.x;
            gy = seat.y;
            isSeated = true;
            seatedCount++;
            if (keynoteWaiting) {
              // Subtle restless fidgeting
              gx += Math.sin(animSec * 5.5 + i * 1.7) * 1.2;
            }
          }

          // Draw guest avatar (only inside room clip if inside, wait — we are currently inside room clip!)
          // Note: spawnPt is outside room clip, so we only draw inside guests here if gx >= roomX - 2,
          // and draw plaza/outside guests after restoring the room clip.
          if (gx >= roomX - 2) {
            // Subtle contact shadow under guest token
            ctx.fillStyle = "rgba(23, 23, 25, 0.18)";
            ctx.beginPath();
            ctx.arc(gx + 0.4, gy + 1.5, avatarR + 0.2, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = GUEST_PALETTE[i % GUEST_PALETTE.length];
            ctx.beginPath();
            ctx.arc(gx, gy, avatarR, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = COLORS.white;
            ctx.lineWidth = 1.4;
            ctx.stroke();

            if (hasPlate && !isSeated) {
              ctx.fillStyle = COLORS.amberSoft;
              ctx.strokeStyle = COLORS.oakTrim;
              ctx.lineWidth = 0.8;
              ctx.beginPath();
              ctx.arc(gx + avatarR * 0.75, gy - avatarR * 0.5, 2.3, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            // Restless speech / question pips above seated guests when keynote is waiting
            if (keynoteWaiting && isSeated && (i % 5 === 0 || i % 7 === 0)) {
              const bob = Math.sin(animSec * 4.5 + i) * 2.2;
              const pipX = gx;
              const pipY = gy - avatarR - 7 + bob;
              roundRectPath(ctx, pipX - 6.5, pipY - 5.5, 13, 10, 4);
              ctx.fillStyle = COLORS.amberSoft;
              ctx.fill();
              ctx.strokeStyle = COLORS.amber;
              ctx.lineWidth = 1;
              ctx.stroke();
              ctx.fillStyle = COLORS.crimson;
              ctx.font = '800 8px "Inter", system-ui, sans-serif';
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(i % 2 === 0 ? "?" : "…", pipX, pipY);
            }
          }
        }
      }

      // 8. Closing Curtain Effect (inside room clip)
      if (venueClosedNow) {
        const curtainP = clamp(
          (simT - venue.closes_at_min) / 10,
          0.25,
          1
        );
        const sweepW = (roomW + roomH) * curtainP;

        ctx.save();
        // Diagonal polygon sweeping from top-right across the room
        ctx.beginPath();
        ctx.moveTo(roomX + roomW, roomY + headerH);
        ctx.lineTo(roomX + roomW - sweepW, roomY + headerH);
        ctx.lineTo(roomX + roomW - sweepW + roomH, roomY + roomH);
        ctx.lineTo(roomX + roomW, roomY + roomH);
        ctx.closePath();
        ctx.fillStyle = "rgba(24, 24, 27, 0.78)";
        ctx.fill();

        // Diagonal crimson warning stripes clipped to curtain polygon
        ctx.clip();
        ctx.strokeStyle = "rgba(185, 28, 28, 0.42)";
        ctx.lineWidth = 14;
        for (let sx = roomX - roomH; sx < roomX + roomW + roomH; sx += 34) {
          ctx.beginPath();
          ctx.moveTo(sx, roomY + headerH);
          ctx.lineTo(sx + roomH, roomY + roomH);
          ctx.stroke();
        }
        ctx.restore();

        // Bold Centered Ribbon Banner
        const bannerText = `VENUE CLOSED — Cut off at ${venue.closes_label}`;
        drawPill(
          ctx,
          roomX + roomW / 2,
          roomY + headerH + (roomH - headerH) / 2,
          bannerText,
          {
            bg: COLORS.crimson,
            fg: COLORS.white,
            border: COLORS.white,
            font: '800 13px "Inter", system-ui, sans-serif',
            padX: 16,
            height: 34,
            align: "center",
          }
        );
      }

      // End room interior clip
      ctx.restore();

      // 9. Crisp Architectural Double-Hairline Room Walls + Door Swing Arc
      ctx.save();
      roundRectPath(ctx, roomX - 3, roomY - 3, roomW + 6, roomH + 6, 14);
      ctx.strokeStyle = "rgba(158, 140, 110, 0.32)";
      ctx.lineWidth = 1;
      ctx.stroke();

      roundRectPath(ctx, roomX, roomY, roomW, roomH, 12);
      ctx.strokeStyle = hovered === "venue" ? COLORS.teal : COLORS.wall;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Punch doorway gap in left wall and draw architectural door swing arc
      ctx.strokeStyle = COLORS.floor;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(roomX, doorY - doorHalfH);
      ctx.lineTo(roomX, doorY + doorHalfH);
      ctx.stroke();

      // Door leaf + quarter-circle swing arc
      ctx.strokeStyle = COLORS.oakTrim;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(roomX, doorY - doorHalfH);
      ctx.lineTo(roomX + 18, doorY - doorHalfH + 14);
      ctx.stroke();

      ctx.strokeStyle = "rgba(168, 155, 130, 0.65)";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(roomX, doorY - doorHalfH, 22, 0.15, Math.PI * 0.48);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 9b. Split-Room Partition Wall (when user tries "Open a second room")
      if (propsRef.current.splitRoom) {
        const divX = roomX + roomW * 0.56;
        ctx.save();
        ctx.fillStyle = "rgba(185, 28, 28, 0.08)";
        ctx.fillRect(divX, roomY + 34, roomX + roomW - divX - 2, roomH - 36);

        ctx.strokeStyle = COLORS.wall;
        ctx.lineWidth = 3.5;
        ctx.setLineDash([8, 5]);
        ctx.beginPath();
        ctx.moveTo(divX, roomY + 34);
        ctx.lineTo(divX, roomY + roomH - 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const badgeW = Math.min(210, roomX + roomW - divX - 16);
        const badgeX = divX + (roomX + roomW - divX - badgeW) / 2;
        const badgeY = roomY + 46;
        roundRectPath(ctx, badgeX, badgeY, badgeW, 24, 6);
        ctx.fillStyle = COLORS.crimsonSoft;
        ctx.fill();
        ctx.strokeStyle = COLORS.crimson;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.fillStyle = COLORS.crimson;
        ctx.font = "700 10.5px 'JetBrains Mono', monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("ROOM B — CAN'T SEE SPEAKER", badgeX + badgeW / 2, badgeY + 12);
        ctx.restore();
      }

      // 10. Draw Outside Plaza Guests (approaching inside guests + crimson OVERFLOW queue)
      const overflowCols = Math.max(3, Math.floor((entranceZone.w - 28) / 14));
      for (let i = 0; i < totalGuests; i++) {
        const isOverflow = i >= venue.capacity;
        const h1 = hash01(i * 3.1 + 1);
        const h2 = hash01(i * 7.3 + 2);
        const h3 = hash01(i * 11.7 + 5);
        const arriveMin = doorsStart + h1 * (doorsDur * 0.85);

        if (!isOverflow) {
          // Only draw if still outside in plaza
          if (simT < arriveMin + 4) {
            const spawnPt: Point = {
              x: entranceZone.x + 14 + h2 * (entranceZone.w * 0.45),
              y: doorY + (h3 - 0.5) * Math.min(80, entranceZone.h * 0.5),
            };
            let gx = spawnPt.x;
            let gy = spawnPt.y;
            if (simT < arriveMin) {
              const preT = clamp(
                1 - (arriveMin - simT) / Math.max(10, doorsDur),
                0,
                1
              );
              gx = lerp(entranceZone.x + 10, spawnPt.x, easeInOut(preT));
            } else {
              const p = easeInOut((simT - arriveMin) / 5);
              gx = lerp(spawnPt.x, doorPoint.x + 8, p);
              gy = lerp(spawnPt.y, doorPoint.y + (h3 - 0.5) * 14, p);
            }
            if (gx < roomX - 2) {
              ctx.fillStyle = "rgba(23, 23, 25, 0.16)";
              ctx.beginPath();
              ctx.arc(gx + 0.4, gy + 1.5, avatarR + 0.2, 0, Math.PI * 2);
              ctx.fill();

              ctx.fillStyle = GUEST_PALETTE[i % GUEST_PALETTE.length];
              ctx.beginPath();
              ctx.arc(gx, gy, avatarR, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = COLORS.white;
              ctx.lineWidth = 1.4;
              ctx.stroke();
            }
          }
        } else {
          // Overflow guest piles up in crimson outside the entrance door
          const ovIdx = i - venue.capacity;
          const col = ovIdx % overflowCols;
          const row = Math.floor(ovIdx / overflowCols);
          const queueX = clamp(
            roomX - 18 - col * 14 + (h2 - 0.5) * 3,
            entranceZone.x + 12,
            roomX - 14
          );
          const queueY = clamp(
            doorY - 28 + row * 14 + (h3 - 0.5) * 3,
            entranceZone.y + 58,
            entranceZone.y + entranceZone.h - 42
          );

          const startX = entranceZone.x + 10;
          const walkP = easeInOut(clamp((simT - (arriveMin - 6)) / 10, 0, 1));
          const gx = lerp(startX, queueX, walkP);
          const gy =
            queueY +
            (walkP >= 0.99 && playing
              ? Math.sin(animSec * 5 + ovIdx) * 1.1
              : 0);

          // Grounded shadow + Crimson overflow avatar
          ctx.fillStyle = "rgba(180, 35, 24, 0.22)";
          ctx.beginPath();
          ctx.arc(gx + 0.4, gy + 1.6, avatarR + 0.6, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = COLORS.crimson;
          ctx.beginPath();
          ctx.arc(gx, gy, avatarR + 0.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = COLORS.white;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      }

      // Overflow Badge or Seated Counter in Entrance Plaza (plain English!)
      if (overflowCount > 0) {
        const badgeY = entranceZone.y + entranceZone.h - 22;
        drawPill(
          ctx,
          entranceZone.x + entranceZone.w / 2,
          badgeY,
          `${overflowCount} guests need seats`,
          {
            bg: COLORS.crimson,
            fg: COLORS.white,
            border: COLORS.white,
            font: '700 11.5px "Inter", system-ui, sans-serif',
            height: 26,
            padX: 11,
            align: "center",
          }
        );
      } else {
        const badgeY = entranceZone.y + entranceZone.h - 22;
        drawPill(
          ctx,
          entranceZone.x + entranceZone.w / 2,
          badgeY,
          `All ${seatedCount} seated inside`,
          {
            bg: COLORS.white,
            fg: COLORS.ink,
            border: COLORS.oakDark,
            font: '600 11px "Inter", system-ui, sans-serif',
            height: 24,
            padX: 10,
            align: "center",
          }
        );
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const getPointerPoint = (e: React.MouseEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: -1, y: -1 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const detectZone = (pt: Point): InteractiveZone => {
    const zones = hitZonesRef.current;
    if (hitRect(pt, zones.venueHeader)) return "venue";
    if (hitRect(pt, zones.entrance)) return "entrance";
    if (hitRect(pt, zones.stage) || hitRect(pt, zones.travelBar)) return "stage";
    return null;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const zone = detectZone(getPointerPoint(e));
    hoveredZoneRef.current = zone;
    const shouldPointer = zone !== null;
    if (shouldPointer !== cursorPointer) {
      setCursorPointer(shouldPointer);
    }
  };

  const handleMouseLeave = () => {
    hoveredZoneRef.current = null;
    if (cursorPointer) setCursorPointer(false);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const zone = detectZone(getPointerPoint(e));
    if (zone === "venue") onClickVenue();
    else if (zone === "entrance") onClickEntrance();
    else if (zone === "stage") onClickStage();
  };

  return (
    <div
      ref={containerRef}
      style={{
        width: "100%",
        height: "100%",
        minHeight: 280,
        position: "relative",
        overflow: "hidden",
      }}
    >
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          cursor: cursorPointer ? "pointer" : "default",
        }}
        aria-label="2D Interactive Venue Simulation World"
      />
    </div>
  );
}
