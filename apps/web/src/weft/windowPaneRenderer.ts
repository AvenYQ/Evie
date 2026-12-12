/**
 * Indoor Window Pane 3-plane optical canvas renderer (outer sky, evenodd bezel + glass, floor projection).
 * Strictly optical: zero pointer/cursor tracking or send-tremor gimmicks.
 */

import {
  clamp,
  computeFloorOuterUv,
  computeFloorProjectionMetrics,
  FLOOR_INNER_UV,
  getSkyRgb,
  lerp,
  mixRgb,
  projectFloorUV,
  rgba,
  smoothstep,
  type AtmosphereScene,
  type FloorProjectionMetrics,
  type FloorUvRect,
  type RgbTuple,
  type SkyEvaluation,
} from "./solarSky";

export const OUTER_PAD_X = 34;
export const OUTER_SKY_ABOVE = 128;
export const OUTER_OVERLAP_BELOW = 24;
export const OUTER_CANVAS_H = OUTER_SKY_ABOVE + OUTER_OVERLAP_BELOW;

const SNOW_RIDGE_BINS = 140;
const MIST_COLS = 160;
const MIST_ROWS = 48;
const MIST_CELLS = MIST_COLS * MIST_ROWS;

interface StarPoint {
  readonly xFrac: number;
  readonly y: number;
  readonly r: number;
  readonly early: boolean;
  readonly phase: number;
  readonly speed: number;
  readonly glint: boolean;
}

interface TyndallMote {
  x: number;
  y: number;
  r: number;
  speed: number;
  phase: number;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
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

interface ExteriorRainStreak {
  x: number;
  y: number;
  len: number;
  vy: number;
  vx: number;
  alpha: number;
  lw: number;
}

interface SillSplash {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  size: number;
}

interface SillRipple {
  x: number;
  life: number;
  maxLife: number;
  maxR: number;
}

interface SessileDrop {
  x: number;
  y: number;
  r: number;
  stickR: number;
  sliding: boolean;
  vy: number;
  phase: number;
  dead: boolean;
  satelliteCooldown: number;
}

interface RimHanger {
  u: number;
  r: number;
  stickR: number;
  swellRate: number;
  phase: number;
}

interface MistSpeck {
  readonly u: number;
  readonly v: number;
  readonly r: number;
  readonly alpha: number;
}

interface ThawGlint {
  xFrac: number;
  yFrac: number;
  life: number;
  maxLife: number;
  r: number;
}

interface HolidayPetal {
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

interface LunarSpark {
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
}

export interface WindowPaneGeometry {
  readonly dpr: number;
  readonly outerW: number;
  readonly outerH: number;
  readonly cardW: number;
  readonly cardH: number;
  readonly cardRadius: number;
  readonly bezelOut: number;
  readonly isDark: boolean;
  readonly isCraft: boolean;
  readonly isDoubleBezel: boolean;
  readonly topSafe: number;
  readonly floorW: number;
  readonly floorH: number;
  readonly floorWinL: number;
  readonly floorWinW: number;
  readonly floorWinBot: number;
  readonly floorContainerBottom: number;
}

export interface WindowPaneFrameInput {
  readonly scene: AtmosphereScene;
  readonly sky: SkyEvaluation;
  readonly geom: WindowPaneGeometry;
  readonly windSpeedKmh: number;
  readonly isFocused: boolean;
  readonly reducedMotion: boolean;
  readonly nowSec: number;
  readonly dt: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w * 0.5, h * 0.5));
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Traces a physically organic sessile drop with strictly horizontal top and bottom tangents
 * (zero pointed cones or triangles).
 */
export function traceSessileDropPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  stretch = 0,
): void {
  const s = clamp(stretch, 0, 1);
  const w = r * (1.02 - s * 0.08);
  const topH = r * (1.04 + s * 0.42);
  const botH = r * (0.98 + s * 0.14);
  const bellyY = y + botH * 0.18;

  const kTop = 0.54;
  const kBot = 0.6;
  const kUpper = 0.44;
  const kLower = 0.48;

  ctx.beginPath();
  ctx.moveTo(x, y - topH);
  // Top apex (horizontal tangent) -> right belly (vertical tangent)
  ctx.bezierCurveTo(x + w * kTop, y - topH, x + w, bellyY - topH * kUpper, x + w, bellyY);
  // Right belly (vertical tangent) -> bottom apex (horizontal tangent)
  ctx.bezierCurveTo(x + w, bellyY + botH * kLower, x + w * kBot, y + botH, x, y + botH);
  // Bottom apex (horizontal tangent) -> left belly (vertical tangent)
  ctx.bezierCurveTo(x - w * kBot, y + botH, x - w, bellyY + botH * kLower, x - w, bellyY);
  // Left belly (vertical tangent) -> top apex (horizontal tangent)
  ctx.bezierCurveTo(x - w, bellyY - topH * kUpper, x - w * kTop, y - topH, x, y - topH);
  ctx.closePath();
}

function traceProjectedRoundedRect(
  ctx: CanvasRenderingContext2D,
  rect: FloorUvRect,
  metrics: FloorProjectionMetrics,
  reverse = false,
): void {
  const segs = 7;
  const pts: Array<readonly [number, number]> = [];
  const pushUV = (u: number, v: number) => {
    pts.push(projectFloorUV(metrics, u, v));
  };

  // Top-left corner: PI -> 1.5*PI
  for (let i = 0; i <= segs; i += 1) {
    const a = Math.PI + (i / segs) * (Math.PI * 0.5);
    pushUV(rect.u0 + rect.ru + Math.cos(a) * rect.ru, rect.v0 + rect.rv + Math.sin(a) * rect.rv);
  }
  // Top-right corner: -0.5*PI -> 0
  for (let i = 0; i <= segs; i += 1) {
    const a = -Math.PI * 0.5 + (i / segs) * (Math.PI * 0.5);
    pushUV(rect.u1 - rect.ru + Math.cos(a) * rect.ru, rect.v0 + rect.rv + Math.sin(a) * rect.rv);
  }
  // Bottom-right corner: 0 -> 0.5*PI
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * (Math.PI * 0.5);
    pushUV(rect.u1 - rect.ru + Math.cos(a) * rect.ru, rect.v1 - rect.rv + Math.sin(a) * rect.rv);
  }
  // Bottom-left corner: 0.5*PI -> PI
  for (let i = 0; i <= segs; i += 1) {
    const a = Math.PI * 0.5 + (i / segs) * (Math.PI * 0.5);
    pushUV(rect.u0 + rect.ru + Math.cos(a) * rect.ru, rect.v1 - rect.rv + Math.sin(a) * rect.rv);
  }

  if (reverse) pts.reverse();
  for (let i = 0; i < pts.length; i += 1) {
    const [px, py] = pts[i]!;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function evalQuadUV(
  u0: number,
  v0: number,
  uc: number,
  vc: number,
  u1: number,
  v1: number,
  t: number,
): readonly [number, number] {
  const inv = 1 - t;
  return [
    inv * inv * u0 + 2 * inv * t * uc + t * t * u1,
    inv * inv * v0 + 2 * inv * t * vc + t * t * v1,
  ];
}

function evalQuadTangentUV(
  u0: number,
  v0: number,
  uc: number,
  vc: number,
  u1: number,
  v1: number,
  t: number,
): readonly [number, number] {
  const inv = 1 - t;
  return [2 * inv * (uc - u0) + 2 * t * (u1 - uc), 2 * inv * (vc - v0) + 2 * t * (v1 - vc)];
}

function drawSlenderLeaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  length: number,
  width: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(length * 0.28, -width * 0.58, length * 0.72, -width * 0.44, length, 0);
  ctx.bezierCurveTo(length * 0.72, width * 0.44, length * 0.28, width * 0.58, 0, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTaperedProjectedCurve(
  ctx: CanvasRenderingContext2D,
  metrics: FloorProjectionMetrics,
  u0: number,
  v0: number,
  uc: number,
  vc: number,
  u1: number,
  v1: number,
  baseThick: number,
): void {
  const steps = 14;
  ctx.lineCap = "round";
  for (let i = 0; i < steps; i += 1) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    const [au, av] = evalQuadUV(u0, v0, uc, vc, u1, v1, t0);
    const [bu, bv] = evalQuadUV(u0, v0, uc, vc, u1, v1, t1);
    const [x0, y0] = projectFloorUV(metrics, au, av);
    const [x1, y1] = projectFloorUV(metrics, bu, bv);
    ctx.lineWidth = Math.max(0.55, baseThick * (1 - t0 * 0.62));
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
}

function drawHexFrostNeedle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  length: number,
  depth: number,
  width: number,
  alpha: number,
  rnd: () => number,
  rgb: RgbTuple,
): void {
  if (length < 2.2 || depth <= 0 || alpha < 0.015) return;
  const bend = (rnd() - 0.5) * 0.09;
  const mx = x + Math.cos(angle + bend * 0.5) * (length * 0.52);
  const my = y + Math.sin(angle + bend * 0.5) * (length * 0.52);
  const x2 = x + Math.cos(angle + bend) * length;
  const y2 = y + Math.sin(angle + bend) * length;

  const grad = ctx.createLinearGradient(x, y, x2, y2);
  grad.addColorStop(0, rgba(rgb, alpha));
  grad.addColorStop(0.65, rgba(rgb, alpha * 0.52));
  grad.addColorStop(1, rgba(rgb, alpha * 0.04));

  ctx.strokeStyle = grad;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(mx, my, x2, y2);
  ctx.stroke();

  const branches = Math.max(2, Math.floor(length / (depth >= 3 ? 6.4 : 5.2)));
  const hexAngle = Math.PI / 3; // True 60-degree hexagonal ice crystal branching
  for (let i = 1; i <= branches; i += 1) {
    const t = (i + (rnd() - 0.5) * 0.25) / (branches + 0.45);
    const inv = 1 - t;
    const bx = inv * inv * x + 2 * inv * t * mx + t * t * x2;
    const by = inv * inv * y + 2 * inv * t * my + t * t * y2;
    const tangent = angle + bend * t;
    const barbLen = length * (0.24 + rnd() * 0.22) * (1 - t * 0.55);
    for (const side of [-1, 1] as const) {
      if (rnd() < 0.78) {
        const jitter = (rnd() - 0.5) * 0.14;
        drawHexFrostNeedle(
          ctx,
          bx,
          by,
          tangent + side * (hexAngle + jitter),
          barbLen,
          depth - 1,
          Math.max(0.28, width * 0.72),
          alpha * (0.76 - t * 0.34),
          rnd,
          rgb,
        );
      }
    }
  }
}

function drawMicroStarGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rgb: RgbTuple,
  alpha: number,
): void {
  const halo = ctx.createRadialGradient(x, y, 0, x, y, r * 3.4);
  halo.addColorStop(0, rgba(rgb, alpha * 0.65));
  halo.addColorStop(1, rgba(rgb, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, r * 3.4, 0, Math.PI * 2);
  ctx.fill();

  const arm = r * 3.1;
  ctx.strokeStyle = rgba(rgb, alpha * 0.55);
  ctx.lineWidth = 0.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - arm, y);
  ctx.lineTo(x + arm, y);
  ctx.moveTo(x, y - arm);
  ctx.lineTo(x, y + arm);
  ctx.stroke();

  ctx.fillStyle = rgba(rgb, Math.min(1, alpha * 1.15));
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.4, r * 0.68), 0, Math.PI * 2);
  ctx.fill();
}

