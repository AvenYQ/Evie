/**
 * Pure 24-hour solar/lunar sky & perspective floor-projection optical model
 * for Evie's "Indoor Window Pane (室内一扇窗)" composer atmosphere system.
 *
 * South-facing architectural indoor window coordinate convention:
 *   East = Left (lightX -> 0), Noon = Top-Center (lightX = 0.5), West = Right (lightX -> 1).
 */

export type WindowWeather = "clear" | "fog" | "rain" | "storm" | "snow";

export type HolidayAtmosphereScene = "sakura" | "autumn" | "lunar" | "midautumn";

export type AtmosphereScene = "none" | WindowWeather | HolidayAtmosphereScene;

export type RgbTuple = readonly [number, number, number];

export interface RgbStop {
  readonly hour: number;
  readonly rgb: RgbTuple;
}

export interface SkyEvaluation {
  readonly hour: number;
  readonly uDay: number;
  readonly sunElev: number;
  readonly sunUp: number;
  readonly blueHour: number;
  readonly nightAmt: number;
  readonly starVis: number;
  readonly sunX: number;
  readonly uMoon: number;
  readonly moonX: number;
  readonly moonElev: number;
  readonly lightX: number;
  readonly activeAz: number;
  readonly activeElev: number;
  readonly floorShear: number;
  readonly floorReach: number;
  readonly goldenAmt: number;
  readonly noonAmt: number;
  readonly lampBase: number;
  readonly rgbDark: RgbTuple;
  readonly rgbLight: RgbTuple;
}

export interface FloorUvRect {
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
  readonly ru: number;
  readonly rv: number;
}

export interface FloorProjectionMetrics {
  readonly winL: number;
  readonly winW: number;
  readonly floorTop: number;
  readonly availH: number;
  readonly maxProjH: number;
  readonly projH: number;
  readonly shearPx: number;
}

export const FLOOR_OUTER_UV: FloorUvRect = {
  u0: 0.008,
  u1: 0.992,
  v0: 0,
  v1: 1,
  ru: 0.052,
  rv: 0.28,
};

export function computeFloorOuterUv(winW: number, outerCornerRadius: number): FloorUvRect {
  const safeW = Math.max(1, winW);
  const safeRadius = Math.max(0, outerCornerRadius);
  return {
    u0: FLOOR_OUTER_UV.u0,
    u1: FLOOR_OUTER_UV.u1,
    v0: FLOOR_OUTER_UV.v0,
    v1: FLOOR_OUTER_UV.v1,
    ru: clamp((safeRadius / safeW) * 1.15, 0.052, 0.09),
    rv: FLOOR_OUTER_UV.rv,
  };
}

export const FLOOR_INNER_UV: FloorUvRect = {
  u0: 0.038,
  u1: 0.962,
  v0: 0.13,
  v1: 0.87,
  ru: 0.044,
  rv: 0.22,
};

export const LIGHT_RGB_DARK: ReadonlyArray<RgbStop> = [
  { hour: 0, rgb: [164, 196, 246] },
  { hour: 4.8, rgb: [158, 188, 238] },
  { hour: 5.7, rgb: [238, 176, 158] },
  { hour: 7.0, rgb: [255, 212, 160] },
  { hour: 9.5, rgb: [252, 242, 222] },
  { hour: 12.3, rgb: [242, 247, 255] },
  { hour: 15.4, rgb: [255, 222, 168] },
  { hour: 17.8, rgb: [255, 166, 94] },
  { hour: 18.6, rgb: [244, 128, 102] },
  { hour: 19.3, rgb: [110, 152, 238] },
  { hour: 20.5, rgb: [172, 202, 248] },
  { hour: 24, rgb: [164, 196, 246] },
];

export const LIGHT_RGB_LIGHT: ReadonlyArray<RgbStop> = [
  { hour: 0, rgb: [88, 122, 188] },
  { hour: 4.8, rgb: [96, 126, 184] },
  { hour: 5.7, rgb: [228, 150, 124] },
  { hour: 7.0, rgb: [246, 182, 106] },
  { hour: 9.5, rgb: [238, 204, 146] },
  { hour: 12.3, rgb: [212, 226, 244] },
  { hour: 15.4, rgb: [248, 192, 112] },
  { hour: 17.8, rgb: [244, 138, 66] },
  { hour: 18.6, rgb: [222, 108, 88] },
  { hour: 19.3, rgb: [74, 112, 198] },
  { hour: 20.5, rgb: [88, 122, 188] },
  { hour: 24, rgb: [88, 122, 188] },
];

export interface SolarTimePreset {
  readonly id: "dawn" | "noon" | "afternoon" | "sunset" | "blue-hour" | "night";
  readonly hour: number;
}

export const SOLAR_TIME_PRESETS: ReadonlyArray<SolarTimePreset> = [
  { id: "dawn", hour: 7.0 },
  { id: "noon", hour: 12.3 },
  { id: "afternoon", hour: 15.4 },
  { id: "sunset", hour: 17.8 },
  { id: "blue-hour", hour: 19.3 },
  { id: "night", hour: 23.0 },
];

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function normalizeClockHour(hour: number): number {
  if (!Number.isFinite(hour)) return 12;
  const wrapped = ((hour % 24) + 24) % 24;
  return wrapped === 24 ? 0 : wrapped;
}

export function getLocalClockHour(now: Date = new Date()): number {
  return now.getHours() + now.getMinutes() / 60;
}

