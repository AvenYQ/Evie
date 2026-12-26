// oxlint-disable shadcn/no-raw-colors -- Evie Visor brand SVG artwork uses fixed ceramic, obsidian, and cyan hardware palette.
import { useId, useState } from "react";

import { observeVisibleAnimation } from "../lib/visibleAnimation";
import type { EvieDress } from "./evieEasterEggs";
import "./evie-tool-mark.css";

const BIG_SPARK =
  "M 86 8 L 88.5 14.5 L 95 17 L 88.5 19.5 L 86 26 L 83.5 19.5 L 77 17 L 83.5 14.5 Z";
const SMALL_SPARK =
  "M 14 14 L 15.8 18.7 L 20.5 20.5 L 15.8 22.3 L 14 27 L 12.2 22.3 L 7.5 20.5 L 12.2 18.7 Z";

const SQ_PATH =
  "M28,4 L72,4 C90,4 96,10 96,28 L96,72 C96,90 90,96 72,96 L28,96 C10,96 4,90 4,72 L4,28 C4,10 10,4 28,4 Z";
const VISOR_OUTER_PATH =
  "M35,23.5 L65,23.5 C80,23.5 87.5,31 87.5,50 C87.5,69 80,76.5 65,76.5 L35,76.5 C20,76.5 12.5,69 12.5,50 C12.5,31 20,23.5 35,23.5 Z";
const VISOR_INNER_PATH =
  "M35.5,25.6 L64.5,25.6 C78.5,25.6 85.4,32.5 85.4,50 C85.4,67.5 78.5,74.4 64.5,74.4 L35.5,74.4 C21.5,74.4 14.6,67.5 14.6,50 C14.6,32.5 21.5,25.6 35.5,25.6 Z";

