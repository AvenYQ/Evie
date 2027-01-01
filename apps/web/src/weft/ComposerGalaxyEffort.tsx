import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import { useGT, useMessages } from "gt-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { ComposerControl, type ComposerControlSize } from "../components/chat/ComposerControl";
import { EffortGlyph } from "../components/chat/EffortGlyph";
import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  ULTRATHINK_IN_BODY_NOTE,
  useTraitsSelection,
} from "../components/chat/TraitsPicker";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "~/lib/utils";
import { useIsEvieTheme } from "./useIsEvieTheme";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;

const TRACK_W = 208;
const EMBEDDED_TRACK_W = 236;
const TRACK_H = 20;
const PAD_X = 11;
const OVER_H = 132;
const OVER_OX = 52;
const OVER_OY = 52;
const MOVE_DURATION_MS = 500;
const GALAXY_IN_MS = 160;
const GALAXY_OUT_MS = 250;
const TRACK_IN_MS = 50;
const BURST_DURATION_MS = 650;
const FLASH_DURATION_MS = 550;

const GALAXY_PIXEL_COLORS = [
  "#f472b6",
  "#c084fc",
  "#a78bfa",
  "#818cf8",
  "#67e8f9",
  "#7dd3fc",
  "#f5f3ff",
  "#e9d5ff",
] as const;

const GALAXY_BURST_COLORS = ["#5b3cf0", "#67e8f9", "#ffffff", "#f472b6", "#a78bfa"] as const;
const GALAXY_RAY_COLORS = ["#5fb4bd", "#9a9aac", "#b3a8f0"] as const;

const SHAKE_FRAMES: ReadonlyArray<readonly [number, number]> = [
  [0.75, 1.0],
  [-0.78, 0.3],
  [0.9, -1.03],
  [0.4, 0.37],
  [0.25, 0],
  [0.15, -0.2],
  [0.15, 0.32],
  [-0.5, -0.22],
  [-0.22, 0],
  [0.15, -0.25],
  [-0.3, 0.35],
  [-0.22, -0.15],
  [-0.15, -0.08],
  [-0.05, -0.02],
];

function createCubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const sampleX = (t: number) =>
    3 * x1 * t * (1 - t) * (1 - t) + 3 * x2 * t * t * (1 - t) + t * t * t;
  const sampleY = (t: number) =>
    3 * y1 * t * (1 - t) * (1 - t) + 3 * y2 * t * t * (1 - t) + t * t * t;
  const derivX = (t: number) =>
    3 * x1 * (1 - t) * (1 - 3 * t) + 3 * x2 * t * (2 - 3 * t) + 3 * t * t;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i += 1) {
      const err = sampleX(t) - x;
      const d = derivX(t);
      if (Math.abs(err) < 1e-6 || Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    return sampleY(Math.max(0, Math.min(1, t)));
  };
}

const moveEase = createCubicBezier(0.19, 1, 0.22, 1);
const backOut = createCubicBezier(0.34, 1.56, 0.64, 1);

function smoothstep(lo: number, hi: number, x: number): number {
  const k = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return k * k * (3 - 2 * k);
}

function hash3(a: number, b: number, c: number): number {
  let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h & 0xffffff) / 0xffffff;
}

function twinkle(a: number, b: number, t: number): number {
  const period = 0.7 + 1.1 * hash3(a, b, 1);
  const phase = hash3(a, b, 2);
  const k = (((t / period + phase) % 1) + 1) % 1;
  const on = 0.35 + 0.4 * hash3(a, b, 3);
  if (k > on) return 0;
  return Math.sin((k / on) * Math.PI);
}

function shimmer(a: number, b: number, t: number): number {
  const period = 0.5 + hash3(a, b, 1);
  return 0.5 + 0.5 * Math.sin(Math.PI * 2 * (t / period + hash3(a, b, 2)));
}

const GLOW_SPRITE_CACHE = new Map<string, HTMLCanvasElement>();

function drawGaussianGlow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  hex: string,
  alpha: number,
) {
  if (alpha <= 0.008 || r <= 1 || typeof document === "undefined") return;
  let sprite = GLOW_SPRITE_CACHE.get(hex);
  if (!sprite) {
    const n = 96;
    sprite = document.createElement("canvas");
    sprite.width = n;
    sprite.height = n;
    const sg = sprite.getContext("2d");
    if (!sg) return;
    const img = sg.createImageData(n, n);
    const rr = Number.parseInt(hex.slice(1, 3), 16);
    const gg = Number.parseInt(hex.slice(3, 5), 16);
    const bb = Number.parseInt(hex.slice(5, 7), 16);
    for (let y = 0; y < n; y += 1) {
      for (let x = 0; x < n; x += 1) {
        const dx = ((x + 0.5) / n) * 2 - 1;
        const dy = ((y + 0.5) / n) * 2 - 1;
        const d2 = dx * dx + dy * dy;
        const v = Math.exp(-d2 * 4.5) * Math.max(0, 1 - d2);
        const idx = (y * n + x) * 4;
        img.data[idx] = rr;
        img.data[idx + 1] = gg;
        img.data[idx + 2] = bb;
        img.data[idx + 3] = Math.round(v * 255);
      }
    }
    sg.putImageData(img, 0, 0);
    GLOW_SPRITE_CACHE.set(hex, sprite);
  }
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite, cx - r, cy - r, r * 2, r * 2);
  ctx.restore();
}

interface BrainPathsCache {
  readonly fills: ReadonlyArray<Path2D>;
  readonly strokes: ReadonlyArray<Path2D>;
}

