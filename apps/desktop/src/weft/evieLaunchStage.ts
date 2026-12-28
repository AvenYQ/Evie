import * as Effect from "effect/Effect";
import * as Electron from "electron";

import type { DesktopWindowBounds } from "../settings/DesktopAppSettings.ts";

export interface LaunchStageRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LaunchStageDisplayLike {
  readonly workArea: LaunchStageRect;
}

export interface LaunchStageTriggerInput {
  readonly persistedBounds: DesktopWindowBounds | null;
  readonly maximized: boolean;
  readonly isPackaged: boolean;
  readonly platform: NodeJS.Platform;
}

export interface LaunchStageRuntime {
  readonly createStageWindow: (
    options: Electron.BrowserWindowConstructorOptions,
  ) => Electron.BrowserWindow;
  readonly getPrimaryDisplay: () => LaunchStageDisplayLike;
  readonly getAllDisplays: () => ReadonlyArray<LaunchStageDisplayLike>;
  readonly getDisplayMatching: (bounds: LaunchStageRect) => LaunchStageDisplayLike;
  readonly shouldUseDarkColors: () => boolean;
  readonly prefersReducedMotion: () => boolean;
  readonly showSettleDelayMs?: number;
}

// macOS AppKit plays a ~200ms native NSWindow scale-in spring when a hidden window first calls
// show(). Holding the opaque 1:1 stageWin in place until that spring settles eliminates the
// post-expansion window shake while mainWindow already holds input focus underneath.
const MACOS_SHOW_SETTLE_MS = 260;

const DEFAULT_LAUNCH_STAGE_RUNTIME: LaunchStageRuntime = {
  createStageWindow: (options) => new Electron.BrowserWindow(options),
  getPrimaryDisplay: () => Electron.screen.getPrimaryDisplay(),
  getAllDisplays: () => Electron.screen.getAllDisplays(),
  getDisplayMatching: (bounds) => Electron.screen.getDisplayMatching(bounds),
  shouldUseDarkColors: () => Electron.nativeTheme?.shouldUseDarkColors ?? false,
  prefersReducedMotion: () => {
    try {
      const sysPrefs = Electron.systemPreferences as unknown as {
        readonly prefersReducedMotion?: () => boolean;
      };
      return sysPrefs?.prefersReducedMotion?.() === true;
    } catch {
      return false;
    }
  },
  showSettleDelayMs: MACOS_SHOW_SETTLE_MS,
};

let launchStageRuntime: LaunchStageRuntime = DEFAULT_LAUNCH_STAGE_RUNTIME;

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 860;
const FAILSAFE_TIMEOUT_MS = 15_000;
const MAIN_READY_WAIT_MS = 4_500;
const VISOR_INNER_PATH =
  "M33.6,15.6 L66.4,15.6 C79.8,15.6 85.8,21.4 85.8,35 L85.8,65 C85.8,78.6 79.8,84.4 66.4,84.4 L33.6,84.4 C20.2,84.4 14.2,78.6 14.2,65 L14.2,35 C14.2,21.4 20.2,15.6 33.6,15.6 Z";

let activeStageWindow: Electron.BrowserWindow | null = null;
let failsafeTimer: ReturnType<typeof setTimeout> | null = null;
let stageReadyPromise: Promise<boolean> | null = null;
const revealBlockedWindows = new WeakSet<Electron.BrowserWindow>();
let activeBlockedMainWindow: Electron.BrowserWindow | null = null;

/** Computes pixel-exact bounds matching the future main window so the visor dive aligns seamlessly. */
export function resolveLaunchStageRect(input: {
  readonly persistedBounds: DesktopWindowBounds | null;
  readonly maximized: boolean;
  readonly primaryDisplay: LaunchStageDisplayLike;
  readonly allDisplays: ReadonlyArray<LaunchStageDisplayLike>;
}): LaunchStageRect {
  const fallbackWorkArea = input.primaryDisplay.workArea;
  if (input.maximized) {
    if (input.persistedBounds?.x !== undefined && input.persistedBounds.y !== undefined) {
      const cx = input.persistedBounds.x + input.persistedBounds.width / 2;
      const cy = input.persistedBounds.y + input.persistedBounds.height / 2;
      const matched = input.allDisplays.find(
        (d) =>
          cx >= d.workArea.x &&
          cx <= d.workArea.x + d.workArea.width &&
          cy >= d.workArea.y &&
          cy <= d.workArea.y + d.workArea.height,
      );
      if (matched) return matched.workArea;
    }
    return fallbackWorkArea;
  }

  if (
    input.persistedBounds !== null &&
    input.persistedBounds.x !== undefined &&
    input.persistedBounds.y !== undefined
  ) {
    const cx = input.persistedBounds.x + input.persistedBounds.width / 2;
    const cy = input.persistedBounds.y + input.persistedBounds.height / 2;
    const onDisplay = input.allDisplays.some(
      (d) =>
        cx >= d.workArea.x &&
        cx <= d.workArea.x + d.workArea.width &&
        cy >= d.workArea.y &&
        cy <= d.workArea.y + d.workArea.height,
    );
    if (onDisplay) {
      return {
        x: Math.round(input.persistedBounds.x),
        y: Math.round(input.persistedBounds.y),
        width: Math.round(input.persistedBounds.width),
        height: Math.round(input.persistedBounds.height),
      };
    }
  }

  const width = Math.min(
    Math.round(input.persistedBounds?.width ?? DEFAULT_WIDTH),
    fallbackWorkArea.width,
  );
  const height = Math.min(
    Math.round(input.persistedBounds?.height ?? DEFAULT_HEIGHT),
    fallbackWorkArea.height,
  );
  return {
    x: Math.round(fallbackWorkArea.x + (fallbackWorkArea.width - width) / 2),
    y: Math.round(fallbackWorkArea.y + (fallbackWorkArea.height - height) / 2),
    width,
    height,
  };
}

