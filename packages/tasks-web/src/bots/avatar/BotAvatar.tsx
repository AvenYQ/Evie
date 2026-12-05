import { useEffect, useId, useMemo, useRef } from "react";
import type { BotAppearance, BotAvatarEngineId } from "@t3tools/tasks-contracts/v1";
import {
  fluffy,
  glass,
  grok,
  liveFrame,
  mountAvatar,
  mountCanvas,
  paintCanvas,
  trackPointer,
  type GrokAvatarController,
  type OpenBotMaterial,
  type OpenBotMountedAvatar,
} from "../../../vendor/avatarEngines.mjs";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import {
  grokShapeFor,
  grokStateForState,
  openBotDefFor,
  openBotStateForState,
  resolveBotAvatarConfig,
  type BotAvatarState,
} from "./avatarCatalog.ts";

let cachedWebGl2Support: boolean | null = null;
let pointerTrackerStarted = false;
const GROK_STATIC_SVG_PLACEHOLDER_ID = "__EVIE_GK_PREVIEW__";
const GROK_STATIC_SVG_CACHE = new Map<string, string>();
const MAX_GROK_STATIC_SVG_CACHE = 160;

function renderCachedGrokPreviewSvg(
  shape: string,
  color: string,
  size: number,
  targetId: string,
): string | null {
  const key = `${shape}|${color}|${size}`;
  let template = GROK_STATIC_SVG_CACHE.get(key);
  if (template === undefined) {
    try {
      template = grok.renderAvatarSvg({
        id: GROK_STATIC_SVG_PLACEHOLDER_ID,
        shape,
        color,
        state: "idle",
        size,
        fill: 0.78,
        isStatic: true,
      });
      if (GROK_STATIC_SVG_CACHE.size >= MAX_GROK_STATIC_SVG_CACHE) {
        const oldest = GROK_STATIC_SVG_CACHE.keys().next().value;
        if (oldest !== undefined) GROK_STATIC_SVG_CACHE.delete(oldest);
      }
      GROK_STATIC_SVG_CACHE.set(key, template);
    } catch {
      return null;
    }
  }
  return template.replaceAll(GROK_STATIC_SVG_PLACEHOLDER_ID, targetId);
}

function ensurePointerTracker() {
  if (pointerTrackerStarted || typeof window === "undefined") return;
  pointerTrackerStarted = true;
  try {
    trackPointer();
  } catch {
    // Headless or restricted DOM environments may not support global pointer listeners.
  }
}

function hasWebGl2(): boolean {
  if (cachedWebGl2Support !== null) return cachedWebGl2Support;
  if (typeof document === "undefined") {
    cachedWebGl2Support = false;
    return false;
  }
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) {
      cachedWebGl2Support = false;
      return false;
    }
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(
      (debugInfo
        ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER)) ?? "",
    );
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    cachedWebGl2Support = !/swiftshader|llvmpipe|softpipe|software/i.test(renderer);
  } catch {
    cachedWebGl2Support = false;
  }
  return cachedWebGl2Support;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function openBotMaterialFor(
  engine: "openbot-fluffy" | "openbot-glass" | "openbot-flat",
): OpenBotMaterial {
  if (engine === "openbot-flat" || !hasWebGl2()) return "flat";
  return engine === "openbot-fluffy" ? fluffy : glass;
}

export interface BotAvatarProps {
  readonly botId: string;
  readonly appearance: BotAppearance | null | undefined;
  readonly size?: number;
  readonly state?: BotAvatarState;
  /** Live 60fps animation. When false, renders a lightweight still frame and wakes on hover or non-idle state. */
  readonly live?: boolean;
  /** Enables pointer gaze tracking and playful click reaction on interactive stages. */
  readonly interactive?: boolean;
  readonly className?: string;
}

/**
 * Dual-engine animated Bot avatar backed by MIT `open-bot-avatar` (WebGL2 fluffy/glass/flat)
 * and `grok-bot-avatar-engine` (3D-projected SVG bodies + cut-out eyes).
 */