let cachedBrainPaths: BrainPathsCache | null = null;
function getBrainPaths(): BrainPathsCache | null {
  if (typeof Path2D === "undefined") return null;
  if (cachedBrainPaths) return cachedBrainPaths;
  const leftHemi = new Path2D(
    "M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z",
  );
  const rightHemi = new Path2D(
    "M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z",
  );
  cachedBrainPaths = {
    fills: [leftHemi, rightHemi],
    strokes: [
      leftHemi,
      rightHemi,
      new Path2D("M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"),
      new Path2D("M17.599 6.5a3 3 0 0 0 .399-1.375"),
      new Path2D("M6.003 5.125A3 3 0 0 0 6.401 6.5"),
      new Path2D("M3.477 10.896a4 4 0 0 1 .585-.396"),
      new Path2D("M19.938 10.5a4 4 0 0 1 .585.396"),
      new Path2D("M6 18a4 4 0 0 1-1.967-.516"),
      new Path2D("M19.967 17.484A4 4 0 0 1 18 18"),
    ],
  };
  return cachedBrainPaths;
}

function drawBrain(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  galaxyBlend: number,
) {
  const paths = getBrainPaths();
  if (!paths) return;
  const scale = size / 24;
  if (galaxyBlend < 1) {
    ctx.save();
    ctx.translate(cx - 12 * scale, cy - 12 * scale);
    ctx.scale(scale, scale);
    ctx.globalAlpha = 1 - galaxyBlend;
    ctx.fillStyle = "#fd92ba";
    for (const p of paths.fills) ctx.fill(p);
    ctx.strokeStyle = "#611836";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const p of paths.strokes) ctx.stroke(p);
    ctx.restore();
  }
  if (galaxyBlend > 0) {
    ctx.save();
    ctx.translate(cx - 12 * scale, cy - 12 * scale);
    ctx.scale(scale, scale);
    ctx.globalAlpha = galaxyBlend;
    const grad = ctx.createLinearGradient(0, 0, 24, 24);
    grad.addColorStop(0, "#8b91fd");
    grad.addColorStop(1, "#b781f3");
    ctx.fillStyle = grad;
    for (const p of paths.fills) ctx.fill(p);
    ctx.strokeStyle = "#22137c";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const p of paths.strokes) ctx.stroke(p);
    ctx.restore();
  }
}

