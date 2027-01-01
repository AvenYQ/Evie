// oxlint-disable shadcn/no-raw-colors -- Evie Dot-Matrix brand accent defaults map to Bloub LED matrix palette.
import { BotAvatar, type BotAvatarGesture, type BotAvatarState } from "@t3tools/tasks-web/avatar";
import type { BotAppearance, BotAvatarExpressionId } from "@t3tools/tasks-contracts/v1";
import { useEffect, useRef, useState } from "react";
import type { EvieDress } from "./evieEasterEggs";
import "./evie-robot.css";

export type EvieRobotExpression =
  | "calm"
  | "happy"
  | "wink"
  | "curious"
  | "thinking"
  | "working"
  | "attentive"
  | "surprised"
  | "love"
  | "sleepy"
  | "blink";

export type EvieRobotGesture =
  | "none"
  | "wake"
  | "nod"
  | "wink-hop"
  | "tilt-peek"
  | "joy-bounce"
  | "startle";

export interface EvieRobotProps {
  /** Square rendered size in CSS pixels (or controlled via className). */
  readonly size?: number;
  readonly className?: string;
  /** High-level agent/thread status driven directly by the shared Bloub matrix engine. */
  readonly state?: BotAvatarState;
  /** Always keep the Bloub matrix engine live (defaults true when state !== "idle"). */
  readonly live?: boolean;
  /** Optional override for the LED matrix accent color (hex). */
  readonly accentColor?: string;
  /** Controlled eye expression; when omitted, driven by state/scene/dress/interaction. */
  readonly expression?: EvieRobotExpression;
  /** Controlled 1-shot whole-face gesture. */
  readonly gesture?: EvieRobotGesture;
  /** Enables calm cursor eye-tracking + click/pet reactions. */
  readonly interactive?: boolean;
  /** True when the user is actively typing in a nearby composer. */
  readonly typing?: boolean;
  /** Play a single wake-up boot sequence once on mount (unless reduced motion is enabled). */
  readonly playWakeOnMount?: boolean;
  /** Compact hover-wink mode for the 20px sidebar brand icon. */
  readonly sidebar?: boolean;
  /** Time-of-day subtle visor easter egg (night crescent / Friday golden tint). */
  readonly dress?: EvieDress;
  /** Optional scene flavor (morning / work / lunch / afternoon / night / surprise). */
  readonly scene?: string;
  /** Fired whenever the user clicks/pets the interactive robot. */
  readonly onInteract?: (reaction: {
    readonly expression: EvieRobotExpression;
    readonly gesture: EvieRobotGesture;
  }) => void;
  /** Fired once the initial wake sequence settles. */
  readonly onWakeSettled?: () => void;
}

const EVIE_MATRIX_BLUE = "#5da3ff";
const EVIE_MATRIX_FRIDAY = "#E09F3E";
const EVIE_MATRIX_LOVE = "#DF626C";
const EVIE_MATRIX_BLOCKED = "#DF626C";
const EVIE_MATRIX_WAITING = "#E09F3E";

const PROXIMITY_RADIUS_PX = 280;
const PROXIMITY_RELEASE_PX = 310;
const WAKE_DURATION_MS = 900;
const REACTION_DURATION_MS = 1280;
const RAPID_POKE_WINDOW_MS = 950;

const CLICK_REACTIONS: ReadonlyArray<{
  readonly expression: EvieRobotExpression;
  readonly gesture: EvieRobotGesture;
}> = [
  { expression: "happy", gesture: "nod" },
  { expression: "wink", gesture: "wink-hop" },
  { expression: "curious", gesture: "tilt-peek" },
  { expression: "love", gesture: "joy-bounce" },
];

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function mapExpressionToBotExpression(expression: EvieRobotExpression): BotAvatarExpressionId {
  switch (expression) {
    case "happy":
    case "love":
    case "wink":
      return "smile";
    case "curious":
    case "attentive":
      return "curious";
    case "thinking":
      return "natural";
    case "working":
      return "focus";
    case "surprised":
      return "surprise";
    case "sleepy":
    case "blink":
      return "drowsy";
    case "calm":
    default:
      return "natural";
  }
}

