import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  BotAppearance,
  BotAvatarEngineId,
  BotAvatarExpressionId,
} from "@t3tools/tasks-contracts/v1";
import type { MountedAvatar as BloubMountedAvatar } from "@meowsora/bloub-core/player";
import {
  fluffy,
  grok,
  liveFrame,
  mountAvatar,
  mountCanvas,
  paintCanvas,
  type GrokAvatarController,
  type OpenBotMaterial,
  type OpenBotMountedAvatar,
} from "../../../vendor/avatarEngines.mjs";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import {
  bloubStateForState,
  grokShapeFor,
  grokStateForState,
  isBloubEngine,
  openBotDefFor,
  openBotStateForState,
  resolveBotAvatarConfig,
  type ActiveBotAvatarEngineId,
  type BotAvatarGesture,
  type BotAvatarState,
} from "./avatarCatalog.ts";
import {
  BLOUB_CLICK_GESTURES,
  buildBloubAvatarOptions,
  createBloubPlayer,
  renderBloubPreviewSvg,
  useDocumentAvatarTheme,
} from "./bloubAdapter.ts";

export type AvatarProximityPhase = "idle" | "active" | "settling";

export interface AvatarProximityRadii {
  readonly innerRadius: number;
  readonly engageRadius: number;
  readonly releaseRadius: number;
  readonly gazeSpan: number;
}

export interface AvatarProximitySample {
  readonly openBotLookAt: {
    readonly x: number;
    readonly y: number;
    readonly attention: number;
  };
  readonly grokGaze: readonly [number, number];
  readonly distance: number;
  readonly weight: number;
}

const MAX_PROXIMITY_GAZE = 0.78;
const MAX_CONCURRENT_PROXIMITY_WAKES = 3;
const PROXIMITY_WAKE_DWELL_MS = 55;
const PROXIMITY_SETTLE_MS = 540;
const RECT_CACHE_TTL_MS = 180;
const FRESH_POINTER_MOUNT_WINDOW_MS = 120;

let cachedWebGl2Support: boolean | null = null;
let pointerTrackerStarted = false;
let lastPointerPoint: { readonly x: number; readonly y: number } | null = null;
let lastPointerMoveAt = -Infinity;
let proximityEvaluationScheduled = false;
let proximityRafId: number | null = null;

interface InteractiveAvatarEntry {
  readonly getElement: () => HTMLElement | null;
  size: number;
  needsWake: boolean;
  onSample: (sample: AvatarProximitySample | null) => void;
  listener: (() => void) | null;
  phase: AvatarProximityPhase;
  sample: AvatarProximitySample | null;
  rect: DOMRect | null;
  rectTime: number;
  wakeTimer: number | null;
  settleTimer: number | null;
}

const INTERACTIVE_AVATARS_BY_ID = new Map<string, InteractiveAvatarEntry>();

const GROK_STATIC_SVG_PLACEHOLDER_ID = "__EVIE_GK_PREVIEW__";
const GROK_STATIC_SVG_CACHE = new Map<string, string>();
const MAX_GROK_STATIC_SVG_CACHE = 160;

type OpenBotEngineId = "openbot-fluffy";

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
  readonly expression: BotAvatarExpressionId;
  readonly state: BotAvatarState;
  readonly size: number;
}

const OPENBOT_STATIC_SPRITE_CACHE = new Map<string, CachedOpenBotSprite | null>();
const MAX_OPENBOT_STATIC_SPRITE_CACHE = 160;
const OPENBOT_SPRITE_LISTENERS = new Map<string, Set<() => void>>();
const OPENBOT_BAKE_QUEUE: Array<OpenBotBakeJob> = [];
const OPENBOT_QUEUED_KEYS = new Set<string>();
let openBotBakeScheduled = false;

function normalizeSignedZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

export function computeAvatarProximityRadii(size: number): AvatarProximityRadii {
  const safeSize = Math.max(16, Number.isFinite(size) ? size : 32);
  const engageRadius = Math.min(240, Math.max(108, Math.round(safeSize * 3.4)));
  const releaseRadius = engageRadius + 18;
  const innerRadius = Math.round(engageRadius * 0.36);
  const gazeSpan = Math.max(68, Math.round(engageRadius * 0.78));
  return { innerRadius, engageRadius, releaseRadius, gazeSpan };
}

export function computeAvatarProximitySample(
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  size: number,
  pointer: { readonly x: number; readonly y: number },
  wasEngaged = false,
): AvatarProximitySample | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const { innerRadius, engageRadius, releaseRadius, gazeSpan } = computeAvatarProximityRadii(size);
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const dx = pointer.x - cx;
  const dy = pointer.y - cy;
  const distance = Math.hypot(dx, dy);
  const cutoff = wasEngaged ? releaseRadius : engageRadius;
  if (!Number.isFinite(distance) || distance >= cutoff) return null;

  const span = Math.max(1, releaseRadius - innerRadius);
  const linear = Math.max(0, Math.min(1, (releaseRadius - distance) / span));
  const weight = linear * linear * (3 - 2 * linear);
  if (weight <= 0.001) return null;

  const nx = dx / gazeSpan;
  const ny = dy / gazeSpan;
  const mag = Math.hypot(nx, ny);
  const dirScale = mag > 1e-6 ? (Math.tanh(mag) / mag) * MAX_PROXIMITY_GAZE : 0;
  const gx = normalizeSignedZero(nx * dirScale);
  const gy = normalizeSignedZero(ny * dirScale);

  return {
    openBotLookAt: {
      x: gx,
      y: gy,
      attention: weight,
    },
    grokGaze: [normalizeSignedZero(gx * weight), normalizeSignedZero(-gy * weight)],
    distance,
    weight,
  };
}

