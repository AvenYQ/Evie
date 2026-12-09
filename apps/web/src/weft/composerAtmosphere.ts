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
const SKY_BASE_OFFSET = 14;
const SNOW_BINS = 160;
const AMBIENT_FRAME_MS = 1000 / 30;
const GLOW_FRAME_MS = 1000 / 60;
const COMPLETION_BLOOM_DURATION_S = 1.38;
const WEATHER_REFRESH_INTERVAL_MS = 35 * 60 * 1000;

interface RoofGeometry {
  readonly left: number;
  readonly right: number;
  readonly span: number;
  readonly baseY: number;
  readonly flatLeft: number;
  readonly flatRight: number;
  readonly outerR: number;
}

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
  glint: boolean;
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
  if (length < 2.2 || depth <= 0 || alpha < 0.015) return;
  // Subtle organic curve along frost needles like crystalline ice feathers on glass.
  const bend = (rnd() - 0.5) * (depth >= 3 ? 0.14 : 0.08);
  const mx = x + Math.cos(angle + bend * 0.5) * (length * 0.52);
  const my = y + Math.sin(angle + bend * 0.5) * (length * 0.52);
  const x2 = x + Math.cos(angle + bend) * length;
  const y2 = y + Math.sin(angle + bend) * length;

  const grad = ctx.createLinearGradient(x, y, x2, y2);
  grad.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
  grad.addColorStop(0.62, `rgba(${rgb}, ${(alpha * 0.52).toFixed(3)})`);
  grad.addColorStop(1, `rgba(${rgb}, ${(alpha * 0.05).toFixed(3)})`);

  ctx.strokeStyle = grad;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(mx, my, x2, y2);
  ctx.stroke();

  const steps = Math.max(2, Math.floor(length / (depth === 3 ? 5.6 : 4.6)));
  for (let s = 1; s <= steps; s += 1) {
    const t = s / (steps + 0.45);
    const inv = 1 - t;
    const bx = inv * inv * x + 2 * inv * t * mx + t * t * x2;
    const by = inv * inv * y + 2 * inv * t * my + t * t * y2;
    const tangent = angle + bend * t;
    // Forward-sweeping ~28°–38° ice-feather branching prevents dense spiderweb cross-hatching.
    const barbLen = length * (0.24 + rnd() * 0.2) * (1 - t * 0.58);
    const spread = 0.48 + rnd() * 0.18;
    for (const side of [-1, 1] as const) {
      if (rnd() < 0.84) {
        drawDendrite(
          ctx,
          bx,
          by,
          tangent + side * spread,
          barbLen,
          depth - 1,
          Math.max(0.24, width * 0.62),
          alpha * (0.74 - t * 0.36),
          rnd,
          rgb,
        );
      }
    }
  }
}

