export const AWAY_RECAP_THRESHOLD_MS = 5 * 60 * 1000;

export interface AwayRecapSnapshot {
  readonly awayMinutes: number;
  readonly attentionCount: number;
  readonly doneCount: number;
  readonly workingCount: number;
}

/**
 * Pure away-duration calculator: when the user returns after >= 5 minutes away and
 * there is at least one waiting/completed/working thread, returns a zero-LLM summary.
 */
export function computeAwayRecap(input: {
  readonly lastActiveAtMs: number;
  readonly returnedAtMs: number;
  readonly attentionCount: number;
  readonly doneCount: number;
  readonly workingCount: number;
  readonly thresholdMs?: number | undefined;
}): AwayRecapSnapshot | null {
  const thresholdMs = input.thresholdMs ?? AWAY_RECAP_THRESHOLD_MS;
  const elapsedMs = input.returnedAtMs - input.lastActiveAtMs;
  if (!Number.isFinite(elapsedMs) || elapsedMs < thresholdMs) {
    return null;
  }
  const total = input.attentionCount + input.doneCount + input.workingCount;
  if (total === 0) return null;
  return {
    awayMinutes: Math.max(1, Math.round(elapsedMs / 60_000)),
    attentionCount: input.attentionCount,
    doneCount: input.doneCount,
    workingCount: input.workingCount,
  };
}
