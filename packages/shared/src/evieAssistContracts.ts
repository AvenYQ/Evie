import { ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

export const EVIE_ASSIST_RPC_NAMESPACE = "evie.assist" as const;

export const EVIE_ASSIST_RPC_METHODS = {
  enhancePrompt: `${EVIE_ASSIST_RPC_NAMESPACE}.enhancePrompt`,
  translate: `${EVIE_ASSIST_RPC_NAMESPACE}.translate`,
  benchmark: `${EVIE_ASSIST_RPC_NAMESPACE}.benchmark`,
  triage: `${EVIE_ASSIST_RPC_NAMESPACE}.triage`,
  threadResources: `${EVIE_ASSIST_RPC_NAMESPACE}.threadResources`,
  extractThreadTodos: `${EVIE_ASSIST_RPC_NAMESPACE}.extractThreadTodos`,
  recapThread: `${EVIE_ASSIST_RPC_NAMESPACE}.recapThread`,
  smartCapsule: `${EVIE_ASSIST_RPC_NAMESPACE}.smartCapsule`,
} as const;

export class EvieAssistError extends Schema.TaggedError<
  EvieAssistError,
  { readonly brand: unique symbol }
>()("EvieAssistError", {
  message: TrimmedNonEmptyString,
  code: Schema.optional(TrimmedNonEmptyString),
  cause: Schema.optional(Schema.Defect()),
}) {}

export const EvieTranslateKind = Schema.Literals(["thinking", "step", "title"]);
export type EvieTranslateKind = typeof EvieTranslateKind.Type;

export const EvieEnhancePromptInput = Schema.Struct({
  draft: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  threadId: Schema.optional(Schema.NullOr(ThreadId)),
  workspaceRoot: Schema.optional(Schema.NullOr(Schema.String)),
  includeProjectRules: Schema.optional(Schema.Boolean),
  includeGitStatus: Schema.optional(Schema.Boolean),
  includeRecentTurns: Schema.optional(Schema.Boolean),
  customPreference: Schema.optional(Schema.String),
  targetLocale: Schema.optional(Schema.String),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
});
export type EvieEnhancePromptInput = typeof EvieEnhancePromptInput.Type;

export const EvieEnhancePromptResult = Schema.Struct({
  enhanced: Schema.String,
  contextTags: Schema.Array(Schema.String),
});
export type EvieEnhancePromptResult = typeof EvieEnhancePromptResult.Type;

export const EvieTranslateInput = Schema.Struct({
  kind: EvieTranslateKind,
  text: TrimmedNonEmptyString,
  targetLocale: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
});
export type EvieTranslateInput = typeof EvieTranslateInput.Type;

export const EvieTranslateResult = Schema.Struct({
  translated: Schema.String,
});
export type EvieTranslateResult = typeof EvieTranslateResult.Type;

export const EvieAssistBenchmarkProbe = Schema.Struct({
  instanceId: Schema.String,
  model: Schema.String,
  durationMs: Schema.Number,
  ok: Schema.Boolean,
  error: Schema.optional(Schema.String),
});
export type EvieAssistBenchmarkProbe = typeof EvieAssistBenchmarkProbe.Type;

export const EvieAssistBenchmarkInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  enhanceModelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  translateModelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  targetLocale: Schema.optional(Schema.String),
});
export type EvieAssistBenchmarkInput = typeof EvieAssistBenchmarkInput.Type;

export const EvieAssistBenchmarkResult = Schema.Struct({
  enhance: EvieAssistBenchmarkProbe,
  translate: EvieAssistBenchmarkProbe,
});
export type EvieAssistBenchmarkResult = typeof EvieAssistBenchmarkResult.Type;

/** AI triage is structurally capped at high/medium/low; urgent is strictly user-manual only. */
export const EvieTriagePriority = Schema.Literals(["high", "medium", "low"]);
export type EvieTriagePriority = typeof EvieTriagePriority.Type;

export const EvieTriageUrgency = Schema.Literals([
  "approval",
  "input",
  "request",
  "failed",
  "working",
  "unread",
  "idle",
]);
export type EvieTriageUrgency = typeof EvieTriageUrgency.Type;

