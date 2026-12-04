import "./prompt-suggestion-motion.css";
import { readWeftCoBreathWave, setCometCaretSuppressed } from "./cometCaret";

const SURFACE_SELECTOR = '[data-chat-composer-main-surface="true"]';
const EDITOR_STAGE_SELECTOR = '[data-weft-editor-stage="true"]';
const EDITOR_SELECTOR =
  '.composer-tiptap[contenteditable="true"], [data-testid="composer-editor"][contenteditable="true"]';
const SUGGESTION_ROOT_SELECTOR = '[data-weft-prompt-suggestion="true"]';
const SUGGESTION_TEXT_SELECTOR = '[data-weft-suggestion-text="true"]';

const CANVAS_PAD_X = 14;
const CANVAS_PAD_Y = 22;

export const PROMPT_SUGGESTION_GLIDE_MS = 820;
const RIM_TAIL_RATIO = 0.62;
const REVEAL_FEATHER_PX = 28;
const MAX_TRAIL_MOTES = 260;
const MAX_VAPOR_LENGTH = 280;
const MAX_VAPOR_NEWLINES = 3;

const DEFAULT_DARK_RGB: Rgb = { r: 158, g: 124, b: 248 };
const DEFAULT_LIGHT_RGB: Rgb = { r: 107, g: 44, b: 245 };

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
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

let colorProbeCtx: CanvasRenderingContext2D | null | undefined;
let cachedAccentKey: string | null = null;
let cachedAccentRgb: Rgb | null = null;

function parseCssColorToRgb(raw: string): Rgb | null {
  const text = raw.trim();
  if (!text) return null;
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(text);
  if (hex !== null) {
    const digits = hex[1]!;
    if (digits.length === 3) {
      return {
        r: Number.parseInt(digits[0]! + digits[0]!, 16),
        g: Number.parseInt(digits[1]! + digits[1]!, 16),
        b: Number.parseInt(digits[2]! + digits[2]!, 16),
      };
    }
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16),
    };
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(text);
  if (rgb !== null) {
    return {
      r: Math.max(0, Math.min(255, Number(rgb[1]))),
      g: Math.max(0, Math.min(255, Number(rgb[2]))),
      b: Math.max(0, Math.min(255, Number(rgb[3]))),
    };
  }
  if (colorProbeCtx === undefined && typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    colorProbeCtx = c.getContext("2d", { willReadFrequently: true });
  }
  if (!colorProbeCtx) return null;
  colorProbeCtx.clearRect(0, 0, 1, 1);
  colorProbeCtx.fillStyle = "rgba(0, 0, 0, 0)";
  colorProbeCtx.fillStyle = text;
  colorProbeCtx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = colorProbeCtx.getImageData(0, 0, 1, 1).data;
  if (a === 0 || r === undefined || g === undefined || b === undefined) return null;
  return { r, g, b };
}

