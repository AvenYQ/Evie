import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type {
  EvieTriageDecisionKind,
  EvieTriageDecisionOption,
  EvieTriagePriority,
} from "@t3tools/shared/evieAssistContracts";

import { resolveWeftMessages } from "./i18n";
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
  readonly decisionKind?: EvieTriageDecisionKind;
  readonly question?: string;
  readonly options?: ReadonlyArray<EvieTriageDecisionOption>;
  readonly hasExcerpt?: boolean;
}

export interface OverviewInferredDecisionOption {
  readonly label: string;
  readonly description?: string;
  readonly replyText: string;
  readonly recommended?: boolean;
  readonly action?: "send" | "reply";
}

export interface OverviewInferredDecisionPrompt {
  readonly source: "ai" | "heuristic";
  readonly question: string;
  readonly options: ReadonlyArray<OverviewInferredDecisionOption>;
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

export interface OverviewDecisionRunStep {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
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
  readonly currentRunSteps: ReadonlyArray<OverviewDecisionRunStep>;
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
  readonly modelKey?: string;
}): string {
  const base = `${input.urgency}:${input.latestRunId ?? input.updatedAt}:r${input.rulesRevision}`;
  return input.modelKey ? `${base}:m:${input.modelKey}` : base;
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

function compactStepText(raw: string, maxLen = 52): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function shortStepFileBase(fileName: string): string {
  const trimmed = fileName.trim();
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

function formatRunStepLabel(
  entry: OrchestrationV2ThreadProjection["turnItems"][number],
  messages: OverviewActivityMessages,
): string | null {
  if (entry.type === "command_execution" && entry.input.trim()) {
    return messages.overviewActRunningCmd(compactStepText(entry.input, 48));
  }
  if (entry.type === "file_change") {
    return messages.overviewActEditingFile(shortStepFileBase(entry.fileName));
  }
  if (entry.type === "file_search") {
    const pattern = entry.pattern ? compactStepText(entry.pattern, 36) : "";
    return pattern
      ? messages.overviewActSearchingPattern(pattern)
      : messages.overviewActSearchingWorkspace;
  }
  if (entry.type === "web_search") {
    const query = entry.patterns?.[0] ? compactStepText(entry.patterns[0], 36) : "";
    return query ? messages.overviewActSearchingWebQuery(query) : messages.overviewActSearchingWeb;
  }
  if (entry.type === "subagent") {
    const title = entry.title?.trim() || entry.progress?.trim();
    return title ? messages.overviewActSubagentProgress(compactStepText(title, 44)) : null;
  }
  if (entry.type === "dynamic_tool" && entry.toolName) {
    return messages.overviewActRunningTool(compactStepText(entry.toolName, 44));
  }
  return null;
}

/**
 * Extracts a strictly current-run single-card decision model so previous completed turns never
 * leak stale answers or stale file diffs into a running turn or active approval/question card.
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
      currentRunSteps: [],
    };
  }

  const turnItems = projection.turnItems;
  const liveSummary = extractProjectionLiveSummary(projection, item.urgency, messages);

  let totalMessageCount = 0;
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
  let lastUserMessageIndex = -1;
  for (let i = turnItems.length - 1; i >= 0; i -= 1) {
    const entry = turnItems[i]!;
    if (entry.type === "user_message" && entry.text.trim()) {
      lastUserMessageIndex = i;
      break;
    }
  }
  const isCurrentTurnItem = (index: number, runId: string | null | undefined): boolean =>
    index > lastUserMessageIndex && (latestRunId === null || runId === latestRunId);

  let latestUserPrompt: string | null = null;
  let latestAssistantMarkdown: string | null = null;
  let latestAssistantStreaming = false;
  let latestAssistantAttachments: ReadonlyArray<ChatAttachment> = [];
  let proposedPlanMarkdown: string | null = null;
  let latestErrorMessage: string | null = null;

  if (lastUserMessageIndex >= 0) {
    const lastUserEntry = turnItems[lastUserMessageIndex]!;
    if (lastUserEntry.type === "user_message") {
      const normalized = lastUserEntry.text.replace(/\s+/g, " ").trim();
      latestUserPrompt =
        normalized.length > 160 ? `${normalized.slice(0, 159).trimEnd()}…` : normalized;
    }
  }

  for (let i = turnItems.length - 1; i >= 0; i -= 1) {
    const entry = turnItems[i]!;
    if (!isCurrentTurnItem(i, entry.runId)) continue;

    if (
      latestAssistantMarkdown === null &&
      entry.type === "assistant_message" &&
      (entry.text.trim().length > 0 || (entry.attachments?.length ?? 0) > 0)
    ) {
      latestAssistantMarkdown = entry.text.trim() || null;
      latestAssistantStreaming = entry.streaming;
      latestAssistantAttachments = entry.attachments ?? [];
    }
    if (proposedPlanMarkdown === null && entry.type === "proposed_plan" && entry.markdown.trim()) {
      proposedPlanMarkdown = entry.markdown.trim();
    }
    if (latestErrorMessage === null && entry.type === "error" && entry.failure.message.trim()) {
      latestErrorMessage = entry.failure.message.trim();
    }
  }

  // Extract changed files strictly from the current turn's checkpoint or file_change items.
  const fileMap = new Map<string, { additions: number; deletions: number }>();
  let fromCheckpoint = false;
  let diffAdditions = 0;
  let diffDeletions = 0;
  for (let i = turnItems.length - 1; i >= 0; i -= 1) {
    const entry = turnItems[i]!;
    if (!isCurrentTurnItem(i, entry.runId)) continue;
    if (entry.type === "checkpoint" && (entry.files.length > 0 || entry.filesTotal)) {
      fromCheckpoint = true;
      for (const file of entry.files) {
        const prev = fileMap.get(file.path) ?? { additions: 0, deletions: 0 };
        fileMap.set(file.path, {
          additions: prev.additions + file.additions,
          deletions: prev.deletions + file.deletions,
        });
      }
      if (entry.filesTotal) {
        diffAdditions = entry.filesTotal.additions;
        diffDeletions = entry.filesTotal.deletions;
      }
      break;
    }
  }

  if (!fromCheckpoint) {
    for (let i = 0; i < turnItems.length; i += 1) {
      const entry = turnItems[i]!;
      if (!isCurrentTurnItem(i, entry.runId) || entry.type !== "file_change") continue;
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

  if (diffAdditions === 0 && diffDeletions === 0 && changedFiles.length > 0) {
    for (const file of changedFiles) {
      diffAdditions += file.additions;
      diffDeletions += file.deletions;
    }
  }

  // Collect recent distinct steps from the current turn so working/approval cards show real progress.
  const rawSteps: OverviewDecisionRunStep[] = [];
  for (let i = 0; i < turnItems.length; i += 1) {
    const entry = turnItems[i]!;
    if (!isCurrentTurnItem(i, entry.runId)) continue;
    const label = formatRunStepLabel(entry, messages);
    if (!label) continue;
    const active = entry.status === "running" || entry.status === "pending";
    const prev = rawSteps.at(-1);
    if (prev && prev.label === label) {
      rawSteps[rawSteps.length - 1] = { id: entry.id, label, active };
    } else {
      rawSteps.push({ id: entry.id, label, active });
    }
  }
  const currentRunSteps = rawSteps.slice(-6);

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
    diffAdditions,
    diffDeletions,
    liveVerb: liveSummary?.verb ?? "",
    currentRunSteps,
  };
}

const CJK_CHAR_PATTERN = /[\u3400-\u9fff]/;

function stripMarkdownFormatting(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^[#>*\s]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanChoiceClause(raw: string, isChinese: boolean): string {
  let text = stripMarkdownFormatting(raw)
    .replace(/[（(][^）)]{10,}[）)]/g, "")
    .replace(/^[，,、；;：:\s]+/, "")
    .replace(/[？?。！!，,、；;\s]+$/, "")
    .trim();

  if (isChinese) {
    text = text
      .replace(/([\u3400-\u9fff])\s+([\u3400-\u9fff])/g, "$1$2")
      .replace(
        /^(?:请问|那么|那|接下来|下面|现在)?(?:你|您)?(?:想|想要|希望|打算|准备|更倾向于|更倾向|倾向于|觉得|看)?(?:要不|要不要|是否要|是否|要我|需要我|要|需要|先要|是想|是要|是)?/,
        "",
      )
      .replace(/^(?:还是|或者|或|不如|亦或)/, "")
      .replace(/(?:呢|吗|吧|好吗|行吗|可以吗|怎么样)$/, "")
      .replace(/[？?。，,\s]+$/, "")
      .trim();
  } else {
    text = text
      .replace(
        /^(?:so\s+)?(?:would you like(?: me)? to|do you want(?: me)? to|want me to|should i|shall i|would you prefer(?: to)?|prefer to|or should i|or would you rather|or)\s+/i,
        "",
      )
      .replace(/[?.!,\s]+$/, "")
      .trim();
    if (text.length > 0) {
      text = text[0]!.toUpperCase() + text.slice(1);
    }
  }

  if (text.length > 42) {
    return `${text.slice(0, 41).trimEnd()}…`;
  }
  return text;
}

function extractPrecedingListChoices(
  paragraphs: ReadonlyArray<string>,
  isChinese: boolean,
): ReadonlyArray<OverviewInferredDecisionOption> {
  const candidates: OverviewInferredDecisionOption[] = [];
  const seen = new Set<string>();
  const searchBlocks = paragraphs.slice(Math.max(0, paragraphs.length - 3), paragraphs.length - 1);

  for (const block of searchBlocks) {
    const lines = block.split(/\r?\n/);
    for (const rawLine of lines) {
      const match = rawLine
        .trim()
        .match(
          /^(?:[-*•]\s*)?(?:(?:方案|选项|Option)\s*[A-Za-z0-9一二三四]+|[A-Da-d]|[1-4])[\s.:：)、]+(.+)$/,
        );
      if (!match?.[1]) continue;
      const body = stripMarkdownFormatting(match[1]);
      const boldMatch = match[1].match(/^\*\*([^*]{2,36})\*\*/);
      const clause = (boldMatch?.[1] ?? body.split(/[：:。；;—–-]\s*/)[0] ?? body).trim();
      const label = cleanChoiceClause(clause, isChinese);
      if (label.length < 2) continue;
      const dedupeKey = label.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const rest =
        body.length > clause.length + 2
          ? body
              .slice(clause.length)
              .replace(/^[：:。\s]+/, "")
              .trim()
          : "";
      const copy = resolveWeftMessages(isChinese ? "zh" : "en");
      candidates.push({
        label,
        ...(rest
          ? { description: rest.length > 68 ? `${rest.slice(0, 67).trimEnd()}…` : rest }
          : {}),
        replyText: copy.overviewCardDecisionChoosePrefix(label),
      });
      if (candidates.length >= 4) break;
    }
  }
  return candidates.length >= 2 ? candidates : [];
}

