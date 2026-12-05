import "./prompt-suggestion-motion.css";
import { readWeftCoBreathWave, setCometCaretSuppressed } from "./cometCaret";
import {
  DEFAULT_DARK_ACCENT_RGB,
  DEFAULT_LIGHT_ACCENT_RGB,
  observeWeftThemeChanges,
  resolveOptionalThemeColorRgb,
  resolvePromptSuggestionStyle,
  resolveThemeColorRgb,
  resolveThemeNumberToken,
  type PromptSuggestionStyle,
  type Rgb,
  WEFT_SUGGESTION_ACCENT_PROPS,
  WEFT_SUGGESTION_SECONDARY_PROPS,
} from "./themeTokens";

export { resolvePromptSuggestionStyle, type PromptSuggestionStyle };

const SURFACE_SELECTOR = '[data-chat-composer-main-surface="true"]';
const EDITOR_STAGE_SELECTOR = '[data-weft-editor-stage="true"]';
const EDITOR_SELECTOR =
  '.composer-tiptap[contenteditable="true"], [data-testid="composer-editor"][contenteditable="true"]';
const SUGGESTION_ROOT_SELECTOR = '[data-weft-prompt-suggestion="true"]';
const SUGGESTION_TEXT_SELECTOR = '[data-weft-suggestion-text="true"]';

const CANVAS_PAD_X = 0;
const CANVAS_PAD_Y = 0;

export const PROMPT_SUGGESTION_GLIDE_MS = 820;
const RIM_TAIL_RATIO = 0.62;
const REVEAL_FEATHER_PX = 28;
const MAX_TRAIL_MOTES = 260;
const MAX_VAPOR_LENGTH = 280;
const MAX_VAPOR_NEWLINES = 3;

const HALFTONE_COS = Math.cos((18 * Math.PI) / 180);
const HALFTONE_SIN = Math.sin((18 * Math.PI) / 180);

const STYLE_DEFAULT_SECONDARY: Readonly<
  Record<PromptSuggestionStyle, { readonly light: Rgb; readonly dark: Rgb }>
> = {
  stardust: { light: DEFAULT_LIGHT_ACCENT_RGB, dark: DEFAULT_DARK_ACCENT_RGB },
  botanical: { light: { r: 196, g: 169, b: 90 }, dark: { r: 230, g: 216, b: 162 } },
  dunes: { light: { r: 185, g: 144, b: 76 }, dark: { r: 235, g: 211, b: 167 } },
  halftone: { light: { r: 201, g: 104, b: 72 }, dark: { r: 232, g: 155, b: 120 } },
  blueprint: { light: { r: 59, g: 112, b: 136 }, dark: { r: 143, g: 196, b: 216 } },
  craft: { light: { r: 231, g: 214, b: 180 }, dark: { r: 245, g: 232, b: 204 } },
};

interface ResolvedSuggestionTheme {
  readonly style: PromptSuggestionStyle;
  readonly primary: Rgb;
  readonly secondary: Rgb;
  readonly light: boolean;
  readonly rimScale: number;
  readonly bloomScale: number;
}

interface LineSegment {
  readonly startX: number;
  readonly endX: number;
  readonly top: number;
  readonly bottom: number;
  readonly centerY: number;
  readonly height: number;
  readonly width: number;
  readonly cumStart: number;
  readonly cumEnd: number;
}

interface TrailMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly r: number;
  readonly born: number;
  readonly life: number;
  readonly phase: number;
  readonly twinkleSpeed: number;
  readonly bright: boolean;
  readonly useSecondary: boolean;
  readonly angle: number;
  readonly style: PromptSuggestionStyle;
}

interface AcceptGlideState {
  readonly startTime: number;
  readonly duration: number;
  readonly stage: HTMLElement;
  readonly overlay: HTMLDivElement;
  readonly solidLayer: HTMLDivElement;
  readonly stageOriginX: number;
  readonly stageOriginY: number;
  readonly segments: ReadonlyArray<LineSegment>;
  readonly totalLength: number;
  readonly idleCx: number;
  readonly idleCy: number;
  lastX: number;
  lastY: number;
  lastSegmentIndex: number;
  lastMoteSpawnX: number;
  rawT: number;
}

interface RimWaveState {
  readonly startTime: number;
  readonly glideDuration: number;
  readonly tailDuration: number;
  readonly startX: number;
  readonly endX: number;
}

export interface PromptSuggestionAcceptDetail {
  readonly draft: string;
  readonly remainder: string;
}

const raf = (callback: FrameRequestCallback): number =>
  typeof window.requestAnimationFrame === "function"
    ? window.requestAnimationFrame(callback)
    : window.setTimeout(() => callback(performance.now()), 16);

const caf = (id: number): void => {
  if (typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(id);
  else window.clearTimeout(id);
};

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function cubicBezierY(t: number, p1x: number, p1y: number, p2x: number, p2y: number): number {
  let u = Math.max(0, Math.min(1, t));
  for (let i = 0; i < 6; i += 1) {
    const inv = 1 - u;
    const x = 3 * inv * inv * u * p1x + 3 * inv * u * u * p2x + u * u * u;
    const dx = 3 * inv * inv * p1x + 6 * inv * u * (p2x - p1x) + 3 * u * u * (1 - p2x);
    if (Math.abs(dx) < 1e-5) break;
    u = Math.max(0, Math.min(1, u - (x - t) / dx));
  }
  const inv = 1 - u;
  return 3 * inv * inv * u * p1y + 3 * inv * u * u * p2y + u * u * u;
}

/** Graceful ease-in-out glide curve `(0.28, 0.06, 0.16, 1.0)` approved in prototype v2.3. */
export function easePromptSuggestionGlide(t: number): number {
  return cubicBezierY(Math.max(0, Math.min(1, t)), 0.28, 0.06, 0.16, 1.0);
}

/** Smooth C1-continuous rim highlight envelope (zero initial slope, zero peak cusp, raised-cosine exhale). */
export function computeRimEnvelope(
  elapsedMs: number,
  glideDurationMs: number,
  tailDurationMs: number,
): number {
  const total = glideDurationMs + tailDurationMs;
  if (elapsedMs <= 0 || elapsedMs >= total || total <= 0) return 0;
  const peakAt = glideDurationMs * 0.44;
  if (elapsedMs <= peakAt) {
    return smoothstep(0, peakAt, elapsedMs);
  }
  const decayT = Math.min(1, (elapsedMs - peakAt) / (total - peakAt));
  return Math.pow(0.5 * (1 + Math.cos(Math.PI * decayT)), 1.35);
}

function hash2d(gx: number, gy: number): number {
  const n = Math.sin(gx * 127.1 + gy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function liftTowardWhite(rgb: Rgb, amount: number): Rgb {
  return {
    r: Math.min(255, Math.round(rgb.r + (255 - rgb.r) * amount)),
    g: Math.min(255, Math.round(rgb.g + (255 - rgb.g) * amount)),
    b: Math.min(255, Math.round(rgb.b + (255 - rgb.b) * amount)),
  };
}

function watchReducedMotion(onChange: (reduced: boolean) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    onChange(false);
    return () => {};
  }
  let query: MediaQueryList | null = null;
  try {
    query = window.matchMedia("(prefers-reduced-motion: reduce)");
  } catch {
    onChange(false);
    return () => {};
  }
  if (!query) {
    onChange(false);
    return () => {};
  }
  const update = () => onChange(query.matches);
  if (typeof query.addEventListener === "function") query.addEventListener("change", update);
  else if (typeof query.addListener === "function") query.addListener(update);
  update();
  return () => {
    if (typeof query.removeEventListener === "function") {
      query.removeEventListener("change", update);
    } else if (typeof query.removeListener === "function") {
      query.removeListener(update);
    }
  };
}

function isLightSurface(): boolean {
  return !document.documentElement.classList.contains("dark");
}

function resolveSuggestionTheme(): ResolvedSuggestionTheme {
  const light = isLightSurface();
  const style = resolvePromptSuggestionStyle();
  const primary = resolveThemeColorRgb(
    WEFT_SUGGESTION_ACCENT_PROPS,
    "suggestion-accent",
    DEFAULT_LIGHT_ACCENT_RGB,
    DEFAULT_DARK_ACCENT_RGB,
  );
  const explicitSecondary = resolveOptionalThemeColorRgb(
    WEFT_SUGGESTION_SECONDARY_PROPS,
    "suggestion-secondary",
  );
  const styleSecondary = STYLE_DEFAULT_SECONDARY[style];
  const secondary =
    explicitSecondary ??
    (style === "stardust"
      ? liftTowardWhite(primary, light ? 0.16 : 0.48)
      : light
        ? styleSecondary.light
        : styleSecondary.dark);

  const defaultRimScale = style === "craft" ? (light ? 0.62 : 0.76) : 1;
  const defaultBloomScale = style === "craft" ? (light ? 0.24 : 0.34) : 1;
  const rimScale = resolveThemeNumberToken(
    "--weft-suggestion-rim-opacity",
    defaultRimScale,
    0,
    1.5,
  );
  const bloomScale = resolveThemeNumberToken(
    "--weft-suggestion-bloom-opacity",
    defaultBloomScale,
    0,
    1.5,
  );

  return { style, primary, secondary, light, rimScale, bloomScale };
}

function measureFocusedCaretInSurface(
  surface: HTMLElement,
  editor: HTMLElement,
): { readonly x: number; readonly y: number; readonly height: number } | null {
  const surfaceRect = surface.getBoundingClientRect();
  if (surfaceRect.width <= 0 || surfaceRect.height <= 0) return null;

  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0) {
    const anchor = selection.anchorNode;
    if (anchor && editor.contains(anchor)) {
      const range = selection.getRangeAt(0).cloneRange();
      range.collapse(false);
      const rects = range.getClientRects();
      const rect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
      if (rect && (rect.height > 0 || rect.left > 0 || rect.top > 0)) {
        const h = Math.max(14, Math.min(28, rect.height || 20));
        return {
          x: rect.left - surfaceRect.left,
          y: rect.top - surfaceRect.top + h * 0.5,
          height: h,
        };
      }
      const containerEl =
        range.startContainer instanceof HTMLElement
          ? range.startContainer
          : range.startContainer.parentElement;
      if (containerEl && editor.contains(containerEl)) {
        const elRect = containerEl.getBoundingClientRect();
        const style = window.getComputedStyle(containerEl);
        const padLeft = Number.parseFloat(style.paddingLeft) || 0;
        const h = Math.max(14, Math.min(28, Number.parseFloat(style.lineHeight) || 20));
        return {
          x: elRect.left + padLeft - surfaceRect.left,
          y: elRect.top - surfaceRect.top + h * 0.5,
          height: h,
        };
      }
    }
  }

  const editorRect = editor.getBoundingClientRect();
  const style = window.getComputedStyle(editor);
  const padLeft = Number.parseFloat(style.paddingLeft) || 0;
  const padTop = Number.parseFloat(style.paddingTop) || 0;
  const h = Math.max(14, Math.min(28, Number.parseFloat(style.lineHeight) || 20));
  return {
    x: editorRect.left + padLeft - surfaceRect.left,
    y: editorRect.top + padTop - surfaceRect.top + h * 0.5,
    height: h,
  };
}

function measureElementLineRects(
  el: HTMLElement,
  surfaceRect: DOMRect,
): Array<{ readonly x: number; readonly y: number; readonly w: number; readonly h: number }> {
  const results: Array<{
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  }> = [];
  const rawRects = el.getClientRects();
  for (let i = 0; i < rawRects.length; i += 1) {
    const r = rawRects[i];
    if (!r || r.width <= 0.5 || r.height <= 0.5) continue;
    results.push({
      x: r.left - surfaceRect.left,
      y: r.top - surfaceRect.top,
      w: r.width,
      h: r.height,
    });
  }
  if (results.length > 0) return results;
  const box = el.getBoundingClientRect();
  if (box.width > 0.5 && box.height > 0.5) {
    results.push({
      x: box.left - surfaceRect.left,
      y: box.top - surfaceRect.top,
      w: box.width,
      h: box.height,
    });
  }
  return results;
}

function buildLineSegments(
  remainderEl: HTMLElement,
  surfaceRect: DOMRect,
  fallbackOriginX: number,
  fallbackOriginY: number,
  fallbackWidth: number,
): { readonly segments: ReadonlyArray<LineSegment>; readonly totalLength: number } {
  const rawRects = measureElementLineRects(remainderEl, surfaceRect);
  const merged: Array<{
    startX: number;
    endX: number;
    top: number;
    bottom: number;
  }> = [];

  for (const r of rawRects) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(r.y - prev.top) < Math.max(6, r.h * 0.45)) {
      prev.startX = Math.min(prev.startX, r.x);
      prev.endX = Math.max(prev.endX, r.x + r.w);
      prev.top = Math.min(prev.top, r.y);
      prev.bottom = Math.max(prev.bottom, r.y + r.h);
    } else {
      merged.push({
        startX: r.x,
        endX: r.x + r.w,
        top: r.y,
        bottom: r.y + r.h,
      });
    }
  }

  if (merged.length === 0) {
    const w = Math.max(24, fallbackWidth);
    merged.push({
      startX: fallbackOriginX,
      endX: fallbackOriginX + w,
      top: fallbackOriginY,
      bottom: fallbackOriginY + 22,
    });
  }

  let cursor = 0;
  const segments: LineSegment[] = merged.map((line) => {
    const width = Math.max(1, line.endX - line.startX);
    const height = Math.max(16, Math.min(30, line.bottom - line.top));
    const seg: LineSegment = {
      startX: line.startX,
      endX: line.endX,
      top: line.top,
      bottom: line.bottom,
      centerY: line.top + height * 0.5,
      height,
      width,
      cumStart: cursor,
      cumEnd: cursor + width,
    };
    cursor += width;
    return seg;
  });

  return { segments, totalLength: Math.max(1, cursor) };
}

function drawFourPointGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outerR: number,
  innerR: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x, y - outerR);
  ctx.lineTo(x + innerR, y - innerR);
  ctx.lineTo(x + outerR, y);
  ctx.lineTo(x + innerR, y + innerR);
  ctx.lineTo(x, y + outerR);
  ctx.lineTo(x - innerR, y + innerR);
  ctx.lineTo(x - outerR, y);
  ctx.lineTo(x - innerR, y - innerR);
  ctx.closePath();
  ctx.fill();
}

function drawCrosshairTick(ctx: CanvasRenderingContext2D, x: number, y: number, arm: number): void {
  ctx.beginPath();
  ctx.moveTo(x - arm, y);
  ctx.lineTo(x + arm, y);
  ctx.moveTo(x, y - arm);
  ctx.lineTo(x, y + arm);
  ctx.stroke();
}

class PromptSuggestionSurfaceController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly rimGlow: HTMLDivElement;
  private readonly outerBloom: HTMLDivElement;
  private readonly mutationObserver: MutationObserver | null;

  private rafId: number | null = null;
  private disposed = false;
  private reducedMotion = false;
  private windowHidden = false;
  private inertHidden = false;
  private appliedStyle: PromptSuggestionStyle | null = null;
  private cachedTheme: ResolvedSuggestionTheme | null = null;
  private cachedSurfaceRect: DOMRect | null = null;
  private cachedSurfaceRectAt = 0;
  private lastWaitingDrawAt = 0;
  private lastBreathValue = "";

  private pointerInCard = false;
  private pointerX = 0;
  private pointerY = 0;
  private pointerSmoothX = 0;
  private pointerSmoothY = 0;
  private hoverMix = 0;
  private lastCaretMoveAt = 0;
  private lastSuggestionText: string | null = null;
  private suggestionRevealAt = 0;

  private acceptGlide: AcceptGlideState | null = null;
  private rimWave: RimWaveState | null = null;
  private readonly trailMotes: TrailMote[] = [];
  private readonly activeVapors = new Set<{ el: HTMLDivElement; timer: number }>();

  constructor(private readonly surface: HTMLElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "weft-suggestion-canvas";
    this.canvas.setAttribute("aria-hidden", "true");
    this.ctx = this.canvas.getContext("2d");
    this.syncStyleAttribute(resolvePromptSuggestionStyle());

    this.rimGlow = document.createElement("div");
    this.rimGlow.className = "weft-suggestion-rim";
    this.rimGlow.setAttribute("aria-hidden", "true");

    this.outerBloom = document.createElement("div");
    this.outerBloom.className = "weft-suggestion-bloom";
    this.outerBloom.setAttribute("aria-hidden", "true");

    this.surface.insertBefore(this.outerBloom, this.surface.firstChild);
    this.surface.appendChild(this.canvas);
    this.surface.appendChild(this.rimGlow);

    this.surface.addEventListener("pointerenter", this.onPointerEnter, { passive: true });
    this.surface.addEventListener("pointermove", this.onPointerMove, { passive: true });
    this.surface.addEventListener("pointerleave", this.onPointerLeave, { passive: true });
    this.surface.addEventListener("pointerdown", this.onSurfacePointerDown, true);
    this.surface.addEventListener("focusin", this.onFocusChange, true);
    this.surface.addEventListener("focusout", this.onFocusOut, true);
    this.surface.addEventListener("input", this.onEditorInterrupt, true);
    this.surface.addEventListener("keydown", this.onKeyDown, true);

    if (typeof MutationObserver === "function") {
      this.mutationObserver = new MutationObserver(() => {
        if (this.disposed) return;
        this.checkWorkAndWake();
      });
      this.mutationObserver.observe(this.surface, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    } else {
      this.mutationObserver = null;
    }

    this.inertHidden = this.surface.closest("[inert]") !== null;
    this.checkWorkAndWake();
  }

  private getTheme(): ResolvedSuggestionTheme {
    if (this.cachedTheme === null) {
      this.cachedTheme = resolveSuggestionTheme();
    }
    return this.cachedTheme;
  }

  handleThemeChange(): void {
    if (this.disposed) return;
    this.cachedTheme = null;
    this.lastWaitingDrawAt = 0;
    this.syncStyleAttribute(this.getTheme().style);
    this.inertHidden = this.surface.closest("[inert]") !== null;
    this.checkWorkAndWake();
  }

  private syncStyleAttribute(style: PromptSuggestionStyle): void {
    if (this.appliedStyle === style) return;
    this.appliedStyle = style;
    this.canvas.dataset.weftSuggestionStyle = style;
  }

  setReducedMotion(reduced: boolean): void {
    if (this.reducedMotion === reduced) return;
    this.reducedMotion = reduced;
    if (reduced) {
      this.finishAcceptGlide();
      this.clearRimWave();
      this.trailMotes.length = 0;
      this.clearCanvas();
      this.stopLoop();
      const textEl = this.findSuggestionText();
      if (textEl) textEl.style.removeProperty("--weft-suggestion-breath");
      return;
    }
    this.inertHidden = this.surface.closest("[inert]") !== null;
    this.checkWorkAndWake();
  }

  setWindowHidden(hidden: boolean): void {
    this.windowHidden = hidden;
    if (hidden) {
      this.stopLoop();
    } else {
      this.checkWorkAndWake();
    }
  }

  // Pause background canvas repaints while an ancestor is inert (e.g. under Settings/Usage modal).
  syncInertState(): void {
    const nextInert = this.surface.closest("[inert]") !== null;
    if (this.inertHidden === nextInert) return;
    this.inertHidden = nextInert;
    if (nextInert) {
      this.stopLoop();
      this.clearCanvas();
      this.clearRimWave();
    } else {
      this.checkWorkAndWake();
    }
  }

  triggerAccept(detail: PromptSuggestionAcceptDetail): void {
    if (this.disposed || this.reducedMotion) return;
    if (!detail.remainder) return;
    const stage = this.surface.querySelector<HTMLElement>(EDITOR_STAGE_SELECTOR);
    if (!stage) return;

    this.finishAcceptGlide();

    const surfaceRect = this.surface.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    if (surfaceRect.width <= 0 || surfaceRect.height <= 0) return;

    const existingSuggestion = this.findSuggestionText();
    let idleCx = stageRect.left - surfaceRect.left + Math.min(180, stageRect.width * 0.45);
    let idleCy = stageRect.top - surfaceRect.top + 12;
    if (existingSuggestion) {
      const rects = measureElementLineRects(existingSuggestion, surfaceRect);
      const first = rects[0];
      if (first) {
        idleCx = first.x + first.w * 0.5;
        idleCy = first.y + first.h * 0.5;
      }
    }

    const overlay = document.createElement("div");
    overlay.className = "weft-suggestion-materialize";
    overlay.setAttribute("aria-hidden", "true");

    const ghostLayer = document.createElement("div");
    ghostLayer.className = "weft-suggestion-mat-ghost";
    if (detail.draft.length > 0) {
      const pre = document.createElement("span");
      pre.className = "weft-suggestion-mat-prefix";
      pre.textContent = detail.draft;
      ghostLayer.appendChild(pre);
    }
    const remSpan = document.createElement("span");
    remSpan.className = "weft-suggestion-mat-remainder";
    remSpan.textContent = detail.remainder;
    ghostLayer.appendChild(remSpan);

    const solidLayer = document.createElement("div");
    solidLayer.className = "weft-suggestion-mat-solid";
    solidLayer.textContent = detail.draft + detail.remainder;

    overlay.appendChild(ghostLayer);
    overlay.appendChild(solidLayer);
    stage.appendChild(overlay);

    const { segments, totalLength } = buildLineSegments(
      remSpan,
      surfaceRect,
      stageRect.left - surfaceRect.left,
      stageRect.top - surfaceRect.top,
      Math.min(260, stageRect.width * 0.65),
    );
    const firstSeg = segments[0]!;
    const lastSeg = segments[segments.length - 1]!;

    stage.dataset.weftSuggestionGliding = "true";
    setCometCaretSuppressed(true);

    const now = performance.now();
    this.acceptGlide = {
      startTime: now,
      duration: PROMPT_SUGGESTION_GLIDE_MS,
      stage,
      overlay,
      solidLayer,
      stageOriginX: stageRect.left - surfaceRect.left,
      stageOriginY: stageRect.top - surfaceRect.top,
      segments,
      totalLength,
      idleCx,
      idleCy,
      lastX: firstSeg.startX,
      lastY: firstSeg.centerY,
      lastSegmentIndex: 0,
      lastMoteSpawnX: firstSeg.startX,
      rawT: 0,
    };
    this.rimWave = {
      startTime: now,
      glideDuration: PROMPT_SUGGESTION_GLIDE_MS,
      tailDuration: Math.round(PROMPT_SUGGESTION_GLIDE_MS * RIM_TAIL_RATIO),
      startX: firstSeg.startX,
      endX: lastSeg.endX,
    };

    // Prime initial mask so frame 0 shows prefix crisp and remainder pale with zero flash
    this.applyMaterializeMask(this.acceptGlide, 0, firstSeg.startX, 0);
    this.ensureLoopRunning();
  }

  triggerSubmitVapor(text: string): void {
    if (this.disposed || this.reducedMotion) return;
    this.finishAcceptGlide();
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > MAX_VAPOR_LENGTH) return;
    if ((trimmed.match(/\n/g)?.length ?? 0) > MAX_VAPOR_NEWLINES) return;

    const stage = this.surface.querySelector<HTMLElement>(EDITOR_STAGE_SELECTOR);
    if (!stage) return;

    const vapor = document.createElement("div");
    vapor.className = "weft-suggestion-vapor";
    vapor.setAttribute("aria-hidden", "true");
    vapor.textContent = text;
    stage.appendChild(vapor);

    const entry = {
      el: vapor,
      timer: 0,
    };
    const cleanup = () => {
      window.clearTimeout(entry.timer);
      this.activeVapors.delete(entry);
      vapor.remove();
    };
    vapor.addEventListener("animationend", cleanup, { once: true });
    entry.timer = window.setTimeout(cleanup, 420);
    this.activeVapors.add(entry);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.finishAcceptGlide();
    this.clearRimWave();
    for (const entry of this.activeVapors) {
      window.clearTimeout(entry.timer);
      entry.el.remove();
    }
    this.activeVapors.clear();
    this.trailMotes.length = 0;

    this.mutationObserver?.disconnect();
    this.surface.removeEventListener("pointerenter", this.onPointerEnter);
    this.surface.removeEventListener("pointermove", this.onPointerMove);
    this.surface.removeEventListener("pointerleave", this.onPointerLeave);
    this.surface.removeEventListener("pointerdown", this.onSurfacePointerDown, true);
    this.surface.removeEventListener("focusin", this.onFocusChange, true);
    this.surface.removeEventListener("focusout", this.onFocusOut, true);
    this.surface.removeEventListener("input", this.onEditorInterrupt, true);
    this.surface.removeEventListener("keydown", this.onKeyDown, true);

    this.canvas.remove();
    this.rimGlow.remove();
    this.outerBloom.remove();
  }

  private findSuggestionText(): HTMLElement | null {
    return this.surface.querySelector<HTMLElement>(
      `${SUGGESTION_ROOT_SELECTOR} ${SUGGESTION_TEXT_SELECTOR}`,
    );
  }

  private findEditor(): HTMLElement | null {
    return this.surface.querySelector<HTMLElement>(EDITOR_SELECTOR);
  }

  private hasActiveWork(): boolean {
    if (this.disposed || this.reducedMotion || this.windowHidden || this.inertHidden) return false;
    if (this.acceptGlide !== null || this.rimWave !== null || this.trailMotes.length > 0) {
      return true;
    }
    const textEl = this.findSuggestionText();
    return textEl !== null && (textEl.textContent?.length ?? 0) > 0;
  }

  private checkWorkAndWake(): void {
    if (this.hasActiveWork()) {
      this.ensureLoopRunning();
    } else {
      this.stopLoop();
      this.clearCanvas();
    }
  }

  private ensureLoopRunning(): void {
    if (
      this.disposed ||
      this.reducedMotion ||
      this.windowHidden ||
      this.inertHidden ||
      this.rafId !== null
    ) {
      return;
    }
    this.rafId = raf(this.onFrame);
  }

  private stopLoop(): void {
    if (this.rafId === null) return;
    caf(this.rafId);
    this.rafId = null;
  }

  private clearCanvas(): void {
    if (!this.ctx || this.canvas.width === 0 || this.canvas.height === 0) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private clearRimWave(): void {
    this.rimWave = null;
    this.rimGlow.style.opacity = "0";
    this.outerBloom.style.opacity = "0";
  }

  private finishAcceptGlide(): void {
    const glide = this.acceptGlide;
    if (!glide) return;
    this.acceptGlide = null;
    delete glide.stage.dataset.weftSuggestionGliding;
    glide.overlay.remove();
    setCometCaretSuppressed(false);
    this.lastCaretMoveAt = performance.now();
  }

  private readonly onPointerEnter = (event: PointerEvent): void => {
    const rect = this.surface.getBoundingClientRect();
    this.cachedSurfaceRect = rect;
    this.cachedSurfaceRectAt = performance.now();
    this.pointerX = event.clientX - rect.left;
    this.pointerY = event.clientY - rect.top;
    if (!this.pointerInCard) {
      this.pointerSmoothX = this.pointerX;
      this.pointerSmoothY = this.pointerY;
    }
    this.pointerInCard = true;
    this.lastWaitingDrawAt = 0;
    this.inertHidden = this.surface.closest("[inert]") !== null;
    this.checkWorkAndWake();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const now = performance.now();
    let rect = this.cachedSurfaceRect;
    if (rect === null || now - this.cachedSurfaceRectAt > 200) {
      rect = this.surface.getBoundingClientRect();
      this.cachedSurfaceRect = rect;
      this.cachedSurfaceRectAt = now;
    }
    this.pointerX = event.clientX - rect.left;
    this.pointerY = event.clientY - rect.top;
    this.pointerInCard = true;
  };

  private readonly onPointerLeave = (): void => {
    this.pointerInCard = false;
  };

  private readonly onSurfacePointerDown = (): void => {
    if (this.acceptGlide) this.finishAcceptGlide();
  };

  private readonly onFocusChange = (): void => {
    this.lastCaretMoveAt = performance.now();
    this.inertHidden = this.surface.closest("[inert]") !== null;
    this.checkWorkAndWake();
  };

  private readonly onFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget;
    if (this.acceptGlide && (!(next instanceof Node) || !this.surface.contains(next))) {
      this.finishAcceptGlide();
    }
  };

  private readonly onEditorInterrupt = (): void => {
    this.lastCaretMoveAt = performance.now();
    if (this.acceptGlide && performance.now() - this.acceptGlide.startTime > 40) {
      this.finishAcceptGlide();
    }
    this.inertHidden = this.surface.closest("[inert]") !== null;
    this.checkWorkAndWake();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (
      event.key !== "Shift" &&
      event.key !== "Control" &&
      event.key !== "Alt" &&
      event.key !== "Meta"
    ) {
      this.lastCaretMoveAt = performance.now();
    }
    if (
      this.acceptGlide &&
      event.key !== "Tab" &&
      event.key !== "Shift" &&
      event.key !== "Control" &&
      event.key !== "Alt" &&
      event.key !== "Meta"
    ) {
      this.finishAcceptGlide();
    }
  };

  private resizeCanvas(rect: DOMRect): { readonly width: number; readonly height: number } {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { width: rect.width, height: rect.height };
  }

  private drawEllipticalWash(
    ctx: CanvasRenderingContext2D,
    pxCx: number,
    pxCy: number,
    rx: number,
    ry: number,
    rgb: Rgb,
    baseAlpha: number,
    innerRgb: Rgb = rgb,
  ): void {
    ctx.save();
    ctx.translate(pxCx, pxCy);
    ctx.scale(1, ry / rx);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grad.addColorStop(
      0,
      `rgba(${innerRgb.r},${innerRgb.g},${innerRgb.b},${Math.min(0.68, baseAlpha).toFixed(3)})`,
    );
    grad.addColorStop(
      0.42,
      `rgba(${rgb.r},${rgb.g},${rgb.b},${Math.min(0.4, baseAlpha * 0.52).toFixed(3)})`,
    );
    grad.addColorStop(
      0.76,
      `rgba(${rgb.r},${rgb.g},${rgb.b},${Math.min(0.16, baseAlpha * 0.16).toFixed(3)})`,
    );
    grad.addColorStop(1, `rgba(${rgb.r},${rgb.g},${rgb.b},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawStyledAura(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    intensity: number,
    now: number,
    coBreath: number,
    theme: ResolvedSuggestionTheme,
  ): void {
    if (intensity <= 0.01 || rx <= 1 || ry <= 1) return;
    switch (theme.style) {
      case "botanical":
        this.drawBotanicalAura(ctx, cx, cy, rx, ry, intensity, now, theme);
        return;
      case "dunes":
        this.drawDunesAura(ctx, cx, cy, rx, ry, intensity, now, theme);
        return;
      case "halftone":
        this.drawHalftoneAura(ctx, cx, cy, rx, ry, intensity, now, coBreath, theme);
        return;
      case "blueprint":
        this.drawBlueprintAura(ctx, cx, cy, rx, ry, intensity, now, theme);
        return;
      case "craft":
        this.drawCraftAura(ctx, cx, cy, rx, ry, intensity, now, theme);
        return;
      case "stardust":
      default:
        this.drawStardustAura(ctx, cx, cy, rx, ry, intensity, now, theme);
    }
  }

  private drawStardustAura(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    intensity: number,
    now: number,
    theme: ResolvedSuggestionTheme,
  ): void {
    const { primary: rgb, light } = theme;
    this.drawEllipticalWash(
      ctx,
      cx + CANVAS_PAD_X,
      cy + CANVAS_PAD_Y,
      rx,
      ry,
      rgb,
      (light ? 0.14 : 0.34) * intensity,
    );

    const step = 7.1;
    const minX = Math.floor((cx - rx) / step) * step;
    const maxX = Math.ceil((cx + rx) / step) * step;
    const minY = Math.floor((cy - ry) / step) * step;
    const maxY = Math.ceil((cy + ry) / step) * step;
    const drift = now * 0.008;
    const cr = light ? rgb.r : Math.min(255, Math.round(rgb.r * 0.46 + 138));
    const cg = light ? rgb.g : Math.min(255, Math.round(rgb.g * 0.46 + 138));
    const cb = light ? rgb.b : Math.min(255, Math.round(rgb.b * 0.46 + 138));

    for (let gx = minX; gx <= maxX; gx += step) {
      for (let gy = minY; gy <= maxY; gy += step) {
        const h1 = hash2d(gx, gy);
        if (h1 > 0.56) continue;
        const h2 = hash2d(gx + 19.3, gy + 7.1);
        const x = gx + (h1 - 0.5) * step * 0.65 + Math.sin(now * 0.0009 + h2 * 6.28) * 1.4;
        const y = gy + (h2 - 0.5) * step * 0.65 + Math.cos(now * 0.0008 + h1 * 6.28) * 1.1;
        const ndx = (x - cx) / rx;
        const ndy = (y - cy) / ry;
        const dist = Math.sqrt(ndx * ndx + ndy * ndy);
        if (dist >= 1) continue;
        const falloff = Math.pow(1 - dist, 1.85);
        const twinkle =
          0.22 +
          0.78 * (0.5 + 0.5 * Math.sin(now * (0.002 + h2 * 0.0026) + h1 * 12 + drift * 0.08));
        const alpha = (light ? 0.42 : 0.85) * falloff * twinkle * intensity;
        if (alpha < 0.025) continue;
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x + CANVAS_PAD_X, y + CANVAS_PAD_Y, 0.52 + h2 * 0.56, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** `dune-garden`: soft organic sage glow + slowly rising sunlit botanical pollen & diamond glints. */
  private drawBotanicalAura(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    intensity: number,
    now: number,
    theme: ResolvedSuggestionTheme,
  ): void {
    const { primary, secondary, light } = theme;
    const warmCenter: Rgb = {
      r: Math.round(primary.r * 0.72 + secondary.r * 0.28),
      g: Math.round(primary.g * 0.72 + secondary.g * 0.28),
      b: Math.round(primary.b * 0.72 + secondary.b * 0.28),
    };
    this.drawEllipticalWash(
      ctx,
      cx + CANVAS_PAD_X,
      cy + CANVAS_PAD_Y,
      rx * 1.04,
      ry * 1.08,
      primary,
      (light ? 0.13 : 0.28) * intensity,
      warmCenter,
    );

    const step = 9.2;
    const riseShift = now * 0.0045;
    const minIx = Math.floor((cx - rx) / step) - 1;
    const maxIx = Math.ceil((cx + rx) / step) + 1;
    const minIy = Math.floor((cy - ry + riseShift) / step) - 1;
    const maxIy = Math.ceil((cy + ry + riseShift) / step) + 1;
    const darkLeaf = liftTowardWhite(primary, 0.34);
    const darkPollen = liftTowardWhite(secondary, 0.28);

    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const h1 = hash2d(ix * 11.3, iy * 23.7);
        if (h1 > 0.52) continue;
        const h2 = hash2d(ix * 17.9 + 5.1, iy * 31.3 + 2.7);
        const sway = Math.sin(now * (0.00065 + h2 * 0.00035) + iy * 0.7 + h1 * 6.28) * 2.2;
        const x = ix * step + (h1 - 0.5) * step * 0.6 + sway;
        const y = iy * step - riseShift + (h2 - 0.5) * step * 0.55;
        const ndx = (x - cx) / rx;
        const ndy = (y - cy) / ry;
        const dist = Math.sqrt(ndx * ndx + ndy * ndy);
        if (dist >= 1) continue;

        const falloff = Math.pow(1 - dist, 1.7);
        const shimmer =
          0.32 + 0.68 * (0.5 + 0.5 * Math.sin(now * (0.0014 + h2 * 0.0014) + h1 * 14));
        const alpha = (light ? 0.46 : 0.8) * falloff * shimmer * intensity;
        if (alpha < 0.025) continue;

        const isPollen = h2 > 0.64;
        const color = isPollen ? (light ? secondary : darkPollen) : light ? primary : darkLeaf;
        const px = x + CANVAS_PAD_X;
        const py = y + CANVAS_PAD_Y;

        ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
        if (isPollen && h2 > 0.8) {
          if (!light && alpha > 0.26) {
            ctx.fillStyle = `rgba(${secondary.r},${secondary.g},${secondary.b},${(alpha * 0.22).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
          }
          drawFourPointGlint(ctx, px, py, 1.55 + h1 * 0.8, 0.42);
        } else {
          ctx.beginPath();
          ctx.arc(px, py, 0.62 + h2 * 0.58, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  /** `dune-dunes`: warm terracotta horizon haze + windblown crisp micro pixel-square dither sand grains. */
  private drawDunesAura(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    intensity: number,
    now: number,
    theme: ResolvedSuggestionTheme,
  ): void {
    const { primary, secondary, light } = theme;
    const warmHaze: Rgb = {
      r: Math.round(primary.r * 0.7 + secondary.r * 0.3),
      g: Math.round(primary.g * 0.7 + secondary.g * 0.3),
      b: Math.round(primary.b * 0.7 + secondary.b * 0.3),
    };
    this.drawEllipticalWash(
      ctx,
      cx + CANVAS_PAD_X,
      cy + CANVAS_PAD_Y,
      rx * 1.08,
      ry * 0.92,
      primary,
      (light ? 0.13 : 0.28) * intensity,
      warmHaze,
    );

    const step = 6.6;
    const windShift = now * 0.009;
    const minIx = Math.floor((cx - rx - windShift) / step) - 1;
    const maxIx = Math.ceil((cx + rx - windShift) / step) + 1;
    const minIy = Math.floor((cy - ry) / step) - 1;
    const maxIy = Math.ceil((cy + ry) / step) + 1;
    const darkTerra = liftTowardWhite(primary, 0.26);
    const darkSand = liftTowardWhite(secondary, 0.22);

    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const h1 = hash2d(ix * 13.7, iy * 29.3);
        const bayerBias = (((ix & 1) << 1) | (iy & 1)) * 0.04;
        if (h1 > 0.52 + bayerBias) continue;
        const h2 = hash2d(ix * 23.1 + 3.7, iy * 11.9 + 8.3);
        const x = ix * step + windShift + (h1 - 0.5) * step * 0.52;
        const y =
          iy * step +
          (h2 - 0.5) * step * 0.52 +
          Math.sin(now * 0.0011 + ix * 0.65 + h1 * 6.28) * 0.95;
        const ndx = (x - cx) / rx;
        const ndy = (y - cy) / ry;
        const dist = Math.sqrt(ndx * ndx + ndy * ndy);
        if (dist >= 1) continue;

        const falloff = Math.pow(1 - dist, 1.75);
        const glint = 0.38 + 0.62 * (0.5 + 0.5 * Math.sin(now * (0.0018 + h2 * 0.0016) + h1 * 11));
        const alpha = (light ? 0.48 : 0.82) * falloff * glint * intensity;
        if (alpha < 0.025) continue;

        const isSand = h2 > 0.52;
        const color = isSand ? (light ? secondary : darkSand) : light ? primary : darkTerra;
        const size = h2 > 0.78 ? 1.7 : 1.25;
        ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
        ctx.fillRect(
          Math.round(x + CANVAS_PAD_X - size * 0.5),
          Math.round(y + CANVAS_PAD_Y - size * 0.5),
          size,
          size,
        );
      }
    }
  }

  /** `dune-halftone`: ordered 18°-angled risograph halftone screen whose dot radii breathe cleanly. */
  private drawHalftoneAura(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    intensity: number,
    now: number,
    coBreath: number,
    theme: ResolvedSuggestionTheme,
  ): void {
    const { primary, secondary, light } = theme;
    this.drawEllipticalWash(
      ctx,
      cx + CANVAS_PAD_X,
      cy + CANVAS_PAD_Y,
      rx,
      ry,
      primary,
      (light ? 0.09 : 0.22) * intensity,
    );

    const pitch = 7.4;
    const bound = Math.hypot(rx, ry);
    const cu = cx * HALFTONE_COS + cy * HALFTONE_SIN;
    const cv = -cx * HALFTONE_SIN + cy * HALFTONE_COS;
    const minIu = Math.floor((cu - bound) / pitch);
    const maxIu = Math.ceil((cu + bound) / pitch);
    const minIv = Math.floor((cv - bound) / pitch);
    const maxIv = Math.ceil((cv + bound) / pitch);

    const ink = light ? primary : liftTowardWhite(primary, 0.24);
    const overprint = light ? secondary : liftTowardWhite(secondary, 0.18);
    const breathScale = 0.72 + 0.28 * coBreath;

    for (let iu = minIu; iu <= maxIu; iu += 1) {
      const u = iu * pitch;
      for (let iv = minIv; iv <= maxIv; iv += 1) {
        const v = iv * pitch;
        const x = u * HALFTONE_COS - v * HALFTONE_SIN;
        const y = u * HALFTONE_SIN + v * HALFTONE_COS;
        const ndx = (x - cx) / rx;
        const ndy = (y - cy) / ry;
        const dist = Math.sqrt(ndx * ndx + ndy * ndy);
        if (dist >= 1) continue;

        const falloff = Math.pow(1 - dist, 1.35);
        const ripple = 0.86 + 0.14 * Math.sin(now * 0.002 - iu * 0.42 - iv * 0.26);
        const radius = (0.36 + 1.34 * falloff * breathScale * ripple) * Math.min(1.08, intensity);
        if (radius < 0.28) continue;

        const alpha = (light ? 0.42 : 0.74) * Math.pow(falloff, 0.65) * intensity;
        if (alpha < 0.025) continue;

        const px = x + CANVAS_PAD_X;
        const py = y + CANVAS_PAD_Y;

        if (falloff > 0.62) {
          ctx.fillStyle = `rgba(${overprint.r},${overprint.g},${overprint.b},${(alpha * (light ? 0.28 : 0.24)).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px + 1.15, py + 0.85, radius * 0.72, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = `rgba(${ink.r},${ink.g},${ink.b},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** `dune-plotter-tide`: technical pen-plotter tide contours + snapped drafting micro-crosshairs & points. */
  private drawBlueprintAura(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    intensity: number,
    now: number,
    theme: ResolvedSuggestionTheme,
  ): void {
    const { primary, secondary, light } = theme;
    this.drawEllipticalWash(
      ctx,
      cx + CANVAS_PAD_X,
      cy + CANVAS_PAD_Y,
      rx,
      ry * 0.88,
      primary,
      (light ? 0.1 : 0.22) * intensity,
    );

    const pxCx = cx + CANVAS_PAD_X;
    const pxCy = cy + CANVAS_PAD_Y;
    const lineColor = light ? primary : liftTowardWhite(primary, 0.22);
    const tintColor = light ? secondary : liftTowardWhite(secondary, 0.2);

    // Delicate horizontal tide-contour rule lines fading cleanly at both ends
    ctx.save();
    ctx.lineWidth = 0.75;
    const contourOffsets = [-0.46, 0.46];
    for (let k = 0; k < contourOffsets.length; k += 1) {
      const yOff = contourOffsets[k]! * ry * 0.72 + Math.sin(now * 0.0012 + k * 2.1) * 1.4;
      const halfSpan = rx * 0.82;
      const grad = ctx.createLinearGradient(pxCx - halfSpan, 0, pxCx + halfSpan, 0);
      const lineAlpha = (light ? 0.16 : 0.24) * intensity;
      grad.addColorStop(0, `rgba(${lineColor.r},${lineColor.g},${lineColor.b},0)`);
      grad.addColorStop(
        0.5,
        `rgba(${lineColor.r},${lineColor.g},${lineColor.b},${lineAlpha.toFixed(3)})`,
      );
      grad.addColorStop(1, `rgba(${lineColor.r},${lineColor.g},${lineColor.b},0)`);
      ctx.strokeStyle = grad;
      ctx.beginPath();
      const segments = 12;
      for (let s = 0; s <= segments; s += 1) {
        const u = s / segments;
        const x = pxCx - halfSpan + halfSpan * 2 * u;
        const wave =
          Math.sin(u * Math.PI * 2 + now * 0.0014 + k * 1.7) * 1.35 * Math.sin(u * Math.PI);
        const y = pxCy + yOff + wave;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // World-locked snapped technical drafting grid of micro-crosshairs and calibration ticks
    const step = 11;
    const minIx = Math.floor((cx - rx) / step);
    const maxIx = Math.ceil((cx + rx) / step);
    const minIy = Math.floor((cy - ry) / step);
    const maxIy = Math.ceil((cy + ry) / step);
    ctx.lineWidth = 0.85;

    for (let ix = minIx; ix <= maxIx; ix += 1) {
      const gx = ix * step;
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const gy = iy * step;
        const ndx = (gx - cx) / rx;
        const ndy = (gy - cy) / ry;
        const dist = Math.sqrt(ndx * ndx + ndy * ndy);
        if (dist >= 1) continue;

        const falloff = Math.pow(1 - dist, 1.55);
        const sweep = 0.48 + 0.52 * (0.5 + 0.5 * Math.sin(now * 0.0018 - ix * 0.55 + iy * 0.35));
        const alpha = (light ? 0.46 : 0.78) * falloff * sweep * intensity;
        if (alpha < 0.025) continue;

        const px = gx + CANVAS_PAD_X;
        const py = gy + CANVAS_PAD_Y;
        const isCross = ((ix + iy) & 1) === 0;
        const color = isCross ? lineColor : tintColor;

        if (isCross) {
          ctx.strokeStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
          drawCrosshairTick(ctx, px, py, 1.9 + falloff * 0.7);
        } else {
          ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, 0.72 + falloff * 0.25, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  /** `evie-craft`: restrained warm desk-lamp paper sheen + subtle micro paper-grain shimmer (no sparkles). */
  private drawCraftAura(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    intensity: number,
    now: number,
    theme: ResolvedSuggestionTheme,
  ): void {
    const { primary, secondary, light } = theme;
    const pxCx = cx + CANVAS_PAD_X;
    const pxCy = cy + CANVAS_PAD_Y;

    // Grazing overhead lamp wash biased slightly above the text line
    this.drawEllipticalWash(
      ctx,
      pxCx,
      pxCy - 2,
      rx * 1.06,
      ry * 0.94,
      secondary,
      (light ? 0.24 : 0.17) * intensity,
      secondary,
    );
    // Subtle neutral graphite/warm-stone depth anchor right behind the ghost copy
    this.drawEllipticalWash(
      ctx,
      pxCx,
      pxCy,
      rx * 0.72,
      ry * 0.64,
      primary,
      (light ? 0.045 : 0.075) * intensity,
      primary,
    );

    // World-locked ultra-fine cotton-paper / cardstock micro-fibers catching grazing lamp light
    const stepX = 11;
    const stepY = 5.5;
    const minIx = Math.floor((cx - rx) / stepX);
    const maxIx = Math.ceil((cx + rx) / stepX);
    const minIy = Math.floor((cy - ry) / stepY);
    const maxIy = Math.ceil((cy + ry) / stepY);
    const grainColor = light ? primary : secondary;

    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const h1 = hash2d(ix * 19.1, iy * 37.7);
        if (h1 > 0.36) continue;
        const h2 = hash2d(ix * 7.3 + 4.2, iy * 13.9 + 9.1);
        const x = ix * stepX + (h1 - 0.5) * stepX * 0.7;
        const y = iy * stepY + (h2 - 0.5) * stepY * 0.6;
        const ndx = (x - cx) / rx;
        const ndy = (y - cy) / ry;
        const dist = Math.sqrt(ndx * ndx + ndy * ndy);
        if (dist >= 1) continue;

        const falloff = Math.pow(1 - dist, 1.9);
        const sheen = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(now * 0.0012 + h1 * 10));
        const alpha = (light ? 0.13 : 0.19) * falloff * sheen * intensity;
        if (alpha < 0.015) continue;

        const fiberLen = 2.0 + h2 * 2.4;
        ctx.fillStyle = `rgba(${grainColor.r},${grainColor.g},${grainColor.b},${alpha.toFixed(3)})`;
        ctx.fillRect(x + CANVAS_PAD_X - fiberLen * 0.5, y + CANVAS_PAD_Y, fiberLen, 0.75);
      }
    }
  }

  private spawnTrailMotes(
    prevX: number,
    curX: number,
    centerY: number,
    height: number,
    velocityNorm: number,
    now: number,
    style: PromptSuggestionStyle,
  ): void {
    const span = Math.max(6, Math.abs(curX - prevX));
    const minX = Math.min(prevX, curX);

    if (style === "craft") {
      const count = Math.max(1, Math.min(4, Math.round(span / 14 + velocityNorm * 0.6)));
      for (let i = 0; i < count; i += 1) {
        const spreadY = (Math.random() - 0.5) * height * 0.85;
        this.trailMotes.push({
          x: minX + span * Math.random(),
          y: centerY + spreadY,
          vx: -(0.04 + Math.random() * 0.08),
          vy: 0,
          r: 1.4 + Math.random() * 1.4,
          born: now,
          life: 220 + Math.random() * 140,
          phase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.005,
          bright: Math.random() > 0.55,
          useSecondary: Math.random() > 0.5,
          angle: 0,
          style,
        });
      }
    } else if (style === "halftone") {
      const pitch = 7.4;
      const count = Math.max(1, Math.min(9, Math.round(span / 7.5 + velocityNorm * 1.1)));
      for (let i = 0; i < count; i += 1) {
        const rx = minX + span * Math.random();
        const ry = centerY + (Math.random() + Math.random() - 1) * height * 0.9;
        const u = Math.round((rx * HALFTONE_COS + ry * HALFTONE_SIN) / pitch) * pitch;
        const v = Math.round((-rx * HALFTONE_SIN + ry * HALFTONE_COS) / pitch) * pitch;
        const sx = u * HALFTONE_COS - v * HALFTONE_SIN;
        const sy = u * HALFTONE_SIN + v * HALFTONE_COS;
        this.trailMotes.push({
          x: sx,
          y: sy,
          vx: -0.02,
          vy: 0,
          r: 0.85 + Math.random() * 0.85,
          born: now,
          life: 380 + Math.random() * 340,
          phase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.004,
          bright: Math.random() > 0.65,
          useSecondary: Math.random() > 0.8,
          angle: 0,
          style,
        });
      }
    } else if (style === "blueprint") {
      const grid = 5.5;
      const count = Math.max(1, Math.min(8, Math.round(span / 8.5 + velocityNorm)));
      for (let i = 0; i < count; i += 1) {
        const sx = Math.round((minX + span * Math.random()) / grid) * grid;
        const sy =
          Math.round((centerY + (Math.random() + Math.random() - 1) * height * 0.9) / grid) * grid;
        this.trailMotes.push({
          x: sx,
          y: sy,
          vx: -0.02,
          vy: 0,
          r: 1.5 + Math.random() * 0.9,
          born: now,
          life: 400 + Math.random() * 320,
          phase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.005,
          bright: Math.random() > 0.52,
          useSecondary: Math.random() > 0.55,
          angle: 0,
          style,
        });
      }
    } else if (style === "botanical") {
      const count = Math.max(1, Math.min(10, Math.round(span / 7 + velocityNorm * 1.2)));
      for (let i = 0; i < count; i += 1) {
        const spreadY = (Math.random() + Math.random() - 1) * height * 1.08;
        this.trailMotes.push({
          x: minX + span * Math.random() - Math.random() * 4,
          y: centerY + spreadY,
          vx: -(0.04 + Math.random() * 0.18) - velocityNorm * 0.08,
          vy: -(0.06 + Math.random() * 0.18),
          r: 0.65 + Math.random() * 0.95,
          born: now,
          life: 540 + Math.random() * 480,
          phase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.007 + Math.random() * 0.008,
          bright: Math.random() > 0.58,
          useSecondary: Math.random() > 0.58,
          angle: (Math.random() - 0.5) * 1.4,
          style,
        });
      }
    } else if (style === "dunes") {
      const count = Math.max(1, Math.min(12, Math.round(span / 6 + velocityNorm * 1.4)));
      for (let i = 0; i < count; i += 1) {
        const spreadY = (Math.random() + Math.random() - 1) * height * 1.05;
        this.trailMotes.push({
          x: minX + span * Math.random() - Math.random() * 4,
          y: centerY + spreadY,
          vx: -(0.12 + Math.random() * 0.24) - velocityNorm * 0.1,
          vy: (Math.random() - 0.58) * 0.22,
          r: 1.15 + Math.random() * 0.85,
          born: now,
          life: 440 + Math.random() * 420,
          phase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.009 + Math.random() * 0.009,
          bright: Math.random() > 0.52,
          useSecondary: Math.random() > 0.52,
          angle: 0,
          style,
        });
      }
    } else {
      const count = Math.max(1, Math.min(14, Math.round(span / 5.5 + velocityNorm * 1.6)));
      for (let i = 0; i < count; i += 1) {
        const spreadY = (Math.random() + Math.random() - 1) * height * 1.18;
        this.trailMotes.push({
          x: minX + span * Math.random() - Math.random() * 5,
          y: centerY + spreadY,
          vx: -(0.08 + Math.random() * 0.34) - velocityNorm * 0.18,
          vy: (Math.random() - 0.52) * 0.28,
          r: 0.45 + Math.random() * 0.72,
          born: now,
          life: 460 + Math.random() * 520,
          phase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.011 + Math.random() * 0.014,
          bright: Math.random() > 0.48,
          useSecondary: false,
          angle: 0,
          style,
        });
      }
    }

    if (this.trailMotes.length > MAX_TRAIL_MOTES) {
      this.trailMotes.splice(0, this.trailMotes.length - MAX_TRAIL_MOTES);
    }
  }

  private drawTrailMotes(
    ctx: CanvasRenderingContext2D,
    now: number,
    theme: ResolvedSuggestionTheme,
  ): void {
    const { primary, secondary, light } = theme;
    for (let i = this.trailMotes.length - 1; i >= 0; i -= 1) {
      const m = this.trailMotes[i]!;
      const age = now - m.born;
      if (age >= m.life) {
        this.trailMotes.splice(i, 1);
        continue;
      }
      const progress = age / m.life;

      if (m.style === "botanical") {
        m.x += m.vx + Math.sin(age * 0.006 + m.phase) * 0.13;
        m.y += m.vy;
        m.vx *= 0.975;
        m.vy *= 0.982;
      } else if (m.style === "dunes") {
        m.vx = m.vx * 0.955 + 0.012;
        m.y += m.vy;
        m.x += m.vx;
        m.vy *= 0.965;
      } else if (m.style === "halftone" || m.style === "blueprint" || m.style === "craft") {
        m.x += m.vx;
        m.y += m.vy;
        m.vx *= 0.94;
      } else {
        m.x += m.vx;
        m.y += m.vy;
        m.vx *= 0.965;
        m.vy *= 0.975;
      }

      const twinkle =
        m.style === "halftone" || m.style === "blueprint" || m.style === "craft"
          ? 1
          : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(age * m.twinkleSpeed + m.phase));
      const baseOpacity = m.style === "craft" ? (light ? 0.28 : 0.42) : light ? 0.55 : 0.92;
      const alpha = baseOpacity * Math.min(1, age / 55) * Math.pow(1 - progress, 1.65) * twinkle;
      if (alpha < 0.02) continue;

      const baseColor = m.useSecondary ? secondary : primary;
      const color =
        light || !m.bright
          ? baseColor
          : liftTowardWhite(baseColor, m.style === "stardust" ? 0.65 : 0.34);
      const px = m.x + CANVAS_PAD_X;
      const py = m.y + CANVAS_PAD_Y;

      if (m.style === "dunes") {
        const size = Math.max(1, m.r * (1 - progress * 0.32));
        ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
        ctx.fillRect(Math.round(px - size * 0.5), Math.round(py - size * 0.5), size, size);
      } else if (m.style === "halftone") {
        const r = Math.max(0.25, m.r * (1 - progress * 0.72));
        ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (m.style === "blueprint") {
        if (m.bright) {
          ctx.strokeStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
          ctx.lineWidth = 0.85;
          drawCrosshairTick(ctx, px, py, m.r * (1 - progress * 0.3));
        } else {
          ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, Math.max(0.45, m.r * 0.45 * (1 - progress * 0.35)), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (m.style === "botanical") {
        ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
        if (m.bright && m.useSecondary) {
          drawFourPointGlint(ctx, px, py, m.r * 1.45 * (1 - progress * 0.25), m.r * 0.36);
        } else if (typeof ctx.ellipse === "function") {
          const rx = m.r * (1 - progress * 0.25);
          ctx.beginPath();
          ctx.ellipse(px, py, rx * 1.25, rx * 0.72, m.angle + progress * 0.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(px, py, m.r * (1 - progress * 0.25), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (m.style === "craft") {
        const len = Math.max(1.2, m.r * (1 - progress * 0.35));
        ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
        ctx.fillRect(px - len * 0.5, py, len, 0.85);
      } else {
        if (m.bright && !light && alpha > 0.25) {
          ctx.fillStyle = `rgba(${primary.r},${primary.g},${primary.b},${(alpha * 0.24).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, m.r * 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, m.r * (1 - progress * 0.28), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawGlideCaret(
    ctx: CanvasRenderingContext2D,
    glideCaret: {
      readonly x: number;
      readonly y: number;
      readonly height: number;
      readonly env: number;
    },
    theme: ResolvedSuggestionTheme,
  ): void {
    const { style, primary: rgb, secondary, light } = theme;
    const px = glideCaret.x + CANVAS_PAD_X;
    const py = glideCaret.y + CANVAS_PAD_Y;

    ctx.save();
    if (style === "craft") {
      if (glideCaret.env > 0.01) {
        const feather = ctx.createLinearGradient(px - 22, py, px + 2, py);
        const sheenColor = light ? secondary : liftTowardWhite(secondary, 0.15);
        feather.addColorStop(0, `rgba(${sheenColor.r},${sheenColor.g},${sheenColor.b},0)`);
        feather.addColorStop(
          1,
          `rgba(${sheenColor.r},${sheenColor.g},${sheenColor.b},${((light ? 0.26 : 0.22) * glideCaret.env).toFixed(3)})`,
        );
        ctx.fillStyle = feather;
        ctx.fillRect(px - 22, py - 1, 24, glideCaret.height + 2);
      }
      ctx.shadowColor = `rgba(${rgb.r},${rgb.g},${rgb.b},${light ? 0.18 : 0.42})`;
      ctx.shadowBlur = (light ? 2.5 : 4.5) + (light ? 1 : 2) * glideCaret.env;
      ctx.fillStyle = `rgb(${rgb.r},${rgb.g},${rgb.b})`;
      ctx.fillRect(px - 1, py, 2, glideCaret.height);
      ctx.restore();
      return;
    }

    if (glideCaret.env > 0.01) {
      const haloColor = style === "botanical" && !light ? secondary : rgb;
      const cg = ctx.createRadialGradient(
        px,
        py + glideCaret.height * 0.5,
        0,
        px,
        py + glideCaret.height * 0.5,
        20,
      );
      cg.addColorStop(
        0,
        `rgba(${haloColor.r},${haloColor.g},${haloColor.b},${((light ? 0.22 : 0.46) * glideCaret.env).toFixed(3)})`,
      );
      cg.addColorStop(1, `rgba(${haloColor.r},${haloColor.g},${haloColor.b},0)`);
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(px, py + glideCaret.height * 0.5, 20, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.shadowColor = `rgba(${rgb.r},${rgb.g},${rgb.b},${light ? 0.38 : 0.84})`;
    ctx.shadowBlur = (light ? 6 : 11) + (light ? 3 : 5) * glideCaret.env;
    const mix = !light ? glideCaret.env : 0;
    const caretColor = liftTowardWhite(rgb, 0.48 * mix);
    ctx.fillStyle = `rgb(${caretColor.r},${caretColor.g},${caretColor.b})`;

    if (style === "dunes") {
      ctx.fillRect(px - 1, py, 2, glideCaret.height);
    } else if (style === "blueprint") {
      ctx.fillRect(px - 1, py, 2, glideCaret.height);
      if (glideCaret.env > 0.05) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = `rgba(${caretColor.r},${caretColor.g},${caretColor.b},${(0.75 * glideCaret.env).toFixed(3)})`;
        ctx.fillRect(px - 2.5, py, 5, 0.9);
        ctx.fillRect(px - 2.5, py + glideCaret.height - 0.9, 5, 0.9);
      }
    } else {
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(px - 1, py, 2, glideCaret.height, 1);
      } else {
        ctx.rect(px - 1, py, 2, glideCaret.height);
      }
      ctx.fill();
    }
    ctx.restore();
  }

  private applyMaterializeMask(
    glide: AcceptGlideState,
    segIndex: number,
    curX: number,
    rawT: number,
  ): void {
    const seg = glide.segments[segIndex];
    if (!seg) return;
    const finishPad = REVEAL_FEATHER_PX * 0.65 * Math.pow(rawT, 2.2);
    const revealPx = Math.max(0, curX - glide.stageOriginX) + finishPad;
    const solidStop = Math.max(0, revealPx - REVEAL_FEATHER_PX * 0.35).toFixed(1);
    const fadeStop = (revealPx + REVEAL_FEATHER_PX * 0.65).toFixed(1);
    const horizontalMask = `linear-gradient(90deg, #000 0px, #000 ${solidStop}px, transparent ${fadeStop}px)`;

    if (glide.segments.length <= 1) {
      glide.solidLayer.style.webkitMaskImage = horizontalMask;
      glide.solidLayer.style.maskImage = horizontalMask;
      glide.solidLayer.style.webkitMaskPosition = "";
      glide.solidLayer.style.maskPosition = "";
      glide.solidLayer.style.webkitMaskSize = "";
      glide.solidLayer.style.maskSize = "";
      glide.solidLayer.style.webkitMaskRepeat = "";
      glide.solidLayer.style.maskRepeat = "";
      glide.solidLayer.style.webkitMaskComposite = "";
      glide.solidLayer.style.maskComposite = "";
      return;
    }

    const lineTop = Math.max(0, seg.top - glide.stageOriginY);
    const lineHeight = Math.max(16, seg.bottom - seg.top + 4);
    const aboveMask = `linear-gradient(180deg, #000 0px, #000 ${lineTop.toFixed(1)}px, transparent ${lineTop.toFixed(1)}px)`;
    const combined = `${aboveMask}, ${horizontalMask}`;
    const sizes = `100% 100%, 100% ${lineHeight.toFixed(1)}px`;
    const positions = `0px 0px, 0px ${lineTop.toFixed(1)}px`;
    glide.solidLayer.style.webkitMaskImage = combined;
    glide.solidLayer.style.maskImage = combined;
    glide.solidLayer.style.webkitMaskSize = sizes;
    glide.solidLayer.style.maskSize = sizes;
    glide.solidLayer.style.webkitMaskPosition = positions;
    glide.solidLayer.style.maskPosition = positions;
    glide.solidLayer.style.webkitMaskRepeat = "no-repeat, no-repeat";
    glide.solidLayer.style.maskRepeat = "no-repeat, no-repeat";
    glide.solidLayer.style.webkitMaskComposite = "source-over";
    glide.solidLayer.style.maskComposite = "add";
  }

  private readonly onFrame = (now: number): void => {
    this.rafId = null;
    if (this.disposed || this.reducedMotion || this.windowHidden) return;
    const ctx = this.ctx;
    if (!ctx) return;

    const isHighRateMotion =
      this.acceptGlide !== null || this.rimWave !== null || this.trailMotes.length > 0;
    // Throttle stationary idle breathing aura to ~30fps while keeping hover/glide/rim full-rate.
    if (
      !isHighRateMotion &&
      !this.pointerInCard &&
      this.hoverMix <= 0.02 &&
      this.lastWaitingDrawAt > 0 &&
      now - this.lastWaitingDrawAt < 33
    ) {
      if (this.hasActiveWork()) {
        this.rafId = raf(this.onFrame);
      }
      return;
    }

    const surfaceRect = this.surface.getBoundingClientRect();
    this.cachedSurfaceRect = surfaceRect;
    this.cachedSurfaceRectAt = now;
    const { width, height } = this.resizeCanvas(surfaceRect);
    ctx.clearRect(0, 0, width, height);

    const theme = this.getTheme();
    this.syncStyleAttribute(theme.style);

    const breathWave = readWeftCoBreathWave(now);
    const typingHold =
      this.acceptGlide !== null ? 1 : 1 - smoothstep(140, 420, now - this.lastCaretMoveAt);
    const coBreath = breathWave + (1 - breathWave) * typingHold;

    const editor = this.findEditor();
    const isFocused =
      editor !== null &&
      document.activeElement instanceof Node &&
      editor.contains(document.activeElement);
    const activeCoBreath = isFocused || this.pointerInCard;

    this.hoverMix += ((this.pointerInCard ? 1 : 0) - this.hoverMix) * 0.1;
    if (this.pointerInCard) {
      this.pointerSmoothX += (this.pointerX - this.pointerSmoothX) * 0.18;
      this.pointerSmoothY += (this.pointerY - this.pointerSmoothY) * 0.18;
    }

    // 1) Waiting suggestion: batch layout reads BEFORE style write to avoid Read->Write->Read reflow.
    const suggestionTextEl = this.acceptGlide === null ? this.findSuggestionText() : null;
    const suggestionContent = suggestionTextEl?.textContent ?? "";
    if (suggestionTextEl && suggestionContent.length > 0) {
      if (suggestionContent !== this.lastSuggestionText) {
        this.lastSuggestionText = suggestionContent;
        this.suggestionRevealAt = now;
        this.lastBreathValue = "";
      }
      const lineRects = measureElementLineRects(suggestionTextEl, surfaceRect);
      const caretPt =
        isFocused && editor ? measureFocusedCaretInSurface(this.surface, editor) : null;

      const rev =
        1 - Math.pow(1 - Math.min(1, Math.max(0, (now - this.suggestionRevealAt) / 420)), 3);
      const textBreath =
        (activeCoBreath ? 0.6 : 0.68) +
        (activeCoBreath ? 0.4 : 0.28) * coBreath +
        this.hoverMix * 0.06;
      const nextBreath = Math.min(1, textBreath).toFixed(3);
      if (nextBreath !== this.lastBreathValue) {
        this.lastBreathValue = nextBreath;
        suggestionTextEl.style.setProperty("--weft-suggestion-breath", nextBreath);
      }

      const auraBreath = 0.58 + 0.42 * coBreath + this.hoverMix * 0.14;
      for (const rect of lineRects) {
        this.drawStyledAura(
          ctx,
          rect.x + rect.w * 0.5,
          rect.y + rect.h * 0.5,
          Math.max(82, rect.w * 0.62),
          Math.max(28, rect.h * 1.5),
          rev * auraBreath,
          now,
          coBreath,
          theme,
        );
      }

      if (caretPt) {
        this.drawStyledAura(
          ctx,
          caretPt.x + 8,
          caretPt.y,
          44,
          24,
          rev * (0.38 + 0.62 * coBreath) * 0.72,
          now,
          coBreath,
          theme,
        );
      }

      if (this.hoverMix > 0.02) {
        this.drawStyledAura(
          ctx,
          this.pointerSmoothX,
          this.pointerSmoothY,
          64,
          30,
          rev * this.hoverMix * (0.42 + 0.58 * coBreath) * 0.68,
          now,
          coBreath,
          theme,
        );
      }
      this.lastWaitingDrawAt = now;
    } else if (this.acceptGlide === null) {
      this.lastSuggestionText = null;
      this.lastWaitingDrawAt = 0;
      this.lastBreathValue = "";
    }

    // 2) Active 820ms Tab accept glide: curved caret + moving aura + synced text reveal + trailing motes
    let glideCaret: {
      readonly x: number;
      readonly y: number;
      readonly height: number;
      readonly env: number;
    } | null = null;

    if (this.acceptGlide) {
      const glide = this.acceptGlide;
      const rawT = (now - glide.startTime) / glide.duration;
      if (rawT >= 1) {
        this.finishAcceptGlide();
      } else {
        const eased = easePromptSuggestionGlide(rawT);
        const distAlong = eased * glide.totalLength;
        let segIdx = glide.segments.length - 1;
        for (let i = 0; i < glide.segments.length; i += 1) {
          const s = glide.segments[i]!;
          if (distAlong <= s.cumEnd || i === glide.segments.length - 1) {
            segIdx = i;
            break;
          }
        }
        const seg = glide.segments[segIdx]!;
        const localProgress = Math.max(0, Math.min(1, (distAlong - seg.cumStart) / seg.width));
        const curX = seg.startX + seg.width * localProgress;
        const curY = seg.centerY;

        if (segIdx !== glide.lastSegmentIndex) {
          glide.lastSegmentIndex = segIdx;
          glide.lastX = seg.startX;
          glide.lastMoteSpawnX = seg.startX;
        }
        const deltaX = Math.max(0, curX - glide.lastX);
        glide.lastX = curX;
        glide.lastY = curY;
        glide.rawT = rawT;

        this.applyMaterializeMask(glide, segIdx, curX, rawT);

        const remSpan = Math.max(48, seg.endX - curX);
        const handoff = smoothstep(0, 0.28, rawT);
        const targetCx = curX + Math.min(24, remSpan * 0.22);
        const nebulaCx = glide.idleCx + (targetCx - glide.idleCx) * handoff;
        const nebulaCy = glide.idleCy + (curY - 2 - glide.idleCy) * handoff;
        const env =
          (0.94 + 0.14 * Math.sin(Math.min(1, rawT) * Math.PI)) * (1 - smoothstep(0.58, 1, rawT));
        this.drawStyledAura(
          ctx,
          nebulaCx,
          nebulaCy,
          Math.max(66, Math.min(126, 62 + remSpan * 0.38)),
          34,
          env,
          now,
          coBreath,
          theme,
        );

        if (curX - glide.lastMoteSpawnX >= 4.5 || deltaX > 1.2) {
          this.spawnTrailMotes(
            glide.lastMoteSpawnX,
            curX,
            curY,
            seg.height,
            Math.min(1.5, deltaX / 7.5),
            now,
            theme.style,
          );
          glide.lastMoteSpawnX = curX;
        }

        glideCaret = {
          x: curX,
          y: curY - seg.height * 0.5,
          height: seg.height,
          env: Math.sin(Math.min(1, rawT) * Math.PI),
        };
      }
    }

    // 3) Traveling 1px specular border sheen + soft outer bloom coupled to the glide curve
    if (this.rimWave) {
      const rw = this.rimWave;
      const elapsed = now - rw.startTime;
      const total = rw.glideDuration + rw.tailDuration;
      if (elapsed >= total) {
        this.clearRimWave();
      } else {
        const gT = Math.min(1, Math.max(0, elapsed / rw.glideDuration));
        const easedPos = easePromptSuggestionGlide(gT);
        const rimX = rw.startX + (rw.endX - rw.startX) * easedPos;
        const tailT = Math.min(1, Math.max(0, (elapsed - rw.glideDuration) / rw.tailDuration));
        const tailSpread = 1 - Math.pow(1 - tailT, 2.4);
        const intensity = computeRimEnvelope(elapsed, rw.glideDuration, rw.tailDuration);

        const rimRx = 140 + easedPos * 64 + tailSpread * 180;
        const rimRy = 86 + easedPos * 26 + tailSpread * 68;
        const rimAlpha = Math.min(1, (theme.light ? 0.72 : 0.96) * intensity * theme.rimScale);
        const bloomAlpha = Math.min(
          0.65,
          (theme.light ? 0.2 : 0.44) * intensity * theme.bloomScale,
        );

        this.rimGlow.style.setProperty("--weft-rim-x", `${rimX.toFixed(1)}px`);
        this.rimGlow.style.setProperty("--weft-rim-rx", `${rimRx.toFixed(1)}px`);
        this.rimGlow.style.setProperty("--weft-rim-ry", `${rimRy.toFixed(1)}px`);
        this.rimGlow.style.opacity = rimAlpha.toFixed(3);

        this.outerBloom.style.setProperty("--weft-rim-x", `${rimX.toFixed(1)}px`);
        this.outerBloom.style.setProperty("--weft-bloom-rx", `${(rimRx + 24).toFixed(1)}px`);
        this.outerBloom.style.setProperty("--weft-bloom-ry", `${(rimRy + 12).toFixed(1)}px`);
        this.outerBloom.style.opacity = bloomAlpha.toFixed(3);
      }
    }

    // 4) Render drifting themed trailing motes
    this.drawTrailMotes(ctx, now, theme);

    // 5) Render themed gliding caret while Tab accept is in flight
    if (glideCaret) {
      this.drawGlideCaret(ctx, glideCaret, theme);
    }

    if (this.hasActiveWork()) {
      this.rafId = raf(this.onFrame);
    }
  };
}

function nodeMayContainSurface(node: Node): boolean {
  if (!(node instanceof HTMLElement)) return false;
  if (
    node.classList.contains("dsr_tk") ||
    node.classList.contains("weft-suggestion-materialize") ||
    node.classList.contains("weft-suggestion-vapor") ||
    node.classList.contains("weft-suggestion-canvas") ||
    node.classList.contains("weft-suggestion-rim") ||
    node.classList.contains("weft-suggestion-bloom")
  ) {
    return false;
  }
  if (node.matches(SURFACE_SELECTOR)) return true;
  if (node.childElementCount === 0) return false;
  return node.querySelector(SURFACE_SELECTOR) !== null;
}

class PromptSuggestionMotionManager {
  private readonly controllers = new Map<HTMLElement, PromptSuggestionSurfaceController>();
  private readonly domObserver: MutationObserver | null;
  private readonly unwatchTheme: () => void;
  private readonly unwatchReduced: () => void;
  private scanRaf: number | null = null;
  private reducedMotion = false;
  private disposed = false;

  constructor() {
    this.unwatchReduced = watchReducedMotion((reduced) => {
      this.reducedMotion = reduced;
      for (const ctrl of this.controllers.values()) {
        ctrl.setReducedMotion(reduced);
      }
    });

    if (typeof MutationObserver === "function" && document.body) {
      this.domObserver = new MutationObserver((records) => {
        if (this.disposed) return;
        let needsScan = false;
        let hasInertChange = false;

        for (const surface of this.controllers.keys()) {
          if (!surface.isConnected) {
            needsScan = true;
            break;
          }
        }

        for (const record of records) {
          if (record.type === "attributes" && record.attributeName === "inert") {
            hasInertChange = true;
            continue;
          }
          if (record.type === "childList" && !needsScan) {
            for (const node of record.addedNodes) {
              if (nodeMayContainSurface(node)) {
                needsScan = true;
                break;
              }
            }
          }
        }

        if (needsScan) this.scheduleScan();
        if (hasInertChange) {
          for (const ctrl of this.controllers.values()) ctrl.syncInertState();
        }
      });
      this.domObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["inert"],
      });
    } else {
      this.domObserver = null;
    }

    this.unwatchTheme = observeWeftThemeChanges(() => {
      if (this.disposed) return;
      for (const ctrl of this.controllers.values()) {
        ctrl.handleThemeChange();
      }
    });

    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.scan();
  }

  private scheduleScan(): void {
    if (this.disposed || this.scanRaf !== null) return;
    this.scanRaf = raf(() => {
      this.scanRaf = null;
      if (this.disposed) return;
      this.scan();
      for (const ctrl of this.controllers.values()) ctrl.syncInertState();
    });
  }

  private readonly onVisibilityChange = (): void => {
    const hidden = document.visibilityState === "hidden";
    for (const ctrl of this.controllers.values()) {
      ctrl.setWindowHidden(hidden);
    }
  };

  scan(): void {
    if (this.scanRaf !== null) {
      caf(this.scanRaf);
      this.scanRaf = null;
    }
    const live = new Set(document.querySelectorAll<HTMLElement>(SURFACE_SELECTOR));
    for (const [surface, ctrl] of this.controllers) {
      if (!live.has(surface)) {
        ctrl.dispose();
        this.controllers.delete(surface);
      }
    }
    for (const surface of live) {
      if (!this.controllers.has(surface)) {
        const ctrl = new PromptSuggestionSurfaceController(surface);
        ctrl.setReducedMotion(this.reducedMotion);
        ctrl.setWindowHidden(document.visibilityState === "hidden");
        this.controllers.set(surface, ctrl);
      }
    }
  }

  resolveController(container: HTMLElement | null): PromptSuggestionSurfaceController | null {
    this.scan();
    if (!container) return null;
    const surface = container.matches(SURFACE_SELECTOR)
      ? container
      : (container.querySelector<HTMLElement>(SURFACE_SELECTOR) ??
        container.closest<HTMLElement>(SURFACE_SELECTOR));
    if (!surface) return null;
    let ctrl = this.controllers.get(surface);
    if (!ctrl) {
      ctrl = new PromptSuggestionSurfaceController(surface);
      ctrl.setReducedMotion(this.reducedMotion);
      this.controllers.set(surface, ctrl);
    }
    return ctrl;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.scanRaf !== null) {
      caf(this.scanRaf);
      this.scanRaf = null;
    }
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.unwatchReduced();
    this.unwatchTheme();
    this.domObserver?.disconnect();
    for (const ctrl of this.controllers.values()) {
      ctrl.dispose();
    }
    this.controllers.clear();
  }
}

let activeManager: PromptSuggestionMotionManager | null = null;

export function startPromptSuggestionMotion(): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};
  if (!document.body || !document.documentElement) return () => {};
  activeManager?.dispose();
  const manager = new PromptSuggestionMotionManager();
  activeManager = manager;
  return () => {
    manager.dispose();
    if (activeManager === manager) activeManager = null;
  };
}

export function triggerWeftPromptSuggestionAccept(
  container: HTMLElement | null,
  detail: PromptSuggestionAcceptDetail,
): void {
  activeManager?.resolveController(container)?.triggerAccept(detail);
}

export function triggerWeftPromptSubmitVapor(container: HTMLElement | null, text: string): void {
  activeManager?.resolveController(container)?.triggerSubmitVapor(text);
}
