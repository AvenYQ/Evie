import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";

const REASONING_OPTION_ID_RE = /^(?:reasoningEffort|effort|thought_level|thinking)$/i;

const LOW_TIER_PREFERENCE = ["low", "minimal", "medium"] as const;
const MAX_WORK_TIER_PREFERENCE = ["xhigh", "max", "high"] as const;

export type BotReasoningTierMode = "low" | "xhigh";

/**
 * Overrides the reasoning depth option on a Bot's `ModelSelection` while keeping its
 * model and all non-reasoning options intact:
 * - `"low"`: shallow reasoning for snappy multi-bot room discussion (`low` -> `minimal` -> `medium`).
 * - `"xhigh"`: full-power reasoning for actual background task execution (`xhigh` -> `max` -> `high`).
 */
export function overrideBotReasoningSelection(
  base: ModelSelection,
  providers: ReadonlyArray<ServerProvider> | undefined,
  mode: BotReasoningTierMode,
): ModelSelection {
  const preferences = mode === "low" ? LOW_TIER_PREFERENCE : MAX_WORK_TIER_PREFERENCE;
  const provider = providers?.find((p) => p.instanceId === base.instanceId);
  const model = provider?.models.find((m) => m.slug === base.model);
  const descriptors = model?.capabilities?.optionDescriptors;
  const reasoningDescriptor = descriptors?.find(
    (d) => d.type === "select" && (d.role === "reasoning" || REASONING_OPTION_ID_RE.test(d.id)),
  );

  if (reasoningDescriptor && reasoningDescriptor.type === "select") {
    let matchedValue: string | undefined;
    for (const wanted of preferences) {
      const option = reasoningDescriptor.options.find((opt) => opt.id.toLowerCase() === wanted);
      if (option) {
        matchedValue = option.id;
        break;
      }
    }
    if (!matchedValue) return base;

    const remaining = (base.options ?? []).filter(
      (opt) => opt.id !== reasoningDescriptor.id && !REASONING_OPTION_ID_RE.test(opt.id),
    );
    return {
      ...base,
      options: [...remaining, { id: reasoningDescriptor.id, value: matchedValue }],
    };
  }

  // Fallback when provider catalog isn't probed yet: rewrite an already-known reasoning option,
  // or inject Antigravity's `thought_level` so cold-boot Neon rooms still use low/xhigh cleanly.
  const existingOptions = base.options ?? [];
  const existingReasoning = existingOptions.find((opt) => REASONING_OPTION_ID_RE.test(opt.id));
  const fallbackValue = mode === "low" ? "low" : "xhigh";
  if (existingReasoning) {
    return {
      ...base,
      options: existingOptions.map((opt) =>
        opt.id === existingReasoning.id ? { id: opt.id, value: fallbackValue } : opt,
      ),
    };
  }

  const isAntigravity =
    provider?.driver === "antigravity" || base.instanceId.toLowerCase().includes("antigravity");
  if (isAntigravity) {
    return {
      ...base,
      options: [...existingOptions, { id: "thought_level", value: fallbackValue }],
    };
  }

  return base;
}