export const EvieTriageInput = Schema.Struct({
  threadTitle: TrimmedNonEmptyString,
  projectTitle: Schema.optional(Schema.String),
  providerLabel: Schema.optional(Schema.String),
  urgency: EvieTriageUrgency,
  activitySummary: Schema.optional(Schema.String),
  latestAssistantExcerpt: Schema.optional(Schema.String),
  diffSummary: Schema.optional(Schema.String),
  learnedRules: Schema.optional(Schema.Array(Schema.String)),
  recentCorrections: Schema.optional(Schema.Array(Schema.String)),
  targetLocale: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
});
export type EvieTriageInput = typeof EvieTriageInput.Type;

export const EvieTriageDecisionKind = Schema.Literals(["question", "review", "info"]);
export type EvieTriageDecisionKind = typeof EvieTriageDecisionKind.Type;

export const EvieTriageDecisionOption = Schema.Struct({
  label: Schema.String,
  description: Schema.optional(Schema.String),
  replyText: Schema.String,
  recommended: Schema.optional(Schema.Boolean),
});
export type EvieTriageDecisionOption = typeof EvieTriageDecisionOption.Type;

export const EvieTriageResult = Schema.Struct({
  priority: EvieTriagePriority,
  headline: Schema.String,
  reason: Schema.String,
  decisionKind: Schema.optional(EvieTriageDecisionKind),
  question: Schema.optional(Schema.String),
  options: Schema.optional(Schema.Array(EvieTriageDecisionOption)),
});
export type EvieTriageResult = typeof EvieTriageResult.Type;

export const EvieThreadResourceFile = Schema.Struct({
  path: TrimmedNonEmptyString,
  kind: Schema.Literals(["created", "modified", "deleted", "read"]),
  additions: Schema.optional(Schema.Number),
  deletions: Schema.optional(Schema.Number),
  count: Schema.Number,
  lastSeenAt: Schema.optional(Schema.String),
});
export type EvieThreadResourceFile = typeof EvieThreadResourceFile.Type;

export const EvieThreadResourceUrl = Schema.Struct({
  url: TrimmedNonEmptyString,
  kind: Schema.Literals(["local", "web"]),
  label: Schema.optional(Schema.String),
  command: Schema.optional(Schema.String),
});
export type EvieThreadResourceUrl = typeof EvieThreadResourceUrl.Type;

export const EvieThreadResourceAttachment = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  mimeType: Schema.optional(Schema.String),
  sizeBytes: Schema.optional(Schema.Number),
});
export type EvieThreadResourceAttachment = typeof EvieThreadResourceAttachment.Type;

export const EvieThreadResourcesInput = Schema.Struct({
  threadId: ThreadId,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
});
export type EvieThreadResourcesInput = typeof EvieThreadResourcesInput.Type;

export const EvieThreadResourcesResult = Schema.Struct({
  files: Schema.Array(EvieThreadResourceFile),
  urls: Schema.Array(EvieThreadResourceUrl),
  attachments: Schema.Array(EvieThreadResourceAttachment),
});
export type EvieThreadResourcesResult = typeof EvieThreadResourcesResult.Type;

export const EvieExtractThreadTodosInput = Schema.Struct({
  threadId: ThreadId,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  targetLocale: Schema.optional(Schema.String),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
});
export type EvieExtractThreadTodosInput = typeof EvieExtractThreadTodosInput.Type;

export const EvieExtractedThreadTodo = Schema.Struct({
  title: TrimmedNonEmptyString,
  note: Schema.String,
  quote: TrimmedNonEmptyString,
  sourceMessageId: TrimmedNonEmptyString,
  sourceThreadId: ThreadId,
});
export type EvieExtractedThreadTodo = typeof EvieExtractedThreadTodo.Type;

export const EvieExtractThreadTodosResult = Schema.Struct({
  todos: Schema.Array(EvieExtractedThreadTodo),
  rejectedUnverifiedCount: Schema.Number,
});
export type EvieExtractThreadTodosResult = typeof EvieExtractThreadTodosResult.Type;