function clearEntryWakeTimer(entry: InteractiveAvatarEntry) {
  if (entry.wakeTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(entry.wakeTimer);
  }
  entry.wakeTimer = null;
}

function clearEntrySettleTimer(entry: InteractiveAvatarEntry) {
  if (entry.settleTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(entry.settleTimer);
  }
  entry.settleTimer = null;
}

function samplesMeaningfullyDiffer(
  prev: AvatarProximitySample | null,
  next: AvatarProximitySample | null,
): boolean {
  if (prev === next) return false;
  if (prev === null || next === null) return true;
  return (
    Math.abs(prev.openBotLookAt.x - next.openBotLookAt.x) > 0.004 ||
    Math.abs(prev.openBotLookAt.y - next.openBotLookAt.y) > 0.004 ||
    Math.abs(prev.weight - next.weight) > 0.008
  );
}

function applyProximitySample(
  entry: InteractiveAvatarEntry,
  nextSample: AvatarProximitySample | null,
) {
  if (nextSample !== null) {
    clearEntrySettleTimer(entry);
    const changed = samplesMeaningfullyDiffer(entry.sample, nextSample);
    entry.sample = nextSample;

    // Brief wake dwell prevents sleeping sidebar avatars from thrashing live
    // WebGL2/SVG canvases when the pointer sweeps vertically across the list.
    if (entry.needsWake && entry.phase === "idle" && typeof window !== "undefined") {
      if (entry.wakeTimer === null) {
        entry.wakeTimer = window.setTimeout(() => {
          entry.wakeTimer = null;
          if (entry.sample === null || entry.phase !== "idle") return;
          entry.phase = "active";
          entry.onSample(entry.sample);
          entry.listener?.();
        }, PROXIMITY_WAKE_DWELL_MS);
      }
      return;
    }

    clearEntryWakeTimer(entry);
    const phaseChanged = entry.phase !== "active";
    entry.phase = "active";
    if (changed || phaseChanged) {
      entry.onSample(nextSample);
    }
    if (phaseChanged) {
      entry.listener?.();
    }
    return;
  }

  clearEntryWakeTimer(entry);
  const hadSample = entry.sample !== null;
  entry.sample = null;
  if (entry.phase !== "active") {
    if (hadSample) entry.onSample(null);
    return;
  }

  entry.onSample(null);
  if (entry.needsWake && typeof window !== "undefined") {
    clearEntrySettleTimer(entry);
    entry.phase = "settling";
    entry.settleTimer = window.setTimeout(() => {
      entry.settleTimer = null;
      if (entry.phase === "settling") {
        entry.phase = "idle";
        entry.listener?.();
      }
    }, PROXIMITY_SETTLE_MS);
    entry.listener?.();
    return;
  }

  entry.phase = "idle";
  entry.listener?.();
}

function evaluateProximityFrame() {
  proximityEvaluationScheduled = false;
  proximityRafId = null;
  if (INTERACTIVE_AVATARS_BY_ID.size === 0) return;

  const pointer = lastPointerPoint;
  if (!pointer) {
    for (const entry of INTERACTIVE_AVATARS_BY_ID.values()) {
      applyProximitySample(entry, null);
    }
    return;
  }

  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  const wakeCandidates: Array<{
    readonly entry: InteractiveAvatarEntry;
    readonly sample: AvatarProximitySample;
  }> = [];
  const immediateAssignments: Array<{
    readonly entry: InteractiveAvatarEntry;
    readonly sample: AvatarProximitySample | null;
  }> = [];

  for (const entry of INTERACTIVE_AVATARS_BY_ID.values()) {
    const element = entry.getElement();
    if (!element || !element.isConnected) {
      immediateAssignments.push({ entry, sample: null });
      continue;
    }
    if (entry.rect === null || now - entry.rectTime > RECT_CACHE_TTL_MS) {
      entry.rect = element.getBoundingClientRect();
      entry.rectTime = now;
    }
    const sample = computeAvatarProximitySample(
      entry.rect,
      entry.size,
      pointer,
      entry.phase === "active",
    );
    if (sample === null) {
      immediateAssignments.push({ entry, sample: null });
    } else if (entry.needsWake) {
      wakeCandidates.push({ entry, sample });
    } else {
      immediateAssignments.push({ entry, sample });
    }
  }

  for (const { entry, sample } of immediateAssignments) {
    applyProximitySample(entry, sample);
  }

  if (wakeCandidates.length <= MAX_CONCURRENT_PROXIMITY_WAKES) {
    for (const { entry, sample } of wakeCandidates) {
      applyProximitySample(entry, sample);
    }
    return;
  }

  wakeCandidates.sort((left, right) => left.sample.distance - right.sample.distance);
  for (let index = 0; index < wakeCandidates.length; index++) {
    const candidate = wakeCandidates[index]!;
    applyProximitySample(
      candidate.entry,
      index < MAX_CONCURRENT_PROXIMITY_WAKES ? candidate.sample : null,
    );
  }
}

function scheduleProximityEvaluation() {
  if (proximityEvaluationScheduled || typeof window === "undefined") return;
  if (INTERACTIVE_AVATARS_BY_ID.size === 0) return;
  proximityEvaluationScheduled = true;
  if (typeof window.requestAnimationFrame === "function") {
    proximityRafId = window.requestAnimationFrame(evaluateProximityFrame);
  } else {
    proximityRafId = window.setTimeout(evaluateProximityFrame, 16);
  }
}

