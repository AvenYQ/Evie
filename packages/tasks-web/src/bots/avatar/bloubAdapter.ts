import { createEngine, EXPRESSIONS, SHAPES } from "@meowsora/bloub-core";
import type {
  ActionId,
  ExpressionId,
  Frame,
  ShapeId,
  ShapeValue,
  Theme,
} from "@meowsora/bloub-core";
import { mountAvatar } from "@meowsora/bloub-core/player";
import type { AvatarOptions, MountedAvatar, RenderStatus } from "@meowsora/bloub-core/player";
import { useSyncExternalStore } from "react";
import type { BotAvatarExpressionId } from "@t3tools/tasks-contracts/v1";
import {
  bloubMaterialForEngine,
  bloubShapeFor,
  bloubStateForState,
  type BloubEngineId,
  type BotAvatarState,
} from "./avatarCatalog.ts";
import { getEvieBloubCustomShape, getEviePlushStyleSpec } from "./evieBloubShapes.ts";
import { getEviePlushMaterial } from "./eviePlushMaterial.ts";

let themeObserverStarted = false;
const themeListeners = new Set<() => void>();
let cachedDarkTheme = false;

function readDocumentDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.classList.contains("dark");
}

function ensureThemeObserver() {
  if (themeObserverStarted || typeof document === "undefined") return;
  themeObserverStarted = true;
  cachedDarkTheme = readDocumentDarkTheme();
  if (typeof MutationObserver === "undefined") return;
  const observer = new MutationObserver(() => {
    const next = readDocumentDarkTheme();
    if (next === cachedDarkTheme) return;
    cachedDarkTheme = next;
    for (const listener of themeListeners) {
      listener();
    }
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
}

function subscribeDocumentTheme(listener: () => void): () => void {
  ensureThemeObserver();
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}

export function useDocumentAvatarTheme(): Theme {
  const dark = useSyncExternalStore(
    subscribeDocumentTheme,
    () => (themeObserverStarted ? cachedDarkTheme : readDocumentDarkTheme()),
    () => false,
  );
  return dark ? "dark" : "light";
}

export interface BloubMountConfig {
  readonly engine: BloubEngineId;
  readonly icon: string;
  readonly color: string;
  readonly expression: BotAvatarExpressionId;
  readonly state: BotAvatarState;
  readonly size: number;
  readonly theme: Theme;
  readonly paused: boolean;
  readonly follow: boolean;
  readonly brushable: boolean;
  readonly gazeOffset?: {
    readonly x: number;
    readonly y: number;
    readonly attention: number;
  } | null;
  readonly onRenderStatus?: (status: RenderStatus) => void;
}

/** Resolves any Evie Original, Curated Classic, or built-in Bloub icon ID to a Bloub ShapeValue. */
export function resolveBloubShapeValue(iconId: string): ShapeValue {
  return getEvieBloubCustomShape(iconId) ?? bloubShapeFor(iconId);
}

export function buildBloubAvatarOptions(config: BloubMountConfig): AvatarOptions {
  const materialType = bloubMaterialForEngine(config.engine);
  const shape = resolveBloubShapeValue(config.icon);
  const plushStyle = materialType === "plush" ? getEviePlushStyleSpec(config.icon) : null;
  const { state, expression } = bloubStateForState(config.state, config.expression);
  const gaze = config.gazeOffset;
  const view =
    gaze && gaze.attention > 0.01 && config.state === "idle"
      ? {
          yaw: Number((gaze.x * 26 * gaze.attention).toFixed(2)),
          pitch: Number((-gaze.y * 20 * gaze.attention).toFixed(2)),
          roll: Number((gaze.x * 6 * gaze.attention).toFixed(2)),
        }
      : ("auto" as const);

  return {
    shape,
    material:
      materialType === "plush"
        ? plushStyle
          ? getEviePlushMaterial(plushStyle.pattern, plushStyle.feature, config.brushable)
          : { type: "plush", brush: config.brushable }
        : materialType,
    color: config.color as `#${string}`,
    expression,
    state,
    view,
    theme: config.theme,
    size: config.size,
    paused: config.paused,
    follow: config.follow,
    ...(config.onRenderStatus ? { onRenderStatus: config.onRenderStatus } : {}),
  };
}

export function createBloubPlayer(
  canvas: HTMLCanvasElement,
  config: BloubMountConfig,
): MountedAvatar {
  return mountAvatar(canvas, buildBloubAvatarOptions(config));
}

export const BLOUB_CLICK_GESTURES: ReadonlyArray<ActionId> = [
  "wink",
  "hop",
  "laugh",
  "nod",
  "tilt",
];

const BLOUB_SVG_PLACEHOLDER_UID = "__EVIE_BLB_UID__";
const BLOUB_STATIC_SVG_CACHE = new Map<string, string>();
const MAX_BLOUB_STATIC_SVG_CACHE = 240;

function formatCoord(value: number): string {
  return value.toFixed(2);
}

const BLOUB_SHAPES_BY_ID = new Map(SHAPES.map((entry) => [entry.id, entry] as const));
const BLOUB_EXPRESSIONS_BY_ID = new Map(EXPRESSIONS.map((entry) => [entry.id, entry] as const));

function bodyPathFromRadii(frame: Frame): string {
  const { radii } = frame.body;
  const { x: tx, y: ty, scaleX, scaleY, roll } = frame.transform;
  const total = radii.length;
  // Subsample 512 polar samples to 128 evenly-spaced vertices for smooth animal ears & tiny SVG paths.
  const step = Math.max(1, Math.floor(total / 128));
  const cosRoll = Math.cos(roll);
  const sinRoll = Math.sin(roll);
  const parts: string[] = [];

  for (let i = 0; i < total; i += step) {
    const angle = (i * Math.PI * 2) / total;
    const r = radii[i]!;
    const lx = r * Math.cos(angle) * scaleX;
    const ly = r * Math.sin(angle) * scaleY;
    const px = 50 + (tx + (lx * cosRoll - ly * sinRoll)) * 38;
    const py = 50 + (ty + (lx * sinRoll + ly * cosRoll)) * 38;
    parts.push(`${i === 0 ? "M" : "L"}${formatCoord(px)} ${formatCoord(py)}`);
  }
  parts.push("Z");
  return parts.join("");
}

function eyePathFromPoints(
  points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
  frame: Frame,
): string {
  if (points.length === 0) return "";
  const { x: tx, y: ty, scaleX, scaleY, roll } = frame.transform;
  const cosRoll = Math.cos(roll);
  const sinRoll = Math.sin(roll);
  const parts: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    const lx = pt.x * scaleX;
    const ly = pt.y * scaleY;
    const px = 50 + (tx + (lx * cosRoll - ly * sinRoll)) * 38;
    const py = 50 + (ty + (lx * sinRoll + ly * cosRoll)) * 38;
    parts.push(`${i === 0 ? "M" : "L"}${formatCoord(px)} ${formatCoord(py)}`);
  }
  parts.push("Z");
  return parts.join("");
}

function highContrastEyeFill(hex: string): string {
  const raw = hex.replace("#", "");
  if (raw.length !== 6) return "#ffffff";
  const r = Number.parseInt(raw.slice(0, 2), 16) / 255;
  const g = Number.parseInt(raw.slice(2, 4), 16) / 255;
  const b = Number.parseInt(raw.slice(4, 6), 16) / 255;
  const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return (lum + 0.05) ** 2 > 0.05 * 1.05 ? "#151518" : "#ffffff";
}

function brightMatrixEyeColor(hex: string): string {
  const raw = hex.replace("#", "");
  if (raw.length !== 6) return "#74c8ff";
  const r = Number.parseInt(raw.slice(0, 2), 16);
  const g = Number.parseInt(raw.slice(2, 4), 16);
  const b = Number.parseInt(raw.slice(4, 6), 16);
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  if (spread < 24) return "#9ad0ff";
  const lift = (v: number) => Math.min(255, Math.round(v + (255 - v) * 0.28));
  return `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`;
}

export function renderBloubPreviewSvg(options: {
  readonly engine: BloubEngineId;
  readonly icon: string;
  readonly color: string;
  readonly expression?: BotAvatarExpressionId;
  readonly size?: number;
  readonly uid: string;
}): string {
  const material = bloubMaterialForEngine(options.engine);
  const customShape = getEvieBloubCustomShape(options.icon);
  const builtInShape: ShapeId = bloubShapeFor(options.icon);
  const shapeKey = customShape ? `evie:${options.icon}` : builtInShape;
  const expression: ExpressionId = options.expression ?? "natural";
  const size = Math.max(16, Math.round(options.size ?? 34));
  const cacheKey = `${material}|${shapeKey}|${options.color}|${expression}|${size}`;

  let template = BLOUB_STATIC_SVG_CACHE.get(cacheKey);
  if (template === undefined) {
    const shapeGeom = customShape ?? BLOUB_SHAPES_BY_ID.get(builtInShape);
    const faceGeom = BLOUB_EXPRESSIONS_BY_ID.get(expression);
    const engine = createEngine({
      ...(shapeGeom ? { shape: shapeGeom } : {}),
      ...(faceGeom ? { face: faceGeom } : {}),
      state: "idle",
    });
    const frame = engine.sample(0, size);
    const bodyD = bodyPathFromRadii(frame);
    const eyePaths = frame.eyes.map((eye) => eyePathFromPoints(eye.points, frame));
    const u = BLOUB_SVG_PLACEHOLDER_UID;

    if (material === "sticker") {
      template = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true">
  <defs>
    <linearGradient id="bs-holo-${u}" x1="12%" y1="8%" x2="88%" y2="92%">
      <stop offset="0%" stop-color="#ffd0f2"/>
      <stop offset="32%" stop-color="#b9e2ff"/>
      <stop offset="65%" stop-color="#a8f5de"/>
      <stop offset="100%" stop-color="#ffc3da"/>
    </linearGradient>
    <linearGradient id="bs-tint-${u}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${options.color}" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="${options.color}" stop-opacity="0.16"/>
    </linearGradient>
  </defs>
  <path d="${bodyD}" fill="#ffffff" stroke="#ffffff" stroke-width="11" stroke-linejoin="round"/>
  <path d="${bodyD}" fill="url(#bs-holo-${u})" stroke="#1a1232" stroke-width="2.4" stroke-linejoin="round"/>
  <path d="${bodyD}" fill="url(#bs-tint-${u})"/>
  ${eyePaths.map((d) => `<path d="${d}" fill="#1a1232"/>`).join("")}
  <path d="M27 25 L29 29 L33 31 L29 33 L27 37 L25 33 L21 31 L25 29 Z" fill="#ffffff" stroke="#1a1232" stroke-width="1.2"/>
</svg>`;
    } else if (material === "matrix") {
      const ledColor = brightMatrixEyeColor(options.color);
      template = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true">
  <defs>
    <clipPath id="bm-clip-${u}"><path d="${bodyD}"/></clipPath>
    <linearGradient id="bm-body-${u}" x1="15%" y1="0%" x2="85%" y2="100%">
      <stop offset="0%" stop-color="#222c3f"/>
      <stop offset="45%" stop-color="#101724"/>
      <stop offset="100%" stop-color="#070b14"/>
    </linearGradient>
    <pattern id="bm-dots-${u}" width="5.5" height="5.5" patternUnits="userSpaceOnUse">
      <circle cx="2.75" cy="2.75" r="1.2" fill="#8cb4ef" fill-opacity="0.16"/>
    </pattern>
  </defs>
  <path d="${bodyD}" fill="url(#bm-body-${u})" stroke="#4f6282" stroke-width="2.6" stroke-linejoin="round"/>
  <g clip-path="url(#bm-clip-${u})">
    <rect x="0" y="0" width="100" height="100" fill="url(#bm-dots-${u})"/>
    ${eyePaths
      .map(
        (d) =>
          `<path d="${d}" fill="${ledColor}" fill-opacity="0.32" stroke="${ledColor}" stroke-width="4" stroke-opacity="0.28"/><path d="${d}" fill="${ledColor}"/>`,
      )
      .join("")}
  </g>
</svg>`;
    } else {
      const eyeFill = highContrastEyeFill(options.color);
      const isPlush = material === "plush";
      const plushStyle = isPlush ? getEviePlushStyleSpec(options.icon) : null;
      let featureMarkup = "";
      if (plushStyle && plushStyle.feature !== "none" && frame.eyes.length === 2) {
        const leftEye = frame.eyes[0]!;
        const rightEye = frame.eyes[1]!;
        const { x: tx, y: ty, scaleX, scaleY } = frame.transform;
        const cx = 50 + (tx + 0.5 * (leftEye.x + rightEye.x) * scaleX) * 38;
        const cy = 50 + (ty + 0.5 * (leftEye.y + rightEye.y) * scaleY) * 38;
        const gap =
          Math.hypot((rightEye.x - leftEye.x) * scaleX, (rightEye.y - leftEye.y) * scaleY) * 38;
        if (plushStyle.feature === "duck-bill") {
          featureMarkup = `<ellipse cx="${formatCoord(cx)}" cy="${formatCoord(cy + gap * 0.43)}" rx="${formatCoord(gap * 0.41)}" ry="${formatCoord(gap * 0.235)}" fill="#f27a24"/>`;
        } else if (plushStyle.feature === "small-beak") {
          featureMarkup = `<ellipse cx="${formatCoord(cx)}" cy="${formatCoord(cy + gap * 0.38)}" rx="${formatCoord(gap * 0.22)}" ry="${formatCoord(gap * 0.155)}" fill="#f28a29"/>`;
        } else if (plushStyle.feature === "owl-beak") {
          featureMarkup = `<ellipse cx="${formatCoord(cx)}" cy="${formatCoord(cy + gap * 0.3)}" rx="${formatCoord(gap * 0.175)}" ry="${formatCoord(gap * 0.175)}" fill="#f0ad2e"/>`;
        } else {
          const noseFill = plushStyle.feature === "pink-nose" ? "#de758f" : "#2b2121";
          featureMarkup = `<ellipse cx="${formatCoord(cx)}" cy="${formatCoord(cy + gap * 0.42)}" rx="${formatCoord(gap * 0.145)}" ry="${formatCoord(gap * 0.105)}" fill="${noseFill}"/>`;
        }
      }
      template = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true">
  <defs>
    <radialGradient id="bp-hl-${u}" cx="38%" cy="26%" r="72%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="${isPlush ? "0.34" : "0.14"}"/>
      <stop offset="70%" stop-color="#ffffff" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="${isPlush ? "0.22" : "0.08"}"/>
    </radialGradient>
  </defs>
  <path d="${bodyD}" fill="${options.color}"${isPlush ? ` stroke="${options.color}" stroke-width="2.2" stroke-dasharray="1.4 1.6" stroke-linecap="round"` : ""}/>
  <path d="${bodyD}" fill="url(#bp-hl-${u})"/>
  ${eyePaths.map((d) => `<path d="${d}" fill="${eyeFill}"/>`).join("")}
  ${featureMarkup}
</svg>`;
    }

    if (BLOUB_STATIC_SVG_CACHE.size >= MAX_BLOUB_STATIC_SVG_CACHE) {
      const oldest = BLOUB_STATIC_SVG_CACHE.keys().next().value;
      if (oldest !== undefined) BLOUB_STATIC_SVG_CACHE.delete(oldest);
    }
    BLOUB_STATIC_SVG_CACHE.set(cacheKey, template);
  }

  return template.replaceAll(BLOUB_SVG_PLACEHOLDER_UID, options.uid);
}
