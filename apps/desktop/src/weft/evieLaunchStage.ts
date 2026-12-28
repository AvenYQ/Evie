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

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 860;
const FAILSAFE_TIMEOUT_MS = 15_000;
const MAIN_READY_WAIT_MS = 4_500;
const VISOR_INNER_PATH =
  "M33.6,15.6 L66.4,15.6 C79.8,15.6 85.8,21.4 85.8,35 L85.8,65 C85.8,78.6 79.8,84.4 66.4,84.4 L33.6,84.4 C20.2,84.4 14.2,78.6 14.2,65 L14.2,35 C14.2,21.4 20.2,15.6 33.6,15.6 Z";

let activeStageWindow: Electron.BrowserWindow | null = null;
let failsafeTimer: ReturnType<typeof setTimeout> | null = null;
let stageReadyPromise: Promise<boolean> | null = null;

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

/** Self-contained HTML/WAAPI macOS floating Dot-Matrix robot + live-workspace Visor Portal Dive. */
export function buildLaunchStageHtml(options: {
  readonly dark: boolean;
  readonly surprise?: boolean | undefined;
}): string {
  const accent = options.surprise ? "#ff6ea8" : "#4b92ff";
  const eyeStop0 = options.surprise ? "#fff0f6" : "#eef8ff";
  const eyeStop1 = options.surprise ? "#ff85b3" : "#9bd2ff";
  const eyeStop2 = options.surprise ? "#ff4d8d" : "#5ea4ff";
  const auraCenter = options.surprise ? "#ff9ac2" : "#9ed2ff";
  const auraMid = options.surprise ? "#ff5c9c" : "#4b92ff";
  const fallbackBg = options.dark ? "#101114" : "#f7f7f5";
  const shadowColor = options.dark ? "rgba(0, 0, 0, 0.54)" : "rgba(10, 14, 24, 0.24)";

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
  /* Full-window 1:1 live workspace portal masked to the robot's exact VISOR_INNER squircle so
     diving through the dot-matrix visor reveals the real painted workspace with zero white flash. */
  #portal-svg {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    opacity: 0;
    pointer-events: none;
  }
  #stage-portal-hole {
    transform-box: fill-box;
    transform-origin: 50% 50%;
    transform: scale(0);
    will-change: transform;
  }
  #robot-mark {
    position: relative;
    width: 180px;
    height: 180px;
    transform-origin: 50% 50%;
    will-change: transform, opacity;
  }
  #portal-ring {
    position: absolute;
    inset: 14%;
    border-radius: 26%;
    opacity: 0;
    border: 1.5px solid ${options.surprise ? "rgba(255, 133, 179, 0.72)" : "rgba(124, 194, 255, 0.72)"};
    box-shadow:
      0 0 36px 4px ${options.surprise ? "rgba(255, 77, 141, 0.36)" : "rgba(75, 146, 255, 0.38)"},
      inset 0 0 24px 2px ${options.surprise ? "rgba(255, 196, 218, 0.30)" : "rgba(191, 228, 255, 0.30)"};
    will-change: transform, opacity;
  }
  #robot-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    overflow: visible;
    filter: drop-shadow(0 18px 34px ${shadowColor});
  }
  #boot-body { transform-box: fill-box; transform-origin: 50% 56%; }
  #boot-visor { transform-box: fill-box; transform-origin: 50% 50%; }
  #boot-screen { transform-box: fill-box; transform-origin: 50% 50%; }
  #boot-eyes { transform-box: fill-box; transform-origin: 50% 50%; }
