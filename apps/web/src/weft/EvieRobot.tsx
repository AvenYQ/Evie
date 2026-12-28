// oxlint-disable shadcn/no-raw-colors -- Evie Dot-Matrix Visor brand SVG artwork uses fixed ceramic, dark slate metallic, and LED blue hardware palette.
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

/** Eye paths in the 100x100 Dot-Matrix Visor space (screen x=14..86, y=18..82). */
function renderEyeShape(
  side: "left" | "right",
  expression: EvieRobotExpression,
  fillUrl: string,
  accentFillUrl: string,
) {
  const isLeft = side === "left";
  const cx = isLeft ? 39 : 61;
  const cy = 50.5;

  switch (expression) {
    case "happy": {
      const d = isLeft ? "M 31 54.5 Q 39 42.2 47 54.5" : "M 53 54.5 Q 61 42.2 69 54.5";
      return (
        <path
          d={d}
          fill="none"
          stroke={fillUrl}
          strokeWidth="5.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    case "wink": {
      if (isLeft) {
        return (
          <path
            d="M 31 54.5 Q 39 42.2 47 54.5"
            fill="none"
            stroke={fillUrl}
            strokeWidth="5.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      }
      return (
        <rect
          x="53.2"
          y="48.2"
          width="15.6"
          height="4.6"
          rx="2.3"
          fill={fillUrl}
          transform="rotate(-5 61 50.5)"
        />
      );
    }
    case "curious": {
      if (isLeft) {
        return <rect x={cx - 6.8} y={cy - 13.5} width="13.6" height="27" rx="6.8" fill={fillUrl} />;
      }
      return <rect x={cx - 6.2} y={cy - 7.5} width="12.4" height="15" rx="6.2" fill={fillUrl} />;
    }
    case "surprised": {
      return <ellipse cx={cx} cy={cy} rx="8.2" ry="12.8" fill={fillUrl} />;
    }
    case "love": {
      const tx = cx - 12.6;
      const ty = cy - 12.4;
      return (
        <g transform={`translate(${tx} ${ty}) scale(1.05)`}>
          <path
            d="M 12 20.5 C 12 20.5 3.6 15.2 3.6 9.4 C 3.6 6.2 6.1 4 9 4 C 10.7 4 11.7 4.9 12 5.8 C 12.3 4.9 13.3 4 15 4 C 17.9 4 20.4 6.2 20.4 9.4 C 20.4 15.2 12 20.5 12 20.5 Z"
            fill={accentFillUrl}
          />
        </g>
      );
    }
    case "thinking": {
      return (
        <rect
          x={cx - 8}
          y={cy - 4.4}
          width="16"
          height="8.8"
          rx="4.4"
          fill={fillUrl}
          transform={isLeft ? "rotate(-4 39 50.5)" : "rotate(4 61 50.5)"}
        />
      );
    }
    case "working": {
      return (
        <rect
          x={cx - 6.6}
          y={cy - 9.5}
          width="13.2"
          height="19"
          rx="5.4"
          fill={fillUrl}
          transform={isLeft ? "rotate(4 39 50.5)" : "rotate(-4 61 50.5)"}
        />
      );
    }
    case "attentive": {
      return <rect x={cx - 6.8} y={cy - 13.8} width="13.6" height="27.6" rx="6.8" fill={fillUrl} />;
    }
    case "sleepy": {
      return (
        <rect
          x={cx - 7.8}
          y={cy + 0.6}
          width="15.6"
          height="5.2"
          rx="2.6"
          fill={fillUrl}
          fillOpacity="0.9"
        />
      );
    }
    case "blink": {
      return <rect x={cx - 8.2} y={cy - 1.8} width="16.4" height="3.6" rx="1.8" fill={fillUrl} />;
    }
    case "calm":
    default: {
      // Signature Evie Dot-Matrix vertical rounded capsule eyes (optical match to Evie app icon).
      return <rect x={cx - 6.4} y={cy - 12.6} width="12.8" height="25.2" rx="6.4" fill={fillUrl} />;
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

      // 3-layer hardware parallax: chassis tilts, visor shifts inside chamfer, LED eyes track farthest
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
  const eyeGradId = `ev-eye-${uid}`;
  const loveGradId = `ev-love-${uid}`;
  const ambientGradId = `ev-amb-${uid}`;
  const rimGradId = `ev-rim-${uid}`;
  const tileClipId = `ev-clip-tile-${uid}`;
  const visorClipId = `ev-clip-visor-${uid}`;
  const eyeGlowId = `ev-glow-${uid}`;
  const dotGridPatternId = `ev-dots-${uid}`;
  const dotMaskPatternId = `ev-dotmask-pat-${uid}`;
  const dotMaskId = `ev-dotmask-${uid}`;

  // White ceramic continuous squircle chassis on 0..100 grid (margin 4px for shadow / tilt room).
  const sqPath =
    "M28,4 L72,4 C90,4 96,10 96,28 L96,72 C96,90 90,96 72,96 L28,96 C10,96 4,90 4,72 L4,28 C4,10 10,4 28,4 Z";
  // Enlarged concentric dark matrix visor (~82.5% width x 79.6% height of chassis) with balanced white frame.
  const visorOuterPath =
    "M32.8,13.4 L67.2,13.4 C82,13.4 88,19.4 88,34.2 L88,65.8 C88,80.6 82,86.6 67.2,86.6 L32.8,86.6 C18,86.6 12,80.6 12,65.8 L12,34.2 C12,19.4 18,13.4 32.8,13.4 Z";
  const visorInnerPath =
    "M33.6,15.6 L66.4,15.6 C79.8,15.6 85.8,21.4 85.8,35 L85.8,65 C85.8,78.6 79.8,84.4 66.4,84.4 L33.6,84.4 C20.2,84.4 14.2,78.6 14.2,65 L14.2,35 C14.2,21.4 20.2,15.6 33.6,15.6 Z";

  const accentGlowColor =
    derivedExpression === "love" ? "#ff6ea8" : isFriday ? "#ffb84d" : "#4b92ff";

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
              <>
                <filter id={eyeGlowId} x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur in="SourceAlpha" stdDeviation="2.6" result="gb" />
                  <feFlood floodColor={accentGlowColor} floodOpacity="0.82" result="gc" />
                  <feComposite in="gc" in2="gb" operator="in" result="glow" />
                  <feMerge>
                    <feMergeNode in="glow" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <pattern
                  id={dotGridPatternId}
                  width="3.2"
                  height="3.2"
                  patternUnits="userSpaceOnUse"
                >
                  <circle cx="1.6" cy="1.6" r="0.82" fill="#5e82bd" fillOpacity="0.20" />
                </pattern>
                <pattern
                  id={dotMaskPatternId}
                  width="3.2"
                  height="3.2"
                  patternUnits="userSpaceOnUse"
                >
                  <circle cx="1.6" cy="1.6" r="1.06" fill="#ffffff" />
                </pattern>
                <mask id={dotMaskId}>
                  <rect x="0" y="0" width="100" height="100" fill="#000000" />
                  <rect x="10" y="14" width="80" height="72" fill={`url(#${dotMaskPatternId})`} />
                </mask>
              </>
            ) : null}
            <linearGradient id={tileGradId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="60%" stopColor="#f7f7f5" />
              <stop offset="100%" stopColor="#ecebe6" />
            </linearGradient>
            <radialGradient id={sheenGradId} cx="50%" cy="6%" r="62%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={bezelGradId} x1="25%" y1="0%" x2="75%" y2="100%">
              <stop offset="0%" stopColor="#617599" />
              <stop offset="18%" stopColor="#2c374d" />
              <stop offset="54%" stopColor="#141a27" />
              <stop offset="86%" stopColor="#263146" />
              <stop offset="100%" stopColor="#4e6080" />
            </linearGradient>
            <radialGradient id={visorGradId} cx="50%" cy="48%" r="64%">
              <stop offset="0%" stopColor="#172338" />
              <stop offset="58%" stopColor="#0d1423" />
              <stop offset="100%" stopColor="#060911" />
            </radialGradient>
            <linearGradient id={eyeGradId} x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%" stopColor={isFriday ? "#fff8e1" : "#eef8ff"} />
              <stop offset="45%" stopColor={isFriday ? "#ffd166" : "#9bd2ff"} />
              <stop offset="100%" stopColor={isFriday ? "#ff9f1c" : "#5ea4ff"} />
            </linearGradient>
            <linearGradient id={loveGradId} x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%" stopColor="#fff0f6" />
              <stop offset="45%" stopColor="#ff85b3" />
              <stop offset="100%" stopColor="#ff4d8d" />
            </linearGradient>
            <radialGradient id={ambientGradId} cx="50%" cy="52%" r="48%">
              <stop offset="0%" stopColor={accentGlowColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor="#060911" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={rimGradId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
              <stop offset="50%" stopColor="#0f172a" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#0f172a" stopOpacity="0.18" />
            </linearGradient>
          </defs>

          {/* Layer 1: Clean White Ceramic Hardware Chassis */}
          <path d={sqPath} fill={`url(#${tileGradId})`} />
          <g clipPath={`url(#${tileClipId})`}>
            <rect x="4" y="4" width="92" height="92" fill={`url(#${sheenGradId})`} />

            {/* Layer 2: Enlarged Concentric Dark Metallic Bezel + LED Dot-Matrix Panel */}
            <g data-evie-part="visor">
              <path
                d={visorOuterPath}
                fill="#0a0f1d"
                fillOpacity="0.16"
                transform="translate(0 1.2)"
              />
              <path d={visorOuterPath} fill={`url(#${bezelGradId})`} />
              <path d={visorInnerPath} fill={`url(#${visorGradId})`} />
              <g clipPath={`url(#${visorClipId})`}>
                <rect x="12" y="16" width="76" height="68" fill={`url(#${ambientGradId})`} />
                {!compact ? (
                  <rect x="12" y="16" width="76" height="68" fill={`url(#${dotGridPatternId})`} />
                ) : null}

                {/* Layer 3: Expressive Glowing Dot-Matrix LED Eyes + Subtle Cheek Glow */}
                <g
                  data-evie-part="eyes"
                  filter={!compact ? `url(#${eyeGlowId})` : undefined}
                  mask={!compact ? `url(#${dotMaskId})` : undefined}
                >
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
                      cy="64"
                      rx="4.6"
                      ry="2.5"
                      fill={derivedExpression === "love" ? "#ff78ae" : "#5ea6ff"}
                      fillOpacity="0.52"
                    />
                    <ellipse
                      cx="73.5"
                      cy="64"
                      rx="4.6"
                      ry="2.5"
                      fill={derivedExpression === "love" ? "#ff78ae" : "#5ea6ff"}
                      fillOpacity="0.52"
                    />
                  </g>
                </g>

                {/* Late-night crescent moon indicator on visor corner */}
                {isNight && !compact ? (
                  <path
                    d="M 74.5 25.5 A 3.4 3.4 0 1 0 78.8 29.8 A 2.6 2.6 0 1 1 74.5 25.5 Z"
                    fill="#9ee8ff"
                    fillOpacity="0.72"
                  />
                ) : null}

                {/* Crisp inner screen depth bevel */}
                <path
                  d={visorInnerPath}
                  fill="none"
                  stroke="#000000"
                  strokeOpacity="0.58"
                  strokeWidth="1.2"
                  transform="translate(0 0.5)"
                />
                <path
                  d={visorInnerPath}
                  fill="none"
                  stroke="#8fb3e8"
                  strokeOpacity="0.16"
                  strokeWidth="0.6"
                />
              </g>
            </g>

            {/* Outer ceramic rim */}
            <path d={sqPath} fill="none" stroke={`url(#${rimGradId})`} strokeWidth="1.3" />
          </g>
        </svg>
      </span>
    </span>
  );
}
