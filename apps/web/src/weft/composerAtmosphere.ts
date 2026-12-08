import "./composer-atmosphere.css";
import { observeResize } from "../lib/observeResize";
import {
  getComposerAtmosphereConfig,
  subscribeComposerAtmosphereConfig,
  type ComposerAtmosphereConfig,
  type ComposerGlowPalette,
} from "./composerAtmosphereConfig";
import {
  getLiveWeatherSnapshot,
  refreshLiveWeather,
  resolveEffectiveAtmosphere,
  subscribeLiveWeather,
  type EffectiveAtmosphereState,
} from "./composerWeatherService";
import { appliedThemeId, EVIE_CRAFT_THEME_ID } from "./evieThemes";
import {
  observeWeftThemeChanges,
  resolveThemeColorRgb,
  type Rgb,
  WEFT_SUGGESTION_ACCENT_PROPS,
} from "./themeTokens";

const SURFACE_SELECTOR = '[data-chat-composer-main-surface="true"]';
const STACK_SELECTOR = '[data-chat-composer-stack="true"]';
const EDITOR_SELECTOR =
  '.composer-tiptap[contenteditable="true"], [data-testid="composer-editor"][contenteditable="true"]';
const RUNNING_ACTION_SELECTOR =
  'button[data-composer-action="stop"], button[data-composer-action="steer"], button[data-composer-action="queue"]';
const APPROVAL_SELECTOR =
  '[data-weft-approval-card="live"], [data-weft-child-approval-card="live"], [data-chat-composer-top-drawer="true"]';
const FUSED_BANNER_SELECTOR =
  ':scope > [data-slot="composer-banner-attachment"] [data-composer-banner-surface="attached"][data-composer-banner-width="fill"]';

const SKY_HEIGHT = 128;
const SKY_BASE_OFFSET = 13.5;
const SNOW_BINS = 148;
const AMBIENT_FRAME_MS = 1000 / 30;
const GLOW_FRAME_MS = 1000 / 60;
const COMPLETION_BLOOM_DURATION_S = 1.38;
const WEATHER_REFRESH_INTERVAL_MS = 35 * 60 * 1000;

interface SnowFlake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  alpha: number;
}

interface RainDrop {
  x: number;
  y: number;
  len: number;
  vy: number;
  vx: number;
  alpha: number;
}

interface SplashArc {
  x: number;
  y: number;
  life: number;
  maxLife: number;
}

interface DustMote {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
}

interface StarDot {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
}

interface MeteorStreak {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

interface PetalFlake {
  kind: "sakura" | "autumn" | "midautumn";
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  flip: number;
  phase: number;
}

interface BurstMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
  rgb: string;
}

interface RoofBead {
  readonly u: number;
  readonly r: number;
}

const PALETTE_STOPS: Readonly<Record<Exclude<ComposerGlowPalette, "theme">, readonly Rgb[]>> = {
  gemini: [
    { r: 99, g: 102, b: 241 },
    { r: 147, g: 112, b: 245 },
    { r: 225, g: 75, b: 128 },
    { r: 249, g: 108, b: 62 },
    { r: 245, g: 180, b: 42 },
    { r: 125, g: 211, b: 160 },
    { r: 56, g: 189, b: 248 },
  ],
  aurora: [
    { r: 34, g: 211, b: 238 },
    { r: 52, g: 211, b: 153 },
    { r: 96, g: 165, b: 250 },
    { r: 167, g: 139, b: 250 },
    { r: 45, g: 212, b: 191 },
  ],
  prism: [
    { r: 56, g: 189, b: 248 },
    { r: 129, g: 140, b: 248 },
    { r: 244, g: 114, b: 182 },
    { r: 251, g: 146, b: 60 },
    { r: 250, g: 204, b: 21 },
    { r: 74, g: 222, b: 128 },
  ],
  neon: [
    { r: 6, g: 182, b: 212 },
    { r: 236, g: 72, b: 153 },
    { r: 168, g: 85, b: 247 },
    { r: 59, g: 130, b: 246 },
  ],
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function interpolateStops(stops: readonly Rgb[], t: number): Rgb {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx]!;
  const b = stops[idx + 1]!;
  return {
    r: Math.round(a.r + (b.r - a.r) * frac),
    g: Math.round(a.g + (b.g - a.g) * frac),
    b: Math.round(a.b + (b.b - a.b) * frac),
  };
}

function resolveGlowStops(
  palette: ComposerGlowPalette,
  isCraft: boolean,
  isDark: boolean,
): readonly Rgb[] {
  if (palette !== "theme") {
    return PALETTE_STOPS[palette];
  }
  if (isCraft) {
    return isDark
      ? [
          { r: 190, g: 160, b: 118 },
          { r: 242, g: 218, b: 175 },
          { r: 224, g: 194, b: 146 },
        ]
      : [
          { r: 168, g: 128, b: 74 },
          { r: 214, g: 166, b: 98 },
          { r: 184, g: 142, b: 84 },
        ];
  }
  const accent = resolveThemeColorRgb(WEFT_SUGGESTION_ACCENT_PROPS, "composer-atmo-glow");
  const bright: Rgb = {
    r: Math.min(255, Math.round(accent.r + (255 - accent.r) * 0.48)),
    g: Math.min(255, Math.round(accent.g + (255 - accent.g) * 0.48)),
    b: Math.min(255, Math.round(accent.b + (255 - accent.b) * 0.48)),
  };
  const deep: Rgb = {
    r: Math.max(0, Math.round(accent.r * 0.78)),
    g: Math.max(0, Math.round(accent.g * 0.78)),
    b: Math.max(0, Math.round(accent.b * 0.88)),
  };
  return [deep, accent, bright, accent];
}

function drawDendrite(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  length: number,
  depth: number,
  width: number,
  alpha: number,
  rnd: () => number,
  rgb: string,
): void {
  if (length < 2.2 || depth <= 0 || alpha < 0.02) return;
  const x2 = x + Math.cos(angle) * length;
  const y2 = y + Math.sin(angle) * length;
  const grad = ctx.createLinearGradient(x, y, x2, y2);
  grad.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
  grad.addColorStop(1, `rgba(${rgb}, ${(alpha * 0.14).toFixed(3)})`);

  ctx.strokeStyle = grad;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  const steps = Math.max(2, Math.floor(length / (depth === 3 ? 6.5 : 5)));
  for (let s = 1; s <= steps; s += 1) {
    const t = s / (steps + 0.45);
    const bx = x + (x2 - x) * t;
    const by = y + (y2 - y) * t;
    const barbLen = length * (0.28 + rnd() * 0.22) * (1 - t * 0.62);
    const spread = 0.86 + rnd() * 0.24;
    for (const side of [-1, 1] as const) {
      if (rnd() < 0.88) {
        drawDendrite(
          ctx,
          bx,
          by,
          angle + side * spread,
          barbLen,
          depth - 1,
          Math.max(0.32, width * 0.64),
          alpha * (0.72 - t * 0.28),
          rnd,
          rgb,
        );
      }
    }
  }
}