export function BotAvatar({
  botId,
  appearance,
  size = 32,
  state = "idle",
  live = false,
  interactive = false,
  className,
}: BotAvatarProps) {
  const reactId = useId();
  const safeId = reactId.replaceAll(/[^a-zA-Z0-9_-]/g, "");
  const hostRef = useRef<HTMLDivElement | null>(null);
  const grokControllerRef = useRef<GrokAvatarController | null>(null);
  const openBotMountedRef = useRef<OpenBotMountedAvatar | null>(null);

  const config = resolveBotAvatarConfig(botId, appearance);
  const reducedMotion = prefersReducedMotion();
  const shouldAnimate = !reducedMotion && (live || state !== "idle");
  // Static small avatars (sidebar rows, task pills, mention cards, peer badges) render as pure
  // lightweight SVG instead of synchronously allocating 2D canvases and baking 3D WebGL2 meshes.
  const useLightweightStatic = !shouldAnimate && size <= 28;
  // Static mode repaints directly per state; animated engines mount into the latest state ref
  // and blend subsequent state updates in place without tearing down WebGL2/SVG canvases.
  const latestStateRef = useRef(state);
  const staticStateKey: BotAvatarState | "live" = shouldAnimate ? "live" : state;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts imperative WebGL2/SVG avatar engines into the host DOM element and cleans up on unmount or appearance change
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (useLightweightStatic) {
      host.replaceChildren();
      grokControllerRef.current = null;
      openBotMountedRef.current = null;
      return;
    }
    host.replaceChildren();
    grokControllerRef.current = null;
    openBotMountedRef.current = null;
    const mountState = staticStateKey === "live" ? latestStateRef.current : staticStateKey;

    if (config.engine === "grok") {
      const shape = grokShapeFor(config.icon);
      const grokState = grokStateForState(mountState);
      const pinnedHex = grok.pinnedColor(shape);
      const color = (pinnedHex ? grok.colorValue(pinnedHex) : null) ?? config.color;
      if (!shouldAnimate) {
        try {
          const svg = grok.renderAvatarSvg({
            id: `evie-gk-${safeId}`,
            shape,
            color,
            state: grokState,
            size,
            fill: 0.76,
            isStatic: true,
          });
          host.innerHTML = svg;
          const svgEl = host.firstElementChild;
          if (svgEl instanceof SVGElement) {
            svgEl.style.width = "100%";
            svgEl.style.height = "100%";
            svgEl.style.display = "block";
          }
          return () => {
            host.replaceChildren();
          };
        } catch {
          // Fall through to live controller below if static SVG fails.
        }
      }
      try {
        // Omit `isEmphasized`: upstream grok-bot-avatar-engine's extracted setEmphasis path references an unextracted `po` symbol.
        const controller = grok.createAvatar(host, {
          id: `evie-gk-${safeId}`,
          shape,
          color,
          state: grokState,
          size,
          fill: 0.76,
          maxFrameRate: 30,
          isPlaying: shouldAnimate,
          isFollowingPointer: interactive,
        });
        grokControllerRef.current = controller;
        return () => {
          grokControllerRef.current = null;
          try {
            controller.destroy();
          } catch {
            // Ignore cleanup errors on detached nodes.
          }
          host.replaceChildren();
        };
      } catch {
        return;
      }
    }

    const def = openBotDefFor(config.icon);
    const obState = openBotStateForState(mountState);
    const material = openBotMaterialFor(config.engine);

    if (!shouldAnimate) {
      try {
        const frame = liveFrame(def, {
          color: config.color,
          state: obState,
          mood: "neutral",
          size,
          reducedMotion: true,
        });
        const surface = mountCanvas(host, `${def.id}|6`, def, 6);
        paintCanvas(surface, frame, size, frame.color, frame.ink, material);
        return () => {
          host.replaceChildren();
        };
      } catch {
        // Fall through to mountAvatar if instant canvas paint is unavailable.
      }
    }

    try {
      if (interactive) ensurePointerTracker();
      const mounted = mountAvatar(host, {
        definition: def,
        color: config.color,
        material,
        state: obState,
        mood: "neutral",
        followPointer: interactive,
        still: !shouldAnimate,
        label: "",
      });
      openBotMountedRef.current = mounted;
      return () => {
        openBotMountedRef.current = null;
        try {
          mounted.destroy();
        } catch {
          // Ignore cleanup errors on detached nodes.
        }
        host.replaceChildren();
      };
    } catch {
      return;
    }
  }, [
    config.engine,
    config.icon,
    config.color,
    size,
    shouldAnimate,
    useLightweightStatic,
    interactive,
    staticStateKey,
    safeId,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- blends live engine pose transitions smoothly in place without recreating WebGL2/SVG canvases
  useEffect(() => {
    latestStateRef.current = state;
    if (!shouldAnimate || useLightweightStatic) return;
    if (config.engine === "grok") {
      try {
        grokControllerRef.current?.setState(grokStateForState(state));
      } catch {
        // Ignore state sync errors during controller teardown.
      }
      return;
    }
    try {
      openBotMountedRef.current?.update({ state: openBotStateForState(state) });
    } catch {
      // Ignore state sync errors during canvas teardown.
    }
  }, [config.engine, shouldAnimate, useLightweightStatic, state]);

  const handleInteractiveClick = () => {
    if (!interactive) return;
    if (grokControllerRef.current) {
      try {
        grokControllerRef.current.setExpression("happy", 1.1);
      } catch {
        // Ignore expression errors if controller is mid-teardown.
      }
    }
  };

  return (
    <span
      data-evie-bot-avatar=""
      data-avatar-engine={config.engine}
      data-avatar-icon={config.icon}
      data-avatar-state={state}
      onClick={interactive ? handleInteractiveClick : undefined}
      style={{ width: size, height: size }}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center select-none",
        interactive && "cursor-pointer",
        className,
      )}
    >
      {useLightweightStatic ? (
        <BotShapePreview
          engine={config.engine}
          icon={config.icon}
          color={config.color}
          size={size}
        />
      ) : (
        <div
          ref={hostRef}
          aria-hidden="true"
          className="relative size-full overflow-visible [&>canvas]:block [&>canvas]:size-full [&>svg]:block [&>svg]:size-full"
        />
      )}
    </span>
  );
}

