import { useCallback, useEffect, useId, useMemo, useRef, useSyncExternalStore } from "react";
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
let lastPointerPoint: { readonly x: number; readonly y: number } | null = null;
const GROK_STATIC_SVG_PLACEHOLDER_ID = "__EVIE_GK_PREVIEW__";
const GROK_STATIC_SVG_CACHE = new Map<string, string>();
const MAX_GROK_STATIC_SVG_CACHE = 160;

type OpenBotEngineId = "openbot-fluffy" | "openbot-glass" | "openbot-flat";

interface CachedOpenBotSprite {
  readonly src: string;
  readonly left: string;
  readonly top: string;
  readonly width: string;
  readonly height: string;
}

interface OpenBotBakeJob {
  readonly key: string;
  readonly engine: OpenBotEngineId;
  readonly icon: string;
  readonly color: string;
  readonly state: BotAvatarState;
  readonly size: number;
}

const OPENBOT_STATIC_SPRITE_CACHE = new Map<string, CachedOpenBotSprite | null>();
const MAX_OPENBOT_STATIC_SPRITE_CACHE = 160;
const OPENBOT_SPRITE_LISTENERS = new Map<string, Set<() => void>>();
const OPENBOT_BAKE_QUEUE: Array<OpenBotBakeJob> = [];
const OPENBOT_QUEUED_KEYS = new Set<string>();
let openBotBakeScheduled = false;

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
  try {
    window.addEventListener(
      "pointermove",
      (event) => {
        lastPointerPoint = { x: event.clientX, y: event.clientY };
      },
      { passive: true },
    );
    window.addEventListener(
      "pointerout",
      (event) => {
        if (!event.relatedTarget) lastPointerPoint = null;
      },
      { passive: true },
    );
    window.addEventListener(
      "blur",
      () => {
        lastPointerPoint = null;
      },
      { passive: true },
    );
  } catch {
    // Ignore listener errors in restricted environments.
  }
}

function computeGrokGazeVector(
  host: HTMLElement,
  pointer: { readonly x: number; readonly y: number },
): readonly [number, number] | null {
  const rect = host.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const radius = Math.max(rect.width, 24) * 3.5;
  const clampUnit = (value: number) => Math.max(-1, Math.min(1, value));
  return [
    clampUnit((pointer.x - (rect.left + rect.width / 2)) / radius),
    clampUnit(-(pointer.y - (rect.top + rect.height / 2)) / radius),
  ];
}