function ToolEyes({
  live,
  mood,
  settled,
  fillUrl,
}: {
  readonly live: boolean;
  readonly mood: "work" | "think";
  readonly settled: boolean;
  readonly fillUrl: string;
}) {
  if (settled) {
    // Satisfied joyful crescent smile eyes (^ ^) once work completes
    return (
      <>
        <path
          d="M 29.8 53.6 Q 37.5 43.2 45.2 53.6"
          fill="none"
          stroke={fillUrl}
          strokeWidth="4.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 54.8 53.6 Q 62.5 43.2 70.2 53.6"
          fill="none"
          stroke={fillUrl}
          strokeWidth="4.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    );
  }
  if (live && mood === "think") {
    // Focused analytical scanning bars while thinking
    return (
      <>
        <rect x="29.5" y="46.4" width="16" height="7.4" rx="3.7" fill={fillUrl} />
        <rect x="54.5" y="46.4" width="16" height="7.4" rx="3.7" fill={fillUrl} />
      </>
    );
  }
  if (live && mood === "work") {
    // Determined focused work eyes
    return (
      <>
        <path
          d="M 29.6 46.8 L 45.2 48.2 C 45.6 53.8 42.4 56.6 37.2 56.4 C 32.2 56.2 29.2 52.8 29.6 46.8 Z"
          fill={fillUrl}
        />
        <path
          d="M 70.4 46.8 L 54.8 48.2 C 54.4 53.8 57.6 56.6 62.8 56.4 C 67.8 56.2 70.8 52.8 70.4 46.8 Z"
          fill={fillUrl}
        />
      </>
    );
  }
  // Resting calm Evie Visor gaze
  return (
    <>
      <path
        d="M 28.8 52.4 C 29 45.8 33 42.6 38.2 42.8 C 43 43 45.8 46 45.8 51.8 C 45.8 54.6 44.2 55.8 42.2 55.3 C 39.4 54.6 35.6 54.6 32.4 55.6 C 30.2 56.2 28.6 54.8 28.8 52.4 Z"
        fill={fillUrl}
        transform="rotate(-6 37.5 49.5)"
      />
      <path
        d="M 71.2 52.4 C 71 45.8 67 42.6 61.8 42.8 C 57 43 54.2 46 54.2 51.8 C 54.2 54.6 55.8 55.8 57.8 55.3 C 60.6 54.6 64.4 54.6 67.6 55.6 C 69.8 56.2 71.4 54.8 71.2 52.4 Z"
        fill={fillUrl}
        transform="rotate(6 62.5 49.5)"
      />
    </>
  );
}

/**
 * Evie's pure-vector mini Visor robot on 16px tool/thinking rows and compact badges.
 * Moves only while live (paused offscreen via observeVisibleAnimation), then settles once
 * with a crisp happy nod and stays completely still.
 */
export function EvieToolMark({
  className,
  live = false,
  mood = "work",
  dress = null,
  variant = "head",
}: {
  className?: string;
  live?: boolean | undefined;
  mood?: "work" | "think";
  /** Easter eggs: sleepy moon glint late at night, amber-gold eyes on Friday. */
  dress?: EvieDress;
  variant?: "head" | "full";
}) {
  const reactId = useId();
  const uid = reactId.replaceAll(/[^a-zA-Z0-9_-]/g, "");
  // A row that mounts finished stays still; only one that was running settles once when it ends.
  const [sawLive, setSawLive] = useState(live);
  if (live && !sawLive) setSawLive(true);
  const state = live ? "live" : sawLive ? "settled" : undefined;

  const isFriday = dress === "friday";
  const tileGradId = `et-tile-${uid}`;
  const visorGradId = `et-visor-${uid}`;
  const eyeGradId = `et-eye-${uid}`;
  const clipVisorId = `et-cv-${uid}`;

  return (
    <svg
      viewBox="0 0 100 100"
      className={className}
      data-evie-tool-mark={state ?? ""}
      data-evie-mood={mood}
      data-evie-dress={dress ?? undefined}
      data-evie-variant={variant}
      ref={live ? observeVisibleAnimation : undefined}
      aria-hidden
    >
      <defs>
        <clipPath id={clipVisorId}>
          <path d={VISOR_INNER_PATH} />
        </clipPath>
        <linearGradient id={tileGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#fcfcfa" />
          <stop offset="100%" stopColor="#e2e1db" />
        </linearGradient>
        <linearGradient id={visorGradId} x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stopColor="#1b2232" />
          <stop offset="100%" stopColor="#06080d" />
        </linearGradient>
        <linearGradient id={eyeGradId} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor={isFriday ? "#fff8e1" : "#f2ffff"} />
          <stop offset="45%" stopColor={isFriday ? "#ffd166" : "#7ceaff"} />
          <stop offset="100%" stopColor={isFriday ? "#ff9f1c" : "#1eaaff"} />
        </linearGradient>
      </defs>
      <g data-part="robot">
        <path
          d={SQ_PATH}
          fill={`url(#${tileGradId})`}
          stroke="#0f172a"
          strokeOpacity="0.14"
          strokeWidth="2.5"
        />
        <path d={VISOR_OUTER_PATH} fill="#cbc9c1" />
        <path d={VISOR_INNER_PATH} fill={`url(#${visorGradId})`} />
        <g clipPath={`url(#${clipVisorId})`}>
          <g data-part="eyes">
            <ToolEyes
              live={live}
              mood={mood}
              settled={state === "settled"}
              fillUrl={`url(#${eyeGradId})`}
            />
          </g>
          {dress === "night" ? (
            <path
              data-part="moon"
              d="M 73.5 31 A 3.4 3.4 0 1 0 77.8 35.3 A 2.6 2.6 0 1 1 73.5 31 Z"
              fill="#9ee8ff"
              fillOpacity="0.78"
            />
          ) : null}
        </g>
      </g>
      {mood === "think" ? (
        <g data-part="sparks">
          <path data-part="spark" d={BIG_SPARK} />
          <path data-part="spark" d={SMALL_SPARK} />
        </g>
      ) : null}
    </svg>
  );
}
