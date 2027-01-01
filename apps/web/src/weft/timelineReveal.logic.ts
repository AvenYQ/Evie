const MIN_CHUNK_GAP_MS = 400;
const MAX_CHUNK_GAP_MS = 1_600;
const INITIAL_CHUNK_GAP_MS = 700;
const FINISH_WINDOW_MS = 900;
/** Slightly stretch pacing so text does not finish and stall before the next chunk arrives. */
const PACING_MARGIN = 1.2;
const MIN_CHARS_PER_SECOND = 120;

/** Trailing characters transitioning across the 3-step fade feather behind the reveal cursor. */
export const REVEAL_FEATHER_CHARS = 24;

/**
 * Maximum vertical reveal speed (px/s). Keeps short bullet lists from outrunning smooth scroll
 * while accelerating large completed payloads so they never lag behind.
 */
export function computeMaxDescentSpeed(input: {
  readonly remainingHeightPx: number;
  readonly finished: boolean;
}): number {
  return input.finished
    ? Math.max(700, (input.remainingHeightPx / FINISH_WINDOW_MS) * 1_000)
    : Math.max(260, (input.remainingHeightPx / MAX_CHUNK_GAP_MS) * 1_000);
}

/**
 * Target reveal speed (chars/s) paced to bridge the interval between incoming chunks smoothly.
 */
export function computeRevealSpeed(input: {
  readonly remainingChars: number;
  /** Milliseconds since the previous text growth, or `null` for the first chunk. */
  readonly gapMs: number | null;
  readonly finished: boolean;
}): number {
  const durationMs = input.finished
    ? FINISH_WINDOW_MS
    : input.gapMs === null
      ? INITIAL_CHUNK_GAP_MS
      : Math.min(MAX_CHUNK_GAP_MS, Math.max(MIN_CHUNK_GAP_MS, input.gapMs * PACING_MARGIN));
  return Math.max(MIN_CHARS_PER_SECOND, (input.remainingChars / durationMs) * 1_000);
}
