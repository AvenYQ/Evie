import { useEffect, useRef, useState } from "react";
import { bayerThreshold, sampleOrganicDitherField } from "./ditherCells";
import "./evie-dither-media.css";

const WAIT_SHOW_DELAY_MS = 160;
const WAIT_FRAME_INTERVAL_MS = 42;
const WAIT_CELL_PX = 4;
const REVEAL_DURATION_MS = 340;
const REVEAL_STAGES_PX = [10, 6, 3] as const;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function isDarkContext(node: HTMLElement): boolean {
  return Boolean(
    node.closest(".dark") || node.ownerDocument.documentElement.classList.contains("dark"),
  );
}

/**
 * Lightweight 2D Canvas 8x8 Bayer dot-matrix waiting surface for images still loading.
 * Delays 160ms so cached images never flash, pauses offscreen, and uses zero WebGL contexts.
 */
export function EvieDitherWaitingSurface({
  staticOnly = false,
}: {
  /** Renders a calm single-frame Bayer mosaic (used for unavailable/failed media slots). */
  readonly staticOnly?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [delayedArmed, setDelayedArmed] = useState(false);
  const armed = staticOnly || delayedArmed;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- delays the live waiting canvas by 160ms so fast cached images never flash
  useEffect(() => {
    if (staticOnly) return undefined;
    const timer = window.setTimeout(() => setDelayedArmed(true), WAIT_SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [staticOnly]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives an offscreen-paused 2D canvas Bayer wave while an image loads
  useEffect(() => {
    if (!armed) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    let rafId: number | null = null;
    let visible = true;
    let lastDrawAt = 0;
    const reduced = staticOnly || prefersReducedMotion();

    const paint = (phase: number) => {
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(1, Math.round(rect.width));
      const cssH = Math.max(1, Math.round(rect.height));
      const cols = Math.max(1, Math.ceil(cssW / WAIT_CELL_PX));
      const rows = Math.max(1, Math.ceil(cssH / WAIT_CELL_PX));
      if (canvas.width !== cols || canvas.height !== rows) {
        canvas.width = cols;
        canvas.height = rows;
      }

      const dark = isDarkContext(canvas);
      const imgData = ctx.createImageData(cols, rows);
      const data = imgData.data;
      const baseRgb = dark ? 236 : 24;
      const bgR = dark ? 18 : 244;
      const bgG = dark ? 19 : 244;
      const bgB = dark ? 22 : 246;

      for (let y = 0; y < rows; y += 1) {
        for (let x = 0; x < cols; x += 1) {
          const offset = (y * cols + x) * 4;
          const field = staticOnly ? 0.36 : sampleOrganicDitherField(x, y, phase);
          const threshold = bayerThreshold(x, y);
          const lit = field > threshold;
          const alpha = lit ? (dark ? 0.17 : 0.12) : dark ? 0.04 : 0.03;
          data[offset] = Math.round(bgR + (baseRgb - bgR) * alpha);
          data[offset + 1] = Math.round(bgG + (baseRgb - bgG) * alpha);
          data[offset + 2] = Math.round(bgB + (baseRgb - bgB) * alpha);
          data[offset + 3] = 255;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    };

    paint(0);
    if (reduced) return undefined;

    const step = (now: number) => {
      rafId = null;
      if (!visible) return;
      if (now - lastDrawAt >= WAIT_FRAME_INTERVAL_MS) {
        lastDrawAt = now;
        paint(now * 0.0014);
      }
      rafId = window.requestAnimationFrame(step);
    };

    const observer =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const nextVisible = entries.some((entry) => entry.isIntersecting);
            visible = nextVisible;
            if (visible && rafId === null) {
              rafId = window.requestAnimationFrame(step);
            }
          })
        : null;
    observer?.observe(canvas);
    rafId = window.requestAnimationFrame(step);

    return () => {
      observer?.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [armed, staticOnly]);

  if (!armed) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-evie-dither-canvas=""
      data-evie-dither-wait={staticOnly ? "still" : "live"}
    />
  );
}

/**
 * Plays a 340ms multi-stage 8x8 Bayer progressive reveal over a freshly loaded image,
 * unmounting itself cleanly on completion (cross-origin images degrade to monochrome Bayer dissolve).
 */
export function EvieDitherImageReveal({
  image,
  onDone,
}: {
  readonly image: HTMLImageElement;
  readonly onDone: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs a bounded 340ms one-shot Bayer pixel-reveal animation on fresh image arrival
  useEffect(() => {
    if (prefersReducedMotion()) {
      onDone();
      return undefined;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      onDone();
      return undefined;
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      onDone();
      return undefined;
    }

    const rect = image.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || image.naturalWidth));
    const cssH = Math.max(1, Math.round(rect.height || image.naturalHeight));
    const dark = isDarkContext(canvas);
    const veilRgb = dark ? 18 : 245;

    let rafId: number | null = null;
    let startedAt: number | null = null;
    let canSampleImage = true;

    const sampleStage = (cellPx: number, progress: number) => {
      const cols = Math.max(1, Math.ceil(cssW / cellPx));
      const rows = Math.max(1, Math.ceil(cssH / cellPx));
      if (canvas.width !== cols || canvas.height !== rows) {
        canvas.width = cols;
        canvas.height = rows;
      }

      if (canSampleImage) {
        try {
          ctx.clearRect(0, 0, cols, rows);
          ctx.drawImage(image, 0, 0, cols, rows);
          const pixels = ctx.getImageData(0, 0, cols, rows);
          const data = pixels.data;
          const revealCut = progress * 1.18;
          for (let y = 0; y < rows; y += 1) {
            for (let x = 0; x < cols; x += 1) {
              const offset = (y * cols + x) * 4;
              if (bayerThreshold(x, y) < revealCut) {
                data[offset + 3] = 0;
              } else {
                data[offset + 3] = Math.round(255 * Math.max(0, 1 - progress * 0.55));
              }
            }
          }
          ctx.putImageData(pixels, 0, 0);
          return;
        } catch {
          canSampleImage = false;
        }
      }

      const fallback = ctx.createImageData(cols, rows);
      const data = fallback.data;
      const revealCut = progress * 1.15;
      for (let y = 0; y < rows; y += 1) {
        for (let x = 0; x < cols; x += 1) {
          const offset = (y * cols + x) * 4;
          const hidden = bayerThreshold(x, y) >= revealCut;
          data[offset] = veilRgb;
          data[offset + 1] = veilRgb;
          data[offset + 2] = veilRgb;
          data[offset + 3] = hidden ? Math.round(235 * (1 - progress * 0.35)) : 0;
        }
      }
      ctx.putImageData(fallback, 0, 0);
    };

    const tick = (now: number) => {
      if (startedAt === null) startedAt = now;
      const raw = Math.min(1, (now - startedAt) / REVEAL_DURATION_MS);
      const eased = 1 - (1 - raw) ** 2.2;
      const stageIndex = Math.min(
        REVEAL_STAGES_PX.length - 1,
        Math.floor(eased * REVEAL_STAGES_PX.length),
      );
      sampleStage(REVEAL_STAGES_PX[stageIndex]!, eased);

      if (raw >= 1) {
        onDone();
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [image, onDone]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-evie-dither-canvas=""
      data-evie-dither-reveal="active"
    />
  );
}
