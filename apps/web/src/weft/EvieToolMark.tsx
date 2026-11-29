import { useId, useState } from "react";

import { observeVisibleAnimation } from "../lib/visibleAnimation";
import "./evie-tool-mark.css";

const BODY =
  "M 324 340 L 700 340 A 112 112 0 0 1 812 452 L 812 704 C 764 698, 702 736, 694 830 L 324 830 A 112 112 0 0 1 212 718 L 212 452 A 112 112 0 0 1 324 340 Z";
const TUFT = "M 486 372 L 478 344 C 430 276 352 214 296 214 C 238 214 218 276 252 318 L 262 372 Z";
const TAIL =
  "M 300 400 C 268 352 232 330 196 336 C 142 346 138 432 196 452 C 214 458 232 458 250 452 L 300 452 Z";
const BEAK = "M 812 704 C 764 698, 702 736, 694 830 L 700 830 A 112 112 0 0 0 812 718 Z";
const LEFT_EYE = "M 278.0 548 A 116 118 0 1 0 506.0 548 Z";
const LEFT_PUPIL = "M 413.1 548 A 42 54 0 1 0 494.9 548 Z";
const RIGHT_EYE = "M 529.9 548 A 98 102 0 1 0 722.1 548 Z";
const RIGHT_PUPIL = "M 641.8 548 A 37 48 0 1 0 714.2 548 Z";
const BIG_SPARK =
  "M 820 120 L 840 175 L 895 195 L 840 215 L 820 270 L 800 215 L 745 195 L 800 175 Z";
const SMALL_SPARK =
  "M 150 150 L 163 186 L 199 199 L 163 212 L 150 248 L 137 212 L 101 199 L 137 186 Z";

/**
 * Evie's duck on its own tool rows (`work`: pecks and looks around) and on thinking rows
 * (`think`: rolls its eyes and sparkles). It moves only while live, then blinks once.
 */
export function EvieToolMark({
  className,
  live = false,
  mood = "work",
}: {
  className?: string;
  live?: boolean | undefined;
  mood?: "work" | "think";
}) {
  const id = useId();
  // A row that mounts finished stays still; only one that was running blinks when it ends.
  const [sawLive, setSawLive] = useState(live);
  if (live && !sawLive) setSawLive(true);
  const state = live ? "live" : sawLive ? "settled" : undefined;
  return (
    <svg
      viewBox="126 130 740 740"
      className={className}
      data-evie-tool-mark={state ?? ""}
      data-evie-mood={mood}
      ref={live ? observeVisibleAnimation : undefined}
      aria-hidden
    >
      <defs>
        <clipPath id={`${id}-l`}>
          <path d={LEFT_EYE} />
        </clipPath>
        <clipPath id={`${id}-r`}>
          <path d={RIGHT_EYE} />
        </clipPath>
      </defs>
      <g data-part="duck">
        <g transform="translate(13 -58) rotate(-10 512 560)">
          <g data-part="body">
            <path d={BODY} />
            <path d={TUFT} />
            <path d={TAIL} />
          </g>
          <path data-part="beak" d={BEAK} />
          <g data-part="eye">
            <path d={LEFT_EYE} data-part="white" />
            <g clipPath={`url(#${id}-l)`}>
              <path data-part="pupil" d={LEFT_PUPIL} />
            </g>
          </g>
          <g data-part="eye">
            <path d={RIGHT_EYE} data-part="white" />
            <g clipPath={`url(#${id}-r)`}>
              <path data-part="pupil" d={RIGHT_PUPIL} />
            </g>
          </g>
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