function seedGrokPointerGaze(controller: GrokAvatarController, host: HTMLElement) {
  if (!lastPointerPoint) return;
  const vector = computeGrokGazeVector(host, lastPointerPoint);
  if (!vector) return;
  try {
    // Upstream grok-bot-avatar-engine `gaze` accepts an `[x, y]` tuple in [-1, 1].
    controller.gaze(vector as unknown as { readonly x: number; readonly y: number });
  } catch {
    // Ignore gaze seeding failures during controller teardown.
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

function openBotMaterialFor(engine: OpenBotEngineId): OpenBotMaterial {
  if (engine === "openbot-flat" || !hasWebGl2()) return "flat";
  return engine === "openbot-fluffy" ? fluffy : glass;
}

function bakeOpenBotStaticSprite(job: OpenBotBakeJob): CachedOpenBotSprite | null {
  if (typeof document === "undefined") return null;
  try {
    const def = openBotDefFor(job.icon);
    const obState = openBotStateForState(job.state, { size: job.size });
    const material = openBotMaterialFor(job.engine);
    const frame = liveFrame(def, {
      color: job.color,
      state: obState,
      mood: "neutral",
      size: job.size,
      reducedMotion: true,
    });
    const offscreenHost = document.createElement("div");
    const surface = mountCanvas(offscreenHost, `${def.id}|6`, def, 6);
    paintCanvas(surface, frame, job.size, frame.color, frame.ink, material);
    const { canvas } = surface;
    const src = canvas.width > 0 && canvas.height > 0 ? canvas.toDataURL("image/png") : "";
    const sprite: CachedOpenBotSprite | null =
      src.startsWith("data:image/png") && src.length > 64
        ? {
            src,
            left: canvas.style.left || "0px",
            top: canvas.style.top || "0px",
            width: canvas.style.width || `${job.size}px`,
            height: canvas.style.height || `${job.size}px`,
          }
        : null;
    canvas.width = 0;
    canvas.height = 0;
    offscreenHost.replaceChildren();
    return sprite;
  } catch {
    return null;
  }
}

function notifyOpenBotSpriteKey(key: string) {
  const listeners = OPENBOT_SPRITE_LISTENERS.get(key);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

function flushOpenBotBakeQueue() {
  openBotBakeScheduled = false;
  const startedAt = typeof performance !== "undefined" ? performance.now() : 0;
  let processed = 0;
  while (OPENBOT_BAKE_QUEUE.length > 0 && processed < 2) {
    const job = OPENBOT_BAKE_QUEUE.shift()!;
    OPENBOT_QUEUED_KEYS.delete(job.key);
    if (!OPENBOT_STATIC_SPRITE_CACHE.has(job.key)) {
      const sprite = bakeOpenBotStaticSprite(job);
      if (OPENBOT_STATIC_SPRITE_CACHE.size >= MAX_OPENBOT_STATIC_SPRITE_CACHE) {
        const oldest = OPENBOT_STATIC_SPRITE_CACHE.keys().next().value;
        if (oldest !== undefined) OPENBOT_STATIC_SPRITE_CACHE.delete(oldest);
      }
      OPENBOT_STATIC_SPRITE_CACHE.set(job.key, sprite);
      notifyOpenBotSpriteKey(job.key);
    }
    processed += 1;
    if (typeof performance !== "undefined" && performance.now() - startedAt >= 4) break;
  }
  if (OPENBOT_BAKE_QUEUE.length > 0) {
    scheduleOpenBotBakeFlush();
  }
}

function scheduleOpenBotBakeFlush() {
  if (openBotBakeScheduled || typeof window === "undefined") return;
  openBotBakeScheduled = true;
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(flushOpenBotBakeQueue);
  } else {
    window.setTimeout(flushOpenBotBakeQueue, 16);
  }
}

const NOOP_UNSUBSCRIBE = () => {};

function useOpenBotStaticSprite(
  enabled: boolean,
  engine: BotAvatarEngineId,
  icon: string,
  color: string,
  state: BotAvatarState,
  size: number,
): CachedOpenBotSprite | null | undefined {
  const dpr =
    typeof window !== "undefined" ? Math.round((window.devicePixelRatio || 1) * 100) : 100;
  const openBotEngine: OpenBotEngineId | null = enabled && engine !== "grok" ? engine : null;
  const key =
    openBotEngine !== null
      ? `${openBotEngine}|${icon}|${color}|${state}|${size}|${dpr}|${hasWebGl2() ? "gl" : "2d"}`
      : null;

  const subscribe = useCallback(
    (listener: () => void) => {
      if (key === null || openBotEngine === null) return NOOP_UNSUBSCRIBE;
      let listeners = OPENBOT_SPRITE_LISTENERS.get(key);
      if (!listeners) {
        listeners = new Set();
        OPENBOT_SPRITE_LISTENERS.set(key, listeners);
      }
      listeners.add(listener);
      if (!OPENBOT_STATIC_SPRITE_CACHE.has(key) && !OPENBOT_QUEUED_KEYS.has(key)) {
        OPENBOT_QUEUED_KEYS.add(key);
        OPENBOT_BAKE_QUEUE.push({ key, engine: openBotEngine, icon, color, state, size });
        scheduleOpenBotBakeFlush();
      }
      return () => {
        const active = OPENBOT_SPRITE_LISTENERS.get(key);
        if (!active) return;
        active.delete(listener);
        if (active.size === 0) OPENBOT_SPRITE_LISTENERS.delete(key);
      };
    },
    [key, openBotEngine, icon, color, state, size],
  );

  const read = useCallback(
    () => (key === null ? undefined : OPENBOT_STATIC_SPRITE_CACHE.get(key)),
    [key],
  );

  return useSyncExternalStore(subscribe, read, () => undefined);
}

export interface BotAvatarProps {
  readonly botId: string;
  readonly appearance: BotAppearance | null | undefined;
  readonly size?: number;
  readonly state?: BotAvatarState;
  /** Live animated engine. When false, renders a cached static 3D sprite and wakes on hover or non-idle state. */
  readonly live?: boolean;
  /** Enables pointer gaze tracking and playful click reaction on interactive stages. */
  readonly interactive?: boolean;
  /** Signals active pointer hover (from the avatar or its enclosing sidebar row) to trigger a lively greeting reaction. */
  readonly hovered?: boolean;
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
  hovered = false,
  className,
}: BotAvatarProps) {
  const reactId = useId();
  const safeId = reactId.replaceAll(/[^a-zA-Z0-9_-]/g, "");
  const hostRef = useRef<HTMLDivElement | null>(null);
  const grokControllerRef = useRef<GrokAvatarController | null>(null);
  const openBotMountedRef = useRef<OpenBotMountedAvatar | null>(null);

  const config = resolveBotAvatarConfig(botId, appearance);
  const reducedMotion = prefersReducedMotion();
  const shouldAnimate = !reducedMotion && (live || hovered || state !== "idle");
  // Static small avatars (sidebar rows, compact rail items, task pills, peer badges) render
  // cached 3D static sprites (offscreen-baked OpenBot textures or cached Grok SVGs) so they keep
  // full fluffy/glass/3D material fidelity without running live WebGL2 loops while idle.
  const useCachedStatic = !shouldAnimate && size <= 36;
  const cachedStaticSprite = useOpenBotStaticSprite(
    useCachedStatic,
    config.engine,
    config.icon,
    config.color,
    state,
    size,
  );
  // Static mode repaints directly per state; animated engines mount into the latest state ref
  // and blend subsequent state, hover, and pointer updates in place without tearing down canvases.
  const latestStateRef = useRef(state);
  const latestHoveredRef = useRef(hovered);
  const latestInteractiveRef = useRef(interactive);
  const prevHoveredRef = useRef(hovered);
  const staticStateKey: BotAvatarState | "live" = shouldAnimate ? "live" : state;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ensures global pointer tracking is warm before hovering unpinned sidebar bots so gaze engages on frame 1
  useEffect(() => {
    ensurePointerTracker();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts imperative WebGL2/SVG avatar engines into the host DOM element and cleans up on unmount or appearance change
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (useCachedStatic) {
      host.replaceChildren();
      grokControllerRef.current = null;
      openBotMountedRef.current = null;
      return;
    }
    host.replaceChildren();
    grokControllerRef.current = null;
    openBotMountedRef.current = null;
    const mountState = staticStateKey === "live" ? latestStateRef.current : staticStateKey;
    const mountHovered = latestHoveredRef.current;
    const mountInteractive = latestInteractiveRef.current;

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
          isFollowingPointer: mountInteractive,
        });
        grokControllerRef.current = controller;
        if (mountInteractive) {
          seedGrokPointerGaze(controller, host);
        }
        if (mountHovered && mountState === "idle") {
          try {
            controller.poke("bounce");
          } catch {
            // Ignore poke errors if controller is not ready.
          }
        }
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
    const obState = openBotStateForState(mountState, { size, hovered: mountHovered });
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
      if (mountInteractive) ensurePointerTracker();
      const mounted = mountAvatar(host, {
        definition: def,
        color: config.color,
        material,
        state: obState,
        mood: "neutral",
        followPointer: mountInteractive,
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
    useCachedStatic,
    staticStateKey,
    safeId,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- blends live engine pose, hover reaction, and pointer tracking transitions smoothly in place without recreating WebGL2/SVG canvases
  useEffect(() => {
    const hoverJustEntered = hovered && !prevHoveredRef.current;
    latestStateRef.current = state;
    latestHoveredRef.current = hovered;
    latestInteractiveRef.current = interactive;
    prevHoveredRef.current = hovered;
    if (!shouldAnimate || useCachedStatic) return;
    if (config.engine === "grok") {
      const controller = grokControllerRef.current;
      if (!controller) return;
      try {
        controller.update({ isFollowingPointer: interactive });
        controller.setState(grokStateForState(state));
        if (interactive && hostRef.current) {
          seedGrokPointerGaze(controller, hostRef.current);
        }
        if (hoverJustEntered && state === "idle") {
          controller.poke("bounce");
        }
      } catch {
        // Ignore state sync errors during controller teardown.
      }
      return;
    }
    try {
      if (interactive) ensurePointerTracker();
      openBotMountedRef.current?.update({
        state: openBotStateForState(state, { size, hovered }),
        followPointer: interactive,
      });
    } catch {
      // Ignore state sync errors during canvas teardown.
    }
  }, [config.engine, shouldAnimate, useCachedStatic, state, hovered, interactive, size]);

  const handleInteractiveClick = () => {
    if (!interactive) return;
    if (grokControllerRef.current) {
      try {
        grokControllerRef.current.setExpression("happy", 1.1);
        grokControllerRef.current.poke("bounce");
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
      data-avatar-live={shouldAnimate ? "true" : "false"}
      data-avatar-interactive={interactive ? "true" : "false"}
      onClick={interactive ? handleInteractiveClick : undefined}
      style={{ width: size, height: size }}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center select-none",
        interactive && "cursor-pointer",
        className,
      )}
    >
      {useCachedStatic ? (
        cachedStaticSprite ? (
          <div
            key="static-sprite"
            aria-hidden="true"
            data-evie-static-sprite="true"
            className="pointer-events-none relative size-full overflow-visible"
          >
            <img
              src={cachedStaticSprite.src}
              alt=""
              draggable={false}
              style={{
                position: "absolute",
                left: cachedStaticSprite.left,
                top: cachedStaticSprite.top,
                width: cachedStaticSprite.width,
                height: cachedStaticSprite.height,
                maxWidth: "none",
              }}
            />
          </div>
        ) : (
          <BotShapePreview
            key="shape-preview"
            engine={config.engine}
            icon={config.icon}
            color={config.color}
            size={size}
          />
        )
      ) : (
        <div
          key="live-host"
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