function mapGestureToBotGesture(gesture: EvieRobotGesture): BotAvatarGesture | null {
  switch (gesture) {
    case "wake":
      return "hop";
    case "nod":
      return "nod";
    case "wink-hop":
      return "wink";
    case "tilt-peek":
      return "tilt";
    case "joy-bounce":
      return "laugh";
    case "startle":
      return "shake";
    case "none":
    default:
      return null;
  }
}

function resolveBotState(
  explicitState: BotAvatarState | undefined,
  expression: EvieRobotExpression,
  typing: boolean,
): BotAvatarState {
  if (explicitState !== undefined) return explicitState;
  if (expression === "thinking") return "thinking";
  if (expression === "working") return "working";
  if (typing || expression === "attentive") return "waiting";
  if (expression === "happy" || expression === "love") return "done";
  return "idle";
}

function resolveAccentColor(input: {
  readonly explicit: string | undefined;
  readonly state: BotAvatarState;
  readonly expression: EvieRobotExpression;
  readonly dress: EvieDress;
}): string {
  if (input.explicit) return input.explicit;
  if (input.expression === "love") return EVIE_MATRIX_LOVE;
  if (input.state === "blocked") return EVIE_MATRIX_BLOCKED;
  if (input.dress === "friday") return EVIE_MATRIX_FRIDAY;
  if (input.state === "waiting" && input.expression !== "attentive") return EVIE_MATRIX_WAITING;
  return EVIE_MATRIX_BLUE;
}

