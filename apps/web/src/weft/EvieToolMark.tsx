import { useState } from "react";

import { observeVisibleAnimation } from "../lib/visibleAnimation";
import type { EvieDress } from "./evieEasterEggs";
import evieFullbodyUrl from "./evie-fullbody.webp";
import evieHeadUrl from "./evie-head.webp";
import "./evie-tool-mark.css";

const BIG_SPARK =
  "M 86 8 L 88.5 14.5 L 95 17 L 88.5 19.5 L 86 26 L 83.5 19.5 L 77 17 L 83.5 14.5 Z";
const SMALL_SPARK =
  "M 14 14 L 15.8 18.7 L 20.5 20.5 L 15.8 22.3 L 14 27 L 12.2 22.3 L 7.5 20.5 L 12.2 18.7 Z";

function DressOverlay({
  variant,
  dress,
}: {
  readonly variant: "head" | "full";
  readonly dress: EvieDress;
}) {
  if (dress === null) return null;
  // Exact head-space transform so both 16/20px big-head and 60px full-body duck wear tailored accessories.
  const headTransform = variant === "full" ? "translate(13.5 -1.5) scale(0.73)" : undefined;
  return (
    <g transform={headTransform}>
      {dress === "night" ? (
        <g data-part="cap">
          <path
            data-part="cap-cloth"
            d="M 24 29 C 28 11 45 4 64 5 C 78 6 86 14 89 24 C 81 18 71 19 66 25 Z"
          />
          <rect
            data-part="cap-band"
            x="22"
            y="22.5"
            width="52"
            height="8.2"
            rx="4.1"
            transform="rotate(-5 48 26.6)"
          />
          <circle data-part="cap-pom" cx="89" cy="24.5" r="4.6" />
          <path
            data-part="cap-pom"
            d="M 52 11.2 l 1.2 2.6 l 2.8 0.3 l -2.1 1.9 l 0.6 2.8 l -2.5 -1.4 l -2.5 1.4 l 0.6 -2.8 l -2.1 -1.9 l 2.8 -0.3 Z"
          />
        </g>
      ) : (
        <g data-part="shades" transform="rotate(-5 55 56)">
          <path
            data-part="lens"
            d="M 21.5 51.5 L 49.5 51.5 L 48.2 61.5 C 47 68.5 25.5 68.5 23.5 61.5 Z"
          />
          <path
            data-part="lens"
            d="M 61.5 51.5 L 85.5 51.5 L 84.3 61 C 83 67.5 64 67.5 62.5 61 Z"
          />
          <rect data-part="bridge" x="48.5" y="52.5" width="14" height="3.2" rx="1.6" />
          <path data-part="glint" d="M 26.5 56 L 34 56" />
          <path data-part="glint" d="M 66 56 L 72.5 56" />
        </g>
      )}
    </g>
  );
}

/**
 * Evie's plush buttercream duck:
 * - `variant="head"` (default): big-head logo mark for 16px tool/thinking rows and 20px sidebar.
 * - `variant="full"`: standing full-body plush duck for interactive empty greeting surfaces.
 * Moves only while live, then settles once with a small happy nod.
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
  /** Easter eggs: a night cap late at night, sunglasses on Friday. */
  dress?: EvieDress;
  variant?: "head" | "full";
}) {
  // A row that mounts finished stays still; only one that was running settles once when it ends.
  const [sawLive, setSawLive] = useState(live);
  if (live && !sawLive) setSawLive(true);
  const state = live ? "live" : sawLive ? "settled" : undefined;
  const href = variant === "full" ? evieFullbodyUrl : evieHeadUrl;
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
      <g data-part="duck">
        <image
          href={href}
          x="0"
          y="0"
          width="100"
          height="100"
          preserveAspectRatio="xMidYMid meet"
        />
        <DressOverlay variant={variant} dress={dress} />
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