/**
 * Self-contained macOS floating Dot-Matrix robot + atomic single-canvas GPU Visor Portal Dive.
 * Act 1 plays the crisp vector tilt+blink while pre-baking 3x Retina GPU bitmaps; Act 2 renders
 * the rounded workspace portal clip, dark dot-matrix glass, glowing eyes, and hollow ceramic bezel
 * inside one synchronized VSync `<canvas>` pass so clip & bezel can never desync or stall Metal.
 */
export function buildLaunchStageHtml(options: {
  readonly dark: boolean;
  readonly surprise?: boolean | undefined;
}): string {
  const accent = options.surprise ? "#ff6ea8" : "#4b92ff";
  const eyeStop0 = options.surprise ? "#fff0f6" : "#eef8ff";
  const eyeStop1 = options.surprise ? "#ff85b3" : "#9bd2ff";
  const eyeStop2 = options.surprise ? "#ff4d8d" : "#5ea4ff";
  const auraCenter = options.surprise ? "rgba(255, 154, 194, 0.42)" : "rgba(158, 210, 255, 0.42)";
  const auraMid = options.surprise ? "rgba(255, 92, 156, 0.16)" : "rgba(75, 146, 255, 0.18)";
  const fallbackBg = options.dark ? "#101114" : "#f7f7f5";
  const shadowColor = options.dark ? "rgba(0, 0, 0, 0.56)" : "rgba(10, 14, 24, 0.24)";
  const ringStroke = options.surprise ? "rgba(255, 133, 179, 0.72)" : "rgba(124, 194, 255, 0.72)";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent !important;
    user-select: none;
    -webkit-user-select: none;
  }
  #stage {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border-radius: 12px;
    background: transparent;
  }
  /* Atomic single-canvas GPU portal renderer: portal clip + workspace + robot bezel share one frame buffer. */
  #portal-canvas {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    visibility: hidden;
    pointer-events: none;
    border-radius: 12px;
  }
  #robot-mark {
    position: relative;
    width: 180px;
    height: 180px;
    transform-origin: 50% 50%;
    will-change: transform, opacity;
  }
  #robot-shadow {
    position: absolute;
    inset: 10px;
    border-radius: 42px;
    box-shadow: 0 22px 42px -4px ${shadowColor}, 0 8px 18px -4px ${shadowColor};
    pointer-events: none;
  }
  #robot-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    overflow: visible;
  }
  #boot-body { transform-box: fill-box; transform-origin: 50% 56%; }
  #boot-visor { transform-box: fill-box; transform-origin: 50% 50%; }
  #boot-screen { transform-box: fill-box; transform-origin: 50% 50%; }
  #boot-eyes { transform-box: fill-box; transform-origin: 50% 50%; }
</style>
</head>
<body>
  <div id="stage" data-evie-desktop-launch-stage="true">
    <canvas id="portal-canvas" data-evie-portal-surface="true" aria-hidden="true"></canvas>
    <div id="robot-mark" data-evie-launch-mark="true">
      <div id="robot-shadow" aria-hidden="true"></div>
      <svg id="robot-svg" viewBox="0 0 100 100" aria-hidden="true" data-evie-launch-robot="dot-matrix">
        <defs>
          <clipPath id="ct"><path d="M28,4 L72,4 C90,4 96,10 96,28 L96,72 C96,90 90,96 72,96 L28,96 C10,96 4,90 4,72 L4,28 C4,10 10,4 28,4 Z"/></clipPath>
          <clipPath id="cv"><path d="${VISOR_INNER_PATH}"/></clipPath>
          <mask id="frame-cutout">
            <rect x="0" y="0" width="100" height="100" fill="#ffffff"/>
            <path d="${VISOR_INNER_PATH}" fill="#000000"/>
          </mask>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur in="SourceAlpha" stdDeviation="2.6" result="gb"/>
            <feFlood flood-color="${accent}" flood-opacity="0.88" result="gc"/>
            <feComposite in="gc" in2="gb" operator="in" result="g"/>
            <feMerge><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
          <pattern id="dots" width="3.2" height="3.2" patternUnits="userSpaceOnUse">
            <circle cx="1.6" cy="1.6" r="0.82" fill="#5e82bd" fill-opacity="0.22"/>
          </pattern>
          <pattern id="dotmask-pat" width="3.2" height="3.2" patternUnits="userSpaceOnUse">
            <circle cx="1.6" cy="1.6" r="1.06" fill="#ffffff"/>
          </pattern>
          <mask id="dotmask">
            <rect x="0" y="0" width="100" height="100" fill="#000000"/>
            <rect x="10" y="14" width="80" height="72" fill="url(#dotmask-pat)"/>
          </mask>
          <linearGradient id="tile" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="60%" stop-color="#f7f7f5"/>
            <stop offset="100%" stop-color="#ecebe6"/>
          </linearGradient>
          <radialGradient id="sheen" cx="50%" cy="6%" r="62%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="bezel" x1="25%" y1="0%" x2="75%" y2="100%">
            <stop offset="0%" stop-color="#617599"/>
            <stop offset="18%" stop-color="#2c374d"/>
            <stop offset="54%" stop-color="#141a27"/>
            <stop offset="86%" stop-color="#263146"/>
            <stop offset="100%" stop-color="#4e6080"/>
          </linearGradient>
          <radialGradient id="visor" cx="50%" cy="48%" r="64%">
            <stop offset="0%" stop-color="#172338"/>
            <stop offset="58%" stop-color="#0d1423"/>
            <stop offset="100%" stop-color="#060911"/>
          </radialGradient>
          <radialGradient id="amb" cx="50%" cy="52%" r="48%">
            <stop offset="0%" stop-color="${accent}" stop-opacity="0.34"/>
            <stop offset="100%" stop-color="#060911" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="eye" x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stop-color="${eyeStop0}"/>
            <stop offset="45%" stop-color="${eyeStop1}"/>
            <stop offset="100%" stop-color="${eyeStop2}"/>
          </linearGradient>
          <linearGradient id="rim" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
            <stop offset="50%" stop-color="#0f172a" stop-opacity="0.06"/>
            <stop offset="100%" stop-color="#0f172a" stop-opacity="0.18"/>
          </linearGradient>
        </defs>
        <g id="boot-body">
          <g id="boot-visor">
            <g clip-path="url(#cv)">
              <g id="boot-screen">
                <path d="${VISOR_INNER_PATH}" fill="url(#visor)"/>
                <rect x="12" y="16" width="76" height="68" fill="url(#amb)"/>
                <rect x="12" y="16" width="76" height="68" fill="url(#dots)"/>
              </g>
              <g id="boot-eyes" filter="url(#glow)" mask="url(#dotmask)">
                <rect x="32.6" y="37.9" width="12.8" height="25.2" rx="6.4" fill="url(#eye)"/>
                <rect x="54.6" y="37.9" width="12.8" height="25.2" rx="6.4" fill="url(#eye)"/>
              </g>
              <path d="${VISOR_INNER_PATH}" fill="none" stroke="#000000" stroke-opacity="0.58" stroke-width="1.2" transform="translate(0 0.5)"/>
              <path d="${VISOR_INNER_PATH}" fill="none" stroke="#8fb3e8" stroke-opacity="0.22" stroke-width="0.7"/>
            </g>
          </g>
          <g id="boot-frame" mask="url(#frame-cutout)">
            <path d="M28,4 L72,4 C90,4 96,10 96,28 L96,72 C96,90 90,96 72,96 L28,96 C10,96 4,90 4,72 L4,28 C4,10 10,4 28,4 Z" fill="url(#tile)"/>
            <g clip-path="url(#ct)">
              <rect x="4" y="4" width="92" height="92" fill="url(#sheen)"/>
              <path d="M32.8,13.4 L67.2,13.4 C82,13.4 88,19.4 88,34.2 L88,65.8 C88,80.6 82,86.6 67.2,86.6 L32.8,86.6 C18,86.6 12,80.6 12,65.8 L12,34.2 C12,19.4 18,13.4 32.8,13.4 Z" fill="#0a0f1d" fill-opacity="0.16" transform="translate(0 1.2)"/>
              <path d="M32.8,13.4 L67.2,13.4 C82,13.4 88,19.4 88,34.2 L88,65.8 C88,80.6 82,86.6 67.2,86.6 L32.8,86.6 C18,86.6 12,80.6 12,65.8 L12,34.2 C12,19.4 18,13.4 32.8,13.4 Z" fill="url(#bezel)"/>
              <path d="M28,4 L72,4 C90,4 96,10 96,28 L96,72 C96,90 90,96 72,96 L28,96 C10,96 4,90 4,72 L4,28 C4,10 10,4 28,4 Z" fill="none" stroke="url(#rim)" stroke-width="1.3"/>
            </g>
          </g>
        </g>
      </svg>
    </div>
  </div>