function resolveThemeAccentRgb(): Rgb {
  const isDark = document.documentElement.classList.contains("dark");
  const fallback = isDark ? DEFAULT_DARK_RGB : DEFAULT_LIGHT_RGB;
  try {
    const rootStyle = window.getComputedStyle(document.documentElement);
    const raw =
      rootStyle.getPropertyValue("--app-theme-accent").trim() ||
      rootStyle.getPropertyValue("--primary").trim();
    if (!raw) return fallback;
    const key = `${isDark ? "d" : "l"}|${raw}`;
    if (key === cachedAccentKey && cachedAccentRgb !== null) return cachedAccentRgb;
    let resolved = parseCssColorToRgb(raw);
    if (resolved === null) {
      const probe = document.createElement("span");
      probe.style.display = "none";
      probe.style.color = "var(--app-theme-accent, var(--primary))";
      (document.body ?? document.documentElement).appendChild(probe);
      const computed = window.getComputedStyle(probe).color;
      probe.remove();
      resolved = parseCssColorToRgb(computed);
    }
    if (resolved !== null) {
      cachedAccentKey = key;
      cachedAccentRgb = resolved;
      return resolved;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function isLightSurface(): boolean {
  return !document.documentElement.classList.contains("dark");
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

class PromptSuggestionSurfaceController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly rimGlow: HTMLDivElement;
  private readonly outerBloom: HTMLDivElement;
  private readonly bloomHost: HTMLElement;
  private readonly mutationObserver: MutationObserver | null;

  private rafId: number | null = null;
  private disposed = false;
  private reducedMotion = false;
  private windowHidden = false;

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

    this.rimGlow = document.createElement("div");
    this.rimGlow.className = "weft-suggestion-rim";
    this.rimGlow.setAttribute("aria-hidden", "true");

    this.outerBloom = document.createElement("div");
    this.outerBloom.className = "weft-suggestion-bloom";
    this.outerBloom.setAttribute("aria-hidden", "true");

    this.surface.appendChild(this.canvas);
    this.surface.appendChild(this.rimGlow);

    const composerHost = this.surface.closest<HTMLElement>('[data-slot="composer-host"]');
    this.bloomHost = composerHost ?? this.surface;
    if (composerHost) {
      composerHost.insertBefore(this.outerBloom, composerHost.firstChild);
    } else {
      this.outerBloom.style.zIndex = "-1";
      this.surface.insertBefore(this.outerBloom, this.surface.firstChild);
    }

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

    this.checkWorkAndWake();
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
    if (this.disposed || this.reducedMotion || this.windowHidden) return false;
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
    if (this.disposed || this.reducedMotion || this.windowHidden || this.rafId !== null) return;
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
    this.pointerX = event.clientX - rect.left;
    this.pointerY = event.clientY - rect.top;
    if (!this.pointerInCard) {
      this.pointerSmoothX = this.pointerX;
      this.pointerSmoothY = this.pointerY;
    }
    this.pointerInCard = true;
    this.checkWorkAndWake();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const rect = this.surface.getBoundingClientRect();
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

  private resizeCanvas(): { readonly width: number; readonly height: number } {
    const rect = this.canvas.getBoundingClientRect();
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

  private drawNebulaAndMicroDots(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    intensity: number,
    now: number,
    rgb: Rgb,
    light: boolean,
  ): void {
    if (intensity <= 0.01 || rx <= 1 || ry <= 1) return;
    const pxCx = cx + CANVAS_PAD_X;
    const pxCy = cy + CANVAS_PAD_Y;

    ctx.save();
    ctx.translate(pxCx, pxCy);
    ctx.scale(1, ry / rx);
    const baseAlpha = (light ? 0.14 : 0.34) * intensity;
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grad.addColorStop(
      0,
      `rgba(${rgb.r},${rgb.g},${rgb.b},${Math.min(0.68, baseAlpha).toFixed(3)})`,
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

  private spawnTrailMotes(
    prevX: number,
    curX: number,
    centerY: number,
    height: number,
    velocityNorm: number,
    now: number,
  ): void {
    const span = Math.max(6, Math.abs(curX - prevX));
    const minX = Math.min(prevX, curX);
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
      });
    }
    if (this.trailMotes.length > MAX_TRAIL_MOTES) {
      this.trailMotes.splice(0, this.trailMotes.length - MAX_TRAIL_MOTES);
    }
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

    const { width, height } = this.resizeCanvas();
    ctx.clearRect(0, 0, width, height);

    const rgb = resolveThemeAccentRgb();
    const light = isLightSurface();
    const surfaceRect = this.surface.getBoundingClientRect();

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

    // 1) Waiting suggestion: crisp pale co-breathing text + surrounding stardust + caret/mouse co-breath
    const suggestionTextEl = this.acceptGlide === null ? this.findSuggestionText() : null;
    const suggestionContent = suggestionTextEl?.textContent ?? "";
    if (suggestionTextEl && suggestionContent.length > 0) {
      if (suggestionContent !== this.lastSuggestionText) {
        this.lastSuggestionText = suggestionContent;
        this.suggestionRevealAt = now;
      }
      const rev =
        1 - Math.pow(1 - Math.min(1, Math.max(0, (now - this.suggestionRevealAt) / 420)), 3);
      const textBreath =
        (activeCoBreath ? 0.6 : 0.68) +
        (activeCoBreath ? 0.4 : 0.28) * coBreath +
        this.hoverMix * 0.06;
      suggestionTextEl.style.setProperty(
        "--weft-suggestion-breath",
        Math.min(1, textBreath).toFixed(3),
      );

      const auraBreath = 0.58 + 0.42 * coBreath + this.hoverMix * 0.14;
      const lineRects = measureElementLineRects(suggestionTextEl, surfaceRect);
      for (const rect of lineRects) {
        this.drawNebulaAndMicroDots(
          ctx,
          rect.x + rect.w * 0.5,
          rect.y + rect.h * 0.5,
          Math.max(82, rect.w * 0.62),
          Math.max(28, rect.h * 1.5),
          rev * auraBreath,
          now,
          rgb,
          light,
        );
      }

      if (isFocused && editor) {
        const caretPt = measureFocusedCaretInSurface(this.surface, editor);
        if (caretPt) {
          this.drawNebulaAndMicroDots(
            ctx,
            caretPt.x + 8,
            caretPt.y,
            44,
            24,
            rev * (0.38 + 0.62 * coBreath) * 0.72,
            now,
            rgb,
            light,
          );
        }
      }

      if (this.hoverMix > 0.02) {
        this.drawNebulaAndMicroDots(
          ctx,
          this.pointerSmoothX,
          this.pointerSmoothY,
          64,
          30,
          rev * this.hoverMix * (0.42 + 0.58 * coBreath) * 0.68,
          now,
          rgb,
          light,
        );
      }
    } else if (this.acceptGlide === null) {
      this.lastSuggestionText = null;
    }

    // 2) Active 820ms Tab accept glide: curved caret + moving nebula + synced text reveal + trailing motes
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
        this.drawNebulaAndMicroDots(
          ctx,
          nebulaCx,
          nebulaCy,
          Math.max(66, Math.min(126, 62 + remSpan * 0.38)),
          34,
          env,
          now,
          rgb,
          light,
        );

        if (curX - glide.lastMoteSpawnX >= 4.5 || deltaX > 1.2) {
          this.spawnTrailMotes(
            glide.lastMoteSpawnX,
            curX,
            curY,
            seg.height,
            Math.min(1.5, deltaX / 7.5),
            now,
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
        const rimAlpha = Math.min(1, (light ? 0.72 : 0.96) * intensity);
        const bloomAlpha = Math.min(0.65, (light ? 0.2 : 0.44) * intensity);

        this.rimGlow.style.setProperty("--weft-rim-x", `${rimX.toFixed(1)}px`);
        this.rimGlow.style.setProperty("--weft-rim-rx", `${rimRx.toFixed(1)}px`);
        this.rimGlow.style.setProperty("--weft-rim-ry", `${rimRy.toFixed(1)}px`);
        this.rimGlow.style.opacity = rimAlpha.toFixed(3);

        this.outerBloom.style.setProperty("--weft-rim-x", `${(rimX + 14).toFixed(1)}px`);
        this.outerBloom.style.setProperty("--weft-bloom-rx", `${(rimRx + 36).toFixed(1)}px`);
        this.outerBloom.style.setProperty("--weft-bloom-ry", `${(rimRy + 16).toFixed(1)}px`);
        this.outerBloom.style.opacity = bloomAlpha.toFixed(3);
      }
    }

    // 4) Render drifting trailing stardust motes
    for (let i = this.trailMotes.length - 1; i >= 0; i -= 1) {
      const m = this.trailMotes[i]!;
      const age = now - m.born;
      if (age >= m.life) {
        this.trailMotes.splice(i, 1);
        continue;
      }
      const progress = age / m.life;
      m.x += m.vx;
      m.y += m.vy;
      m.vx *= 0.965;
      m.vy *= 0.975;
      const alpha =
        (light ? 0.55 : 0.92) *
        Math.min(1, age / 55) *
        Math.pow(1 - progress, 1.65) *
        (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(age * m.twinkleSpeed + m.phase)));
      if (alpha < 0.02) continue;

      const cr = light ? rgb.r : m.bright ? Math.min(255, Math.round(rgb.r * 0.35 + 170)) : rgb.r;
      const cg = light ? rgb.g : m.bright ? Math.min(255, Math.round(rgb.g * 0.35 + 170)) : rgb.g;
      const cb = light ? rgb.b : m.bright ? Math.min(255, Math.round(rgb.b * 0.35 + 170)) : rgb.b;
      const px = m.x + CANVAS_PAD_X;
      const py = m.y + CANVAS_PAD_Y;

      if (m.bright && !light && alpha > 0.25) {
        ctx.fillStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${(alpha * 0.24).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, m.r * 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, m.r * (1 - progress * 0.28), 0, Math.PI * 2);
      ctx.fill();
    }

    // 5) Render clean luminous gliding caret while Tab accept is in flight
    if (glideCaret) {
      const px = glideCaret.x + CANVAS_PAD_X;
      const py = glideCaret.y + CANVAS_PAD_Y;
      ctx.save();
      if (glideCaret.env > 0.01) {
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
          `rgba(${rgb.r},${rgb.g},${rgb.b},${((light ? 0.24 : 0.5) * glideCaret.env).toFixed(3)})`,
        );
        cg.addColorStop(1, `rgba(${rgb.r},${rgb.g},${rgb.b},0)`);
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(px, py + glideCaret.height * 0.5, 20, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.shadowColor = `rgba(${rgb.r},${rgb.g},${rgb.b},${light ? 0.4 : 0.88})`;
      ctx.shadowBlur = (light ? 7 : 12) + (light ? 3 : 5) * glideCaret.env;
      const mix = !light ? glideCaret.env : 0;
      const hr = Math.min(255, Math.round(rgb.r + (255 - rgb.r) * 0.5 * mix));
      const hg = Math.min(255, Math.round(rgb.g + (255 - rgb.g) * 0.5 * mix));
      const hb = Math.min(255, Math.round(rgb.b + (255 - rgb.b) * 0.5 * mix));
      ctx.fillStyle = `rgb(${hr},${hg},${hb})`;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(px - 1, py, 2, glideCaret.height, 1);
      } else {
        ctx.rect(px - 1, py, 2, glideCaret.height);
      }
      ctx.fill();
      ctx.restore();
    }

    if (this.hasActiveWork()) {
      this.rafId = raf(this.onFrame);
    }
  };
}

class PromptSuggestionMotionManager {
  private readonly controllers = new Map<HTMLElement, PromptSuggestionSurfaceController>();
  private readonly domObserver: MutationObserver | null;
  private readonly themeObserver: MutationObserver | null;
  private readonly unwatchReduced: () => void;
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
      this.domObserver = new MutationObserver(() => {
        if (!this.disposed) this.scan();
      });
      this.domObserver.observe(document.body, { childList: true, subtree: true });
    } else {
      this.domObserver = null;
    }

    if (typeof MutationObserver === "function") {
      this.themeObserver = new MutationObserver(() => {
        cachedAccentKey = null;
        cachedAccentRgb = null;
      });
      this.themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style", "data-theme-id"],
      });
    } else {
      this.themeObserver = null;
    }

    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.scan();
  }

  private readonly onVisibilityChange = (): void => {
    const hidden = document.visibilityState === "hidden";
    for (const ctrl of this.controllers.values()) {
      ctrl.setWindowHidden(hidden);
    }
  };

  scan(): void {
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
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.unwatchReduced();
    this.domObserver?.disconnect();
    this.themeObserver?.disconnect();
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