function invalidateCachedAvatarRects() {
  for (const entry of INTERACTIVE_AVATARS_BY_ID.values()) {
    entry.rect = null;
    entry.rectTime = 0;
  }
}

function ensurePointerTracker() {
  if (pointerTrackerStarted || typeof window === "undefined") return;
  pointerTrackerStarted = true;
  try {
    window.addEventListener(
      "pointermove",
      (event) => {
        lastPointerPoint = { x: event.clientX, y: event.clientY };
        lastPointerMoveAt = typeof performance !== "undefined" ? performance.now() : Date.now();
        scheduleProximityEvaluation();
      },
      { passive: true },
    );
    window.addEventListener(
      "pointerout",
      (event) => {
        if (!event.relatedTarget) {
          lastPointerPoint = null;
          scheduleProximityEvaluation();
        }
      },
      { passive: true },
    );
    window.addEventListener(
      "blur",
      () => {
        lastPointerPoint = null;
        scheduleProximityEvaluation();
      },
      { passive: true },
    );
    window.addEventListener(
      "scroll",
      () => {
        invalidateCachedAvatarRects();
        if (lastPointerPoint !== null) scheduleProximityEvaluation();
      },
      { capture: true, passive: true },
    );
    window.addEventListener(
      "resize",
      () => {
        invalidateCachedAvatarRects();
        if (lastPointerPoint !== null) scheduleProximityEvaluation();
      },
      { passive: true },
    );
  } catch {
    // Ignore listener errors in restricted environments.
  }
}

export function resetBotAvatarProximityForTests() {
  lastPointerPoint = null;
  lastPointerMoveAt = -Infinity;
  if (proximityRafId !== null && typeof window !== "undefined") {
    if (typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(proximityRafId);
    } else {
      window.clearTimeout(proximityRafId);
    }
  }
  proximityRafId = null;
  proximityEvaluationScheduled = false;
  for (const entry of INTERACTIVE_AVATARS_BY_ID.values()) {
    clearEntryWakeTimer(entry);
    clearEntrySettleTimer(entry);
    entry.rect = null;
    entry.rectTime = 0;
    entry.sample = null;
    if (entry.phase !== "idle") {
      entry.phase = "idle";
      entry.onSample(null);
      entry.listener?.();
    }
  }
}

function renderCachedGrokPreviewSvg(
  shape: string,
  color: string,
  state: string,
  size: number,
  targetId: string,
): string | null {
  const key = `${shape}|${color}|${state}|${size}`;
  let template = GROK_STATIC_SVG_CACHE.get(key);
  if (template === undefined) {
    try {
      template = grok.renderAvatarSvg({
        id: GROK_STATIC_SVG_PLACEHOLDER_ID,
        shape,
        color,
        state,
        size,
        fill: 0.76,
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

function openBotMaterialFor(_engine: OpenBotEngineId): OpenBotMaterial {
  if (!hasWebGl2()) return "flat";
  return fluffy;
}

function bakeOpenBotStaticSprite(job: OpenBotBakeJob): CachedOpenBotSprite | null {
  if (typeof document === "undefined") return null;
  try {
    const def = openBotDefFor(job.icon);
    const obState = openBotStateForState(job.state, {
      size: job.size,
      expression: job.expression,
    });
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
  engine: ActiveBotAvatarEngineId,
  icon: string,
  color: string,
  expression: BotAvatarExpressionId,
  state: BotAvatarState,
  size: number,
): CachedOpenBotSprite | null | undefined {
  const dpr =
    typeof window !== "undefined" ? Math.round((window.devicePixelRatio || 1) * 100) : 100;
  const openBotEngine: OpenBotEngineId | null =
    enabled && engine === "openbot-fluffy" ? engine : null;
  const key =
    openBotEngine !== null
      ? `${openBotEngine}|${icon}|${color}|${expression}|${state}|${size}|${dpr}|${hasWebGl2() ? "gl" : "2d"}`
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
        OPENBOT_BAKE_QUEUE.push({
          key,
          engine: openBotEngine,
          icon,
          color,
          expression,
          state,
          size,
        });
        scheduleOpenBotBakeFlush();
      }
      return () => {
        const active = OPENBOT_SPRITE_LISTENERS.get(key);
        if (!active) return;
        active.delete(listener);
        if (active.size === 0) OPENBOT_SPRITE_LISTENERS.delete(key);
      };
    },
    [key, openBotEngine, icon, color, expression, state, size],
  );

  const read = useCallback(
    () => (key === null ? undefined : OPENBOT_STATIC_SPRITE_CACHE.get(key)),
    [key],
  );

  return useSyncExternalStore(subscribe, read, () => undefined);
}

function subscribeInteractiveAvatar(
  id: string,
  listener: () => void,
  getElement: () => HTMLElement | null,
  size: number,
  needsWake: boolean,
  onSample: (sample: AvatarProximitySample | null) => void,
): () => void {
  ensurePointerTracker();
  const existing = INTERACTIVE_AVATARS_BY_ID.get(id);
  const entry: InteractiveAvatarEntry = existing ?? {
    getElement,
    size,
    needsWake,
    onSample,
    listener,
    phase: "idle",
    sample: null,
    rect: null,
    rectTime: 0,
    wakeTimer: null,
    settleTimer: null,
  };
  entry.size = size;
  entry.needsWake = needsWake;
  entry.onSample = onSample;
  entry.listener = listener;
  entry.rect = null;
  entry.rectTime = 0;
  INTERACTIVE_AVATARS_BY_ID.set(id, entry);

  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (lastPointerPoint !== null && now - lastPointerMoveAt <= FRESH_POINTER_MOUNT_WINDOW_MS) {
    scheduleProximityEvaluation();
  }

  return () => {
    const active = INTERACTIVE_AVATARS_BY_ID.get(id);
    if (!active) return;
    active.listener = null;
    clearEntryWakeTimer(active);
    clearEntrySettleTimer(active);
    INTERACTIVE_AVATARS_BY_ID.delete(id);
  };
}

function syncInteractiveAvatarOptions(
  id: string,
  size: number,
  needsWake: boolean,
  onSample: (sample: AvatarProximitySample | null) => void,
) {
  const entry = INTERACTIVE_AVATARS_BY_ID.get(id);
  if (!entry) return;
  entry.size = size;
  entry.needsWake = needsWake;
  entry.onSample = onSample;
  if (!needsWake && entry.phase === "settling") {
    clearEntrySettleTimer(entry);
    entry.phase = "idle";
    entry.listener?.();
  }
}

function readInteractiveAvatarPhase(id: string): AvatarProximityPhase {
  return INTERACTIVE_AVATARS_BY_ID.get(id)?.phase ?? "idle";
}

function useAvatarProximity(
  id: string,
  enabled: boolean,
  size: number,
  needsWake: boolean,
  getElement: () => HTMLElement | null,
  onSample: (sample: AvatarProximitySample | null) => void,
): AvatarProximityPhase {
  const latestOptionsRef = useRef({ getElement, size, needsWake, onSample });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates imperative store registration metadata without re-subscribing the external store
  useEffect(() => {
    latestOptionsRef.current = { getElement, size, needsWake, onSample };
    if (enabled) {
      syncInteractiveAvatarOptions(id, size, needsWake, onSample);
    }
  }, [id, enabled, getElement, size, needsWake, onSample]);

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled) return NOOP_UNSUBSCRIBE;
      const opts = latestOptionsRef.current;
      return subscribeInteractiveAvatar(
        id,
        listener,
        opts.getElement,
        opts.size,
        opts.needsWake,
        opts.onSample,
      );
    },
    [id, enabled],
  );

  const read = useCallback(
    (): AvatarProximityPhase => (enabled ? readInteractiveAvatarPhase(id) : "idle"),
    [id, enabled],
  );

  return useSyncExternalStore(subscribe, read, (): AvatarProximityPhase => "idle");
}

