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
}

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
 * Self-contained macOS floating Dot-Matrix robot + pure-GPU exponential Visor Portal Dive.
 * Pre-bakes the 3 robot dive layers into 3x Retina GPU canvases during Act 1 and clips the
 * captured workspace with hardware `clip-path: inset()` (zero live SVG masks or blurs during dive).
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
  /* Pure-GPU hardware clipped live-workspace portal (zero SVG <mask> CPU rasterization!). */
  #portal-clip {
    position: fixed;
    inset: 0;
    overflow: hidden;
    border-radius: 12px;
    opacity: 0;
    background: #0b1222;
    clip-path: inset(calc(50% - 63px) calc(50% - 66px) round 32px);
    will-change: clip-path, opacity;
    transform: translateZ(0);
    pointer-events: none;
  }
  #portal-workspace-img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: fill;
    display: block;
    opacity: 0;
    transform-origin: 50% 50%;
    will-change: transform, opacity;
    transform: translateZ(0);
  }
  #portal-fallback-fill {
    position: absolute;
    inset: 0;
    opacity: 0;
    background: ${fallbackBg};
    will-change: opacity;
  }
  #portal-aura {
    position: absolute;
    inset: 0;
    opacity: 0;
    background: radial-gradient(
      circle at 50% 50%,
      ${auraCenter} 0%,
      ${auraMid} 46%,
      rgba(11, 18, 34, 0) 76%
    );
    will-change: opacity;
  }
  #robot-mark {
    position: relative;
    width: 180px;
    height: 180px;
    transform-origin: 50% 50%;
    will-change: transform, opacity;
  }
  /* Dedicated static resting shadow so no CSS drop-shadow blur ever rescales during the dive. */
  #robot-shadow {
    position: absolute;
    inset: 10px;
    border-radius: 42px;
    box-shadow: 0 22px 42px -4px ${shadowColor}, 0 8px 18px -4px ${shadowColor};
    will-change: opacity;
    pointer-events: none;
  }
  #portal-ring {
    position: absolute;
    inset: 14%;
    border-radius: 26%;
    opacity: 0;
    border: 1.5px solid ${options.surprise ? "rgba(255, 133, 179, 0.72)" : "rgba(124, 194, 255, 0.72)"};
    box-shadow:
      0 0 28px 2px ${options.surprise ? "rgba(255, 77, 141, 0.34)" : "rgba(75, 146, 255, 0.36)"},
      inset 0 0 18px 2px ${options.surprise ? "rgba(255, 196, 218, 0.28)" : "rgba(191, 228, 255, 0.28)"};
    will-change: transform, opacity;
    transform: translateZ(0);
  }
  #robot-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    overflow: visible;
  }
  #dive-rig {
    position: absolute;
    inset: 0;
    visibility: hidden;
    pointer-events: none;
  }
  .dive-layer {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    transform-origin: 50% 50%;
    will-change: transform, opacity;
    transform: translateZ(0);
  }
  #boot-body { transform-box: fill-box; transform-origin: 50% 56%; }
  #boot-visor { transform-box: fill-box; transform-origin: 50% 50%; }
  #boot-screen { transform-box: fill-box; transform-origin: 50% 50%; }
  #boot-eyes { transform-box: fill-box; transform-origin: 50% 50%; }
</style>
</head>
<body>
  <div id="stage" data-evie-desktop-launch-stage="true">
    <div id="portal-clip" data-evie-portal-surface="true">
      <img id="portal-workspace-img" alt="" decoding="sync" />
      <div id="portal-fallback-fill"></div>
      <div id="portal-aura"></div>
    </div>
    <div id="robot-mark" data-evie-launch-mark="true">
      <div id="robot-shadow" aria-hidden="true"></div>
      <div id="portal-ring" data-evie-portal-ring="true"></div>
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
      <!-- Pre-baked 3x Retina RGBA GPU textures swapped in for Act 2 so zero live SVG filters/masks run during zoom. -->
      <div id="dive-rig" aria-hidden="true">
        <canvas id="dive-screen" class="dive-layer" width="540" height="540"></canvas>
        <canvas id="dive-eyes" class="dive-layer" width="540" height="540"></canvas>
        <canvas id="dive-frame" class="dive-layer" width="540" height="540"></canvas>
      </div>
    </div>
  </div>