function drawHolidayPetal(
  ctx: CanvasRenderingContext2D,
  kind: HolidayPetal["kind"],
  size: number,
  isDark: boolean,
  alpha: number,
): void {
  if (kind === "sakura") {
    const grad = ctx.createRadialGradient(
      -size * 0.12,
      -size * 0.25,
      size * 0.08,
      0,
      0,
      size * 1.15,
    );
    grad.addColorStop(0, `rgba(255, 236, 244, ${(0.86 * alpha).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(248, 178, 208, ${(0.74 * alpha).toFixed(3)})`);
    grad.addColorStop(1, `rgba(235, 134, 178, ${(0.46 * alpha).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, size * 0.85);
    ctx.bezierCurveTo(
      size * 0.72,
      size * 0.45,
      size * 0.82,
      -size * 0.42,
      size * 0.22,
      -size * 0.86,
    );
    ctx.lineTo(0, -size * 0.56);
    ctx.lineTo(-size * 0.22, -size * 0.86);
    ctx.bezierCurveTo(-size * 0.82, -size * 0.42, -size * 0.72, size * 0.45, 0, size * 0.85);
    ctx.closePath();
    ctx.fill();
  } else if (kind === "midautumn") {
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
  } else {
    const grad = ctx.createLinearGradient(0, size * 0.9, 0, -size * 0.85);
    grad.addColorStop(0, `rgba(210, 132, 36, ${(0.66 * alpha).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(244, 188, 62, ${(0.78 * alpha).toFixed(3)})`);
    grad.addColorStop(1, `rgba(252, 222, 118, ${(0.84 * alpha).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, size * 0.62);
    ctx.quadraticCurveTo(size * 0.62, size * 0.14, size * 0.92, -size * 0.36);
    ctx.quadraticCurveTo(size * 0.52, -size * 0.86, size * 0.08, -size * 0.74);
    ctx.lineTo(0, -size * 0.44);
    ctx.lineTo(-size * 0.08, -size * 0.74);
    ctx.quadraticCurveTo(-size * 0.52, -size * 0.86, -size * 0.92, -size * 0.36);
    ctx.quadraticCurveTo(-size * 0.62, size * 0.14, 0, size * 0.62);
    ctx.closePath();
    ctx.fill();
  }
}

function ensureBufferSize(canvas: HTMLCanvasElement, wPx: number, hPx: number): boolean {
  const tw = Math.max(1, Math.round(wPx));
  const th = Math.max(1, Math.round(hPx));
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
    return true;
  }
  return false;
}

export class WindowPaneRenderer {
  private readonly outerScratch: HTMLCanvasElement;
  private readonly outerScratchCtx: CanvasRenderingContext2D | null;
  private readonly fogPlateCanvas: HTMLCanvasElement;
  private readonly fogPlateCtx: CanvasRenderingContext2D | null;
  private readonly fogTintScratch: HTMLCanvasElement;
  private readonly fogTintCtx: CanvasRenderingContext2D | null;
  private readonly snowPlateCanvas: HTMLCanvasElement;
  private readonly snowPlateCtx: CanvasRenderingContext2D | null;
  private readonly holidayPlateCanvas: HTMLCanvasElement;
  private readonly holidayPlateCtx: CanvasRenderingContext2D | null;
  private readonly mistImgCanvas: HTMLCanvasElement;
  private readonly mistImgCtx: CanvasRenderingContext2D | null;
  private readonly floorShadowBuf: HTMLCanvasElement;
  private readonly floorShadowCtx: CanvasRenderingContext2D | null;
  private readonly floorLightBuf: HTMLCanvasElement;
  private readonly floorLightCtx: CanvasRenderingContext2D | null;
  private readonly sprigBuf: HTMLCanvasElement;
  private readonly sprigCtx: CanvasRenderingContext2D | null;

  private plateKey = "";
  private activeScene: AtmosphereScene = "none";

  // Exterior sky state
  private readonly stars: StarPoint[];
  private readonly snowRidge = new Float32Array(SNOW_RIDGE_BINS);
  private tyndallMotes: TyndallMote[] = [];
  private meteor: ShootingStar | null = null;
  private meteorFlash = 0;
  private meteorFlashX = 0.5;
  private nextMeteorAt = 6;
  private snowFlakes: SnowFlake[] = [];
  private rainStreaks: ExteriorRainStreak[] = [];
  private sillSplashes: SillSplash[] = [];
  private holidayPetals: HolidayPetal[] = [];
  private lunarSparks: LunarSpark[] = [];

  // Storm double-pulse lightning (synchronized across all 3 planes)
  private lightning = 0;
  private lightningX = 0.58;
  private nextLightningAt = 5;
  private secondaryLightningAt = 0;

  // Rain & Storm sessile glass physics + wipeable mist grid
  private readonly mistBase = new Float32Array(MIST_CELLS);
  private readonly mistGrid = new Float32Array(MIST_CELLS);
  private readonly mistSpecks: MistSpeck[];
  private mistImgData: ImageData | null = null;
  private drops: SessileDrop[] = [];
  private rimHangers: RimHanger[] = [];
  private sillRipples: SillRipple[] = [];

  // Snow melting thaw glints
  private thawGlints: ThawGlint[] = [];
  private nextThawAt = 1.8;

  constructor() {
    this.outerScratch = document.createElement("canvas");
    this.outerScratchCtx = this.outerScratch.getContext("2d");

    this.fogPlateCanvas = document.createElement("canvas");
    this.fogPlateCtx = this.fogPlateCanvas.getContext("2d");

    this.fogTintScratch = document.createElement("canvas");
    this.fogTintCtx = this.fogTintScratch.getContext("2d");

    this.snowPlateCanvas = document.createElement("canvas");
    this.snowPlateCtx = this.snowPlateCanvas.getContext("2d");

    this.holidayPlateCanvas = document.createElement("canvas");
    this.holidayPlateCtx = this.holidayPlateCanvas.getContext("2d");

    this.mistImgCanvas = document.createElement("canvas");
    this.mistImgCanvas.width = MIST_COLS;
    this.mistImgCanvas.height = MIST_ROWS;
    this.mistImgCtx = this.mistImgCanvas.getContext("2d");

    this.floorShadowBuf = document.createElement("canvas");
    this.floorShadowCtx = this.floorShadowBuf.getContext("2d");

    this.floorLightBuf = document.createElement("canvas");
    this.floorLightCtx = this.floorLightBuf.getContext("2d");

    this.sprigBuf = document.createElement("canvas");
    this.sprigCtx = this.sprigBuf.getContext("2d");

    // 28 deterministic sparse crisp sub-pixel breathing stars
    const starRnd = mulberry32(20261211);
    this.stars = Array.from({ length: 28 }, (_, idx) => ({
      xFrac: 0.05 + starRnd() * 0.9,
      y: 12 + starRnd() * (OUTER_SKY_ABOVE - 34),
      r: idx < 4 ? 0.92 + starRnd() * 0.24 : 0.45 + starRnd() * 0.56,
      early: idx < 8,
      phase: starRnd() * Math.PI * 2,
      speed: 0.45 + starRnd() * 0.85,
      glint: idx < 4,
    }));

    // Flush 2-3.5px snow ridge hugging the exact rounded top bezel curve
    const ridgeRnd = mulberry32(20261221);
    const p1 = ridgeRnd() * Math.PI * 2;
    const p2 = ridgeRnd() * Math.PI * 2;
    const p3 = ridgeRnd() * Math.PI * 2;
    for (let i = 0; i < SNOW_RIDGE_BINS; i += 1) {
      const u = i / (SNOW_RIDGE_BINS - 1);
      const edge = Math.min(1, u / 0.08) * Math.min(1, (1 - u) / 0.08);
      const smooth = edge * edge * (3 - 2 * edge);
      const wave =
        2.65 +
        Math.sin(u * Math.PI * 3.2 + p1) * 0.42 +
        Math.sin(u * Math.PI * 7.8 + p2) * 0.24 +
        Math.sin(u * Math.PI * 15.5 + p3) * 0.14;
      this.snowRidge[i] = clamp(wave, 2.0, 3.5) * smooth;
    }

    // 480 fine micro-specks for rain/storm humid edge condensation
    const speckRnd = mulberry32(77315);
    this.mistSpecks = Array.from({ length: 480 }, () => {
      const pick = speckRnd();
      let u: number;
      let v: number;
      if (pick < 0.62) {
        u = 0.68 + Math.pow(speckRnd(), 0.72) * 0.32;
        v = speckRnd();
      } else if (pick < 0.84) {
        u = Math.pow(speckRnd(), 1.45) * 0.16;
        v = speckRnd();
      } else if (pick < 0.92) {
        u = speckRnd();
        v = speckRnd() * 0.15;
      } else {
        u = speckRnd();
        v = 0.85 + speckRnd() * 0.15;
      }
      return {
        u,
        v,
        r: 0.44 + speckRnd() * 0.52,
        alpha: 0.22 + speckRnd() * 0.46,
      };
    });
  }

  invalidatePlates(): void {
    this.plateKey = "";
  }

  hasHighFreqMotion(): boolean {
    if (this.lightning > 0.02 || this.meteor !== null || this.meteorFlash > 0.02) return true;
    if (this.sillRipples.length > 0 || this.sillSplashes.length > 0) return true;
    if (this.activeScene === "rain" || this.activeScene === "storm") {
      return this.drops.some((d) => d.sliding);
    }
    return false;
  }

  resetForScene(scene: AtmosphereScene, geom: WindowPaneGeometry, windSpeedKmh: number): void {
    this.activeScene = scene;
    this.plateKey = "";
    this.meteor = null;
    this.meteorFlash = 0;
    this.lightning = 0;
    this.secondaryLightningAt = 0;
    this.sillSplashes = [];
    this.sillRipples = [];
    this.thawGlints = [];

    const w = Math.max(240, geom.cardW);
    const h = Math.max(72, geom.cardH);
    const outerW = Math.max(300, geom.outerW);

    // 10 ultra-slow Tyndall dust motes for clear daytime
    this.tyndallMotes = Array.from({ length: 10 }, () => ({
      x: OUTER_PAD_X + Math.random() * Math.max(120, outerW - OUTER_PAD_X * 2),
      y: 22 + Math.random() * (OUTER_SKY_ABOVE - 38),
      r: 0.65 + Math.random() * 0.72,
      speed: 0.65 + Math.random() * 0.65,
      phase: Math.random() * Math.PI * 2,
    }));

    // 22 gentle drifting snowflakes
    this.snowFlakes = Array.from({ length: 22 }, () =>
      this.makeSnowFlake(outerW, windSpeedKmh, true),
    );

    // 24 fine (rain) / 38 heavy (storm) slanted exterior rain streaks
    const isStorm = scene === "storm";
    const streakCount = isStorm ? 38 : 24;
    this.rainStreaks = Array.from({ length: streakCount }, () =>
      this.makeRainStreak(outerW, isStorm, windSpeedKmh, true),
    );

    // Rain / storm humid edge mist grid & sessile glass drops
    this.initMistGrid(isStorm);
    this.initRainDrops(w, h, geom.topSafe, isStorm);

    // Holiday petals & lunar sparks
    const petalKind: HolidayPetal["kind"] =
      scene === "autumn" ? "autumn" : scene === "midautumn" ? "midautumn" : "sakura";
    this.holidayPetals = Array.from({ length: petalKind === "midautumn" ? 8 : 6 }, () =>
      this.makeHolidayPetal(outerW, petalKind, true),
    );
    this.lunarSparks = Array.from({ length: 13 }, () => ({
      x: OUTER_PAD_X + Math.random() * Math.max(120, outerW - OUTER_PAD_X * 2),
      y: 24 + Math.random() * (OUTER_SKY_ABOVE - 34),
      r: 0.65 + Math.random() * 0.9,
      vy: -6 - Math.random() * 8,
      phase: Math.random() * Math.PI * 2,
    }));
  }

  private makeSnowFlake(outerW: number, windSpeedKmh: number, randomY: boolean): SnowFlake {
    const depth = Math.random();
    const windBias = Math.min(12, windSpeedKmh * 0.4);
    return {
      x: 16 + Math.random() * Math.max(120, outerW - 32),
      y: randomY ? 8 + Math.random() * (OUTER_SKY_ABOVE - 14) : -4 - Math.random() * 18,
      r: 0.72 + depth * 0.92,
      vy: 10 + depth * 12,
      vx: (Math.random() - 0.46) * 3.2 + windBias * 0.2,
      swayAmp: 2.6 + Math.random() * 5.2,
      swayFreq: 0.45 + Math.random() * 0.72,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.22 + depth * 0.42,
    };
  }

  private makeRainStreak(
    outerW: number,
    isStorm: boolean,
    windSpeedKmh: number,
    randomY: boolean,
  ): ExteriorRainStreak {
    const depth = Math.random();
    const baseTilt = isStorm ? 72 : 34;
    const windTilt = Math.max(baseTilt, Math.min(115, baseTilt + windSpeedKmh * 1.4));
    return {
      x: 10 + Math.random() * Math.max(140, outerW + 40),
      y: randomY ? Math.random() * OUTER_SKY_ABOVE : -16 - Math.random() * 32,
      len: isStorm ? 14 + depth * 12 : 10 + depth * 9,
      vy: isStorm ? 310 + depth * 130 : 230 + depth * 100,
      vx: -windTilt - depth * (isStorm ? 22 : 12),
      alpha: isStorm ? 0.18 + depth * 0.3 : 0.13 + depth * 0.24,
      lw: isStorm ? 0.82 + depth * 0.26 : 0.65 + depth * 0.2,
    };
  }

  private makeHolidayPetal(
    outerW: number,
    kind: HolidayPetal["kind"],
    randomY: boolean,
  ): HolidayPetal {
    return {
      kind,
      x: 24 + Math.random() * Math.max(120, outerW - 48),
      y: randomY ? Math.random() * (OUTER_SKY_ABOVE - 16) : -10 - Math.random() * 24,
      vx: kind === "autumn" ? 15 + Math.random() * 13 : 8 + Math.random() * 9,
      vy: kind === "autumn" ? 17 + Math.random() * 11 : 11 + Math.random() * 9,
      size: kind === "autumn" ? 4.0 + Math.random() * 1.5 : 3.4 + Math.random() * 1.3,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 1.6,
      flip: Math.random() * Math.PI * 2,
      phase: Math.random() * Math.PI * 2,
    };
  }

  private initMistGrid(isStorm: boolean): void {
    const scale = isStorm ? 1.28 : 1.0;
    for (let row = 0; row < MIST_ROWS; row += 1) {
      const v = (row + 0.5) / MIST_ROWS;
      for (let col = 0; col < MIST_COLS; col += 1) {
        const u = (col + 0.5) / MIST_COLS;
        // Asymmetric right (~30%) + left edge (~14%) + top/bottom lip; center stays clear for typing
        const rightBand = smoothstep(0.68, 0.99, u) * 0.92;
        const leftBand = (1 - smoothstep(0.01, 0.16, u)) * 0.64;
        const topLip = (1 - smoothstep(0.0, 0.15, v)) * 0.36;
        const botLip = smoothstep(0.84, 1.0, v) * 0.44;
        const cornerBoost =
          smoothstep(0.62, 1.0, u) * (1 - smoothstep(0.0, 0.32, v)) * 0.35 +
          (1 - smoothstep(0.0, 0.22, u)) * smoothstep(0.68, 1.0, v) * 0.28;
        const raw = clamp((rightBand + leftBand + topLip + botLip + cornerBoost) * scale, 0, 1);
        const idx = row * MIST_COLS + col;
        this.mistBase[idx] = raw;
        this.mistGrid[idx] = raw;
      }
    }
  }

  private spawnEdgeDrop(
    w: number,
    h: number,
    topSafe: number,
    isStorm: boolean,
    rnd: () => number = Math.random,
  ): SessileDrop {
    const onRight = rnd() < 0.72;
    const x = onRight
      ? w * (0.72 + Math.pow(rnd(), 0.78) * 0.265)
      : w * (0.015 + Math.pow(rnd(), 1.35) * 0.125);
    const y = topSafe + 8 + rnd() * Math.max(14, h - topSafe - 18);
    const r = isStorm ? 2.05 + rnd() * 1.85 : 1.05 + rnd() * 1.12;
    const stickR = isStorm ? 3.35 + rnd() * 0.75 : 2.25 + rnd() * 0.48;
    return {
      x,
      y,
      r,
      stickR,
      sliding: false,
      vy: 0,
      phase: rnd() * Math.PI * 2,
      dead: false,
      satelliteCooldown: 0.2,
    };
  }

  private initRainDrops(w: number, h: number, topSafe: number, isStorm: boolean): void {
    const rnd = mulberry32(isStorm ? 99513 : 61427);
    const count = isStorm ? 30 : 36;
    this.drops = Array.from({ length: count }, () =>
      this.spawnEdgeDrop(w, h, topSafe, isStorm, rnd),
    );

    const hangerCount = isStorm ? 7 : 5;
    this.rimHangers = Array.from({ length: hangerCount }, (_, idx) => {
      const onRight = idx < Math.ceil(hangerCount * 0.72);
      const u = onRight ? 0.73 + rnd() * 0.24 : 0.03 + rnd() * 0.11;
      return {
        u,
        r: isStorm ? 1.35 + rnd() * 1.45 : 0.88 + rnd() * 0.92,
        stickR: isStorm ? 3.35 + rnd() * 0.75 : 2.25 + rnd() * 0.48,
        swellRate: isStorm ? 0.24 + rnd() * 0.22 : 0.12 + rnd() * 0.13,
        phase: rnd() * Math.PI * 2,
      };
    });
  }

  private topBezelContourY(
    px: number,
    outerLeft: number,
    outerRight: number,
    outerR: number,
    baseY: number,
  ): number {
    const flatLeft = outerLeft + outerR;
    const flatRight = Math.max(flatLeft + 2, outerRight - outerR);
    if (px < flatLeft) {
      const d = Math.min(outerR, flatLeft - px);
      return baseY + (outerR - Math.sqrt(Math.max(0, outerR * outerR - d * d)));
    }
    if (px > flatRight) {
      const d = Math.min(outerR, px - flatRight);
      return baseY + (outerR - Math.sqrt(Math.max(0, outerR * outerR - d * d)));
    }
    return baseY;
  }

  /**
   * Advances shared optical simulations (lightning, meteor, raindrops, mist re-condensation, ripples)
   * once per animation frame so all 3 planes stay 100% synchronized.
   */
  stepSimulation(input: WindowPaneFrameInput): void {
    const { scene, sky, geom, windSpeedKmh, reducedMotion, nowSec, dt } = input;
    if (scene !== this.activeScene) {
      this.resetForScene(scene, geom, windSpeedKmh);
    }
    if (reducedMotion || dt <= 0 || scene === "none") return;

    const w = Math.max(120, geom.cardW);
    const h = Math.max(48, geom.cardH);
    const outerW = Math.max(200, geom.outerW);
    const outerLeft = OUTER_PAD_X;
    const outerRight = outerW - OUTER_PAD_X;
    const outerR = Math.max(2, geom.cardRadius + geom.bezelOut);

    // Clear sky shooting star + top-bezel flash
    if (scene === "clear") {
      if (sky.starVis > 0.35) {
        if (!this.meteor && nowSec >= this.nextMeteorAt) {
          const sx =
            outerLeft + (0.18 + Math.random() * 0.56) * Math.max(80, outerRight - outerLeft);
          this.meteor = {
            x: sx,
            y: 16 + Math.random() * 26,
            vx: (Math.random() < 0.5 ? 1 : -1) * (230 + Math.random() * 90),
            vy: 48 + Math.random() * 28,
            life: 0,
            maxLife: 0.62,
          };
          this.meteorFlash = 1;
          this.meteorFlashX = clamp(
            (sx - outerLeft) / Math.max(1, outerRight - outerLeft),
            0.1,
            0.9,
          );
          this.nextMeteorAt = nowSec + 18 + Math.random() * 22;
        }
      }
      if (this.meteor) {
        this.meteor.life += dt;
        this.meteor.x += this.meteor.vx * dt;
        this.meteor.y += this.meteor.vy * dt;
        this.meteorFlashX = clamp(
          (this.meteor.x - outerLeft) / Math.max(1, outerRight - outerLeft),
          0.08,
          0.92,
        );
        if (this.meteor.life >= this.meteor.maxLife) {
          this.meteor = null;
        }
      }
      if (this.meteorFlash > 0) {
        this.meteorFlash = Math.max(0, this.meteorFlash - dt * 2.1);
      }

      // 10 ultra-slow Tyndall dust motes along sun ray
      if (sky.sunUp > 0.04) {
        const rayDx = -sky.activeAz * 4.4;
        const rayDy = 1.4 + sky.sunElev * 1.8;
        for (const m of this.tyndallMotes) {
          m.x += (rayDx * m.speed + Math.sin(nowSec * 0.45 + m.phase) * 1.1) * dt;
          m.y += (rayDy * m.speed + Math.cos(nowSec * 0.52 + m.phase) * 0.8) * dt;
          if (m.x > outerRight + 10) m.x = outerLeft - 6;
          if (m.x < outerLeft - 10) m.x = outerRight + 6;
          if (m.y > OUTER_SKY_ABOVE - 8) m.y = 18;
          if (m.y < 14) m.y = OUTER_SKY_ABOVE - 12;
        }
      }
    }

    // Snow exterior flakes + melting thaw glints
    if (scene === "snow") {
      for (const fl of this.snowFlakes) {
        fl.y += fl.vy * dt;
        fl.x += (fl.vx + Math.sin(nowSec * fl.swayFreq + fl.phase) * fl.swayAmp) * dt;
        const hitY =
          fl.x >= outerLeft && fl.x <= outerRight
            ? this.topBezelContourY(fl.x, outerLeft, outerRight, outerR, OUTER_SKY_ABOVE) - 2.5
            : OUTER_CANVAS_H + 4;
        if (fl.y >= hitY || fl.x < -8 || fl.x > outerW + 8) {
          Object.assign(fl, this.makeSnowFlake(outerW, windSpeedKmh, false));
        }
      }

      // 1-3 brief melting thaw glints on upper-right glass
      if (this.thawGlints.length < 3 && nowSec >= this.nextThawAt) {
        this.thawGlints.push({
          xFrac: 0.74 + Math.random() * 0.23,
          yFrac: 0.08 + Math.random() * 0.42,
          life: 0,
          maxLife: 0.95 + Math.random() * 0.85,
          r: 0.85 + Math.random() * 0.55,
        });
        this.nextThawAt = nowSec + 1.4 + Math.random() * 2.4;
      }
      for (let i = this.thawGlints.length - 1; i >= 0; i -= 1) {
        const g = this.thawGlints[i]!;
        g.life += dt;
        if (g.life >= g.maxLife) {
          this.thawGlints.splice(i, 1);
        }
      }
    }

    // Rain & Storm synchronized physics
    if (scene === "rain" || scene === "storm") {
      const isStorm = scene === "storm";

      // Double-pulse distant cloud lightning in storm
      if (isStorm) {
        if (nowSec >= this.nextLightningAt) {
          this.lightning = 1.0;
          this.lightningX = 0.24 + Math.random() * 0.54;
          this.secondaryLightningAt = nowSec + 0.13; // ~130ms secondary pulse
          this.nextLightningAt = nowSec + 14 + Math.random() * 16;
        }
        if (this.secondaryLightningAt > 0 && nowSec >= this.secondaryLightningAt) {
          this.lightning = Math.max(this.lightning, 0.78);
          this.secondaryLightningAt = 0;
        }
        if (this.lightning > 0) {
          this.lightning = Math.max(0, this.lightning - dt * 5.2);
        }
      } else {
        this.lightning = 0;
      }

      // Exterior rain streaks + top-sill micro-splashes
      for (const st of this.rainStreaks) {
        st.x += st.vx * dt;
        st.y += st.vy * dt;
        if (st.x >= outerLeft + 6 && st.x <= outerRight - 6) {
          const hitY = this.topBezelContourY(st.x, outerLeft, outerRight, outerR, OUTER_SKY_ABOVE);
          if (st.y >= hitY) {
            if (this.sillSplashes.length < 18) {
              this.sillSplashes.push({
                x: st.x,
                y: hitY,
                life: 0,
                maxLife: 0.22 + Math.random() * 0.08,
                size: isStorm ? 3.8 : 2.6,
              });
            }
            Object.assign(st, this.makeRainStreak(outerW, isStorm, windSpeedKmh, false));
            continue;
          }
        }
        if (st.y > OUTER_CANVAS_H + 8 || st.x < -20) {
          Object.assign(st, this.makeRainStreak(outerW, isStorm, windSpeedKmh, false));
        }
      }
      for (let i = this.sillSplashes.length - 1; i >= 0; i -= 1) {
        const sp = this.sillSplashes[i]!;
        sp.life += dt;
        if (sp.life >= sp.maxLife) this.sillSplashes.splice(i, 1);
      }

      // Gradually re-condense mistGrid toward mistBase (+0.048 * dt)
      for (let i = 0; i < MIST_CELLS; i += 1) {
        const base = this.mistBase[i]!;
        const cur = this.mistGrid[i]!;
        if (cur < base) {
          this.mistGrid[i] = Math.min(base, cur + 0.048 * dt);
        }
      }

      const maxSliding = isStorm ? 3 : 2;
      const mergeCap = isStorm ? 4.6 : 2.75;
      const wipeScale = isStorm ? 1.45 : 1.15;
      let slidingCount = 0;
      for (const d of this.drops) {
        if (!d.dead && d.sliding) slidingCount += 1;
      }

      // Top-rim swelling hanging drops -> detach into sliding drops
      for (const hgr of this.rimHangers) {
        hgr.r += hgr.swellRate * dt;
        if (hgr.r >= hgr.stickR) {
          if (slidingCount < maxSliding) {
            this.drops.push({
              x: hgr.u * w,
              y: geom.topSafe + hgr.r + 1.5,
              r: Math.min(mergeCap, hgr.r),
              stickR: hgr.stickR,
              sliding: true,
              vy: isStorm ? 26 : 16,
              phase: hgr.phase,
              dead: false,
              satelliteCooldown: 0.16,
            });
            slidingCount += 1;
            hgr.r = isStorm ? 1.1 + Math.random() * 0.5 : 0.75 + Math.random() * 0.35;
          } else {
            hgr.r = hgr.stickR;
          }
        }
      }

      // Gently feed stationary glass beads & release when exceeding stick threshold
      const targetMinDrops = isStorm ? 26 : 32;
      if (this.drops.length < targetMinDrops && Math.random() < dt * (isStorm ? 4.5 : 3.2)) {
        this.drops.push(this.spawnEdgeDrop(w, h, geom.topSafe, isStorm));
      }

      const newSatellites: SessileDrop[] = [];
      for (const d of this.drops) {
        if (d.dead) continue;
        if (!d.sliding) {
          // Subtle condensation growth on beads
          if (Math.random() < dt * (isStorm ? 0.55 : 0.35)) {
            d.r = Math.min(mergeCap, d.r + (isStorm ? 0.16 : 0.08));
          }
          if (d.r >= d.stickR && slidingCount < maxSliding) {
            d.sliding = true;
            d.vy = isStorm ? 24 : 15;
            slidingCount += 1;
          }
        }
        if (d.sliding) {
          const excess = Math.max(0.25, d.r - d.stickR * 0.72);
          const targetVy = (18 + excess * 30) * (isStorm ? 1.24 : 1.0);
          d.vy = lerp(d.vy, targetVy, Math.min(1, dt * 4.2));
          // Micro stick-slip wobble constrained inside edge zones
          const wobble = Math.sin(nowSec * 4.8 + d.phase + d.y * 0.07) * (isStorm ? 8.5 : 5.5);
          d.x += wobble * dt;
          if (d.x > w * 0.5) d.x = clamp(d.x, w * 0.7, w - 3);
          else d.x = clamp(d.x, 3, w * 0.15);
          d.y += d.vy * dt;

          // Physically wipe clear path through mistGrid
          this.carveMistAt(d.x / w, d.y / h, (d.r * wipeScale) / w, (d.r * wipeScale) / h);

          // Occasional micro-satellite left along carved track
          d.satelliteCooldown -= dt;
          if (
            d.satelliteCooldown <= 0 &&
            this.drops.length + newSatellites.length < 66 &&
            d.y > geom.topSafe + 10 &&
            d.y < h - 10
          ) {
            d.satelliteCooldown = isStorm
              ? 0.24 + Math.random() * 0.22
              : 0.3 + Math.random() * 0.26;
            newSatellites.push({
              x: d.x + (Math.random() - 0.5) * 1.4,
              y: d.y - d.r * 1.4,
              r: isStorm ? 0.85 + Math.random() * 0.45 : 0.65 + Math.random() * 0.3,
              stickR: d.stickR,
              sliding: false,
              vy: 0,
              phase: Math.random() * Math.PI * 2,
              dead: false,
              satelliteCooldown: 1,
            });
          }

          // Reached bottom sill -> trigger expanding shimmer ripple on bezelCanvas
          if (d.y >= h - 3) {
            if (this.sillRipples.length < 10) {
              this.sillRipples.push({
                x: d.x + geom.bezelOut,
                life: 0,
                maxLife: 0.68,
                maxR: isStorm ? 34 : 24,
              });
            }
            d.dead = true;
          }
        }
      }

      if (newSatellites.length > 0) {
        this.drops.push(...newSatellites);
      }

      // Safe mark-and-sweep coalescence (NEVER splice inside nested loops)
      for (let i = 0; i < this.drops.length; i += 1) {
        const a = this.drops[i]!;
        if (a.dead || !a.sliding) continue;
        for (let j = 0; j < this.drops.length; j += 1) {
          if (i === j) continue;
          const b = this.drops[j]!;
          if (b.dead) continue;
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          if (dist < (a.r + b.r) * 0.92) {
            a.r = Math.min(mergeCap, Math.hypot(a.r, b.r));
            b.dead = true;
          }
        }
      }
      this.drops = this.drops.filter((d) => !d.dead);

      // Update bottom-sill shimmer ripples
      for (let i = this.sillRipples.length - 1; i >= 0; i -= 1) {
        const rp = this.sillRipples[i]!;
        rp.life += dt;
        if (rp.life >= rp.maxLife) this.sillRipples.splice(i, 1);
      }
    }

    // Preserved festival/holiday exterior particles
    if (scene === "sakura" || scene === "autumn" || scene === "midautumn") {
      for (const p of this.holidayPetals) {
        p.x += (p.vx + Math.sin(nowSec * 1.25 + p.phase) * 10) * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        p.flip += 2.2 * dt;
        if (p.y > OUTER_SKY_ABOVE + 2 || p.x > outerW + 16) {
          Object.assign(p, this.makeHolidayPetal(outerW, scene, false));
        }
      }
    } else if (scene === "lunar") {
      for (const sp of this.lunarSparks) {
        sp.y += sp.vy * dt;
        sp.x += Math.sin(nowSec * 1.1 + sp.phase) * 4.2 * dt;
        if (sp.y < 14) {
          sp.y = OUTER_SKY_ABOVE - 2;
          sp.x = outerLeft + Math.random() * Math.max(80, outerRight - outerLeft);
        }
      }
    }
  }

  private carveMistAt(u: number, v: number, ru: number, rv: number): void {
    const colMin = Math.max(0, Math.floor((u - ru * 1.35) * MIST_COLS));
    const colMax = Math.min(MIST_COLS - 1, Math.ceil((u + ru * 1.35) * MIST_COLS));
    const rowMin = Math.max(0, Math.floor((v - rv * 1.35) * MIST_ROWS));
    const rowMax = Math.min(MIST_ROWS - 1, Math.ceil((v + rv * 1.35) * MIST_ROWS));
    const safeRu = Math.max(1 / MIST_COLS, ru);
    const safeRv = Math.max(1 / MIST_ROWS, rv);

    for (let row = rowMin; row <= rowMax; row += 1) {
      const dv = ((row + 0.5) / MIST_ROWS - v) / safeRv;
      for (let col = colMin; col <= colMax; col += 1) {
        const du = ((col + 0.5) / MIST_COLS - u) / safeRu;
        const d2 = du * du + dv * dv;
        if (d2 < 1.8) {
          const clearAmt = clamp(1 - d2 / 1.8, 0, 1);
          const idx = row * MIST_COLS + col;
          const target = Math.min(this.mistGrid[idx]!, lerp(this.mistGrid[idx]!, 0.04, clearAmt));
          this.mistGrid[idx] = target;
        }
      }
    }
  }

  /**
   * Plane 1 — Exterior Sky (above/around composer bezel).
   */
  renderOuterSky(ctx: CanvasRenderingContext2D, input: WindowPaneFrameInput): void {
    const { scene, sky, geom, reducedMotion, nowSec } = input;
    const { dpr, outerW, outerH, cardRadius, bezelOut, isDark } = geom;
    if (outerW <= 4 || outerH <= 4) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, outerW, outerH);
    if (scene === "none") return;

    const outerLeft = OUTER_PAD_X;
    const outerRight = outerW - OUTER_PAD_X;
    const winW = Math.max(40, outerRight - outerLeft);
    const baseY = OUTER_SKY_ABOVE;
    const outerR = Math.max(2, cardRadius + bezelOut);
    const skyRgb = getSkyRgb(sky, isDark);

    // Helper: stroke along the rounded top bezel lip
    const strokeTopLip = (
      style: string | CanvasGradient,
      lineWidth: number,
      xStart = outerLeft + 2,
      xEnd = outerRight - 2,
      yOffset = 0,
    ) => {
      const a = Math.max(outerLeft + 1, xStart);
      const b = Math.min(outerRight - 1, xEnd);
      if (b <= a + 2) return;
      const steps = 48;
      ctx.strokeStyle = style;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = "round";
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const px = a + (i / steps) * (b - a);
        const py = this.topBezelContourY(px, outerLeft, outerRight, outerR, baseY) + yOffset;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    };

    if (scene === "clear") {
      // 1. Daytime feathered solar air glow above sun-side shoulder (strictly inside canvas bounds)
      if (sky.sunUp > 0.04) {
        const gx = outerLeft + winW * sky.lightX;
        const gy = baseY - (26 + sky.sunElev * 34);
        const maxRx = Math.max(30, Math.min(gx - 2, outerW - gx - 2, 138));
        const maxRy = Math.max(24, Math.min(gy - 2, 68));
        const peak =
          (isDark ? 0.14 + sky.goldenAmt * 0.09 : 0.26 + sky.goldenAmt * 0.14) * sky.sunUp;
        const glowRgb =
          !isDark && sky.noonAmt > 0.5 ? mixRgb(skyRgb, [238, 188, 102], 0.36) : skyRgb;

        ctx.save();
        ctx.translate(gx, gy);
        ctx.scale(1, maxRy / maxRx);
        const sunAir = ctx.createRadialGradient(0, 0, 2, 0, 0, maxRx);
        sunAir.addColorStop(0, rgba(glowRgb, peak));
        sunAir.addColorStop(0.45, rgba(glowRgb, peak * 0.42));
        sunAir.addColorStop(0.78, rgba(glowRgb, peak * 0.1));
        sunAir.addColorStop(1, rgba(glowRgb, 0));
        ctx.fillStyle = sunAir;
        ctx.beginPath();
        ctx.arc(0, 0, maxRx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // 10 ultra-slow Tyndall dust motes along sun ray (most visible at golden angles)
        const moteVis = sky.sunUp * (0.34 + sky.goldenAmt * 0.86);
        const moteRgb = isDark ? skyRgb : mixRgb(glowRgb, [206, 148, 52], 0.48);
        for (const m of this.tyndallMotes) {
          const edgeEnv =
            smoothstep(outerLeft, outerLeft + 40, m.x) *
            (1 - smoothstep(outerRight - 40, outerRight, m.x)) *
            smoothstep(12, 34, m.y) *
            (1 - smoothstep(baseY - 22, baseY - 4, m.y));
          const pulse = reducedMotion ? 0.72 : 0.48 + 0.52 * Math.sin(nowSec * 0.9 + m.phase);
          const alpha = moteVis * edgeEnv * pulse * (isDark ? 0.34 : 0.46);
          if (alpha <= 0.01) continue;
          const mg = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 2.4);
          mg.addColorStop(0, rgba(moteRgb, alpha));
          mg.addColorStop(1, rgba(moteRgb, 0));
          ctx.fillStyle = mg;
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.r * 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 2. Blue Hour & Night: 28 sparse crisp sub-pixel breathing stars + silent shooting star
      if (sky.starVis > 0.03) {
        const starRgb: RgbTuple = isDark ? [220, 232, 255] : [92, 114, 182];
        for (const st of this.stars) {
          const emerge = st.early
            ? smoothstep(0.03, 0.42, sky.starVis)
            : smoothstep(0.28, 0.82, sky.starVis);
          if (emerge <= 0.01) continue;
          const sx = outerLeft + st.xFrac * winW;
          const breath = reducedMotion
            ? 0.58
            : 0.32 + 0.68 * (0.5 + 0.5 * Math.sin(nowSec * st.speed + st.phase));
          const a = emerge * breath * (isDark ? 0.72 : 0.56);
          if (st.glint) {
            drawMicroStarGlint(ctx, sx, st.y, st.r, starRgb, a);
          } else {
            ctx.fillStyle = rgba(starRgb, a);
            ctx.beginPath();
            ctx.arc(sx, st.y, st.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Occasional razor-thin silent shooting star
        if (this.meteor && !reducedMotion) {
          const t = clamp(this.meteor.life / this.meteor.maxLife, 0, 1);
          const alpha = Math.sin(t * Math.PI) * (isDark ? 0.86 : 0.68);
          const speed = Math.hypot(this.meteor.vx, this.meteor.vy) || 1;
          const tailLen = 46;
          const tx = this.meteor.x - (this.meteor.vx / speed) * tailLen;
          const ty = this.meteor.y - (this.meteor.vy / speed) * tailLen;
          const mg = ctx.createLinearGradient(this.meteor.x, this.meteor.y, tx, ty);
          mg.addColorStop(0, rgba(isDark ? [242, 248, 255] : [96, 118, 204], alpha));
          mg.addColorStop(1, rgba(starRgb, 0));
          ctx.strokeStyle = mg;
          ctx.lineWidth = 1.1;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(this.meteor.x, this.meteor.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
        }
      }

      // 3. Directional razor-thin top-bezel outer highlight (1.3px) tracking lightX
      const rimX = outerLeft + winW * sky.lightX;
      const halfSpan = winW * (0.28 + 0.14 * sky.noonAmt);
      const x0 = Math.max(outerLeft + 2, rimX - halfSpan);
      const x1 = Math.min(outerRight - 2, rimX + halfSpan);
      const rimGrad = ctx.createLinearGradient(x0, baseY, x1, baseY);
      const rimPeak = isDark
        ? 0.44 * clamp(sky.sunUp + sky.nightAmt * 0.72 + sky.blueHour * 0.55, 0.25, 1)
        : 0.62 * clamp(sky.sunUp + sky.nightAmt * 0.55 + sky.blueHour * 0.45, 0.25, 1);
      const rimRgb = !isDark && sky.noonAmt > 0.5 ? mixRgb(skyRgb, [228, 166, 68], 0.38) : skyRgb;
      rimGrad.addColorStop(0, rgba(rimRgb, 0));
      rimGrad.addColorStop(
        0.5,
        rgba(mixRgb(rimRgb, [255, 255, 255], isDark ? 0.28 : 0.08), rimPeak),
      );
      rimGrad.addColorStop(1, rgba(rimRgb, 0));
      strokeTopLip(rimGrad, isDark ? 1.3 : 1.55, x0, x1, 0);

      // Brief meteorFlash kiss on the top bezel
      if (this.meteorFlash > 0.02) {
        const fx = outerLeft + winW * this.meteorFlashX;
        const fw = Math.min(110, winW * 0.22);
        const fg = ctx.createLinearGradient(fx - fw, baseY, fx + fw, baseY);
        const flashRgb: RgbTuple = isDark ? [232, 244, 255] : [116, 146, 224];
        fg.addColorStop(0, rgba(flashRgb, 0));
        fg.addColorStop(0.5, rgba(flashRgb, this.meteorFlash * (isDark ? 0.65 : 0.5)));
        fg.addColorStop(1, rgba(flashRgb, 0));
        strokeTopLip(fg, 1.5, fx - fw, fx + fw, 0);
      }
    } else if (scene === "fog") {
      // 4 slow volumetric exterior mist wisps strictly feathered inside canvas bounds
      const sc = this.outerScratchCtx;
      if (sc) {
        ensureBufferSize(this.outerScratch, outerW * dpr, outerH * dpr);
        sc.setTransform(dpr, 0, 0, dpr, 0, 0);
        sc.globalCompositeOperation = "source-over";
        sc.clearRect(0, 0, outerW, outerH);

        const neutral: RgbTuple = isDark ? [196, 210, 228] : [142, 164, 194];
        const mistRgb = mixRgb(neutral, skyRgb, isDark ? 0.34 : 0.22);
        const t = reducedMotion ? 14 : nowSec;
        const wisps = [
          {
            speed: 6.2,
            dir: 1,
            y: baseY - 16,
            rx: 165,
            ry: 22,
            a: isDark ? 0.13 : 0.32,
            offset: 0.12,
          },
          {
            speed: 4.5,
            dir: -1,
            y: baseY - 28,
            rx: 195,
            ry: 26,
            a: isDark ? 0.1 : 0.25,
            offset: 0.48,
          },
          {
            speed: 5.3,
            dir: 1,
            y: baseY - 40,
            rx: 150,
            ry: 22,
            a: isDark ? 0.08 : 0.2,
            offset: 0.78,
          },
          {
            speed: 3.7,
            dir: -1,
            y: baseY - 22,
            rx: 140,
            ry: 18,
            a: isDark ? 0.09 : 0.22,
            offset: 0.32,
          },
        ];
        for (const wisp of wisps) {
          const span = outerW + wisp.rx * 1.4;
          const raw = (t * wisp.speed + wisp.offset * span) % span;
          const cx = wisp.dir > 0 ? raw - wisp.rx * 0.7 : outerW + wisp.rx * 0.7 - raw;
          const grad = sc.createRadialGradient(cx, wisp.y, 4, cx, wisp.y, wisp.rx);
          grad.addColorStop(0, rgba(mistRgb, wisp.a));
          grad.addColorStop(0.55, rgba(mistRgb, wisp.a * 0.38));
          grad.addColorStop(1, rgba(mistRgb, 0));
          sc.save();
          sc.translate(cx, wisp.y);
          sc.scale(1, wisp.ry / wisp.rx);
          sc.translate(-cx, -wisp.y);
          sc.fillStyle = grad;
          sc.beginPath();
          sc.arc(cx, wisp.y, wisp.rx, 0, Math.PI * 2);
          sc.fill();
          sc.restore();
        }

        // Strict horizontal & vertical feather envelope so zero hard edge ever appears
        sc.globalCompositeOperation = "destination-in";
        const hMask = sc.createLinearGradient(0, 0, outerW, 0);
        hMask.addColorStop(0, "rgba(0,0,0,0)");
        hMask.addColorStop(0.18, "rgba(0,0,0,1)");
        hMask.addColorStop(0.82, "rgba(0,0,0,1)");
        hMask.addColorStop(1, "rgba(0,0,0,0)");
        sc.fillStyle = hMask;
        sc.fillRect(0, 0, outerW, outerH);

        const vMask = sc.createLinearGradient(0, 8, 0, baseY + 2);
        vMask.addColorStop(0, "rgba(0,0,0,0)");
        vMask.addColorStop(0.24, "rgba(0,0,0,1)");
        vMask.addColorStop(0.84, "rgba(0,0,0,0.85)");
        vMask.addColorStop(1, "rgba(0,0,0,0)");
        sc.fillStyle = vMask;
        sc.fillRect(0, 0, outerW, outerH);

        sc.globalCompositeOperation = "source-over";
        ctx.drawImage(this.outerScratch, 0, 0, outerW, outerH);

        const rim = ctx.createLinearGradient(outerLeft, baseY, outerRight, baseY);
        rim.addColorStop(0, rgba(mistRgb, 0));
        rim.addColorStop(0.25, rgba(mistRgb, isDark ? 0.24 : 0.48));
        rim.addColorStop(0.75, rgba(mistRgb, isDark ? 0.24 : 0.48));
        rim.addColorStop(1, rgba(mistRgb, 0));
        strokeTopLip(rim, isDark ? 1.15 : 1.35);
      }
    } else if (scene === "rain" || scene === "storm") {
      const isStorm = scene === "storm";
      const rainBase: RgbTuple = isDark ? [184, 218, 250] : [68, 108, 166];
      const streakRgb = mixRgb(rainBase, skyRgb, isDark ? 0.28 : 0.22);

      // Storm distant cloud lightning glow (strictly radial inside upper sky!)
      if (isStorm && this.lightning > 0.02) {
        const lx = outerLeft + winW * this.lightningX;
        const ly = 36;
        const maxRx = Math.max(40, Math.min(lx - 4, outerW - lx - 4, 180));
        const maxRy = 34;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.scale(1, maxRy / maxRx);
        const lg = ctx.createRadialGradient(0, 0, 2, 0, 0, maxRx);
        lg.addColorStop(
          0,
          `rgba(218, 236, 255, ${(this.lightning * (isDark ? 0.22 : 0.26)).toFixed(3)})`,
        );
        lg.addColorStop(0.55, `rgba(186, 216, 255, ${(this.lightning * 0.08).toFixed(3)})`);
        lg.addColorStop(1, "rgba(186, 216, 255, 0)");
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.arc(0, 0, maxRx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Slanted exterior rain streaks (light mode deepens contrast & line weight against bright paper)
      const lightLenScale = isDark ? 1.0 : 1.08;
      const lightAlphaScale = isDark ? 1.0 : 1.65;
      const lightLwBoost = isDark ? 0 : 0.25;
      ctx.lineCap = "round";
      for (const st of this.rainStreaks) {
        const topFade = smoothstep(4, 30, st.y);
        if (topFade <= 0.01) continue;
        const segLen = st.len * lightLenScale;
        const dx = (st.vx / st.vy) * segLen;
        const tx = st.x - dx;
        const ty = st.y - segLen;
        const a = clamp(st.alpha * lightAlphaScale * topFade * (1 + this.lightning * 0.5), 0, 0.85);
        const g = ctx.createLinearGradient(tx, ty, st.x, st.y);
        g.addColorStop(0, rgba(streakRgb, 0));
        g.addColorStop(1, rgba(streakRgb, a));
        ctx.strokeStyle = g;
        ctx.lineWidth = st.lw + lightLwBoost;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(st.x, st.y);
        ctx.stroke();
      }

      // Top-sill micro-splashes
      for (const sp of this.sillSplashes) {
        const t = clamp(sp.life / sp.maxLife, 0, 1);
        ctx.strokeStyle = rgba(streakRgb, (1 - t) * (isDark ? 0.52 : 0.62));
        ctx.lineWidth = isDark ? 0.8 : 0.95;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y - t * 1.4, 1.0 + t * sp.size, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();
      }

      // Wet top-lip glint tinted by current sky color
      const rimX = outerLeft + winW * sky.lightX;
      const wetRgb = mixRgb(
        isDark ? [188, 222, 252] : [94, 140, 198],
        skyRgb,
        isDark ? 0.42 : 0.28,
      );
      const wetGrad = ctx.createLinearGradient(outerLeft, baseY, outerRight, baseY);
      const uLight = clamp((rimX - outerLeft) / winW, 0.14, 0.86);
      wetGrad.addColorStop(0, rgba(wetRgb, 0));
      wetGrad.addColorStop(0.12, rgba(wetRgb, (isDark ? 0.24 : 0.38) + this.lightning * 0.25));
      wetGrad.addColorStop(
        uLight,
        rgba(
          mixRgb(wetRgb, [255, 255, 255], isDark ? 0.38 : 0.24),
          (isDark ? 0.44 : 0.56) + this.lightning * 0.35,
        ),
      );
      wetGrad.addColorStop(0.88, rgba(wetRgb, (isDark ? 0.24 : 0.38) + this.lightning * 0.25));
      wetGrad.addColorStop(1, rgba(wetRgb, 0));
      strokeTopLip(wetGrad, isDark ? 1.3 : 1.5);
    } else if (scene === "snow") {
      // 22 gentle drifting snowflakes
      const flakeRgb: RgbTuple = isDark ? [222, 238, 255] : [92, 134, 190];
      const flakeAlphaScale = isDark ? 1.0 : 1.55;
      const flakeRadiusScale = isDark ? 1.0 : 1.15;
      for (const fl of this.snowFlakes) {
        const env =
          smoothstep(4, 24, fl.y) *
          smoothstep(4, 28, fl.x) *
          (1 - smoothstep(outerW - 28, outerW - 4, fl.x));
        const a = clamp(fl.alpha * env * flakeAlphaScale, 0, 0.85);
        if (a <= 0.01) continue;
        ctx.fillStyle = rgba(flakeRgb, a);
        ctx.beginPath();
        ctx.arc(fl.x, fl.y, fl.r * flakeRadiusScale, 0, Math.PI * 2);
        ctx.fill();
      }

      // Flush 2-3.5px snow ridge hugging the exact rounded top bezel curve (NOT thick floating pillows!)
      const shoulderReach = Math.min(outerR * 0.72, 18);
      const flatLeft = outerLeft + outerR;
      const flatRight = Math.max(flatLeft + 8, outerRight - outerR);
      const left = Math.max(outerLeft + 1.5, flatLeft - shoulderReach);
      const right = Math.min(outerRight - 1.5, flatRight + shoulderReach);
      const span = Math.max(30, right - left);

      ctx.beginPath();
      for (let i = 0; i < SNOW_RIDGE_BINS; i += 1) {
        const px = left + (i / (SNOW_RIDGE_BINS - 1)) * span;
        const baseCy = this.topBezelContourY(px, outerLeft, outerRight, outerR, baseY);
        const py = baseCy - this.snowRidge[i]!;
        if (i === 0) {
          ctx.moveTo(px, baseCy + 0.5);
          ctx.lineTo(px, py);
        } else {
          const prevX = left + ((i - 1) / (SNOW_RIDGE_BINS - 1)) * span;
          const prevY =
            this.topBezelContourY(prevX, outerLeft, outerRight, outerR, baseY) -
            this.snowRidge[i - 1]!;
          ctx.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
        }
      }
      const lastBaseY = this.topBezelContourY(right, outerLeft, outerRight, outerR, baseY);
      ctx.lineTo(right, lastBaseY - this.snowRidge[SNOW_RIDGE_BINS - 1]!);
      for (let i = SNOW_RIDGE_BINS - 1; i >= 0; i -= 1) {
        const px = left + (i / (SNOW_RIDGE_BINS - 1)) * span;
        ctx.lineTo(px, this.topBezelContourY(px, outerLeft, outerRight, outerR, baseY) + 0.5);
      }
      ctx.closePath();

      const bodyTint = mixRgb(isDark ? [206, 226, 248] : [182, 208, 238], skyRgb, 0.22);
      const ridgeFill = ctx.createLinearGradient(0, baseY - 4, 0, baseY + 4);
      if (isDark) {
        ridgeFill.addColorStop(0, rgba(mixRgb(bodyTint, [255, 255, 255], 0.35), 0.52));
        ridgeFill.addColorStop(1, rgba(bodyTint, 0.72));
      } else {
        ridgeFill.addColorStop(0, rgba(mixRgb(bodyTint, [255, 255, 255], 0.5), 0.94));
        ridgeFill.addColorStop(1, rgba(bodyTint, 0.96));
      }
      ctx.fillStyle = ridgeFill;
      ctx.fill();

      // Directional sunlit / alpenglow top-ridge highlight at lightX
      // Pale rose/apricot at dawn/sunset, crisp white at noon, cool silver at night
      let crestRgb: RgbTuple;
      if (sky.nightAmt > 0.5) {
        crestRgb = [206, 224, 252];
      } else if (sky.goldenAmt > 0.25) {
        crestRgb = mixRgb([255, 252, 248], [255, 212, 192], clamp(sky.goldenAmt * 1.15, 0, 1));
      } else {
        crestRgb = [255, 255, 255];
      }

      ctx.beginPath();
      for (let i = 0; i < SNOW_RIDGE_BINS; i += 1) {
        const px = left + (i / (SNOW_RIDGE_BINS - 1)) * span;
        const py =
          this.topBezelContourY(px, outerLeft, outerRight, outerR, baseY) - this.snowRidge[i]!;
        if (i === 0) ctx.moveTo(px, py);
        else {
          const prevX = left + ((i - 1) / (SNOW_RIDGE_BINS - 1)) * span;
          const prevY =
            this.topBezelContourY(prevX, outerLeft, outerRight, outerR, baseY) -
            this.snowRidge[i - 1]!;
          ctx.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
        }
      }
      const rimX = outerLeft + winW * sky.lightX;
      const uPeak = clamp((rimX - left) / span, 0.12, 0.88);
      const crestGrad = ctx.createLinearGradient(left, baseY, right, baseY);
      const edgeTint: RgbTuple = isDark ? [184, 212, 242] : [112, 152, 204];
      crestGrad.addColorStop(0, rgba(edgeTint, 0));
      crestGrad.addColorStop(Math.max(0.04, uPeak - 0.34), rgba(edgeTint, isDark ? 0.34 : 0.54));
      crestGrad.addColorStop(uPeak, rgba(crestRgb, isDark ? 0.88 : 0.92));
      crestGrad.addColorStop(Math.min(0.96, uPeak + 0.34), rgba(edgeTint, isDark ? 0.34 : 0.54));
      crestGrad.addColorStop(1, rgba(edgeTint, 0));
      ctx.strokeStyle = crestGrad;
      ctx.lineWidth = isDark ? 1.05 : 1.15;
      ctx.stroke();
    } else if (scene === "midautumn") {
      const mx = Math.min(outerRight - 64, outerLeft + winW * 0.82);
      const my = 44;
      const aura = ctx.createRadialGradient(mx, my, 4, mx, my, 42);
      aura.addColorStop(0, isDark ? "rgba(254, 236, 178, 0.22)" : "rgba(244, 196, 102, 0.20)");
      aura.addColorStop(0.45, isDark ? "rgba(253, 220, 140, 0.08)" : "rgba(246, 206, 126, 0.08)");
      aura.addColorStop(1, "rgba(253, 224, 155, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(mx, my, 42, 0, Math.PI * 2);
      ctx.fill();

      const starRgb: RgbTuple = isDark ? [252, 234, 186] : [178, 138, 68];
      for (let i = 0; i < 16; i += 1) {
        const st = this.stars[i]!;
        const sx = outerLeft + st.xFrac * winW;
        const a =
          (reducedMotion
            ? 0.45
            : 0.28 + 0.42 * (0.5 + 0.5 * Math.sin(nowSec * st.speed + st.phase))) *
          (isDark ? 0.85 : 0.65);
        ctx.fillStyle = rgba(starRgb, a);
        ctx.beginPath();
        ctx.arc(sx, st.y, st.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!reducedMotion) {
        for (const p of this.holidayPetals) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          drawHolidayPetal(ctx, "midautumn", p.size, isDark, 0.88);
          ctx.restore();
        }
      }
      const rim = ctx.createLinearGradient(outerLeft, baseY, outerRight, baseY);
      rim.addColorStop(0, "rgba(253, 224, 155, 0)");
      rim.addColorStop(0.5, isDark ? "rgba(253, 224, 155, 0.44)" : "rgba(214, 158, 66, 0.42)");
      rim.addColorStop(1, "rgba(253, 224, 155, 0)");
      strokeTopLip(rim, 1.25);
    } else if (scene === "lunar") {
      if (!reducedMotion) {
        for (const sp of this.lunarSparks) {
          const a = 0.42 * Math.min(1, (sp.y - 14) / 36);
          const rgb: RgbTuple = isDark ? [253, 214, 128] : [216, 138, 46];
          const halo = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, sp.r * 3.2);
          halo.addColorStop(0, rgba(rgb, a * 0.9));
          halo.addColorStop(1, rgba(rgb, 0));
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.r * 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      const rim = ctx.createLinearGradient(outerLeft, baseY, outerRight, baseY);
      rim.addColorStop(0, "rgba(245, 158, 11, 0)");
      rim.addColorStop(0.28, isDark ? "rgba(251, 191, 36, 0.42)" : "rgba(217, 132, 42, 0.40)");
      rim.addColorStop(0.72, isDark ? "rgba(244, 116, 108, 0.36)" : "rgba(216, 84, 78, 0.32)");
      rim.addColorStop(1, "rgba(245, 158, 11, 0)");
      strokeTopLip(rim, 1.3);
    } else if (scene === "sakura" || scene === "autumn") {
      if (!reducedMotion) {
        for (const p of this.holidayPetals) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(1, 0.42 + 0.58 * Math.abs(Math.cos(p.flip)));
          drawHolidayPetal(ctx, scene, p.size, isDark, 0.9);
          ctx.restore();
        }
      }
      const rim = ctx.createLinearGradient(outerLeft, baseY, outerRight, baseY);
      const mid =
        scene === "sakura"
          ? isDark
            ? "rgba(249, 178, 212, 0.32)"
            : "rgba(238, 152, 188, 0.38)"
          : isDark
            ? "rgba(248, 196, 82, 0.34)"
            : "rgba(222, 154, 48, 0.38)";
      rim.addColorStop(0, "rgba(255,255,255,0)");
      rim.addColorStop(0.24, mid);
      rim.addColorStop(0.76, mid);
      rim.addColorStop(1, "rgba(255,255,255,0)");
      strokeTopLip(rim, 1.15);
    }
  }

  /**
   * Plane 2A — Window Frame Bezel Ring (clipped strictly with ctx.clip('evenodd') so glow NEVER leaks onto typing area).
   */
  renderBezelRing(ctx: CanvasRenderingContext2D, input: WindowPaneFrameInput): void {
    const { scene, sky, geom } = input;
    const { cardW, cardH, cardRadius, bezelOut, isDark } = geom;
    if (scene === "none" || cardW <= 8 || cardH <= 8) return;

    const totalW = cardW + bezelOut * 2;
    const totalH = cardH + bezelOut * 2;
    const outerR = Math.max(2, cardRadius + bezelOut);
    const ringW = bezelOut > 0 ? bezelOut + 1.2 : 2.6;
    const innerR = Math.max(1, outerR - ringW);
    const skyRgb = getSkyRgb(sky, isDark);

    const att =
      scene === "clear"
        ? 1.0
        : scene === "snow"
          ? 0.58
          : scene === "fog"
            ? 0.42
            : scene === "rain"
              ? 0.46
              : scene === "storm"
                ? 0.38
                : 0.65;

    ctx.save();
    // Clip strictly to the solid bezel ring using evenodd winding rule!
    ctx.beginPath();
    traceRoundedRect(ctx, 0, 0, totalW, totalH, outerR);
    traceRoundedRect(
      ctx,
      ringW,
      ringW,
      Math.max(2, totalW - ringW * 2),
      Math.max(2, totalH - ringW * 2),
      innerR,
    );
    ctx.clip("evenodd");

    // 1. Directional solar/lunar bevel highlight tracking lightX
    // Low sun grazes lower down side wall; high noon illuminates top center.
    const sideBias = Math.abs(sky.activeAz);
    const hlX = sky.lightX * totalW;
    const hlY = (1 - Math.min(1, sky.activeElev * 1.35)) * totalH * 0.44 * sideBias;
    const hlRadius = Math.max(totalW * 0.38, 170);
    const hlAlpha =
      att *
      (isDark ? 0.38 : 0.34) *
      clamp(sky.sunUp + sky.nightAmt * 0.68 + sky.blueHour * 0.52, 0.3, 1);

    const hlGrad = ctx.createRadialGradient(hlX, hlY, 2, hlX, hlY, hlRadius);
    hlGrad.addColorStop(0, rgba(mixRgb(skyRgb, [255, 255, 255], isDark ? 0.32 : 0.14), hlAlpha));
    hlGrad.addColorStop(0.5, rgba(skyRgb, hlAlpha * 0.36));
    hlGrad.addColorStop(1, rgba(skyRgb, 0));
    ctx.fillStyle = hlGrad;
    ctx.fillRect(0, 0, totalW, totalH);

    // Crisp outer-edge directional bevel specular stroke
    ctx.strokeStyle = hlGrad;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    traceRoundedRect(ctx, 0.75, 0.75, totalW - 1.5, totalH - 1.5, Math.max(1, outerR - 0.75));
    ctx.stroke();

    // 2. Bottom interior windowsill catches warm bounce light in clear
    if (scene === "clear") {
      const bounceX = totalW * clamp(0.5 - sky.activeAz * 0.28, 0.16, 0.84);
      const bounceAlpha = (isDark ? 0.24 : 0.18) * clamp(sky.sunUp + sky.nightAmt * 0.45, 0.15, 1);
      const bg = ctx.createRadialGradient(bounceX, totalH, 2, bounceX, totalH, totalW * 0.36);
      bg.addColorStop(0, rgba(skyRgb, bounceAlpha));
      bg.addColorStop(0.58, rgba(skyRgb, bounceAlpha * 0.32));
      bg.addColorStop(1, rgba(skyRgb, 0));
      ctx.fillStyle = bg;
      ctx.fillRect(0, totalH - ringW - 6, totalW, ringW + 8);
    }

    // 3. Blue Hour lingering faint coral ember along far-right edge
    if (sky.blueHour > 0.04) {
      const coralAlpha = sky.blueHour * att * (isDark ? 0.34 : 0.26);
      const cg = ctx.createRadialGradient(
        totalW,
        totalH * 0.44,
        2,
        totalW,
        totalH * 0.44,
        totalH * 0.82,
      );
      cg.addColorStop(0, `rgba(244, 136, 98, ${coralAlpha.toFixed(4)})`);
      cg.addColorStop(0.55, `rgba(244, 136, 98, ${(coralAlpha * 0.32).toFixed(4)})`);
      cg.addColorStop(1, "rgba(244, 136, 98, 0)");
      ctx.fillStyle = cg;
      ctx.fillRect(totalW - ringW - 14, 0, ringW + 16, totalH);
    }

    // 4. Rain & Storm: wet pooled bottom-sill sheen + expanding shimmer ripples + full-bezel lightning flash
    if (scene === "rain" || scene === "storm") {
      const wetRgb = mixRgb(isDark ? [174, 212, 248] : [118, 168, 224], skyRgb, 0.36);
      const sillY = totalH - ringW * 0.48;
      const pool = ctx.createLinearGradient(0, sillY, totalW, sillY);
      pool.addColorStop(0, rgba(wetRgb, 0));
      pool.addColorStop(0.18, rgba(wetRgb, isDark ? 0.22 : 0.24));
      pool.addColorStop(0.75, rgba(wetRgb, isDark ? 0.3 : 0.32));
      pool.addColorStop(1, rgba(wetRgb, 0));
      ctx.fillStyle = pool;
      ctx.fillRect(0, totalH - ringW - 1, totalW, ringW + 2);

      // Expanding shimmer ripples where sliding drops reached the bottom sill
      for (const rp of this.sillRipples) {
        const t = clamp(rp.life / rp.maxLife, 0, 1);
        const rad = 4 + t * rp.maxR;
        const a = (1 - t) * (1 - t) * (isDark ? 0.56 : 0.48);
        const rg = ctx.createRadialGradient(
          rp.x,
          sillY,
          Math.max(0.5, rad * 0.55),
          rp.x,
          sillY,
          rad,
        );
        rg.addColorStop(0, rgba(wetRgb, 0));
        rg.addColorStop(0.7, rgba([232, 246, 255], a));
        rg.addColorStop(1, rgba(wetRgb, 0));
        ctx.fillStyle = rg;
        ctx.fillRect(rp.x - rad, totalH - ringW - 2, rad * 2, ringW + 4);
      }

      // Full-bezel electric flash during storm lightning
      if (scene === "storm" && this.lightning > 0.02) {
        ctx.fillStyle = `rgba(220, 238, 255, ${(this.lightning * (isDark ? 0.52 : 0.44)).toFixed(3)})`;
        ctx.fillRect(0, 0, totalW, totalH);
      }
    }

    ctx.restore();
  }

  /**
   * Plane 2B — Transparent Glass Surface (glassBackCanvas + glassMidCanvas, strictly below editor/toolbar).
   */
  renderGlassLayers(
    backCtx: CanvasRenderingContext2D,
    midCtx: CanvasRenderingContext2D,
    input: WindowPaneFrameInput,
  ): void {
    const { scene, sky, geom, reducedMotion, nowSec } = input;
    const { dpr, cardW: w, cardH: h, isDark, isCraft, topSafe } = geom;
    if (w <= 4 || h <= 4) return;

    backCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    midCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    midCtx.clearRect(0, 0, w, h);

    if (scene === "none") {
      backCtx.clearRect(0, 0, w, h);
      return;
    }

    const skyRgb = getSkyRgb(sky, isDark);
    const nextPlateKey = `${scene}|${w}|${h}|${dpr}|${isDark ? 1 : 0}|${isCraft ? 1 : 0}|${topSafe}`;
    const plateDirty = nextPlateKey !== this.plateKey;

    if (scene === "clear") {
      if (plateDirty) {
        backCtx.clearRect(0, 0, w, h);
        this.plateKey = nextPlateKey;
      }
      this.renderClearGlassMid(midCtx, sky, skyRgb, w, h, topSafe, isDark, reducedMotion, nowSec);
    } else if (scene === "fog") {
      if (plateDirty) {
        this.rebuildFogPlate(w, h, dpr, topSafe, isCraft);
        this.plateKey = nextPlateKey;
      }
      this.renderFogGlassBack(backCtx, sky, skyRgb, w, h, dpr, isDark);
      this.renderFogGlassMid(midCtx, skyRgb, w, h, topSafe, isDark, reducedMotion, nowSec);
    } else if (scene === "rain" || scene === "storm") {
      this.plateKey = nextPlateKey;
      this.renderRainMistBack(backCtx, skyRgb, w, h, topSafe, isDark, scene === "storm");
      this.renderRainDropsMid(midCtx, sky, skyRgb, w, h, topSafe, isDark, scene === "storm");
    } else if (scene === "snow") {
      if (plateDirty) {
        this.rebuildSnowFrostPlate(w, h, dpr, topSafe, isDark, isCraft);
        backCtx.clearRect(0, 0, w, h);
        backCtx.drawImage(this.snowPlateCanvas, 0, 0, w, h);
        this.plateKey = nextPlateKey;
      }
      this.renderSnowGlassMid(midCtx, sky, skyRgb, w, h, topSafe, isDark, reducedMotion);
    } else {
      // Preserved festive/holiday overlays (lunar / midautumn / sakura / autumn)
      if (plateDirty) {
        this.rebuildHolidayGlassPlate(scene, w, h, dpr, topSafe, isDark, isCraft);
        backCtx.clearRect(0, 0, w, h);
        backCtx.drawImage(this.holidayPlateCanvas, 0, 0, w, h);
        this.plateKey = nextPlateKey;
      }
      this.renderClearGlassMid(
        midCtx,
        sky,
        skyRgb,
        w,
        h,
        topSafe,
        isDark,
        reducedMotion,
        nowSec,
        0.5,
      );
    }
  }

  private renderClearGlassMid(
    ctx: CanvasRenderingContext2D,
    sky: SkyEvaluation,
    skyRgb: RgbTuple,
    w: number,
    h: number,
    topSafe: number,
    isDark: boolean,
    reducedMotion: boolean,
    nowSec: number,
    strength = 1,
  ): void {
    // 100% CRYSTAL CLEAR GLASS — ZERO tree shadows printed on glass!
    // (1) Silky low-iron specular diagonal glass reflection (5-stop bell curve 0 -> 0.45 -> 1.0 -> 0.42 -> 0)
    const maxSpecAlpha = (isDark ? 0.036 : 0.082) * (0.72 + 0.28 * sky.sunUp) * strength;
    const bandCenterX = w * (0.28 + sky.lightX * 0.44);
    const bandW = Math.min(138, Math.max(82, w * 0.2));
    const specRgb: RgbTuple = isDark
      ? [238, 246, 255]
      : mixRgb(skyRgb, [242, 198, 128], sky.sunUp * 0.35);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, topSafe, w, Math.max(1, h - topSafe));
    ctx.clip();
    ctx.translate(bandCenterX, topSafe);
    ctx.transform(1, 0, -0.42, 1, 0, 0);
    const sg = ctx.createLinearGradient(-bandW * 0.5, 0, bandW * 0.5, 0);
    sg.addColorStop(0, rgba(specRgb, 0));
    sg.addColorStop(0.26, rgba(specRgb, maxSpecAlpha * 0.45));
    sg.addColorStop(0.5, rgba(specRgb, maxSpecAlpha));
    sg.addColorStop(0.74, rgba(specRgb, maxSpecAlpha * 0.42));
    sg.addColorStop(1, rgba(specRgb, 0));
    ctx.fillStyle = sg;
    ctx.fillRect(-bandW * 0.5, 0, bandW, (h - topSafe) * 0.88);
    ctx.restore();

    // (2) Whisper-light corner glaze right at rimX = w * sky.lightX (upper 65% only)
    const rimX = w * sky.lightX;
    const glazeR = Math.min(w * 0.34, 210);
    const glazeMax =
      (isDark ? 0.095 : 0.165) *
      clamp(sky.sunUp + sky.nightAmt * 0.62 + sky.blueHour * 0.55, 0.35, 1) *
      strength;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, topSafe, w, Math.max(1, (h - topSafe) * 0.65));
    ctx.clip();
    const glaze = ctx.createRadialGradient(rimX, topSafe - 4, 2, rimX, topSafe + 4, glazeR);
    glaze.addColorStop(0, rgba(skyRgb, glazeMax));
    glaze.addColorStop(0.48, rgba(skyRgb, glazeMax * 0.34));
    glaze.addColorStop(1, rgba(skyRgb, 0));
    ctx.fillStyle = glaze;
    ctx.fillRect(0, topSafe, w, (h - topSafe) * 0.65);
    ctx.restore();

    // (3) Crisp 1.15px inner top-glass bevel glint centered on rimX
    const glintSpan = Math.min(w * 0.28, 175);
    const gx0 = Math.max(4, rimX - glintSpan);
    const gx1 = Math.min(w - 4, rimX + glintSpan);
    if (gx1 > gx0 + 4) {
      const bevelRgb = mixRgb(skyRgb, [255, 255, 255], isDark ? 0.45 : 0.25);
      const bg = ctx.createLinearGradient(gx0, topSafe + 0.8, gx1, topSafe + 0.8);
      bg.addColorStop(0, rgba(bevelRgb, 0));
      bg.addColorStop(0.5, rgba(bevelRgb, (isDark ? 0.28 : 0.32) * strength));
      bg.addColorStop(1, rgba(bevelRgb, 0));
      ctx.strokeStyle = bg;
      ctx.lineWidth = 1.15;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(gx0, topSafe + 0.8);
      ctx.lineTo(gx1, topSafe + 0.8);
      ctx.stroke();
    }

    // (4) At night (starVis > 0.35), 2 tiny subtle starlight glints near upper-right glass corner
    if (sky.starVis > 0.35 && strength > 0.6) {
      const nightVis = smoothstep(0.35, 0.85, sky.starVis);
      const starRgb: RgbTuple = isDark ? [226, 238, 255] : [114, 138, 206];
      const spots = [
        { x: w - 22, y: topSafe + 16, r: 0.95, ph: 0.4 },
        { x: w - 42, y: topSafe + 28, r: 0.75, ph: 2.3 },
      ];
      for (const s of spots) {
        if (s.y > h - 10) continue;
        const tw = reducedMotion ? 0.65 : 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(nowSec * 0.9 + s.ph));
        drawMicroStarGlint(ctx, s.x, s.y, s.r, starRgb, nightVis * tw * (isDark ? 0.22 : 0.18));
      }
    }
  }

  private rebuildFogPlate(
    w: number,
    h: number,
    dpr: number,
    topSafe: number,
    isCraft: boolean,
  ): void {
    const ctx = this.fogPlateCtx;
    if (!ctx) return;
    ensureBufferSize(this.fogPlateCanvas, w * dpr, h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, w, h);

    const strength = isCraft ? 0.78 : 1.0;

    // Silky milky vapor condensation hugging ONLY outer glass seals (asymmetric right + bottom-left)
    const seals: ReadonlyArray<readonly [number, number, number, number]> = [
      [w + 8, topSafe + 8, Math.min(230, w * 0.34), 0.34],
      [w + 6, h - 6, Math.min(185, w * 0.28), 0.28],
      [-6, h - 4, Math.min(148, w * 0.22), 0.22],
      [w * 0.86, topSafe - 8, 120, 0.14],
    ];
    for (const [cx, cy, rad, peak] of seals) {
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
      g.addColorStop(0, `rgba(255,255,255,${(peak * strength).toFixed(3)})`);
      g.addColorStop(0.52, `rgba(255,255,255,${(peak * 0.38 * strength).toFixed(3)})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, topSafe, w, Math.max(1, h - topSafe));
    }

    // 180 ultra-soft low-contrast milky vapor bloom motes (r = 1.6-5px, radial gradient — intentionally silky!)
    const rnd = mulberry32(454801);
    for (let i = 0; i < 180; i += 1) {
      const onRight = rnd() < 0.72;
      const mx = onRight
        ? w * (0.68 + Math.pow(rnd(), 0.75) * 0.32)
        : w * (Math.pow(rnd(), 1.5) * 0.2);
      const my = onRight
        ? topSafe + rnd() * Math.max(12, h - topSafe)
        : topSafe + (0.42 + rnd() * 0.58) * Math.max(12, h - topSafe);
      const r = 1.6 + rnd() * 3.4;
      const peak = (0.042 + rnd() * 0.068) * strength;
      const mg = ctx.createRadialGradient(mx, my, 0, mx, my, r);
      mg.addColorStop(0, `rgba(255,255,255,${peak.toFixed(4)})`);
      mg.addColorStop(0.55, `rgba(255,255,255,${(peak * 0.42).toFixed(4)})`);
      mg.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Warm indoor clear center pocket protecting typing area!
    ctx.globalCompositeOperation = "destination-out";
    const cx = w * 0.44;
    const cy = topSafe + (h - topSafe) * 0.48;
    const rx = Math.max(60, w * 0.38);
    const ry = Math.max(24, (h - topSafe) * 0.46);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const pocket = ctx.createRadialGradient(0, 0, rx * 0.42, 0, 0, rx);
    pocket.addColorStop(0, "rgba(0,0,0,1)");
    pocket.addColorStop(0.68, "rgba(0,0,0,0.86)");
    pocket.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = pocket;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.globalCompositeOperation = "source-over";
  }

  private renderFogGlassBack(
    backCtx: CanvasRenderingContext2D,
    sky: SkyEvaluation,
    skyRgb: RgbTuple,
    w: number,
    h: number,
    dpr: number,
    isDark: boolean,
  ): void {
    const tCtx = this.fogTintCtx;
    if (!tCtx) return;
    ensureBufferSize(this.fogTintScratch, w * dpr, h * dpr);
    tCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tCtx.globalCompositeOperation = "source-over";
    tCtx.clearRect(0, 0, w, h);
    tCtx.drawImage(this.fogPlateCanvas, 0, 0, w, h);

    // Dynamically tint neutral white alpha plate via source-in directional gradient to match 24h sky
    tCtx.globalCompositeOperation = "source-in";
    const neutral: RgbTuple = isDark ? [204, 216, 232] : [148, 170, 198];
    const litTint = mixRgb(neutral, skyRgb, isDark ? 0.56 : 0.34);
    const shadeTint = mixRgb(neutral, skyRgb, 0.18);
    const rimX = w * sky.lightX;
    const grad = tCtx.createLinearGradient(rimX, 0, w - rimX, h);
    grad.addColorStop(0, rgba(litTint, isDark ? 0.72 : 0.88));
    grad.addColorStop(1, rgba(shadeTint, isDark ? 0.56 : 0.76));
    tCtx.fillStyle = grad;
    tCtx.fillRect(0, 0, w, h);
    tCtx.globalCompositeOperation = "source-over";

    backCtx.clearRect(0, 0, w, h);
    backCtx.drawImage(this.fogTintScratch, 0, 0, w, h);
  }

  private renderFogGlassMid(
    ctx: CanvasRenderingContext2D,
    skyRgb: RgbTuple,
    w: number,
    h: number,
    topSafe: number,
    isDark: boolean,
    reducedMotion: boolean,
    nowSec: number,
  ): void {
    // 4 slowly breathing seal vapor clouds tinted by 24h sky
    const neutral: RgbTuple = isDark ? [208, 220, 236] : [152, 174, 202];
    const tint = mixRgb(neutral, skyRgb, isDark ? 0.45 : 0.28);
    const t = reducedMotion ? 2 : nowSec;
    const clouds = [
      {
        cx: w - 18,
        cy: topSafe + 18,
        rx: 112,
        ry: 48,
        ph: 0.0,
        sp: 0.34,
        a: isDark ? 0.095 : 0.2,
      },
      { cx: w - 12, cy: h - 14, rx: 94, ry: 42, ph: 1.7, sp: 0.28, a: isDark ? 0.078 : 0.17 },
      { cx: 14, cy: h - 10, rx: 86, ry: 38, ph: 3.1, sp: 0.31, a: isDark ? 0.068 : 0.14 },
      {
        cx: w * 0.84,
        cy: topSafe + (h - topSafe) * 0.52,
        rx: 74,
        ry: 44,
        ph: 4.5,
        sp: 0.25,
        a: isDark ? 0.062 : 0.13,
      },
    ];
    for (const c of clouds) {
      const breath = 0.72 + 0.28 * Math.sin(t * c.sp + c.ph);
      const dx = Math.sin(t * c.sp * 0.7 + c.ph) * 6;
      const dy = Math.cos(t * c.sp * 0.6 + c.ph) * 4;
      const cx = c.cx + dx;
      const cy = c.cy + dy;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, c.ry / c.rx);
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, c.rx);
      g.addColorStop(0, rgba(tint, c.a * breath));
      g.addColorStop(0.55, rgba(tint, c.a * breath * 0.36));
      g.addColorStop(1, rgba(tint, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, c.rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private renderRainMistBack(
    backCtx: CanvasRenderingContext2D,
    skyRgb: RgbTuple,
    w: number,
    h: number,
    topSafe: number,
    isDark: boolean,
    isStorm: boolean,
  ): void {
    backCtx.clearRect(0, 0, w, h);

    // 1. Upload wipeable mistGrid (160x48) into tiny offscreen ImageData & draw scaled smoothly
    const mCtx = this.mistImgCtx;
    if (mCtx) {
      if (!this.mistImgData) {
        this.mistImgData = mCtx.createImageData(MIST_COLS, MIST_ROWS);
      }
      const data = this.mistImgData.data;
      const mistRgb = mixRgb(
        isDark ? [152, 192, 236] : [118, 160, 210],
        skyRgb,
        isDark ? 0.28 : 0.2,
      );
      const maxAlpha = (isDark ? 36 : 62) * (isStorm ? 1.18 : 1.0);
      for (let i = 0; i < MIST_CELLS; i += 1) {
        const p = i * 4;
        data[p] = mistRgb[0];
        data[p + 1] = mistRgb[1];
        data[p + 2] = mistRgb[2];
        data[p + 3] = Math.round(clamp(this.mistGrid[i]!, 0, 1) * maxAlpha);
      }
      mCtx.putImageData(this.mistImgData, 0, 0);
      backCtx.save();
      backCtx.imageSmoothingEnabled = true;
      backCtx.drawImage(this.mistImgCanvas, 0, topSafe, w, Math.max(1, h - topSafe));
      backCtx.restore();
    }

    // 2. 480 fine micro-specks masked by mistGrid (disappear cleanly inside wiped tracks!)
    const speckRgb = mixRgb(
      isDark ? [208, 232, 255] : [96, 140, 196],
      skyRgb,
      isDark ? 0.24 : 0.18,
    );
    const activeH = Math.max(1, h - topSafe);
    for (const sp of this.mistSpecks) {
      const col = Math.min(MIST_COLS - 1, Math.max(0, Math.floor(sp.u * MIST_COLS)));
      const row = Math.min(MIST_ROWS - 1, Math.max(0, Math.floor(sp.v * MIST_ROWS)));
      const mask = this.mistGrid[row * MIST_COLS + col]!;
      if (mask < 0.08) continue;
      const a = sp.alpha * mask * (isDark ? 0.34 : 0.5);
      backCtx.fillStyle = rgba(speckRgb, a);
      backCtx.beginPath();
      backCtx.arc(sp.u * w, topSafe + sp.v * activeH, sp.r, 0, Math.PI * 2);
      backCtx.fill();
    }
  }

  private renderRainDropsMid(
    ctx: CanvasRenderingContext2D,
    sky: SkyEvaluation,
    skyRgb: RgbTuple,
    w: number,
    h: number,
    topSafe: number,
    isDark: boolean,
    isStorm: boolean,
  ): void {
    const lightningBoost = isStorm ? this.lightning : 0;
    const causticRgb =
      lightningBoost > 0.1
        ? mixRgb(skyRgb, [224, 242, 255], clamp(lightningBoost * 0.85, 0, 1))
        : mixRgb(skyRgb, isDark ? [220, 238, 255] : [255, 255, 255], 0.18);

    const drawSingleDrop = (x: number, y: number, r: number, stretch: number) => {
      if (y < topSafe - 2 || y > h + 2) return;

      // 1. Subtle drop bottom shadow grounding the water bead on glass
      ctx.save();
      ctx.fillStyle = isDark ? "rgba(2, 6, 14, 0.24)" : "rgba(38, 56, 86, 0.14)";
      ctx.beginPath();
      ctx.ellipse(
        x,
        y + r * (0.72 + stretch * 0.12),
        r * 0.88,
        Math.max(0.45, r * 0.34),
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.restore();

      // 2. Clipped internal convex-lens refraction body + lower caustic crescent tinted by 24h sky
      ctx.save();
      traceSessileDropPath(ctx, x, y, r, stretch);
      ctx.clip();

      const body = ctx.createLinearGradient(x, y - r * 1.1, x, y + r * 1.05);
      if (isDark) {
        body.addColorStop(0, "rgba(18, 28, 46, 0.32)");
        body.addColorStop(0.55, rgba(causticRgb, 0.14 + lightningBoost * 0.24));
        body.addColorStop(1, rgba(causticRgb, 0.44 + lightningBoost * 0.4));
      } else {
        body.addColorStop(0, "rgba(74, 102, 142, 0.20)");
        body.addColorStop(0.52, rgba([255, 255, 255], 0.34 + lightningBoost * 0.24));
        body.addColorStop(1, rgba(causticRgb, 0.56 + lightningBoost * 0.34));
      }
      ctx.fillStyle = body;
      ctx.fillRect(x - r * 1.4, y - r * 1.8, r * 2.8, r * 3.4);

      // Lower convex-lens caustic crescent hugging bottom meniscus
      const caustic = ctx.createRadialGradient(
        x + (sky.lightX - 0.5) * r * 0.35,
        y + r * 0.64,
        0.1,
        x,
        y + r * 0.52,
        r * 0.92,
      );
      caustic.addColorStop(
        0,
        rgba(
          mixRgb(causticRgb, [255, 255, 255], 0.48),
          (isDark ? 0.68 : 0.78) + lightningBoost * 0.25,
        ),
      );
      caustic.addColorStop(0.6, rgba(causticRgb, (isDark ? 0.22 : 0.28) + lightningBoost * 0.2));
      caustic.addColorStop(1, rgba(causticRgb, 0));
      ctx.fillStyle = caustic;
      ctx.fillRect(x - r * 1.2, y - r * 0.2, r * 2.4, r * 1.6);
      ctx.restore();

      // 3. Delicate glass meniscus rim
      traceSessileDropPath(ctx, x, y, r, stretch);
      ctx.strokeStyle = isDark
        ? rgba(mixRgb([186, 220, 252], causticRgb, 0.4), 0.32 + lightningBoost * 0.3)
        : rgba(mixRgb([108, 144, 190], causticRgb, 0.3), 0.34 + lightningBoost * 0.22);
      ctx.lineWidth = 0.55;
      ctx.stroke();

      // 4. Directional specular dot shifting cleanly with sky.lightX
      const specX = x + (sky.lightX - 0.5) * r * 0.72;
      const specY = y - r * 0.36;
      ctx.fillStyle = `rgba(255, 255, 255, ${(isDark ? 0.78 : 0.88).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(specX, specY, Math.max(0.42, r * 0.26), 0, Math.PI * 2);
      ctx.fill();
    };

    // Draw top-rim swelling hangers
    for (const hgr of this.rimHangers) {
      drawSingleDrop(
        hgr.u * w,
        topSafe + hgr.r * 0.72,
        hgr.r,
        clamp((hgr.r / hgr.stickR) * 0.35, 0, 0.4),
      );
    }

    // Draw glass sessile & sliding drops
    for (const d of this.drops) {
      if (d.dead) continue;
      const stretch = d.sliding ? clamp(0.28 + d.vy * 0.008, 0.25, 0.85) : 0.08;
      drawSingleDrop(d.x, d.y, d.r, stretch);
    }
  }

  private rebuildSnowFrostPlate(
    w: number,
    h: number,
    dpr: number,
    topSafe: number,
    isDark: boolean,
    isCraft: boolean,
  ): void {
    const ctx = this.snowPlateCtx;
    if (!ctx) return;
    ensureBufferSize(this.snowPlateCanvas, w * dpr, h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, w, h);

    const strength = isCraft ? 0.78 : 1.0;
    const hazeRgb: RgbTuple = isDark ? [176, 214, 252] : [142, 182, 228];
    const rimeRgb: RgbTuple = isDark ? [220, 238, 255] : [98, 142, 200];
    const needleRgb: RgbTuple = isDark ? [204, 232, 255] : [90, 138, 198];

    // 1. Asymmetric mineral frost haze: right (~28%) + top-right + bottom-left (~14%)
    const zones: ReadonlyArray<readonly [number, number, number, number]> = [
      [w - 2, topSafe + 4, Math.min(205, w * 0.28), isDark ? 0.16 : 0.32],
      [w - 4, h - 4, Math.min(130, w * 0.2), isDark ? 0.11 : 0.22],
      [4, h - 4, Math.min(96, w * 0.14), isDark ? 0.085 : 0.17],
    ];
    for (const [cx, cy, rad, peak] of zones) {
      const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
      g.addColorStop(0, rgba(hazeRgb, peak * strength));
      g.addColorStop(0.5, rgba(hazeRgb, peak * 0.36 * strength));
      g.addColorStop(1, rgba(hazeRgb, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, topSafe, w, Math.max(1, h - topSafe));
    }

    // 2. 680 crisp sub-pixel crystalline rime dust grains (0.38-1.16px)
    const rnd = mulberry32(isCraft ? 90421 : 42089);
    const activeH = Math.max(12, h - topSafe);
    for (let i = 0; i < 680; i += 1) {
      const cluster = rnd();
      let gx: number;
      let gy: number;
      let distNorm: number;
      if (cluster < 0.56) {
        // Right edge (~28%) biased toward upper-right
        const d = Math.pow(rnd(), 1.55);
        gx = w - 1 - d * (w * 0.28);
        gy = topSafe + Math.pow(rnd(), 0.82) * activeH;
        distNorm = d;
      } else if (cluster < 0.8) {
        // Top-right dense crystal shoulder
        const d = Math.pow(rnd(), 1.45);
        gx = w - 2 - d * Math.min(195, w * 0.28);
        gy = topSafe + 1 + Math.pow(rnd(), 1.5) * Math.min(activeH, 62);
        distNorm = d;
      } else {
        // Bottom-left (~14%) subtle mineral dust
        const d = Math.pow(rnd(), 1.5);
        gx = 1 + d * (w * 0.14);
        gy = h - 1 - Math.pow(rnd(), 1.35) * Math.min(activeH * 0.72, 64);
        distNorm = d;
      }
      const r = 0.38 + rnd() * 0.78;
      const alpha = (1 - distNorm * 0.84) * (0.14 + rnd() * 0.42) * strength;
      ctx.fillStyle = rgba(rimeRgb, alpha);
      ctx.beginPath();
      ctx.arc(gx, gy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Razor-thin 0.42-0.62px irregular 60-degree branching hairline frost needles
    const frostLayer = document.createElement("canvas");
    frostLayer.width = this.snowPlateCanvas.width;
    frostLayer.height = this.snowPlateCanvas.height;
    const fCtx = frostLayer.getContext("2d");
    if (fCtx) {
      fCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const needleScale = isDark ? 0.86 : 1.0;

      // Top-right & right edge hairline crystals
      const needles = [
        { x: w - 1, y: topSafe + 2, a: Math.PI * 0.78, l: 58, d: 3, lw: 0.62, al: 0.54 },
        { x: w - 16, y: topSafe + 1, a: Math.PI * 0.64, l: 48, d: 3, lw: 0.56, al: 0.48 },
        { x: w - 1, y: topSafe + 18, a: Math.PI * 0.92, l: 46, d: 3, lw: 0.54, al: 0.46 },
        { x: w - 42, y: topSafe + 1, a: Math.PI * 0.56, l: 34, d: 2, lw: 0.48, al: 0.38 },
        { x: w - 1, y: topSafe + 42, a: Math.PI * 1.02, l: 34, d: 2, lw: 0.46, al: 0.36 },
        { x: w - 74, y: topSafe + 1, a: Math.PI * 0.52, l: 26, d: 2, lw: 0.44, al: 0.28 },
        { x: w - 2, y: h - 4, a: -Math.PI * 0.78, l: 36, d: 3, lw: 0.52, al: 0.42 },
        { x: w - 20, y: h - 1, a: -Math.PI * 0.62, l: 26, d: 2, lw: 0.44, al: 0.3 },
        // Bottom-left (~14%) crystal echoes
        { x: 1, y: h - 4, a: -Math.PI * 0.22, l: 34, d: 3, lw: 0.52, al: 0.38 },
        { x: 18, y: h - 1, a: -Math.PI * 0.38, l: 24, d: 2, lw: 0.44, al: 0.28 },
      ];
      for (const n of needles) {
        drawHexFrostNeedle(
          fCtx,
          n.x,
          n.y,
          n.a,
          n.l * strength,
          n.d,
          clamp(n.lw, 0.42, 0.62),
          n.al * strength * needleScale,
          rnd,
          needleRgb,
        );
      }

      // Soft corner radial mask so crystal tips dissolve seamlessly into clean typing glass
      fCtx.globalCompositeOperation = "destination-in";
      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = this.snowPlateCanvas.width;
      maskCanvas.height = this.snowPlateCanvas.height;
      const mCtx = maskCanvas.getContext("2d");
      if (mCtx) {
        mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (const [cx, cy, rIn, rOut, pk] of [
          [w - 2, topSafe + 4, 16, Math.min(185, w * 0.28), 1],
          [w - 2, h - 4, 10, Math.min(108, w * 0.18), 0.86],
          [2, h - 4, 8, Math.min(82, w * 0.14), 0.8],
        ] as const) {
          const mg = mCtx.createRadialGradient(cx, cy, rIn, cx, cy, rOut);
          mg.addColorStop(0, `rgba(0,0,0,${pk})`);
          mg.addColorStop(0.58, `rgba(0,0,0,${(pk * 0.56).toFixed(2)})`);
          mg.addColorStop(1, "rgba(0,0,0,0)");
          mCtx.fillStyle = mg;
          mCtx.fillRect(0, 0, w, h);
        }
        fCtx.drawImage(maskCanvas, 0, 0, w, h);
      }
      ctx.drawImage(frostLayer, 0, 0, w, h);
    }
  }

  private renderSnowGlassMid(
    ctx: CanvasRenderingContext2D,
    sky: SkyEvaluation,
    skyRgb: RgbTuple,
    w: number,
    h: number,
    topSafe: number,
    isDark: boolean,
    reducedMotion: boolean,
  ): void {
    // Subtle time-of-day grazing sheen at lightX
    const rimX = w * sky.lightX;
    const sheenR = Math.min(w * 0.3, 180);
    const sheen = ctx.createRadialGradient(rimX, topSafe + 2, 2, rimX, topSafe + 6, sheenR);
    const sheenA = (isDark ? 0.07 : 0.09) * clamp(sky.sunUp + sky.nightAmt * 0.55, 0.3, 1);
    sheen.addColorStop(0, rgba(skyRgb, sheenA));
    sheen.addColorStop(0.55, rgba(skyRgb, sheenA * 0.32));
    sheen.addColorStop(1, rgba(skyRgb, 0));
    ctx.fillStyle = sheen;
    ctx.fillRect(0, topSafe, w, Math.max(1, (h - topSafe) * 0.65));

    // 1-3 brief melting thaw glints on upper-right glass
    const glintRgb = mixRgb([238, 248, 255], skyRgb, 0.32);
    const activeH = Math.max(12, h - topSafe);
    if (reducedMotion) {
      drawMicroStarGlint(
        ctx,
        w * 0.88,
        topSafe + activeH * 0.24,
        0.95,
        glintRgb,
        isDark ? 0.28 : 0.24,
      );
    } else {
      for (const tg of this.thawGlints) {
        const p = clamp(tg.life / tg.maxLife, 0, 1);
        const env = Math.sin(p * Math.PI);
        const gx = tg.xFrac * w;
        const gy = topSafe + tg.yFrac * activeH;
        drawMicroStarGlint(ctx, gx, gy, tg.r, glintRgb, env * (isDark ? 0.38 : 0.32));
      }
    }
  }

  private rebuildHolidayGlassPlate(
    scene: AtmosphereScene,
    w: number,
    h: number,
    dpr: number,
    topSafe: number,
    isDark: boolean,
    isCraft: boolean,
  ): void {
    const ctx = this.holidayPlateCtx;
    if (!ctx) return;
    ensureBufferSize(this.holidayPlateCanvas, w * dpr, h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const strength = isCraft ? 0.72 : 1.0;
    const rad = Math.min(190, w * 0.29);
    const g = ctx.createRadialGradient(w - 6, topSafe + 6, 2, w - 18, topSafe + 16, rad);

    if (scene === "lunar") {
      g.addColorStop(0, isDark ? "rgba(235, 92, 78, 0.13)" : "rgba(248, 174, 158, 0.20)");
      g.addColorStop(0.45, isDark ? "rgba(245, 184, 88, 0.06)" : "rgba(253, 224, 148, 0.12)");
      g.addColorStop(1, "rgba(245, 158, 11, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, topSafe, w, Math.max(1, h - topSafe));

      // Delicate gold-leaf micro-flecks (洒金)
      const rnd = mulberry32(20260217);
      const goldRgb = isDark ? "252, 214, 132" : "206, 142, 46";
      const fleckCount = isCraft ? 22 : 34;
      for (let i = 0; i < fleckCount; i += 1) {
        const dist = Math.pow(rnd(), 1.7) * 94;
        const theta = Math.PI * 0.5 + rnd() * (Math.PI * 0.5);
        const fx = w - 4 + Math.cos(theta) * dist * 1.15;
        const fy = topSafe + 4 + Math.sin(theta) * dist * 0.85;
        if (fx < w * 0.72 || fx > w - 2 || fy < topSafe + 2 || fy > h - 6) continue;
        const fade = Math.max(0, 1 - dist / 94);
        const alpha = fade * (0.14 + rnd() * 0.34) * strength;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(rnd() * Math.PI);
        ctx.fillStyle = `rgba(${goldRgb}, ${alpha.toFixed(3)})`;
        ctx.fillRect(
          -(0.7 + rnd() * 1.4) * 0.5,
          -(0.55 + rnd() * 0.9) * 0.5,
          0.7 + rnd() * 1.4,
          0.55 + rnd() * 0.9,
        );
        ctx.restore();
      }
    } else if (scene === "midautumn") {
      g.addColorStop(0, isDark ? "rgba(253, 224, 155, 0.15)" : "rgba(246, 206, 126, 0.22)");
      g.addColorStop(0.48, isDark ? "rgba(217, 178, 108, 0.05)" : "rgba(253, 228, 168, 0.08)");
      g.addColorStop(1, "rgba(253, 224, 155, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, topSafe, w, Math.max(1, h - topSafe));
    } else if (scene === "sakura") {
      g.addColorStop(0, isDark ? "rgba(244, 142, 192, 0.11)" : "rgba(251, 207, 232, 0.24)");
      g.addColorStop(0.52, isDark ? "rgba(244, 142, 192, 0.035)" : "rgba(252, 231, 243, 0.08)");
      g.addColorStop(1, "rgba(251, 207, 232, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, topSafe, w, Math.max(1, h - topSafe));
    } else if (scene === "autumn") {
      g.addColorStop(0, isDark ? "rgba(245, 168, 42, 0.12)" : "rgba(253, 224, 132, 0.24)");
      g.addColorStop(0.52, isDark ? "rgba(217, 134, 24, 0.035)" : "rgba(254, 243, 199, 0.08)");
      g.addColorStop(1, "rgba(253, 230, 138, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, topSafe, w, Math.max(1, h - topSafe));
    }
  }

  /**
   * Plane 3 — Indoor Floor / Desk Projection (behind composer bezel, extending below composer).
   */
  renderFloor(ctx: CanvasRenderingContext2D, input: WindowPaneFrameInput): void {
    const { scene, sky, geom, isFocused, reducedMotion, nowSec } = input;
    const { dpr, floorW, floorH, floorWinL, floorWinW, floorWinBot, floorContainerBottom, isDark } =
      geom;
    if (floorW <= 8 || floorH <= 8) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, floorW, floorH);
    if (scene === "none") return;

    const metrics = computeFloorProjectionMetrics({
      winL: floorWinL,
      winW: floorWinW,
      winBot: floorWinBot,
      containerBottom: floorContainerBottom,
      sky,
    });
    const skyRgb = getSkyRgb(sky, isDark);
    const featherEnd = Math.min(floorH - 1, metrics.floorTop + metrics.availH);
    const featherStart = Math.max(
      metrics.floorTop + 8,
      featherEnd - Math.max(18, metrics.availH * 0.28),
    );

    // Helper: vertically feather an offscreen buffer strictly before container bottom (zero hard clip!)
    const featherBufferBottom = (bufCtx: CanvasRenderingContext2D) => {
      bufCtx.save();
      bufCtx.globalCompositeOperation = "destination-in";
      const vg = bufCtx.createLinearGradient(0, metrics.floorTop, 0, featherEnd);
      const stopStart = clamp(
        (featherStart - metrics.floorTop) / Math.max(1, featherEnd - metrics.floorTop),
        0.2,
        0.85,
      );
      vg.addColorStop(0, "rgba(0,0,0,1)");
      vg.addColorStop(stopStart, "rgba(0,0,0,1)");
      vg.addColorStop(1, "rgba(0,0,0,0)");
      bufCtx.fillStyle = vg;
      bufCtx.fillRect(0, 0, floorW, floorH);
      bufCtx.restore();
    };

    // 1. Dark-mode figure-ground grounding: soft vertically feathered radial ellipse around projectUV(0.5, 0.54)
    //    NO fillRect(0, floorTop, ...) clipping -> ZERO horizontal seam!
    if (isDark) {
      const [ambX, ambY] = projectFloorUV(metrics, 0.5, 0.54);
      const ambRx = metrics.winW * 0.62;
      const ambRy = Math.max(46, metrics.projH * 0.68);
      const ambPeak =
        scene === "snow"
          ? 0.085
          : scene === "clear"
            ? 0.062 * clamp(sky.sunUp + sky.nightAmt * 0.55 + sky.blueHour * 0.5, 0.35, 1)
            : 0.048;
      ctx.save();
      ctx.translate(ambX, ambY);
      ctx.scale(1, ambRy / ambRx);
      const ag = ctx.createRadialGradient(0, 0, 4, 0, 0, ambRx);
      ag.addColorStop(0, rgba(mixRgb(skyRgb, [226, 234, 246], 0.35), ambPeak));
      ag.addColorStop(0.55, rgba(skyRgb, ambPeak * 0.36));
      ag.addColorStop(1, rgba(skyRgb, 0));
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.arc(0, 0, ambRx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 2. Hollow 3D Rounded Window-Frame Cast Shadow (OUTER \ INNER via evenodd)
    const isLightningSnap = scene === "storm" && this.lightning > 0.05;
    const isClearOrHoliday =
      scene === "clear" ||
      scene === "sakura" ||
      scene === "autumn" ||
      scene === "lunar" ||
      scene === "midautumn";

    const floorOuterUv = computeFloorOuterUv(metrics.winW, geom.cardRadius + geom.bezelOut);

    const sCtx = this.floorShadowCtx;
    if (sCtx) {
      ensureBufferSize(this.floorShadowBuf, floorW * dpr, floorH * dpr);
      sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sCtx.globalCompositeOperation = "source-over";
      sCtx.clearRect(0, 0, floorW, floorH);

      const blurBase = isLightningSnap
        ? 2.2
        : scene === "fog"
          ? 9.0
          : scene === "snow"
            ? 8.0
            : scene === "rain" || scene === "storm"
              ? 7.5
              : 2.6 + (1 - sky.noonAmt) * 2.1 + sky.goldenAmt * 1.6 + sky.nightAmt * 1.7;

      const darkShadowAlpha = isLightningSnap
        ? 0.62
        : isClearOrHoliday
          ? lerp(0.36, 0.54, clamp(sky.sunUp + sky.nightAmt * 0.45, 0, 1))
          : scene === "fog"
            ? 0.28
            : 0.34;
      const lightShadowAlpha = isLightningSnap
        ? 0.26
        : isClearOrHoliday
          ? lerp(0.14, 0.2, sky.sunUp)
          : scene === "fog"
            ? 0.1
            : 0.12;
      const frameColor: RgbTuple = isDark
        ? [2, 3, 6]
        : isLightningSnap
          ? [34, 48, 86]
          : [32, 40, 64];
      const baseAlpha = isDark ? darkShadowAlpha : lightShadowAlpha;

      // Pass 1: Soft far penumbra fading gently with distance
      sCtx.save();
      sCtx.filter = `blur(${(blurBase * (isClearOrHoliday ? 1.45 : 1.0)).toFixed(2)}px)`;
      const farGrad = sCtx.createLinearGradient(
        0,
        metrics.floorTop,
        0,
        metrics.floorTop + metrics.projH,
      );
      farGrad.addColorStop(0, rgba(frameColor, baseAlpha * 0.92));
      farGrad.addColorStop(0.62, rgba(frameColor, baseAlpha * 0.56));
      farGrad.addColorStop(1, rgba(frameColor, baseAlpha * 0.14));
      sCtx.fillStyle = farGrad;
      sCtx.beginPath();
      traceProjectedRoundedRect(sCtx, floorOuterUv, metrics, false);
      traceProjectedRoundedRect(sCtx, FLOOR_INNER_UV, metrics, true);
      sCtx.fill("evenodd");
      sCtx.restore();

      // Pass 2: Crisper near-sill contact shadow strictly over top 36% of projH
      const nearEnd = metrics.floorTop + metrics.projH * 0.36;
      sCtx.save();
      sCtx.filter = `blur(${Math.max(1.8, blurBase * 0.58).toFixed(2)}px)`;
      const nearGrad = sCtx.createLinearGradient(0, metrics.floorTop, 0, nearEnd);
      nearGrad.addColorStop(0, rgba(frameColor, baseAlpha * 0.96));
      nearGrad.addColorStop(0.68, rgba(frameColor, baseAlpha * 0.42));
      nearGrad.addColorStop(1, rgba(frameColor, 0));
      sCtx.fillStyle = nearGrad;
      sCtx.beginPath();
      traceProjectedRoundedRect(sCtx, floorOuterUv, metrics, false);
      traceProjectedRoundedRect(sCtx, FLOOR_INNER_UV, metrics, true);
      sCtx.fill("evenodd");
      sCtx.restore();

      featherBufferBottom(sCtx);
      ctx.drawImage(this.floorShadowBuf, 0, 0, floorW, floorH);
    }

    // 3. Transmitted Glass Light Pool & Weather Floor Optics
    const lCtx = this.floorLightCtx;
    if (lCtx) {
      ensureBufferSize(this.floorLightBuf, floorW * dpr, floorH * dpr);
      lCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lCtx.globalCompositeOperation = "source-over";
      lCtx.clearRect(0, 0, floorW, floorH);

      if (
        scene === "clear" ||
        scene === "sakura" ||
        scene === "autumn" ||
        scene === "midautumn" ||
        scene === "lunar"
      ) {
        const poolRgb =
          scene === "lunar"
            ? mixRgb(skyRgb, [248, 184, 96], 0.45)
            : scene === "midautumn"
              ? mixRgb(skyRgb, [252, 224, 156], 0.42)
              : skyRgb;

        // Bright warm sunlit (day) or cool silver-indigo moonlit (night) pool strictly inside INNER
        lCtx.save();
        lCtx.beginPath();
        traceProjectedRoundedRect(lCtx, FLOOR_INNER_UV, metrics, false);
        lCtx.clip();

        const [litX, litY] = projectFloorUV(metrics, clamp(sky.lightX, 0.14, 0.86), 0.18);
        const [farX, farY] = projectFloorUV(metrics, 1 - clamp(sky.lightX, 0.14, 0.86), 0.96);
        const dayPeak = isDark ? 0.24 + sky.goldenAmt * 0.08 : 0.35 + sky.goldenAmt * 0.09;
        const nightPeak = isDark ? 0.15 : 0.14;
        const peakAlpha = lerp(nightPeak, dayPeak, clamp(sky.sunUp + sky.blueHour * 0.32, 0, 1));

        const lg = lCtx.createLinearGradient(litX, litY, farX, farY);
        lg.addColorStop(0, rgba(mixRgb(poolRgb, [255, 255, 255], isDark ? 0.18 : 0.22), peakAlpha));
        lg.addColorStop(0.58, rgba(poolRgb, peakAlpha * 0.62));
        lg.addColorStop(1, rgba(poolRgb, peakAlpha * 0.18));
        lCtx.fillStyle = lg;
        lCtx.fillRect(0, 0, floorW, floorH);
        lCtx.restore();

        // Whisper-delicate corner sprig shadow (~78-82% of pool stays pure serene unbroken light!)
        if (scene === "clear" || scene === "sakura" || scene === "autumn") {
          const spCtx = this.sprigCtx;
          if (spCtx) {
            ensureBufferSize(this.sprigBuf, floorW * dpr, floorH * dpr);
            spCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            spCtx.globalCompositeOperation = "source-over";
            spCtx.clearRect(0, 0, floorW, floorH);

            const sprigBlur = 1.15 + (1 - sky.noonAmt) * 0.55 + sky.goldenAmt * 0.85;
            const sway = reducedMotion ? 0 : Math.sin(nowSec * 0.62) * 0.024;
            const leftWeight = 1 - smoothstep(0.34, 0.52, sky.lightX);
            const rightWeight = smoothstep(0.36, 0.54, sky.lightX);

            spCtx.save();
            spCtx.beginPath();
            traceProjectedRoundedRect(spCtx, FLOOR_INNER_UV, metrics, false);
            spCtx.clip();
            spCtx.filter = `blur(${sprigBlur.toFixed(2)}px)`;

            if (rightWeight > 0.02) {
              this.drawRightCornerSprig(spCtx, metrics, rightWeight, sway);
            }
            if (leftWeight > 0.02) {
              this.drawLeftCornerSprig(spCtx, metrics, leftWeight, sway);
            }
            spCtx.restore();

            // Cut sprig from floorLightBuf using destination-out
            const shadowCut = lerp(0.38, 0.54 + sky.noonAmt * 0.06, clamp(sky.sunUp * 1.35, 0, 1));
            lCtx.save();
            lCtx.globalCompositeOperation = "destination-out";
            lCtx.globalAlpha = shadowCut;
            lCtx.drawImage(this.sprigBuf, 0, 0, floorW, floorH);
            lCtx.restore();

            featherBufferBottom(lCtx);
            ctx.drawImage(this.floorLightBuf, 0, 0, floorW, floorH);

            // In Light Mode, also render subtle matching cool-slate sprig shadow clipped to INNER
            if (!isDark) {
              spCtx.save();
              spCtx.globalCompositeOperation = "source-in";
              spCtx.fillStyle = `rgba(36, 44, 70, ${lerp(0.105, 0.165, sky.sunUp).toFixed(4)})`;
              spCtx.fillRect(0, 0, floorW, floorH);
              spCtx.restore();
              featherBufferBottom(spCtx);
              ctx.drawImage(this.sprigBuf, 0, 0, floorW, floorH);
            }
          }
        } else {
          featherBufferBottom(lCtx);
          ctx.drawImage(this.floorLightBuf, 0, 0, floorW, floorH);
        }
      } else if (scene === "fog") {
        // Feathered elliptical diffused milky spill tinted by 24h sky
        const [cx, cy] = projectFloorUV(metrics, 0.5, 0.44);
        const rx = metrics.winW * 0.52;
        const ry = Math.max(26, metrics.projH * 0.54);
        const fogRgb = mixRgb(
          isDark ? [204, 218, 236] : [162, 182, 208],
          skyRgb,
          isDark ? 0.36 : 0.22,
        );
        const peak = isDark ? 0.13 : 0.25;

        lCtx.save();
        lCtx.translate(cx, cy);
        lCtx.scale(1, ry / rx);
        const fg = lCtx.createRadialGradient(0, 0, 4, 0, 0, rx);
        fg.addColorStop(0, rgba(fogRgb, peak));
        fg.addColorStop(0.58, rgba(fogRgb, peak * 0.4));
        fg.addColorStop(1, rgba(fogRgb, 0));
        lCtx.fillStyle = fg;
        lCtx.beginPath();
        lCtx.arc(0, 0, rx, 0, Math.PI * 2);
        lCtx.fill();
        lCtx.restore();

        featherBufferBottom(lCtx);
        ctx.drawImage(this.floorLightBuf, 0, 0, floorW, floorH);
      } else if (scene === "rain" || scene === "storm") {
        const isStorm = scene === "storm";
        const flash = isStorm ? this.lightning : 0;
        const wetPoolRgb =
          flash > 0.05
            ? mixRgb(skyRgb, [218, 236, 255], clamp(flash * 0.9, 0, 1))
            : mixRgb(isDark ? [154, 188, 228] : [126, 162, 208], skyRgb, isDark ? 0.35 : 0.24);
        const peak = (isDark ? 0.12 : 0.2) + flash * (isDark ? 0.28 : 0.26);

        lCtx.save();
        lCtx.beginPath();
        traceProjectedRoundedRect(lCtx, FLOOR_INNER_UV, metrics, false);
        lCtx.clip();

        const [cx, cy] = projectFloorUV(metrics, 0.5, 0.36);
        const rg = lCtx.createRadialGradient(cx, cy, 4, cx, cy, metrics.winW * 0.54);
        rg.addColorStop(0, rgba(wetPoolRgb, peak));
        rg.addColorStop(0.65, rgba(wetPoolRgb, peak * 0.42));
        rg.addColorStop(1, rgba(wetPoolRgb, 0));
        lCtx.fillStyle = rg;
        lCtx.fillRect(0, 0, floorW, floorH);

        // Refracted raindrop caustic shadow beads projected onto floor for sliding/large drops
        const cardW = Math.max(1, geom.cardW);
        const cardH = Math.max(1, geom.cardH);
        for (const d of this.drops) {
          if (d.dead || (!d.sliding && d.r < 2.0)) continue;
          const u = lerp(
            FLOOR_INNER_UV.u0 + 0.02,
            FLOOR_INNER_UV.u1 - 0.02,
            clamp(d.x / cardW, 0, 1),
          );
          const v = lerp(
            FLOOR_INNER_UV.v0 + 0.05,
            FLOOR_INNER_UV.v1 - 0.05,
            clamp(d.y / cardH, 0, 1),
          );
          const [px, py] = projectFloorUV(metrics, u, v);
          const pr = clamp(d.r * 1.15, 1.4, 4.6);
          // Subtle meniscus dark ring + bright refracted caustic core
          lCtx.fillStyle = isDark ? "rgba(4, 8, 16, 0.24)" : "rgba(38, 56, 86, 0.13)";
          lCtx.beginPath();
          lCtx.ellipse(px, py, pr * 1.25, pr * 0.72, 0, 0, Math.PI * 2);
          lCtx.fill();

          lCtx.fillStyle = rgba(
            mixRgb(wetPoolRgb, [255, 255, 255], 0.55),
            (isDark ? 0.28 : 0.32) + flash * 0.32,
          );
          lCtx.beginPath();
          lCtx.ellipse(px, py, pr * 0.62, pr * 0.38, 0, 0, Math.PI * 2);
          lCtx.fill();
        }
        lCtx.restore();

        featherBufferBottom(lCtx);
        ctx.drawImage(this.floorLightBuf, 0, 0, floorW, floorH);
      } else if (scene === "snow") {
        // Feathered elliptical diffused "雪光" (snow-bounce light, kissed faintly dawn-peach/sunset-gold on sun side)
        const [cx, cy] = projectFloorUV(metrics, 0.5, 0.44);
        const rx = metrics.winW * 0.54;
        const ry = Math.max(28, metrics.projH * 0.56);
        const snowBase: RgbTuple = isDark ? [214, 232, 252] : [156, 192, 234];
        const sunKiss =
          sky.goldenAmt > 0.12
            ? mixRgb(snowBase, skyRgb, clamp(sky.goldenAmt * 0.42, 0, 0.38))
            : snowBase;
        const peak = isDark ? 0.18 : 0.26;

        lCtx.save();
        lCtx.translate(cx, cy);
        lCtx.scale(1, ry / rx);
        const sg = lCtx.createRadialGradient(
          (sky.lightX - 0.5) * rx * 0.45,
          -ry * 0.1,
          4,
          0,
          0,
          rx,
        );
        sg.addColorStop(0, rgba(sunKiss, peak));
        sg.addColorStop(0.55, rgba(snowBase, peak * 0.46));
        sg.addColorStop(1, rgba(snowBase, 0));
        lCtx.fillStyle = sg;
        lCtx.beginPath();
        lCtx.arc(0, 0, rx, 0, Math.PI * 2);
        lCtx.fill();
        lCtx.restore();

        featherBufferBottom(lCtx);
        ctx.drawImage(this.floorLightBuf, 0, 0, floorW, floorH);
      }
    }

    // 4. Subtle warm indoor desk-lamp ambience near bottom-left corner awakening at Blue Hour & Night
    if (sky.lampBase > 0.02) {
      const focusBoost = isFocused ? 1.28 : 1.0;
      const lampA = sky.lampBase * focusBoost * (isDark ? 0.13 : 0.095);
      const lx = metrics.winL + metrics.winW * 0.16;
      const ly = metrics.floorTop + Math.min(metrics.availH * 0.48, metrics.projH * 0.42);
      const maxRx = Math.max(40, Math.min(lx - 2, floorW - lx - 2, metrics.winW * 0.32));
      const maxRy = Math.max(20, Math.min(featherEnd - ly - 2, 54));
      if (maxRy > 12) {
        ctx.save();
        ctx.translate(lx, ly);
        ctx.scale(1, maxRy / maxRx);
        const lampGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, maxRx);
        lampGrad.addColorStop(0, `rgba(255, 198, 132, ${lampA.toFixed(4)})`);
        lampGrad.addColorStop(0.52, `rgba(255, 178, 102, ${(lampA * 0.36).toFixed(4)})`);
        lampGrad.addColorStop(1, "rgba(255, 178, 102, 0)");
        ctx.fillStyle = lampGrad;
        ctx.beginPath();
        ctx.arc(0, 0, maxRx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  private drawRightCornerSprig(
    ctx: CanvasRenderingContext2D,
    metrics: FloorProjectionMetrics,
    weight: number,
    sway: number,
  ): void {
    // Exact spec geometry:
    // Primary: u0: 0.97, v0: 0.12, uc: 0.87, vc: 0.44, u1: 0.73, v1: 0.78, thick: 1.85
    const u0 = 0.97;
    const v0 = 0.12;
    const uc = 0.87 + sway * 0.12;
    const vc = 0.44;
    const u1 = 0.73 + sway * 0.26;
    const v1 = 0.78;

    ctx.save();
    ctx.globalAlpha = weight;
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#000";

    drawTaperedProjectedCurve(ctx, metrics, u0, v0, uc, vc, u1, v1, 1.85);

    // 1 secondary fork at t = 0.38 (duC: -0.075, dvC: 0.04, du1: -0.145, dv1: 0.16, thick: 1.2)
    const [fu0, fv0] = evalQuadUV(u0, v0, uc, vc, u1, v1, 0.38);
    const fuc = fu0 - 0.075 + sway * 0.1;
    const fvc = fv0 + 0.04;
    const fu1 = fu0 - 0.145 + sway * 0.22;
    const fv1 = fv0 + 0.16;
    drawTaperedProjectedCurve(ctx, metrics, fu0, fv0, fuc, fvc, fu1, fv1, 1.2);

    // 6 sparse slender leaves (len: 13.5-19.5, w: 3.0-4.1)
    const mainLeaves: ReadonlyArray<{
      readonly curve: "main" | "fork";
      readonly t: number;
      readonly side: number;
      readonly len: number;
      readonly w: number;
    }> = [
      { curve: "main", t: 0.24, side: -0.58, len: 16.5, w: 3.5 },
      { curve: "main", t: 0.54, side: 0.54, len: 19.2, w: 4.0 },
      { curve: "main", t: 0.76, side: -0.46, len: 15.8, w: 3.3 },
      { curve: "main", t: 0.96, side: 0.12, len: 14.2, w: 3.1 },
      { curve: "fork", t: 0.52, side: -0.52, len: 16.8, w: 3.6 },
      { curve: "fork", t: 0.94, side: 0.18, len: 13.8, w: 3.0 },
    ];

    for (const lf of mainLeaves) {
      const [pu, pv] =
        lf.curve === "main"
          ? evalQuadUV(u0, v0, uc, vc, u1, v1, lf.t)
          : evalQuadUV(fu0, fv0, fuc, fvc, fu1, fv1, lf.t);
      const [tu, tv] =
        lf.curve === "main"
          ? evalQuadTangentUV(u0, v0, uc, vc, u1, v1, lf.t)
          : evalQuadTangentUV(fu0, fv0, fuc, fvc, fu1, fv1, lf.t);
      const [px, py] = projectFloorUV(metrics, pu, pv);
      const [px2, py2] = projectFloorUV(metrics, pu + tu * 0.02, pv + tv * 0.02);
      const baseAngle = Math.atan2(py2 - py, px2 - px);
      drawSlenderLeaf(ctx, px, py, baseAngle + lf.side + sway, lf.len, lf.w);
    }

    // Faint distant twig tip: u0: 0.97, v0: 0.54 -> u1: 0.85, v1: 0.84, op: 0.54
    ctx.globalAlpha = weight * 0.54;
    const tu0 = 0.97;
    const tv0 = 0.54;
    const tuc = 0.92 + sway * 0.08;
    const tvc = 0.69;
    const tu1 = 0.85 + sway * 0.16;
    const tv1 = 0.84;
    drawTaperedProjectedCurve(ctx, metrics, tu0, tv0, tuc, tvc, tu1, tv1, 1.05);

    for (const tipLeaf of [
      { t: 0.55, side: -0.5, len: 13.5, w: 3.0 },
      { t: 0.94, side: 0.16, len: 12.2, w: 2.8 },
    ]) {
      const [pu, pv] = evalQuadUV(tu0, tv0, tuc, tvc, tu1, tv1, tipLeaf.t);
      const [du, dv] = evalQuadTangentUV(tu0, tv0, tuc, tvc, tu1, tv1, tipLeaf.t);
      const [px, py] = projectFloorUV(metrics, pu, pv);
      const [px2, py2] = projectFloorUV(metrics, pu + du * 0.02, pv + dv * 0.02);
      drawSlenderLeaf(
        ctx,
        px,
        py,
        Math.atan2(py2 - py, px2 - px) + tipLeaf.side + sway * 0.7,
        tipLeaf.len,
        tipLeaf.w,
      );
    }
    ctx.restore();
  }

  private drawLeftCornerSprig(
    ctx: CanvasRenderingContext2D,
    metrics: FloorProjectionMetrics,
    weight: number,
    sway: number,
  ): void {
    // Exact spec geometry:
    // Primary: u0: 0.03, v0: 0.14, uc: 0.13, vc: 0.45, u1: 0.26, v1: 0.78, thick: 1.75
    const u0 = 0.03;
    const v0 = 0.14;
    const uc = 0.13 + sway * 0.12;
    const vc = 0.45;
    const u1 = 0.26 + sway * 0.24;
    const v1 = 0.78;

    ctx.save();
    ctx.globalAlpha = weight;
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#000";

    drawTaperedProjectedCurve(ctx, metrics, u0, v0, uc, vc, u1, v1, 1.75);

    // 1 fork at t = 0.40
    const [fu0, fv0] = evalQuadUV(u0, v0, uc, vc, u1, v1, 0.4);
    const fuc = fu0 + 0.072 + sway * 0.1;
    const fvc = fv0 + 0.04;
    const fu1 = fu0 + 0.14 + sway * 0.2;
    const fv1 = fv0 + 0.155;
    drawTaperedProjectedCurve(ctx, metrics, fu0, fv0, fuc, fvc, fu1, fv1, 1.15);

    // 4 sparse slender leaves
    const leaves: ReadonlyArray<{
      readonly curve: "main" | "fork";
      readonly t: number;
      readonly side: number;
      readonly len: number;
      readonly w: number;
    }> = [
      { curve: "main", t: 0.28, side: 0.56, len: 16.4, w: 3.5 },
      { curve: "main", t: 0.64, side: -0.5, len: 18.2, w: 3.8 },
      { curve: "main", t: 0.96, side: -0.14, len: 14.0, w: 3.1 },
      { curve: "fork", t: 0.88, side: 0.24, len: 14.8, w: 3.2 },
    ];

    for (const lf of leaves) {
      const [pu, pv] =
        lf.curve === "main"
          ? evalQuadUV(u0, v0, uc, vc, u1, v1, lf.t)
          : evalQuadUV(fu0, fv0, fuc, fvc, fu1, fv1, lf.t);
      const [tu, tv] =
        lf.curve === "main"
          ? evalQuadTangentUV(u0, v0, uc, vc, u1, v1, lf.t)
          : evalQuadTangentUV(fu0, fv0, fuc, fvc, fu1, fv1, lf.t);
      const [px, py] = projectFloorUV(metrics, pu, pv);
      const [px2, py2] = projectFloorUV(metrics, pu + tu * 0.02, pv + tv * 0.02);
      const baseAngle = Math.atan2(py2 - py, px2 - px);
      drawSlenderLeaf(ctx, px, py, baseAngle + lf.side + sway, lf.len, lf.w);
    }

    ctx.restore();
  }
}