export interface BotAvatarProps {
  readonly botId: string;
  readonly appearance: BotAppearance | null | undefined;
  readonly size?: number;
  readonly state?: BotAvatarState;
  /** Always-on live engine. When false, idles as a cached static sprite/poster and wakes quietly on pointer proximity or non-idle state. */
  readonly live?: boolean;
  /** Enables calm, restrained proximity cursor interaction: eyes and gentle head tilt follow nearby pointer motion without jumping. */
  readonly interactive?: boolean;
  /** Enables interactive fur combing/pressing on Bloub plush avatars. Defaults to true when interactive and size >= 44. */
  readonly brushable?: boolean;
  /** Optional imperative one-shot gesture (e.g. "hop", "nod", "wink", "shake"). Bump `gestureNonce` to replay. */
  readonly gesture?: BotAvatarGesture | null;
  readonly gestureNonce?: number;
  readonly className?: string;
}

const RAPID_CLICK_WINDOW_MS = 950;
const DRAG_CLICK_THRESHOLD_PX = 6;

/**
 * Multi-engine animated Bot avatar backed by MIT `@meowsora/bloub-core` (shared-device WebGL2
 * plush/sticker/matrix), `open-bot-avatar` (WebGL2 volumetric fluffy fur for Evie Originals),
 * and `grok-bot-avatar-engine` (3D-projected SVG bodies + cut-out eyes).
 */