<script>
(() => {
  const WAKE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
  const WAKE_MS = 920;
  const DIVE_MS = 640;
  const DISSOLVE_MS = 85;
  const DIVE_SAMPLES = 28;

  const stage = document.getElementById("stage");
  const mark = document.getElementById("robot-mark");
  const shadow = document.getElementById("robot-shadow");
  const ring = document.getElementById("portal-ring");
  const robotSvg = document.getElementById("robot-svg");
  const body = document.getElementById("boot-body");
  const visor = document.getElementById("boot-visor");
  const screen = document.getElementById("boot-screen");
  const eyes = document.getElementById("boot-eyes");
  const diveRig = document.getElementById("dive-rig");
  const diveScreen = document.getElementById("dive-screen");
  const diveEyes = document.getElementById("dive-eyes");
  const diveFrame = document.getElementById("dive-frame");
  const portalClip = document.getElementById("portal-clip");
  const portalWorkspaceImg = document.getElementById("portal-workspace-img");
  const portalFallbackFill = document.getElementById("portal-fallback-fill");
  const portalAura = document.getElementById("portal-aura");

  let idleAnim = null;
  let hasWorkspaceSnapshot = false;
  let bakedReady = false;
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
  const diveCurve = makeBezier(0.42, 0.0, 0.18, 1.0);

  // Pre-rasterize the 3 robot dive layers into flat 540x540 GPU canvases while Act 1 runs.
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

      const drawSvg = (canvas, markup) => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          }
          resolve(true);
        };
        img.onerror = () => resolve(false);
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
      });

      const ok = await Promise.all([
        drawSvg(diveScreen, screenMarkup),
        drawSvg(diveEyes, eyesMarkup),
        drawSvg(diveFrame, frameMarkup),
      ]);
      bakedReady = ok.every(Boolean);
    } catch {
      bakedReady = false;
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

  // Pre-decode the live mainWindow snapshot before Frame 0 of the dive so the real workspace
  // sits ready on the GPU right behind the translucent dot-matrix visor with zero decode hitch.
  window.__eviePrepareWorkspaceSnapshot = async (dataUrl) => {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
      hasWorkspaceSnapshot = false;
      return false;
    }
    try {
      portalWorkspaceImg.src = dataUrl;
      await portalWorkspaceImg.decode();
      hasWorkspaceSnapshot = true;
      await new Promise((r) => requestAnimationFrame(() => r(true)));
      return true;
    } catch {
      hasWorkspaceSnapshot = false;
      return false;
    }
  };

  // Act 2: Silky 120fps pure-GPU exponential zoom straight through the dot-matrix visor into 1:1 workspace.
  window.__eviePortalDive = (themeBg) => {
    // Capture current idle breathing offset so Act 1 -> Act 2 bridges seamlessly with zero snap.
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
    if (typeof themeBg === "string" && themeBg.trim().length > 0 && themeBg !== "transparent") {
      portalFallbackFill.style.background = themeBg;
    }

    const vw = Math.max(320, Math.round(window.innerWidth || 1280));
    const vh = Math.max(240, Math.round(window.innerHeight || 860));
    // Guarantee the hollow visor's rounded inner corners clear all 4 viewport corners on every
    // display size (including 2560x1336 and 4K) before the bezel fades out off-screen.
    const portalScale = Math.max(7.2, Math.max(vw / 110, vh / 105) * 1.12);

    // Swap in pre-baked 3x Retina GPU canvases so zero SVG masks/blurs run on the compositor.
    if (bakedReady) {
      robotSvg.style.visibility = "hidden";
      diveRig.style.visibility = "visible";
    }

    shadow.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 140,
      easing: "ease-out",
      fill: "both",
    });

    const clipFrames = [];
    const bezelFrames = [];
    const eyeFrames = [];
    for (let i = 0; i <= DIVE_SAMPLES; i++) {
      const t = i / DIVE_SAMPLES;
      const u = diveCurve(t);
      const s = startScale * Math.pow(portalScale / startScale, u);
      const dy = startY * Math.max(0, 1 - t * 2.8);
      // Tuck clip strictly inside the metallic bezel (inner visor 64.44/61.92, outer bezel 68.4/65.88)
      // so zero pixels of the workspace ever peek outside the zooming robot frame.
      const hw = Math.min(vw / 2, 66.2 * s);
      const hh = Math.min(vh / 2, 63.6 * s);
      const insetX = Math.max(0, vw / 2 - hw);
      const insetY = Math.max(0, vh / 2 - hh);
      const edgeFill = Math.min(hw / (vw / 2), hh / (vh / 2));
      const cornerBlend = Math.min(1, Math.max(0, (edgeFill - 0.85) / 0.15));
      const rawR = Math.min(hw, hh, 27.5 * s);
      const r = rawR + (12 - rawR) * cornerBlend;

      clipFrames.push({
        offset: t,
        clipPath:
          "inset(" +
          insetY.toFixed(1) +
          "px " +
          insetX.toFixed(1) +
          "px round " +
          r.toFixed(1) +
          "px)",
      });

      const bezelTransform =
        "translate3d(0px, " + dy.toFixed(2) + "px, 0px) scale(" + s.toFixed(4) + ")";
      bezelFrames.push({ offset: t, transform: bezelTransform });

      const eyeScale = s * (1 + 0.44 * u);
      eyeFrames.push({
        offset: t,
        transform:
          "translate3d(0px, " + dy.toFixed(2) + "px, 0px) scale(" + eyeScale.toFixed(4) + ")",
      });
    }

    portalClip.animate(
      [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1 }],
      { duration: DIVE_MS, easing: "linear", fill: "both" },
    );
    if (hasWorkspaceSnapshot) {
      portalFallbackFill.style.opacity = "0";
      portalWorkspaceImg.animate(
        [
          { transform: "translateZ(0) scale(0.86)" },
          { transform: "translateZ(0) scale(1)" },
        ],
        { duration: DIVE_MS, easing: WAKE_EASE, fill: "both" },
      );
      portalWorkspaceImg.animate(
        [
          { opacity: 0 },
          { opacity: 0.62, offset: 0.22 },
          { opacity: 1, offset: 0.52 },
          { opacity: 1 },
        ],
        { duration: DIVE_MS, easing: "linear", fill: "both" },
      );
    } else {
      portalWorkspaceImg.style.opacity = "0";
      portalFallbackFill.animate(
        [
          { opacity: 0 },
          { opacity: 0.45, offset: 0.36 },
          { opacity: 0.96, offset: 0.84 },
          { opacity: 0.98 },
        ],
        { duration: DIVE_MS, easing: WAKE_EASE, fill: "both" },
      );
    }

    const expandAnim = portalClip.animate(clipFrames, {
      duration: DIVE_MS,
      easing: "linear",
      fill: "both",
    });

    portalAura.animate(
      [
        { opacity: 0.48 },
        { opacity: 0.24, offset: 0.38 },
        { opacity: 0, offset: 0.72 },
        { opacity: 0 },
      ],
      { duration: DIVE_MS, easing: "ease-out", fill: "both" },
    );

    if (bakedReady) {
      diveFrame.animate(bezelFrames, { duration: DIVE_MS, easing: "linear", fill: "both" });
      diveFrame.animate(
        [{ opacity: 1 }, { opacity: 1, offset: 0.88 }, { opacity: 0, offset: 0.98 }, { opacity: 0 }],
        { duration: DIVE_MS, easing: "linear", fill: "both" },
      );

      diveScreen.animate(bezelFrames, { duration: DIVE_MS, easing: "linear", fill: "both" });
      diveScreen.animate(
        [
          { opacity: 1 },
          { opacity: 0.78, offset: 0.16 },
          { opacity: 0.18, offset: 0.46 },
          { opacity: 0, offset: 0.68 },
          { opacity: 0 },
        ],
        { duration: DIVE_MS, easing: "linear", fill: "both" },
      );

      diveEyes.animate(eyeFrames, { duration: DIVE_MS, easing: "linear", fill: "both" });
      diveEyes.animate(
        [{ opacity: 1 }, { opacity: 1, offset: 0.2 }, { opacity: 0, offset: 0.54 }, { opacity: 0 }],
        { duration: DIVE_MS, easing: "linear", fill: "both" },
      );
    } else {
      mark.animate(bezelFrames, { duration: DIVE_MS, easing: "linear", fill: "both" });
      mark.animate(
        [{ opacity: 1 }, { opacity: 1, offset: 0.88 }, { opacity: 0, offset: 0.98 }, { opacity: 0 }],
        { duration: DIVE_MS, easing: "linear", fill: "both" },
      );
      screen.animate(
        [
          { opacity: 1 },
          { opacity: 0.78, offset: 0.16 },
          { opacity: 0.18, offset: 0.46 },
          { opacity: 0, offset: 0.68 },
          { opacity: 0 },
        ],
        { duration: DIVE_MS, easing: "linear", fill: "both" },
      );
      eyes.animate(
        [{ opacity: 1 }, { opacity: 1, offset: 0.2 }, { opacity: 0, offset: 0.54 }, { opacity: 0 }],
        { duration: DIVE_MS, easing: "linear", fill: "both" },
      );
    }

    ring.animate(
      [
        { transform: "translateZ(0) scale(0.96)", opacity: 0.75 },
        { transform: "translateZ(0) scale(1.12)", opacity: 0.36, offset: 0.4 },
        { transform: "translateZ(0) scale(1.24)", opacity: 0 },
      ],
      { duration: Math.round(DIVE_MS * 0.74), easing: WAKE_EASE, fill: "both" },
    );

    return expandAnim.finished.then(() => true, () => true);
  };

  // Act 3: Lift pixel-matched stage cleanly once live mainWindow sits painted directly underneath.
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

    // Align bounds and capture a 1:1 Retina snapshot while mainWindow remains strictly unshown
    // (`isVisible() === false`), so nothing can ever appear behind the floating robot.
    yield* Effect.sync(() => prepareHiddenMainWindowForCapture(stageWin, mainWindow, maximized));
    const workspaceSnapshot = yield* Effect.promise(() => captureMainWindowSnapshot(mainWindow));

    if (stageWin.isDestroyed() || mainWindow.isDestroyed()) {
      dismissEvieLaunchStage();
      yield* revealMain;
      return;
    }

    // Finish the floating robot's tilt+blink wake-up, bake 3x Retina dive layers, and pre-decode
    // the live workspace snapshot before Frame 0 of the pure-GPU exponential portal dive begins.
    yield* Effect.promise(async () => {
      try {
        await Promise.all([
          stageWin.webContents.executeJavaScript("window.__evieWaitForWake?.()"),
          workspaceSnapshot
            ? stageWin.webContents.executeJavaScript(
                `window.__eviePrepareWorkspaceSnapshot?.(${quoteJsString(workspaceSnapshot)})`,
              )
            : Promise.resolve(false),
        ]);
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