<script>
(() => {
  const WAKE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
  const WAKE_MS = 920;
  const DIVE_MS = 640;
  const DISSOLVE_MS = 90;
  const FALLBACK_BG = ${JSON.stringify(fallbackBg)};
  const AURA_CENTER = ${JSON.stringify(auraCenter)};
  const AURA_MID = ${JSON.stringify(auraMid)};
  const RING_STROKE = ${JSON.stringify(ringStroke)};

  const stage = document.getElementById("stage");
  const portalCanvas = document.getElementById("portal-canvas");
  const mark = document.getElementById("robot-mark");
  const robotSvg = document.getElementById("robot-svg");
  const body = document.getElementById("boot-body");
  const visor = document.getElementById("boot-visor");
  const screen = document.getElementById("boot-screen");
  const eyes = document.getElementById("boot-eyes");

  let idleAnim = null;
  let workspaceTex = null;
  let screenTex = null;
  let eyesTex = null;
  let frameTex = null;
  let resolveWake;
  const wakePromise = new Promise((r) => { resolveWake = r; });

  // Solve cubic-bezier(x1, y1, x2, y2) for true exponential camera-zoom progress u(t).
  function makeBezier(x1, y1, x2, y2) {
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;
    const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
    const sampleY = (t) => ((ay * t + by) * t + cy) * t;
    const slopeX = (t) => (3 * ax * t + 2 * bx) * t + cx;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 6; i++) {
        const err = sampleX(t) - x;
        const d = slopeX(t);
        if (Math.abs(err) < 1e-5 || Math.abs(d) < 1e-6) break;
        t = Math.min(1, Math.max(0, t - err / d));
      }
      return sampleY(t);
    };
  }
  const diveCurve = makeBezier(0.46, 0.0, 0.22, 1.0);
  const wakeCurve = makeBezier(0.22, 1.0, 0.36, 1.0);

  function drawLayerClipped(ctx, tex, texSize, cx, cy, drawSize, vw, vh) {
    const x0 = cx - drawSize / 2;
    const y0 = cy - drawSize / 2;
    const dx0 = Math.max(0, x0);
    const dy0 = Math.max(0, y0);
    const dx1 = Math.min(vw, x0 + drawSize);
    const dy1 = Math.min(vh, y0 + drawSize);
    if (dx1 <= dx0 || dy1 <= dy0) return;
    const scaleToTex = texSize / drawSize;
    ctx.drawImage(
      tex,
      (dx0 - x0) * scaleToTex,
      (dy0 - y0) * scaleToTex,
      (dx1 - dx0) * scaleToTex,
      (dy1 - dy0) * scaleToTex,
      dx0,
      dy0,
      dx1 - dx0,
      dy1 - dy0,
    );
  }

  function lerpStops(t, stops) {
    if (t <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
        const [t0, v0] = stops[i - 1];
        const [t1, v1] = stops[i];
        return v0 + ((t - t0) / Math.max(1e-6, t1 - t0)) * (v1 - v0);
      }
    }
    return stops[stops.length - 1][1];
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, w, h, rad);
    } else {
      ctx.moveTo(x + rad, y);
      ctx.arcTo(x + w, y, x + w, y + h, rad);
      ctx.arcTo(x + w, y + h, x, y + h, rad);
      ctx.arcTo(x, y + h, x, y, rad);
      ctx.arcTo(x, y, x + w, y, rad);
      ctx.closePath();
    }
  }

  // Pre-rasterize the 3 robot dive layers into 3x Retina GPU ImageBitmaps while Act 1 runs.
  async function bakeSvgLayer(markup) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = async () => {
        try {
          const off = document.createElement("canvas");
          off.width = 540;
          off.height = 540;
          const ctx = off.getContext("2d");
          if (!ctx) { resolve(null); return; }
          ctx.drawImage(img, 0, 0, 540, 540);
          if (typeof createImageBitmap === "function") {
            resolve(await createImageBitmap(off));
            return;
          }
          resolve(off);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
    });
  }

  async function bakeDiveTextures() {
    try {
      const defsMarkup = robotSvg.querySelector("defs").outerHTML;
      const screenMarkup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="540" height="540">'
        + defsMarkup
        + '<g clip-path="url(#cv)">' + screen.innerHTML + '</g></svg>';
      const eyesMarkup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="540" height="540">'
        + defsMarkup
        + '<g clip-path="url(#cv)"><g filter="url(#glow)" mask="url(#dotmask)">' + eyes.innerHTML + '</g></g></svg>';
      const frameNode = document.getElementById("boot-frame");
      const frameMarkup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="540" height="540">'
        + defsMarkup
        + '<g clip-path="url(#cv)">'
        + '<path d="${VISOR_INNER_PATH}" fill="none" stroke="#000000" stroke-opacity="0.58" stroke-width="1.2" transform="translate(0 0.5)"/>'
        + '<path d="${VISOR_INNER_PATH}" fill="none" stroke="#8fb3e8" stroke-opacity="0.22" stroke-width="0.7"/>'
        + '</g>'
        + frameNode.outerHTML
        + '</svg>';

      const [st, et, ft] = await Promise.all([
        bakeSvgLayer(screenMarkup),
        bakeSvgLayer(eyesMarkup),
        bakeSvgLayer(frameMarkup),
      ]);
      screenTex = st;
      eyesTex = et;
      frameTex = ft;
    } catch {
      screenTex = null;
      eyesTex = null;
      frameTex = null;
    }
  }
  const bakePromise = bakeDiveTextures();

  // Act 1: Poised float-in -> curious head-tilt with 3-layer parallax -> double-blink -> awake spark.
  const wakeAnims = [];
  wakeAnims.push(mark.animate(
    [
      { transform: "translateY(10px) scale(0.84)", opacity: 0 },
      { transform: "translateY(0px) scale(1)", opacity: 1 },
    ],
    { duration: 240, easing: WAKE_EASE, fill: "both" },
  ));

  const bodyAnim = body.animate(
    [
      { transform: "translateY(4px) rotate(0deg) scale(0.95, 0.93)", easing: WAKE_EASE },
      { transform: "translateY(-1px) rotate(0deg) scale(1.01, 1.02)", offset: 0.21, easing: "ease-in-out" },
      { transform: "translateY(-3px) rotate(-6.5deg) scale(1.01, 1.01)", offset: 0.48, easing: "ease-in-out" },
      { transform: "translateY(0.5px) rotate(1.4deg) scale(0.99, 0.99)", offset: 0.76, easing: WAKE_EASE },
      { transform: "translateY(0px) rotate(0deg) scale(1, 1)" },
    ],
    { duration: WAKE_MS, easing: "linear", fill: "both" },
  );
  wakeAnims.push(bodyAnim);

  wakeAnims.push(visor.animate(
    [
      { transform: "translate(0px, 0px)", easing: WAKE_EASE },
      { transform: "translate(0px, 0px)", offset: 0.21, easing: "ease-in-out" },
      { transform: "translate(-1.5px, -0.7px)", offset: 0.48, easing: "ease-in-out" },
      { transform: "translate(0.5px, 0.2px)", offset: 0.76, easing: WAKE_EASE },
      { transform: "translate(0px, 0px)" },
    ],
    { duration: WAKE_MS, easing: "linear", fill: "both" },
  ));

  wakeAnims.push(eyes.animate(
    [
      { transform: "translate(0px, 0px) scale(0.84, 0.08)", opacity: 0.25, easing: WAKE_EASE },
      { transform: "translate(0px, 0px) scale(1.02, 1.04)", opacity: 1, offset: 0.21, easing: "ease-in-out" },
      { transform: "translate(-2.6px, -1px) scale(1, 1)", opacity: 1, offset: 0.38, easing: "ease-in-out" },
      { transform: "translate(-2.6px, -1px) scale(1.03, 0.09)", opacity: 0.95, offset: 0.45, easing: "ease-in-out" },
      { transform: "translate(-2.4px, -0.9px) scale(1, 1.02)", opacity: 1, offset: 0.54, easing: "ease-in-out" },
      { transform: "translate(0px, 0px) scale(1.02, 0.07)", opacity: 0.92, offset: 0.75, easing: WAKE_EASE },
      { transform: "translate(0px, 0px) scale(1.07, 1.12)", opacity: 1, offset: 0.90, easing: WAKE_EASE },
      { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
    ],
    { duration: WAKE_MS, easing: "linear", fill: "both" },
  ));

  bodyAnim.finished.then(() => {
    resolveWake(true);
    idleAnim = mark.animate(
      [
        { transform: "translateY(0px) scale(1)" },
        { transform: "translateY(-2.5px) scale(1.008)" },
        { transform: "translateY(0px) scale(1)" },
      ],
      { duration: 2200, iterations: Infinity, easing: "ease-in-out" },
    );
  }, () => resolveWake(true));

  window.__evieWaitForWake = () => Promise.all([wakePromise, bakePromise]).then(() => true);

  // Decode the live Retina mainWindow capture into a GPU ImageBitmap before Frame 0 of the dive.
  window.__eviePrepareWorkspaceSnapshot = async (dataUrl) => {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
      workspaceTex = null;
      return false;
    }
    try {
      const img = new Image();
      img.decoding = "sync";
      img.src = dataUrl;
      await img.decode();
      workspaceTex = typeof createImageBitmap === "function" ? await createImageBitmap(img) : img;
      return true;
    } catch {
      workspaceTex = null;
      return false;
    }
  };

  // Act 2: Atomic single-canvas VSync-locked exponential Visor Portal Dive (zero layer desync or tile stalls).
  window.__eviePortalDive = (themeBg) => new Promise((resolve) => {
    let startY = 0;
    let startScale = 1;
    try {
      const m = new DOMMatrixReadOnly(getComputedStyle(mark).transform);
      if (Number.isFinite(m.m42)) startY = m.m42;
      if (Number.isFinite(m.a) && m.a > 0.5 && m.a < 1.5) startScale = m.a;
    } catch {
      startY = 0;
      startScale = 1;
    }

    for (const anim of wakeAnims) anim.cancel();
    wakeAnims.length = 0;
    if (idleAnim) {
      idleAnim.cancel();
      idleAnim = null;
    }

    const fallbackFill =
      typeof themeBg === "string" && themeBg.trim().length > 0 && themeBg !== "transparent"
        ? themeBg
        : FALLBACK_BG;

    const vw = Math.max(320, Math.round(window.innerWidth || 1280));
    const vh = Math.max(240, Math.round(window.innerHeight || 860));
    const dpr = Math.max(1, window.devicePixelRatio || 2);
    portalCanvas.width = Math.round(vw * dpr);
    portalCanvas.height = Math.round(vh * dpr);

    const ctx = portalCanvas.getContext("2d");
    if (!ctx) {
      resolve(true);
      return;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "low";

    // Dynamic clearance so the hollow visor's inner corners sweep completely past all 4 corners
    // before the last quarter of the dive on every display (including 2560x1336 and 4K).
    const portalScale = Math.max(7.8, Math.max(vw / 106, vh / 102) * 1.18);

    const drawFrame = (t) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);

      if (t >= 1) {
        ctx.save();
        roundedRectPath(ctx, 0, 0, vw, vh, 12);
        ctx.clip();
        if (workspaceTex) {
          ctx.drawImage(workspaceTex, 0, 0, vw, vh);
        } else {
          ctx.fillStyle = fallbackFill;
          ctx.fillRect(0, 0, vw, vh);
        }
        ctx.restore();
        return;
      }

      const u = diveCurve(t);
      const s = startScale * Math.pow(portalScale / startScale, u);
      const dy = startY * Math.max(0, 1 - t * 2.8);
      const cx = vw / 2;
      const cy = vh / 2 + dy;

      // 1. Atomic workspace portal clip locked mathematically to the exact same scale \`s\` as diveFrame.
      const hw = Math.min(vw / 2, 66.2 * s);
      const hh = Math.min(vh / 2, 63.6 * s);
      const edgeFill = Math.min(hw / (vw / 2), hh / (vh / 2));
      const cornerBlend = Math.min(1, Math.max(0, (edgeFill - 0.85) / 0.15));
      const rawR = Math.min(hw, hh, 27.5 * s);
      const r = rawR + (12 - rawR) * cornerBlend;

      const clipX = Math.max(0, cx - hw);
      const clipY = Math.max(0, cy - hh);
      const clipW = Math.min(vw, cx + hw) - clipX;
      const clipH = Math.min(vh, cy + hh) - clipY;

      ctx.save();
      roundedRectPath(ctx, clipX, clipY, clipW, clipH, r);
      ctx.clip();

      ctx.fillStyle = "#0b1222";
      ctx.fillRect(clipX, clipY, clipW, clipH);

      if (workspaceTex) {
        const wsScale = 0.88 + 0.12 * wakeCurve(t);
        const wsAlpha = lerpStops(t, [[0, 0], [0.2, 0.68], [0.48, 1], [1, 1]]);
        const drawW = vw * wsScale;
        const drawH = vh * wsScale;
        ctx.globalAlpha = wsAlpha;
        ctx.drawImage(workspaceTex, (vw - drawW) / 2, (vh - drawH) / 2, drawW, drawH);
      } else {
        ctx.globalAlpha = lerpStops(t, [[0, 0], [0.36, 0.45], [0.84, 0.96], [1, 1]]);
        ctx.fillStyle = fallbackFill;
        ctx.fillRect(clipX, clipY, clipW, clipH);
      }

      const auraAlpha = lerpStops(t, [[0, 0.42], [0.36, 0.18], [0.68, 0]]);
      if (auraAlpha > 0.004) {
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(hw, hh) * 1.15);
        grad.addColorStop(0, AURA_CENTER);
        grad.addColorStop(0.46, AURA_MID);
        grad.addColorStop(0.78, "rgba(11, 18, 34, 0)");
        ctx.globalAlpha = auraAlpha;
        ctx.fillStyle = grad;
        ctx.fillRect(clipX, clipY, clipW, clipH);
      }
      ctx.restore();

      const size = 180 * s;

      // 2. Translucent dark dot-matrix visor glass dissolving as we pass through it.
      const screenAlpha = lerpStops(t, [[0, 1], [0.16, 0.68], [0.44, 0.14], [0.64, 0]]);
      if (screenTex && screenAlpha > 0.004) {
        ctx.save();
        ctx.globalAlpha = screenAlpha;
        drawLayerClipped(ctx, screenTex, 540, cx, cy, size, vw, vh);
        ctx.restore();
      }

      // 3. Glowing dot-matrix eyes surging past the camera with forward depth parallax.
      const eyeAlpha = lerpStops(t, [[0, 1], [0.18, 1], [0.5, 0]]);
      if (eyesTex && eyeAlpha > 0.004) {
        const eyeSize = size * (1 + 0.44 * u);
        ctx.save();
        ctx.globalAlpha = eyeAlpha;
        drawLayerClipped(ctx, eyesTex, 540, cx, cy, eyeSize, vw, vh);
        ctx.restore();
      }

      // 4. Subtle luminous rim pulse around the opening visor portal.
      const ringAlpha = lerpStops(t, [[0, 0.7], [0.3, 0.3], [0.6, 0]]);
      if (ringAlpha > 0.004) {
        ctx.save();
        ctx.globalAlpha = ringAlpha;
        ctx.strokeStyle = RING_STROKE;
        ctx.lineWidth = Math.max(1.5, 1.5 * Math.min(s, 3.5));
        const ringScale = 1 + 0.18 * wakeCurve(t);
        const rw = 128 * s * ringScale;
        const rh = 123 * s * ringScale;
        roundedRectPath(ctx, cx - rw / 2, cy - rh / 2, rw, rh, 31 * s * ringScale);
        ctx.stroke();
        ctx.restore();
      }

      // 5. Hollow ceramic chassis + metallic bezel staying opaque until swept cleanly past all 4 corners.
      const frameAlpha = lerpStops(t, [[0, 1], [0.7, 1], [0.88, 0]]);
      if (frameTex && frameAlpha > 0.004) {
        ctx.save();
        ctx.globalAlpha = frameAlpha;
        drawLayerClipped(ctx, frameTex, 540, cx, cy, size, vw, vh);
        ctx.restore();
      }
    };

    // Draw Frame 0 and swap visibility synchronously so Act 1 -> Act 2 has zero blank or double frame.
    drawFrame(0);
    portalCanvas.style.visibility = "visible";
    mark.style.visibility = "hidden";

    let startTs = null;
    const step = (now) => {
      if (startTs === null) startTs = now;
      const t = Math.min(1, (now - startTs) / DIVE_MS);
      drawFrame(t);
      if (t < 1) {
        requestAnimationFrame(step);
      } else {
        resolve(true);
      }
    };
    requestAnimationFrame(step);
  });

  // Act 3: Dissolve pixel-matched stage cleanly once live mainWindow has finished its macOS show spring.
  window.__evieRevealWorkspace = () => {
    const fade = stage.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: DISSOLVE_MS,
      easing: WAKE_EASE,
      fill: "both",
    });
    return fade.finished.then(() => true, () => true);
  };
})();
</script>
</body>
</html>`;
}

function releaseEvieLaunchStageRevealBlock(window?: Electron.BrowserWindow | null): void {
  if (window) {
    revealBlockedWindows.delete(window);
    if (activeBlockedMainWindow === window) {
      activeBlockedMainWindow = null;
    }
    return;
  }
  if (activeBlockedMainWindow !== null) {
    revealBlockedWindows.delete(activeBlockedMainWindow);
    activeBlockedMainWindow = null;
  }
}

/**
 * Returns true while the desktop launch stage owns the screen for `window`, preventing any
 * concurrent activate / IPC / recovery reveal from flashing the main window behind the robot.
 */
export function isEvieLaunchStageBlockingReveal(window: Electron.BrowserWindow): boolean {
  return (
    activeStageWindow !== null &&
    !activeStageWindow.isDestroyed() &&
    revealBlockedWindows.has(window)
  );
}

export function dismissEvieLaunchStage(): void {
  if (failsafeTimer !== null) {
    clearTimeout(failsafeTimer);
    failsafeTimer = null;
  }
  releaseEvieLaunchStageRevealBlock();
  stageReadyPromise = null;
  const win = activeStageWindow;
  activeStageWindow = null;
  if (win && !win.isDestroyed()) {
    try {
      win.destroy();
    } catch {
      // Window may already be tearing down during app quit.
    }
  }
}

export function resetEvieLaunchStageForTests(runtime?: LaunchStageRuntime): void {
  dismissEvieLaunchStage();
  launchStageRuntime = runtime ?? DEFAULT_LAUNCH_STAGE_RUNTIME;
}

function canUseDesktopLaunchStage(input: {
  readonly isPackaged: boolean;
  readonly platform: NodeJS.Platform;
}): boolean {
  if (input.platform !== "darwin") return false;
  const forcePreview = process.env.EVIE_LAUNCH_STAGE === "1";
  if (!input.isPackaged && !forcePreview) return false;
  if (
    launchStageRuntime === DEFAULT_LAUNCH_STAGE_RUNTIME &&
    typeof Electron.BrowserWindow !== "function"
  ) {
    return false;
  }
  if (launchStageRuntime.prefersReducedMotion()) return false;
  return true;
}

/**
 * Opens the standalone floating Dot-Matrix Evie robot on the macOS desktop immediately on cold
 * start or when reopening a closed window from the Dock. No-ops if a stage is already active.
 */
export function showEvieLaunchStageEarly(input: LaunchStageTriggerInput): void {
  if (activeStageWindow !== null && !activeStageWindow.isDestroyed()) return;
  if (!canUseDesktopLaunchStage(input)) return;

  try {
    const dark = launchStageRuntime.shouldUseDarkColors();
    const primaryDisplay = launchStageRuntime.getPrimaryDisplay();
    const allDisplays = launchStageRuntime.getAllDisplays();
    const rect = resolveLaunchStageRect({
      persistedBounds: input.persistedBounds,
      maximized: input.maximized,
      primaryDisplay,
      allDisplays,
    });

    const stageWin = launchStageRuntime.createStageWindow({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      show: false,
      alwaysOnTop: true,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    stageWin.setIgnoreMouseEvents(true);
    activeStageWindow = stageWin;

    // oxlint-disable-next-line effecttsgo/global-timers -- Hard failsafe teardown outside Effect scope.
    failsafeTimer = setTimeout(() => {
      dismissEvieLaunchStage();
    }, FAILSAFE_TIMEOUT_MS);

    stageWin.once("closed", () => {
      if (activeStageWindow === stageWin) {
        dismissEvieLaunchStage();
      }
    });

    stageReadyPromise = new Promise<boolean>((resolve) => {
      const done = (ok: boolean) => resolve(ok);
      stageWin.once("ready-to-show", () => {
        if (stageWin.isDestroyed()) {
          done(false);
          return;
        }
        stageWin.showInactive();
        done(true);
      });
      stageWin.webContents.once("did-fail-load", () => done(false));
      stageWin.once("closed", () => done(false));
    });

    const html = buildLaunchStageHtml({ dark });
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    void stageWin.loadURL(dataUrl).catch(() => {
      dismissEvieLaunchStage();
    });
  } catch {
    dismissEvieLaunchStage();
  }
}

const SUPPRESS_IN_WINDOW_BOOT_JS = `(() => {
  window.__evieDesktopLaunchStageDone = true;
  const existing = document.querySelector("[data-weft-boot]");
  if (existing) existing.remove();
})()`;

/**
 * Ensures any newly created macOS main window (cold start OR reopened after red-button close)
 * uses the floating desktop launch stage and suppresses the in-window white boot overlay early.
 */
export function attachEvieLaunchStageToMainWindow(
  mainWindow: Electron.BrowserWindow,
  input: LaunchStageTriggerInput,
): void {
  showEvieLaunchStageEarly(input);
  if (activeStageWindow === null || activeStageWindow.isDestroyed()) return;
  const alreadyVisible =
    typeof mainWindow.isVisible === "function" ? mainWindow.isVisible() : false;
  if (!alreadyVisible) {
    revealBlockedWindows.add(mainWindow);
    activeBlockedMainWindow = mainWindow;
  }
  try {
    mainWindow.webContents.once("dom-ready", () => {
      if (mainWindow.isDestroyed()) return;
      void mainWindow.webContents.executeJavaScript(SUPPRESS_IN_WINDOW_BOOT_JS).catch(() => {});
    });
    mainWindow.once("closed", () => {
      releaseEvieLaunchStageRevealBlock(mainWindow);
      dismissEvieLaunchStage();
    });
  } catch {
    // Ignore listener attachment errors in lightweight mock environments.
  }
}

const MAIN_WINDOW_READY_PROBE_JS = `(() => new Promise((resolve) => {
  const PRIMARY_CHROME = "[data-app-sidebar], [data-testid='evie-bot-rooms-page'], [role='alert'], form";
  const FALLBACK_READY = "main, [role='main'], button, input, textarea, a[href], h1, h2";
  const isShown = (el) => el.getClientRects().length > 0 && el.closest("[hidden], [aria-hidden='true']") === null;
  const readBg = () => {
    for (const el of [document.getElementById("root"), document.body, document.documentElement]) {
      if (!el) continue;
      const c = getComputedStyle(el).backgroundColor;
      if (c && c !== "transparent" && !/[,/]\\s*0(?:\\.0+)?\\)$/.test(c)) return c;
    }
    return "";
  };
  const suppressInWindowBoot = () => {
    window.__evieDesktopLaunchStageDone = true;
    const existing = document.querySelector("[data-weft-boot]");
    if (existing) existing.remove();
  };
  const waitFontsAndPaint = () => {
    const fonts = document.fonts && document.fonts.ready
      ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 350))])
      : Promise.resolve();
    return fonts.then(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))),
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))),
    );
  };
  const finish = (immediate) => {
    suppressInWindowBoot();
    if (immediate) {
      resolve({ bg: readBg(), immediate: true });
      return;
    }
    void waitFontsAndPaint().then(() => {
      suppressInWindowBoot();
      resolve({ bg: readBg(), immediate: false });
    });
  };
  const startedAt = performance.now();
  const check = () => {
    if (document.getElementById("boot-error")) return "immediate";
    const progress = document.getElementById("boot-shell-progress");
    if (progress && !progress.hidden) return "immediate";
    const shell = document.getElementById("boot-shell");
    const root = document.getElementById("root");
    if ((shell && shell.isConnected) || !root) return null;
    const primary = Array.from(root.querySelectorAll(PRIMARY_CHROME)).find((el) => {
      if (!isShown(el)) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 40 && rect.height > 40;
    });
    if (primary) return "ready";
    if (performance.now() - startedAt >= 900) {
      const fallback = Array.from(root.querySelectorAll(FALLBACK_READY)).some(isShown);
      if (fallback && (root.textContent ?? "").trim().length > 0) return "ready";
    }
    return null;
  };
  suppressInWindowBoot();
  const initial = check();
  if (initial !== null) {
    finish(initial === "immediate");
    return;
  }
  let settled = false;
  const done = (immediate) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    clearTimeout(graceTimer);
    observer.disconnect();
    finish(immediate);
  };
  const timer = setTimeout(() => done(false), ${MAIN_READY_WAIT_MS});
  const graceTimer = setTimeout(() => {
    const state = check();
    if (state !== null) done(state === "immediate");
  }, 950);
  const observer = new MutationObserver(() => {
    const state = check();
    if (state !== null) done(state === "immediate");
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
}))()`;

const WAIT_TWO_FRAMES_JS =
  "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))";

function quoteJsString(value: string): string {
  return `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\n", "")}'`;
}