export function BotAvatar({
  botId,
  appearance,
  size = 32,
  state = "idle",
  live = false,
  interactive = false,
  brushable,
  gesture = null,
  gestureNonce = 0,
  className,
}: BotAvatarProps) {
  const reactId = useId();
  const safeId = reactId.replaceAll(/[^a-zA-Z0-9_-]/g, "");
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const staticUnderlayRef = useRef<HTMLDivElement | null>(null);
  const grokControllerRef = useRef<GrokAvatarController | null>(null);
  const openBotMountedRef = useRef<OpenBotMountedAvatar | null>(null);
  const bloubPlayerRef = useRef<BloubMountedAvatar | null>(null);
  const latestProximitySampleRef = useRef<AvatarProximitySample | null>(null);
  const pointerInsideRef = useRef(false);
  const pointerDownPosRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const pointerLastDragPosRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const pointerDragTravelRef = useRef(0);
  const clickIndexRef = useRef(0);
  const rapidClickTimesRef = useRef<Array<number>>([]);
  const prevStateRef = useRef<BotAvatarState>(state);

  const config = resolveBotAvatarConfig(botId, appearance);
  const isBloub = isBloubEngine(config.engine);
  const theme = useDocumentAvatarTheme();
  const reducedMotion = prefersReducedMotion();
  const effectiveBrushable =
    isBloub &&
    config.engine === "bloub-plush" &&
    !reducedMotion &&
    (brushable ?? (interactive && size >= 44));
  const [bloubUnavailable, setBloubUnavailable] = useState(false);

  const proximityEnabled = interactive && !reducedMotion;
  const needsProximityWake = !live && state === "idle";

  const latestBloubConfigRef = useRef({
    engine: config.engine,
    icon: config.icon,
    color: config.color,
    expression: config.expression,
    state,
    size,
    theme,
    shouldAnimate: false,
    interactive,
    brushable: effectiveBrushable,
  });

  const getRootElement = useCallback(() => rootRef.current, []);
  const handleProximitySample = useCallback((sample: AvatarProximitySample | null) => {
    latestProximitySampleRef.current = sample;
    if (bloubPlayerRef.current) {
      const current = latestBloubConfigRef.current;
      if (isBloubEngine(current.engine)) {
        try {
          bloubPlayerRef.current.update(
            buildBloubAvatarOptions({
              engine: current.engine,
              icon: current.icon,
              color: current.color,
              expression: current.expression,
              state: current.state,
              size: current.size,
              theme: current.theme,
              paused: !current.shouldAnimate && sample === null,
              follow: current.interactive,
              brushable: current.brushable,
              gazeOffset: pointerInsideRef.current ? null : (sample?.openBotLookAt ?? null),
            }),
          );
        } catch {
          // Ignore gaze updates during player teardown.
        }
      }
    }
    if (grokControllerRef.current) {
      try {
        grokControllerRef.current.gaze(sample?.grokGaze ?? null);
      } catch {
        // Ignore gaze updates during controller teardown.
      }
    }
    if (openBotMountedRef.current) {
      try {
        openBotMountedRef.current.update({
          lookAt: sample?.openBotLookAt ?? null,
        });
      } catch {
        // Ignore gaze updates during canvas teardown.
      }
    }
  }, []);

  const proximityPhase = useAvatarProximity(
    safeId,
    proximityEnabled,
    size,
    needsProximityWake,
    getRootElement,
    handleProximitySample,
  );
  const proximityAwake = proximityPhase !== "idle";
  const shouldAnimate = !reducedMotion && (live || proximityAwake || state !== "idle");

  // Bloub shares one OffscreenCanvas WebGL2 device and renders paused posters with 0 rAF,
  // so static PNG sprite baking is only needed for non-Bloub small idle avatars.
  const useCachedStatic = !isBloub && !shouldAnimate && size <= 36;
  const keepStaticUnderlay = !isBloub && (useCachedStatic || (size <= 36 && state === "idle"));
  const cachedStaticSprite = useOpenBotStaticSprite(
    keepStaticUnderlay,
    config.engine,
    config.icon,
    config.color,
    config.expression,
    state,
    size,
  );
  const useBloubFallbackSvg = isBloub && (!hasWebGl2() || bloubUnavailable);

  // Static mode repaints directly per state; animated engines mount into the latest state ref
  // and blend subsequent state and proximity gaze updates in place without tearing down canvases.
  const latestStateRef = useRef(state);
  const latestExpressionRef = useRef(config.expression);
  const latestProximityEnabledRef = useRef(proximityEnabled);
  const staticStateKey: BotAvatarState | "live" = shouldAnimate ? "live" : state;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps latest prop refs current before imperative mount/update effects read them
  useLayoutEffect(() => {
    latestStateRef.current = state;
    latestExpressionRef.current = config.expression;
    latestProximityEnabledRef.current = proximityEnabled;
    latestBloubConfigRef.current = {
      engine: config.engine,
      icon: config.icon,
      color: config.color,
      expression: config.expression,
      state,
      size,
      theme,
      shouldAnimate,
      interactive,
      brushable: effectiveBrushable,
    };
  }, [
    state,
    config.engine,
    config.icon,
    config.color,
    config.expression,
    size,
    theme,
    shouldAnimate,
    interactive,
    effectiveBrushable,
    proximityEnabled,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts Bloub shared-device WebGL2 canvas once per Bloub activation and keeps it across seamless option updates
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !isBloub || useBloubFallbackSvg) {
      if (bloubPlayerRef.current) {
        try {
          bloubPlayerRef.current.destroy();
        } catch {
          // Ignore teardown errors.
        }
        bloubPlayerRef.current = null;
      }
      return;
    }

    host.style.opacity = "1";
    host.replaceChildren();
    grokControllerRef.current = null;
    openBotMountedRef.current = null;

    const current = latestBloubConfigRef.current;
    if (!isBloubEngine(current.engine)) return;

    const canvas = document.createElement("canvas");
    canvas.style.display = "block";
    canvas.style.width = `${current.size}px`;
    canvas.style.height = `${current.size}px`;
    host.append(canvas);

    try {
      const player = createBloubPlayer(canvas, {
        engine: current.engine,
        icon: current.icon,
        color: current.color,
        expression: current.expression,
        state: current.state,
        size: current.size,
        theme: current.theme,
        paused: !current.shouldAnimate,
        follow: current.interactive,
        brushable: current.brushable,
        gazeOffset:
          latestProximityEnabledRef.current && !pointerInsideRef.current
            ? (latestProximitySampleRef.current?.openBotLookAt ?? null)
            : null,
        onRenderStatus: (status) => {
          if (status === "unavailable" || status === "error") {
            setBloubUnavailable(true);
          }
        },
      });
      bloubPlayerRef.current = player;
      return () => {
        bloubPlayerRef.current = null;
        try {
          player.destroy();
        } catch {
          // Ignore cleanup errors on detached nodes.
        }
        host.replaceChildren();
      };
    } catch {
      host.replaceChildren();
      queueMicrotask(() => setBloubUnavailable(true));
      return;
    }
  }, [isBloub, useBloubFallbackSvg]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates mounted Bloub avatar options in place without tearing down its WebGL2 binding
  useEffect(() => {
    if (!isBloub || useBloubFallbackSvg || !bloubPlayerRef.current) return;
    if (!isBloubEngine(config.engine)) return;
    try {
      bloubPlayerRef.current.update(
        buildBloubAvatarOptions({
          engine: config.engine,
          icon: config.icon,
          color: config.color,
          expression: config.expression,
          state,
          size,
          theme,
          paused: !shouldAnimate,
          follow: interactive,
          brushable: effectiveBrushable,
          gazeOffset:
            proximityEnabled && !pointerInsideRef.current
              ? (latestProximitySampleRef.current?.openBotLookAt ?? null)
              : null,
        }),
      );
    } catch {
      // Ignore update errors during teardown.
    }
  }, [
    isBloub,
    useBloubFallbackSvg,
    config.engine,
    config.icon,
    config.color,
    config.expression,
    state,
    size,
    theme,
    shouldAnimate,
    interactive,
    effectiveBrushable,
    proximityEnabled,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers natural one-shot Bloub entry gestures when transitioning into done or blocked states
  useEffect(() => {
    const previous = prevStateRef.current;
    prevStateRef.current = state;
    if (previous === state || !shouldAnimate || !isBloub || !bloubPlayerRef.current) return;
    const { entryGesture } = bloubStateForState(state, config.expression);
    if (entryGesture) {
      try {
        bloubPlayerRef.current.play(entryGesture);
      } catch {
        // Ignore gesture playback errors during teardown.
      }
    }
  }, [state, shouldAnimate, isBloub, config.expression]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays caller-requested imperative gestures on Bloub / Grok controllers
  useEffect(() => {
    if (!gesture || gestureNonce <= 0 || reducedMotion) return;
    if (bloubPlayerRef.current) {
      try {
        bloubPlayerRef.current.play(gesture);
      } catch {
        // Ignore gesture errors during teardown.
      }
      return;
    }
    if (grokControllerRef.current) {
      try {
        if (gesture === "wink") {
          grokControllerRef.current.blink();
        } else {
          grokControllerRef.current.poke(gesture === "shake" ? "shake" : "bounce");
        }
      } catch {
        // Ignore gesture errors during teardown.
      }
    }
  }, [gesture, gestureNonce, reducedMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts imperative OpenBot/Grok engines synchronously before paint and hands off from the static underlay only after live pixels are drawn
  useLayoutEffect(() => {
    if (isBloub) return;
    const host = hostRef.current;
    const underlay = staticUnderlayRef.current;
    if (!host) return;
    if (useCachedStatic) {
      if (underlay) underlay.style.opacity = "1";
      host.style.opacity = "0";
      host.replaceChildren();
      grokControllerRef.current = null;
      openBotMountedRef.current = null;
      return;
    }

    let cancelled = false;
    let readyRafId: number | null = null;

    const revealLiveLayer = () => {
      if (cancelled) return;
      host.style.opacity = "1";
      if (underlay) underlay.style.opacity = "0";
    };

    const restoreUnderlay = () => {
      if (underlay) underlay.style.opacity = "1";
      host.style.opacity = "0";
    };

    // Keep static underlay visible while the live layer initializes and paints frame 1.
    if (keepStaticUnderlay && underlay) {
      underlay.style.opacity = "1";
      host.style.opacity = "0";
    } else {
      host.style.opacity = "1";
    }

    host.replaceChildren();
    grokControllerRef.current = null;
    openBotMountedRef.current = null;
    const mountState = staticStateKey === "live" ? latestStateRef.current : staticStateKey;
    const mountExpression = latestExpressionRef.current;
    const mountSample = latestProximityEnabledRef.current ? latestProximitySampleRef.current : null;

    if (config.engine === "grok") {
      const shape = grokShapeFor(config.icon);
      const grokState = grokStateForState(mountState, mountExpression);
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
          revealLiveLayer();
          return () => {
            cancelled = true;
            restoreUnderlay();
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
          isFollowingPointer: false,
        });
        grokControllerRef.current = controller;
        if (mountSample) {
          controller.gaze(mountSample.grokGaze);
        }
        revealLiveLayer();
        return () => {
          cancelled = true;
          restoreUnderlay();
          grokControllerRef.current = null;
          try {
            controller.destroy();
          } catch {
            // Ignore cleanup errors on detached nodes.
          }
          host.replaceChildren();
        };
      } catch {
        restoreUnderlay();
        return;
      }
    }

    const def = openBotDefFor(config.icon);
    const obState = openBotStateForState(mountState, { size, expression: mountExpression });
    const material = openBotMaterialFor("openbot-fluffy");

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
        revealLiveLayer();
        return () => {
          cancelled = true;
          restoreUnderlay();
          host.replaceChildren();
        };
      } catch {
        // Fall through to mountAvatar if instant canvas paint is unavailable.
      }
    }

    try {
      const mounted = mountAvatar(host, {
        definition: def,
        color: config.color,
        material,
        state: obState,
        mood: "neutral",
        followPointer: false,
        lookAt: mountSample?.openBotLookAt ?? null,
        still: !shouldAnimate,
        label: "",
      });
      openBotMountedRef.current = mounted;

      // OpenBot's mountAvatar paints its first frame on rAF; wait until the canvas or
      // fallback SVG has actually rendered before atomically swapping off the static underlay.
      if (keepStaticUnderlay && underlay) {
        let attempts = 0;
        const pollFirstPaint = () => {
          readyRafId = null;
          if (cancelled) return;
          const canvas = host.querySelector("canvas");
          const hasCanvasPaint =
            canvas !== null && canvas.width > 0 && canvas.height > 0 && canvas.style.width !== "";
          const hasSvgPaint = host.querySelector("svg") !== null;
          if (hasCanvasPaint || hasSvgPaint || attempts >= 12) {
            revealLiveLayer();
            return;
          }
          attempts += 1;
          if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
            readyRafId = window.requestAnimationFrame(pollFirstPaint);
          } else {
            revealLiveLayer();
          }
        };
        if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
          readyRafId = window.requestAnimationFrame(pollFirstPaint);
        } else {
          revealLiveLayer();
        }
      } else {
        revealLiveLayer();
      }

      return () => {
        cancelled = true;
        if (
          readyRafId !== null &&
          typeof window !== "undefined" &&
          typeof window.cancelAnimationFrame === "function"
        ) {
          window.cancelAnimationFrame(readyRafId);
        }
        restoreUnderlay();
        openBotMountedRef.current = null;
        try {
          mounted.destroy();
        } catch {
          // Ignore cleanup errors on detached nodes.
        }
        host.replaceChildren();
      };
    } catch {
      restoreUnderlay();
      return;
    }
  }, [
    isBloub,
    config.engine,
    config.icon,
    config.color,
    size,
    shouldAnimate,
    useCachedStatic,
    keepStaticUnderlay,
    staticStateKey,
    safeId,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- blends live OpenBot/Grok task-state and expression transitions smoothly in place without recreating canvases
  useEffect(() => {
    if (isBloub || !shouldAnimate || useCachedStatic) return;
    const activeSample = proximityEnabled ? latestProximitySampleRef.current : null;
    if (config.engine === "grok") {
      const controller = grokControllerRef.current;
      if (!controller) return;
      try {
        controller.setState(grokStateForState(state, config.expression));
        controller.gaze(activeSample?.grokGaze ?? null);
      } catch {
        // Ignore state sync errors during controller teardown.
      }
      return;
    }
    try {
      openBotMountedRef.current?.update({
        state: openBotStateForState(state, { size, expression: config.expression }),
        lookAt: activeSample?.openBotLookAt ?? null,
      });
    } catch {
      // Ignore state sync errors during canvas teardown.
    }
  }, [
    isBloub,
    config.engine,
    config.expression,
    shouldAnimate,
    useCachedStatic,
    state,
    proximityEnabled,
    size,
  ]);

  const syncBloubPointerView = useCallback(() => {
    const player = bloubPlayerRef.current;
    if (!player) return;
    const current = latestBloubConfigRef.current;
    if (!isBloubEngine(current.engine)) return;
    const sample = latestProximitySampleRef.current;
    try {
      player.update(
        buildBloubAvatarOptions({
          engine: current.engine,
          icon: current.icon,
          color: current.color,
          expression: current.expression,
          state: current.state,
          size: current.size,
          theme: current.theme,
          paused: !current.shouldAnimate && sample === null && !pointerInsideRef.current,
          follow: current.interactive,
          brushable: current.brushable,
          gazeOffset: pointerInsideRef.current ? null : (sample?.openBotLookAt ?? null),
        }),
      );
    } catch {
      // Ignore pointer handoff updates during player teardown.
    }
  }, []);

  const handlePointerEnter = () => {
    pointerInsideRef.current = true;
    syncBloubPointerView();
  };

  const handlePointerLeave = () => {
    pointerInsideRef.current = false;
    pointerDownPosRef.current = null;
    pointerLastDragPosRef.current = null;
    pointerDragTravelRef.current = 0;
    syncBloubPointerView();
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!interactive) return;
    const point = { x: event.clientX, y: event.clientY };
    pointerDownPosRef.current = point;
    pointerLastDragPosRef.current = point;
    pointerDragTravelRef.current = 0;
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!interactive || pointerLastDragPosRef.current === null) return;
    const prev = pointerLastDragPosRef.current;
    const next = { x: event.clientX, y: event.clientY };
    pointerDragTravelRef.current += Math.hypot(next.x - prev.x, next.y - prev.y);
    pointerLastDragPosRef.current = next;
  };

  const handleInteractiveClick = (event: ReactMouseEvent<HTMLSpanElement>) => {
    if (!interactive) return;
    const down = pointerDownPosRef.current;
    const totalDragTravel = pointerDragTravelRef.current;
    pointerDownPosRef.current = null;
    pointerLastDragPosRef.current = null;
    pointerDragTravelRef.current = 0;
    // Do not fire a click gesture at the end of a plush fur-brushing drag stroke
    // (including back-and-forth petting that ends near the starting point).
    if (
      totalDragTravel > DRAG_CLICK_THRESHOLD_PX ||
      (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > DRAG_CLICK_THRESHOLD_PX)
    ) {
      return;
    }

    if (bloubPlayerRef.current) {
      const now = Date.now();
      rapidClickTimesRef.current = [
        ...rapidClickTimesRef.current.filter((t) => now - t < RAPID_CLICK_WINDOW_MS),
        now,
      ];
      try {
        if (rapidClickTimesRef.current.length >= 3) {
          rapidClickTimesRef.current = [];
          bloubPlayerRef.current.play("startle");
        } else {
          const nextGesture =
            BLOUB_CLICK_GESTURES[clickIndexRef.current % BLOUB_CLICK_GESTURES.length]!;
          clickIndexRef.current += 1;
          bloubPlayerRef.current.play(nextGesture);
        }
      } catch {
        // Ignore gesture errors during teardown.
      }
      return;
    }

    if (grokControllerRef.current) {
      try {
        const step = clickIndexRef.current % 3;
        clickIndexRef.current += 1;
        if (step === 0) {
          grokControllerRef.current.blink();
        } else {
          grokControllerRef.current.poke("bounce");
        }
      } catch {
        // Ignore blink/poke errors if controller is mid-teardown.
      }
      return;
    }

    if (openBotMountedRef.current) {
      try {
        // Brief joyful bounce feedback when poking an OpenBot fluffy avatar.
        openBotMountedRef.current.update({ state: openBotStateForState("done", { size }) });
        window.setTimeout(() => {
          openBotMountedRef.current?.update({
            state: openBotStateForState(latestStateRef.current, {
              size,
              expression: latestExpressionRef.current,
            }),
          });
        }, 650);
      } catch {
        // Ignore reaction errors during teardown.
      }
    }
  };

  return (
    <span
      ref={rootRef}
      data-evie-bot-avatar=""
      data-avatar-engine={config.engine}
      data-avatar-icon={config.icon}
      data-avatar-expression={config.expression}
      data-avatar-state={state}
      data-avatar-live={shouldAnimate ? "true" : "false"}
      data-avatar-interactive={interactive ? "true" : "false"}
      data-avatar-brushable={effectiveBrushable ? "true" : undefined}
      data-avatar-proximity={proximityPhase}
      onPointerEnter={interactive ? handlePointerEnter : undefined}
      onPointerLeave={interactive ? handlePointerLeave : undefined}
      onPointerDown={interactive ? handlePointerDown : undefined}
      onPointerMove={interactive ? handlePointerMove : undefined}
      onClick={interactive ? handleInteractiveClick : undefined}
      style={{ width: size, height: size, display: "inline-flex" }}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center select-none",
        interactive &&
          (effectiveBrushable ? "touch-none cursor-grab active:cursor-grabbing" : "cursor-pointer"),
        className,
      )}
    >
      {useBloubFallbackSvg ? (
        <BotShapePreview
          engine={config.engine}
          icon={config.icon}
          color={config.color}
          expression={config.expression}
          size={size}
        />
      ) : (
        <>
          {keepStaticUnderlay ? (
            <div
              ref={staticUnderlayRef}
              aria-hidden="true"
              data-evie-static-underlay="true"
              className="pointer-events-none absolute inset-0 flex size-full items-center justify-center overflow-visible"
            >
              {cachedStaticSprite ? (
                <div
                  key="static-sprite"
                  aria-hidden="true"
                  data-evie-static-sprite="true"
                  className="pointer-events-none relative size-full shrink-0 overflow-visible"
                >
                  <img
                    src={cachedStaticSprite.src}
                    alt=""
                    decoding="sync"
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
                  expression={config.expression}
                  size={size}
                />
              )}
            </div>
          ) : null}
          <div
            key="live-host"
            ref={hostRef}
            aria-hidden="true"
            className="relative z-1 size-full overflow-visible [&>canvas]:block [&>canvas]:size-full [&>svg]:block [&>svg]:size-full"
          />
        </>
      )}
    </span>
  );
}