export function formatClockHour(hour: number): string {
  const h = normalizeClockHour(hour);
  const totalMinutes = Math.round(h * 60) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const mm = String(totalMinutes % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function sampleRgbStops(stops: ReadonlyArray<RgbStop>, hour: number): RgbTuple {
  const h = normalizeClockHour(hour);
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (h >= a.hour && h <= b.hour) {
      const span = Math.max(1e-6, b.hour - a.hour);
      const u = clamp((h - a.hour) / span, 0, 1);
      const t = u * u * (3 - 2 * u);
      return [
        Math.round(lerp(a.rgb[0], b.rgb[0], t)),
        Math.round(lerp(a.rgb[1], b.rgb[1], t)),
        Math.round(lerp(a.rgb[2], b.rgb[2], t)),
      ];
    }
  }
  return stops[0]!.rgb;
}

export function mixRgb(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  const k = clamp(t, 0, 1);
  return [
    Math.round(lerp(a[0], b[0], k)),
    Math.round(lerp(a[1], b[1], k)),
    Math.round(lerp(a[2], b[2], k)),
  ];
}

export function rgba(rgb: RgbTuple, alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp(alpha, 0, 1).toFixed(4)})`;
}

export function getSkyRgb(sky: SkyEvaluation, isDark: boolean): RgbTuple {
  return isDark ? sky.rgbDark : sky.rgbLight;
}

/**
 * Evaluates the exact 24-hour south-facing solar/lunar optical state.
 */
export function evaluateSky(rawHour: number): SkyEvaluation {
  const h = normalizeClockHour(rawHour);

  // Solar arc: Sunrise 06:00 -> Sunset 18:30 (12.5h span)
  const uDay = clamp((h - 6.0) / 12.5, 0, 1);
  const sunElev = h >= 6.0 && h <= 18.5 ? Math.sin(uDay * Math.PI) : 0;

  const sunUp = smoothstep(5.55, 6.3, h) * (1 - smoothstep(18.15, 18.92, h));
  const blueHour = clamp(
    smoothstep(18.25, 19.05, h) * (1 - smoothstep(19.55, 20.45, h)) +
      0.65 * smoothstep(4.65, 5.25, h) * (1 - smoothstep(5.65, 6.2, h)),
    0,
    1,
  );
  const nightAmt = clamp(1 - smoothstep(4.95, 5.95, h) + smoothstep(18.85, 19.95, h), 0, 1);
  const starVis = clamp(1 - smoothstep(4.75, 5.65, h) + smoothstep(18.95, 20.05, h), 0, 1);

  const sunX = h < 6.0 ? 0.07 : h > 18.5 ? 0.93 : 0.07 + 0.86 * uDay;

  // Lunar arc: 19:00 -> 05:30 (10.5h span)
  const nightHours = h >= 19.0 ? h - 19.0 : h + 5.0;
  const uMoon = clamp(nightHours / 10.5, 0, 1);
  const moonX = 0.22 + 0.62 * uMoon;
  const moonElev = Math.sin(uMoon * Math.PI);

  const lightX = lerp(moonX, sunX, clamp(sunUp + (1 - nightAmt) * 0.6, 0, 1));
  const activeAz = (lightX - 0.5) * 2;
  const activeElev = sunUp > 0.08 ? Math.max(0.06, sunElev) : Math.max(0.24, moonElev * 0.85);

  const floorShear = clamp((-activeAz / Math.max(0.32, activeElev)) * 0.52, -1.35, 1.35);
  const floorReach =
    sunUp > 0.08
      ? 0.5 + Math.pow(1 - Math.max(0, sunElev), 1.25) * 0.58
      : 0.64 + (1 - moonElev) * 0.22;

  const goldenAmt = sunUp * (1 - smoothstep(0.22, 0.72, Math.max(0, sunElev)));
  const noonAmt = sunUp * smoothstep(0.65, 0.96, Math.max(0, sunElev));
  const lampBase = clamp(blueHour * 0.65 + nightAmt * 0.85, 0, 1);

  return {
    hour: h,
    uDay,
    sunElev,
    sunUp,
    blueHour,
    nightAmt,
    starVis,
    sunX,
    uMoon,
    moonX,
    moonElev,
    lightX,
    activeAz,
    activeElev,
    floorShear,
    floorReach,
    goldenAmt,
    noonAmt,
    lampBase,
    rgbDark: sampleRgbStops(LIGHT_RGB_DARK, h),
    rgbLight: sampleRgbStops(LIGHT_RGB_LIGHT, h),
  };
}

export function computeFloorProjectionMetrics(params: {
  readonly winL: number;
  readonly winW: number;
  readonly winBot: number;
  readonly containerBottom: number;
  readonly sky: SkyEvaluation;
}): FloorProjectionMetrics {
  const floorTop = params.winBot - 8;
  const availH = Math.max(28, params.containerBottom - floorTop);
  const maxProjH = Math.max(54, Math.min(availH * 1.04, 118));
  const projH = maxProjH * clamp(params.sky.floorReach, 0.5, 1.04);
  const shearPx = params.sky.floorShear * Math.min(134, projH * 1.18);
  return {
    winL: params.winL,
    winW: params.winW,
    floorTop,
    availH,
    maxProjH,
    projH,
    shearPx,
  };
}

export function projectFloorUV(
  metrics: FloorProjectionMetrics,
  u: number,
  v: number,
): readonly [number, number] {
  const spread = 1 + v * 0.1;
  const x = metrics.winL + ((u - 0.5) * spread + 0.5) * metrics.winW + v * metrics.shearPx;
  const y = metrics.floorTop + v * metrics.projH;
  return [x, y];
}
