import type { WorkEntryIconName } from "@t3tools/client-runtime/work-log/entry-icon";

export type DotMatrixPattern =
  | "think"
  | "look"
  | "work"
  | "command"
  | "wait"
  | "compact"
  | "done"
  | "fail"
  | "stop";

export const DOT_MATRIX_CYCLE_MS = 1260;
export const DOT_MATRIX_STEP_MS = DOT_MATRIX_CYCLE_MS / 9;

export interface DotMatrixCellSpec {
  readonly index: number;
  readonly col: number;
  readonly row: number;
  /** Phase slot 0..8 while live, or null when this cell stays quiet. */
  readonly livePhase: number | null;
  /** Whether this cell stays lit when settled/static (all unlit cells vanish at rest). */
  readonly restLit: boolean;
}

/**
 * 3x3 pixel-aligned LED matrix patterns tuned for crisp legibility at 16x16px.
 * - `live`: reading-order phase indices (0..8) for smooth travelling wave; null = off.
 * - `rest`: cells that remain lit once finished so nothing looks like a frozen spinner.
 */
const GRID_PATTERNS: Readonly<
  Record<
    DotMatrixPattern,
    {
      readonly live: ReadonlyArray<number | null>;
      readonly rest: ReadonlyArray<0 | 1>;
    }
  >
> = {
  // Perimeter orbit around a hollow core (classic thinking scan).
  think: {
    live: [0, 1, 2, 7, null, 3, 6, 5, 4],
    rest: [1, 0, 1, 0, 1, 0, 1, 0, 1],
  },
  // Left-to-right radar column sweep (search / read / browse / inspect).
  look: {
    live: [0, 3, 6, 0, 3, 6, 0, 3, 6],
    rest: [0, 1, 0, 0, 1, 0, 0, 1, 0],
  },
  // Bottom-up build pulse (edit / write / tool execution).
  work: {
    live: [6, 6, 6, 3, 3, 3, 0, 0, 0],
    rest: [0, 1, 0, 1, 1, 1, 0, 1, 0],
  },
  // Prompt chevron `>` plus blinking cursor cell at bottom-right.
  command: {
    live: [0, null, null, null, 1, null, 0, null, 4],
    rest: [1, 0, 0, 0, 1, 0, 1, 0, 1],
  },
  // Center-outward ripple (waiting on subagents / background peer).
  wait: {
    live: [5, 2, 5, 2, 0, 2, 5, 2, 5],
    rest: [0, 0, 0, 0, 1, 0, 0, 0, 0],
  },
  // Inward diamond convergence (compaction).
  compact: {
    live: [0, 3, 0, 3, 6, 3, 0, 3, 0],
    rest: [0, 1, 0, 1, 0, 1, 0, 1, 0],
  },
  done: {
    live: [null, null, 4, null, 2, null, 0, null, null],
    rest: [0, 0, 1, 0, 1, 0, 1, 0, 0],
  },
  fail: {
    live: [0, null, 0, null, 2, null, 0, null, 0],
    rest: [1, 0, 1, 0, 1, 0, 1, 0, 1],
  },
  stop: {
    live: [0, null, 0, 0, null, 0, 0, null, 0],
    rest: [1, 0, 1, 1, 0, 1, 1, 0, 1],
  },
};

export function resolveDotMatrixPattern(icon: WorkEntryIconName): DotMatrixPattern {
  switch (icon) {
    case "brain":
      return "think";
    case "search":
    case "eye":
    case "globe":
    case "browser":
    case "computer":
    case "device":
      return "look";
    case "terminal":
    case "code":
      return "command";
    case "bot":
    case "message-circle":
      return "wait";
    case "check":
      return "done";
    case "x":
      return "fail";
    case "circle-alert":
      return "stop";
    default:
      return "work";
  }
}

export function getDotMatrixCells(pattern: DotMatrixPattern): ReadonlyArray<DotMatrixCellSpec> {
  const spec = GRID_PATTERNS[pattern];
  return spec.live.map((livePhase, index) => ({
    index,
    col: index % 3,
    row: Math.floor(index / 3),
    livePhase,
    restLit: spec.rest[index] === 1,
  }));
}