function boundsEqual(a: LaunchStageRect, b: LaunchStageRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/**
 * Prepares the hidden `mainWindow` for a 1:1 Retina snapshot WITHOUT ever calling `showInactive()`
 * or `maximize()`. On macOS Electron with `backgroundThrottling: false`, Chromium paints the full
 * off-window backing store while `isVisible()` remains strictly `false`, guaranteeing the real
 * main window can never appear behind the floating launch stage before the dive finishes.
 */
function prepareHiddenMainWindowForCapture(
  stageWin: Electron.BrowserWindow,
  mainWindow: Electron.BrowserWindow,
  maximized: boolean,
): void {
  try {
    if (mainWindow.isDestroyed()) return;
    let targetRect: LaunchStageRect;
    if (maximized) {
      const workArea = launchStageRuntime.getDisplayMatching(mainWindow.getBounds()).workArea;
      targetRect = workArea;
      if (
        typeof mainWindow.setBounds === "function" &&
        !boundsEqual(mainWindow.getBounds(), workArea)
      ) {
        mainWindow.setBounds(workArea);
      }
    } else {
      targetRect =
        typeof mainWindow.getContentBounds === "function"
          ? mainWindow.getContentBounds()
          : mainWindow.getBounds();
    }
    if (
      !stageWin.isDestroyed() &&
      typeof stageWin.setBounds === "function" &&
      (typeof stageWin.getBounds !== "function" || !boundsEqual(stageWin.getBounds(), targetRect))
    ) {
      stageWin.setBounds(targetRect);
    }
  } catch {
    // Keep original launch stage rect if bounds sync fails.
  }
}

async function captureMainWindowSnapshot(
  mainWindow: Electron.BrowserWindow,
): Promise<string | null> {
  try {
    if (mainWindow.isDestroyed() || typeof mainWindow.webContents.capturePage !== "function") {
      return null;
    }
    await mainWindow.webContents.executeJavaScript(WAIT_TWO_FRAMES_JS).catch(() => {});
    if (mainWindow.isDestroyed()) return null;
    const image = await mainWindow.webContents.capturePage();
    if (image.isEmpty()) return null;
    const jpeg = image.toJPEG(90);
    if (jpeg.byteLength === 0) return null;
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * Coordinates the silky, zero-white-flash Visor Portal Dive handoff from the floating desktop
 * robot into the already-painted main BrowserWindow. Falls through directly to `revealMain` when
 * no launch stage is active (non-macOS, dev, reduced-motion, or unit tests).
 */
export function handoffEvieLaunchStageToMain<E, R>(
  mainWindow: Electron.BrowserWindow,
  maximized: boolean,
  revealMain: Effect.Effect<void, E, R>,
): Effect.Effect<void, E, R> {
  const stageWin = activeStageWindow;
  if (stageWin === null || stageWin.isDestroyed()) {
    releaseEvieLaunchStageRevealBlock(mainWindow);
    return revealMain;
  }

  revealBlockedWindows.add(mainWindow);
  activeBlockedMainWindow = mainWindow;

  return Effect.gen(function* () {
    const loaded = yield* Effect.promise(async () => {
      try {
        return stageReadyPromise ? await stageReadyPromise : false;
      } catch {
        return false;
      }
    });

    if (!loaded || stageWin.isDestroyed() || mainWindow.isDestroyed()) {
      dismissEvieLaunchStage();
      yield* revealMain;
      return;
    }

    const probe = yield* Effect.promise(async () => {
      try {
        return (await mainWindow.webContents.executeJavaScript(MAIN_WINDOW_READY_PROBE_JS)) as {
          readonly bg?: string;
          readonly immediate?: boolean;
        };
      } catch {
        return { bg: "", immediate: true };
      }
    });

    if (stageWin.isDestroyed() || mainWindow.isDestroyed()) {
      dismissEvieLaunchStage();
      yield* revealMain;
      return;
    }

    if (probe.immediate) {
      dismissEvieLaunchStage();
      yield* revealMain;
      return;
    }

    // Align hidden mainWindow bounds first so React lays out at final size while Act 1 finishes.
    yield* Effect.sync(() => prepareHiddenMainWindowForCapture(stageWin, mainWindow, maximized));

    // Finish the floating robot's tilt+blink wake-up and 3x Retina GPU texture bake BEFORE
    // capturing the workspace snapshot, so the snapshot reflects fully hydrated live UI (~600ms fresher).
    yield* Effect.promise(async () => {
      try {
        await stageWin.webContents.executeJavaScript("window.__evieWaitForWake?.()");
      } catch {
        // Proceed cleanly on evaluation hiccup.
      }
    });

    if (stageWin.isDestroyed() || mainWindow.isDestroyed()) {
      dismissEvieLaunchStage();
      yield* revealMain;
      return;
    }

    const workspaceSnapshot = yield* Effect.promise(() => captureMainWindowSnapshot(mainWindow));

    if (stageWin.isDestroyed() || mainWindow.isDestroyed()) {
      dismissEvieLaunchStage();
      yield* revealMain;
      return;
    }

    yield* Effect.promise(async () => {
      try {
        if (workspaceSnapshot) {
          await stageWin.webContents.executeJavaScript(
            `window.__eviePrepareWorkspaceSnapshot?.(${quoteJsString(workspaceSnapshot)})`,
          );
        }
        if (stageWin.isDestroyed()) return;
        await stageWin.webContents.executeJavaScript(
          `window.__eviePortalDive?.(${quoteJsString(probe.bg ?? "")})`,
        );
      } catch {
        // Fall through cleanly to revealMain on any evaluation hiccup.
      }
    });

    // Only unlock and reveal mainWindow AFTER the visor dive fills 100% of the viewport cleanly.
    releaseEvieLaunchStageRevealBlock(mainWindow);
    yield* revealMain;

    // Keep the opaque 1:1 stageWin shielding mainWindow until macOS AppKit's ~200ms first-show
    // NSWindow zoom-in spring has settled (mainWindow already receives clicks/keys underneath).
    const settleDelayMs = launchStageRuntime.showSettleDelayMs ?? MACOS_SHOW_SETTLE_MS;
    if (settleDelayMs > 0) {
      yield* Effect.sleep(`${settleDelayMs} millis`);
    }

    if (!mainWindow.isDestroyed()) {
      yield* Effect.promise(async () => {
        try {
          await mainWindow.webContents.executeJavaScript(WAIT_TWO_FRAMES_JS);
        } catch {
          // Proceed to dissolve stage cleanly.
        }
      });
    }

    if (!stageWin.isDestroyed()) {
      yield* Effect.promise(async () => {
        try {
          await stageWin.webContents.executeJavaScript("window.__evieRevealWorkspace?.()");
        } catch {
          // Always tear down stage cleanly.
        }
      });
    }

    dismissEvieLaunchStage();
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        releaseEvieLaunchStageRevealBlock(mainWindow);
        dismissEvieLaunchStage();
      }),
    ),
  );
}
