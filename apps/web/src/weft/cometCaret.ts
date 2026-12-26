import "./comet-caret.css";
import {
  DEFAULT_DARK_ACCENT_HEX,
  DEFAULT_LIGHT_ACCENT_HEX,
  hexToRgbChannels,
  observeWeftThemeChanges,
  resolveThemeColorHex,
  WEFT_CARET_COLOR_PROPS,
} from "./themeTokens";

type CursorSize = "small" | "medium" | "large";

interface CursorSettings {
  readonly enabled: boolean;
  readonly trail: boolean;
  readonly color: string;
  readonly size: CursorSize;
}

interface CaretRect {
  readonly left: number;
  readonly top: number;
  readonly height: number;
}

interface PointerPoint {
  readonly x: number;
  readonly y: number;
  readonly at: number;
}

interface TrailPoint {
  readonly x: number;
  readonly y: number;
}

interface DirtyRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface DrawnSnapshot {
  readonly x: number;
  readonly y: number;
  readonly h: number;
  readonly alpha: number;
  readonly color: string;
  readonly moving: boolean;
  readonly hasTrail: boolean;
}

const COMET_WIDTH: Readonly<Record<CursorSize, number>> = {
  small: 1.5,
  medium: 2,
  large: 2.5,
};
const COMET_TRAIL: Readonly<Record<CursorSize, number>> = {
  small: 5,
  medium: 7,
  large: 10,
};
const COMET_SMOOTHNESS = 0.2;
const SNAP_EPSILON = 0.1;
const COMET_MOVE_THRESHOLD = 0.2;
const BREATH_DELAY_MS = 400;
const BREATH_PERIOD_MS = 1400;
const CO_BREATH_PERIOD_MS = 2200;
const BREATH_MIN_ALPHA = 0.35;
const BREATH_MAX_ALPHA = 1;
const SHADOW_CLEAR_PAD = 18;

const CO_BREATH_EPOCH = typeof performance !== "undefined" ? performance.now() : Date.now();

/** Continuous shared breathing wave (0..1) so caret, pale ghost suggestion, and stardust breathe in unison. */
export function readWeftCoBreathWave(now: number): number {
  return 0.5 + 0.5 * Math.cos(((now - CO_BREATH_EPOCH) / CO_BREATH_PERIOD_MS) * Math.PI * 2);
}

function composerHasPromptSuggestion(composer: HTMLElement): boolean {
  const stage = composer.closest('[data-weft-editor-stage="true"]');
  return stage?.querySelector('[data-weft-prompt-suggestion="true"]') != null;
}

const CURSOR_OVERLAY_ID = "weft-comet-caret-overlay";
const CURSOR_ROOT_CLASS = "weft-comet-caret-active";
const COMPOSER_SELECTOR =
  '.composer-tiptap[contenteditable="true"], [data-testid="composer-editor"][contenteditable="true"]';

const cursorRaf = (callback: FrameRequestCallback): number =>
  typeof window.requestAnimationFrame === "function"
    ? window.requestAnimationFrame(callback)
    : window.setTimeout(() => {
        callback(performance.now());
      }, 16);

const cursorCaf = (id: number): void => {
  if (typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(id);
  else window.clearTimeout(id);
};

function watchReducedMotion(onChange: (reduced: boolean) => void): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  let query: MediaQueryList | null = null;
  try {
    query = window.matchMedia("(prefers-reduced-motion: reduce)");
  } catch {
    return () => {};
  }
  if (!query) return () => {};
  const update = () => onChange(query.matches);
  if (typeof query.addEventListener === "function") query.addEventListener("change", update);
  else if (typeof query.addListener === "function") query.addListener(update);
  update();
  return () => {
    if (typeof query.removeEventListener === "function")
      query.removeEventListener("change", update);
    else if (typeof query.removeListener === "function") query.removeListener(update);
  };
}

/**
 * The caret wears the current theme's signature accent along `--weft-caret-color` ->
 * `--weft-tick-color` -> `--app-theme-accent` -> `--primary`, falling back to Evie violet only
 * when none of those resolve.
 */
function themeAccentColor(): string {
  return resolveThemeColorHex(
    WEFT_CARET_COLOR_PROPS,
    "caret",
    DEFAULT_LIGHT_ACCENT_HEX,
    DEFAULT_DARK_ACCENT_HEX,
  );
}