function TriggerBrainIcon({ isPeak }: { readonly isPeak: boolean }) {
  const gradId = isPeak ? "evie-galaxy-trigger-grad" : undefined;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      data-evie-galaxy-brain={isPeak ? "peak" : "normal"}
      className={cn(
        "size-3.5 shrink-0 overflow-visible transition-[transform,filter] duration-200 ease-out motion-reduce:transition-none",
        isPeak && "scale-[1.06]",
      )}
    >
      {isPeak ? (
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
            <stop offset="0%" style={{ stopColor: "var(--evie-galaxy-brain-stop-1)" }} />
            <stop offset="100%" style={{ stopColor: "var(--evie-galaxy-brain-stop-2)" }} />
          </linearGradient>
        </defs>
      ) : null}
      <path
        d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"
        fill={isPeak ? `url(#${gradId})` : "#fd92ba"}
        stroke={isPeak ? "#22137c" : "#611836"}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"
        fill={isPeak ? `url(#${gradId})` : "#fd92ba"}
        stroke={isPeak ? "#22137c" : "#611836"}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4M17.599 6.5a3 3 0 0 0 .399-1.375M6.003 5.125A3 3 0 0 0 6.401 6.5M3.477 10.896a4 4 0 0 1 .585-.396M19.938 10.5a4 4 0 0 1 .585.396M6 18a4 4 0 0 1-1.967-.516M19.967 17.484A4 4 0 0 1 18 18"
        fill="none"
        stroke={isPeak ? "#22137c" : "#611836"}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function findReasoningSelect(
  selectDescriptors: ReadonlyArray<SelectDescriptor>,
): SelectDescriptor | null {
  return (
    selectDescriptors.find(
      (descriptor) =>
        isReasoningControl(descriptor) && selectableProviderOptionChoices(descriptor).length >= 2,
    ) ?? null
  );
}

/** Whether the standalone Galaxy Brain single-track effort popover should render for this model. */
export function hasComposerGalaxyEffort(traits: TraitsSelectionInput | null): boolean {
  if (!traits) return false;
  const visibility = getTraitsSectionVisibility(traits);
  if (visibility.modelIsUnavailable) return false;
  return findReasoningSelect(visibility.selectDescriptors) !== null;
}

interface LabelGlyph {
  readonly id: string;
  readonly char: string;
  readonly delayMs: string;
}

function buildLabelGlyphs(label: string, seq: number): ReadonlyArray<LabelGlyph> {
  return Array.from(label, (rawChar, pos) => ({
    id: `${seq}-${pos}-${rawChar}`,
    char: rawChar === " " ? "\u00a0" : rawChar,
    delayMs: `${(pos * 14.5).toFixed(1)}ms`,
  }));
}

const ULTRATHINK_PROMPT_LABEL: string = ["Ultra", "think"].join("");
interface EffortChoice {
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
  readonly isDefault?: boolean | undefined;
}

function GalaxyBrainEffortCard({
  descriptorLabel,
  choices,
  activeIndex,
  recommendedIndex,
  locked,
  lockedNote,
  embedded = false,
  onSelectIndex,
}: {
  readonly descriptorLabel: string;
  readonly choices: ReadonlyArray<EffortChoice>;
  readonly activeIndex: number;
  readonly recommendedIndex: number;
  readonly locked: boolean;
  readonly lockedNote: string | null;
  readonly embedded?: boolean;
  readonly onSelectIndex: (index: number) => void;
}) {
  const gt = useGT();
  const trackW = embedded ? EMBEDDED_TRACK_W : TRACK_W;
  const overW = trackW + OVER_OX * 2;
  const maxIndex = Math.max(1, choices.length - 1);
  const currentChoice = choices[activeIndex] ?? choices[0]!;
  const isPeak = activeIndex === maxIndex;

  const cardWrapRef = useRef<HTMLDivElement | null>(null);
  const hitRef = useRef<HTMLDivElement | null>(null);
  const trackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const ticksCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [labelTransition, setLabelTransition] = useState<{
    readonly prevLabel: string | null;
    readonly prevPeak: boolean;
    readonly currentLabel: string;
    readonly currentPeak: boolean;
    readonly seq: number;
  }>({
    prevLabel: null,
    prevPeak: false,
    currentLabel: currentChoice.label,
    currentPeak: isPeak,
    seq: 0,
  });

  const animRef = useRef({
    level: activeIndex,
    fromPos: activeIndex,
    movedAt: 0,
    holding: false,
    heldPos: activeIndex,
    peakAt: isPeak ? -1 : 0,
    peakLeftAt: 0,
    pointerId: null as number | null,
  });

  // Sync external or click level changes into the animation clock & staggered blur-rise label.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives imperative 60fps canvas animation clock and cross-blur label transition when activeIndex changes
  useEffect(() => {
    const st = animRef.current;
    const now = performance.now();
    if (st.peakAt === -1) {
      st.peakAt = Math.max(1, now - 800);
    }
    if (st.level !== activeIndex) {
      const prevWasPeak = st.level === maxIndex;
      const nextIsPeak = activeIndex === maxIndex;
      if (!st.holding) {
        const elapsed = st.movedAt ? (now - st.movedAt) / MOVE_DURATION_MS : 1;
        st.fromPos =
          elapsed >= 1 ? st.level : st.fromPos + (st.level - st.fromPos) * moveEase(elapsed);
        st.movedAt = now;
      }
      if (nextIsPeak && !prevWasPeak) {
        st.peakAt = now;
        st.peakLeftAt = 0;
      } else if (!nextIsPeak && prevWasPeak) {
        st.peakLeftAt = now;
      }
      st.level = activeIndex;
      setLabelTransition((prev) => ({
        prevLabel: prev.currentLabel,
        prevPeak: prev.currentPeak,
        currentLabel: currentChoice.label,
        currentPeak: nextIsPeak,
        seq: prev.seq + 1,
      }));
    }
  }, [activeIndex, maxIndex, currentChoice.label]);

  // Single master 60fps canvas loop while the popover is mounted.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives real-time Canvas 2D pixel starfield, dotted rays, sparkles, burst, and 14-frame tremor while popover is open
  useEffect(() => {
    let rafId = 0;
    let disposed = false;
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderFrame = (now: number) => {
      if (disposed) return;
      const st = animRef.current;
      if (st.peakAt === -1) {
        st.peakAt = Math.max(1, now - 800);
      }
      const targetLevel = activeIndex;
      const trackCanvas = trackCanvasRef.current;
      const ticksCanvas = ticksCanvasRef.current;
      const overCanvas = overCanvasRef.current;
      const wrap = cardWrapRef.current;
      if (!trackCanvas || !ticksCanvas || !overCanvas) return;

      const bg = trackCanvas.getContext("2d");
      const tg = ticksCanvas.getContext("2d");
      const og = overCanvas.getContext("2d");
      if (!bg || !tg || !og) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const dark = document.documentElement.classList.contains("dark");

      let pos = targetLevel;
      if (st.holding) {
        pos = st.heldPos;
      } else if (!reducedMotion && st.movedAt > 0) {
        const k = (now - st.movedAt) / MOVE_DURATION_MS;
        pos =
          k >= 1 ? targetLevel : st.fromPos + (targetLevel - st.fromPos) * moveEase(Math.max(0, k));
      }

      let g = 0;
      if (reducedMotion) {
        g = targetLevel === maxIndex ? 1 : 0;
      } else if (st.peakAt > 0) {
        g =
          st.peakLeftAt > 0
            ? Math.max(0, 1 - (now - st.peakLeftAt) / GALAXY_OUT_MS)
            : Math.min(1, (now - st.peakAt) / GALAXY_IN_MS);
      }

      const gtTrack = reducedMotion
        ? g
        : st.peakAt > 0 && st.peakLeftAt === 0
          ? Math.min(1, (now - st.peakAt) / TRACK_IN_MS)
          : g;
      const secs = reducedMotion ? 0 : st.peakAt > 0 ? (now - st.peakAt) / 1000 : now / 1000;
      const norm = pos / maxIndex;
      const thumbX = PAD_X + norm * (trackW - PAD_X * 2);
      const fillEnd = Math.max(0, thumbX - 8);

      // 1. 14-frame organic sub-pixel card micro-tremor on entering Galaxy
      if (wrap) {
        let dx = 0;
        let dy = 0;
        if (!reducedMotion && st.peakAt > 0 && st.peakLeftAt === 0) {
          const f = ((now - st.peakAt) / 1000) * 60;
          const idx = Math.floor(f);
          if (f >= 0 && idx < SHAKE_FRAMES.length) {
            const a = SHAKE_FRAMES[idx]!;
            const b = idx + 1 < SHAKE_FRAMES.length ? SHAKE_FRAMES[idx + 1]! : ([0, 0] as const);
            const k = f - idx;
            dx = a[0] + (b[0] - a[0]) * k;
            dy = a[1] + (b[1] - a[1]) * k;
          }
        }
        wrap.style.transform =
          dx !== 0 || dy !== 0 ? `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)` : "";
      }

      // 2. Single-track base fill + 5-row 3x3px Galaxy cosmic pixel starfield
      const bw = Math.round(trackW * dpr);
      const bh = Math.round(TRACK_H * dpr);
      if (trackCanvas.width !== bw || trackCanvas.height !== bh) {
        trackCanvas.width = bw;
        trackCanvas.height = bh;
        ticksCanvas.width = bw;
        ticksCanvas.height = bh;
      }
      bg.save();
      bg.setTransform(dpr, 0, 0, dpr, 0, 0);
      bg.clearRect(0, 0, trackW, TRACK_H);

      if (fillEnd > 1) {
        const grad = bg.createLinearGradient(0, 0, trackW, 0);
        grad.addColorStop(0, "#9f5a7a");
        grad.addColorStop(1, "#6958a7");
        bg.fillStyle = grad;
        bg.fillRect(0, 0, fillEnd, TRACK_H);

        const veil = bg.createLinearGradient(0, 0, fillEnd, 0);
        veil.addColorStop(0, dark ? "rgba(38, 38, 38, 0.929)" : "rgba(236, 238, 242, 0.88)");
        veil.addColorStop(1, dark ? "rgba(38, 38, 38, 0)" : "rgba(236, 238, 242, 0)");
        bg.fillStyle = veil;
        bg.fillRect(0, 0, fillEnd, TRACK_H);
      }

      if (gtTrack > 0.005 && fillEnd > 2) {
        bg.save();
        bg.beginPath();
        bg.rect(0, 0, fillEnd, TRACK_H);
        bg.clip();
        const gGrad = bg.createLinearGradient(0, 0, fillEnd, 0);
        gGrad.addColorStop(0, `rgba(15, 10, 33, ${gtTrack.toFixed(3)})`);
        gGrad.addColorStop(1, `rgba(59, 42, 120, ${gtTrack.toFixed(3)})`);
        bg.fillStyle = gGrad;
        bg.fillRect(0, 0, fillEnd, TRACK_H);

        const pitch = 4;
        const cols = Math.floor((thumbX - 2) / pitch);
        for (let c = 0; c < cols; c += 1) {
          const x = 0.5 + c * pitch;
          const u = x / Math.max(1, thumbX);
          for (let r = 0; r < 5; r += 1) {
            if (hash3(c, r, 0) > 0.45 + u) continue;
            const bright = 0.12 + 0.88 * smoothstep(0.3, 0.95, u);
            const sh = reducedMotion ? 0.8 : 0.5 + 0.5 * shimmer(c, r, secs);
            const a = bright * sh * gtTrack;
            if (a < 0.03) continue;
            const col =
              GALAXY_PIXEL_COLORS[Math.floor(hash3(c, r, 4) * GALAXY_PIXEL_COLORS.length)]!;
            bg.globalAlpha = Math.min(1, a);
            bg.fillStyle = col;
            bg.beginPath();
            bg.roundRect(x, 0.5 + r * pitch, 3, 3, 0.8);
            bg.fill();
          }
        }
        bg.restore();
      }
      bg.restore();

      // 3. Detent dots + vertical Recommended tick bar
      tg.save();
      tg.setTransform(dpr, 0, 0, dpr, 0, 0);
      tg.clearRect(0, 0, trackW, TRACK_H);
      for (let i = 0; i < choices.length; i += 1) {
        const x = PAD_X + (i / maxIndex) * (trackW - PAD_X * 2);
        if (i === recommendedIndex) {
          tg.fillStyle = g > 0.45 ? "#c8c4dc" : dark ? "#5f5f5f" : "#8e929e";
          tg.beginPath();
          tg.roundRect(x - 1.5, TRACK_H / 2 - 5, 3, 10, 1.5);
          tg.fill();
        } else if (g < 0.98) {
          tg.globalAlpha = Math.max(0, 1 - g);
          tg.fillStyle = dark ? "#525252" : "#b4b6be";
          tg.beginPath();
          tg.arc(x, TRACK_H / 2, 1.5, 0, Math.PI * 2);
          tg.fill();
          tg.globalAlpha = 1;
        }
      }
      tg.restore();

      // 4. Overflow canvas: dotted rays, Gaussian glow, 24->32px Lucide Brain, sparkles, burst, flash
      const ow = Math.round(overW * dpr);
      const oh = Math.round(OVER_H * dpr);
      if (overCanvas.width !== ow || overCanvas.height !== oh) {
        overCanvas.width = ow;
        overCanvas.height = oh;
      }
      og.save();
      og.setTransform(dpr, 0, 0, dpr, 0, 0);
      og.clearRect(0, 0, overW, OVER_H);

      const bx = OVER_OX + thumbX;
      const by = OVER_OY + 14;
      const grow = 1 + (32 / 24 - 1) * (reducedMotion ? g : backOut(g));
      const iconSize = 24 * grow;

      if (g > 0.01) {
        const rayCount = 16;
        const fromR = 19;
        for (let i = 0; i < rayCount; i += 1) {
          const angle = ((i + 0.4 * hash3(i, 0, 5)) * Math.PI * 2) / rayCount;
          const length = 10 + 26 * hash3(i, 0, 6) * hash3(i, 0, 12);
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          for (let d = fromR; d < fromR + length; d += 2) {
            const k = (d - fromR) / length;
            const lit = reducedMotion ? 0.75 : 0.4 + 0.6 * twinkle(i, Math.floor(d), secs * 1.6);
            const a = (1 - k) * 0.65 * lit * g;
            if (a < 0.03) continue;
            og.globalAlpha = a;
            og.fillStyle =
              GALAXY_RAY_COLORS[Math.floor(hash3(i, Math.floor(d), 7) * GALAXY_RAY_COLORS.length)]!;
            og.fillRect(bx + d * cos - 0.5, by + d * sin - 0.5, 1, 1);
          }
        }
        og.globalAlpha = 1;
        drawGaussianGlow(og, bx, by, 34, "#7c74ff", 0.4 * g);
      }

      drawBrain(og, bx, by, iconSize, g);

      if (g > 0.02 && !reducedMotion) {
        for (let i = 0; i < 10; i += 1) {
          const sx = bx - 10 + 20 * hash3(i, 2, 10);
          const sy = by - 9 + 18 * hash3(i, 2, 11);
          const a = twinkle(i, 99, secs * 1.3) * g;
          if (a < 0.05) continue;
          og.globalAlpha = a;
          og.fillStyle = i % 3 === 0 ? "#7dd3fc" : "#ffffff";
          og.fillRect(sx - 0.75, sy - 0.75, 1.5, 1.5);
        }
        og.globalAlpha = 1;
      }

      if (!reducedMotion && st.peakAt > 0 && st.peakLeftAt === 0) {
        const since = now - st.peakAt;
        const bk = since / BURST_DURATION_MS;
        if (bk > 0 && bk < 1) {
          const e = 1 - Math.pow(1 - bk, 3);
          for (let i = 0; i < 28; i += 1) {
            const angle = ((i + 0.3 * hash3(i, 1, 8)) * Math.PI * 2) / 28;
            const r = 11 + (6 + 12 * hash3(i, 1, 9)) * e;
            og.globalAlpha = Math.max(0, 1 - bk * bk);
            og.fillStyle = GALAXY_BURST_COLORS[i % GALAXY_BURST_COLORS.length]!;
            const px = bx + r * Math.cos(angle) * 1.05;
            const py = by + r * Math.sin(angle) * 0.95;
            og.fillRect(px - 1, py - 1, 2, 2);
          }
          og.globalAlpha = 1;
        }
        const fk = since / FLASH_DURATION_MS;
        if (fk > 0 && fk < 1) {
          drawGaussianGlow(og, bx, by, 44, "#f4f2ff", 0.58 * Math.pow(1 - fk, 1.6));
        }
      }
      og.restore();

      const stillMoving =
        !reducedMotion &&
        (st.holding ||
          g > 0.005 ||
          (st.movedAt > 0 && now - st.movedAt < MOVE_DURATION_MS + 32) ||
          (st.peakLeftAt > 0 && now - st.peakLeftAt < GALAXY_OUT_MS + 32));
      if (stillMoving) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      disposed = true;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [choices.length, maxIndex, recommendedIndex, activeIndex, trackW, overW]);

  const posFromClientX = (clientX: number): number => {
    const hit = hitRef.current;
    if (!hit) return animRef.current.level;
    const rect = hit.getBoundingClientRect();
    const u = Math.max(
      0,
      Math.min(1, (clientX - rect.left - PAD_X) / Math.max(1, trackW - PAD_X * 2)),
    );
    return u * maxIndex;
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (locked || event.button !== 0) return;
    event.preventDefault();
    const st = animRef.current;
    st.pointerId = event.pointerId;
    st.holding = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    st.heldPos = posFromClientX(event.clientX);
    const snapped = Math.round(st.heldPos);
    if (snapped !== st.level) {
      onSelectIndex(snapped);
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const st = animRef.current;
    if (locked || st.pointerId !== event.pointerId) return;
    st.heldPos = posFromClientX(event.clientX);
    const snapped = Math.round(st.heldPos);
    if (snapped !== st.level) {
      onSelectIndex(snapped);
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const st = animRef.current;
    if (st.pointerId !== event.pointerId) return;
    st.pointerId = null;
    st.holding = false;
    st.fromPos = st.heldPos;
    st.movedAt = performance.now();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (locked) return;
    let next: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      next = Math.max(0, activeIndex - 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      next = Math.min(maxIndex, activeIndex + 1);
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = maxIndex;
    }
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (next !== activeIndex) onSelectIndex(next);
  };

  const recLeftPx = PAD_X + (recommendedIndex / maxIndex) * (trackW - PAD_X * 2);
  const labelGlyphs =
    labelTransition.seq === 0
      ? null
      : buildLabelGlyphs(labelTransition.currentLabel, labelTransition.seq);

  return (
    <div
      ref={cardWrapRef}
      data-evie-galaxy-inline={embedded ? "true" : undefined}
      className={cn("will-change-transform", embedded && "mx-auto")}
      style={embedded ? { width: trackW } : undefined}
    >
      <div
        data-testid="composer-galaxy-effort-card"
        data-galaxy-peak={isPeak ? "true" : "false"}
        data-galaxy-embedded={embedded ? "true" : undefined}
        className={cn(
          "relative flex select-none flex-col text-popover-foreground",
          embedded
            ? "w-full py-0.5"
            : "h-[134px] w-[236px] border border-border bg-popover px-3.25 py-2.75",
        )}
      >
        <div className="flex h-5 items-center justify-between">
          <div data-evie-galaxy-title="" className="flex items-center gap-1.5 leading-4">
            <span className="font-normal text-muted-foreground">
              {embedded ? gt`Thinking effort` : descriptorLabel}
            </span>
            {embedded ? (
              <span aria-hidden="true" className="text-muted-foreground/45">
                ·
              </span>
            ) : null}
            <span className="relative inline-flex h-4 min-w-[72px] items-center">
              {labelTransition.prevLabel !== null ? (
                <span
                  key={`old-${labelTransition.seq}`}
                  aria-hidden="true"
                  data-evie-galaxy-word="out"
                  data-evie-galaxy-peak-label={labelTransition.prevPeak ? "true" : undefined}
                  className={cn(
                    "pointer-events-none absolute top-0 left-0 inline-flex h-4 items-center whitespace-nowrap font-medium",
                    !labelTransition.prevPeak && "text-foreground",
                  )}
                >
                  {labelTransition.prevLabel}
                </span>
              ) : null}
              <span
                key={`cur-${labelTransition.seq}`}
                data-testid="composer-galaxy-effort-value"
                data-evie-galaxy-peak-label={labelTransition.currentPeak ? "true" : undefined}
                className={cn(
                  "pointer-events-none absolute top-0 left-0 inline-flex h-4 items-center whitespace-nowrap font-medium",
                  !labelTransition.currentPeak && "text-foreground",
                )}
              >
                {labelGlyphs === null
                  ? labelTransition.currentLabel
                  : labelGlyphs.map((glyph) => (
                      <span
                        key={glyph.id}
                        data-evie-galaxy-char="in"
                        className="inline-block"
                        style={{ animationDelay: glyph.delayMs }}
                      >
                        {glyph.char}
                      </span>
                    ))}
              </span>
            </span>
          </div>

          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={gt`About reasoning effort`}
                  className="grid size-[15px] cursor-pointer place-items-center rounded-full border border-muted-foreground/60 text-3xs font-semibold text-muted-foreground/80 outline-none transition-colors hover:border-foreground/70 hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
            >
              ?
            </TooltipTrigger>
            <TooltipPopup side="top" className="max-w-52">
              {lockedNote ??
                currentChoice.description ??
                gt`Drag left for faster responses or right for deeper reasoning.`}
            </TooltipPopup>
          </Tooltip>
        </div>

        <div
          data-evie-galaxy-meta=""
          className={cn(
            "flex items-center justify-between leading-none text-muted-foreground",
            embedded ? "mt-3" : "mt-5",
          )}
        >
          <span>{gt`Faster`}</span>
          <span>{gt`Smarter`}</span>
        </div>

        <div
          ref={hitRef}
          role="slider"
          tabIndex={locked ? -1 : 0}
          aria-label={descriptorLabel}
          aria-valuemin={0}
          aria-valuemax={maxIndex}
          aria-valuenow={activeIndex}
          aria-valuetext={currentChoice.label}
          aria-disabled={locked || undefined}
          data-effort-row={embedded ? true : undefined}
          data-testid="composer-galaxy-effort-slider"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={handleKeyDown}
          className={cn(
            "relative mt-2 flex h-7 touch-none items-center outline-none focus-visible:rounded-md focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            locked ? "cursor-not-allowed opacity-60" : "cursor-pointer",
          )}
        >
          <div
            data-evie-galaxy-track=""
            style={{ width: trackW, height: TRACK_H }}
            className="relative overflow-hidden"
          >
            <canvas
              ref={trackCanvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 block size-full"
            />
            <canvas
              ref={ticksCanvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-1 block size-full"
            />
          </div>
          <canvas
            ref={overCanvasRef}
            aria-hidden="true"
            style={{ width: overW, height: OVER_H, top: -OVER_OY, left: -OVER_OX }}
            className="pointer-events-none absolute z-2"
          />
        </div>

        <div className="relative mt-1.5 h-[15px]">
          <span
            data-evie-galaxy-meta=""
            style={{ left: `${recLeftPx.toFixed(1)}px` }}
            className="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap leading-none text-muted-foreground"
          >
            {gt`Recommended`}
          </span>
        </div>
      </div>
    </div>
  );
}

function useGalaxyEffortState(traitsInput: TraitsSelectionInput) {
  const traits = useTraitsSelection(traitsInput);
  const descriptor = traits.modelIsUnavailable
    ? null
    : findReasoningSelect(traits.selectDescriptors);

  if (!descriptor) return null;

  const choices = selectableProviderOptionChoices(descriptor);
  if (choices.length < 2) return null;

  const currentValue = traits.selectValue(descriptor);
  const rawIndex = choices.findIndex((option) => option.id === currentValue);
  const defaultIndex = choices.findIndex((option) => option.isDefault);
  const activeIndex = rawIndex >= 0 ? rawIndex : defaultIndex >= 0 ? defaultIndex : 0;
  const recommendedIndex = defaultIndex >= 0 ? defaultIndex : Math.min(1, choices.length - 1);
  const currentChoice = choices[activeIndex] ?? choices[0]!;
  const isPeak = activeIndex === choices.length - 1;
  const locked =
    descriptor.id === traits.primarySelectDescriptor?.id && traits.ultrathinkInBodyText;

  return {
    traits,
    descriptor,
    choices,
    currentValue,
    activeIndex,
    recommendedIndex,
    currentChoice,
    isPeak,
    locked,
  };
}

const OFF_EFFORT_IDS: ReadonlySet<string> = new Set(["off", "none"]);

function resolveT3SignalBars(
  choices: ReadonlyArray<EffortChoice>,
  activeIndex: number,
  locked: boolean,
): { readonly count: number; readonly filled: number } {
  const startsAtOff = choices.length > 1 && OFF_EFFORT_IDS.has(choices[0]!.id);
  const levelCount = startsAtOff ? choices.length - 1 : choices.length;
  const count = Math.max(2, Math.min(5, levelCount));
  if (locked) return { count, filled: count };
  if (startsAtOff && activeIndex === 0) return { count, filled: 0 };
  const stepIndex = startsAtOff ? activeIndex - 1 : activeIndex;
  if (levelCount <= 5) {
    return { count, filled: Math.max(1, Math.min(count, stepIndex + 1)) };
  }
  const ratio = levelCount <= 1 ? 1 : stepIndex / (levelCount - 1);
  return {
    count,
    filled: Math.max(1, Math.min(count, Math.round(1 + ratio * (count - 1)))),
  };
}

function T3SegmentedEffortCard({
  descriptorLabel,
  choices,
  activeIndex,
  locked,
  lockedNote,
  embedded = false,
  onSelectIndex,
}: {
  readonly descriptorLabel: string;
  readonly choices: ReadonlyArray<EffortChoice>;
  readonly activeIndex: number;
  readonly locked: boolean;
  readonly lockedNote: string | null;
  readonly embedded?: boolean;
  readonly onSelectIndex: (index: number) => void;
}) {
  const gt = useGT();
  const currentChoice = choices[activeIndex] ?? choices[0]!;
  // Keep <= 4 levels on one crisp row; wrap 5-6 into 3 cols and 7+ into 4 cols so 360px popovers stay flush and never truncate labels.
  const columns = choices.length <= 4 ? choices.length : choices.length <= 6 ? 3 : 4;

  const handleOptionKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (locked) return;
    let next: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = Math.max(0, index - 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = Math.min(choices.length - 1, index + 1);
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = choices.length - 1;
    }
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (next !== activeIndex) {
      onSelectIndex(next);
    }
    const buttons = event.currentTarget
      .closest("[data-t3-effort-rail]")
      ?.querySelectorAll<HTMLButtonElement>("[data-t3-effort-option]:not(:disabled)");
    buttons?.[next]?.focus({ preventScroll: true });
  };

  return (
    <div
      data-testid="composer-t3-effort-card"
      data-t3-effort-embedded={embedded ? "true" : undefined}
      className={cn(
        "flex select-none flex-col gap-2 text-popover-foreground",
        embedded ? "w-full sm:max-w-[336px]" : "w-64 p-3",
      )}
    >
      <div className="flex items-center justify-between gap-2 text-xs leading-4">
        <span className="font-normal text-muted-foreground">
          {embedded ? gt`Thinking effort` : descriptorLabel}
        </span>
        <span data-testid="composer-t3-effort-value" className="font-medium text-foreground">
          {locked ? ULTRATHINK_PROMPT_LABEL : currentChoice.label}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label={descriptorLabel}
        data-t3-effort-rail=""
        data-t3-effort-columns={columns}
        data-testid="composer-t3-effort-segmented"
        className="grid gap-0.5"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {choices.map((choice, index) => {
          const selected = index === activeIndex;
          const button = (
            <button
              key={choice.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={locked}
              tabIndex={selected ? 0 : -1}
              data-t3-effort-option=""
              data-effort-row={embedded ? true : undefined}
              data-effort-level={choice.label}
              onClick={() => {
                if (!locked && index !== activeIndex) {
                  onSelectIndex(index);
                }
              }}
              onKeyDown={(event) => handleOptionKeyDown(event, index)}
              className="flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1 px-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55"
            >
              <span className="truncate">{choice.label}</span>
            </button>
          );

          if (!choice.description) return button;
          return (
            <Tooltip key={choice.id}>
              <TooltipTrigger render={button} />
              <TooltipPopup side="top" className="max-w-52">
                {choice.description}
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>

      {locked && lockedNote ? (
        <div className="text-2xs leading-snug text-muted-foreground">{lockedNote}</div>
      ) : null}
    </div>
  );
}

/**
 * Inline effort indicator rendered inside the unified model picker trigger:
 * - Evie theme only: playful sparkling Galaxy Brain icon + level label.
 * - All other themes (T3 default, evie-craft, dune-*, etc.): crisp rising signal bars (`EffortGlyph`).
 */
export function ComposerGalaxyEffortBadge({
  traits: traitsInput,
}: {
  readonly traits: TraitsSelectionInput | null;
}) {
  if (!traitsInput) return null;
  return <ComposerGalaxyEffortBadgeInner traits={traitsInput} />;
}

function ComposerGalaxyEffortBadgeInner({
  traits: traitsInput,
}: {
  readonly traits: TraitsSelectionInput;
}) {
  const isEvieTheme = useIsEvieTheme();
  const state = useGalaxyEffortState(traitsInput);
  if (!state) return null;

  if (!isEvieTheme) {
    const bars = resolveT3SignalBars(state.choices, state.activeIndex, state.locked);
    return (
      <span
        data-testid="composer-t3-effort-trigger"
        data-t3-effort-badge="true"
        className="ms-1.5 inline-flex shrink-0 items-center gap-1 text-muted-foreground transition-colors group-hover/model-trigger:text-foreground group-data-pressed/model-trigger:text-foreground group-data-popup-open/model-trigger:text-foreground"
      >
        <EffortGlyph count={bars.count} filled={bars.filled} size="xs" />
        <span data-composer-control-label className="max-w-20 truncate">
          {state.locked ? ULTRATHINK_PROMPT_LABEL : state.currentChoice.label}
        </span>
      </span>
    );
  }

  return (
    <span
      data-testid="composer-galaxy-effort-trigger"
      data-galaxy-peak={state.isPeak ? "true" : "false"}
      className={cn(
        "ms-1 inline-flex shrink-0 items-center gap-1 border-s border-border/65 ps-2 transition-colors",
        !state.isPeak &&
          "text-muted-foreground group-hover/model-trigger:text-foreground group-data-pressed/model-trigger:text-foreground group-data-popup-open/model-trigger:text-foreground",
      )}
    >
      <TriggerBrainIcon isPeak={state.isPeak} />
      <span data-composer-control-label className="max-w-20 truncate">
        {state.locked ? ULTRATHINK_PROMPT_LABEL : state.currentChoice.label}
      </span>
    </span>
  );
}

/**
 * Embedded effort selector rendered directly inside the unified model picker popover:
 * - Evie theme only: sparkling Galaxy Brain draggable slider.
 * - All other themes (T3 default, evie-craft, dune-*, etc.): restrained segmented level bar.
 */
export function ComposerGalaxyEffortInline({
  traits: traitsInput,
}: {
  readonly traits: TraitsSelectionInput | null;
}) {
  const messages = useMessages();
  if (!traitsInput) return null;
  return (
    <ComposerGalaxyEffortInlineInner
      traits={traitsInput}
      lockedNote={messages(ULTRATHINK_IN_BODY_NOTE)}
    />
  );
}

function ComposerGalaxyEffortInlineInner({
  traits: traitsInput,
  lockedNote,
}: {
  readonly traits: TraitsSelectionInput;
  readonly lockedNote: string;
}) {
  const isEvieTheme = useIsEvieTheme();
  const state = useGalaxyEffortState(traitsInput);
  if (!state) return null;

  const handleSelectIndex = (index: number) => {
    const target = state.choices[index];
    if (target && target.id !== state.currentValue) {
      state.traits.changeSelect(state.descriptor, target.id);
    }
  };

  if (!isEvieTheme) {
    return (
      <T3SegmentedEffortCard
        descriptorLabel={state.descriptor.label}
        choices={state.choices}
        activeIndex={state.activeIndex}
        locked={state.locked}
        lockedNote={state.locked ? lockedNote : null}
        embedded
        onSelectIndex={handleSelectIndex}
      />
    );
  }

  return (
    <GalaxyBrainEffortCard
      descriptorLabel={state.descriptor.label}
      choices={state.choices}
      activeIndex={state.activeIndex}
      recommendedIndex={state.recommendedIndex}
      locked={state.locked}
      lockedNote={state.locked ? lockedNote : null}
      embedded
      onSelectIndex={handleSelectIndex}
    />
  );
}

/**
 * Compact composer button that opens the single-layer Galaxy Brain effort slider popover.
 * Adapts to any model's reasoning option list while celebrating the highest tier with the
 * twinkling pixel starfield, expanding brain icon, dotted rays, sparkles, and micro-tremor.
 */
export function ComposerGalaxyEffortButton({
  traits: traitsInput,
  size,
  disabled = false,
}: {
  readonly traits: TraitsSelectionInput | null;
  readonly size: ComposerControlSize;
  readonly disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const messages = useMessages();
  if (!traitsInput) return null;

  return (
    <ComposerGalaxyEffortButtonInner
      traits={traitsInput}
      size={size}
      disabled={disabled}
      open={open}
      onOpenChange={setOpen}
      lockedNote={messages(ULTRATHINK_IN_BODY_NOTE)}
    />
  );
}

function ComposerGalaxyEffortButtonInner({
  traits: traitsInput,
  size,
  disabled,
  open,
  onOpenChange,
  lockedNote,
}: {
  readonly traits: TraitsSelectionInput;
  readonly size: ComposerControlSize;
  readonly disabled: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly lockedNote: string;
}) {
  const traits = useTraitsSelection(traitsInput);
  const descriptor = traits.modelIsUnavailable
    ? null
    : findReasoningSelect(traits.selectDescriptors);

  if (!descriptor) return null;

  const choices = selectableProviderOptionChoices(descriptor);
  if (choices.length < 2) return null;

  const currentValue = traits.selectValue(descriptor);
  const rawIndex = choices.findIndex((option) => option.id === currentValue);
  const defaultIndex = choices.findIndex((option) => option.isDefault);
  const activeIndex = rawIndex >= 0 ? rawIndex : defaultIndex >= 0 ? defaultIndex : 0;
  const recommendedIndex = defaultIndex >= 0 ? defaultIndex : Math.min(1, choices.length - 1);
  const currentChoice = choices[activeIndex] ?? choices[0]!;
  const isPeak = activeIndex === choices.length - 1;
  const locked =
    descriptor.id === traits.primarySelectDescriptor?.id && traits.ultrathinkInBodyText;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <ComposerControl
            type="button"
            size={size}
            disabled={disabled}
            data-testid="composer-galaxy-effort-trigger"
            data-galaxy-peak={isPeak ? "true" : "false"}
            aria-label={`${descriptor.label}: ${currentChoice.label}`}
            className="shrink-0 gap-1.5 data-popup-open:bg-accent data-popup-open:text-foreground"
          />
        }
      >
        <TriggerBrainIcon isPeak={isPeak} />
        <span data-composer-control-label className="max-w-20 truncate">
          {locked ? ULTRATHINK_PROMPT_LABEL : currentChoice.label}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="center"
        sideOffset={10}
        padding="none"
        data-evie-galaxy-popover="true"
        className="overflow-visible"
        {...composerFloatingLayerProps}
      >
        <GalaxyBrainEffortCard
          descriptorLabel={descriptor.label}
          choices={choices}
          activeIndex={activeIndex}
          recommendedIndex={recommendedIndex}
          locked={locked}
          lockedNote={locked ? lockedNote : null}
          onSelectIndex={(index) => {
            const target = choices[index];
            if (target && target.id !== currentValue) {
              traits.changeSelect(descriptor, target.id);
            }
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}
