"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Eraser, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export type SignatureMethod = "PEN" | "TOUCH" | "MOUSE";

interface Point {
  x: number;
  y: number;
  p: number;
}
interface Stroke {
  points: Point[];
  type: string;
}

// The exported image is always this size, in this ink, on a transparent
// background: readable on a white PDF and on a dark screen alike, and small
// (a few KB) whatever the device pixel ratio.
const EXPORT_W = 600;
const EXPORT_H = 240;
const INK = "#111827";
// Less ink than this (in CSS px of path) is a tap or a slip, not a signature.
const MIN_INK = 60;

function methodOf(pointerType: string): SignatureMethod {
  return pointerType === "pen" ? "PEN" : pointerType === "touch" ? "TOUCH" : "MOUSE";
}

function pathLength(strokes: Stroke[]) {
  let total = 0;
  for (const s of strokes) {
    if (s.points.length === 1) total += 4;
    for (let i = 1; i < s.points.length; i += 1)
      total += Math.hypot(s.points[i].x - s.points[i - 1].x, s.points[i].y - s.points[i - 1].y);
  }
  return total;
}

/** Draws strokes scaled from the pad's CSS box into a context. */
function paint(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  scale: number,
  color: string,
) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  for (const s of strokes) {
    const pts = s.points;
    if (pts.length === 1) {
      // A tap is a dot (the i's and full stops of a signature).
      ctx.beginPath();
      ctx.arc(pts[0].x * scale, pts[0].y * scale, 1.6 * scale, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      // A stylus reports pressure; a finger or mouse reports 0.5 or 0.
      const pressure = s.type === "pen" ? Math.max(0.15, b.p) : 0.5;
      ctx.lineWidth = (1.2 + pressure * 2.2) * scale;
      ctx.beginPath();
      ctx.moveTo(a.x * scale, a.y * scale);
      ctx.lineTo(b.x * scale, b.y * scale);
      ctx.stroke();
    }
  }
}

/**
 * Captures a signature with a finger, a stylus or a mouse (manual §9).
 *
 * Pointer events give one code path for all three. Strokes are kept as
 * points, not pixels, so the pad can be resized or rotated without losing
 * them, can undo, and can export a normalised image. The canvas is sized
 * from its layout box (a ResizeObserver), not getBoundingClientRect, which a
 * dialog's opening zoom animation would skew.
 */
export function SignaturePad({
  value,
  onChange,
  label,
  hint,
}: {
  value: string | null;
  onChange: (dataUrl: string | null, meta?: { method: SignatureMethod }) => void;
  /** Whose signature this is; defaults to the customer's (the field flow). */
  label?: string;
  /** What to do with the empty pad; defaults to asking the customer. */
  hint?: string;
}) {
  const t = useTranslations("field.signature");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const active = useRef<Stroke | null>(null);
  const size = useRef({ w: 0, h: 0 });
  const [count, setCount] = useState(value ? 1 : 0);
  const [tooShort, setTooShort] = useState(false);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // On screen the ink follows the theme so it is visible in dark mode; the
    // export below always uses the fixed dark ink.
    paint(ctx, strokes.current, ratio, getComputedStyle(canvas).color);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const w = canvas.offsetWidth;
      const h = canvas.offsetHeight;
      if (!w || !h) return;
      const prev = size.current;
      // Keep the signature proportionate when the pad changes width (a phone
      // rotated mid-signature).
      if (prev.w && prev.w !== w) {
        const k = w / prev.w;
        for (const s of strokes.current)
          for (const pt of s.points) {
            pt.x *= k;
            pt.y *= k;
          }
      }
      size.current = { w, h };
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      redraw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [redraw]);

  // Cleared from outside (the form was reset).
  useEffect(() => {
    if (value === null && strokes.current.length && !active.current) {
      strokes.current = [];
      setCount(0);
      redraw();
    }
  }, [value, redraw]);

  const pointFrom = (e: { clientX: number; clientY: number; pressure: number }, canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    // Scale from the (possibly animating) visual box back to layout pixels.
    const kx = rect.width ? canvas.offsetWidth / rect.width : 1;
    const ky = rect.height ? canvas.offsetHeight / rect.height : 1;
    return { x: (e.clientX - rect.left) * kx, y: (e.clientY - rect.top) * ky, p: e.pressure || 0.5 };
  };

  const exportImage = (type: string) => {
    const length = pathLength(strokes.current);
    if (length < MIN_INK) {
      setTooShort(strokes.current.length > 0);
      onChange(null);
      return;
    }
    setTooShort(false);
    const { w, h } = size.current;
    const off = document.createElement("canvas");
    off.width = EXPORT_W;
    off.height = EXPORT_H;
    const ctx = off.getContext("2d");
    if (!ctx || !w || !h) return;
    const scale = Math.min(EXPORT_W / w, EXPORT_H / h);
    ctx.translate((EXPORT_W - w * scale) / 2, (EXPORT_H - h * scale) / 2);
    paint(ctx, strokes.current, scale, INK);
    onChange(off.toDataURL("image/png"), { method: methodOf(type) });
  };

  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const stroke = { points: [pointFrom(e, e.currentTarget)], type: e.pointerType };
    active.current = stroke;
    strokes.current.push(stroke);
    redraw();
  };

  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = active.current;
    if (!stroke) return;
    // Coalesced events keep a fast stroke smooth instead of a polygon.
    const native = e.nativeEvent as PointerEvent;
    const events = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [native]) stroke.points.push(pointFrom(ev, e.currentTarget));
    redraw();
  };

  const end = () => {
    const stroke = active.current;
    if (!stroke) return;
    active.current = null;
    setCount(strokes.current.length);
    exportImage(stroke.type);
  };

  const undo = () => {
    const last = strokes.current.pop();
    setCount(strokes.current.length);
    redraw();
    if (strokes.current.length) exportImage(last?.type ?? "mouse");
    else {
      setTooShort(false);
      onChange(null);
    }
  };

  const clear = () => {
    strokes.current = [];
    setCount(0);
    setTooShort(false);
    redraw();
    onChange(null);
  };

  return (
    <div className="grid gap-2">
      {/* Always a light panel with dark ink, like the paper it stands in for. */}
      <canvas
        ref={canvasRef}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        // touch-none stops the browser scrolling the page while signing.
        className="h-40 w-full touch-none rounded-md border border-dashed bg-white text-gray-900"
        aria-label={label ?? t("label")}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={tooShort ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {tooShort ? t("tooShort") : value ? t("captured") : (hint ?? t("hint"))}
        </p>
        <div className="flex gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={undo} disabled={!count}>
            <Undo2 className="size-4" />
            {t("undo")}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={clear} disabled={!count}>
            <Eraser className="size-4" />
            {t("clear")}
          </Button>
        </div>
      </div>
    </div>
  );
}