function fixedCursorSettings(enabled = true): CursorSettings {
  return {
    enabled,
    trail: true,
    color: themeAccentColor(),
    size: "medium",
  };
}

// Measure the browser's actual collapsed-range glyph height (not line-height) so an empty
// composer matches the caret height while typing.
let caretHeightCache: { readonly key: string; readonly value: number } | null = null;
function textCaretHeight(host: HTMLElement, style: CSSStyleDeclaration): number {
  const key = [
    style.fontFamily,
    style.fontSize,
    style.fontWeight,
    style.fontStyle,
    style.letterSpacing,
  ].join("|");
  if (caretHeightCache !== null && caretHeightCache.key === key) return caretHeightCache.value;
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.whiteSpace = "pre";
  probe.style.pointerEvents = "none";
  probe.style.fontFamily = style.fontFamily;
  probe.style.fontSize = style.fontSize;
  probe.style.fontWeight = style.fontWeight;
  probe.style.fontStyle = style.fontStyle;
  probe.style.letterSpacing = style.letterSpacing;
  probe.textContent = "国";
  document.body.appendChild(probe);
  let value = 0;
  try {
    if (probe.firstChild !== null) {
      const range = document.createRange();
      range.setStart(probe.firstChild, 0);
      range.setEnd(probe.firstChild, 0);
      value = range.getBoundingClientRect().height;
    }
  } finally {
    probe.remove();
  }
  if (!(value > 4)) value = parseFloat(style.fontSize) * 1.18;
  caretHeightCache = { key, value };
  return value;
}

// An empty or freshly focused contenteditable yields a 0x0 collapsed range; estimate from the
// content box and center vertically within line-height.
function fallbackCaretPoint(host: HTMLElement, pointer: PointerPoint | null): CaretRect {
  const style = window.getComputedStyle(host);
  const box = host.getBoundingClientRect();
  const lineHeight = parseFloat(style.lineHeight) || 20;
  const height = textCaretHeight(host, style);
  const lineOffset = (lineHeight - height) / 2;
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const padTop = parseFloat(style.paddingTop) || 0;
  const left = box.left + padLeft;
  const lineTop = box.top + padTop;
  const empty = (host.textContent || "").replace(/\u200b/g, "").trim() === "";
  if (
    pointer !== null &&
    !empty &&
    pointer.x >= box.left - 8 &&
    pointer.x <= box.right + 8 &&
    pointer.y >= box.top - 8 &&
    pointer.y <= box.bottom + 8
  ) {
    const row = Math.max(0, Math.floor((pointer.y - lineTop) / lineHeight));
    const maxX = box.right - padRight;
    return {
      left: Math.min(Math.max(pointer.x, left), Math.max(left, maxX)),
      top: lineTop + row * lineHeight + lineOffset,
      height,
    };
  }
  return { left, top: lineTop + lineOffset, height };
}

function measureRichCaret(host: HTMLElement, pointer: PointerPoint | null): CaretRect | null {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0) return fallbackCaretPoint(host, pointer);
  const range = selection.getRangeAt(0);
  if (!host.contains(range.startContainer)) return fallbackCaretPoint(host, pointer);
  // Hide while a non-collapsed range is selected so the caret does not span multiple lines.
  if (!range.collapsed) return null;
  const rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return fallbackCaretPoint(host, pointer);
  const height = rect.height || parseFloat(window.getComputedStyle(host).lineHeight) || 20;
  return { left: rect.left, top: rect.top, height };
}