/**
 * Lightweight pure-SVG shape thumbnail used in the Bot Studio visual shape picker.
 * Renders real silhouettes with eyes instantly without allocating WebGL2 canvases.
 */
export function BotShapePreview({
  engine,
  icon,
  color,
  size = 34,
}: {
  readonly engine: BotAvatarEngineId;
  readonly icon: string;
  readonly color: string;
  readonly size?: number;
}) {
  const reactId = useId();
  const safeId = reactId.replaceAll(/[^a-zA-Z0-9_-]/g, "");

  const grokMarkup = useMemo(() => {
    if (engine !== "grok") return null;
    const shape = grokShapeFor(icon);
    const pinnedHex = grok.pinnedColor(shape);
    const resolvedColor = (pinnedHex ? grok.colorValue(pinnedHex) : null) ?? color;
    return renderCachedGrokPreviewSvg(shape, resolvedColor, size, `evie-shape-${safeId}`);
  }, [engine, icon, color, size, safeId]);

  if (engine === "grok" && grokMarkup !== null) {
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size }}
        className="inline-flex shrink-0 items-center justify-center [&>svg]:block [&>svg]:size-full"
        dangerouslySetInnerHTML={{ __html: grokMarkup }}
      />
    );
  }

  const def = openBotDefFor(icon);
  const eyeScale = def.eyes.scale ?? 1;
  const eyeRx = 3.1 * eyeScale;
  const eyeRy = 4.6 * eyeScale;
  const halfGap = def.eyes.spacing / 2;

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className="shrink-0 overflow-visible"
    >
      <defs>
        <linearGradient id={`evie-ob-grad-${safeId}`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop
            offset="0%"
            stopColor="#ffffff"
            stopOpacity={engine === "openbot-glass" ? 0.42 : 0.22}
          />
          <stop
            offset="100%"
            stopColor="#000000"
            stopOpacity={engine === "openbot-fluffy" ? 0.14 : 0.08}
          />
        </linearGradient>
      </defs>
      <path d={def.body.path} fill={color} fillRule="nonzero" />
      <path d={def.body.path} fill={`url(#evie-ob-grad-${safeId})`} fillRule="nonzero" />
      {engine === "openbot-glass" ? (
        <path
          d={def.body.path}
          fill="none"
          stroke="#ffffff"
          strokeOpacity="0.45"
          strokeWidth="2.2"
        />
      ) : null}
      <ellipse cx={def.eyes.x - halfGap} cy={def.eyes.y} rx={eyeRx} ry={eyeRy} fill="#151518" />
      <ellipse cx={def.eyes.x + halfGap} cy={def.eyes.y} rx={eyeRx} ry={eyeRy} fill="#151518" />
      <circle
        cx={def.eyes.x - halfGap - eyeRx * 0.28}
        cy={def.eyes.y - eyeRy * 0.34}
        r={eyeRx * 0.32}
        fill="#ffffff"
        fillOpacity="0.85"
      />
      <circle
        cx={def.eyes.x + halfGap - eyeRx * 0.28}
        cy={def.eyes.y - eyeRy * 0.34}
        r={eyeRx * 0.32}
        fill="#ffffff"
        fillOpacity="0.85"
      />
    </svg>
  );
}