/** Evie's LED Dot-Matrix robot backed by the shared Bloub `bloub-matrix` engine (reused from Evie Bots). */
export function EvieRobot({
  size,
  className,
  state: explicitState,
  live,
  accentColor,
  expression: controlledExpression,
  gesture: controlledGesture,
  interactive = false,
  typing = false,
  playWakeOnMount = false,
  sidebar = false,
  dress = null,
  scene,
  onInteract,
  onWakeSettled,
}: EvieRobotProps) {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const trackingActiveRef = useRef(false);
  const clickIndexRef = useRef(0);
  const pokeTimesRef = useRef<number[]>([]);
  const reactionTimerRef = useRef<number | null>(null);
  const blinkTimerRef = useRef<number | null>(null);
  const wakeSettledRef = useRef(false);

  const [waking, setWaking] = useState(() => playWakeOnMount && !prefersReducedMotion());
  const [reaction, setReaction] = useState<{
    readonly expression: EvieRobotExpression;
    readonly gesture: EvieRobotGesture;
  } | null>(null);
  const [blinking, setBlinking] = useState(false);
  const [tracking, setTracking] = useState(false);
  const [gestureNonce, setGestureNonce] = useState(() => (playWakeOnMount ? 1 : 0));

  const resolvedSize = size ?? (sidebar ? 20 : 36);
  const compact = sidebar || resolvedSize <= 24;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives one-shot mount wake sequence timer cleanly and notifies caller on settle
  useEffect(() => {
    if (!waking) return;
    const timer = window.setTimeout(() => {
      setWaking(false);
      if (!wakeSettledRef.current) {
        wakeSettledRef.current = true;
        onWakeSettled?.();
      }
    }, WAKE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [waking, onWakeSettled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cleans up discrete reaction & blink timeouts on unmount
  useEffect(() => {
    return () => {
      if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
      if (blinkTimerRef.current !== null) window.clearTimeout(blinkTimerRef.current);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches calm window pointer proximity listener for subtle chassis tilt and test-observable tracking telemetry
  useEffect(() => {
    if (!interactive || prefersReducedMotion()) return;
    let rafId: number | null = null;
    let latestPoint: { x: number; y: number } | null = null;
    let cachedRect: DOMRect | null = null;
    let cachedRectAt = 0;

    const resetTransform = () => {
      const el = rootRef.current;
      if (!el) return;
      el.style.setProperty("--ev-tilt-x", "0deg");
      el.style.setProperty("--ev-tilt-y", "0deg");
      el.style.setProperty("--ev-face-x", "0px");
      el.style.setProperty("--ev-face-y", "0px");
      el.style.setProperty("--ev-visor-x", "0px");
      el.style.setProperty("--ev-visor-y", "0px");
      el.style.setProperty("--ev-eye-x", "0px");
      el.style.setProperty("--ev-eye-y", "0px");
      if (trackingActiveRef.current) {
        trackingActiveRef.current = false;
        setTracking(false);
      }
    };

    const evaluate = () => {
      rafId = null;
      const el = rootRef.current;
      const pt = latestPoint;
      if (!el || !el.isConnected || pt === null) {
        resetTransform();
        return;
      }
      const now = performance.now();
      if (cachedRect === null || now - cachedRectAt > 180) {
        cachedRect = el.getBoundingClientRect();
        cachedRectAt = now;
      }
      if (cachedRect.width <= 0 || cachedRect.height <= 0) {
        resetTransform();
        return;
      }
      const cx = cachedRect.left + cachedRect.width * 0.5;
      const cy = cachedRect.top + cachedRect.height * 0.5;
      const dx = pt.x - cx;
      const dy = pt.y - cy;
      const dist = Math.hypot(dx, dy);
      const cutoff = trackingActiveRef.current ? PROXIMITY_RELEASE_PX : PROXIMITY_RADIUS_PX;
      if (dist >= cutoff) {
        resetTransform();
        return;
      }
      const linear = Math.max(0, Math.min(1, (cutoff - dist) / (cutoff * 0.65)));
      const weight = linear * linear * (3 - 2 * linear);
      const nx = Math.tanh(dx / 110);
      const ny = Math.tanh(dy / 110);

      el.style.setProperty("--ev-tilt-x", `${(-ny * 6.5 * weight).toFixed(2)}deg`);
      el.style.setProperty("--ev-tilt-y", `${(nx * 7.5 * weight).toFixed(2)}deg`);
      el.style.setProperty("--ev-face-x", `${(nx * 2 * weight).toFixed(2)}px`);
      el.style.setProperty("--ev-face-y", `${(ny * 1.5 * weight).toFixed(2)}px`);
      el.style.setProperty("--ev-visor-x", `${(nx * 1.4 * weight).toFixed(2)}px`);
      el.style.setProperty("--ev-visor-y", `${(ny * 1.1 * weight).toFixed(2)}px`);
      el.style.setProperty("--ev-eye-x", `${(nx * 5.2 * weight).toFixed(2)}px`);
      el.style.setProperty("--ev-eye-y", `${(ny * 3.6 * weight).toFixed(2)}px`);

      if (!trackingActiveRef.current) {
        trackingActiveRef.current = true;
        setTracking(true);
      }
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(evaluate);
    };

    const onMove = (event: PointerEvent) => {
      latestPoint = { x: event.clientX, y: event.clientY };
      schedule();
    };
    const onClear = () => {
      latestPoint = null;
      schedule();
    };
    const onLayoutShift = () => {
      cachedRect = null;
      cachedRectAt = 0;
      if (latestPoint !== null) schedule();
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("blur", onClear, { passive: true });
    window.addEventListener("scroll", onLayoutShift, { capture: true, passive: true });
    window.addEventListener("resize", onLayoutShift, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("blur", onClear);
      window.removeEventListener("scroll", onLayoutShift, { capture: true });
      window.removeEventListener("resize", onLayoutShift);
      resetTransform();
    };
  }, [interactive]);

  const triggerReaction = (next: {
    readonly expression: EvieRobotExpression;
    readonly gesture: EvieRobotGesture;
  }) => {
    setWaking(false);
    setReaction(next);
    setGestureNonce((nonce) => nonce + 1);
    onInteract?.(next);
    if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = window.setTimeout(() => {
      reactionTimerRef.current = null;
      setReaction(null);
      if (!prefersReducedMotion()) {
        setBlinking(true);
        if (blinkTimerRef.current !== null) window.clearTimeout(blinkTimerRef.current);
        blinkTimerRef.current = window.setTimeout(() => {
          blinkTimerRef.current = null;
          setBlinking(false);
        }, 150);
      }
    }, REACTION_DURATION_MS);
  };

  const handleClick = () => {
    if (!interactive) return;
    const now = Date.now();
    pokeTimesRef.current = [
      ...pokeTimesRef.current.filter((t) => now - t < RAPID_POKE_WINDOW_MS),
      now,
    ];
    if (pokeTimesRef.current.length >= 3) {
      pokeTimesRef.current = [];
      triggerReaction({ expression: "surprised", gesture: "startle" });
      return;
    }
    const next = CLICK_REACTIONS[clickIndexRef.current % CLICK_REACTIONS.length]!;
    clickIndexRef.current += 1;
    triggerReaction(next);
  };

  const handlePointerEnter = () => {
    if ((!interactive && !sidebar) || prefersReducedMotion() || reaction !== null || waking) return;
    setBlinking(true);
    setGestureNonce((nonce) => nonce + 1);
    if (blinkTimerRef.current !== null) window.clearTimeout(blinkTimerRef.current);
    blinkTimerRef.current = window.setTimeout(() => {
      blinkTimerRef.current = null;
      setBlinking(false);
    }, 150);
  };

  const derivedExpression: EvieRobotExpression =
    controlledExpression ??
    (reaction !== null
      ? reaction.expression
      : waking
        ? "happy"
        : typing
          ? "attentive"
          : explicitState === "thinking"
            ? "thinking"
            : explicitState === "working"
              ? "working"
              : explicitState === "waiting"
                ? "curious"
                : explicitState === "done"
                  ? "happy"
                  : explicitState === "blocked"
                    ? "surprised"
                    : dress === "night" && !tracking
                      ? "sleepy"
                      : scene === "surprise"
                        ? "happy"
                        : "calm");

  const derivedGesture: EvieRobotGesture =
    controlledGesture ?? (reaction !== null ? reaction.gesture : waking ? "wake" : "none");

  const botState = resolveBotState(explicitState, derivedExpression, typing);
  const botExpression = mapExpressionToBotExpression(derivedExpression);
  const botGesture: BotAvatarGesture | null =
    blinking && derivedGesture === "none" ? "wink" : mapGestureToBotGesture(derivedGesture);
  const matrixColor = resolveAccentColor({
    explicit: accentColor,
    state: botState,
    expression: derivedExpression,
    dress,
  });

  const appearance: BotAppearance = {
    shape: "capsule",
    color: "blue",
    accessory: "none",
    avatarEngine: "bloub-matrix",
    avatarIcon: "squircle",
    avatarColor: matrixColor,
    avatarExpression: botExpression,
  };

  const shouldRunLive =
    live ?? (botState !== "idle" || reaction !== null || waking || blinking || typing);

  return (
    <span
      ref={rootRef}
      className={className}
      style={size !== undefined ? { width: `${size}px`, height: `${size}px` } : undefined}
      data-evie-robot=""
      data-evie-engine="bloub-matrix"
      data-evie-state={botState}
      data-evie-expression={derivedExpression}
      data-evie-gesture={derivedGesture}
      data-evie-interactive={interactive ? "true" : undefined}
      data-evie-tracking={tracking ? "true" : undefined}
      data-evie-typing={typing ? "true" : undefined}
      data-evie-blinking={blinking ? "true" : undefined}
      data-evie-sidebar={sidebar ? "true" : undefined}
      data-evie-dress={dress ?? undefined}
      onClick={interactive ? handleClick : undefined}
      onPointerEnter={interactive || sidebar ? handlePointerEnter : undefined}
    >
      <span data-evie-part="stage">
        <span className="pointer-events-none relative block size-full">
          <BotAvatar
            botId="evie-mascot"
            appearance={appearance}
            size={resolvedSize}
            state={botState}
            live={shouldRunLive}
            interactive={interactive}
            brushable={false}
            gesture={botGesture}
            gestureNonce={gestureNonce}
            className="size-full"
          />
          {dress === "night" && !compact ? (
            <svg
              viewBox="0 0 100 100"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 size-full"
            >
              <path
                d="M 74.5 23.5 A 3.6 3.6 0 1 0 79.1 28.1 A 2.8 2.8 0 1 1 74.5 23.5 Z"
                fill="#9ee8ff"
                fillOpacity="0.82"
              />
            </svg>
          ) : null}
        </span>
      </span>
    </span>
  );
}