class CursorEngine {
  private settings: CursorSettings;
  private colorRgb: string;
  private overlay: HTMLCanvasElement | undefined = undefined;
  private ctx: CanvasRenderingContext2D | undefined = undefined;
  private unwatchReduced: () => void = () => {};
  private unwatchTheme: () => void = () => {};
  private raf = 0;
  private running = false;
  private dpr = 1;
  private cssWidth = 0;
  private cssHeight = 0;
  private needsResize = true;
  private currentX = 0;
  private currentY = 0;
  private targetX = 0;
  private targetY = 0;
  private currentHeight = 20;
  private initialized = false;
  private trailPts: TrailPoint[] = [];
  private caret: CaretRect | null = null;
  private lastDirty: DirtyRect | null = null;
  private lastDrawn: DrawnSnapshot | null = null;
  private lastPointer: PointerPoint | null = null;
  private lastMoveAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  private reduced = false;
  private suppressed = false;
  private windowBlurred = false;
  private disposed = false;
  private idleTimer = 0;
  private watchTimer = 0;
  private caretDirty = true;
  private lastMeasureAt = 0;
  private lastMeasuredComposer: HTMLElement | null = null;
  private lastComposerBox: {
    readonly left: number;
    readonly top: number;
    readonly bottom: number;
    readonly height: number;
  } | null = null;
  private lastComposerScrollTop = 0;
  private hasPromptSuggestion = false;
  private lastSelCollapsed = false;
  private lastSelAnchorNode: Node | null = null;
  private lastSelAnchorOffset = -1;
  private lastSelFocusNode: Node | null = null;
  private lastSelFocusOffset = -1;

  private readonly onCaretActivity = () => {
    this.caretDirty = true;
  };

  private readonly onFocusIn = () => {
    this.windowBlurred = false;
    this.caretDirty = true;
    this.resume();
  };

  private readonly onSelectionChange = () => {
    this.caretDirty = true;
    if (!this.running && this.active && !this.windowBlurred && this.focusedComposer() !== null) {
      this.resume();
    }
  };

  private readonly onResize = () => {
    this.needsResize = true;
    this.caretDirty = true;
  };

  private readonly onWindowBlur = () => {
    this.windowBlurred = true;
    this.caretDirty = true;
    this.clear();
    this.trailPts = [];
    this.initialized = false;
    this.lastComposerBox = null;
    this.lastComposerScrollTop = 0;
    this.pause();
  };

  private readonly onWindowFocus = () => {
    this.windowBlurred = false;
    this.caretDirty = true;
    if (this.focusedComposer() !== null) this.resume();
  };

  private readonly onVisibility = () => {
    if (document.visibilityState === "hidden") this.pause();
    else if (this.focusedComposer() !== null) {
      this.caretDirty = true;
      this.resume();
    }
  };