</style>
</head>
<body>
  <div id="stage" data-evie-desktop-launch-stage="true">
    <svg id="portal-svg" viewBox="0 0 1280 860" preserveAspectRatio="none" aria-hidden="true" data-evie-portal-surface="true">
      <defs>
        <mask id="stage-portal-mask">
          <rect id="stage-mask-bg" x="0" y="0" width="1280" height="860" fill="#000000"/>
          <g id="stage-hole-pos">
            <path id="stage-portal-hole" d="${VISOR_INNER_PATH}" fill="#ffffff"/>
          </g>
        </mask>
        <radialGradient id="portal-aura-grad" cx="50%" cy="50%" r="58%">
          <stop offset="0%" stop-color="${auraCenter}" stop-opacity="0.46"/>
          <stop offset="48%" stop-color="${auraMid}" stop-opacity="0.20"/>
          <stop offset="100%" stop-color="#0b1222" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <g mask="url(#stage-portal-mask)">
        <rect id="portal-void" x="0" y="0" width="1280" height="860" fill="#0b1222"/>
        <image id="portal-workspace-img" x="0" y="0" width="1280" height="860" preserveAspectRatio="none" opacity="0"/>
        <rect id="portal-fallback-fill" x="0" y="0" width="1280" height="860" fill="${fallbackBg}" opacity="0"/>
        <rect id="portal-aura" x="0" y="0" width="1280" height="860" fill="url(#portal-aura-grad)" opacity="0"/>
      </g>
    </svg>
    <div id="robot-mark" data-evie-launch-mark="true">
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
          <g mask="url(#frame-cutout)">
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
  const DIVE_EASE = "cubic-bezier(0.64, 0.04, 0.26, 1)";
  const WAKE_MS = 920;
  const DIVE_MS = 560;
  const DISSOLVE_MS = 85;
  const MARK_SIZE = 180;

  const stage = document.getElementById("stage");
  const mark = document.getElementById("robot-mark");
  const ring = document.getElementById("portal-ring");
  const body = document.getElementById("boot-body");
  const visor = document.getElementById("boot-visor");
  const screen = document.getElementById("boot-screen");
  const eyes = document.getElementById("boot-eyes");
  const portalSvg = document.getElementById("portal-svg");
  const maskBg = document.getElementById("stage-mask-bg");
  const holePos = document.getElementById("stage-hole-pos");
  const portalHole = document.getElementById("stage-portal-hole");
  const portalVoid = document.getElementById("portal-void");
  const portalWorkspaceImg = document.getElementById("portal-workspace-img");
  const portalFallbackFill = document.getElementById("portal-fallback-fill");
  const portalAura = document.getElementById("portal-aura");

  let idleAnim = null;
  let hasWorkspaceSnapshot = false;
  let resolveWake;
  const wakePromise = new Promise((r) => { resolveWake = r; });

  // Act 1: Poised float-in -> curious head-tilt with 3-layer parallax -> double-blink -> awake spark.
  const wakeAnims = [];
  wakeAnims.push(mark.animate(
    [
      { transform: "translateY(10px) scale(0.84)", opacity: 0 },
      { transform: "translateY(0) scale(1)", opacity: 1 },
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

  window.__evieWaitForWake = () => wakePromise;

  // Pre-decode the live mainWindow snapshot before Frame 0 of the dive so the real workspace
  // appears immediately behind the translucent dot-matrix visor with zero decode or white flash.
  window.__eviePrepareWorkspaceSnapshot = async (dataUrl) => {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
      hasWorkspaceSnapshot = false;
      return false;
    }
    try {
      const probe = new Image();
      probe.src = dataUrl;
      await probe.decode();
      portalWorkspaceImg.setAttribute("href", dataUrl);
      hasWorkspaceSnapshot = true;
      await new Promise((r) => requestAnimationFrame(() => r(true)));
      return true;
    } catch {
      hasWorkspaceSnapshot = false;
      return false;
    }
  };

  // Act 2: Dive straight through the glowing dot-matrix visor into the live 1:1 workspace.
  window.__eviePortalDive = (themeBg) => {
    for (const anim of wakeAnims) anim.cancel();
    wakeAnims.length = 0;
    if (idleAnim) {
      idleAnim.cancel();
      idleAnim = null;
    }
    if (typeof themeBg === "string" && themeBg.trim().length > 0 && themeBg !== "transparent") {
      portalFallbackFill.setAttribute("fill", themeBg);
    }

    const vw = Math.max(320, Math.round(window.innerWidth || 1280));
    const vh = Math.max(240, Math.round(window.innerHeight || 860));
    portalSvg.setAttribute("viewBox", "0 0 " + vw + " " + vh);
    for (const el of [maskBg, portalVoid, portalWorkspaceImg, portalFallbackFill, portalAura]) {
      el.setAttribute("width", String(vw));
      el.setAttribute("height", String(vh));
    }
    const visorScale = (MARK_SIZE / 100) * 1.012;
    holePos.setAttribute(
      "transform",
      "translate(" + (vw / 2).toFixed(2) + " " + (vh / 2).toFixed(2) + ") scale(" + visorScale.toFixed(5) + ") translate(-50 -50)",
    );

    const holeW = MARK_SIZE * 0.716;
    const holeH = MARK_SIZE * 0.688;
    const portalScale = Math.max(6.5, Math.hypot(vw / holeW, vh / holeH) * 1.22);

    portalSvg.style.opacity = "1";
    if (hasWorkspaceSnapshot) {
      portalWorkspaceImg.setAttribute("opacity", "1");
      portalFallbackFill.setAttribute("opacity", "0");
    } else {
      portalWorkspaceImg.setAttribute("opacity", "0");
      portalFallbackFill.animate(
        [
          { opacity: 0 },
          { opacity: 0.45, offset: 0.36 },
          { opacity: 0.94, offset: 0.84 },
          { opacity: 0.96 },
        ],
        { duration: DIVE_MS, easing: DIVE_EASE, fill: "both" },
      );
    }

    const expandAnim = portalHole.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(" + portalScale.toFixed(2) + ")" },
      ],
      { duration: DIVE_MS, easing: DIVE_EASE, fill: "both" },
    );

    portalAura.animate(
      [
        { opacity: 0.52 },
        { opacity: 0.24, offset: 0.38 },
        { opacity: 0, offset: 0.72 },
        { opacity: 0 },
      ],
      { duration: DIVE_MS, easing: "ease-out", fill: "both" },
    );

    mark.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(" + portalScale.toFixed(2) + ")" },
      ],
      { duration: DIVE_MS, easing: DIVE_EASE, fill: "both" },
    );

    mark.animate(
      [
        { opacity: 1 },
        { opacity: 1, offset: 0.72 },
        { opacity: 0 },
      ],
      { duration: DIVE_MS, easing: "ease-out", fill: "both" },
    );

    screen.animate(
      [
        { opacity: 1 },
        { opacity: 0.64, offset: 0.24 },
        { opacity: 0.12, offset: 0.56 },
        { opacity: 0, offset: 0.74 },
        { opacity: 0 },
      ],
      { duration: DIVE_MS, easing: "linear", fill: "both" },
    );

    eyes.animate(
      [
        { transform: "scale(1)", opacity: 1, easing: "ease-out" },
        { transform: "scale(1.18)", opacity: 1, offset: 0.24, easing: "ease-in" },
        { transform: "scale(1.52)", opacity: 0, offset: 0.56 },
        { transform: "scale(1.52)", opacity: 0 },
      ],
      { duration: DIVE_MS, easing: "linear", fill: "both" },
    );

    ring.animate(
      [
        { transform: "scale(0.96)", opacity: 0.8 },
        { transform: "scale(1.06)", opacity: 0.5, offset: 0.44 },
        { transform: "scale(1.15)", opacity: 0 },
      ],
      { duration: Math.round(DIVE_MS * 0.8), easing: DIVE_EASE, fill: "both" },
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

export function dismissEvieLaunchStage(): void {
  if (failsafeTimer !== null) {
    clearTimeout(failsafeTimer);
    failsafeTimer = null;
  }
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

export function resetEvieLaunchStageForTests(): void {
  dismissEvieLaunchStage();
}

function canUseDesktopLaunchStage(input: {
  readonly isPackaged: boolean;
  readonly platform: NodeJS.Platform;
}): boolean {
  if (input.platform !== "darwin") return false;
  const forcePreview = process.env.EVIE_LAUNCH_STAGE === "1";
  if (!input.isPackaged && !forcePreview) return false;
  if (typeof Electron.BrowserWindow !== "function") return false;
  try {
    const sysPrefs = Electron.systemPreferences as unknown as {
      readonly prefersReducedMotion?: () => boolean;
    };
    if (sysPrefs?.prefersReducedMotion?.() === true) return false;
  } catch {
    // Proceed when preference query is unavailable.
  }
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
    const dark = Electron.nativeTheme?.shouldUseDarkColors ?? false;
    const primaryDisplay = Electron.screen.getPrimaryDisplay();
    const allDisplays = Electron.screen.getAllDisplays();
    const rect = resolveLaunchStageRect({
      persistedBounds: input.persistedBounds,
      maximized: input.maximized,
      primaryDisplay,
      allDisplays,
    });

    const stageWin = new Electron.BrowserWindow({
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
  try {
    mainWindow.webContents.once("dom-ready", () => {
      if (mainWindow.isDestroyed()) return;
      void mainWindow.webContents.executeJavaScript(SUPPRESS_IN_WINDOW_BOOT_JS).catch(() => {});
    });
    mainWindow.once("closed", () => {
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

function setMainWindowOpacitySafe(window: Electron.BrowserWindow, opacity: number): void {
  try {
    if (!window.isDestroyed() && typeof window.setOpacity === "function") {
      window.setOpacity(opacity);
    }
  } catch {
    // Platform or mock window may not support setOpacity.
  }
}

function showMainWindowInactiveSafe(window: Electron.BrowserWindow): boolean {
  try {
    if (window.isDestroyed() || typeof window.showInactive !== "function") return false;
    window.showInactive();
    return true;
  } catch {
    return false;
  }
}

function syncStageBounds(
  stageWin: Electron.BrowserWindow,
  mainWindow: Electron.BrowserWindow,
  maximized: boolean,
): void {
  try {
    const contentBounds =
      typeof mainWindow.getContentBounds === "function"
        ? mainWindow.getContentBounds()
        : mainWindow.getBounds();
    const targetRect =
      maximized && contentBounds.width <= 0
        ? Electron.screen.getDisplayMatching(mainWindow.getBounds()).workArea
        : contentBounds;
    stageWin.setBounds(targetRect);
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
    const jpeg = image.toJPEG(94);
    if (jpeg.byteLength === 0) return null;
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch {
    return null;
  }
}

function prepareInvisibleMainWindowForCapture(
  stageWin: Electron.BrowserWindow,
  mainWindow: Electron.BrowserWindow,
  maximized: boolean,
): boolean {
  try {
    if (mainWindow.isDestroyed() || typeof mainWindow.setOpacity !== "function") {
      syncStageBounds(stageWin, mainWindow, maximized);
      return false;
    }
    setMainWindowOpacitySafe(mainWindow, 0);
    if (maximized && typeof mainWindow.maximize === "function") {
      mainWindow.maximize();
    }
    syncStageBounds(stageWin, mainWindow, maximized);
    return showMainWindowInactiveSafe(mainWindow);
  } catch {
    setMainWindowOpacitySafe(mainWindow, 1);
    return false;
  }
}

/**
 * Coordinates the zero-white-flash Visor Portal Dive handoff from the floating desktop robot
 * into the already-painted main BrowserWindow. Falls through directly to `revealMain` when no
 * launch stage is active (non-macOS, dev, reduced-motion, or unit tests).
 */
export function handoffEvieLaunchStageToMain<E, R>(
  mainWindow: Electron.BrowserWindow,
  maximized: boolean,
  revealMain: Effect.Effect<void, E, R>,
): Effect.Effect<void, E, R> {
  const stageWin = activeStageWindow;
  if (stageWin === null || stageWin.isDestroyed()) {
    return revealMain;
  }

  let opacityHidden = false;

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

    // Map mainWindow at opacity 0 behind stageWin so Chromium paints its real Retina surface
    // invisibly, then capture that 1:1 live frame to project directly inside the robot's visor.
    opacityHidden = yield* Effect.sync(() =>
      prepareInvisibleMainWindowForCapture(stageWin, mainWindow, maximized),
    );
    const workspaceSnapshot = opacityHidden
      ? yield* Effect.promise(() => captureMainWindowSnapshot(mainWindow))
      : null;

    if (stageWin.isDestroyed() || mainWindow.isDestroyed()) {
      setMainWindowOpacitySafe(mainWindow, 1);
      opacityHidden = false;
      dismissEvieLaunchStage();
      yield* revealMain;
      return;
    }

    // Finish the floating robot's tilt+blink wake-up and pre-decode the live workspace frame,
    // then dive straight through the translucent dot-matrix visor into the real workspace.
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

    setMainWindowOpacitySafe(mainWindow, 1);
    opacityHidden = false;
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
        if (opacityHidden) {
          setMainWindowOpacitySafe(mainWindow, 1);
          opacityHidden = false;
        }
        dismissEvieLaunchStage();
      }),
    ),
  );
}