export const EvieThreadRecapInput = Schema.Struct({
  threadId: ThreadId,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  targetLocale: Schema.optional(Schema.String),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
});
export type EvieThreadRecapInput = typeof EvieThreadRecapInput.Type;

export const EvieThreadRecapResult = Schema.Struct({
  summary: Schema.String,
  bullets: Schema.Array(Schema.String),
  anchorMessageId: Schema.NullOr(Schema.String),
  generatedAt: Schema.String,
  cached: Schema.Boolean,
});
export type EvieThreadRecapResult = typeof EvieThreadRecapResult.Type;

export const EvieSmartCapsuleCandidateKind = Schema.Literals([
  "open-url",
  "open-doc",
  "open-file",
  "open-diff",
]);
export type EvieSmartCapsuleCandidateKind = typeof EvieSmartCapsuleCandidateKind.Type;

export const EvieSmartCapsuleCandidate = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: EvieSmartCapsuleCandidateKind,
  label: Schema.String,
  target: Schema.String,
});
export type EvieSmartCapsuleCandidate = typeof EvieSmartCapsuleCandidate.Type;

export const EvieSmartCapsuleInput = Schema.Struct({
  sourceId: TrimmedNonEmptyString,
  userPrompt: Schema.optional(Schema.String),
  assistantText: TrimmedNonEmptyString,
  candidates: Schema.Array(EvieSmartCapsuleCandidate),
  latestRunFailed: Schema.optional(Schema.Boolean),
  targetLocale: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
});
export type EvieSmartCapsuleInput = typeof EvieSmartCapsuleInput.Type;

export const EvieSmartCapsulePick = Schema.Struct({
  candidateId: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  detail: Schema.optional(Schema.String),
});
export type EvieSmartCapsulePick = typeof EvieSmartCapsulePick.Type;

export const EvieSmartCapsuleSuggestionKind = Schema.Literals(["reply-choice", "fill-prompt"]);
export type EvieSmartCapsuleSuggestionKind = typeof EvieSmartCapsuleSuggestionKind.Type;

export const EvieSmartCapsuleSuggestion = Schema.Struct({
  kind: EvieSmartCapsuleSuggestionKind,
  label: TrimmedNonEmptyString,
  detail: Schema.optional(Schema.String),
  replyText: TrimmedNonEmptyString,
  recommended: Schema.optional(Schema.Boolean),
});
export type EvieSmartCapsuleSuggestion = typeof EvieSmartCapsuleSuggestion.Type;

export const EvieSmartCapsuleResult = Schema.Struct({
  headline: Schema.String,
  picks: Schema.Array(EvieSmartCapsulePick),
  suggestions: Schema.Array(EvieSmartCapsuleSuggestion),
});
export type EvieSmartCapsuleResult = typeof EvieSmartCapsuleResult.Type;

export const EvieAssistRpcGroup = RpcGroup.make(
  Rpc.make(EVIE_ASSIST_RPC_METHODS.enhancePrompt, {
    payload: EvieEnhancePromptInput,
    success: EvieEnhancePromptResult,
    error: EvieAssistError,
  }),
  Rpc.make(EVIE_ASSIST_RPC_METHODS.translate, {
    payload: EvieTranslateInput,
    success: EvieTranslateResult,
    error: EvieAssistError,
  }),
  Rpc.make(EVIE_ASSIST_RPC_METHODS.benchmark, {
    payload: EvieAssistBenchmarkInput,
    success: EvieAssistBenchmarkResult,
    error: EvieAssistError,
  }),
  Rpc.make(EVIE_ASSIST_RPC_METHODS.triage, {
    payload: EvieTriageInput,
    success: EvieTriageResult,
    error: EvieAssistError,
  }),
  Rpc.make(EVIE_ASSIST_RPC_METHODS.threadResources, {
    payload: EvieThreadResourcesInput,
    success: EvieThreadResourcesResult,
    error: EvieAssistError,
  }),
  Rpc.make(EVIE_ASSIST_RPC_METHODS.extractThreadTodos, {
    payload: EvieExtractThreadTodosInput,
    success: EvieExtractThreadTodosResult,
    error: EvieAssistError,
  }),
  Rpc.make(EVIE_ASSIST_RPC_METHODS.recapThread, {
    payload: EvieThreadRecapInput,
    success: EvieThreadRecapResult,
    error: EvieAssistError,
  }),
  Rpc.make(EVIE_ASSIST_RPC_METHODS.smartCapsule, {
    payload: EvieSmartCapsuleInput,
    success: EvieSmartCapsuleResult,
    error: EvieAssistError,
  }),
);

