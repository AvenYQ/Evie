export interface EvieNotificationGateConfig {
  readonly startupQuietMs?: number | undefined;
  readonly sourceCooldownMs?: number | undefined;
  readonly burstWindowMs?: number | undefined;
  readonly burstMaxIndividual?: number | undefined;
}

export interface EvieNotificationEvent {
  readonly sourceKey: string;
  readonly title: string;
  readonly body: string;
  readonly urgent?: boolean | undefined;
}

export type EvieNotificationDecision =
  | { readonly action: "suppress"; readonly reason: "startup_quiet" | "cooldown" }
  | { readonly action: "emit"; readonly title: string; readonly body: string }
  | { readonly action: "coalesce"; readonly count: number };

const DEFAULT_STARTUP_QUIET_MS = 20_000;
const DEFAULT_SOURCE_COOLDOWN_MS = 60_000;
const DEFAULT_BURST_WINDOW_MS = 10_000;
const DEFAULT_BURST_MAX_INDIVIDUAL = 2;

/**
 * Deterministic notification gate adapted from Alma's quiet-window + coalescing design:
 * 1. Suppresses non-urgent backlog notifications during the first 20s after boot.
 * 2. Enforces a 60s per-source cooldown so rapid retries don't spam the user.
 * 3. Coalesces bursts (>2 completions in 10s) into one concise summary notification.
 */
export class EvieNotificationGate {
  private readonly startedAtMs: number;
  private readonly startupQuietMs: number;
  private readonly sourceCooldownMs: number;
  private readonly burstWindowMs: number;
  private readonly burstMaxIndividual: number;
  private readonly lastBySource = new Map<string, number>();
  private recentEmitTimestamps: number[] = [];

  constructor(startedAtMs: number, config?: EvieNotificationGateConfig) {
    this.startedAtMs = startedAtMs;
    this.startupQuietMs = config?.startupQuietMs ?? DEFAULT_STARTUP_QUIET_MS;
    this.sourceCooldownMs = config?.sourceCooldownMs ?? DEFAULT_SOURCE_COOLDOWN_MS;
    this.burstWindowMs = config?.burstWindowMs ?? DEFAULT_BURST_WINDOW_MS;
    this.burstMaxIndividual = config?.burstMaxIndividual ?? DEFAULT_BURST_MAX_INDIVIDUAL;
  }

  evaluate(event: EvieNotificationEvent, nowMs: number): EvieNotificationDecision {
    if (!event.urgent && nowMs - this.startedAtMs < this.startupQuietMs) {
      return { action: "suppress", reason: "startup_quiet" };
    }

    const lastForSource = this.lastBySource.get(event.sourceKey);
    if (
      !event.urgent &&
      lastForSource !== undefined &&
      nowMs - lastForSource < this.sourceCooldownMs
    ) {
      return { action: "suppress", reason: "cooldown" };
    }

    this.lastBySource.set(event.sourceKey, nowMs);
    this.recentEmitTimestamps = this.recentEmitTimestamps.filter(
      (ts) => nowMs - ts <= this.burstWindowMs,
    );
    this.recentEmitTimestamps.push(nowMs);

    if (!event.urgent && this.recentEmitTimestamps.length > this.burstMaxIndividual) {
      return {
        action: "coalesce",
        count: this.recentEmitTimestamps.length,
      };
    }

    return {
      action: "emit",
      title: event.title,
      body: event.body,
    };
  }
}
