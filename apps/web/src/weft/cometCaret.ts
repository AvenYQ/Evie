import "./comet-caret.css";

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

const DEFAULT_LIGHT_COLOR = "#6b2cf5";
const DEFAULT_DARK_COLOR = "#9e7cf8";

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

function normalizeCaretColor(value: string): string | null {
  const text = value.trim();
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(text);
  if (hex !== null) {
    const digits = hex[1]!.toLowerCase();
    if (digits.length === 3) {
      return `#${digits
        .split("")
        .map((digit) => digit + digit)
        .join("")}`;
    }
    return `#${digits}`;
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(text);
  if (rgb !== null) {
    return `#${[rgb[1], rgb[2], rgb[3]]
      .map((channel) =>
        Math.max(0, Math.min(255, Number(channel)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  }
  return null;
}

let colorProbe: CanvasRenderingContext2D | null | undefined;

/** Turns any CSS colour (hex, rgb, hsl, oklch, color-mix…) into #rrggbb by painting one pixel. */
function cssColorToHex(value: string): string | null {
  const text = value.trim();
  if (text === "") return null;
  const simple = normalizeCaretColor(text);
  if (simple !== null) return simple;
  if (colorProbe === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    colorProbe = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!colorProbe) return null;
  colorProbe.clearRect(0, 0, 1, 1);
  colorProbe.fillStyle = "rgba(0, 0, 0, 0)";
  colorProbe.fillStyle = text;
  colorProbe.beginPath();
  colorProbe.rect(0, 0, 1, 1);
  colorProbe.fill();
  const [r, g, b, a] = colorProbe.getImageData(0, 0, 1, 1).data;
  if (a === 0) return null;
  return normalizeCaretColor(`rgb(${r}, ${g}, ${b})`);
}

let cachedAccentKey: string | null = null;
let cachedAccentHex: string | null = null;

/**
 * The caret wears the current theme's accent. Built-in themes don't set --app-theme-accent, so
 * fall back to their --primary; the fixed violet is only a last resort when neither resolves.
 */
function themeAccentColor(): string {
  const isDark = document.documentElement.classList.contains("dark");
  const fallback = isDark ? DEFAULT_DARK_COLOR : DEFAULT_LIGHT_COLOR;
  try {
    const rootStyle = window.getComputedStyle(document.documentElement);
    const raw =
      rootStyle.getPropertyValue("--app-theme-accent").trim() ||
      rootStyle.getPropertyValue("--primary").trim();
    if (raw === "") return fallback;
    const cacheKey = `${isDark ? "d" : "l"}|${raw}`;
    if (cacheKey === cachedAccentKey && cachedAccentHex !== null) {
      return cachedAccentHex;
    }

    let resolvedHex = cssColorToHex(raw);
    if (resolvedHex === null) {
      // Fallback for CSS expressions containing nested var() references that Canvas 2D cannot parse directly.
      const host = document.body ?? document.documentElement;
      const probe = document.createElement("span");
      probe.style.display = "none";
      probe.style.color = "var(--app-theme-accent, var(--primary))";
      host.appendChild(probe);
      const computed = window.getComputedStyle(probe).color;
      probe.remove();
      resolvedHex = cssColorToHex(computed);
    }

    if (resolvedHex !== null) {
      cachedAccentKey = cacheKey;
      cachedAccentHex = resolvedHex;
      return resolvedHex;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function fixedCursorSettings(enabled = true): CursorSettings {
  return {
    enabled,
    trail: true,
    color: themeAccentColor(),
    size: "medium",
  };
}

function hexToRgbChannels(hex: string): string {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return `${r}, ${g}, ${b}`;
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
  private themeObserver: MutationObserver | null = null;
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

  private readonly onFocusIn = () => {
    this.windowBlurred = false;
    this.resume();
  };

  private readonly onSelectionChange = () => {
    if (!this.running && this.active && !this.windowBlurred && this.focusedComposer() !== null) {
      this.resume();
    }
  };

  private readonly onResize = () => {
    this.needsResize = true;
  };

  private readonly onWindowBlur = () => {
    this.windowBlurred = true;
    this.clear();
    this.trailPts = [];
    this.initialized = false;
    this.pause();
  };

  private readonly onWindowFocus = () => {
    this.windowBlurred = false;
    if (this.focusedComposer() !== null) this.resume();
  };

  private readonly onVisibility = () => {
    if (document.visibilityState === "hidden") this.pause();
    else if (this.focusedComposer() !== null) this.resume();
  };

  private readonly onPointerDown = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const host = target.closest(COMPOSER_SELECTOR);
    if (host === null) return;
    this.windowBlurred = false;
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
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("focus", this.onWindowFocus);
    window.addEventListener("resize", this.onResize, { passive: true });

    if (typeof MutationObserver === "function") {
      this.themeObserver = new MutationObserver(() => {
        if (this.disposed) return;
        const nextColor = themeAccentColor();
        if (nextColor !== this.settings.color) {
          this.settings = { ...this.settings, color: nextColor };
          this.colorRgb = hexToRgbChannels(nextColor);
          this.lastDrawn = null;
        }
      });
      this.themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style", "data-theme-id"],
      });
    }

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
    this.lastDrawn = null;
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
    this.lastDrawn = null;
    this.needsResize = true;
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
    this.themeObserver?.disconnect();
    this.themeObserver = null;
    this.unwatchReduced();
    this.unwatchReduced = () => {};
    if (this.overlay !== undefined) {
      this.pause();
      document.removeEventListener("pointerdown", this.onPointerDown, { capture: true });
      document.removeEventListener("focusin", this.onFocusIn, true);
      document.removeEventListener("selectionchange", this.onSelectionChange);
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

  renderOnce(): void {
    const ctx = this.ctx;
    if (this.disposed) return;
    if (this.overlay === undefined || ctx === undefined) return;
    if (!this.active) return;
    if (this.suppressed) {
      this.clearDirty();
      this.trailPts = [];
      this.initialized = false;
      return;
    }

    this.resize();

    const composer = this.focusedComposer();
    if (composer === null) {
      this.clearDirty();
      this.trailPts = [];
      this.initialized = false;
      this.scheduleIdlePause();
      return;
    }

    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const pointer =
      this.lastPointer !== null && now - this.lastPointer.at < 2000 ? this.lastPointer : null;
    this.caret = measureRichCaret(composer, pointer);

    if (this.caret === null) {
      this.clearDirty();
      this.trailPts = [];
      this.initialized = false;
      return;
    }
    this.targetX = this.caret.left;
    this.targetY = this.caret.top;
    this.currentHeight = this.caret.height;

    if (!this.initialized) {
      this.currentX = this.targetX;
      this.currentY = this.targetY;
      this.initialized = true;
    }

    this.renderComet(ctx, now, composerHasPromptSuggestion(composer));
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