/** Normalizes text for strict quote-substring verification (collapses whitespace, trims quotes). */
export function normalizeQuoteForMatch(text: string): string {
  return text
    .replace(/^["'“”「」『』`]+|["'“”「」『』`]+$/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

/** Mechanical substring check: returns true iff `quote` actually appears in `sourceText`. */
export function verifyQuoteInSourceText(quote: string, sourceText: string): boolean {
  const needle = normalizeQuoteForMatch(quote);
  if (needle.length < 4) return false;
  const haystack = normalizeQuoteForMatch(sourceText);
  return haystack.includes(needle);
}

const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const HIRAGANA_KATAKANA_RE = /[\u3040-\u30ff]/g;
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/g;
const LATIN_WORD_RE = /[A-Za-z]{2,}/g;
const CODE_FENCE_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const URL_RE = /https?:\/\/\S+/g;
const FILE_PATH_RE = /(?:^|\s)(?:~?\/|\.\.?\/|[A-Za-z]:\\)[\w./@+-]+/g;

function stripNonProseSegments(text: string): string {
  return text
    .replace(CODE_FENCE_RE, " ")
    .replace(INLINE_CODE_RE, " ")
    .replace(URL_RE, " ")
    .replace(FILE_PATH_RE, " ")
    .trim();
}

/**
 * Deterministic pre-filter shared by client and server so text that is pure code,
 * pure paths, or already written in the target locale never triggers an LLM call.
 */
export function needsTranslationForLocale(text: string, targetLocale: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 3) return false;
  const prose = stripNonProseSegments(trimmed);
  if (prose.length < 3) return false;

  const locale = targetLocale.trim().toLowerCase();
  const cjkCount = (prose.match(CJK_CHAR_RE) ?? []).length;
  const kanaCount = (prose.match(HIRAGANA_KATAKANA_RE) ?? []).length;
  const hangulCount = (prose.match(HANGUL_RE) ?? []).length;
  const latinWords = prose.match(LATIN_WORD_RE) ?? [];
  const latinCharCount = latinWords.reduce((sum, word) => sum + word.length, 0);

  if (locale.startsWith("zh")) {
    if (latinWords.length === 0) return false;
    // Already predominantly Chinese (e.g. Chinese prose containing technical identifiers).
    if (cjkCount >= 4 && cjkCount * 3 >= latinCharCount) return false;
    if (cjkCount > 0 && latinWords.length <= 2) return false;
    return latinCharCount >= 4;
  }

  if (locale.startsWith("ja")) {
    if (kanaCount >= 3 && (kanaCount + cjkCount) * 2 >= latinCharCount) return false;
    return latinCharCount >= 4 || (cjkCount >= 4 && kanaCount === 0);
  }

  if (locale.startsWith("ko")) {
    if (hangulCount >= 3 && hangulCount * 2 >= latinCharCount) return false;
    return latinCharCount >= 4 || cjkCount >= 4;
  }

  if (locale.startsWith("en")) {
    // Translate non-Latin prose into English; leave already-English prose untouched.
    const nonLatinCount = cjkCount + kanaCount + hangulCount;
    return nonLatinCount >= 2;
  }

  return prose.length >= 4;
}

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:sk|pk|rk)-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_KEY]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED_TOKEN]"],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, "Bearer [REDACTED]"],
  [/((?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY)\s*[:=]\s*["']?)[^\s"'\n]{8,}/gi, "$1[REDACTED]"],
];

/** Redacts common API keys and bearer tokens before sending workspace context to an LLM. */
export function redactSensitiveContext(text: string): string {
  let result = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}