  private readonly onPointerDown = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const host = target.closest(COMPOSER_SELECTOR);
    if (host === null) return;
    this.windowBlurred = false;
    this.caretDirty = true;
    this.lastPointer = { x: event.clientX, y: event.clientY, at: performance.now() };
    this.resume();
  };

  constructor(settings: CursorSettings) {
    this.settings = settings;
    this.colorRgb = hexToRgbChannels(settings.color);

    if (typeof document === "undefined" || typeof window === "undefined") return;
    if (!document.body || !document.documentElement) return;

    this.overlay = document.createElement("canvas");
    this.overlay.id = CURSOR_OVERLAY_ID;
    this.overlay.dataset.active = "false";
    this.ctx = this.overlay.getContext("2d") ?? undefined;
    document.body.appendChild(this.overlay);

    document.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    document.addEventListener("focusin", this.onFocusIn, true);
    document.addEventListener("selectionchange", this.onSelectionChange);
    document.addEventListener("input", this.onCaretActivity, true);
    document.addEventListener("keydown", this.onCaretActivity, true);
    document.addEventListener("scroll", this.onCaretActivity, { capture: true, passive: true });
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("focus", this.onWindowFocus);
    window.addEventListener("resize", this.onResize, { passive: true });

    this.unwatchTheme = observeWeftThemeChanges(() => {
      if (this.disposed) return;
      const changed = this.syncThemeColor();
      if (!changed || !this.active || this.suppressed || this.windowBlurred) return;
      if (this.focusedComposer() !== null) {
        if (this.running) this.renderOnce();
        else this.resume();
      }
    });

    this.unwatchReduced = watchReducedMotion((reduced) => {
      this.reduced = reduced;
      this.apply(this.settings);
    });
  }

  get active(): boolean {
    return (
      this.settings.enabled &&
      this.reduced !== true &&
      this.disposed !== true &&
      this.ctx !== undefined
    );
  }

  apply(settings: CursorSettings): void {
    this.settings = settings;
    this.colorRgb = hexToRgbChannels(settings.color);
    this.lastDrawn = null;
    if (this.disposed) return;
    if (this.overlay === undefined) return;

    const active = this.active;
    document.documentElement.classList.toggle(CURSOR_ROOT_CLASS, active);
    if (!active) {
      this.pause();
      this.clearWatchdog();
      this.overlay.dataset.active = "false";
      this.trailPts = [];
      this.clear();
      // Release the full-viewport Retina backing store while disabled.
      this.overlay.width = 0;
      this.overlay.height = 0;
      this.cssWidth = 0;
      this.cssHeight = 0;
      this.needsResize = true;
      return;
    }
    this.overlay.dataset.active = "true";
    this.needsResize = true;
    this.caretDirty = true;
    this.syncThemeColor();
    if (this.focusedComposer() !== null) this.resume();
  }

  setEnabled(enabled: boolean): void {
    if (this.settings.enabled === enabled) return;
    this.apply({ ...this.settings, enabled });
  }

  setSuppressed(suppressed: boolean): void {
    if (this.suppressed === suppressed) return;
    this.suppressed = suppressed;
    this.trailPts = [];
    this.initialized = false;
    this.lastComposerBox = null;
    this.lastComposerScrollTop = 0;
    this.lastDrawn = null;
    this.caretDirty = true;
    if (suppressed) {
      this.clearDirty();
      return;
    }
    this.lastMoveAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (this.active && this.focusedComposer() !== null) {
      this.resume();
    }
  }

  resume(): void {
    if (this.disposed || !this.active || this.running) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (this.windowBlurred) return;
    this.clearIdleTimer();
    this.clearWatchdog();
    this.running = true;
    this.initialized = false;
    this.lastComposerBox = null;
    this.lastComposerScrollTop = 0;
    this.lastDrawn = null;
    this.needsResize = true;
    this.caretDirty = true;
    this.syncThemeColor();
    this.raf = cursorRaf(this.loop);
  }

  pause(): void {
    this.clearIdleTimer();
    if (!this.running) return;
    this.running = false;
    cursorCaf(this.raf);
    this.raf = 0;
    this.watchFocusOnce();
  }

  // Wait briefly after blur so transient focus bounces between toolbar buttons and composer
  // do not drop the frame loop mid-interaction.
  scheduleIdlePause(): void {
    if (this.idleTimer !== 0) return;
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = 0;
      if (this.disposed) return;
      if (this.focusedComposer() === null) this.pause();
    }, 350);
  }

  clearIdleTimer(): void {
    if (this.idleTimer === 0) return;
    window.clearTimeout(this.idleTimer);
    this.idleTimer = 0;
  }

  // One-shot fallback for programmatic focus that settles right after pause; ongoing wakeups are
  // handled via focusin / selectionchange so unfocused windows incur zero background polling.
  watchFocusOnce(): void {
    if (this.disposed || !this.active || this.windowBlurred || this.watchTimer !== 0) return;
    this.watchTimer = window.setTimeout(() => {
      this.watchTimer = 0;
      if (this.disposed || !this.active || this.windowBlurred) return;
      if (this.focusedComposer() !== null) {
        this.resume();
      }
    }, 400);
  }

  clearWatchdog(): void {
    if (this.watchTimer === 0) return;
    window.clearTimeout(this.watchTimer);
    this.watchTimer = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearIdleTimer();
    this.clearWatchdog();
    this.unwatchTheme();
    this.unwatchTheme = () => {};
    this.unwatchReduced();
    this.unwatchReduced = () => {};
    if (this.overlay !== undefined) {
      this.pause();
      document.removeEventListener("pointerdown", this.onPointerDown, { capture: true });
      document.removeEventListener("focusin", this.onFocusIn, true);
      document.removeEventListener("selectionchange", this.onSelectionChange);
      document.removeEventListener("input", this.onCaretActivity, true);
      document.removeEventListener("keydown", this.onCaretActivity, true);
      document.removeEventListener("scroll", this.onCaretActivity, { capture: true });
      document.removeEventListener("visibilitychange", this.onVisibility);
      window.removeEventListener("blur", this.onWindowBlur);
      window.removeEventListener("focus", this.onWindowFocus);
      window.removeEventListener("resize", this.onResize);
      this.overlay.width = 0;
      this.overlay.height = 0;
      this.overlay.remove();
    }
    this.overlay = undefined;
    this.ctx = undefined;
    document.documentElement.classList.remove(CURSOR_ROOT_CLASS);
  }

  private readonly loop = () => {
    if (this.disposed) return;
    this.renderOnce();
    if (this.disposed || !this.running) return;
    this.raf = cursorRaf(this.loop);
  };

  private syncThemeColor(): boolean {
    const nextColor = themeAccentColor();
    if (nextColor === this.settings.color) return false;
    this.settings = { ...this.settings, color: nextColor };
    this.colorRgb = hexToRgbChannels(nextColor);
    this.lastDrawn = null;
    return true;
  }

  renderOnce(): void {
    const ctx = this.ctx;
    if (this.disposed) return;
    if (this.overlay === undefined || ctx === undefined) return;
    if (!this.active) return;
    if (this.suppressed) {
      this.clearDirty();
      this.trailPts = [];
      this.initialized = false;
      this.lastComposerBox = null;
      this.lastComposerScrollTop = 0;
      return;
    }

    this.resize();

    const composer = this.focusedComposer();
    if (composer === null) {
      this.clearDirty();
      this.trailPts = [];
      this.initialized = false;
      this.lastMeasuredComposer = null;
      this.lastComposerBox = null;
      this.lastComposerScrollTop = 0;
      this.caretDirty = true;
      this.scheduleIdlePause();
      return;
    }

    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const composerChanged = composer !== this.lastMeasuredComposer;
    const box = composer.getBoundingClientRect();
    const prevBox = composerChanged ? null : this.lastComposerBox;
    const boxDx = prevBox !== null ? box.left - prevBox.left : 0;
    const boxDy = prevBox !== null ? box.top - prevBox.top : 0;
    const boxBottomDy = prevBox !== null ? box.bottom - prevBox.bottom : 0;
    const boxHeightDelta = prevBox !== null ? box.height - prevBox.height : 0;
    const boxMoved =
      Math.abs(boxDx) > 0.25 || Math.abs(boxDy) > 0.25 || Math.abs(boxBottomDy) > 0.25;
    // Pure multiline growth/shrink keeps top, bottom, or vertical center anchored; any other
    // box shift (e.g. centered draft -> bottom dock FLIP, sidebar/panel slide) is a relocation.
    const sameVerticalAnchor =
      Math.abs(boxDy) <= 1 || Math.abs(boxBottomDy) <= 1 || Math.abs(boxDy + boxBottomDy) <= 2;
    const boxRelocated =
      prevBox !== null && (Math.abs(boxDx) > 0.5 || (boxMoved && !sameVerticalAnchor));
    const scrollTop = composer.scrollTop;
    const scrollDy = prevBox !== null ? this.lastComposerScrollTop - scrollTop : 0;
    const scrollChanged = Math.abs(scrollDy) > 0.25;

    const sel = window.getSelection();
    const selCollapsed = sel?.isCollapsed ?? false;
    const selAnchorNode = sel?.anchorNode ?? null;
    const selAnchorOffset = sel?.anchorOffset ?? -1;
    const selFocusNode = sel?.focusNode ?? null;
    const selFocusOffset = sel?.focusOffset ?? -1;
    const selChanged =
      selCollapsed !== this.lastSelCollapsed ||
      selAnchorNode !== this.lastSelAnchorNode ||
      selAnchorOffset !== this.lastSelAnchorOffset ||
      selFocusNode !== this.lastSelFocusNode ||
      selFocusOffset !== this.lastSelFocusOffset;

    if (
      this.caretDirty ||
      composerChanged ||
      boxMoved ||
      scrollChanged ||
      selChanged ||
      this.caret === null ||
      now - this.lastMeasureAt >= 250
    ) {
      this.caretDirty = false;
      this.lastMeasuredComposer = composer;
      this.lastMeasureAt = now;
      this.lastSelCollapsed = selCollapsed;
      this.lastSelAnchorNode = selAnchorNode;
      this.lastSelAnchorOffset = selAnchorOffset;
      this.lastSelFocusNode = selFocusNode;
      this.lastSelFocusOffset = selFocusOffset;
      if (composerChanged || boxRelocated) {
        this.lastPointer = null;
      }
      const pointer =
        this.lastPointer !== null && now - this.lastPointer.at < 2000 ? this.lastPointer : null;
      this.caret = measureRichCaret(composer, pointer);
      this.hasPromptSuggestion = composerHasPromptSuggestion(composer);
    }

    this.lastComposerBox = {
      left: box.left,
      top: box.top,
      bottom: box.bottom,
      height: box.height,
    };
    this.lastComposerScrollTop = scrollTop;

    if (this.caret === null) {
      this.clearDirty();
      this.trailPts = [];
      this.initialized = false;
      return;
    }
    this.targetX = this.caret.left;
    this.targetY = this.caret.top;
    this.currentHeight = this.caret.height;

    if (!this.initialized || composerChanged || boxRelocated) {
      this.currentX = this.targetX;
      this.currentY = this.targetY;
      this.trailPts = [];
      this.initialized = true;
    } else if (scrollChanged) {
      this.currentY += scrollDy;
      this.trailPts = [];
    } else if (boxMoved && boxHeightDelta > 0.5) {
      this.currentX += boxDx;
      this.currentY += boxDy;
      if (this.trailPts.length > 0) {
        this.trailPts = this.trailPts.map((pt) => ({ x: pt.x + boxDx, y: pt.y + boxDy }));
      }
    }

    this.renderComet(ctx, now, this.hasPromptSuggestion);
  }

  resize(): void {
    if (this.overlay === undefined) return;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = window.innerWidth;
    const cssHeight = window.innerHeight;
    if (
      !this.needsResize &&
      this.dpr === dpr &&
      this.cssWidth === cssWidth &&
      this.cssHeight === cssHeight
    ) {
      return;
    }
    this.needsResize = false;
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (this.overlay.width !== width || this.overlay.height !== height || this.dpr !== dpr) {
      this.overlay.width = width;
      this.overlay.height = height;
      this.dpr = dpr;
      this.lastDirty = null;
      this.lastDrawn = null;
    }
    if (this.cssWidth !== cssWidth) {
      this.cssWidth = cssWidth;
      this.overlay.style.width = `${cssWidth}px`;
    }
    if (this.cssHeight !== cssHeight) {
      this.cssHeight = cssHeight;
      this.overlay.style.height = `${cssHeight}px`;
    }
  }

  private clearDirty(): void {
    if (this.ctx === undefined || this.lastDirty === null) return;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.clearRect(this.lastDirty.x, this.lastDirty.y, this.lastDirty.w, this.lastDirty.h);
    this.lastDirty = null;
    this.lastDrawn = null;
  }

  renderComet(ctx: CanvasRenderingContext2D, now: number, coBreatheWithSuggestion = false): void {
    if (Math.abs(this.targetX - this.currentX) < SNAP_EPSILON) this.currentX = this.targetX;
    else this.currentX += (this.targetX - this.currentX) * COMET_SMOOTHNESS;
    if (Math.abs(this.targetY - this.currentY) < SNAP_EPSILON) this.currentY = this.targetY;
    else this.currentY += (this.targetY - this.currentY) * COMET_SMOOTHNESS;

    const moving =
      Math.hypot(this.targetX - this.currentX, this.targetY - this.currentY) > COMET_MOVE_THRESHOLD;
    if (moving) this.lastMoveAt = now;
    if (moving && this.settings.trail) {
      this.trailPts.push({ x: this.currentX, y: this.currentY });
      if (this.trailPts.length > COMET_TRAIL[this.settings.size]) this.trailPts.shift();
    } else {
      this.trailPts = [];
    }

    let alpha = BREATH_MAX_ALPHA;
    const idle = now - this.lastMoveAt;
    if (!moving && coBreatheWithSuggestion) {
      const holdT = Math.max(0, Math.min(1, (idle - 140) / 280));
      const holdSmooth = holdT * holdT * (3 - 2 * holdT);
      const wave = readWeftCoBreathWave(now);
      const blendedWave = 1 - holdSmooth + wave * holdSmooth;
      alpha = BREATH_MIN_ALPHA + (BREATH_MAX_ALPHA - BREATH_MIN_ALPHA) * blendedWave;
    } else if (!moving && idle >= BREATH_DELAY_MS) {
      const phase = ((idle - BREATH_DELAY_MS) / BREATH_PERIOD_MS) % 1;
      const wave = 0.5 - 0.5 * Math.cos(Math.PI * 2 * phase);
      alpha = BREATH_MIN_ALPHA + (BREATH_MAX_ALPHA - BREATH_MIN_ALPHA) * wave;
    }
    if (!moving && (coBreatheWithSuggestion || idle >= BREATH_DELAY_MS)) {
      // Quantize idle breathing to 2.5% steps so stationary frames skip redundant shadowBlur uploads.
      alpha = Math.round(alpha * 40) / 40;
    }

    const caretHeight = Math.max(8, this.currentHeight || 24);
    const hasTrail = this.trailPts.length >= 2;
    const prev = this.lastDrawn;
    if (
      prev !== null &&
      !moving &&
      !hasTrail &&
      !prev.moving &&
      !prev.hasTrail &&
      prev.x === this.currentX &&
      prev.y === this.currentY &&
      prev.h === caretHeight &&
      prev.alpha === alpha &&
      prev.color === this.settings.color
    ) {
      return;
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.lastDirty !== null) {
      ctx.clearRect(this.lastDirty.x, this.lastDirty.y, this.lastDirty.w, this.lastDirty.h);
    }

    const width = COMET_WIDTH[this.settings.size];
    let minX = this.currentX - width / 2;
    let maxX = this.currentX + width / 2;
    let minY = this.currentY;
    let maxY = this.currentY + caretHeight;

    if (hasTrail) {
      this.drawCometTrail(ctx, width);
      for (const pt of this.trailPts) {
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    this.drawCometHead(ctx, width, caretHeight, moving, alpha);

    this.lastDirty = {
      x: Math.floor(minX - SHADOW_CLEAR_PAD),
      y: Math.floor(minY - SHADOW_CLEAR_PAD),
      w: Math.ceil(maxX - minX + SHADOW_CLEAR_PAD * 2),
      h: Math.ceil(maxY - minY + SHADOW_CLEAR_PAD * 2),
    };
    this.lastDrawn = {
      x: this.currentX,
      y: this.currentY,
      h: caretHeight,
      alpha,
      color: this.settings.color,
      moving,
      hasTrail,
    };
  }

  drawCometTrail(ctx: CanvasRenderingContext2D, width: number): void {
    if (this.trailPts.length < 2) return;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowBlur = 8;
    ctx.shadowColor = this.settings.color;
    for (let s = 0; s < this.trailPts.length - 1; s += 1) {
      const from = this.trailPts[s];
      const to = this.trailPts[s + 1];
      if (from === undefined || to === undefined) continue;
      const a = s / this.trailPts.length;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.lineWidth = width + a * 2;
      ctx.strokeStyle = `rgba(${this.colorRgb}, ${a})`;
      ctx.stroke();
    }
  }

  drawCometHead(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    moving: boolean,
    alpha: number,
  ): void {
    const color = this.settings.color;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.shadowBlur = moving ? 10 : 6;
    ctx.shadowColor = color;
    ctx.fillRect(this.currentX - width / 2, this.currentY, width, height);
    ctx.globalAlpha = 1;
  }

  clear(): void {
    this.lastDirty = null;
    this.lastDrawn = null;
    if (this.ctx === undefined || this.overlay === undefined) return;
    if (this.overlay.width === 0 || this.overlay.height === 0) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
  }

  focusedComposer(): HTMLElement | null {
    if (this.windowBlurred) return null;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return null;
    if (!active.matches(COMPOSER_SELECTOR)) return null;
    return active;
  }
}

let activeEngine: CursorEngine | null = null;

export function setCometCaretEnabled(enabled: boolean): void {
  activeEngine?.setEnabled(enabled);
}

export function setCometCaretSuppressed(suppressed: boolean): void {
  activeEngine?.setSuppressed(suppressed);
}

export function startCometCaret(options?: { readonly enabled?: boolean }): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};
  if (!document.body || !document.documentElement) return () => {};
  activeEngine?.dispose();
  const settings = fixedCursorSettings(options?.enabled ?? true);
  const engine = new CursorEngine(settings);
  engine.apply(settings);
  activeEngine = engine;
  return () => {
    engine.dispose();
    if (activeEngine === engine) activeEngine = null;
  };
}