/** Detects a closing choice or confirmation question in agent prose; returns null for plain reports. */
export function extractInferredDecisionPrompt(
  markdown: string | null,
): OverviewInferredDecisionPrompt | null {
  if (!markdown?.trim()) return null;
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, "\n").trim();
  if (!withoutCode) return null;

  const paragraphs = withoutCode
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const lastParagraph = paragraphs.at(-1);
  if (!lastParagraph) return null;

  const cleanLast = stripMarkdownFormatting(lastParagraph);
  if (!/[？?]/.test(cleanLast)) return null;

  const isChinese = CJK_CHAR_PATTERN.test(cleanLast);

  const asksToChoose = isChinese
    ? /(?:选哪|倾向哪|偏好哪|用哪|哪个方案|哪种方式|哪种方案|走哪条|挑一个|选一个)/.test(cleanLast)
    : /\b(?:which\s+(?:one|option|approach|path|way)|prefer|choose|pick\s+one)\b/i.test(cleanLast);
  if (asksToChoose) {
    const listChoices = extractPrecedingListChoices(paragraphs, isChinese);
    if (listChoices.length >= 2) {
      return {
        source: "heuristic",
        question: cleanLast,
        options: listChoices,
      };
    }
  }

  if (isChinese) {
    const orIndex = cleanLast.lastIndexOf("还是");
    if (orIndex > 2 && orIndex < cleanLast.length - 3) {
      const leftRaw = cleanLast.slice(0, orIndex);
      const rightRaw = cleanLast.slice(orIndex + 2);
      const leftLabel = cleanChoiceClause(leftRaw, true);
      const rightLabel = cleanChoiceClause(rightRaw, true);
      if (
        leftLabel.length >= 2 &&
        rightLabel.length >= 2 &&
        leftLabel.toLowerCase() !== rightLabel.toLowerCase()
      ) {
        return {
          source: "heuristic",
          question: cleanLast,
          options: [
            { label: leftLabel, replyText: leftLabel, action: "send" },
            { label: rightLabel, replyText: rightLabel, action: "send" },
          ],
        };
      }
    }
  } else {
    const enChoice = cleanLast.match(
      /^(?:would you like(?: me)? to|do you want(?: me)? to|want me to|should i|shall i|would you prefer to)\s+(.+?)(?:,\s*or\s+|\s+or\s+)(.+?)\?$/i,
    );
    if (enChoice?.[1] && enChoice[2]) {
      const leftLabel = cleanChoiceClause(enChoice[1], false);
      const rightLabel = cleanChoiceClause(enChoice[2], false);
      if (
        leftLabel.length >= 3 &&
        rightLabel.length >= 3 &&
        leftLabel.toLowerCase() !== rightLabel.toLowerCase()
      ) {
        return {
          source: "heuristic",
          question: cleanLast,
          options: [
            { label: leftLabel, replyText: leftLabel, action: "send" },
            { label: rightLabel, replyText: rightLabel, action: "send" },
          ],
        };
      }
    }
  }

  const sentences = cleanLast
    .split(/(?<=[？?。!！])\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const closingQuestion = sentences.at(-1) ?? cleanLast;
  if (!/[？?]$/.test(closingQuestion)) return null;

  const isDirectConfirm = isChinese
    ? /(?:^(?:要|需要|是否|要不要|可以|能否|现在要|直接|方便)|(?:吗|行吗|好吗|可以吗)[？?]$)/.test(
        closingQuestion,
      )
    : /^(?:should i|would you like(?: me)? to|do you want(?: me)? to|want me to|shall i|can i|ready to)\b/i.test(
        closingQuestion,
      );
  if (!isDirectConfirm) return null;

  const copy = resolveWeftMessages(isChinese ? "zh" : "en");
  const actionLabel = cleanChoiceClause(closingQuestion, isChinese);
  const confirmLabel =
    actionLabel.length >= 2 && actionLabel.length <= 24
      ? copy.overviewCardDecisionYesAction(
          isChinese ? actionLabel : `${actionLabel.charAt(0).toLowerCase()}${actionLabel.slice(1)}`,
        )
      : copy.overviewCardDecisionYesDefault;

  return {
    source: "heuristic",
    question: closingQuestion,
    options: [
      {
        label: confirmLabel,
        replyText: confirmLabel,
        recommended: true,
        action: "send",
      },
      {
        label: copy.overviewCardDecisionClarify,
        replyText: "",
        action: "reply",
      },
    ],
  };
}