function drawSakuraPetal(
  ctx: CanvasRenderingContext2D,
  size: number,
  isDark: boolean,
  alpha = 1,
): void {
  const grad = ctx.createRadialGradient(-size * 0.12, -size * 0.25, size * 0.08, 0, 0, size * 1.15);
  if (isDark) {
    grad.addColorStop(0, `rgba(255, 232, 242, ${(0.84 * alpha).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(249, 178, 212, ${(0.72 * alpha).toFixed(3)})`);
    grad.addColorStop(1, `rgba(236, 132, 180, ${(0.42 * alpha).toFixed(3)})`);
  } else {
    grad.addColorStop(0, `rgba(255, 244, 248, ${(0.92 * alpha).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(248, 178, 206, ${(0.78 * alpha).toFixed(3)})`);
    grad.addColorStop(1, `rgba(235, 134, 176, ${(0.52 * alpha).toFixed(3)})`);
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  // Tapered petal base -> rounded cheeks -> signature delicate cherry-blossom V-notch at tip.
  ctx.moveTo(0, size * 0.85);
  ctx.bezierCurveTo(size * 0.72, size * 0.45, size * 0.82, -size * 0.42, size * 0.22, -size * 0.86);
  ctx.lineTo(0, -size * 0.56);
  ctx.lineTo(-size * 0.22, -size * 0.86);
  ctx.bezierCurveTo(-size * 0.82, -size * 0.42, -size * 0.72, size * 0.45, 0, size * 0.85);
  ctx.closePath();
  ctx.fill();
}

function drawGinkgoLeaf(
  ctx: CanvasRenderingContext2D,
  size: number,
  isDark: boolean,
  alpha = 1,
): void {
  const grad = ctx.createLinearGradient(0, size * 0.9, 0, -size * 0.85);
  if (isDark) {
    grad.addColorStop(0, `rgba(217, 138, 42, ${(0.62 * alpha).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(248, 198, 72, ${(0.76 * alpha).toFixed(3)})`);
    grad.addColorStop(1, `rgba(254, 228, 132, ${(0.82 * alpha).toFixed(3)})`);
  } else {
    grad.addColorStop(0, `rgba(198, 122, 26, ${(0.7 * alpha).toFixed(3)})`);
    grad.addColorStop(0.58, `rgba(232, 168, 46, ${(0.8 * alpha).toFixed(3)})`);
    grad.addColorStop(1, `rgba(248, 206, 86, ${(0.84 * alpha).toFixed(3)})`);
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  // Graceful fan-shaped ginkgo blade with gentle central cleft.
  ctx.moveTo(0, size * 0.62);
  ctx.quadraticCurveTo(size * 0.62, size * 0.14, size * 0.92, -size * 0.36);
  ctx.quadraticCurveTo(size * 0.52, -size * 0.86, size * 0.08, -size * 0.74);
  ctx.lineTo(0, -size * 0.44);
  ctx.lineTo(-size * 0.08, -size * 0.74);
  ctx.quadraticCurveTo(-size * 0.52, -size * 0.86, -size * 0.92, -size * 0.36);
  ctx.quadraticCurveTo(-size * 0.62, size * 0.14, 0, size * 0.62);
  ctx.closePath();
  ctx.fill();

  // Slender petiole stem & whisper-fine center vein.
  ctx.strokeStyle = isDark
    ? `rgba(214, 152, 58, ${(0.62 * alpha).toFixed(3)})`
    : `rgba(176, 110, 28, ${(0.64 * alpha).toFixed(3)})`;
  ctx.lineWidth = Math.max(0.45, size * 0.11);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, size * 0.98);
  ctx.lineTo(0, size * 0.55);
  ctx.stroke();
}

function drawOsmanthusBlossom(
  ctx: CanvasRenderingContext2D,
  size: number,
  isDark: boolean,
  alpha = 1,
): void {
  // Delicate 4-petal golden osmanthus (桂花) silhouette.
  const r = size * 0.36;
  ctx.fillStyle = isDark
    ? `rgba(253, 224, 126, ${(0.76 * alpha).toFixed(3)})`
    : `rgba(214, 152, 38, ${(0.72 * alpha).toFixed(3)})`;
  for (let i = 0; i < 4; i += 1) {
    const a = (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.ellipse(
      Math.cos(a) * r * 0.82,
      Math.sin(a) * r * 0.82,
      r * 0.72,
      r * 0.48,
      a,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.fillStyle = isDark
    ? `rgba(255, 246, 206, ${(0.88 * alpha).toFixed(3)})`
    : `rgba(246, 196, 86, ${(0.85 * alpha).toFixed(3)})`;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
  ctx.fill();
}

function drawPetalShape(
  ctx: CanvasRenderingContext2D,
  kind: PetalFlake["kind"],
  size: number,
  isDark: boolean,
  alpha = 1,
): void {
  if (kind === "sakura") {
    drawSakuraPetal(ctx, size, isDark, alpha);
  } else if (kind === "midautumn") {
    drawOsmanthusBlossom(ctx, size, isDark, alpha);
  } else {
    drawGinkgoLeaf(ctx, size, isDark, alpha);
  }
}

function drawStarGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rgb: string,
  alpha: number,
): void {
  const halo = ctx.createRadialGradient(x, y, 0, x, y, r * 3.6);
  halo.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.7).toFixed(3)})`);
  halo.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, r * 3.6, 0, Math.PI * 2);
  ctx.fill();

  const arm = r * 3.2;
  ctx.strokeStyle = `rgba(${rgb}, ${(alpha * 0.58).toFixed(3)})`;
  ctx.lineWidth = 0.65;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - arm, y);
  ctx.lineTo(x + arm, y);
  ctx.moveTo(x, y - arm);
  ctx.lineTo(x, y + arm);
  ctx.stroke();

  ctx.fillStyle = `rgba(${rgb}, ${Math.min(1, alpha * 1.15).toFixed(3)})`;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.72, 0, Math.PI * 2);
  ctx.fill();
}

function strokeRoofRim(
  ctx: CanvasRenderingContext2D,
  g: RoofGeometry,
  contourY: (px: number, geom: RoofGeometry) => number,
  strokeStyle: string | CanvasGradient,
  lineWidth: number,
  startX = g.left,
  endX = g.right,
  yOffset = 0,
): void {
  const x0 = Math.max(g.left, startX);
  const x1 = Math.min(g.right, endX);
  if (x1 <= x0 + 2) return;
  const steps = 48;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const px = x0 + (i / steps) * (x1 - x0);
    const py = contourY(px, g) + yOffset;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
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
  private readonly glassCanvas: HTMLCanvasElement;
  private readonly innerCanvas: HTMLCanvasElement;
  private readonly skyScratch: HTMLCanvasElement;
  private readonly sCtx: CanvasRenderingContext2D | null;
  private readonly gCtx: CanvasRenderingContext2D | null;
  private readonly iCtx: CanvasRenderingContext2D | null;
  private readonly scCtx: CanvasRenderingContext2D | null;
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
  private isDoubleBezel = true;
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

    this.glassCanvas = document.createElement("canvas");
    this.glassCanvas.className = "weft-atmo-glass-canvas";
    this.glassCanvas.dataset.weftAtmoGlass = "true";
    this.glassCanvas.setAttribute("aria-hidden", "true");

    this.innerCanvas = document.createElement("canvas");
    this.innerCanvas.className = "weft-atmo-inner-canvas";
    this.innerCanvas.dataset.weftAtmoInner = "true";
    this.innerCanvas.setAttribute("aria-hidden", "true");

    this.skyScratch = document.createElement("canvas");
    this.sCtx = this.skyCanvas.getContext("2d");
    this.gCtx = this.glassCanvas.getContext("2d");
    this.iCtx = this.innerCanvas.getContext("2d");
    this.scCtx = this.skyScratch.getContext("2d");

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
      node === this.glassCanvas ||
      node === this.innerCanvas ||
      this.skyCanvas.contains(node) ||
      this.glassCanvas.contains(node) ||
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
    const rnd = mulberry32(20261210);
    // Natural wind-sculpted snowbank: lush low-profile pillows (~5.6px–9.8px) with fluffy powdery micro-crests.
    const octaves = [
      { f: 3.6, a: 1.1, p: rnd() * 6.28 },
      { f: 9.2, a: 0.92, p: rnd() * 6.28 },
      { f: 18.5, a: 0.68, p: rnd() * 6.28 },
      { f: 35.0, a: 0.44, p: rnd() * 6.28 },
      { f: 62.0, a: 0.28, p: rnd() * 6.28 },
      { f: 96.0, a: 0.16, p: rnd() * 6.28 },
    ];
    for (let i = 0; i < SNOW_BINS; i += 1) {
      const u = i / (SNOW_BINS - 1);
      // Taper smoothly onto the outer rounded bezel shoulders while keeping gentle pillows near the ends.
      const edge = Math.min(1, u / 0.075) * Math.min(1, (1 - u) / 0.075);
      const smooth = edge * edge * (3 - 2 * edge);
      const shoulderLift =
        0.9 * Math.exp(-Math.pow((u - 0.1) / 0.08, 2)) +
        1.0 * Math.exp(-Math.pow((u - 0.9) / 0.08, 2));
      let h = 6.4 + shoulderLift;
      for (const o of octaves) {
        h += Math.sin(u * Math.PI * o.f + o.p) * o.a;
      }
      const base = Math.max(3.6, h) * smooth;
      this.basePile[i] = base;
      this.pile[i] = base;
      this.maxPile[i] = (base + 3.2) * smooth;
    }
  }

  private syncThemeAndState(): void {
    this.isDark = document.documentElement.classList.contains("dark");
    const themeId = appliedThemeId();
    this.isCraft = themeId === EVIE_CRAFT_THEME_ID;
    this.isDoubleBezel = !this.isCraft && (themeId === null || themeId === "evie");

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
      this.glassCanvas.parentElement !== nextHost ||
      this.innerCanvas.parentElement !== nextHost
    ) {
      this.unobserveRoof?.();
      this.roofHost = nextHost;
      this.innerHost = nextHost;
      if (window.getComputedStyle(nextHost).position === "static") {
        nextHost.style.position = "relative";
      }
      nextHost.appendChild(this.skyCanvas);
      nextHost.appendChild(this.glassCanvas);
      nextHost.appendChild(this.innerCanvas);
      this.innerCacheDirty = true;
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

  private roofSpan(): RoofGeometry {
    const bezelOut = this.isDoubleBezel ? 6 : 0;
    const outerR = Math.max(2, this.cardRadius + bezelOut);
    const outerLeft = 16 - bezelOut;
    const outerRight = this.skyW - 16 + bezelOut;
    const flatLeft = outerLeft + outerR;
    const flatRight = Math.max(flatLeft + 24, outerRight - outerR);
    // Wrap gracefully onto the outer rounded bezel shoulders (~40° down the corner arc).
    const shoulderReach = Math.min(outerR * 0.66, 18.5);
    const left = Math.max(outerLeft + 2, flatLeft - shoulderReach);
    const right = Math.min(outerRight - 2, flatRight + shoulderReach);
    return {
      left,
      right,
      span: Math.max(40, right - left),
      baseY: this.skyH - SKY_BASE_OFFSET,
      flatLeft,
      flatRight,
      outerR,
    };
  }

  private readonly roofContourY = (px: number, g: RoofGeometry): number => {
    if (px < g.flatLeft) {
      const d = Math.min(g.outerR, g.flatLeft - px);
      return g.baseY + (g.outerR - Math.sqrt(Math.max(0, g.outerR * g.outerR - d * d)));
    }
    if (px > g.flatRight) {
      const d = Math.min(g.outerR, px - g.flatRight);
      return g.baseY + (g.outerR - Math.sqrt(Math.max(0, g.outerR * g.outerR - d * d)));
    }
    return g.baseY;
  };

  private makeSnow(randomY: boolean): SnowFlake {
    const depth = Math.random();
    const windBias = Math.min(14, this.atmosphere.windSpeedKmh * 0.45);
    return {
      x: 20 + Math.random() * Math.max(120, this.skyW - 40),
      y: randomY ? Math.random() * (this.skyH - SKY_BASE_OFFSET - 10) : -4 - Math.random() * 18,
      r: 0.72 + depth * 0.95,
      vy: 11 + depth * 13,
      vx: (Math.random() - 0.45) * 3.2 + windBias * 0.22,
      swayAmp: 2.5 + Math.random() * 5.5,
      swayFreq: 0.48 + Math.random() * 0.75,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.22 + depth * 0.42,
    };
  }

  private makeRain(randomY: boolean): RainDrop {
    const depth = Math.random();
    const windTilt = Math.max(20, Math.min(72, this.atmosphere.windSpeedKmh * 2.8));
    return {
      x: 16 + Math.random() * Math.max(120, this.skyW),
      y: randomY ? Math.random() * (this.skyH - SKY_BASE_OFFSET) : -16 - Math.random() * 34,
      len: 10 + depth * 11,
      vy: 245 + depth * 130,
      vx: -windTilt - depth * 15,
      alpha: 0.14 + depth * 0.28,
    };
  }

  private makePetal(kind: PetalFlake["kind"], randomY: boolean): PetalFlake {
    return {
      kind,
      x: 24 + Math.random() * Math.max(120, this.skyW - 48),
      y: randomY ? Math.random() * (this.skyH - SKY_BASE_OFFSET - 14) : -10 - Math.random() * 24,
      vx: kind === "autumn" ? 16 + Math.random() * 14 : 8 + Math.random() * 9,
      vy: kind === "autumn" ? 18 + Math.random() * 12 : 12 + Math.random() * 9,
      size:
        kind === "autumn"
          ? 4.1 + Math.random() * 1.6
          : kind === "midautumn"
            ? 3.4 + Math.random() * 1.1
            : 3.5 + Math.random() * 1.4,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 1.8,
      flip: Math.random() * Math.PI * 2,
      phase: Math.random() * Math.PI * 2,
    };
  }

  private initParticlePools(): void {
    const { left, span } = this.roofSpan();
    const scene = this.atmosphere.scene;
    // Restrained airy flake count so the sky stays calm and architectural.
    this.snowFlakes = Array.from({ length: 14 }, () => this.makeSnow(true));
    this.rainDrops = Array.from({ length: scene === "thunderstorm" ? 28 : 18 }, () =>
      this.makeRain(true),
    );
    this.roofBeads = Array.from({ length: 9 }, (_, idx) => ({
      u: 0.08 + (idx / 8) * 0.84 + (Math.random() - 0.5) * 0.024,
      r: 0.85 + Math.random() * 0.65,
    }));
    this.dustMotes = Array.from({ length: 8 }, () => ({
      x: left + Math.random() * span,
      y: 26 + Math.random() * (this.skyH - 46),
      r: 0.7 + Math.random() * 0.95,
      vx: 2.2 + Math.random() * 2.8,
      vy: -1.1 + Math.random() * 2.2,
      phase: Math.random() * Math.PI * 2,
    }));
    this.stars = Array.from({ length: 20 }, (_, idx) => ({
      x: 24 + Math.random() * Math.max(120, this.skyW - 48),
      y: 16 + Math.random() * (this.skyH - 42),
      r: idx < 4 ? 0.95 + Math.random() * 0.35 : 0.5 + Math.random() * 0.65,
      phase: Math.random() * Math.PI * 2,
      speed: 0.7 + Math.random() * 1.35,
      glint: idx < 4,
    }));
    const petalKind: PetalFlake["kind"] =
      scene === "autumn" ? "autumn" : scene === "midautumn" ? "midautumn" : "sakura";
    this.petals = Array.from({ length: petalKind === "midautumn" ? 8 : 6 }, () =>
      this.makePetal(petalKind, true),
    );
    this.sparks = Array.from({ length: 13 }, () => ({
      x: left + Math.random() * span,
      y: 24 + Math.random() * (this.skyH - 42),
      r: 0.65 + Math.random() * 0.95,
      vx: 0,
      vy: -6 - Math.random() * 8,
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
    if (!this.gCtx || this.cardW <= 0 || this.cardH <= 0) return;
    this.glassCanvas.width = Math.max(1, Math.round(this.cardW * this.dpr));
    this.glassCanvas.height = Math.max(1, Math.round(this.cardH * this.dpr));
    const ctx = this.gCtx;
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
    // On unfused Evie Craft, reserve top 22px for the engraved platen paper ruler;
    // when fused with an approval drawer above, the ruler sits below the divider so top corners stay flush.
    const topSafe = isCraft && this.innerHost === this.surface ? 22 : 0;
    const w = this.cardW;
    const h = this.cardH;

    if (scene === "snow") {
      const rnd = mulberry32(isCraft ? 90421 : 42089);
      const mistRgb = isDark ? "168, 212, 255" : "188, 218, 252";
      const crystalRgb = isDark ? "196, 228, 255" : "122, 166, 220";

      // 1. Silky glacial frost mist strictly hugging the glass corners (zero noisy polka-dot splatter).
      const tr = ctx.createRadialGradient(
        w - 2,
        topSafe + 4,
        2,
        w - 16,
        topSafe + 16,
        Math.min(200, w * 0.3),
      );
      tr.addColorStop(0, `rgba(${mistRgb}, ${((isDark ? 0.16 : 0.36) * strength).toFixed(3)})`);
      tr.addColorStop(0.45, `rgba(${mistRgb}, ${((isDark ? 0.06 : 0.13) * strength).toFixed(3)})`);
      tr.addColorStop(1, `rgba(${mistRgb}, 0)`);
      ctx.fillStyle = tr;
      ctx.fillRect(0, 0, w, h);

      const br = ctx.createRadialGradient(w - 4, h - 4, 2, w - 10, h - 10, 112);
      br.addColorStop(0, `rgba(${mistRgb}, ${((isDark ? 0.11 : 0.24) * strength).toFixed(3)})`);
      br.addColorStop(0.55, `rgba(${mistRgb}, ${((isDark ? 0.04 : 0.08) * strength).toFixed(3)})`);
      br.addColorStop(1, `rgba(${mistRgb}, 0)`);
      ctx.fillStyle = br;
      ctx.fillRect(0, 0, w, h);

      const bl = ctx.createRadialGradient(6, h - 4, 2, 10, h - 8, 76);
      bl.addColorStop(0, `rgba(${mistRgb}, ${((isDark ? 0.08 : 0.18) * strength).toFixed(3)})`);
      bl.addColorStop(1, `rgba(${mistRgb}, 0)`);
      ctx.fillStyle = bl;
      ctx.fillRect(0, 0, w, h);

      const tl = ctx.createRadialGradient(6, topSafe + 4, 2, 10, topSafe + 8, 56);
      tl.addColorStop(0, `rgba(${mistRgb}, ${((isDark ? 0.05 : 0.12) * strength).toFixed(3)})`);
      tl.addColorStop(1, `rgba(${mistRgb}, 0)`);
      ctx.fillStyle = tl;
      ctx.fillRect(0, 0, w, h);

      // 2. Render ultra-fine crystalline window-pane ice-fern dendrites into a scratch layer,
      //    then dissolve cleanly with a smooth corner-hugging radial mask so needles never end abruptly.
      const frostLayer = document.createElement("canvas");
      frostLayer.width = this.glassCanvas.width;
      frostLayer.height = this.glassCanvas.height;
      const fCtx = frostLayer.getContext("2d");
      if (fCtx) {
        fCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const cornerScale = isDark ? 0.8 : 1.0;

        // Top-right corner crystalline frost feathers spaced cleanly around the arc (individual feathery fronds, never a tangled grid).
        const trFerns = [
          { x: w - 2, y: topSafe + 3, a: Math.PI * 0.78, l: 62, d: 3, lw: 0.86, al: 0.5 },
          { x: w - 16, y: topSafe + 1, a: Math.PI * 0.64, l: 50, d: 3, lw: 0.78, al: 0.44 },
          { x: w - 1, y: topSafe + 20, a: Math.PI * 0.9, l: 48, d: 3, lw: 0.76, al: 0.42 },
          { x: w - 38, y: topSafe + 1, a: Math.PI * 0.56, l: 38, d: 2, lw: 0.68, al: 0.34 },
          { x: w - 1, y: topSafe + 42, a: Math.PI * 1.0, l: 34, d: 2, lw: 0.66, al: 0.32 },
          { x: w - 64, y: topSafe + 1, a: Math.PI * 0.5, l: 28, d: 2, lw: 0.58, al: 0.25 },
        ];
        for (const f of trFerns) {
          drawDendrite(
            fCtx,
            f.x,
            f.y,
            f.a,
            f.l * strength,
            f.d,
            f.lw,
            f.al * strength * cornerScale,
            rnd,
            crystalRgb,
          );
        }

        // Flanking fine crystalline tufts creeping gently along the upper-right glass rim (~18% of width).
        if (!isCraft) {
          for (let i = 0; i < 3; i += 1) {
            const tx = w - 88 - i * 28 + (rnd() - 0.5) * 10;
            if (tx < w * 0.72) continue;
            const fade = 1 - i * 0.26;
            drawDendrite(
              fCtx,
              tx,
              0.5,
              Math.PI * (0.44 + rnd() * 0.24),
              (24 - i * 4) * (0.85 + rnd() * 0.25),
              2,
              0.52,
              0.22 * fade * cornerScale,
              rnd,
              crystalRgb,
            );
          }
        }

        // Bottom-right, bottom-left, and top-left subtle crystalline frost echoes strictly tucked into the corners.
        for (const f of [
          { x: w - 2, y: h - 4, a: -Math.PI * 0.76, l: 36, d: 3, lw: 0.72, al: 0.38 },
          { x: w - 18, y: h - 1, a: -Math.PI * 0.6, l: 26, d: 2, lw: 0.62, al: 0.28 },
          { x: 2, y: h - 4, a: -Math.PI * 0.22, l: 32, d: 3, lw: 0.68, al: 0.32 },
          { x: 18, y: h - 1, a: -Math.PI * 0.38, l: 22, d: 2, lw: 0.56, al: 0.22 },
          { x: 2, y: topSafe + 4, a: Math.PI * 0.24, l: 22, d: 2, lw: 0.54, al: 0.2 },
        ]) {
          drawDendrite(
            fCtx,
            f.x,
            f.y,
            f.a,
            f.l * strength,
            f.d,
            f.lw,
            f.al * strength * cornerScale,
            rnd,
            crystalRgb,
          );
        }

        // Soft corner-hugging radial alpha mask so crystal tips dissolve seamlessly into clean glass.
        fCtx.globalCompositeOperation = "destination-in";
        const maskCanvas = document.createElement("canvas");
        maskCanvas.width = this.glassCanvas.width;
        maskCanvas.height = this.glassCanvas.height;
        const mCtx = maskCanvas.getContext("2d");
        if (mCtx) {
          mCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
          for (const [cx, cy, rInner, rOuter, peak] of [
            [w - 4, topSafe + 4, 18, Math.min(185, w * 0.28), 1],
            [w - 4, h - 4, 10, 96, 0.85],
            [4, h - 4, 8, 72, 0.78],
            [4, topSafe + 4, 6, 48, 0.65],
          ] as const) {
            const mg = mCtx.createRadialGradient(cx, cy, rInner, cx, cy, rOuter);
            mg.addColorStop(0, `rgba(0,0,0,${peak})`);
            mg.addColorStop(0.55, `rgba(0,0,0,${(peak * 0.58).toFixed(2)})`);
            mg.addColorStop(1, "rgba(0,0,0,0)");
            mCtx.fillStyle = mg;
            mCtx.fillRect(0, 0, w, h);
          }
          fCtx.drawImage(maskCanvas, 0, 0, w, h);
        }
        ctx.drawImage(frostLayer, 0, 0, w, h);
      }
    } else if (scene === "rain" || scene === "thunderstorm") {
      const rnd = mulberry32(77315);
      const hazeRgb = isDark ? "132, 184, 240" : "158, 200, 242";
      const g = ctx.createRadialGradient(
        w - 4,
        topSafe + 8,
        2,
        w - 16,
        topSafe + 18,
        Math.min(185, w * 0.28),
      );
      g.addColorStop(0, `rgba(${hazeRgb}, ${((isDark ? 0.14 : 0.24) * strength).toFixed(3)})`);
      g.addColorStop(0.5, `rgba(${hazeRgb}, ${((isDark ? 0.05 : 0.08) * strength).toFixed(3)})`);
      g.addColorStop(1, `rgba(${hazeRgb}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Ultra-delicate tiny glass micro-droplets strictly along the outer right glass rim (zero cartoon shadows).
      for (let i = 0; i < 10; i += 1) {
        const dx = 4 + rnd() * 28;
        const gx = w - dx;
        const gy = topSafe + 10 + rnd() * Math.max(12, h - topSafe - 22);
        const r = 0.8 + rnd() * 1.15;
        const edgeFade = Math.max(0.25, 1 - dx / 36);

        const bg = ctx.createRadialGradient(gx - r * 0.28, gy - r * 0.28, 0.15, gx, gy, r);
        if (isDark) {
          bg.addColorStop(0, `rgba(220, 240, 255, ${(0.34 * edgeFade).toFixed(3)})`);
          bg.addColorStop(0.65, `rgba(148, 198, 248, ${(0.14 * edgeFade).toFixed(3)})`);
          bg.addColorStop(1, `rgba(170, 214, 255, ${(0.24 * edgeFade).toFixed(3)})`);
        } else {
          bg.addColorStop(0, `rgba(255, 255, 255, ${(0.72 * edgeFade).toFixed(3)})`);
          bg.addColorStop(0.65, `rgba(182, 214, 248, ${(0.26 * edgeFade).toFixed(3)})`);
          bg.addColorStop(1, `rgba(120, 166, 220, ${(0.26 * edgeFade).toFixed(3)})`);
        }
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.arc(gx, gy, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(255, 255, 255, ${(0.65 * edgeFade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(gx - r * 0.3, gy - r * 0.3, Math.max(0.3, r * 0.24), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (scene === "sunny") {
      // Silky architectural afternoon sunlight: warm corner glow + feathered soft volumetric shafts (zero hard rectangles).
      const sun = ctx.createRadialGradient(
        w - 28,
        topSafe - 6,
        6,
        w - 42,
        topSafe + 10,
        Math.min(235, w * 0.36),
      );
      sun.addColorStop(0, isDark ? "rgba(253, 220, 148, 0.13)" : "rgba(254, 214, 128, 0.28)");
      sun.addColorStop(0.45, isDark ? "rgba(248, 196, 92, 0.05)" : "rgba(253, 224, 155, 0.10)");
      sun.addColorStop(1, "rgba(255, 240, 200, 0)");
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, w, h);

      const shaftLayer = document.createElement("canvas");
      shaftLayer.width = this.glassCanvas.width;
      shaftLayer.height = this.glassCanvas.height;
      const shCtx = shaftLayer.getContext("2d");
      if (shCtx) {
        shCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        shCtx.save();
        shCtx.translate(w - 155, topSafe);
        shCtx.transform(1, 0, -0.44, 1, 0, 0);
        for (const band of [
          { x: 18, bw: 56, peak: isDark ? 0.075 : 0.16 },
          { x: 82, bw: 38, peak: isDark ? 0.05 : 0.11 },
        ]) {
          // Horizontal bell-curve gradient ensures zero hard geometric bar edges.
          const hg = shCtx.createLinearGradient(band.x, 0, band.x + band.bw, 0);
          const rgb = isDark ? "255, 232, 172" : "255, 228, 152";
          hg.addColorStop(0, `rgba(${rgb}, 0)`);
          hg.addColorStop(0.32, `rgba(${rgb}, ${(band.peak * 0.65).toFixed(3)})`);
          hg.addColorStop(0.5, `rgba(${rgb}, ${band.peak.toFixed(3)})`);
          hg.addColorStop(0.68, `rgba(${rgb}, ${(band.peak * 0.65).toFixed(3)})`);
          hg.addColorStop(1, `rgba(${rgb}, 0)`);
          shCtx.fillStyle = hg;
          shCtx.fillRect(band.x, 0, band.bw, h * 0.9);
        }
        shCtx.restore();

        // Smooth vertical fade from top edge into pure glass.
        shCtx.globalCompositeOperation = "destination-in";
        const vg = shCtx.createLinearGradient(0, topSafe, 0, h * 0.92);
        vg.addColorStop(0, "rgba(0,0,0,1)");
        vg.addColorStop(0.55, "rgba(0,0,0,0.45)");
        vg.addColorStop(1, "rgba(0,0,0,0)");
        shCtx.fillStyle = vg;
        shCtx.fillRect(0, 0, w, h);
        ctx.drawImage(shaftLayer, 0, 0, w, h);
      }
    } else if (scene === "night" || scene === "midautumn") {
      const moon = ctx.createRadialGradient(
        w - 14,
        topSafe + 4,
        2,
        w - 22,
        topSafe + 14,
        Math.min(200, w * 0.3),
      );
      if (scene === "midautumn") {
        moon.addColorStop(0, isDark ? "rgba(253, 224, 155, 0.15)" : "rgba(246, 206, 126, 0.22)");
        moon.addColorStop(0.48, isDark ? "rgba(217, 178, 108, 0.05)" : "rgba(253, 228, 168, 0.08)");
        moon.addColorStop(1, "rgba(253, 224, 155, 0)");
      } else {
        moon.addColorStop(0, isDark ? "rgba(168, 184, 252, 0.14)" : "rgba(164, 178, 232, 0.15)");
        moon.addColorStop(
          0.48,
          isDark ? "rgba(129, 140, 248, 0.045)" : "rgba(180, 194, 242, 0.055)",
        );
        moon.addColorStop(1, "rgba(129, 140, 248, 0)");
      }
      ctx.fillStyle = moon;
      ctx.fillRect(0, 0, w, h);
    } else if (scene === "fog") {
      // Airy morning mist strictly hugging corners so card contrast stays crisp and light.
      const rgb = isDark ? "200, 214, 232" : "196, 212, 230";
      for (const [cx, cy, rad, scale] of [
        [w, topSafe, 180, 1.0],
        [w, h, 130, 0.72],
        [0, h, 115, 0.65],
      ] as const) {
        const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
        g.addColorStop(
          0,
          `rgba(${rgb}, ${((isDark ? 0.14 : 0.22) * scale * strength).toFixed(3)})`,
        );
        g.addColorStop(
          0.55,
          `rgba(${rgb}, ${((isDark ? 0.05 : 0.08) * scale * strength).toFixed(3)})`,
        );
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
    } else if (scene === "sakura") {
      const g = ctx.createRadialGradient(
        w - 8,
        topSafe + 8,
        4,
        w - 18,
        topSafe + 16,
        Math.min(185, w * 0.28),
      );
      g.addColorStop(0, isDark ? "rgba(244, 142, 192, 0.11)" : "rgba(251, 207, 232, 0.26)");
      g.addColorStop(0.52, isDark ? "rgba(244, 142, 192, 0.035)" : "rgba(252, 231, 243, 0.09)");
      g.addColorStop(1, "rgba(251, 207, 232, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (scene === "autumn") {
      const g = ctx.createRadialGradient(
        w - 8,
        topSafe + 8,
        4,
        w - 18,
        topSafe + 16,
        Math.min(185, w * 0.28),
      );
      g.addColorStop(0, isDark ? "rgba(245, 168, 42, 0.12)" : "rgba(253, 224, 132, 0.25)");
      g.addColorStop(0.52, isDark ? "rgba(217, 134, 24, 0.035)" : "rgba(254, 243, 199, 0.09)");
      g.addColorStop(1, "rgba(253, 230, 138, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (scene === "lunar") {
      // Refined contemporary oriental restraint: soft warm cinnabar-champagne silk corner wash + delicate gold-leaf dust (洒金).
      const rnd = mulberry32(20260217);
      const g = ctx.createRadialGradient(
        w - 6,
        topSafe + 6,
        2,
        w - 18,
        topSafe + 16,
        Math.min(195, w * 0.3),
      );
      g.addColorStop(0, isDark ? "rgba(235, 92, 78, 0.13)" : "rgba(248, 174, 158, 0.20)");
      g.addColorStop(0.45, isDark ? "rgba(245, 184, 88, 0.06)" : "rgba(253, 224, 148, 0.12)");
      g.addColorStop(1, "rgba(245, 158, 11, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Artisanal gold-leaf micro-flecks nestled softly inside the upper-right glass bevel.
      const goldRgb = isDark ? "252, 214, 132" : "206, 142, 46";
      const fleckCount = isCraft ? 22 : 34;
      for (let i = 0; i < fleckCount; i += 1) {
        const dist = Math.pow(rnd(), 1.7) * 96;
        const theta = Math.PI * 0.5 + rnd() * (Math.PI * 0.5);
        const fx = w - 4 + Math.cos(theta) * dist * 1.15;
        const fy = topSafe + 4 + Math.sin(theta) * dist * 0.85;
        if (fx < w * 0.72 || fx > w - 2 || fy < topSafe + 2 || fy > h - 6) continue;
        const fade = Math.max(0, 1 - dist / 96);
        const alpha = fade * (0.14 + rnd() * 0.34) * strength;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(rnd() * Math.PI);
        ctx.fillStyle = `rgba(${goldRgb}, ${alpha.toFixed(3)})`;
        const fw = 0.7 + rnd() * 1.5;
        const fh = 0.55 + rnd() * 0.95;
        ctx.fillRect(-fw * 0.5, -fh * 0.5, fw, fh);
        ctx.restore();
      }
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
    const g = this.roofSpan();
    const { left, right, span, baseY } = g;

    if (scene === "snow") {
      if (!staticOnly) {
        for (const fl of this.snowFlakes) {
          fl.y += fl.vy * dt;
          fl.x += (fl.vx + Math.sin(nowSec * fl.swayFreq + fl.phase) * fl.swayAmp) * dt;
          const u = (fl.x - left) / span;
          let landed = false;
          if (u >= 0.01 && u <= 0.99) {
            const bin = Math.min(SNOW_BINS - 1, Math.max(0, Math.round(u * (SNOW_BINS - 1))));
            const surfY = this.roofContourY(fl.x, g) - this.pile[bin]!;
            if (fl.y >= surfY) {
              for (let k = -3; k <= 3; k += 1) {
                const idx = bin + k;
                if (idx >= 0 && idx < SNOW_BINS) {
                  this.pile[idx] = Math.min(
                    this.maxPile[idx]!,
                    this.pile[idx]! + 0.13 * Math.exp(-(k * k) / 4.2),
                  );
                }
              }
              landed = true;
            }
          }
          if (landed || fl.y > this.skyH + 4 || fl.x < -8 || fl.x > this.skyW + 8) {
            Object.assign(fl, this.makeSnow(false));
          }
          ctx.fillStyle = `rgba(${isDark ? "220, 238, 255" : "136, 176, 226"}, ${fl.alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(fl.x, fl.y, fl.r, 0, Math.PI * 2);
          ctx.fill();
        }
        for (let i = 1; i < SNOW_BINS - 1; i += 1) {
          const avg = (this.pile[i - 1]! + this.pile[i]! * 6 + this.pile[i + 1]!) / 8;
          this.pile[i] = this.pile[i]! * 0.98 + avg * 0.02;
        }
      }

      // Lush, organically contoured snowbank hugging the exact rounded outer bezel curve.
      ctx.beginPath();
      for (let i = 0; i < SNOW_BINS; i += 1) {
        const px = left + (i / (SNOW_BINS - 1)) * span;
        const py = this.roofContourY(px, g) - this.pile[i]!;
        if (i === 0) {
          ctx.moveTo(px, this.roofContourY(px, g) + 0.7);
          ctx.lineTo(px, py);
        } else {
          const prevX = left + ((i - 1) / (SNOW_BINS - 1)) * span;
          const prevY = this.roofContourY(prevX, g) - this.pile[i - 1]!;
          ctx.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
        }
      }
      const lastPy = this.roofContourY(right, g) - this.pile[SNOW_BINS - 1]!;
      ctx.lineTo(right, lastPy);
      // Trace back along the curved outer bezel contact seam so snow rests flush on both shoulders.
      for (let i = SNOW_BINS - 1; i >= 0; i -= 1) {
        const px = left + (i / (SNOW_BINS - 1)) * span;
        ctx.lineTo(px, this.roofContourY(px, g) + 0.7);
      }
      ctx.closePath();

      const fill = ctx.createLinearGradient(0, baseY - 11, 0, baseY + 5);
      if (isDark) {
        fill.addColorStop(0, "rgba(176, 212, 248, 0.36)");
        fill.addColorStop(0.55, "rgba(204, 228, 255, 0.52)");
        fill.addColorStop(1, "rgba(228, 242, 255, 0.66)");
      } else {
        fill.addColorStop(0, "rgba(182, 212, 246, 0.92)");
        fill.addColorStop(0.5, "rgba(206, 228, 252, 0.95)");
        fill.addColorStop(1, "rgba(224, 240, 255, 0.97)");
      }
      ctx.fillStyle = fill;
      ctx.fill();

      // Delicate inner sunlit snow cushion right under the crest in light mode.
      if (!isDark) {
        ctx.beginPath();
        for (let i = 0; i < SNOW_BINS; i += 1) {
          const px = left + (i / (SNOW_BINS - 1)) * span;
          const py = this.roofContourY(px, g) - Math.max(0, this.pile[i]! - 1.4);
          if (i === 0) ctx.moveTo(px, py);
          else {
            const prevX = left + ((i - 1) / (SNOW_BINS - 1)) * span;
            const prevY = this.roofContourY(prevX, g) - Math.max(0, this.pile[i - 1]! - 1.4);
            ctx.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
          }
        }
        ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
        ctx.lineWidth = 0.85;
        ctx.stroke();
      }

      // Crisp pale-ice top snow crest outline with feathered shoulder ends so it melts into the bezel curve.
      ctx.beginPath();
      for (let i = 0; i < SNOW_BINS; i += 1) {
        const px = left + (i / (SNOW_BINS - 1)) * span;
        const py = this.roofContourY(px, g) - this.pile[i]!;
        if (i === 0) ctx.moveTo(px, py);
        else {
          const prevX = left + ((i - 1) / (SNOW_BINS - 1)) * span;
          const prevY = this.roofContourY(prevX, g) - this.pile[i - 1]!;
          ctx.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
        }
      }
      const crestGrad = ctx.createLinearGradient(left, baseY, right, baseY);
      const crestRgb = isDark ? "204, 230, 255" : "126, 172, 226";
      const crestAlpha = isDark ? 0.78 : 0.84;
      crestGrad.addColorStop(0, `rgba(${crestRgb}, 0)`);
      crestGrad.addColorStop(0.03, `rgba(${crestRgb}, ${crestAlpha})`);
      crestGrad.addColorStop(0.97, `rgba(${crestRgb}, ${crestAlpha})`);
      crestGrad.addColorStop(1, `rgba(${crestRgb}, 0)`);
      ctx.strokeStyle = crestGrad;
      ctx.lineWidth = 1.05;
      ctx.stroke();

      // Soft contact seam anchoring snowbank flush along the curved outer bezel hairline.
      strokeRoofRim(
        ctx,
        g,
        this.roofContourY,
        isDark ? "rgba(168, 210, 255, 0.30)" : "rgba(142, 184, 234, 0.42)",
        0.8,
        left + 1,
        right - 1,
        0.5,
      );
    } else if (scene === "rain" || scene === "thunderstorm") {
      const rgb = isDark ? "182, 220, 255" : "92, 146, 214";
      if (!staticOnly) {
        if (scene === "thunderstorm") {
          if (nowSec >= this.nextLightningAt) {
            this.lightningFlash = 1;
            this.nextLightningAt = nowSec + 28 + Math.random() * 38;
          }
          if (this.lightningFlash > 0) {
            this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.8);
            const lx = this.skyW * 0.62;
            const lr = Math.min(this.skyW * 0.34, 220);
            const lg = ctx.createRadialGradient(lx, 24, 6, lx, 24, lr);
            lg.addColorStop(0, `rgba(215, 234, 255, ${(this.lightningFlash * 0.13).toFixed(3)})`);
            lg.addColorStop(1, "rgba(215, 234, 255, 0)");
            ctx.fillStyle = lg;
            ctx.fillRect(0, 0, this.skyW, baseY);
          }
        }

        ctx.lineCap = "round";
        for (const rd of this.rainDrops) {
          rd.x += rd.vx * dt;
          rd.y += rd.vy * dt;
          const hitY = this.roofContourY(rd.x, g);
          if (rd.x >= left && rd.x <= right && rd.y >= hitY) {
            this.splashes.push({ x: rd.x, y: hitY, life: 0, maxLife: 0.28 });
            Object.assign(rd, this.makeRain(false));
          } else if (rd.y > this.skyH + 10 || rd.x < -12) {
            Object.assign(rd, this.makeRain(false));
          }
          const dx = (rd.vx / rd.vy) * rd.len;
          const tx = rd.x - dx;
          const ty = rd.y - rd.len;
          const dropGrad = ctx.createLinearGradient(tx, ty, rd.x, rd.y);
          dropGrad.addColorStop(0, `rgba(${rgb}, 0)`);
          dropGrad.addColorStop(1, `rgba(${rgb}, ${rd.alpha.toFixed(3)})`);
          ctx.strokeStyle = dropGrad;
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(rd.x, rd.y);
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
          ctx.strokeStyle = `rgba(${rgb}, ${((1 - t) * 0.5).toFixed(3)})`;
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y - t * 1.4, 1.2 + t * 3.2, Math.PI * 1.12, Math.PI * 1.88);
          ctx.stroke();
        }
      }

      const sheen = ctx.createLinearGradient(left, baseY, right, baseY);
      sheen.addColorStop(0, "rgba(120,175,235,0)");
      sheen.addColorStop(0.14, isDark ? "rgba(175,218,255,0.34)" : "rgba(124,174,232,0.40)");
      sheen.addColorStop(0.86, isDark ? "rgba(175,218,255,0.34)" : "rgba(124,174,232,0.40)");
      sheen.addColorStop(1, "rgba(120,175,235,0)");
      strokeRoofRim(ctx, g, this.roofContourY, sheen, 1.35);

      for (const b of this.roofBeads) {
        const bx = left + b.u * span;
        const by = this.roofContourY(bx, g);
        ctx.fillStyle = isDark ? "rgba(195,228,255,0.42)" : "rgba(154,198,242,0.62)";
        ctx.beginPath();
        ctx.arc(bx, by - b.r * 0.3, b.r, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        ctx.beginPath();
        ctx.arc(bx - b.r * 0.28, by - b.r * 0.62, Math.max(0.3, b.r * 0.24), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (scene === "sunny") {
      const hour = new Date().getHours();
      const sunProgress = Math.max(0, Math.min(1, (hour - 6) / 12));
      const startX = left + span * (0.14 + sunProgress * 0.3);
      const endX = Math.min(right, startX + span * 0.56);
      const sunRim = ctx.createLinearGradient(startX, baseY, endX, baseY);
      sunRim.addColorStop(0, "rgba(251, 191, 36, 0)");
      sunRim.addColorStop(0.5, isDark ? "rgba(253, 224, 155, 0.46)" : "rgba(242, 178, 66, 0.52)");
      sunRim.addColorStop(1, "rgba(251, 191, 36, 0)");
      strokeRoofRim(ctx, g, this.roofContourY, sunRim, 1.45, startX, endX);

      for (const m of this.dustMotes) {
        if (!staticOnly) {
          m.x += m.vx * dt;
          m.y += (m.vy + Math.sin(nowSec * 0.6 + m.phase) * 1.9) * dt;
          if (m.x > right + 8) m.x = left - 6;
          if (m.y < 20) m.y = baseY - 16;
          if (m.y > baseY - 10) m.y = 24;
        }
        const a = 0.14 + 0.12 * Math.sin(nowSec * 1.1 + m.phase);
        ctx.fillStyle = isDark
          ? `rgba(254, 232, 165, ${a.toFixed(3)})`
          : `rgba(218, 156, 52, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (scene === "night" || scene === "midautumn") {
      if (scene === "midautumn") {
        // Ethereal pale-gold full-moon atmospheric aura softly peeking in the upper-right sky.
        const mx = Math.min(this.skyW - 96, right - 68);
        const my = 44;
        const aura = ctx.createRadialGradient(mx, my, 4, mx, my, 64);
        aura.addColorStop(0, isDark ? "rgba(254, 236, 178, 0.22)" : "rgba(244, 196, 102, 0.20)");
        aura.addColorStop(0.42, isDark ? "rgba(253, 220, 140, 0.08)" : "rgba(246, 206, 126, 0.08)");
        aura.addColorStop(1, "rgba(253, 224, 155, 0)");
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(mx, my, 64, 0, Math.PI * 2);
        ctx.fill();
      }

      const starRgb =
        scene === "midautumn"
          ? isDark
            ? "252, 234, 186"
            : "178, 138, 68"
          : isDark
            ? "218, 228, 255"
            : "106, 122, 186";
      for (const st of this.stars) {
        const tw = staticOnly
          ? 0.44
          : 0.24 + 0.46 * (0.5 + 0.5 * Math.sin(nowSec * st.speed + st.phase));
        const a = isDark ? tw : tw * 0.72;
        if (st.glint) {
          drawStarGlint(ctx, st.x, st.y, st.r, starRgb, a);
        } else {
          ctx.fillStyle = `rgba(${starRgb}, ${a.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
          ctx.fill();
        }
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
              const tx = this.meteor.x - (this.meteor.vx / len) * 44;
              const ty = this.meteor.y - (this.meteor.vy / len) * 44;
              const mg = ctx.createLinearGradient(this.meteor.x, this.meteor.y, tx, ty);
              mg.addColorStop(
                0,
                isDark
                  ? `rgba(240, 246, 255, ${alpha.toFixed(3)})`
                  : `rgba(108, 122, 210, ${alpha.toFixed(3)})`,
              );
              mg.addColorStop(1, "rgba(180, 198, 255, 0)");
              ctx.strokeStyle = mg;
              ctx.lineWidth = 1.35;
              ctx.lineCap = "round";
              ctx.beginPath();
              ctx.moveTo(this.meteor.x, this.meteor.y);
              ctx.lineTo(tx, ty);
              ctx.stroke();
            }
          }
        } else {
          // Delicate 4-petal golden osmanthus blossoms drifting gently on the autumn night breeze.
          for (const p of this.petals) {
            p.x += (p.vx + Math.sin(nowSec * 1.15 + p.phase) * 9) * dt;
            p.y += p.vy * dt;
            p.rot += p.vrot * 0.65 * dt;
            if (p.y > baseY + 2 || p.x > this.skyW + 18) {
              Object.assign(p, this.makePetal("midautumn", false));
            }
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            drawPetalShape(ctx, "midautumn", p.size, isDark, 0.9);
            ctx.restore();
          }
        }
      }

      const moonRim = ctx.createLinearGradient(left, baseY, right, baseY);
      const rimColor =
        scene === "midautumn"
          ? isDark
            ? "rgba(253,224,155,0.46)"
            : "rgba(214,158,66,0.44)"
          : isDark
            ? "rgba(199,210,254,0.40)"
            : "rgba(129,140,218,0.36)";
      moonRim.addColorStop(0, "rgba(165,180,252,0)");
      moonRim.addColorStop(0.5, rimColor);
      moonRim.addColorStop(1, "rgba(165,180,252,0)");
      strokeRoofRim(ctx, g, this.roofContourY, moonRim, 1.25);
    } else if (scene === "fog") {
      // Feathered drifting mist strictly fading to 0 at left/right canvas edges and cleanly above baseY (zero clipped rectangle).
      const rgb = isDark ? "196, 212, 232" : "178, 198, 220";
      const t = staticOnly ? 12 : nowSec;
      const fg = this.scCtx;
      if (fg) {
        if (
          this.skyScratch.width !== this.skyCanvas.width ||
          this.skyScratch.height !== this.skyCanvas.height
        ) {
          this.skyScratch.width = this.skyCanvas.width;
          this.skyScratch.height = this.skyCanvas.height;
        }
        fg.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        fg.globalCompositeOperation = "source-over";
        fg.clearRect(0, 0, this.skyW, this.skyH);
        for (const band of [
          {
            ox: ((t * 8) % (this.skyW + 220)) - 110,
            y: baseY - 18,
            rx: 175,
            ry: 22,
            a: isDark ? 0.12 : 0.24,
          },
          {
            ox: this.skyW - ((t * 5.8) % (this.skyW + 240)) + 110,
            y: baseY - 30,
            rx: 205,
            ry: 26,
            a: isDark ? 0.085 : 0.18,
          },
        ]) {
          const grad = fg.createRadialGradient(band.ox, band.y, 8, band.ox, band.y, band.rx);
          grad.addColorStop(0, `rgba(${rgb}, ${band.a})`);
          grad.addColorStop(0.58, `rgba(${rgb}, ${(band.a * 0.36).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${rgb}, 0)`);
          fg.save();
          fg.translate(band.ox, band.y);
          fg.scale(1, band.ry / band.rx);
          fg.translate(-band.ox, -band.y);
          fg.fillStyle = grad;
          fg.beginPath();
          fg.arc(band.ox, band.y, band.rx, 0, Math.PI * 2);
          fg.fill();
          fg.restore();
        }
        // Horizontal fade envelope so clouds dissolve softly well before canvas left/right edges.
        fg.globalCompositeOperation = "destination-in";
        const hMask = fg.createLinearGradient(0, 0, this.skyW, 0);
        hMask.addColorStop(0, "rgba(0,0,0,0)");
        hMask.addColorStop(0.18, "rgba(0,0,0,1)");
        hMask.addColorStop(0.82, "rgba(0,0,0,1)");
        hMask.addColorStop(1, "rgba(0,0,0,0)");
        fg.fillStyle = hMask;
        fg.fillRect(0, 0, this.skyW, this.skyH);
        // Bottom fade right at baseY so mist kisses the bezel softly instead of cutting off in a flat line.
        const vMask = fg.createLinearGradient(0, baseY - 22, 0, baseY + 1);
        vMask.addColorStop(0, "rgba(0,0,0,1)");
        vMask.addColorStop(0.75, "rgba(0,0,0,0.45)");
        vMask.addColorStop(1, "rgba(0,0,0,0)");
        fg.fillStyle = vMask;
        fg.fillRect(0, baseY - 22, this.skyW, this.skyH - (baseY - 22));
        fg.globalCompositeOperation = "source-over";
        ctx.drawImage(this.skyScratch, 0, 0, this.skyW, this.skyH);
      }

      const mistRim = ctx.createLinearGradient(left, baseY, right, baseY);
      mistRim.addColorStop(0, `rgba(${rgb}, 0)`);
      mistRim.addColorStop(0.25, `rgba(${rgb}, ${isDark ? 0.24 : 0.34})`);
      mistRim.addColorStop(0.75, `rgba(${rgb}, ${isDark ? 0.24 : 0.34})`);
      mistRim.addColorStop(1, `rgba(${rgb}, 0)`);
      strokeRoofRim(ctx, g, this.roofContourY, mistRim, 1.15);
    } else if (scene === "sakura" || scene === "autumn") {
      // Whisper-thin seasonal rim highlight tracing the curved outer bezel.
      const rim = ctx.createLinearGradient(left, baseY, right, baseY);
      const rimMid =
        scene === "sakura"
          ? isDark
            ? "rgba(249, 178, 212, 0.32)"
            : "rgba(238, 152, 188, 0.38)"
          : isDark
            ? "rgba(248, 196, 82, 0.34)"
            : "rgba(222, 154, 48, 0.38)";
      rim.addColorStop(0, "rgba(255,255,255,0)");
      rim.addColorStop(0.22, rimMid);
      rim.addColorStop(0.78, rimMid);
      rim.addColorStop(1, "rgba(255,255,255,0)");
      strokeRoofRim(ctx, g, this.roofContourY, rim, 1.15);

      if (!staticOnly) {
        for (const p of this.petals) {
          p.x += (p.vx + Math.sin(nowSec * 1.35 + p.phase) * 12) * dt;
          p.y += p.vy * dt;
          p.rot += p.vrot * dt;
          p.flip += 2.3 * dt;
          if (p.y > baseY + 2 || p.x > this.skyW + 18) {
            Object.assign(p, this.makePetal(scene, false));
          }
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(1, 0.42 + 0.58 * Math.abs(Math.cos(p.flip)));
          drawPetalShape(ctx, scene, p.size, isDark, 0.92);
          ctx.restore();
        }
      }
      // Subtle naturally perched petals/leaves resting flush on the curved outer bezel.
      for (const pp of [
        { u: 0.12, rot: -0.32, size: scene === "autumn" ? 4.4 : 3.9 },
        { u: 0.79, rot: 0.42, size: scene === "autumn" ? 4.8 : 4.2 },
        { u: 0.86, rot: -0.18, size: scene === "autumn" ? 3.8 : 3.4 },
      ]) {
        const px = left + pp.u * span;
        const py = this.roofContourY(px, g);
        ctx.save();
        ctx.translate(px, py - 1.5);
        ctx.rotate(pp.rot);
        ctx.scale(1, 0.74);
        drawPetalShape(ctx, scene, pp.size, isDark, 0.88);
        ctx.restore();
      }
    } else if (scene === "lunar") {
      if (!staticOnly) {
        for (const sp of this.sparks) {
          sp.y += sp.vy * dt;
          sp.x += Math.sin(nowSec * 1.1 + sp.phase) * 4.5 * dt;
          if (sp.y < 14) {
            sp.y = baseY - 2;
            sp.x = left + Math.random() * span;
          }
          const a = 0.44 * Math.min(1, (sp.y - 14) / 36);
          const halo = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, sp.r * 3.4);
          const rgb = isDark ? "253, 214, 128" : "216, 138, 46";
          halo.addColorStop(0, `rgba(${rgb}, ${(a * 0.9).toFixed(3)})`);
          halo.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.r * 3.4, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = isDark
            ? `rgba(255, 240, 194, ${Math.min(1, a * 1.35).toFixed(3)})`
            : `rgba(218, 134, 48, ${Math.min(1, a * 1.2).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.r * 0.72, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      const rim = ctx.createLinearGradient(left, baseY, right, baseY);
      rim.addColorStop(0, "rgba(245, 158, 11, 0)");
      rim.addColorStop(0.25, isDark ? "rgba(251, 191, 36, 0.44)" : "rgba(217, 132, 42, 0.42)");
      rim.addColorStop(0.75, isDark ? "rgba(244, 116, 108, 0.38)" : "rgba(216, 84, 78, 0.34)");
      rim.addColorStop(1, "rgba(245, 158, 11, 0)");
      strokeRoofRim(ctx, g, this.roofContourY, rim, 1.3);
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

    // Drive ambient glass layer opacity directly via compositor without 60fps full-card blitting.
    const nextGlassOpacity =
      this.atmosphere.scene === "fog" && this.fogClearEnergy > 0.01
        ? Math.max(0.22, 1 - this.fogClearEnergy * 0.72).toFixed(3)
        : "";
    if (this.glassCanvas.style.opacity !== nextGlassOpacity) {
      this.glassCanvas.style.opacity = nextGlassOpacity;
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

    const g = this.roofSpan();
    const { left, span } = g;
    const scene = this.atmosphere.scene;
    if (scene === "snow") {
      for (let i = 0; i < SNOW_BINS; i += 1) {
        this.pile[i] = Math.max(this.basePile[i]! * 0.62, this.pile[i]! * 0.82);
      }
      const rgb = this.isDark ? "226, 240, 255" : "130, 174, 230";
      for (let i = 0; i < 8; i += 1) {
        const bx = left + Math.random() * span;
        this.spawnBurst(bx, this.roofContourY(bx, g) - 5, 2, rgb);
      }
    } else if (scene === "rain" || scene === "thunderstorm") {
      for (let i = 0; i < 6; i += 1) {
        const bx = left + Math.random() * span;
        this.splashes.push({ x: bx, y: this.roofContourY(bx, g), life: 0, maxLife: 0.3 });
      }
    } else if (scene === "night") {
      this.spawnMeteor();
    } else if (scene === "lunar") {
      for (let i = 0; i < 6; i += 1) {
        const bx = left + Math.random() * span;
        this.spawnBurst(bx, this.roofContourY(bx, g) - 2, 3, "245, 185, 72");
      }
    } else if (scene === "sakura" || scene === "autumn") {
      const rgb = scene === "sakura" ? "244, 152, 190" : "234, 170, 50";
      for (let i = 0; i < 5; i += 1) {
        const bx = left + Math.random() * span;
        this.spawnBurst(bx, this.roofContourY(bx, g) - 2, 2, rgb);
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
      event.clientX < rect.left + 8 ||
      event.clientX > rect.right - 8 ||
      event.clientY < rect.top - 16 ||
      event.clientY > rect.top + 8
    ) {
      return;
    }

    const xCanvas = event.clientX - rect.left + 16;
    const g = this.roofSpan();
    const { left, span } = g;
    const u = (xCanvas - left) / Math.max(1, span);
    if (u < 0.02 || u > 0.98) return;

    const scene = this.atmosphere.scene;
    const contourY = this.roofContourY(xCanvas, g);
    if (scene === "snow") {
      const bin = Math.min(SNOW_BINS - 1, Math.max(0, Math.round(u * (SNOW_BINS - 1))));
      if (this.pile[bin]! > 1.2) {
        const ySurf = contourY - this.pile[bin]!;
        for (let k = -4; k <= 4; k += 1) {
          const idx = bin + k;
          if (idx >= 0 && idx < SNOW_BINS) {
            this.pile[idx] = Math.max(0.85, this.pile[idx]! - 0.35 * Math.exp(-(k * k) / 6));
          }
        }
        if (Math.random() < 0.65) {
          this.spawnBurst(xCanvas, ySurf, 3, this.isDark ? "226, 240, 255" : "130, 174, 230");
        }
      }
    } else if ((scene === "rain" || scene === "thunderstorm") && Math.random() < 0.25) {
      this.splashes.push({ x: xCanvas, y: contourY, life: 0, maxLife: 0.28 });
    } else if ((scene === "sakura" || scene === "autumn") && Math.random() < 0.22) {
      this.spawnBurst(
        xCanvas,
        contourY - 2,
        2,
        scene === "sakura" ? "244, 152, 190" : "234, 170, 50",
      );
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
    this.glassCanvas.remove();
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
