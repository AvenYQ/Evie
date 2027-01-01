import { useState, type CSSProperties } from "react";

import { observeVisibleAnimation } from "../lib/visibleAnimation";
import {
  DOT_MATRIX_CYCLE_MS,
  DOT_MATRIX_STEP_MS,
  getDotMatrixCells,
} from "./dotMatrixSignal.logic";
import type { EvieDress } from "./evieEasterEggs";
import "./evie-tool-mark.css";

const CELL_COORDS = [2.2, 6.4, 10.6] as const;
const CELL_SIZE = 3.2;
const CELL_RADIUS = 0.85;

/**
 * Evie's 16px LED dot-matrix mark for tool and thinking rows.
 * Drops the cramped outer chassis so every LED diode spans >= 3.2px and stays unmistakably
 * legible at 16px. Animates only while live (paused offscreen via observeVisibleAnimation),
 * settles once cleanly when finished, and renders a crisp still mark with no faint grid at rest.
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
  /** Easter eggs: amber-gold LEDs on Friday. */
  dress?: EvieDress;
  variant?: "head" | "full";
}) {
  // A row that mounts finished stays still; only one that was running settles once when it ends.
  const [sawLive, setSawLive] = useState(live);
  if (live && !sawLive) setSawLive(true);
  const state = live ? "live" : sawLive ? "settled" : undefined;

  const pattern = mood === "think" ? "think" : "work";
  const cells = getDotMatrixCells(pattern);
  const ledColor = dress === "friday" ? "#f5a524" : "#5da3ff";

  return (
    <svg
      viewBox="0 0 16 16"
      className={className}
      data-evie-tool-mark={state ?? ""}
      data-evie-mood={mood}
      data-evie-dress={dress ?? undefined}
      data-evie-variant={variant}
      ref={live ? observeVisibleAnimation : undefined}
      aria-hidden
    >
      <g data-part="matrix" fill={ledColor}>
        {live ? (
          cells.map((cell) => {
            if (cell.livePhase === null) return null;
            const style: CSSProperties = {
              animationDelay: `${-(DOT_MATRIX_CYCLE_MS - cell.livePhase * DOT_MATRIX_STEP_MS)}ms`,
            };
            return (
              <rect
                key={cell.index}
                data-part="cell"
                x={CELL_COORDS[cell.col]!}
                y={CELL_COORDS[cell.row]!}
                width={CELL_SIZE}
                height={CELL_SIZE}
                rx={CELL_RADIUS}
                style={style}
              />
            );
          })
        ) : state === "settled" ? (
          // Satisfied pixel crescent smile (^ ^) on settle — unmistakably Evie at 16px.
          <>
            <path
              data-part="smile"
              d="M 2.6 9.4 Q 5 5.4 7.2 9.4"
              fill="none"
              stroke={ledColor}
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              data-part="smile"
              d="M 8.8 9.4 Q 11 5.4 13.4 9.4"
              fill="none"
              stroke={ledColor}
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          // Resting finished row: quiet, still, high-contrast dot-matrix cells only (no grid).
          cells.map((cell) =>
            cell.restLit ? (
              <rect
                key={cell.index}
                x={CELL_COORDS[cell.col]!}
                y={CELL_COORDS[cell.row]!}
                width={CELL_SIZE}
                height={CELL_SIZE}
                rx={CELL_RADIUS}
              />
            ) : null,
          )
        )}
      </g>
    </svg>
  );
}
