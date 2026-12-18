import type { ChatAttachment, OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import type { EvieTriagePriority } from "@t3tools/shared/evieAssistContracts";

import type {
  OverviewActivityMessages,
  OverviewThreadItem,
  OverviewThreadUrgency,
} from "./workspaceOverview.logic";
import { extractProjectionLiveSummary } from "./workspaceOverview.logic";

export type OverviewPriorityLevel = "urgent" | "high" | "medium" | "low";
export type OverviewAiPriorityLevel = EvieTriagePriority;
export type OverviewPrioritySource = "user" | "rule" | "ai" | "default";

export const OVERVIEW_PRIORITY_SCORE: Readonly<Record<OverviewPriorityLevel, number>> = {
  urgent: 9,
  high: 7,
  medium: 5,
  low: 2,
};

export interface ManualPriorityEntry {
  readonly level: OverviewPriorityLevel;
  readonly updatedAt: string;
  readonly threadTitle?: string;
  readonly projectTitle?: string;
}

export interface AiTriageEntry {
  readonly level: OverviewAiPriorityLevel;
  readonly headline: string;
  readonly reason: string;
  readonly fingerprint: string;
  readonly updatedAt: string;
}

export interface OverviewTriageRule {
  readonly id: string;
  readonly enabled: boolean;
  readonly kind: "custom" | "keyword" | "project";
  readonly label: string;
  readonly pattern?: string;
  readonly projectKey?: string;
  readonly projectTitle?: string;
  readonly targetLevel: OverviewAiPriorityLevel;
  readonly source: "user" | "learned";
  readonly createdAt: string;
}

export interface TriageCorrectionEvent {
  readonly id: string;
  readonly threadKey: string;
  readonly threadTitle: string;
  readonly projectKey: string;
  readonly projectTitle: string;
  readonly providerId: string;
  readonly urgency: OverviewThreadUrgency;
  readonly fromLevel: OverviewPriorityLevel;
  readonly toLevel: OverviewPriorityLevel;
  readonly createdAt: string;
}

export interface OverviewTriageState {
  readonly manualByThreadKey: Readonly<Record<string, ManualPriorityEntry>>;
  readonly aiByThreadKey: Readonly<Record<string, AiTriageEntry>>;
  readonly rules: ReadonlyArray<OverviewTriageRule>;
  readonly corrections: ReadonlyArray<TriageCorrectionEvent>;
  readonly aiAutoTriageEnabled: boolean;
  readonly rulesRevision: number;
}

export interface ResolvedThreadPriority {
  readonly level: OverviewPriorityLevel;
  readonly score: number;
  readonly source: OverviewPrioritySource;
  readonly reason: string | null;
  readonly headline: string | null;
  readonly matchedRuleId: string | null;
}

export interface OverviewDecisionFileChange {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface OverviewDecisionCardModel {
  readonly earlierMessageCount: number;
  readonly totalMessageCount: number;
  readonly latestUserPrompt: string | null;
  readonly latestAssistantMarkdown: string | null;
  readonly latestAssistantStreaming: boolean;
  readonly latestAssistantAttachments: ReadonlyArray<ChatAttachment>;
  readonly proposedPlanMarkdown: string | null;
  readonly latestErrorMessage: string | null;
  readonly changedFiles: ReadonlyArray<OverviewDecisionFileChange>;
  readonly diffAdditions: number;
  readonly diffDeletions: number;
  readonly liveVerb: string;
}

export const EMPTY_OVERVIEW_TRIAGE_STATE: OverviewTriageState = {
  manualByThreadKey: {},
  aiByThreadKey: {},
  rules: [],
  corrections: [],
  aiAutoTriageEnabled: true,
  rulesRevision: 0,
};

export function defaultHeuristicPriority(urgency: OverviewThreadUrgency): OverviewAiPriorityLevel {
  if (
    urgency === "approval" ||
    urgency === "input" ||
    urgency === "request" ||
    urgency === "failed"
  ) {
    return "high";
  }
  if (urgency === "unread" || urgency === "working") {
    return "medium";
  }
  return "low";
}

export function buildTriageFingerprint(input: {
  readonly urgency: OverviewThreadUrgency;
  readonly latestRunId: string | null;
  readonly updatedAt: string;
  readonly rulesRevision: number;
}): string {
  return `${input.urgency}:${input.latestRunId ?? input.updatedAt}:r${input.rulesRevision}`;
}

function splitRuleKeywords(pattern: string): ReadonlyArray<string> {
  return pattern
    .split(/[|,，、;；\n]+/)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
}

function matchKeywordRule(
  rules: ReadonlyArray<OverviewTriageRule>,
  haystack: string,
): OverviewTriageRule | null {
  const lower = haystack.toLowerCase();
  let best: OverviewTriageRule | null = null;
  for (const rule of rules) {
    if (!rule.enabled || rule.kind !== "keyword" || !rule.pattern) continue;
    const tokens = splitRuleKeywords(rule.pattern);
    if (tokens.length === 0) continue;
    if (!tokens.some((token) => lower.includes(token))) continue;
    if (
      best === null ||
      OVERVIEW_PRIORITY_SCORE[rule.targetLevel] > OVERVIEW_PRIORITY_SCORE[best.targetLevel]
    ) {
      best = rule;
    }
  }
  return best;
}

function matchProjectRule(
  rules: ReadonlyArray<OverviewTriageRule>,
  projectKey: string,
  projectTitle: string,
): OverviewTriageRule | null {
  const normalizedTitle = projectTitle.trim().toLowerCase();
  for (const rule of rules) {
    if (!rule.enabled || rule.kind !== "project") continue;
    if (rule.projectKey && rule.projectKey === projectKey) return rule;
    if (
      !rule.projectKey &&
      rule.projectTitle &&
      normalizedTitle &&
      rule.projectTitle.trim().toLowerCase() === normalizedTitle
    ) {
      return rule;
    }
  }
  return null;
}

/** Resolves priority in strict order: manual (only source of urgent) > keyword > AI > project > default. */
export function resolveOverviewThreadPriority(input: {
  readonly key: string;
  readonly urgency: OverviewThreadUrgency;
  readonly threadTitle: string;
  readonly projectKey: string;
  readonly projectTitle: string;
  readonly activityHint?: string;
  readonly state: OverviewTriageState;
}): ResolvedThreadPriority {
  const { key, urgency, threadTitle, projectKey, projectTitle, activityHint, state } = input;
  const aiEntry = state.aiByThreadKey[key];
  const aiHeadline = aiEntry?.headline.trim() ? aiEntry.headline.trim() : null;

  const manual = state.manualByThreadKey[key];
  if (manual) {
    return {
      level: manual.level,
      score: OVERVIEW_PRIORITY_SCORE[manual.level],
      source: "user",
      reason: null,
      headline: aiHeadline,
      matchedRuleId: null,
    };
  }

  const haystack = `${threadTitle} ${projectTitle} ${activityHint ?? ""}`;
  const keywordRule = matchKeywordRule(state.rules, haystack);
  if (keywordRule) {
    return {
      level: keywordRule.targetLevel,
      score: OVERVIEW_PRIORITY_SCORE[keywordRule.targetLevel],
      source: "rule",
      reason: keywordRule.label,
      headline: aiHeadline,
      matchedRuleId: keywordRule.id,
    };
  }

  if (aiEntry) {
    return {
      level: aiEntry.level,
      score: OVERVIEW_PRIORITY_SCORE[aiEntry.level],
      source: "ai",
      reason: aiEntry.reason.trim() || null,
      headline: aiHeadline,
      matchedRuleId: null,
    };
  }

  const projectRule = matchProjectRule(state.rules, projectKey, projectTitle);
  if (projectRule) {
    return {
      level: projectRule.targetLevel,
      score: OVERVIEW_PRIORITY_SCORE[projectRule.targetLevel],
      source: "rule",
      reason: projectRule.label,
      headline: aiHeadline,
      matchedRuleId: projectRule.id,
    };
  }

  const fallback = defaultHeuristicPriority(urgency);
  return {
    level: fallback,
    score: OVERVIEW_PRIORITY_SCORE[fallback],
    source: "default",
    reason: null,
    headline: aiHeadline,
    matchedRuleId: null,
  };
}

/**
 * Derives an optional auto-learned project priority rule once the user consistently adjusts
 * >= 2 distinct threads in the same project toward high/urgent or low priority.
 * Never overwrites an explicit user-authored rule for the same project.
 */
export function deriveLearnedProjectRule(input: {
  readonly projectKey: string;
  readonly projectTitle: string;
  readonly corrections: ReadonlyArray<TriageCorrectionEvent>;
  readonly existingRules: ReadonlyArray<OverviewTriageRule>;
  readonly nowIso: string;
}): OverviewTriageRule | null {
  if (!input.projectKey || !input.projectTitle.trim()) return null;
  const hasExplicitUserProjectRule = input.existingRules.some(
    (rule) =>
      rule.kind === "project" && rule.source === "user" && rule.projectKey === input.projectKey,
  );
  if (hasExplicitUserProjectRule) return null;

  // Latest direction per distinct thread in this project.
  const latestByThread = new Map<string, "high" | "low" | "medium">();
  for (const event of input.corrections) {
    if (event.projectKey !== input.projectKey) continue;
    if (latestByThread.has(event.threadKey)) continue;
    const bucket =
      event.toLevel === "urgent" || event.toLevel === "high"
        ? "high"
        : event.toLevel === "low"
          ? "low"
          : "medium";
    latestByThread.set(event.threadKey, bucket);
  }

  let highCount = 0;
  let lowCount = 0;
  for (const bucket of latestByThread.values()) {
    if (bucket === "high") highCount += 1;
    else if (bucket === "low") lowCount += 1;
  }

  const targetLevel: OverviewAiPriorityLevel | null =
    highCount >= 2 && highCount >= lowCount + 2
      ? "high"
      : lowCount >= 2 && lowCount >= highCount + 2
        ? "low"
        : null;
  if (targetLevel === null) return null;

  const existingLearned = input.existingRules.find(
    (rule) =>
      rule.kind === "project" && rule.source === "learned" && rule.projectKey === input.projectKey,
  );

  return {
    id: existingLearned?.id ?? `learned-project:${input.projectKey}`,
    enabled: existingLearned?.enabled ?? true,
    kind: "project",
    label: input.projectTitle.trim(),
    projectKey: input.projectKey,
    projectTitle: input.projectTitle.trim(),
    targetLevel,
    source: "learned",
    createdAt: existingLearned?.createdAt ?? input.nowIso,
  };
}

/** Formats enabled rules and recent corrections into compact prompt lines for `evie.assist.triage`. */
export function buildTriagePromptMemory(state: OverviewTriageState): {
  readonly learnedRules: ReadonlyArray<string>;
  readonly recentCorrections: ReadonlyArray<string>;
} {
  const learnedRules: string[] = [];
  for (const rule of state.rules) {
    if (!rule.enabled) continue;
    if (rule.kind === "custom") {
      learnedRules.push(`[${rule.targetLevel}] ${rule.label}`);
    } else if (rule.kind === "keyword" && rule.pattern) {
      learnedRules.push(`Keywords (${rule.pattern}) -> ${rule.targetLevel}`);
    } else if (rule.kind === "project") {
      learnedRules.push(`Project "${rule.projectTitle ?? rule.label}" -> ${rule.targetLevel}`);
    }
    if (learnedRules.length >= 12) break;
  }

  const recentCorrections = state.corrections
    .slice(0, 8)
    .map(
      (event) =>
        `[${event.projectTitle || "Quick"}] "${event.threadTitle}" (${event.urgency}): ${event.fromLevel} -> ${event.toLevel}`,
    );

  return { learnedRules, recentCorrections };
}

/**
 * Extracts a focused single-card decision view from a thread projection:
 * spotlights the latest agent answer, attachments, diff file table, plan, or error while
 * counting earlier turns so the user can expand the full conversation in one click.
 */
export function extractDecisionCardModel(
  projection: OrchestrationV2ThreadProjection | null,
  item: Pick<OverviewThreadItem, "urgency">,
  messages: OverviewActivityMessages,
): OverviewDecisionCardModel {
  if (!projection) {
    return {
      earlierMessageCount: 0,
      totalMessageCount: 0,
      latestUserPrompt: null,
      latestAssistantMarkdown: null,
      latestAssistantStreaming: false,
      latestAssistantAttachments: [],
      proposedPlanMarkdown: null,
      latestErrorMessage: null,
      changedFiles: [],
      diffAdditions: 0,
      diffDeletions: 0,
      liveVerb: "",
    };
  }

  const turnItems = projection.turnItems;
  const liveSummary = extractProjectionLiveSummary(projection, item.urgency, messages);

  let totalMessageCount = 0;
  let latestUserPrompt: string | null = null;
  let latestAssistantMarkdown: string | null = null;
  let latestAssistantStreaming = false;
  let latestAssistantAttachments: ReadonlyArray<ChatAttachment> = [];
  let proposedPlanMarkdown: string | null = null;
  let latestErrorMessage: string | null = null;

  for (const entry of turnItems) {
    if (
      (entry.type === "user_message" && entry.text.trim().length > 0) ||
      (entry.type === "assistant_message" &&
        (entry.text.trim().length > 0 || (entry.attachments?.length ?? 0) > 0))
    ) {
      totalMessageCount += 1;
    }
  }

  const latestRunId = projection.runs.at(-1)?.id ?? null;

  for (let i = turnItems.length - 1; i >= 0; i -= 1) {
    const entry = turnItems[i]!;
    if (
      latestAssistantMarkdown === null &&
      entry.type === "assistant_message" &&
      (entry.text.trim().length > 0 || (entry.attachments?.length ?? 0) > 0)
    ) {
      latestAssistantMarkdown = entry.text.trim() || null;
      latestAssistantStreaming = entry.streaming;
      latestAssistantAttachments = entry.attachments ?? [];
    }
    if (latestUserPrompt === null && entry.type === "user_message" && entry.text.trim()) {
      const normalized = entry.text.replace(/\s+/g, " ").trim();
      latestUserPrompt =
        normalized.length > 160 ? `${normalized.slice(0, 159).trimEnd()}…` : normalized;
    }
    if (
      proposedPlanMarkdown === null &&
      entry.type === "proposed_plan" &&
      entry.markdown.trim() &&
      (latestRunId === null || entry.runId === latestRunId)
    ) {
      proposedPlanMarkdown = entry.markdown.trim();
    }
    if (latestErrorMessage === null && entry.type === "error" && entry.failure.message.trim()) {
      latestErrorMessage = entry.failure.message.trim();
    }
  }

  // Extract changed files from latest checkpoint or latest run's file_change items.
  const fileMap = new Map<string, { additions: number; deletions: number }>();
  let fromCheckpoint = false;
  for (let i = turnItems.length - 1; i >= 0; i -= 1) {
    const entry = turnItems[i]!;
    if (entry.type === "checkpoint" && entry.files.length > 0) {
      fromCheckpoint = true;
      for (const file of entry.files) {
        const prev = fileMap.get(file.path) ?? { additions: 0, deletions: 0 };
        fileMap.set(file.path, {
          additions: prev.additions + file.additions,
          deletions: prev.deletions + file.deletions,
        });
      }
      break;
    }
  }

  if (!fromCheckpoint && latestRunId !== null) {
    for (const entry of turnItems) {
      if (entry.runId !== latestRunId || entry.type !== "file_change") continue;
      const prev = fileMap.get(entry.fileName) ?? { additions: 0, deletions: 0 };
      fileMap.set(entry.fileName, {
        additions: prev.additions + (entry.additions ?? 0),
        deletions: prev.deletions + (entry.deletions ?? 0),
      });
    }
  }

  const changedFiles: ReadonlyArray<OverviewDecisionFileChange> = [...fileMap.entries()]
    .map(([path, stats]) => ({
      path,
      additions: stats.additions,
      deletions: stats.deletions,
    }))
    .toSorted(
      (left, right) =>
        right.additions + right.deletions - (left.additions + left.deletions) ||
        left.path.localeCompare(right.path),
    )
    .slice(0, 12);

  const spotlightCount =
    latestAssistantMarkdown !== null || latestAssistantAttachments.length > 0 ? 1 : 0;
  const earlierMessageCount = Math.max(0, totalMessageCount - spotlightCount);

  return {
    earlierMessageCount,
    totalMessageCount,
    latestUserPrompt,
    latestAssistantMarkdown,
    latestAssistantStreaming,
    latestAssistantAttachments,
    proposedPlanMarkdown,
    latestErrorMessage,
    changedFiles,
    diffAdditions: liveSummary?.diffAdditions ?? 0,
    diffDeletions: liveSummary?.diffDeletions ?? 0,
    liveVerb: liveSummary?.verb ?? "",
  };
}