function drawPetalShape(
  ctx: CanvasRenderingContext2D,
  kind: PetalFlake["kind"],
  size: number,
  fill: string,
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  if (kind === "sakura") {
    ctx.moveTo(0, -size * 0.8);
    ctx.bezierCurveTo(size * 0.75, -size * 0.6, size * 0.85, size * 0.4, 0, size * 0.85);
    ctx.bezierCurveTo(-size * 0.85, size * 0.4, -size * 0.75, -size * 0.6, 0, -size * 0.8);
  } else if (kind === "midautumn") {
    ctx.arc(0, 0, size * 0.34, 0, Math.PI * 2);
  } else {
    ctx.moveTo(0, size * 0.9);
    ctx.quadraticCurveTo(size * 0.9, size * 0.1, size * 0.75, -size * 0.6);
    ctx.quadraticCurveTo(0, -size * 0.9, -size * 0.75, -size * 0.6);
    ctx.quadraticCurveTo(-size * 0.9, size * 0.1, 0, size * 0.9);
  }
  ctx.fill();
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

class ComposerAtmosphereInstance {
  private readonly skyCanvas: HTMLCanvasElement;
  private readonly innerCanvas: HTMLCanvasElement;
  private readonly innerCache: HTMLCanvasElement;
  private readonly sCtx: CanvasRenderingContext2D | null;
  private readonly iCtx: CanvasRenderingContext2D | null;
  private readonly cCtx: CanvasRenderingContext2D | null;
  private readonly unobserveSurface: () => void;
  private readonly unwatchReduced: () => void;

  private roofHost: HTMLElement;
  private innerHost: HTMLElement;
  private form: HTMLFormElement | null = null;
  private editor: HTMLElement | null = null;
  private unobserveRoof: (() => void) | null = null;

  private skyW = 0;
  private skyH = SKY_HEIGHT;
  private cardW = 0;
  private cardH = 0;
  private cardRadius = 22;
  private dpr = 1;

  private isDark = false;
  private isCraft = false;
  private isRunning = false;
  private isApproval = false;
  private contextPercent: number | null = null;
  private lastThreadKey: string | null = null;
  private hasSyncedInitialState = false;
  private reducedMotion = false;
  private config: ComposerAtmosphereConfig;
  private atmosphere: EffectiveAtmosphereState;
  private innerCacheDirty = true;
  private disposed = false;

  private glowPhase = 0.72;
  private glowOpacity = 0;
  private approvalOpacity = 0;
  private bloomProgress = 1;
  private bloomStartPhase = 0.72;
  private fogClearEnergy = 0;
  private lightningFlash = 0;
  private nextLightningAt = 6;
  private nextMeteorAt = 4;

  private readonly basePile = new Float32Array(SNOW_BINS);
  private readonly pile = new Float32Array(SNOW_BINS);
  private readonly maxPile = new Float32Array(SNOW_BINS);
  private snowFlakes: SnowFlake[] = [];
  private rainDrops: RainDrop[] = [];
  private splashes: SplashArc[] = [];
  private roofBeads: RoofBead[] = [];
  private dustMotes: DustMote[] = [];
  private stars: StarDot[] = [];
  private meteor: MeteorStreak | null = null;
  private petals: PetalFlake[] = [];
  private sparks: DustMote[] = [];
  private bursts: BurstMote[] = [];

  private rafId: number | null = null;
  private lastTickAt = 0;
  private jostleTimer: number | null = null;
  private enterCheckTimer: number | null = null;

  constructor(private readonly surface: HTMLElement) {
    this.config = getComposerAtmosphereConfig();
    this.atmosphere = resolveEffectiveAtmosphere(this.config, getLiveWeatherSnapshot());
    this.roofHost = surface;
    this.innerHost = surface;

    this.skyCanvas = document.createElement("canvas");
    this.skyCanvas.className = "weft-atmo-sky-canvas";
    this.skyCanvas.dataset.weftAtmoSky = "true";
    this.skyCanvas.setAttribute("aria-hidden", "true");

    this.innerCanvas = document.createElement("canvas");
    this.innerCanvas.className = "weft-atmo-inner-canvas";
    this.innerCanvas.dataset.weftAtmoInner = "true";
    this.innerCanvas.setAttribute("aria-hidden", "true");

    this.innerCache = document.createElement("canvas");
    this.sCtx = this.skyCanvas.getContext("2d");
    this.iCtx = this.innerCanvas.getContext("2d");
    this.cCtx = this.innerCache.getContext("2d");

    this.initSnowPile();
    this.syncRoofHost();
    this.bindEditorAndForm();
    this.syncThemeAndState();

    this.unwatchReduced = watchReducedMotion((reduced) => {
      this.reducedMotion = reduced;
      this.syncLoopAndRepaint();
    });
    this.unobserveSurface = observeResize(this.surface, () => {
      this.syncDimensions();
      this.paintOnce();
    });
    window.addEventListener("pointermove", this.onWindowPointerMove, { passive: true });
    document.addEventListener("visibilitychange", this.onVisibilityChange);

    this.syncDimensions();
    this.initParticlePools();
    this.syncLoopAndRepaint();
  }

  ownsNode(node: Node): boolean {
    return (
      node === this.skyCanvas ||
      node === this.innerCanvas ||
      this.skyCanvas.contains(node) ||
      this.innerCanvas.contains(node)
    );
  }

  syncExternalState(config: ComposerAtmosphereConfig, atmosphere: EffectiveAtmosphereState): void {
    const prevScene = this.atmosphere.scene;
    const prevPalette = this.config.glowPalette;
    this.config = config;
    this.atmosphere = atmosphere;
    if (prevScene !== atmosphere.scene) {
      this.innerCacheDirty = true;
      this.initParticlePools();
    }
    if (prevPalette !== config.glowPalette) {
      this.innerCacheDirty = true;
    }
    this.syncThemeAndState();
    this.syncLoopAndRepaint();
  }

  syncDomStructure(): void {
    this.bindEditorAndForm();
    this.syncRoofHost();
    this.syncThemeAndState();
    this.syncLoopAndRepaint();
  }

  syncTheme(): void {
    this.syncThemeAndState();
    this.innerCacheDirty = true;
    this.syncDimensions();
    this.syncLoopAndRepaint();
  }

  private initSnowPile(): void {
    const rnd = mulberry32(20261209);
    const octaves = [
      { f: 5.0, a: 0.92, p: rnd() * 6.28 },
      { f: 14.5, a: 0.88, p: rnd() * 6.28 },
      { f: 29.0, a: 0.68, p: rnd() * 6.28 },
      { f: 51.0, a: 0.46, p: rnd() * 6.28 },
      { f: 78.0, a: 0.25, p: rnd() * 6.28 },
    ];
    for (let i = 0; i < SNOW_BINS; i += 1) {
      const u = i / (SNOW_BINS - 1);
      const edge = Math.min(1, u / 0.04) * Math.min(1, (1 - u) / 0.04);
      const smooth = edge * edge * (3 - 2 * edge);
      let h = 2.8;
      for (const o of octaves) {
        h += Math.sin(u * Math.PI * o.f + o.p) * o.a;
      }
      const base = Math.max(1.1, h) * smooth;
      this.basePile[i] = base;
      this.pile[i] = base;
      this.maxPile[i] = (base + 3.2) * smooth;
    }
  }

  private syncThemeAndState(): void {
    this.isDark = document.documentElement.classList.contains("dark");
    this.isCraft = appliedThemeId() === EVIE_CRAFT_THEME_ID;

    const stack = this.surface.closest<HTMLElement>(STACK_SELECTOR);
    const searchRoot = stack ?? this.form ?? this.surface;
    const actionRoot = this.form ?? this.surface;
    const threadKey = stack?.dataset.weftThreadKey ?? null;

    const rawContext =
      stack?.dataset.weftContextPercent ?? this.surface.dataset.weftContextPercent ?? "";
    const parsedContext = rawContext !== "" ? Number.parseFloat(rawContext) : Number.NaN;
    this.contextPercent =
      Number.isFinite(parsedContext) && parsedContext > 0
        ? Math.min(100, Math.max(0, parsedContext))
        : null;

    const nextRunning =
      this.surface.dataset.chatComposerRunning === "true" ||
      actionRoot.querySelector(RUNNING_ACTION_SELECTOR) !== null;
    const nextApproval = searchRoot.querySelector(APPROVAL_SELECTOR) !== null;

    if (this.hasSyncedInitialState && threadKey === this.lastThreadKey) {
      if (nextRunning || nextApproval) {
        // Starting a new turn or receiving an approval immediately cancels any lingering bloom.
        this.bloomProgress = 1;
      } else if (
        this.isRunning &&
        !this.isApproval &&
        this.config.glowEnabled &&
        !this.reducedMotion
      ) {
        this.bloomProgress = 0;
        this.bloomStartPhase = this.glowPhase;
      }
    } else if (this.hasSyncedInitialState && threadKey !== this.lastThreadKey) {
      // Switching to another thread must not fire a false completion bloom or carry lingering glow.
      this.bloomProgress = 1;
      this.glowOpacity = nextRunning && !nextApproval && this.config.glowEnabled ? 1 : 0;
      this.approvalOpacity = nextApproval && this.config.glowEnabled ? 1 : 0;
    }

    this.isRunning = nextRunning;
    this.isApproval = nextApproval;
    this.lastThreadKey = threadKey;
    this.hasSyncedInitialState = true;

    this.surface.dataset.weftAtmosphereScene = this.atmosphere.scene;
    const glowActive = this.isGlowTargetActive();
    this.surface.dataset.weftGlowActive = glowActive ? "true" : "false";
    this.surface.dataset.weftGlowState = this.resolveGlowStateLabel();
    this.surface.dataset.weftGlowPalette = this.config.glowPalette;
  }

  private resolveGlowStateLabel(): "working" | "approval" | "completing" | "idle" {
    if (this.bloomProgress < 1) return "completing";
    if (this.isApprovalGlowTargetActive()) return "approval";
    if (this.isWorkingGlowTargetActive()) return "working";
    return "idle";
  }

  private isWorkingGlowTargetActive(): boolean {
    if (!this.config.glowEnabled || this.isApproval) return false;
    return this.isRunning || this.config.glowPreview;
  }

  private isApprovalGlowTargetActive(): boolean {
    return this.config.glowEnabled && this.isApproval;
  }

  private isGlowTargetActive(): boolean {
    return this.isWorkingGlowTargetActive() || this.isApprovalGlowTargetActive();
  }

  private isHighContextPulsing(): boolean {
    return (
      this.config.glowEnabled &&
      this.config.glowContextHorizon &&
      !this.isGlowTargetActive() &&
      this.contextPercent !== null &&
      this.contextPercent >= 85 &&
      !this.reducedMotion
    );
  }

  private hasActiveGlowAnimation(): boolean {
    return (
      this.isGlowTargetActive() ||
      this.glowOpacity > 0.004 ||
      this.approvalOpacity > 0.004 ||
      this.bloomProgress < 1 ||
      this.isHighContextPulsing()
    );
  }

  private syncRoofHost(): void {
    const form = this.surface.closest<HTMLFormElement>('[data-chat-composer-form="true"]');
    const hasFusedBanner = form !== null && form.querySelector(FUSED_BANNER_SELECTOR) !== null;
    const nextHost = hasFusedBanner && form ? form : this.surface;

    if (
      nextHost !== this.roofHost ||
      this.skyCanvas.parentElement !== nextHost ||
      this.innerCanvas.parentElement !== nextHost
    ) {
      this.unobserveRoof?.();
      this.roofHost = nextHost;
      this.innerHost = nextHost;
      if (window.getComputedStyle(nextHost).position === "static") {
        nextHost.style.position = "relative";
      }
      nextHost.appendChild(this.skyCanvas);
      nextHost.appendChild(this.innerCanvas);
      this.unobserveRoof =
        nextHost !== this.surface
          ? observeResize(nextHost, () => {
              this.syncDimensions();
              this.paintOnce();
            })
          : null;
      this.syncDimensions();
    }
  }

  private bindEditorAndForm(): void {
    const nextEditor = this.surface.querySelector<HTMLElement>(EDITOR_SELECTOR);
    if (nextEditor !== this.editor) {
      this.editor?.removeEventListener("input", this.onEditorInput);
      this.editor?.removeEventListener("keydown", this.onEditorKeyDown);
      this.editor = nextEditor;
      this.editor?.addEventListener("input", this.onEditorInput);
      this.editor?.addEventListener("keydown", this.onEditorKeyDown);
    }

    const nextForm = this.surface.closest<HTMLFormElement>("form");
    if (nextForm !== this.form) {
      this.form?.removeEventListener("submit", this.onFormSubmit);
      this.form = nextForm;
      this.form?.addEventListener("submit", this.onFormSubmit);
    }
  }

  private syncDimensions(): void {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const skyWidth = Math.max(0, Math.round(this.roofHost.clientWidth + 32));
    if (skyWidth !== this.skyW || this.skyCanvas.width !== Math.round(skyWidth * this.dpr)) {
      this.skyW = skyWidth;
      this.skyH = SKY_HEIGHT;
      this.skyCanvas.width = Math.max(1, Math.round(this.skyW * this.dpr));
      this.skyCanvas.height = Math.max(1, Math.round(this.skyH * this.dpr));
    }

    const cardWidth = Math.max(0, Math.round(this.innerHost.clientWidth));
    const cardHeight = Math.max(0, Math.round(this.innerHost.clientHeight));
    const radiusRaw = Number.parseFloat(
      window.getComputedStyle(this.innerHost).borderTopLeftRadius,
    );
    const nextRadius = Number.isFinite(radiusRaw) ? radiusRaw : this.isCraft ? 6 : 22;

    if (
      cardWidth !== this.cardW ||
      cardHeight !== this.cardH ||
      nextRadius !== this.cardRadius ||
      this.innerCanvas.width !== Math.round(cardWidth * this.dpr)
    ) {
      this.cardW = cardWidth;
      this.cardH = cardHeight;
      this.cardRadius = nextRadius;
      this.innerCanvas.width = Math.max(1, Math.round(this.cardW * this.dpr));
      this.innerCanvas.height = Math.max(1, Math.round(this.cardH * this.dpr));
      this.innerCacheDirty = true;
    }
  }

  private roofSpan(): {
    readonly left: number;
    readonly right: number;
    readonly span: number;
    readonly baseY: number;
  } {
    const cornerInset = Math.min(22, Math.max(4, this.cardRadius * 0.82));
    const left = 16 + cornerInset;
    const right = Math.max(left + 40, this.skyW - 16 - cornerInset);
    return { left, right, span: right - left, baseY: this.skyH - SKY_BASE_OFFSET };
  }

  private makeSnow(randomY: boolean): SnowFlake {
    const depth = Math.random();
    const windBias = Math.min(18, this.atmosphere.windSpeedKmh * 0.55);
    return {
      x: 16 + Math.random() * Math.max(120, this.skyW - 32),
      y: randomY ? Math.random() * (this.skyH - SKY_BASE_OFFSET - 8) : -4 - Math.random() * 18,
      r: 0.85 + depth * 1.3,
      vy: 14 + depth * 17,
      vx: (Math.random() - 0.45) * 4 + windBias * 0.25,
      swayAmp: 3 + Math.random() * 6.5,
      swayFreq: 0.55 + Math.random() * 0.85,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.26 + depth * 0.48,
    };
  }

  private makeRain(randomY: boolean): RainDrop {
    const depth = Math.random();
    const windTilt = Math.max(24, Math.min(82, this.atmosphere.windSpeedKmh * 3.1));
    return {
      x: 16 + Math.random() * Math.max(120, this.skyW),
      y: randomY ? Math.random() * (this.skyH - SKY_BASE_OFFSET) : -14 - Math.random() * 34,
      len: 8 + depth * 9,
      vy: 230 + depth * 120,
      vx: -windTilt - depth * 16,
      alpha: 0.16 + depth * 0.3,
    };
  }

  private makePetal(kind: PetalFlake["kind"], randomY: boolean): PetalFlake {
    return {
      kind,
      x: 20 + Math.random() * Math.max(120, this.skyW - 40),
      y: randomY ? Math.random() * (this.skyH - SKY_BASE_OFFSET - 14) : -10 - Math.random() * 24,
      vx: kind === "autumn" ? 20 + Math.random() * 16 : 9 + Math.random() * 11,
      vy: kind === "autumn" ? 22 + Math.random() * 14 : 14 + Math.random() * 10,
      size: kind === "autumn" ? 5 + Math.random() * 2.1 : 4 + Math.random() * 1.9,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 2.1,
      flip: Math.random() * Math.PI * 2,
      phase: Math.random() * Math.PI * 2,
    };
  }

  private initParticlePools(): void {
    const { left, span } = this.roofSpan();
    const scene = this.atmosphere.scene;
    this.snowFlakes = Array.from({ length: 24 }, () => this.makeSnow(true));
    this.rainDrops = Array.from({ length: scene === "thunderstorm" ? 30 : 22 }, () =>
      this.makeRain(true),
    );
    this.roofBeads = Array.from({ length: 13 }, (_, idx) => ({
      u: 0.06 + (idx / 12) * 0.88 + (Math.random() - 0.5) * 0.025,
      r: 1.15 + Math.random() * 1.5,
    }));
    this.dustMotes = Array.from({ length: 10 }, () => ({
      x: left + Math.random() * span,
      y: 24 + Math.random() * (this.skyH - 42),
      r: 0.85 + Math.random() * 1.3,
      vx: 2.8 + Math.random() * 3.5,
      vy: -1.4 + Math.random() * 2.8,
      phase: Math.random() * Math.PI * 2,
    }));
    this.stars = Array.from({ length: 24 }, () => ({
      x: 20 + Math.random() * Math.max(120, this.skyW - 40),
      y: 16 + Math.random() * (this.skyH - 40),
      r: 0.6 + Math.random() * 1.0,
      phase: Math.random() * Math.PI * 2,
      speed: 0.8 + Math.random() * 1.5,
    }));
    const petalKind: PetalFlake["kind"] =
      scene === "autumn" ? "autumn" : scene === "midautumn" ? "midautumn" : "sakura";
    this.petals = Array.from({ length: petalKind === "midautumn" ? 9 : 6 }, () =>
      this.makePetal(petalKind, true),
    );
    this.sparks = Array.from({ length: 15 }, () => ({
      x: left + Math.random() * span,
      y: 24 + Math.random() * (this.skyH - 40),
      r: 0.7 + Math.random() * 1.2,
      vx: 0,
      vy: -7 - Math.random() * 9,
      phase: Math.random() * Math.PI * 2,
    }));
    this.splashes = [];
    this.meteor = null;
    this.bursts = [];
  }

  private needsContinuousLoop(): boolean {
    if (this.disposed || document.hidden) return false;
    const glowRunning = this.hasActiveGlowAnimation();
    if (this.reducedMotion) {
      const targetWorking = this.isWorkingGlowTargetActive() ? 1 : 0;
      const targetApproval = this.isApprovalGlowTargetActive() ? 1 : 0;
      return this.glowOpacity !== targetWorking || this.approvalOpacity !== targetApproval;
    }
    if (glowRunning) return true;
    if (this.bursts.length > 0 || this.splashes.length > 0 || this.fogClearEnergy > 0.01)
      return true;

    const scene = this.atmosphere.scene;
    return (
      scene === "snow" ||
      scene === "rain" ||
      scene === "thunderstorm" ||
      scene === "night" ||
      scene === "fog" ||
      scene === "sakura" ||
      scene === "autumn" ||
      scene === "lunar" ||
      scene === "midautumn"
    );
  }

  private syncLoopAndRepaint(): void {
    this.paintOnce();
    if (this.needsContinuousLoop()) {
      if (this.rafId === null) {
        this.lastTickAt = performance.now();
        this.rafId = window.requestAnimationFrame(this.onFrame);
      }
    } else if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private paintOnce(): void {
    const nowSec = performance.now() / 1000;
    this.renderSky(nowSec, 0);
    this.renderInner(nowSec, 0);
  }

  private readonly onFrame = (now: number): void => {
    this.rafId = null;
    if (this.disposed || document.hidden) return;

    const minInterval = this.hasActiveGlowAnimation() ? GLOW_FRAME_MS : AMBIENT_FRAME_MS;
    const elapsed = now - this.lastTickAt;
    if (elapsed >= minInterval - 1) {
      const dt = Math.min(0.06, elapsed / 1000);
      this.lastTickAt = now;
      const nowSec = now / 1000;
      this.renderSky(nowSec, dt);
      this.renderInner(nowSec, dt);
    }

    if (this.needsContinuousLoop()) {
      this.rafId = window.requestAnimationFrame(this.onFrame);
    }
  };

  private rebuildInnerCache(): void {
    if (!this.cCtx || this.cardW <= 0 || this.cardH <= 0) return;
    this.innerCache.width = Math.max(1, Math.round(this.cardW * this.dpr));
    this.innerCache.height = Math.max(1, Math.round(this.cardH * this.dpr));
    const ctx = this.cCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cardW, this.cardH);

    const scene = this.atmosphere.scene;
    if (scene === "none") {
      this.innerCacheDirty = false;
      return;
    }

    const isDark = this.isDark;
    const isCraft = this.isCraft;
    const strength = isCraft ? 0.72 : 1.0;
    const topSafe = isCraft ? 22 : 0;
    const w = this.cardW;
    const h = this.cardH;

    if (scene === "snow") {
      const rnd = mulberry32(isCraft ? 90421 : 42088);
      const mistRgb = isDark ? "168, 212, 255" : "195, 222, 252";
      const stippleRgb = isDark ? "205, 232, 255" : "130, 172, 224";
      const crystalRgb = isDark ? "198, 228, 255" : "112, 158, 218";

      const tr = ctx.createRadialGradient(w - 4, 8, 2, w - 22, 24, Math.min(230, w * 0.36));
      tr.addColorStop(0, `rgba(${mistRgb}, ${((isDark ? 0.16 : 0.42) * strength).toFixed(3)})`);
      tr.addColorStop(0.45, `rgba(${mistRgb}, ${((isDark ? 0.07 : 0.17) * strength).toFixed(3)})`);
      tr.addColorStop(1, `rgba(${mistRgb}, 0)`);
      ctx.fillStyle = tr;
      ctx.fillRect(0, 0, w, h);

      const br = ctx.createRadialGradient(w - 6, h - 4, 2, w - 14, h - 12, 128);
      br.addColorStop(0, `rgba(${mistRgb}, ${((isDark ? 0.11 : 0.28) * strength).toFixed(3)})`);
      br.addColorStop(1, `rgba(${mistRgb}, 0)`);
      ctx.fillStyle = br;
      ctx.fillRect(0, 0, w, h);

      const bl = ctx.createRadialGradient(8, h - 4, 2, 14, h - 10, 78);
      bl.addColorStop(0, `rgba(${mistRgb}, ${((isDark ? 0.08 : 0.22) * strength).toFixed(3)})`);
      bl.addColorStop(1, `rgba(${mistRgb}, 0)`);
      ctx.fillStyle = bl;
      ctx.fillRect(0, 0, w, h);

      const grainCount = isCraft ? 280 : 500;
      for (let i = 0; i < grainCount; i += 1) {
        let gx = 0;
        let gy = 0;
        let df = 0;
        const pick = rnd();
        if (pick < 0.72) {
          const dx = -Math.log(1 - rnd() * 0.96) * (w * 0.085);
          gx = w - dx;
          gy = rnd() * h;
          df = Math.exp(-dx / (w * 0.14)) * (1 - Math.min(1, gy / (h * 1.15)) * 0.45);
        } else if (pick < 0.88) {
          gx = w * (0.56 + rnd() * 0.44);
          const dy = -Math.log(1 - rnd() * 0.94) * 14;
          gy = topSafe + dy;
          df = ((gx - w * 0.56) / (w * 0.44)) * Math.exp(-dy / 20);
        } else {
          const dx = -Math.log(1 - rnd() * 0.92) * 26;
          const dy = -Math.log(1 - rnd() * 0.92) * 22;
          gx = dx;
          gy = h - dy;
          df = Math.exp(-(dx + dy) / 48) * 0.75;
        }
        if (gx < 0 || gx > w || gy < topSafe || gy > h) continue;
        const a = df * (0.14 + rnd() * 0.34) * strength;
        if (a < 0.03) continue;
        ctx.fillStyle = `rgba(${stippleRgb}, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(gx, gy, 0.45 + rnd() * 1.05, 0, Math.PI * 2);
        ctx.fill();
      }

      const cornerFerns = [
        { x: w - 2, y: topSafe + 4, a: Math.PI * 0.76, l: 48, d: 3, lw: 0.95, al: 0.54 },
        { x: w - 14, y: topSafe + 1, a: Math.PI * 0.64, l: 42, d: 3, lw: 0.85, al: 0.48 },
        { x: w - 1, y: topSafe + 19, a: Math.PI * 0.89, l: 38, d: 3, lw: 0.82, al: 0.46 },
        { x: w - 30, y: topSafe + 1, a: Math.PI * 0.58, l: 30, d: 2, lw: 0.72, al: 0.38 },
        { x: w - 1, y: topSafe + 38, a: Math.PI * 0.97, l: 28, d: 2, lw: 0.72, al: 0.36 },
      ];
      for (const f of cornerFerns) {
        drawDendrite(
          ctx,
          f.x,
          f.y,
          f.a,
          f.l * strength,
          f.d,
          f.lw,
          f.al * strength,
          rnd,
          crystalRgb,
        );
      }
      if (!isCraft) {
        for (let i = 0; i < 8; i += 1) {
          const u = 0.54 + (i / 7) * 0.4;
          const tx = w * u + (rnd() - 0.5) * 12;
          const len = (10 + (u - 0.5) * 34) * (0.75 + rnd() * 0.45);
          drawDendrite(
            ctx,
            tx,
            0.5,
            Math.PI * (0.46 + (rnd() - 0.5) * 0.24),
            len,
            2,
            0.66,
            0.14 + (u - 0.5) * 0.58,
            rnd,
            crystalRgb,
          );
        }
      }
      for (const f of [
        { x: w - 2, y: h - 6, a: -Math.PI * 0.78, l: 30, d: 2, lw: 0.75, al: 0.38 },
        { x: w - 16, y: h - 1, a: -Math.PI * 0.64, l: 24, d: 2, lw: 0.68, al: 0.3 },
        { x: 3, y: h - 6, a: -Math.PI * 0.22, l: 25, d: 2, lw: 0.72, al: 0.32 },
      ]) {
        drawDendrite(
          ctx,
          f.x,
          f.y,
          f.a,
          f.l * strength,
          f.d,
          f.lw,
          f.al * strength,
          rnd,
          crystalRgb,
        );
      }
    } else if (scene === "rain" || scene === "thunderstorm") {
      const rnd = mulberry32(77312);
      const hazeRgb = isDark ? "135, 190, 245" : "165, 206, 245";
      const g = ctx.createRadialGradient(w - 8, 12, 4, w - 24, 24, 210);
      g.addColorStop(0, `rgba(${hazeRgb}, ${((isDark ? 0.16 : 0.3) * strength).toFixed(3)})`);
      g.addColorStop(0.55, `rgba(${hazeRgb}, ${((isDark ? 0.06 : 0.11) * strength).toFixed(3)})`);
      g.addColorStop(1, `rgba(${hazeRgb}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 24; i += 1) {
        const dx = -Math.log(1 - rnd() * 0.93) * 44;
        const gx = w - 6 - dx;
        const gy = topSafe + 8 + rnd() * Math.max(12, h - topSafe - 16);
        if (gx < w * 0.62) continue;
        const r = 1.1 + rnd() * 2.3;
        ctx.fillStyle = isDark ? "rgba(0,0,0,0.34)" : "rgba(70,115,170,0.16)";
        ctx.beginPath();
        ctx.arc(gx + 0.4, gy + 0.8, r, 0, Math.PI * 2);
        ctx.fill();
        const bg = ctx.createRadialGradient(gx - r * 0.3, gy - r * 0.3, 0.2, gx, gy, r);
        bg.addColorStop(0, isDark ? "rgba(225,242,255,0.42)" : "rgba(255,255,255,0.85)");
        bg.addColorStop(0.7, isDark ? "rgba(140,196,250,0.18)" : "rgba(180,214,248,0.36)");
        bg.addColorStop(1, isDark ? "rgba(165,212,255,0.34)" : "rgba(116,162,216,0.34)");
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.arc(gx, gy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isDark ? "rgba(255,255,255,0.65)" : "rgba(255,255,255,0.95)";
        ctx.beginPath();
        ctx.arc(gx - r * 0.32, gy - r * 0.32, Math.max(0.4, r * 0.26), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (scene === "sunny") {
      ctx.save();
      const sun = ctx.createRadialGradient(w - 36, 0, 8, w - 50, 12, 230);
      sun.addColorStop(0, isDark ? "rgba(253, 224, 155, 0.14)" : "rgba(254, 215, 130, 0.32)");
      sun.addColorStop(0.48, isDark ? "rgba(251, 191, 36, 0.05)" : "rgba(253, 224, 155, 0.11)");
      sun.addColorStop(1, "rgba(255, 240, 200, 0)");
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, w, h);

      ctx.translate(w - 140, 0);
      ctx.transform(1, 0, -0.45, 1, 0, 0);
      for (const band of [
        { x: 20, bw: 34, a: 0.13 },
        { x: 66, bw: 22, a: 0.09 },
      ]) {
        const bg = ctx.createLinearGradient(0, 0, 0, h * 0.85);
        bg.addColorStop(
          0,
          isDark
            ? `rgba(255, 236, 185, ${(band.a * 0.65).toFixed(3)})`
            : `rgba(255, 232, 165, ${(band.a * 1.4).toFixed(3)})`,
        );
        bg.addColorStop(1, "rgba(255, 235, 180, 0)");
        ctx.fillStyle = bg;
        ctx.fillRect(band.x, 0, band.bw, h * 0.85);
      }
      const prism = ctx.createLinearGradient(54, 0, 62, 0);
      prism.addColorStop(0, "rgba(244, 114, 182, 0)");
      prism.addColorStop(0.35, isDark ? "rgba(251, 146, 60, 0.08)" : "rgba(251, 146, 60, 0.14)");
      prism.addColorStop(0.65, isDark ? "rgba(56, 189, 248, 0.08)" : "rgba(56, 189, 248, 0.14)");
      prism.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = prism;
      ctx.fillRect(54, 0, 8, h * 0.55);
      ctx.restore();
    } else if (scene === "night" || scene === "midautumn") {
      const moon = ctx.createRadialGradient(w - 18, 6, 2, w - 26, 16, 210);
      if (scene === "midautumn") {
        moon.addColorStop(0, isDark ? "rgba(253, 224, 155, 0.16)" : "rgba(245, 200, 118, 0.28)");
        moon.addColorStop(0.5, isDark ? "rgba(217, 178, 108, 0.06)" : "rgba(253, 224, 155, 0.10)");
        moon.addColorStop(1, "rgba(253, 224, 155, 0)");
      } else {
        moon.addColorStop(0, isDark ? "rgba(165, 180, 252, 0.16)" : "rgba(148, 163, 224, 0.22)");
        moon.addColorStop(0.5, isDark ? "rgba(129, 140, 248, 0.06)" : "rgba(165, 180, 252, 0.09)");
        moon.addColorStop(1, "rgba(129, 140, 248, 0)");
      }
      ctx.fillStyle = moon;
      ctx.fillRect(0, 0, w, h);
    } else if (scene === "fog") {
      const rgb = isDark ? "200, 214, 232" : "205, 218, 234";
      for (const [cx, cy, rad] of [
        [w, 0, 210],
        [w, h, 160],
        [0, h, 140],
        [0, 0, 120],
      ] as const) {
        const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
        g.addColorStop(0, `rgba(${rgb}, ${((isDark ? 0.18 : 0.42) * strength).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${rgb}, ${((isDark ? 0.07 : 0.16) * strength).toFixed(3)})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
    } else if (scene === "sakura") {
      const g = ctx.createRadialGradient(w - 10, 10, 4, w - 20, 18, 190);
      g.addColorStop(0, isDark ? "rgba(244, 114, 182, 0.13)" : "rgba(251, 207, 232, 0.34)");
      g.addColorStop(0.55, isDark ? "rgba(244, 114, 182, 0.04)" : "rgba(252, 231, 243, 0.12)");
      g.addColorStop(1, "rgba(251, 207, 232, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (scene === "autumn") {
      const g = ctx.createRadialGradient(w - 10, 10, 4, w - 20, 18, 190);
      g.addColorStop(0, isDark ? "rgba(245, 158, 11, 0.13)" : "rgba(253, 230, 138, 0.32)");
      g.addColorStop(0.55, isDark ? "rgba(217, 119, 6, 0.04)" : "rgba(254, 243, 199, 0.12)");
      g.addColorStop(1, "rgba(253, 230, 138, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (scene === "lunar") {
      const g = ctx.createRadialGradient(w - 8, 8, 2, w - 18, 18, 190);
      g.addColorStop(0, isDark ? "rgba(239, 68, 68, 0.14)" : "rgba(252, 165, 165, 0.22)");
      g.addColorStop(0.5, isDark ? "rgba(245, 158, 11, 0.06)" : "rgba(253, 224, 145, 0.14)");
      g.addColorStop(1, "rgba(245, 158, 11, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.strokeStyle = isDark ? "rgba(245, 200, 120, 0.22)" : "rgba(198, 92, 74, 0.20)";
      ctx.lineWidth = 0.85;
      const ox = w - 10;
      const oy = topSafe + 10;
      for (const s of [14, 24, 34]) {
        ctx.beginPath();
        ctx.moveTo(ox - s, oy);
        ctx.lineTo(ox - s, oy + s * 0.45);
        ctx.lineTo(ox - s * 0.45, oy + s * 0.45);
        ctx.lineTo(ox - s * 0.45, oy + s);
        ctx.lineTo(ox, oy + s);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(ox - 12, oy + 6);
      ctx.lineTo(ox - 6, oy + 12);
      ctx.lineTo(ox - 12, oy + 18);
      ctx.lineTo(ox - 18, oy + 12);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    this.innerCacheDirty = false;
  }

  private renderSky(nowSec: number, dt: number): void {
    const ctx = this.sCtx;
    if (!ctx || this.skyW <= 0) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.skyW, this.skyH);

    const scene = this.atmosphere.scene;
    if (scene === "none") return;

    const isDark = this.isDark;
    const staticOnly = this.reducedMotion;
    const { left, right, span, baseY } = this.roofSpan();

    if (scene === "snow") {
      if (!staticOnly) {
        for (const fl of this.snowFlakes) {
          fl.y += fl.vy * dt;
          fl.x += (fl.vx + Math.sin(nowSec * fl.swayFreq + fl.phase) * fl.swayAmp) * dt;
          const u = (fl.x - left) / span;
          let landed = false;
          if (u >= 0.01 && u <= 0.99) {
            const bin = Math.min(SNOW_BINS - 1, Math.max(0, Math.round(u * (SNOW_BINS - 1))));
            if (fl.y >= baseY - this.pile[bin]!) {
              for (let k = -3; k <= 3; k += 1) {
                const idx = bin + k;
                if (idx >= 0 && idx < SNOW_BINS) {
                  this.pile[idx] = Math.min(
                    this.maxPile[idx]!,
                    this.pile[idx]! + 0.14 * Math.exp(-(k * k) / 4.2),
                  );
                }
              }
              landed = true;
            }
          }
          if (landed || fl.y > this.skyH + 4 || fl.x < -8 || fl.x > this.skyW + 8) {
            Object.assign(fl, this.makeSnow(false));
          }
          ctx.fillStyle = `rgba(${isDark ? "216, 236, 255" : "122, 165, 224"}, ${fl.alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(fl.x, fl.y, fl.r, 0, Math.PI * 2);
          ctx.fill();
        }
        for (let i = 1; i < SNOW_BINS - 1; i += 1) {
          const avg = (this.pile[i - 1]! + this.pile[i]! * 6 + this.pile[i + 1]!) / 8;
          this.pile[i] = this.pile[i]! * 0.95 + avg * 0.05;
        }
      }

      ctx.beginPath();
      ctx.moveTo(left, baseY + 0.6);
      for (let i = 0; i < SNOW_BINS; i += 1) {
        const px = left + (i / (SNOW_BINS - 1)) * span;
        const py = baseY - this.pile[i]!;
        if (i === 0) ctx.lineTo(px, py);
        else {
          const prevX = left + ((i - 1) / (SNOW_BINS - 1)) * span;
          const prevY = baseY - this.pile[i - 1]!;
          ctx.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
        }
      }
      ctx.lineTo(right, baseY + 0.6);
      ctx.closePath();

      const fill = ctx.createLinearGradient(0, baseY - 7, 0, baseY + 1);
      if (isDark) {
        fill.addColorStop(0, "rgba(195, 224, 255, 0.36)");
        fill.addColorStop(1, "rgba(225, 241, 255, 0.58)");
      } else {
        fill.addColorStop(0, "rgba(208, 228, 252, 0.78)");
        fill.addColorStop(1, "rgba(241, 248, 255, 0.96)");
      }
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < SNOW_BINS; i += 1) {
        const px = left + (i / (SNOW_BINS - 1)) * span;
        const py = baseY - this.pile[i]!;
        if (i === 0) ctx.moveTo(px, py);
        else {
          const prevX = left + ((i - 1) / (SNOW_BINS - 1)) * span;
          const prevY = baseY - this.pile[i - 1]!;
          ctx.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
        }
      }
      ctx.strokeStyle = isDark ? "rgba(186, 222, 255, 0.76)" : "rgba(124, 170, 226, 0.84)";
      ctx.lineWidth = 1.05;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(left + 2, baseY + 0.5);
      ctx.lineTo(right - 2, baseY + 0.5);
      ctx.strokeStyle = isDark ? "rgba(165, 208, 255, 0.30)" : "rgba(136, 178, 230, 0.45)";
      ctx.lineWidth = 0.8;
      ctx.stroke();
    } else if (scene === "rain" || scene === "thunderstorm") {
      const rgb = isDark ? "180, 218, 255" : "100, 150, 214";
      if (!staticOnly) {
        if (scene === "thunderstorm") {
          if (nowSec >= this.nextLightningAt) {
            this.lightningFlash = 1;
            this.nextLightningAt = nowSec + 28 + Math.random() * 38;
          }
          if (this.lightningFlash > 0) {
            this.lightningFlash = Math.max(0, this.lightningFlash - dt * 5.2);
            const lg = ctx.createRadialGradient(
              this.skyW * 0.65,
              18,
              10,
              this.skyW * 0.65,
              18,
              this.skyW * 0.45,
            );
            lg.addColorStop(0, `rgba(215, 234, 255, ${(this.lightningFlash * 0.14).toFixed(3)})`);
            lg.addColorStop(1, "rgba(215, 234, 255, 0)");
            ctx.fillStyle = lg;
            ctx.fillRect(0, 0, this.skyW, this.skyH);
          }
        }

        ctx.lineCap = "round";
        for (const rd of this.rainDrops) {
          rd.x += rd.vx * dt;
          rd.y += rd.vy * dt;
          if (rd.x >= left && rd.x <= right && rd.y >= baseY) {
            this.splashes.push({ x: rd.x, y: baseY, life: 0, maxLife: 0.28 });
            Object.assign(rd, this.makeRain(false));
          } else if (rd.y > this.skyH + 10 || rd.x < -12) {
            Object.assign(rd, this.makeRain(false));
          }
          const dx = (rd.vx / rd.vy) * rd.len;
          ctx.strokeStyle = `rgba(${rgb}, ${rd.alpha.toFixed(3)})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(rd.x, rd.y);
          ctx.lineTo(rd.x - dx, rd.y - rd.len);
          ctx.stroke();
        }
        for (let i = this.splashes.length - 1; i >= 0; i -= 1) {
          const sp = this.splashes[i]!;
          sp.life += dt;
          if (sp.life >= sp.maxLife) {
            this.splashes.splice(i, 1);
            continue;
          }
          const t = sp.life / sp.maxLife;
          ctx.strokeStyle = `rgba(${rgb}, ${((1 - t) * 0.55).toFixed(3)})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y - t * 1.5, 1.4 + t * 3.6, Math.PI * 1.1, Math.PI * 1.9);
          ctx.stroke();
        }
      }

      const sheen = ctx.createLinearGradient(left, baseY, right, baseY);
      sheen.addColorStop(0, "rgba(120,175,235,0)");
      sheen.addColorStop(0.15, isDark ? "rgba(170,215,255,0.34)" : "rgba(120,170,230,0.42)");
      sheen.addColorStop(0.85, isDark ? "rgba(170,215,255,0.34)" : "rgba(120,170,230,0.42)");
      sheen.addColorStop(1, "rgba(120,175,235,0)");
      ctx.strokeStyle = sheen;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(left, baseY);
      ctx.lineTo(right, baseY);
      ctx.stroke();

      for (const b of this.roofBeads) {
        const bx = left + b.u * span;
        ctx.fillStyle = isDark ? "rgba(195,228,255,0.48)" : "rgba(165,204,244,0.72)";
        ctx.beginPath();
        ctx.arc(bx, baseY - b.r * 0.45, b.r, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.beginPath();
        ctx.arc(bx - b.r * 0.3, baseY - b.r * 0.8, Math.max(0.35, b.r * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (scene === "sunny") {
      const hour = new Date().getHours();
      const sunProgress = Math.max(0, Math.min(1, (hour - 6) / 12));
      const startX = left + span * (0.1 + sunProgress * 0.35);
      const endX = Math.min(right, startX + span * 0.58);
      const sunRim = ctx.createLinearGradient(startX, baseY, endX, baseY);
      sunRim.addColorStop(0, "rgba(251, 191, 36, 0)");
      sunRim.addColorStop(0.5, isDark ? "rgba(253, 224, 155, 0.48)" : "rgba(245, 178, 60, 0.54)");
      sunRim.addColorStop(1, "rgba(251, 191, 36, 0)");
      ctx.strokeStyle = sunRim;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(startX, baseY);
      ctx.lineTo(endX, baseY);
      ctx.stroke();

      for (const m of this.dustMotes) {
        if (!staticOnly) {
          m.x += m.vx * dt;
          m.y += (m.vy + Math.sin(nowSec * 0.6 + m.phase) * 2.2) * dt;
          if (m.x > right + 10) m.x = left - 6;
          if (m.y < 18) m.y = this.skyH - 28;
          if (m.y > this.skyH - 22) m.y = 22;
        }
        const a = 0.16 + 0.14 * Math.sin(nowSec * 1.1 + m.phase);
        ctx.fillStyle = isDark
          ? `rgba(254, 232, 165, ${a.toFixed(3)})`
          : `rgba(225, 162, 56, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (scene === "night" || scene === "midautumn") {
      for (const st of this.stars) {
        const tw = staticOnly
          ? 0.42
          : 0.22 + 0.45 * (0.5 + 0.5 * Math.sin(nowSec * st.speed + st.phase));
        ctx.fillStyle = isDark
          ? `rgba(218, 228, 255, ${tw.toFixed(3)})`
          : `rgba(99, 114, 178, ${(tw * 0.78).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!staticOnly) {
        if (scene === "night") {
          if (!this.meteor && nowSec >= this.nextMeteorAt) {
            this.spawnMeteor();
            this.nextMeteorAt = nowSec + 24 + Math.random() * 24;
          }
          if (this.meteor) {
            this.meteor.life += dt;
            this.meteor.x += this.meteor.vx * dt;
            this.meteor.y += this.meteor.vy * dt;
            const t = this.meteor.life / this.meteor.maxLife;
            if (t >= 1) {
              this.meteor = null;
            } else {
              const alpha = Math.sin(t * Math.PI) * 0.84;
              const len = Math.hypot(this.meteor.vx, this.meteor.vy) || 1;
              const tx = this.meteor.x - (this.meteor.vx / len) * 42;
              const ty = this.meteor.y - (this.meteor.vy / len) * 42;
              const mg = ctx.createLinearGradient(this.meteor.x, this.meteor.y, tx, ty);
              mg.addColorStop(
                0,
                isDark
                  ? `rgba(240, 246, 255, ${alpha.toFixed(3)})`
                  : `rgba(108, 122, 210, ${alpha.toFixed(3)})`,
              );
              mg.addColorStop(1, "rgba(180, 198, 255, 0)");
              ctx.strokeStyle = mg;
              ctx.lineWidth = 1.4;
              ctx.lineCap = "round";
              ctx.beginPath();
              ctx.moveTo(this.meteor.x, this.meteor.y);
              ctx.lineTo(tx, ty);
              ctx.stroke();
            }
          }
        } else {
          // Subtle drifting golden osmanthus motes for Mid-Autumn.
          const fill = isDark ? "rgba(253, 224, 130, 0.72)" : "rgba(217, 154, 42, 0.72)";
          for (const p of this.petals) {
            p.x += (p.vx + Math.sin(nowSec * 1.2 + p.phase) * 10) * dt;
            p.y += p.vy * dt;
            if (p.y > baseY + 4 || p.x > this.skyW + 18)
              Object.assign(p, this.makePetal("midautumn", false));
            ctx.save();
            ctx.translate(p.x, p.y);
            drawPetalShape(ctx, "midautumn", p.size, fill);
            ctx.restore();
          }
        }
      }

      const moonRim = ctx.createLinearGradient(left, baseY, right, baseY);
      const rimColor =
        scene === "midautumn"
          ? isDark
            ? "rgba(253,224,155,0.48)"
            : "rgba(217,158,64,0.45)"
          : isDark
            ? "rgba(199,210,254,0.42)"
            : "rgba(129,140,218,0.38)";
      moonRim.addColorStop(0, "rgba(165,180,252,0)");
      moonRim.addColorStop(0.5, rimColor);
      moonRim.addColorStop(1, "rgba(165,180,252,0)");
      ctx.strokeStyle = moonRim;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(left, baseY);
      ctx.lineTo(right, baseY);
      ctx.stroke();
    } else if (scene === "fog") {
      const rgb = isDark ? "196, 212, 232" : "180, 198, 218";
      const t = staticOnly ? 12 : nowSec;
      for (const band of [
        {
          ox: ((t * 9) % (this.skyW + 240)) - 120,
          y: baseY - 12,
          rx: 190,
          ry: 26,
          a: isDark ? 0.14 : 0.34,
        },
        {
          ox: this.skyW - ((t * 6.5) % (this.skyW + 280)) + 120,
          y: baseY - 24,
          rx: 230,
          ry: 32,
          a: isDark ? 0.1 : 0.26,
        },
      ]) {
        const g = ctx.createRadialGradient(band.ox, band.y, 10, band.ox, band.y, band.rx);
        g.addColorStop(0, `rgba(${rgb}, ${band.a})`);
        g.addColorStop(0.6, `rgba(${rgb}, ${(band.a * 0.4).toFixed(3)})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.save();
        ctx.translate(band.ox, band.y);
        ctx.scale(1, band.ry / band.rx);
        ctx.translate(-band.ox, -band.y);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(band.ox, band.y, band.rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else if (scene === "sakura" || scene === "autumn") {
      const fill =
        scene === "sakura"
          ? isDark
            ? "rgba(249, 168, 212, 0.72)"
            : "rgba(244, 152, 190, 0.76)"
          : isDark
            ? "rgba(251, 191, 36, 0.74)"
            : "rgba(226, 154, 42, 0.78)";
      if (!staticOnly) {
        for (const p of this.petals) {
          p.x += (p.vx + Math.sin(nowSec * 1.4 + p.phase) * 14) * dt;
          p.y += p.vy * dt;
          p.rot += p.vrot * dt;
          p.flip += 2.6 * dt;
          if (p.y > baseY + 4 || p.x > this.skyW + 18) {
            Object.assign(p, this.makePetal(scene, false));
          }
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(1, 0.45 + 0.55 * Math.abs(Math.cos(p.flip)));
          drawPetalShape(ctx, scene, p.size, fill);
          ctx.restore();
        }
      }
      for (const pp of [
        { u: 0.14, rot: -0.25, size: 4.8 },
        { u: 0.78, rot: 0.38, size: 5.2 },
        { u: 0.84, rot: -0.15, size: 4.3 },
      ]) {
        ctx.save();
        ctx.translate(left + pp.u * span, baseY - 1.8);
        ctx.rotate(pp.rot);
        drawPetalShape(ctx, scene, pp.size, fill);
        ctx.restore();
      }
    } else if (scene === "lunar") {
      if (!staticOnly) {
        for (const sp of this.sparks) {
          sp.y += sp.vy * dt;
          sp.x += Math.sin(nowSec * 1.1 + sp.phase) * 5 * dt;
          if (sp.y < 14) {
            sp.y = baseY - 2;
            sp.x = left + Math.random() * span;
          }
          const a = 0.48 * Math.min(1, (sp.y - 14) / 36);
          ctx.fillStyle = isDark
            ? `rgba(253, 214, 128, ${a.toFixed(3)})`
            : `rgba(218, 134, 48, ${a.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      const rim = ctx.createLinearGradient(left, baseY, right, baseY);
      rim.addColorStop(0, "rgba(245, 158, 11, 0)");
      rim.addColorStop(0.25, isDark ? "rgba(251, 191, 36, 0.45)" : "rgba(217, 119, 6, 0.42)");
      rim.addColorStop(0.75, isDark ? "rgba(248, 113, 113, 0.42)" : "rgba(220, 72, 72, 0.36)");
      rim.addColorStop(1, "rgba(245, 158, 11, 0)");
      ctx.strokeStyle = rim;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(left, baseY);
      ctx.lineTo(right, baseY);
      ctx.stroke();
    }

    for (let i = this.bursts.length - 1; i >= 0; i -= 1) {
      const b = this.bursts[i]!;
      b.life += dt;
      if (b.life >= b.maxLife) {
        this.bursts.splice(i, 1);
        continue;
      }
      b.vy += 42 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      const a = (1 - b.life / b.maxLife) * 0.78;
      ctx.fillStyle = `rgba(${b.rgb}, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private renderInner(nowSec: number, dt: number): void {
    const ctx = this.iCtx;
    if (!ctx || this.cardW <= 0 || this.cardH <= 0) return;

    if (this.innerCacheDirty) {
      this.rebuildInnerCache();
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cardW, this.cardH);

    if (this.fogClearEnergy > 0) {
      this.fogClearEnergy = Math.max(0, this.fogClearEnergy - dt * 0.35);
    }

    if (this.atmosphere.scene !== "none") {
      ctx.save();
      if (this.atmosphere.scene === "fog" && this.fogClearEnergy > 0.01) {
        ctx.globalAlpha = Math.max(0.22, 1 - this.fogClearEnergy * 0.72);
      }
      ctx.drawImage(this.innerCache, 0, 0, this.cardW, this.cardH);
      ctx.restore();
    }

    // Smoothly crossfade working orbit glow and approval champagne breathing arc.
    const targetWorking = this.isWorkingGlowTargetActive() ? 1 : 0;
    const targetApproval = this.isApprovalGlowTargetActive() ? 1 : 0;
    if (dt > 0) {
      const workRate = targetWorking > this.glowOpacity ? 3.2 : 2.6;
      this.glowOpacity += (targetWorking - this.glowOpacity) * Math.min(1, dt * workRate);
      if (Math.abs(targetWorking - this.glowOpacity) < 0.004) {
        this.glowOpacity = targetWorking;
      }

      const approvalRate = targetApproval > this.approvalOpacity ? 4.2 : 3.2;
      this.approvalOpacity +=
        (targetApproval - this.approvalOpacity) * Math.min(1, dt * approvalRate);
      if (Math.abs(targetApproval - this.approvalOpacity) < 0.004) {
        this.approvalOpacity = targetApproval;
      }
    } else {
      if (targetWorking === 1 && this.glowOpacity === 0) this.glowOpacity = 1;
      if (targetApproval === 1 && this.approvalOpacity === 0) this.approvalOpacity = 1;
    }

    if (this.bloomProgress < 1 && dt > 0) {
      this.bloomProgress = Math.min(1, this.bloomProgress + dt / COMPLETION_BLOOM_DURATION_S);
      if (this.bloomProgress >= 1) {
        this.surface.dataset.weftGlowState = this.resolveGlowStateLabel();
      }
    }

    if (this.glowOpacity > 0.004) {
      if (!this.reducedMotion && dt > 0) {
        // At 0.25x speed -> ~12s per full clockwise orbit around the entire composer perimeter.
        const lapsPerSec = this.config.glowSpeed * 0.32;
        this.glowPhase = (this.glowPhase + dt * lapsPerSec) % 1;
      }
      this.drawOrbitingGlowRibbon(ctx, this.glowOpacity);
    }

    if (this.approvalOpacity > 0.004) {
      this.drawChampagneApprovalArc(ctx, this.approvalOpacity, nowSec);
    }

    if (this.bloomProgress < 1) {
      this.drawCompletionBloom(ctx, this.bloomProgress);
    }

    if (
      this.config.glowEnabled &&
      this.config.glowContextHorizon &&
      this.contextPercent !== null &&
      this.contextPercent > 0
    ) {
      const idleStrength = Math.max(
        0,
        1 - this.glowOpacity - this.approvalOpacity - (this.bloomProgress < 1 ? 0.85 : 0),
      );
      if (idleStrength > 0.02) {
        this.drawIdleContextHorizon(ctx, this.contextPercent, idleStrength, nowSec);
      }
    }
  }

  private drawOrbitingGlowRibbon(
    ctx: CanvasRenderingContext2D,
    opacity: number,
    overrideStops?: readonly Rgb[],
    overridePhase?: number,
    overrideArcSpan?: number,
  ): void {
    const w = this.cardW;
    const h = this.cardH;
    if (w <= 4 || h <= 4) return;
    const r = Math.max(0, Math.min(this.cardRadius, w * 0.5, h * 0.5));
    const stops =
      overrideStops ?? resolveGlowStops(this.config.glowPalette, this.isCraft, this.isDark);
    const phase = overridePhase ?? this.glowPhase;
    const orbitAngle = phase * Math.PI * 2;
    const aspectY = h / w;
    const fillSpan = Math.max(w, h) * 1.6;
    const arcSpan = overrideArcSpan ?? 0.46;
    const thicknessScale = 0.45 + (this.config.glowThickness / 100) * 1.25;

    const buildConicGradient = (alphaScale: number): CanvasGradient => {
      const grad = ctx.createConicGradient(orbitAngle, 0, 0);
      const samples = 24;
      const first = stops[0]!;
      const last = stops[stops.length - 1]!;
      grad.addColorStop(0, `rgba(${first.r}, ${first.g}, ${first.b}, 0)`);
      for (let i = 1; i < samples; i += 1) {
        const u = i / samples;
        const env = Math.pow(Math.sin(u * Math.PI), 0.78);
        const alpha = env * opacity * alphaScale;
        const c = interpolateStops(stops, u);
        grad.addColorStop(u * arcSpan, `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha.toFixed(3)})`);
      }
      grad.addColorStop(arcSpan, `rgba(${last.r}, ${last.g}, ${last.b}, 0)`);
      grad.addColorStop(1, `rgba(${first.r}, ${first.g}, ${first.b}, 0)`);
      return grad;
    };

    const fillBorderRing = (ringWidth: number, alphaScale: number, blurPx: number): void => {
      const innerR = Math.max(0, r - ringWidth);
      ctx.save();
      // Clip strictly inside the composer's outer rounded corner so inner bloom never leaks outside.
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, r);
      ctx.clip();

      if (blurPx > 0) {
        ctx.filter = `blur(${blurPx}px)`;
      }

      // Even-odd clip yields an exact uniform pixel-width border ring unaffected by conic aspect scaling.
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, r);
      ctx.roundRect(
        ringWidth,
        ringWidth,
        Math.max(1, w - ringWidth * 2),
        Math.max(1, h - ringWidth * 2),
        innerR,
      );
      ctx.clip("evenodd");

      ctx.translate(w * 0.5, h * 0.5);
      ctx.scale(1, aspectY);
      ctx.fillStyle = buildConicGradient(alphaScale);
      ctx.fillRect(-fillSpan, -fillSpan, fillSpan * 2, fillSpan * 2);
      ctx.restore();
    };

    // Pass 1: Silky wide inward glow wash; Pass 2: Focused inner halo; Pass 3: Crisp border ribbon.
    fillBorderRing(5.4 * thicknessScale, this.isDark ? 0.62 : 0.48, 7.6 * thicknessScale);
    fillBorderRing(2.95 * thicknessScale, this.isDark ? 0.52 : 0.42, 2.8 * thicknessScale);
    fillBorderRing(2.3 * thicknessScale, 0.96, 0);
  }

  private drawChampagneApprovalArc(
    ctx: CanvasRenderingContext2D,
    opacity: number,
    nowSec: number,
  ): void {
    const w = this.cardW;
    const h = this.cardH;
    if (w <= 24 || h <= 16) return;
    const r = Math.max(0, Math.min(this.cardRadius, w * 0.5, h * 0.5));
    const breath = this.reducedMotion ? 0.85 : 0.58 + 0.42 * Math.sin(nowSec * 2.4);
    const a = opacity * breath;
    if (a <= 0.01) return;

    const span = Math.max(48, Math.min(w - r * 2.2, w * 0.56));
    const x0 = w * 0.5 - span * 0.5;
    const x1 = w * 0.5 + span * 0.5;
    // When an attached approval drawer fuses above the composer surface, cradle the divider seam;
    // when detached (subagent approval), glow cleanly along the top-center bezel.
    let seamY = 1.5;
    if (this.innerHost !== this.surface) {
      const relativeTop =
        this.surface.getBoundingClientRect().top - this.innerHost.getBoundingClientRect().top;
      if (relativeTop > 8 && relativeTop < h - 12) {
        seamY = relativeTop + 0.5;
      }
    }

    const edgeR = this.isDark ? 238 : 223;
    const edgeG = this.isDark ? 178 : 146;
    const edgeB = this.isDark ? 82 : 32;
    const coreR = this.isDark ? 255 : 245;
    const coreG = this.isDark ? 232 : 192;
    const coreB = this.isDark ? 186 : 102;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, r);
    ctx.clip();

    const haloGrad = ctx.createLinearGradient(x0, seamY, x1, seamY);
    haloGrad.addColorStop(0, `rgba(${edgeR}, ${edgeG}, ${edgeB}, 0)`);
    haloGrad.addColorStop(
      0.25,
      `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${(a * (this.isDark ? 0.44 : 0.3)).toFixed(3)})`,
    );
    haloGrad.addColorStop(
      0.5,
      `rgba(${coreR}, ${coreG}, ${coreB}, ${(a * (this.isDark ? 0.68 : 0.48)).toFixed(3)})`,
    );
    haloGrad.addColorStop(
      0.75,
      `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${(a * (this.isDark ? 0.44 : 0.3)).toFixed(3)})`,
    );
    haloGrad.addColorStop(1, `rgba(${edgeR}, ${edgeG}, ${edgeB}, 0)`);
    ctx.filter = "blur(5.5px)";
    ctx.strokeStyle = haloGrad;
    ctx.lineWidth = 4.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, seamY + 0.4);
    ctx.lineTo(x1, seamY + 0.4);
    ctx.stroke();

    ctx.filter = "none";
    const coreGrad = ctx.createLinearGradient(x0 + span * 0.08, seamY, x1 - span * 0.08, seamY);
    coreGrad.addColorStop(0, `rgba(${edgeR}, ${edgeG}, ${edgeB}, 0)`);
    coreGrad.addColorStop(
      0.3,
      `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${(a * (this.isDark ? 0.86 : 0.74)).toFixed(3)})`,
    );
    coreGrad.addColorStop(
      0.5,
      `rgba(${coreR}, ${coreG}, ${coreB}, ${(a * (this.isDark ? 0.98 : 0.9)).toFixed(3)})`,
    );
    coreGrad.addColorStop(
      0.7,
      `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${(a * (this.isDark ? 0.86 : 0.74)).toFixed(3)})`,
    );
    coreGrad.addColorStop(1, `rgba(${edgeR}, ${edgeG}, ${edgeB}, 0)`);
    ctx.strokeStyle = coreGrad;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(x0 + span * 0.08, seamY);
    ctx.lineTo(x1 - span * 0.08, seamY);
    ctx.stroke();
    ctx.restore();
  }

  private drawCompletionBloom(ctx: CanvasRenderingContext2D, p: number): void {
    const w = this.cardW;
    const h = this.cardH;
    if (w <= 24 || h <= 16) return;
    const r = Math.max(0, Math.min(this.cardRadius, w * 0.5, h * 0.5));
    const easeOut = 1 - Math.pow(1 - p, 3);

    // Phase 1 (0..0.52): unhurried ribbon glide & convergence onto top-center crest in pearlescent mint.
    if (p < 0.54) {
      const sub = p / 0.54;
      const easedSub = 1 - Math.pow(1 - sub, 2.4);
      const targetPhase = 0.71;
      let delta = targetPhase - this.bloomStartPhase;
      if (delta < 0) delta += 1;
      const phase = (this.bloomStartPhase + delta * easedSub) % 1;
      const arcSpan = Math.max(0.1, 0.36 * (1 - easedSub * 0.68));
      const fade = Math.sin(sub * Math.PI);
      const pearlStops: readonly Rgb[] = [
        { r: 120, g: 215, b: 196 },
        { r: 240, g: 252, b: 249 },
        { r: 132, g: 194, b: 242 },
      ];
      this.drawOrbitingGlowRibbon(ctx, fade * 0.82, pearlStops, phase, arcSpan);
    }

    // Phase 2 (0.22..1.0): slow, serene pearlescent halo crest breathing along top & perimeter then fading out.
    if (p > 0.22) {
      const rp = (p - 0.22) / 0.78;
      const inset = Math.min(6, rp * 5.2);
      const ringAlpha = Math.pow(1 - rp, 1.95) * (this.isDark ? 0.54 : 0.42);

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, r);
      ctx.clip();

      ctx.strokeStyle = `rgba(116, 214, 190, ${ringAlpha.toFixed(3)})`;
      ctx.lineWidth = 2.1 * (1 - rp * 0.48);
      ctx.filter = `blur(${(1.2 + rp * 4.2).toFixed(2)}px)`;
      ctx.beginPath();
      ctx.roundRect(
        inset,
        inset,
        Math.max(4, w - inset * 2),
        Math.max(4, h - inset * 2),
        Math.max(2, r - inset),
      );
      ctx.stroke();

      const crestAlpha = Math.pow(1 - rp, 1.65) * (this.isDark ? 0.72 : 0.56);
      const crestW = Math.min(w - r * 1.6, 68 + easeOut * 168);
      const x0 = w * 0.5 - crestW * 0.5;
      const x1 = w * 0.5 + crestW * 0.5;
      const crestGrad = ctx.createLinearGradient(x0, 1.5, x1, 1.5);
      crestGrad.addColorStop(0, "rgba(116, 214, 190, 0)");
      crestGrad.addColorStop(0.5, `rgba(176, 238, 222, ${crestAlpha.toFixed(3)})`);
      crestGrad.addColorStop(1, "rgba(116, 214, 190, 0)");
      ctx.filter = "blur(2.2px)";
      ctx.strokeStyle = crestGrad;
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x0, 1.5);
      ctx.lineTo(x1, 1.5);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawIdleContextHorizon(
    ctx: CanvasRenderingContext2D,
    contextPercent: number,
    idleStrength: number,
    nowSec: number,
  ): void {
    const w = this.cardW;
    const h = this.cardH;
    if (w <= 48 || h <= 16) return;
    const ratio = Math.min(1, Math.max(0.08, contextPercent / 100));
    const span = Math.max(44, (w - 64) * ratio);
    const x0 = (w - span) * 0.5;
    const x1 = x0 + span;
    const y = h - 1.25;

    let color: Rgb;
    let alpha: number;
    if (contextPercent >= 85) {
      color = { r: 235, g: 82, b: 104 };
      const pulse = this.reducedMotion ? 0.72 : 0.52 + 0.24 * Math.sin(nowSec * 2.6);
      alpha = pulse * idleStrength;
    } else if (contextPercent >= 65) {
      color = { r: 223, g: 146, b: 32 };
      alpha = (this.isDark ? 0.52 : 0.44) * idleStrength;
    } else {
      color = this.isDark ? { r: 148, g: 163, b: 184 } : { r: 100, g: 116, b: 139 };
      alpha = (this.isDark ? 0.14 : 0.11) * idleStrength;
    }

    ctx.save();
    const grad = ctx.createLinearGradient(x0, y, x1, y);
    grad.addColorStop(0, `rgba(${color.r}, ${color.g}, ${color.b}, 0)`);
    grad.addColorStop(0.15, `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.85, `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(${color.r}, ${color.g}, ${color.b}, 0)`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = contextPercent >= 65 ? 1.8 : 1.3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();

    if (contextPercent >= 65) {
      ctx.filter = "blur(3.2px)";
      ctx.lineWidth = 3.4;
      ctx.stroke();
    }
    ctx.restore();
  }

  private spawnMeteor(): void {
    this.meteor = {
      x: this.skyW * (0.28 + Math.random() * 0.44),
      y: 18 + Math.random() * 24,
      vx: 250 + Math.random() * 80,
      vy: 60 + Math.random() * 24,
      life: 0,
      maxLife: 0.68,
    };
  }

  private spawnBurst(x: number, y: number, count: number, rgb: string): void {
    for (let i = 0; i < count; i += 1) {
      this.bursts.push({
        x: x + (Math.random() - 0.5) * 8,
        y: y - Math.random() * 2,
        vx: (Math.random() - 0.5) * 38,
        vy: -16 - Math.random() * 28,
        r: 0.75 + Math.random() * 1.3,
        life: 0,
        maxLife: 0.46 + Math.random() * 0.34,
        rgb,
      });
    }
  }

  private triggerSendReaction(): void {
    if (this.reducedMotion || this.atmosphere.scene === "none") return;
    if (this.jostleTimer !== null) window.clearTimeout(this.jostleTimer);
    delete this.roofHost.dataset.weftAtmoJostle;
    void this.roofHost.offsetWidth;
    this.roofHost.dataset.weftAtmoJostle = "true";
    this.jostleTimer = window.setTimeout(() => {
      delete this.roofHost.dataset.weftAtmoJostle;
      this.jostleTimer = null;
    }, 260);

    const { left, span, baseY } = this.roofSpan();
    const scene = this.atmosphere.scene;
    if (scene === "snow") {
      for (let i = 0; i < SNOW_BINS; i += 1) {
        this.pile[i] = Math.max(this.basePile[i]! * 0.55, this.pile[i]! * 0.78);
      }
      const rgb = this.isDark ? "226, 240, 255" : "130, 174, 230";
      for (let i = 0; i < 8; i += 1) {
        this.spawnBurst(left + Math.random() * span, baseY - 3, 2, rgb);
      }
    } else if (scene === "rain" || scene === "thunderstorm") {
      for (let i = 0; i < 6; i += 1) {
        this.splashes.push({ x: left + Math.random() * span, y: baseY, life: 0, maxLife: 0.3 });
      }
    } else if (scene === "night") {
      this.spawnMeteor();
    } else if (scene === "lunar") {
      for (let i = 0; i < 6; i += 1) {
        this.spawnBurst(left + Math.random() * span, baseY - 2, 3, "245, 185, 72");
      }
    } else if (scene === "sakura" || scene === "autumn") {
      const rgb = scene === "sakura" ? "244, 152, 190" : "234, 170, 50";
      for (let i = 0; i < 5; i += 1) {
        this.spawnBurst(left + Math.random() * span, baseY - 2, 2, rgb);
      }
    } else if (scene === "fog") {
      this.fogClearEnergy = 1;
    }
    this.syncLoopAndRepaint();
  }

  private readonly onWindowPointerMove = (event: PointerEvent): void => {
    if (this.reducedMotion || this.atmosphere.scene === "none") return;
    const rect = this.roofHost.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (
      event.clientX < rect.left + 14 ||
      event.clientX > rect.right - 14 ||
      event.clientY < rect.top - 12 ||
      event.clientY > rect.top + 8
    ) {
      return;
    }

    const xCanvas = event.clientX - rect.left + 16;
    const { left, span, baseY } = this.roofSpan();
    const u = (xCanvas - left) / Math.max(1, span);
    if (u < 0.02 || u > 0.98) return;

    const scene = this.atmosphere.scene;
    if (scene === "snow") {
      const bin = Math.min(SNOW_BINS - 1, Math.max(0, Math.round(u * (SNOW_BINS - 1))));
      if (this.pile[bin]! > 1.0) {
        const ySurf = baseY - this.pile[bin]!;
        for (let k = -4; k <= 4; k += 1) {
          const idx = bin + k;
          if (idx >= 0 && idx < SNOW_BINS) {
            this.pile[idx] = Math.max(0.55, this.pile[idx]! - 0.35 * Math.exp(-(k * k) / 6));
          }
        }
        if (Math.random() < 0.65) {
          this.spawnBurst(xCanvas, ySurf, 3, this.isDark ? "226, 240, 255" : "130, 174, 230");
        }
      }
    } else if ((scene === "rain" || scene === "thunderstorm") && Math.random() < 0.25) {
      this.splashes.push({ x: xCanvas, y: baseY, life: 0, maxLife: 0.28 });
    } else if ((scene === "sakura" || scene === "autumn") && Math.random() < 0.22) {
      this.spawnBurst(xCanvas, baseY - 2, 2, scene === "sakura" ? "244, 152, 190" : "234, 170, 50");
    }
  };

  private readonly onEditorInput = (): void => {
    if (this.atmosphere.scene === "fog" && !this.reducedMotion) {
      this.fogClearEnergy = Math.min(1, this.fogClearEnergy + 0.28);
      this.syncLoopAndRepaint();
    }
  };

  private readonly onEditorKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      if (this.enterCheckTimer !== null) window.clearTimeout(this.enterCheckTimer);
      this.enterCheckTimer = window.setTimeout(() => {
        this.enterCheckTimer = null;
        if (this.disposed) return;
        if (this.editor && this.editor.textContent?.trim() === "") {
          this.triggerSendReaction();
        }
      }, 28);
    }
  };

  private readonly onFormSubmit = (): void => {
    this.triggerSendReaction();
  };

  private readonly onVisibilityChange = (): void => {
    this.syncLoopAndRepaint();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    if (this.jostleTimer !== null) window.clearTimeout(this.jostleTimer);
    if (this.enterCheckTimer !== null) window.clearTimeout(this.enterCheckTimer);

    this.editor?.removeEventListener("input", this.onEditorInput);
    this.editor?.removeEventListener("keydown", this.onEditorKeyDown);
    this.form?.removeEventListener("submit", this.onFormSubmit);
    window.removeEventListener("pointermove", this.onWindowPointerMove);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);

    this.unobserveSurface();
    this.unobserveRoof?.();
    this.unwatchReduced();
    this.skyCanvas.remove();
    this.innerCanvas.remove();
    delete this.roofHost.dataset.weftAtmoJostle;
    delete this.surface.dataset.weftAtmosphereScene;
    delete this.surface.dataset.weftGlowActive;
    delete this.surface.dataset.weftGlowState;
    delete this.surface.dataset.weftGlowPalette;
  }
}

function hasRelevantMutation(
  records: readonly MutationRecord[],
  owned: (node: Node) => boolean,
): boolean {
  for (const record of records) {
    if (owned(record.target)) continue;
    if (record.type === "attributes") return true;
    for (const node of record.addedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && !owned(node)) return true;
    }
    for (const node of record.removedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && !owned(node)) return true;
    }
  }
  return false;
}

export function startComposerAtmosphere(root: ParentNode = document): () => void {
  if (typeof document === "undefined") return () => {};

  const instances = new Map<HTMLElement, ComposerAtmosphereInstance>();
  const observerTarget = root instanceof Document ? (root.body ?? root.documentElement) : root;
  let reconcileRaf: number | null = null;
  let disposed = false;

  const isOwned = (node: Node): boolean => {
    for (const instance of instances.values()) {
      if (instance.ownsNode(node)) return true;
    }
    return false;
  };

  const broadcastState = (): void => {
    const config = getComposerAtmosphereConfig();
    const atmosphere = resolveEffectiveAtmosphere(config, getLiveWeatherSnapshot());
    for (const instance of instances.values()) {
      instance.syncExternalState(config, atmosphere);
    }
  };

  const reconcile = (): void => {
    if (reconcileRaf !== null) {
      window.cancelAnimationFrame(reconcileRaf);
      reconcileRaf = null;
    }
    if (disposed) return;

    const surfaces = new Set(root.querySelectorAll<HTMLElement>(SURFACE_SELECTOR));
    for (const [surface, instance] of instances) {
      if (!surfaces.has(surface) || !surface.isConnected) {
        instance.dispose();
        instances.delete(surface);
      } else {
        instance.syncDomStructure();
      }
    }

    for (const surface of surfaces) {
      if (instances.has(surface)) continue;
      instances.set(surface, new ComposerAtmosphereInstance(surface));
    }
  };

  const domObserver =
    typeof MutationObserver === "function" && observerTarget
      ? new MutationObserver((records) => {
          if (disposed || reconcileRaf !== null) return;
          if (!hasRelevantMutation(records, isOwned)) return;
          reconcileRaf = window.requestAnimationFrame(() => {
            reconcileRaf = null;
            if (!disposed) reconcile();
          });
        })
      : null;

  if (domObserver && observerTarget) {
    domObserver.observe(observerTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "data-composer-action",
        "data-chat-composer-running",
        "data-weft-approval-card",
        "data-weft-child-approval-card",
        "data-weft-context-percent",
        "data-weft-thread-key",
      ],
    });
  }

  const unobserveTheme = observeWeftThemeChanges(() => {
    if (disposed) return;
    for (const instance of instances.values()) {
      instance.syncTheme();
    }
  });

  const unsubscribeConfig = subscribeComposerAtmosphereConfig(() => {
    if (disposed) return;
    const cfg = getComposerAtmosphereConfig();
    if (cfg.weatherMode === "auto") {
      void refreshLiveWeather();
    }
    broadcastState();
  });

  const unsubscribeWeather = subscribeLiveWeather(() => {
    if (!disposed) broadcastState();
  });

  reconcile();

  if (getComposerAtmosphereConfig().weatherMode === "auto") {
    void refreshLiveWeather();
  }
  const weatherTimer = window.setInterval(() => {
    if (!document.hidden && getComposerAtmosphereConfig().weatherMode === "auto") {
      void refreshLiveWeather();
    }
  }, WEATHER_REFRESH_INTERVAL_MS);

  return () => {
    disposed = true;
    if (reconcileRaf !== null) window.cancelAnimationFrame(reconcileRaf);
    window.clearInterval(weatherTimer);
    domObserver?.disconnect();
    unobserveTheme();
    unsubscribeConfig();
    unsubscribeWeather();
    for (const instance of instances.values()) {
      instance.dispose();
    }
    instances.clear();
  };
}
