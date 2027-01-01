import type { CSSProperties } from "react";
import { observeVisibleAnimation } from "../lib/visibleAnimation";
import { cn } from "../lib/utils";
import {
  DOT_MATRIX_CYCLE_MS,
  DOT_MATRIX_STEP_MS,
  getDotMatrixCells,
  type DotMatrixPattern,
} from "./dotMatrixSignal.logic";
import "./evie-dot-matrix.css";

// Pixel-snapped 3x3 cell coordinates inside a 16x16 viewBox:
// 3 cells of 3.2px with 1.0px gaps -> total 11.6px centered at offset 2.2px.
const CELL_COORDS = [2.2, 6.4, 10.6] as const;
const CELL_SIZE = 3.2;
const CELL_RADIUS = 0.85;

/**
 * High-contrast 16x16 LED dot-matrix activity mark for timeline tool & thinking rows.
 * Every pixel block is >= 3.2px wide so motion stays unmistakably legible at 16px,
 * pauses offscreen via `observeVisibleAnimation`, and strips unlit grid cells at rest.
 */
export function EvieDotMatrixSignal({
  pattern,
  live = false,
  className,
}: {
  readonly pattern: DotMatrixPattern;
  readonly live?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const cells = getDotMatrixCells(pattern);

  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      data-evie-dot-matrix={live ? "live" : "rest"}
      data-evie-dot-pattern={pattern}
      ref={live ? observeVisibleAnimation : undefined}
    >
      {cells.map((cell) => {
        if (!live && !cell.restLit) return null;
        if (live && cell.livePhase === null) return null;
        const x = CELL_COORDS[cell.col]!;
        const y = CELL_COORDS[cell.row]!;
        const style: CSSProperties | undefined =
          live && cell.livePhase !== null
            ? {
                animationDelay: `${-(DOT_MATRIX_CYCLE_MS - cell.livePhase * DOT_MATRIX_STEP_MS)}ms`,
              }
            : undefined;
        return (
          <rect
            key={cell.index}
            x={x}
            y={y}
            width={CELL_SIZE}
            height={CELL_SIZE}
            rx={CELL_RADIUS}
            data-dot-cell={live ? "live" : "rest"}
            style={style}
          />
        );
      })}
    </svg>
  );
}
