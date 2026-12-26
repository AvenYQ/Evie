// oxlint-disable shadcn/no-raw-colors -- Evie Visor brand SVG artwork uses fixed ceramic, obsidian, and cyan hardware palette.
import { useEffect, useId, useRef, useState } from "react";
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
  /** Controlled eye expression; when omitted, driven by scene/dress/interaction. */
  readonly expression?: EvieRobotExpression;
  /** Controlled 1-shot whole-face gesture. */
  readonly gesture?: EvieRobotGesture;
  /** Enables calm cursor eye-tracking + 3-layer face parallax + click/pet reactions. */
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

/**
 * Pure-vector Eye Paths rendered inside the 100x100 Evie Visor coordinate space.
 * Visor spans x=14..86, y=24..76 (center 50, 50).
 * Left eye center ~(37, 50.5), Right eye center ~(63, 50.5).
 */
function renderEyeShape(
  side: "left" | "right",
  expression: EvieRobotExpression,
  fillUrl: string,
  accentFillUrl: string,
) {
  const isLeft = side === "left";
  const cx = isLeft ? 37.5 : 62.5;
  const cy = 50.5;

  switch (expression) {
    case "happy": {
      // Silky upturned crescent smile arcs (^ ^)
      const d = isLeft ? "M 29.8 53.6 Q 37.5 43.2 45.2 53.6" : "M 54.8 53.6 Q 62.5 43.2 70.2 53.6";
      return (
        <path
          d={d}
          fill="none"
          stroke={fillUrl}
          strokeWidth="4.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    case "wink": {
      if (isLeft) {
        return (
          <path
            d="M 29.8 53.6 Q 37.5 43.2 45.2 53.6"
            fill="none"
            stroke={fillUrl}
            strokeWidth="4.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      }
      return (
        <rect
          x="54.8"
          y="48.8"
          width="15.4"
          height="3.8"
          rx="1.9"
          fill={fillUrl}
          transform="rotate(-5 62.5 50.7)"
        />
      );
    }
    case "curious": {
      if (isLeft) {
        // Left eye: bright wide curious oval
        return <ellipse cx={cx} cy={cy - 0.5} rx="7.6" ry="8.4" fill={fillUrl} />;
      }
      // Right eye: gently squinted intrigued arch
      return (
        <path
          d="M 55.2 52.8 C 55.6 46.8 59 44.8 63 45.2 C 66.8 45.6 69.8 47.6 69.8 52 C 69.8 54 68.4 54.8 66.6 54.4 C 63.6 53.8 59.8 53.8 57 54.4 C 55.8 54.8 55 54 55.2 52.8 Z"
          fill={fillUrl}
        />
      );
    }
    case "surprised": {
      // Wide bright rounded O O eyes with crisp inner glint
      return (
        <g>
          <ellipse cx={cx} cy={cy} rx="7.8" ry="9.2" fill={fillUrl} />
          <circle cx={cx - 2.1} cy={cy - 2.6} r="2.1" fill="#ffffff" fillOpacity="0.88" />
        </g>
      );
    }
    case "love": {
      // Luminous radiant heart eyes (♥ ♥)
      const tx = cx - 12;
      const ty = cy - 11.5;
      return (
        <g transform={`translate(${tx} ${ty}) scale(0.95)`}>
          <path
            d="M 12 20.5 C 12 20.5 3.6 15.2 3.6 9.4 C 3.6 6.2 6.1 4 9 4 C 10.7 4 11.7 4.9 12 5.8 C 12.3 4.9 13.3 4 15 4 C 17.9 4 20.4 6.2 20.4 9.4 C 20.4 15.2 12 20.5 12 20.5 Z"
            fill={accentFillUrl}
          />
        </g>
      );
    }
    case "thinking": {
      // Analytical focused sleek horizontal-rounded visor capsules
      return (
        <rect
          x={cx - 7.8}
          y={cy - 3.6}
          width="15.6"
          height="7.2"
          rx="3.6"
          fill={fillUrl}
          transform={isLeft ? "rotate(-4 37.5 50.5)" : "rotate(4 62.5 50.5)"}
        />
      );
    }
    case "working": {
      // Energetic determined focused gaze
      const d = isLeft
        ? "M 29.6 46.8 L 45.2 48.2 C 45.6 53.8 42.4 56.6 37.2 56.4 C 32.2 56.2 29.2 52.8 29.6 46.8 Z"
        : "M 70.4 46.8 L 54.8 48.2 C 54.4 53.8 57.6 56.6 62.8 56.4 C 67.8 56.2 70.8 52.8 70.4 46.8 Z";
      return <path d={d} fill={fillUrl} />;
    }
    case "attentive": {
      // Brightened wide listening gaze gently arched
      const d = isLeft
        ? "M 29.6 52.6 C 29.8 44.8 33.4 41.8 37.8 42 C 42.2 42.2 45.4 45.4 45.4 52 C 45.4 55 43.8 56.4 41.8 55.8 C 39.2 55 35.8 55 33 55.8 C 31 56.4 29.5 55 29.6 52.6 Z"
        : "M 70.4 52.6 C 70.2 44.8 66.6 41.8 62.2 42 C 57.8 42.2 54.6 45.4 54.6 52 C 54.6 55 56.2 56.4 58.2 55.8 C 60.8 55 64.2 55 67 55.8 C 69 56.4 70.5 55 70.4 52.6 Z";
      return <path d={d} fill={fillUrl} />;
    }
    case "sleepy": {
      // Serene half-lidded dreamy horizontal arcs
      return (
        <rect
          x={cx - 7.6}
          y={cy + 0.5}
          width="15.2"
          height="4.4"
          rx="2.2"
          fill={fillUrl}
          fillOpacity="0.88"
        />
      );
    }
    case "blink": {
      return <rect x={cx - 8} y={cy - 1.4} width="16" height="2.8" rx="1.4" fill={fillUrl} />;
    }
    case "calm":
    default: {
      // Signature Evie Visor serene arched eyes (exact optical match to Evie app icon!)
      const d = isLeft
        ? "M 28.8 52.4 C 29 45.8 33 42.6 38.2 42.8 C 43 43 45.8 46 45.8 51.8 C 45.8 54.6 44.2 55.8 42.2 55.3 C 39.4 54.6 35.6 54.6 32.4 55.6 C 30.2 56.2 28.6 54.8 28.8 52.4 Z"
        : "M 71.2 52.4 C 71 45.8 67 42.6 61.8 42.8 C 57 43 54.2 46 54.2 51.8 C 54.2 54.6 55.8 55.8 57.8 55.3 C 60.6 54.6 64.4 54.6 67.6 55.6 C 69.8 56.2 71.4 54.8 71.2 52.4 Z";
      return (
        <path
          d={d}
          fill={fillUrl}
          transform={isLeft ? "rotate(-6 37.5 49.5)" : "rotate(6 62.5 49.5)"}
        />
      );
    }
  }
}

export function EvieRobot({
  size,
  className,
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
  const reactId = useId();
  const uid = reactId.replaceAll(/[^a-zA-Z0-9_-]/g, "");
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

  const compact = sidebar || (size !== undefined && size <= 28);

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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches calm window pointer proximity listener for 3-layer face parallax and eye tracking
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
      el.style.setProperty("--ev-eye-l-scale", "1");
      el.style.setProperty("--ev-eye-r-scale", "1");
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

      // 3-layer hardware parallax: chassis tilts, visor shifts inside chamfer, eyes track farthest
      const tiltY = nx * 11 * weight;
      const tiltX = -ny * 9.5 * weight;
      const faceX = nx * 3.2 * weight;
      const faceY = ny * 2.4 * weight;
      const visorX = nx * 2.2 * weight;
      const visorY = ny * 1.6 * weight;
      const eyeX = nx * 7.8 * weight;
      const eyeY = ny * 5.2 * weight;
      const leftScale = 1 - nx * 0.045 * weight;
      const rightScale = 1 + nx * 0.045 * weight;

      el.style.setProperty("--ev-tilt-x", `${tiltX.toFixed(2)}deg`);
      el.style.setProperty("--ev-tilt-y", `${tiltY.toFixed(2)}deg`);
      el.style.setProperty("--ev-face-x", `${faceX.toFixed(2)}px`);
      el.style.setProperty("--ev-face-y", `${faceY.toFixed(2)}px`);
      el.style.setProperty("--ev-visor-x", `${visorX.toFixed(2)}px`);
      el.style.setProperty("--ev-visor-y", `${visorY.toFixed(2)}px`);
      el.style.setProperty("--ev-eye-x", `${eyeX.toFixed(2)}px`);
      el.style.setProperty("--ev-eye-y", `${eyeY.toFixed(2)}px`);
      el.style.setProperty("--ev-eye-l-scale", leftScale.toFixed(3));
      el.style.setProperty("--ev-eye-r-scale", rightScale.toFixed(3));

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
    onInteract?.(next);
    if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = window.setTimeout(() => {
      reactionTimerRef.current = null;
      setReaction(null);
      // Follow up with a crisp single natural settle-blink once back to calm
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
    if (!interactive || prefersReducedMotion() || reaction !== null || waking) return;
    // Play a quick single natural blink when the pointer lands directly on Evie
    setBlinking(true);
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
          : dress === "night" && !tracking
            ? "sleepy"
            : scene === "surprise"
              ? "happy"
              : "calm");

  const derivedGesture: EvieRobotGesture =
    controlledGesture ?? (reaction !== null ? reaction.gesture : waking ? "wake" : "none");

  const isFriday = dress === "friday";
  const isNight = dress === "night";

  const tileGradId = `ev-tile-${uid}`;
  const sheenGradId = `ev-sheen-${uid}`;
  const bezelGradId = `ev-bezel-${uid}`;
  const visorGradId = `ev-visor-${uid}`;
  const domeGradId = `ev-dome-${uid}`;
  const eyeGradId = `ev-eye-${uid}`;
  const loveGradId = `ev-love-${uid}`;
  const ambientGradId = `ev-amb-${uid}`;
  const rimGradId = `ev-rim-${uid}`;
  const tileClipId = `ev-clip-tile-${uid}`;
  const visorClipId = `ev-clip-visor-${uid}`;
  const eyeGlowId = `ev-glow-${uid}`;

  // Exact Apple continuous squircle on 0..100 grid (margin 4px for shadow / tilt breathing room)
  const sqPath =
    "M28,4 L72,4 C90,4 96,10 96,28 L96,72 C96,90 90,96 72,96 L28,96 C10,96 4,90 4,72 L4,28 C4,10 10,4 28,4 Z";
  const visorOuterPath =
    "M35,23.5 L65,23.5 C80,23.5 87.5,31 87.5,50 C87.5,69 80,76.5 65,76.5 L35,76.5 C20,76.5 12.5,69 12.5,50 C12.5,31 20,23.5 35,23.5 Z";
  const visorInnerPath =
    "M35.5,25.6 L64.5,25.6 C78.5,25.6 85.4,32.5 85.4,50 C85.4,67.5 78.5,74.4 64.5,74.4 L35.5,74.4 C21.5,74.4 14.6,67.5 14.6,50 C14.6,32.5 21.5,25.6 35.5,25.6 Z";

  return (
    <span
      ref={rootRef}
      className={className}
      style={size !== undefined ? { width: `${size}px`, height: `${size}px` } : undefined}
      data-evie-robot=""
      data-evie-expression={derivedExpression}
      data-evie-gesture={derivedGesture}
      data-evie-interactive={interactive ? "true" : undefined}
      data-evie-tracking={tracking ? "true" : undefined}
      data-evie-typing={typing ? "true" : undefined}
      data-evie-blinking={blinking ? "true" : undefined}
      data-evie-sidebar={sidebar ? "true" : undefined}
      data-evie-dress={dress ?? undefined}
      onClick={interactive ? handleClick : undefined}
      onPointerEnter={interactive ? handlePointerEnter : undefined}
    >
      <span data-evie-part="stage">
        <svg viewBox="0 0 100 100" data-evie-part="svg" aria-hidden="true">
          <defs>
            <clipPath id={tileClipId}>
              <path d={sqPath} />
            </clipPath>
            <clipPath id={visorClipId}>
              <path d={visorInnerPath} />
            </clipPath>
            {!compact ? (
              <filter id={eyeGlowId} x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur in="SourceAlpha" stdDeviation="2.4" result="gb" />
                <feFlood
                  floodColor={
                    derivedExpression === "love" ? "#ff6ea8" : isFriday ? "#ffb84d" : "#2cc8ff"
                  }
                  floodOpacity="0.72"
                  result="gc"
                />
                <feComposite in="gc" in2="gb" operator="in" result="glow" />
                <feMerge>
                  <feMergeNode in="glow" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            ) : null}
            <linearGradient id={tileGradId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#fcfcfa" />
              <stop offset="56%" stopColor="#f2f1ed" />
              <stop offset="100%" stopColor="#e3e2dc" />
            </linearGradient>
            <radialGradient id={sheenGradId} cx="50%" cy="10%" r="64%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={bezelGradId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#b9b8b0" />
              <stop offset="40%" stopColor="#d4d3cc" />
              <stop offset="74%" stopColor="#eeede8" />
              <stop offset="100%" stopColor="#ffffff" />
            </linearGradient>
            <linearGradient id={visorGradId} x1="20%" y1="0%" x2="80%" y2="100%">
              <stop offset="0%" stopColor="#1b2232" />
              <stop offset="40%" stopColor="#0b0e17" />
              <stop offset="100%" stopColor="#05070c" />
            </linearGradient>
            <linearGradient id={domeGradId} x1="35%" y1="0%" x2="65%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.24" />
              <stop offset="52%" stopColor="#b8dcff" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={eyeGradId} x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%" stopColor={isFriday ? "#fff8e1" : "#f2ffff"} />
              <stop offset="38%" stopColor={isFriday ? "#ffd166" : "#7ceaff"} />
              <stop offset="100%" stopColor={isFriday ? "#ff9f1c" : "#1eaaff"} />
            </linearGradient>
            <linearGradient id={loveGradId} x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%" stopColor="#fff0f6" />
              <stop offset="45%" stopColor="#ff85b3" />
              <stop offset="100%" stopColor="#ff4d8d" />
            </linearGradient>
            <radialGradient id={ambientGradId} cx="50%" cy="54%" r="50%">
              <stop
                offset="0%"
                stopColor={
                  derivedExpression === "love" ? "#ff6ea8" : isFriday ? "#ffb84d" : "#32c8ff"
                }
                stopOpacity="0.26"
              />
              <stop offset="100%" stopColor="#05070c" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={rimGradId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
              <stop offset="50%" stopColor="#0f172a" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#0f172a" stopOpacity="0.16" />
            </linearGradient>
          </defs>

          {/* Layer 1: Satin Titanium-Porcelain Hardware Chassis */}
          <path d={sqPath} fill={`url(#${tileGradId})`} />
          <g clipPath={`url(#${tileClipId})`}>
            <rect x="4" y="4" width="92" height="92" fill={`url(#${sheenGradId})`} />

            {/* Layer 2: Precision CNC Chamfer + Glossy Obsidian Optical Visor */}
            <g data-evie-part="visor">
              <path d={visorOuterPath} fill={`url(#${bezelGradId})`} />
              <path d={visorInnerPath} fill={`url(#${visorGradId})`} />
              <g clipPath={`url(#${visorClipId})`}>
                <rect x="12" y="22" width="76" height="56" fill={`url(#${ambientGradId})`} />

                {/* Layer 3: Expressive Glowing Eyes + Subtle Cheek Glow */}
                <g data-evie-part="eyes" filter={!compact ? `url(#${eyeGlowId})` : undefined}>
                  <g data-evie-part="eye-left">
                    {renderEyeShape(
                      "left",
                      derivedExpression,
                      `url(#${eyeGradId})`,
                      `url(#${loveGradId})`,
                    )}
                  </g>
                  <g data-evie-part="eye-right">
                    {renderEyeShape(
                      "right",
                      derivedExpression,
                      `url(#${eyeGradId})`,
                      `url(#${loveGradId})`,
                    )}
                  </g>
                  {/* Warm digital blush cheeks on happy / love expressions */}
                  <g data-evie-part="cheeks">
                    <ellipse
                      cx="26.5"
                      cy="60"
                      rx="4.2"
                      ry="2.2"
                      fill={derivedExpression === "love" ? "#ff78ae" : "#5ce1ff"}
                      fillOpacity="0.48"
                    />
                    <ellipse
                      cx="73.5"
                      cy="60"
                      rx="4.2"
                      ry="2.2"
                      fill={derivedExpression === "love" ? "#ff78ae" : "#5ce1ff"}
                      fillOpacity="0.48"
                    />
                  </g>
                </g>

                {/* Late-night crescent moon indicator on visor corner */}
                {isNight && !compact ? (
                  <path
                    d="M 74.5 31.5 A 3.4 3.4 0 1 0 78.8 35.8 A 2.6 2.6 0 1 1 74.5 31.5 Z"
                    fill="#9ee8ff"
                    fillOpacity="0.7"
                  />
                ) : null}

                {/* Subtle curved optical dome reflection */}
                <ellipse cx="50" cy="24" rx="38" ry="17" fill={`url(#${domeGradId})`} />
                <path
                  d={visorInnerPath}
                  fill="none"
                  stroke="#000000"
                  strokeOpacity="0.46"
                  strokeWidth="1.2"
                  transform="translate(0 0.5)"
                />
                <path
                  d={visorInnerPath}
                  fill="none"
                  stroke="#ffffff"
                  strokeOpacity="0.16"
                  strokeWidth="0.6"
                />
              </g>
            </g>

            {/* Outer satin rim */}
            <path d={sqPath} fill="none" stroke={`url(#${rimGradId})`} strokeWidth="1.3" />
          </g>
        </svg>
      </span>
    </span>
  );
}
