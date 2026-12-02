import type { ProviderAdapterV2Event } from "@t3tools/provider-core/server/ProviderAdapter";

// Each delivery persists cumulative text, so bound its cadence before event ingestion.
const LIVE_ASSISTANT_INTERVAL_MS = 100;

export function throttleLiveAssistantText(
  event: ProviderAdapterV2Event,
  text: string,
  now: number,
  previous: { readonly text: string; readonly at: number } | undefined,
) {
  if (previous) {
    const dueAt = previous.at + LIVE_ASSISTANT_INTERVAL_MS;
    if (now < dueAt) return { text: previous.text, at: previous.at, held: event, dueAt };
  }
  return { text, at: now, held: null, dueAt: now };
}
