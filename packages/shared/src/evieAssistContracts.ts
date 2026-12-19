import { ModelSelection, ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

export const EVIE_ASSIST_RPC_NAMESPACE = "evie.assist" as const;

export const EVIE_ASSIST_RPC_METHODS = {
  enhancePrompt: `${EVIE_ASSIST_RPC_NAMESPACE}.enhancePrompt`,
  translate: `${EVIE_ASSIST_RPC_NAMESPACE}.translate`,
  benchmark: `${EVIE_ASSIST_RPC_NAMESPACE}.benchmark`,
  triage: `${EVIE_ASSIST_RPC_NAMESPACE}.triage`,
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
);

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