/**
 * Lightweight pure-SVG shape thumbnail used in the Bot Studio visual shape picker and
 * non-WebGL fallbacks. Renders real silhouettes with eyes instantly without allocating WebGL2 canvases.
 */
export function BotShapePreview({
  engine,
  icon,
  color,
  expression = "natural",
  size = 34,
}: {
  readonly engine: BotAvatarEngineId;
  readonly icon: string;
  readonly color: string;
  readonly expression?: BotAvatarExpressionId | undefined;
  readonly size?: number | undefined;
}) {
  const reactId = useId();
  const safeId = reactId.replaceAll(/[^a-zA-Z0-9_-]/g, "");

  const bloubMarkup = useMemo(() => {
    if (!isBloubEngine(engine)) return null;
    try {
      return renderBloubPreviewSvg({
        engine,
        icon,
        color,
        expression,
        size,
        uid: safeId,
      });
    } catch {
      return null;
    }
  }, [engine, icon, color, expression, size, safeId]);

  const grokMarkup = useMemo(() => {
    if (engine !== "grok") return null;
    const shape = grokShapeFor(icon);
    const pinnedHex = grok.pinnedColor(shape);
    const resolvedColor = (pinnedHex ? grok.colorValue(pinnedHex) : null) ?? color;
    const grokState = grokStateForState("idle", expression);
    return renderCachedGrokPreviewSvg(
      shape,
      resolvedColor,
      grokState,
      size,
      `evie-shape-${safeId}`,
    );
  }, [engine, icon, color, expression, size, safeId]);

  if (bloubMarkup !== null) {
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size, display: "inline-flex" }}
        className="inline-flex shrink-0 items-center justify-center [&>svg]:block [&>svg]:size-full"
        dangerouslySetInnerHTML={{ __html: bloubMarkup }}
      />
    );
  }

  if (engine === "grok" && grokMarkup !== null) {
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size, display: "inline-flex" }}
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
          <stop offset="0%" stopColor="#ffffff" stopOpacity={0.22} />
          <stop offset="100%" stopColor="#000000" stopOpacity={0.14} />
        </linearGradient>
      </defs>
      <path d={def.body.path} fill={color} fillRule="nonzero" />
      <path d={def.body.path} fill={`url(#evie-ob-grad-${safeId})`} fillRule="nonzero" />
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
