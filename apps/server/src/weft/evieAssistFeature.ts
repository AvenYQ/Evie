// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fast synchronous SHA-256 digest for bounded in-memory translation cache keys.
import * as NodeCrypto from "node:crypto";

import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type ServerProvider,
} from "@t3tools/contracts/server";
import {
  isUnconfiguredDefaultInstanceEnabled,
  resolveProjectProviderInstanceEnabled,
  type ServerSettings as ServerSettingsValue,
  type TextGeneratorConfig,
  type TextGeneratorModel,
} from "@t3tools/contracts/settings";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import {
  EVIE_ASSIST_RPC_METHODS,
  EVIE_ASSIST_RPC_NAMESPACE,
  type EvieAssistBenchmarkInput,
  type EvieAssistBenchmarkProbe,
  type EvieAssistBenchmarkResult,
  EvieAssistError,
  EvieAssistRpcGroup,
  type EvieEnhancePromptInput,
  type EvieExtractThreadTodosInput,
  type EvieExtractThreadTodosResult,
  type EvieSmartCapsuleInput,
  type EvieSmartCapsuleResult,
  type EvieThreadRecapInput,
  type EvieThreadRecapResult,
  type EvieTranslateInput,
  type EvieTriageInput,
  type EvieTriagePriority,
  type EvieTriageResult,
  needsTranslationForLocale,
  redactSensitiveContext,
} from "@t3tools/shared/evieAssistContracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as GitManager from "../git/GitManager.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { selectChronologicalConversationMessages } from "../orchestration-v2/PromptSuggestionWorker.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { defineNamespacedRpcContribution } from "../product/RpcContribution.ts";
import { defineExperimentalServerFeature } from "../product/ServerProduct.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as TextGenerators from "../textGeneration/TextGenerators.ts";
import {
  buildEviePromptEnhancePrompt,
  buildEvieSmartCapsulePrompt,
  buildEvieThreadRecapPrompt,
  buildEvieTodoExtractPrompt,
  buildEvieTranslationPrompt,
  buildEvieTriagePrompt,
  parseEvieSmartCapsuleResponse,
  parseEvieThreadRecapResponse,
  parseEvieTodoExtractResponse,
  parseEvieTriageResponse,
  sanitizeEvieGeneratedText,
} from "./evieAssistPrompts.ts";
import { getThreadResources } from "./threadResources.ts";

const EVIE_ASSIST_FEATURE_ID = "evie.assist" as const;
const RULE_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"] as const;
const MAX_RULE_CHARS = 2_000;
const MAX_GIT_FILES = 15;
const MAX_RECENT_TURNS_CHARS = 1_400;
const CONTEXT_GATHER_TIMEOUT = "400 millis" as const;
const CATALOG_PROBE_TIMEOUT = "4 seconds" as const;
const ENHANCE_HEAD_START_DELAY = "2 seconds" as const;
const THREAD_RECAP_COOLDOWN_MS = 60_000;
const TEXT_GENERATOR_COOLDOWN_MS = 45_000;
const MAX_TRANSLATE_INPUT_CHARS = 12_000;
const MAX_DRAFT_INPUT_CHARS = 12_000;
const MAX_SERVER_TRANSLATION_CACHE_ENTRIES = 256;

const REASONING_OPTION_ID_RE = /^(?:reasoningEffort|effort|thought_level|thinking)$/i;

/**
 * Forces auxiliary EvieAssist calls onto the lowest supported reasoning tier whenever the caller
 * did not explicitly pick custom options, preventing reasoning models from stalling fast UI paths.
 */
export function applyLowAssistReasoning(input: {
  readonly selection: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly purpose: AssistModelPurpose;
}): ModelSelection {
  if (input.selection.options && input.selection.options.length > 0) {
    return input.selection;
  }
  const provider = input.providers?.find(
    (candidate) => candidate.instanceId === input.selection.instanceId,
  );
  if (!provider) return input.selection;
  const model = provider.models.find(
    (candidate) =>
      candidate.slug === input.selection.model ||
      normalizeModelSlug(candidate.slug) === normalizeModelSlug(input.selection.model),
  );
  const descriptors = model?.capabilities?.optionDescriptors;
  if (!descriptors || descriptors.length === 0) return input.selection;

  const reasoningDescriptor = descriptors.find(
    (descriptor) =>
      descriptor.type === "select" &&
      (descriptor.role === "reasoning" || REASONING_OPTION_ID_RE.test(descriptor.id)),
  );
  if (!reasoningDescriptor || reasoningDescriptor.type !== "select") {
    return input.selection;
  }

  const preferredOrder =
    input.purpose === "translate"
      ? ["off", "none", "minimal", "low"]
      : ["minimal", "low", "off", "none"];
  const picked = preferredOrder.find((target) =>
    reasoningDescriptor.options.some((opt) => opt.id.toLowerCase() === target),
  );
  if (!picked) return input.selection;
  const matchedOption = reasoningDescriptor.options.find((opt) => opt.id.toLowerCase() === picked);
  if (!matchedOption) return input.selection;

  return {
    ...input.selection,
    options: [{ id: reasoningDescriptor.id, value: matchedOption.id }],
  };
}

const isTextGenerationError = Schema.is(TextGenerationError);
const isEvieAssistError = Schema.is(EvieAssistError);

function toAssistError(cause: unknown, fallbackMessage: string): EvieAssistError {
  if (isEvieAssistError(cause)) return cause;
  if (isTextGenerationError(cause)) {
    const detail = cause.detail.trim();
    return new EvieAssistError({
      message: detail.length > 0 ? detail : fallbackMessage,
      code: "text_generation_failed",
      cause,
    });
  }
  const rawMessage = cause instanceof Error ? cause.message.trim() : "";
  return new EvieAssistError({
    message: rawMessage.length > 0 ? rawMessage : fallbackMessage,
    code: "assist_failed",
    cause,
  });
}

function truncateSafe(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n…(truncated)`;
}

function hashTranslationKey(input: {
  readonly kind: string;
  readonly targetLocale: string;
  readonly text: string;
}): string {
  const digest = NodeCrypto.createHash("sha256")
    .update(`${input.kind}\0${input.targetLocale.toLowerCase()}\0${input.text}`)
    .digest("hex");
  return `${input.kind}:${input.targetLocale.toLowerCase()}:${digest}`;
}

class BoundedTranslationCache {
  private readonly entries = new Map<string, string>();
  private readonly inFlight = new Map<string, Deferred.Deferred<string, EvieAssistError>>();

  get(key: string): string | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: string): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > MAX_SERVER_TRANSLATION_CACHE_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  getInFlight(key: string): Deferred.Deferred<string, EvieAssistError> | undefined {
    return this.inFlight.get(key);
  }

  setInFlight(key: string, deferred: Deferred.Deferred<string, EvieAssistError>): void {
    this.inFlight.set(key, deferred);
  }

  deleteInFlight(key: string): void {
    this.inFlight.delete(key);
  }
}

const serverTranslationCache = new BoundedTranslationCache();

class BoundedTriageCache {
  private readonly entries = new Map<string, EvieTriageResult>();
  private readonly inFlight = new Map<
    string,
    Deferred.Deferred<EvieTriageResult, EvieAssistError>
  >();

  get(key: string): EvieTriageResult | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: EvieTriageResult): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > MAX_SERVER_TRANSLATION_CACHE_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  getInFlight(key: string): Deferred.Deferred<EvieTriageResult, EvieAssistError> | undefined {
    return this.inFlight.get(key);
  }

  setInFlight(key: string, deferred: Deferred.Deferred<EvieTriageResult, EvieAssistError>): void {
    this.inFlight.set(key, deferred);
  }

  deleteInFlight(key: string): void {
    this.inFlight.delete(key);
  }
}

const serverTriageCache = new BoundedTriageCache();

class BoundedSmartCapsuleCache {
  private readonly entries = new Map<string, EvieSmartCapsuleResult>();
  private readonly inFlight = new Map<
    string,
    Deferred.Deferred<EvieSmartCapsuleResult, EvieAssistError>
  >();

  get(key: string): EvieSmartCapsuleResult | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: EvieSmartCapsuleResult): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > MAX_SERVER_TRANSLATION_CACHE_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  getInFlight(key: string): Deferred.Deferred<EvieSmartCapsuleResult, EvieAssistError> | undefined {
    return this.inFlight.get(key);
  }

  setInFlight(
    key: string,
    deferred: Deferred.Deferred<EvieSmartCapsuleResult, EvieAssistError>,
  ): void {
    this.inFlight.set(key, deferred);
  }

  deleteInFlight(key: string): void {
    this.inFlight.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }
}

const serverSmartCapsuleCache = new BoundedSmartCapsuleCache();

export function resetEvieSmartCapsuleCacheForTest(): void {
  serverSmartCapsuleCache.clear();
}

function hashSmartCapsuleKey(input: {
  readonly sourceId: string;
  readonly userPrompt?: string | undefined;
  readonly assistantText: string;
  readonly candidates: EvieSmartCapsuleInput["candidates"];
  readonly latestRunFailed: boolean;
  readonly targetLocale: string;
}): string {
  const payload = JSON.stringify({
    s: input.sourceId,
    u: input.userPrompt ?? "",
    a: input.assistantText,
    c: input.candidates.map((c) => [c.id, c.kind, c.target]),
    f: input.latestRunFailed,
    l: input.targetLocale.toLowerCase(),
  });
  return `capsule:${NodeCrypto.createHash("sha256").update(payload).digest("hex")}`;
}

interface CachedThreadRecapEntry {
  readonly expiresAtMs: number;
  readonly anchorMessageId: string | null;
  readonly result: EvieThreadRecapResult;
}

const threadRecapCache = new Map<string, CachedThreadRecapEntry>();

export function resetEvieThreadRecapCacheForTest(): void {
  threadRecapCache.clear();
}

function defaultFallbackTriagePriority(urgency: EvieTriageInput["urgency"]): EvieTriagePriority {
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

function hashTriageKey(input: EvieTriageInput): string {
  const payload = JSON.stringify({
    t: input.threadTitle,
    p: input.projectTitle ?? "",
    a: input.providerLabel ?? "",
    u: input.urgency,
    s: input.activitySummary ?? "",
    o: input.latestAssistantExcerpt ?? "",
    d: input.diffSummary ?? "",
    r: input.learnedRules ?? [],
    c: input.recentCorrections ?? [],
    l: (input.targetLocale ?? "zh").toLowerCase(),
  });
  return `triage:${NodeCrypto.createHash("sha256").update(payload).digest("hex")}`;
}

interface UnhealthyGeneratorEntry {
  readonly until: number;
  readonly error: string;
}

// Short-lived circuit breaker so an unreachable HTTP Text Generator does not repeatedly stall
// interactive prompt enhancement / translation on every click.
const unhealthyTextGenerators = new Map<ProviderInstanceId, UnhealthyGeneratorEntry>();

export function resetEvieAssistHealthStateForTest(): void {
  unhealthyTextGenerators.clear();
}

function readActiveUnhealthyGenerator(
  id: ProviderInstanceId,
  nowMs = performance.now(),
): UnhealthyGeneratorEntry | undefined {
  const entry = unhealthyTextGenerators.get(id);
  if (!entry) return undefined;
  if (nowMs >= entry.until) {
    unhealthyTextGenerators.delete(id);
    return undefined;
  }
  return entry;
}

function markTextGeneratorUnhealthy(
  id: ProviderInstanceId,
  error: string,
  nowMs = performance.now(),
): void {
  unhealthyTextGenerators.set(id, {
    until: nowMs + TEXT_GENERATOR_COOLDOWN_MS,
    error,
  });
}

function shouldCooldownGeneratorFailure(message: string): boolean {
  return !/invalid structured output|returned no text|reached its output limit/i.test(message);
}

function clearTextGeneratorUnhealthy(id: ProviderInstanceId): void {
  unhealthyTextGenerators.delete(id);
}

type AssistModelPurpose = "enhance" | "translate";

export interface AssistTextGeneratorCatalogEntry {
  readonly id: ProviderInstanceId;
  readonly config: Pick<TextGeneratorConfig, "baseUrl" | "enabled" | "kind">;
  readonly models: ReadonlyArray<Pick<TextGeneratorModel, "id">>;
}

const FAST_MODEL_SLUG_RE = /flash|haiku|mini|nano/i;
const NON_TEXT_OR_DEPRECATED_MODEL_RE =
  /(?:^|\/|-|_)(?:tts|image|imagen|veo|omni|live|embedding|robotics|lyria|nano-banana|audio|realtime|whisper|transcribe|moderation|rerank|aqa|computer-use|deep-research|customtools)(?:$|[-_/.])|(?:^|\/)gemini-(?:1(?:\.\d+)?|2(?:\.\d+)?)(?:$|[-_])/i;

function normalizeModelSlug(slug: string): string {
  return slug
    .trim()
    .toLowerCase()
    .replace(/^models\//, "");
}

function isGoogleGeminiEndpoint(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === "generativelanguage.googleapis.com";
  } catch {
    return false;
  }
}

function isExcludedAutoAssistModel(slug: string): boolean {
  return NON_TEXT_OR_DEPRECATED_MODEL_RE.test(normalizeModelSlug(slug));
}

function isFlashLiteSlug(slug: string): boolean {
  const normalized = normalizeModelSlug(slug);
  return normalized.includes("flash-lite") || normalized.includes("flash_lite");
}

function fastModelRank(slug: string, purpose: AssistModelPurpose): number | null {
  const normalized = normalizeModelSlug(slug);
  if (isExcludedAutoAssistModel(normalized)) return null;
  const isFlashLite = isFlashLiteSlug(normalized);
  const isFlash = normalized.includes("flash") && !isFlashLite;
  const isHaiku = normalized.includes("haiku");
  const isMini = normalized.includes("mini");
  const isNano = normalized.includes("nano");

  if (purpose === "translate") {
    if (normalized === "gemini-3.5-flash-lite") return 0;
    if (normalized === "gemini-flash-lite-latest") return 1;
    if (normalized.startsWith("gemini-3.5-flash-lite")) return 2;
    if (normalized.startsWith("gemini-3.1-flash-lite")) return 3;
    if (isFlashLite) return 4;
    if (normalized === "gemini-3.5-flash") return 5;
    if (normalized === "gemini-3.6-flash") return 6;
    if (normalized === "gemini-flash-latest") return 7;
    if (isFlash) return 8;
    if (isNano) return 9;
    if (isHaiku) return 10;
    if (isMini) return 11;
    return null;
  }

  // Prompt enhancement benefits from a slightly stronger Flash tier (~1.6s with low reasoning)
  // while still falling back gracefully to Flash-Lite (~0.6s), Haiku, Mini, or Nano.
  if (normalized === "gemini-3.8-flash") return 0;
  if (normalized.startsWith("gemini-3.8-flash")) return 1;
  if (normalized === "gemini-3.7-flash") return 2;
  if (normalized.startsWith("gemini-3.7-flash")) return 3;
  if (normalized === "gemini-3.6-flash") return 4;
  if (normalized.startsWith("gemini-3.6-flash")) return 5;
  if (normalized === "gemini-3.5-flash") return 6;
  if (normalized.startsWith("gemini-3.5-flash")) return 7;
  if (normalized === "gemini-flash-latest") return 8;
  if (normalized === "gemini-3.5-flash-lite") return 9;
  if (normalized === "gemini-flash-lite-latest") return 10;
  if (isFlash) return 11;
  if (isFlashLite) return 12;
  if (isHaiku) return 13;
  if (isMini) return 14;
  if (isNano) return 15;
  return null;
}

function pickBestFromTextGenerators(
  catalog: ReadonlyArray<AssistTextGeneratorCatalogEntry> | undefined,
  purpose: AssistModelPurpose,
  unreachableGeneratorIds?: ReadonlySet<ProviderInstanceId> | undefined,
): ModelSelection | null {
  if (!catalog || catalog.length === 0) return null;
  let best: { readonly rank: number; readonly selection: ModelSelection } | null = null;
  for (const generator of catalog) {
    if (!generator.config.enabled || unreachableGeneratorIds?.has(generator.id)) continue;
    for (const model of generator.models) {
      const rank = fastModelRank(model.id, purpose);
      if (rank === null) continue;
      if (best === null || rank < best.rank) {
        best = {
          rank,
          selection: { instanceId: generator.id, model: model.id },
        };
      }
    }
  }
  return best?.selection ?? null;
}

function remapModelToEnabledTextGenerator(
  catalog: ReadonlyArray<AssistTextGeneratorCatalogEntry> | undefined,
  requestedModel: string,
  unreachableGeneratorIds?: ReadonlySet<ProviderInstanceId> | undefined,
): ModelSelection | null {
  if (!catalog || catalog.length === 0) return null;
  const targetNormalized = normalizeModelSlug(requestedModel);
  if (!targetNormalized) return null;
  for (const generator of catalog) {
    if (!generator.config.enabled || unreachableGeneratorIds?.has(generator.id)) continue;
    const match = generator.models.find(
      (model) => model.id === requestedModel || normalizeModelSlug(model.id) === targetNormalized,
    );
    if (match) {
      return { instanceId: generator.id, model: match.id };
    }
  }
  return null;
}

function isProviderUsableForAssist(
  provider: ServerProvider,
  settings: ServerSettingsValue,
  projectId: ProjectId | null | undefined,
): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    provider.status !== "error" &&
    provider.auth.status !== "unauthenticated" &&
    isProviderAvailable(provider) &&
    isProviderTextGenerationCapable(provider) &&
    resolveProjectProviderInstanceEnabled(settings, projectId ?? null, provider.instanceId)
  );
}

function isSelectionAvailableOnServer(input: {
  readonly selection: ModelSelection;
  readonly settings: ServerSettingsValue;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly projectId: ProjectId | null | undefined;
}): boolean {
  const { selection, settings, providers, projectId } = input;
  const textGenerators = settings.textGenerators ?? {};
  if (Object.hasOwn(textGenerators, selection.instanceId)) {
    return textGenerators[selection.instanceId]?.enabled === true;
  }
  if (providers !== undefined) {
    const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
    if (!provider || !isProviderUsableForAssist(provider, settings, projectId)) {
      return false;
    }
    const matchedModel = provider.models.find((model) => model.slug === selection.model);
    if (matchedModel?.supportsTextGeneration === false) {
      return false;
    }
    return true;
  }
  const providerInstances = settings.providerInstances ?? {};
  if (Object.hasOwn(providerInstances, selection.instanceId)) {
    return resolveProjectProviderInstanceEnabled(settings, projectId ?? null, selection.instanceId);
  }
  return isUnconfiguredDefaultInstanceEnabled(selection.instanceId);
}

function pickFirstAvailableAssistSelection(input: {
  readonly settings: ServerSettingsValue;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly textGeneratorCatalog: ReadonlyArray<AssistTextGeneratorCatalogEntry> | undefined;
  readonly projectId: ProjectId | null | undefined;
  readonly unreachableGeneratorIds?: ReadonlySet<ProviderInstanceId> | undefined;
}): ModelSelection | null {
  if (input.textGeneratorCatalog) {
    for (const generator of input.textGeneratorCatalog) {
      if (!generator.config.enabled || input.unreachableGeneratorIds?.has(generator.id)) continue;
      const candidate =
        generator.models.find((model) => !isExcludedAutoAssistModel(model.id)) ??
        generator.models[0];
      if (candidate) {
        return { instanceId: generator.id, model: candidate.id };
      }
    }
  }
  if (input.providers) {
    for (const provider of input.providers) {
      if (input.unreachableGeneratorIds?.has(provider.instanceId)) continue;
      if (!isProviderUsableForAssist(provider, input.settings, input.projectId)) continue;
      const candidate = provider.models.find((model) => model.supportsTextGeneration !== false);
      if (candidate) {
        return { instanceId: provider.instanceId, model: candidate.slug };
      }
    }
  }
  return null;
}

/**
 * Picks a fast, economical model when the user leaves Evie Assist on automatic selection.
 * Prioritizes direct HTTP Text Generators (zero CLI cold start, e.g. Google AI Studio Flash /
 * Flash-Lite) before falling back to fast CLI providers. Also guards against stale,
 * cross-environment, or currently unreachable generator selections.
 */
export function pickFastAssistModelSelection(input: {
  readonly settings: ServerSettingsValue;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly textGeneratorCatalog?: ReadonlyArray<AssistTextGeneratorCatalogEntry> | undefined;
  readonly projectId: ProjectId | null | undefined;
  readonly purpose: AssistModelPurpose;
  readonly explicitSelection: ModelSelection | null | undefined;
  readonly unreachableGeneratorIds?: ReadonlySet<ProviderInstanceId> | undefined;
}): ModelSelection {
  const unreachable = input.unreachableGeneratorIds;
  if (input.explicitSelection) {
    if (
      isSelectionAvailableOnServer({
        selection: input.explicitSelection,
        settings: input.settings,
        providers: input.providers,
        projectId: input.projectId,
      })
    ) {
      return input.explicitSelection;
    }
    // If a dedicated selection references a removed/renamed or foreign-environment generator id
    // (e.g. legacy "custom" after switching to the "gemini" preset, or opening a linked machine),
    // remap to an enabled Text Generator offering the same model before falling back to auto.
    const remapped = remapModelToEnabledTextGenerator(
      input.textGeneratorCatalog,
      input.explicitSelection.model,
      unreachable,
    );
    if (remapped !== null) {
      return remapped;
    }
  }
  const scoped = input.projectId
    ? resolveProjectSettings(input.settings, input.projectId).settings
    : input.settings;
  const baseline =
    scoped.textGenerationModelSelection ??
    resolveSpeechPostProcessingModelSelection(input.settings, input.providers);

  const textGenerators = input.settings.textGenerators ?? {};
  const baselineGenerator = Object.hasOwn(textGenerators, baseline.instanceId)
    ? textGenerators[baseline.instanceId]
    : undefined;
  const baselineReachable = !unreachable?.has(baseline.instanceId);
  const baselineIsFastUsable =
    FAST_MODEL_SLUG_RE.test(baseline.model) && !isExcludedAutoAssistModel(baseline.model);
  const baselineUsable =
    baselineReachable &&
    isSelectionAvailableOnServer({
      selection: baseline,
      settings: input.settings,
      providers: input.providers,
      projectId: input.projectId,
    });

  // If the user already pointed general text generation at a fast direct Text Generator:
  // - For non-Google endpoints (e.g. OpenAI / Anthropic / OpenRouter), respect their chosen model.
  // - For Google AI Studio, keep Flash-Lite for translation, and allow purpose-specific Flash
  //   pairing (e.g. 3.8-flash for prompt enhancement) from that same generator when available.
  if (baselineGenerator?.enabled && baselineReachable && baselineIsFastUsable) {
    if (!isGoogleGeminiEndpoint(baselineGenerator.baseUrl)) {
      return baseline;
    }
    if (input.purpose === "translate" && isFlashLiteSlug(baseline.model)) {
      return baseline;
    }
    const googleCatalog = input.textGeneratorCatalog?.filter(
      (entry) => entry.id === baseline.instanceId,
    );
    const pairedGoogle = pickBestFromTextGenerators(googleCatalog, input.purpose, unreachable);
    if (pairedGoogle !== null) {
      return pairedGoogle;
    }
    return baseline;
  }

  // Priority 1: Enabled direct HTTP Text Generators (sub-second, zero CLI startup overhead).
  const bestTextGenerator = pickBestFromTextGenerators(
    input.textGeneratorCatalog,
    input.purpose,
    unreachable,
  );
  if (bestTextGenerator !== null) {
    return bestTextGenerator;
  }

  // Priority 2: Respect a fast, registered CLI baseline when no direct HTTP Text Generator is configured.
  if (baselineUsable && baselineIsFastUsable) {
    return baseline;
  }

  // Priority 3: Fast models on available CLI providers.
  const providers = input.providers;
  if (providers && providers.length > 0) {
    let best: { readonly rank: number; readonly selection: ModelSelection } | null = null;
    for (const provider of providers) {
      if (unreachable?.has(provider.instanceId)) continue;
      if (!isProviderUsableForAssist(provider, input.settings, input.projectId)) {
        continue;
      }
      for (const model of provider.models) {
        if (model.supportsTextGeneration === false) continue;
        const rank = fastModelRank(model.slug, input.purpose);
        if (rank === null) continue;
        if (best === null || rank < best.rank) {
          best = {
            rank,
            selection: { instanceId: provider.instanceId, model: model.slug },
          };
        }
      }
    }
    if (best !== null) {
      return best.selection;
    }
  }

  if (baselineUsable) {
    return baseline;
  }

  return (
    pickFirstAvailableAssistSelection({
      settings: input.settings,
      providers: input.providers,
      textGeneratorCatalog: input.textGeneratorCatalog,
      projectId: input.projectId,
      unreachableGeneratorIds: unreachable,
    }) ?? baseline
  );
}

interface LoadedTextGeneratorCatalog {
  readonly entries: ReadonlyArray<AssistTextGeneratorCatalogEntry>;
  readonly unreachableIds: ReadonlySet<ProviderInstanceId>;
  readonly errorsById: ReadonlyMap<ProviderInstanceId, string>;
}

const loadEnabledTextGeneratorCatalog = Effect.fn("EvieAssist.loadTextGeneratorCatalog")(function* (
  settings: ServerSettingsValue,
  options?: { readonly bypassCooldown?: boolean | undefined },
) {
  const textGeneratorsOpt = yield* Effect.serviceOption(TextGenerators.TextGenerators);
  if (Option.isNone(textGeneratorsOpt)) return undefined;
  const entries = (
    Object.entries(settings.textGenerators ?? {}) as Array<
      [ProviderInstanceId, TextGeneratorConfig]
    >
  ).filter(([, config]) => config.enabled);
  if (entries.length === 0) return undefined;

  const unreachableIds = new Set<ProviderInstanceId>();
  const errorsById = new Map<ProviderInstanceId, string>();
  const catalog = yield* Effect.forEach(
    entries,
    ([id, config]) =>
      Effect.gen(function* () {
        if (!options?.bypassCooldown) {
          const cooled = readActiveUnhealthyGenerator(id);
          if (cooled) {
            unreachableIds.add(id);
            errorsById.set(id, cooled.error);
            return null;
          }
        }
        const label = config.label?.trim() || config.baseUrl;
        const timed = yield* textGeneratorsOpt.value
          .listModels({ id })
          .pipe(Effect.result, Effect.timeoutOption(CATALOG_PROBE_TIMEOUT));
        if (Option.isNone(timed)) {
          const detail = `Couldn't reach ${label}. Check the base URL and your connection.`;
          unreachableIds.add(id);
          errorsById.set(id, detail);
          markTextGeneratorUnhealthy(id, detail);
          return null;
        }
        if (timed.value._tag === "Failure") {
          const detail = timed.value.failure.detail.trim() || `Couldn't reach ${label}.`;
          unreachableIds.add(id);
          errorsById.set(id, detail);
          markTextGeneratorUnhealthy(id, detail);
          return null;
        }
        clearTextGeneratorUnhealthy(id);
        return {
          id,
          config,
          models: timed.value.success.models,
        } satisfies AssistTextGeneratorCatalogEntry;
      }),
    { concurrency: 4 },
  );
  const catalogEntries: Array<AssistTextGeneratorCatalogEntry> = [];
  for (const entry of catalog) {
    if (entry !== null) catalogEntries.push(entry);
  }
  return {
    entries: catalogEntries,
    unreachableIds,
    errorsById,
  } satisfies LoadedTextGeneratorCatalog;
});

interface ResolvedAssistModelPlan {
  readonly selection: ModelSelection;
  readonly isExplicit: boolean;
  readonly settings: ServerSettingsValue;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly textGeneratorCatalog: ReadonlyArray<AssistTextGeneratorCatalogEntry> | undefined;
  readonly unreachableIds: ReadonlySet<ProviderInstanceId>;
  readonly errorsById: ReadonlyMap<ProviderInstanceId, string>;
}

const resolveAssistModelSelection = Effect.fn("EvieAssist.resolveModelSelection")(
  function* (input: {
    readonly projectId: ProjectId | null | undefined;
    readonly purpose: AssistModelPurpose;
    readonly explicitSelection: ModelSelection | null | undefined;
    readonly bypassCooldown?: boolean | undefined;
  }) {
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const providerRegistryOpt = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError((cause) => toAssistError(cause, "Could not read server model settings.")),
    );
    const providers = Option.isSome(providerRegistryOpt)
      ? yield* providerRegistryOpt.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    const explicitAvailable =
      input.explicitSelection != null &&
      isSelectionAvailableOnServer({
        selection: input.explicitSelection,
        settings,
        providers,
        projectId: input.projectId,
      });
    const loadedCatalog = explicitAvailable
      ? undefined
      : yield* loadEnabledTextGeneratorCatalog(settings, {
          bypassCooldown: input.bypassCooldown,
        });
    const unreachableIds = loadedCatalog?.unreachableIds ?? new Set<ProviderInstanceId>();
    const errorsById = loadedCatalog?.errorsById ?? new Map<ProviderInstanceId, string>();
    const selection = pickFastAssistModelSelection({
      settings,
      providers,
      textGeneratorCatalog: loadedCatalog?.entries,
      projectId: input.projectId,
      purpose: input.purpose,
      explicitSelection: input.explicitSelection,
      unreachableGeneratorIds: unreachableIds,
    });
    return {
      selection,
      isExplicit: explicitAvailable,
      settings,
      providers,
      textGeneratorCatalog: loadedCatalog?.entries,
      unreachableIds,
      errorsById,
    };
  },
);

const resolveWorkspaceRoot = Effect.fn("EvieAssist.resolveWorkspaceRoot")(function* (
  projectId: ProjectId | null | undefined,
  explicitRoot: string | null | undefined,
) {
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  const trimmedExplicit = explicitRoot?.trim();
  if (trimmedExplicit) {
    if (Option.isNone(fsOpt)) return trimmedExplicit;
    const exists = yield* fsOpt.value
      .exists(trimmedExplicit)
      .pipe(Effect.orElseSucceed(() => false));
    if (exists) return trimmedExplicit;
  }
  if (!projectId) return undefined;
  const projectsOpt = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
  if (Option.isNone(projectsOpt)) return undefined;
  const project = yield* projectsOpt.value
    .get(projectId)
    .pipe(Effect.orElseSucceed(() => Option.none()));
  if (Option.isNone(project)) return undefined;
  const root = project.value.workspaceRoot;
  if (Option.isNone(fsOpt)) return root;
  const exists = yield* fsOpt.value.exists(root).pipe(Effect.orElseSucceed(() => false));
  return exists ? root : undefined;
});

const readProjectRulesContext = Effect.fn("EvieAssist.readProjectRules")(function* (
  workspaceRoot: string,
) {
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  const pathOpt = yield* Effect.serviceOption(Path.Path);
  if (Option.isNone(fsOpt) || Option.isNone(pathOpt)) return undefined;
  const fs = fsOpt.value;
  const path = pathOpt.value;

  for (const fileName of RULE_FILES) {
    const filePath = path.join(workspaceRoot, fileName);
    const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) continue;
    const content = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
    const cleaned = redactSensitiveContext(content.trim());
    if (cleaned.length === 0) continue;
    return {
      fileName,
      content: truncateSafe(cleaned, MAX_RULE_CHARS),
    };
  }
  return undefined;
});

const readGitStatusContext = Effect.fn("EvieAssist.readGitStatus")(function* (
  workspaceRoot: string,
) {
  const gitOpt = yield* Effect.serviceOption(GitManager.GitManager);
  if (Option.isNone(gitOpt)) return undefined;
  const local = yield* gitOpt.value
    .localStatus({ cwd: workspaceRoot })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!local || !local.isRepo) return undefined;

  const lines: string[] = [];
  if (local.refName) lines.push(`Branch: ${local.refName}`);
  const changed = local.workingTree.files.slice(0, MAX_GIT_FILES);
  if (changed.length > 0) {
    lines.push("Changed files:");
    for (const file of changed) {
      lines.push(`- ${file.path} (+${file.insertions}/-${file.deletions})`);
    }
    if (local.workingTree.files.length > MAX_GIT_FILES) {
      lines.push(`- …and ${local.workingTree.files.length - MAX_GIT_FILES} more files`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : undefined;
});

const readRecentTurnsContext = Effect.fn("EvieAssist.readRecentTurns")(function* (
  threadId: ThreadId,
) {
  const threadsOpt = yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService);
  if (Option.isNone(threadsOpt)) return undefined;
  const records = yield* threadsOpt.value
    .getThreadRecords(threadId, ["messages", "runs"], { messageRoles: ["user", "assistant"] })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!records) return undefined;
  const completed = selectChronologicalConversationMessages({
    messages: records.messages,
    runs: records.runs,
  })
    .flatMap((message) => {
      const text =
        message.role === "assistant"
          ? assistantCitationsToPlainText(message.text).trim()
          : message.text.trim();
      return text.length > 0 ? [{ role: message.role, text }] : [];
    })
    .slice(-4);
  if (completed.length === 0) return undefined;

  const parts = completed.map((message) => {
    const role = message.role === "user" ? "User" : "Assistant";
    const text = truncateSafe(redactSensitiveContext(message.text), 650);
    return `${role}: ${text}`;
  });
  return truncateSafe(parts.join("\n\n"), MAX_RECENT_TURNS_CHARS);
});

const executeAssistGeneration = Effect.fn("EvieAssist.executeGeneration")(function* (input: {
  readonly prompt: string;
  readonly modelSelection: ModelSelection;
  readonly settings: ServerSettingsValue;
  readonly textGen: TextGeneration.TextGeneration["Service"];
  readonly fs: FileSystem.FileSystem;
}) {
  const isDirectTextGenerator =
    Object.hasOwn(input.settings.textGenerators ?? {}, input.modelSelection.instanceId) &&
    input.settings.textGenerators[input.modelSelection.instanceId]?.enabled === true;

  if (isDirectTextGenerator) {
    // Direct HTTP text generators never inspect cwd, so skip temp-dir allocation on disk.
    const result = yield* input.textGen
      .generateTranscriptionPostProcessing({
        cwd: ".",
        prompt: input.prompt,
        modelSelection: input.modelSelection,
      })
      .pipe(
        Effect.mapError((cause) => toAssistError(cause, "Text generation request failed.")),
        Effect.result,
      );
    if (result._tag === "Success") {
      clearTextGeneratorUnhealthy(input.modelSelection.instanceId);
      return result.success;
    }
    if (shouldCooldownGeneratorFailure(result.failure.message)) {
      markTextGeneratorUnhealthy(input.modelSelection.instanceId, result.failure.message);
    }
    return yield* result.failure;
  }

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const cwd = yield* input.fs.makeTempDirectoryScoped({ prefix: "evie-assist-" });
      return yield* input.textGen.generateTranscriptionPostProcessing({
        cwd,
        prompt: input.prompt,
        modelSelection: input.modelSelection,
      });
    }),
  ).pipe(Effect.mapError((cause) => toAssistError(cause, "Text generation request failed.")));
});

const runTextGenerationPrompt = Effect.fn("EvieAssist.runTextGenerationPrompt")(function* (input: {
  readonly prompt: string;
  readonly projectId: ProjectId | null | undefined;
  readonly purpose: AssistModelPurpose;
  readonly explicitSelection: ModelSelection | null | undefined;
  readonly preResolvedPlan?: ResolvedAssistModelPlan | undefined;
  /** Interactive paths (enhancePrompt) race a fast fallback after a 2s head-start. */
  readonly enableHeadStart?: boolean | undefined;
}) {
  const textGenOpt = yield* Effect.serviceOption(TextGeneration.TextGeneration);
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  if (Option.isNone(textGenOpt) || Option.isNone(fsOpt)) {
    return yield* new EvieAssistError({
      message: "Text generation is not available in this server runtime.",
      code: "unavailable",
    });
  }
  const plan =
    input.preResolvedPlan ??
    (yield* resolveAssistModelSelection({
      projectId: input.projectId,
      purpose: input.purpose,
      explicitSelection: input.explicitSelection,
    }));

  // Avoid a second full connect timeout when the catalog probe just confirmed this only remaining
  // generator is unreachable and no fallback provider is available.
  if (!plan.isExplicit && plan.unreachableIds.has(plan.selection.instanceId)) {
    const knownError = plan.errorsById.get(plan.selection.instanceId);
    if (knownError) {
      return yield* new EvieAssistError({
        message: knownError,
        code: "text_generation_failed",
      });
    }
  }

  const primarySelection = applyLowAssistReasoning({
    selection: plan.selection,
    providers: plan.providers,
    purpose: input.purpose,
  });

  const resolveFallbackSelection = () => {
    if (plan.isExplicit) return null;
    const failedIds = new Set<ProviderInstanceId>([
      ...plan.unreachableIds,
      plan.selection.instanceId,
    ]);
    const candidate = pickFastAssistModelSelection({
      settings: plan.settings,
      providers: plan.providers,
      textGeneratorCatalog: plan.textGeneratorCatalog,
      projectId: input.projectId,
      purpose: input.purpose,
      explicitSelection: null,
      unreachableGeneratorIds: failedIds,
    });
    if (failedIds.has(candidate.instanceId)) return null;
    return applyLowAssistReasoning({
      selection: candidate,
      providers: plan.providers,
      purpose: input.purpose,
    });
  };

  if (input.enableHeadStart === true && !plan.isExplicit) {
    const fallbackSelection = resolveFallbackSelection();
    if (fallbackSelection !== null) {
      const primaryFailed = yield* Deferred.make<void>();
      const primaryEffect = executeAssistGeneration({
        prompt: input.prompt,
        modelSelection: primarySelection,
        settings: plan.settings,
        textGen: textGenOpt.value,
        fs: fsOpt.value,
      }).pipe(
        Effect.tapError(() => Deferred.succeed(primaryFailed, undefined).pipe(Effect.ignore)),
      );
      const headStartFallback = Effect.race(
        Effect.sleep(ENHANCE_HEAD_START_DELAY),
        Deferred.await(primaryFailed),
      ).pipe(
        Effect.andThen(
          executeAssistGeneration({
            prompt: input.prompt,
            modelSelection: fallbackSelection,
            settings: plan.settings,
            textGen: textGenOpt.value,
            fs: fsOpt.value,
          }),
        ),
      );
      const raced = yield* Effect.race(primaryEffect, headStartFallback).pipe(Effect.result);
      if (raced._tag === "Success") {
        return raced.success;
      }
      return yield* raced.failure;
    }
  }

  const primaryOutcome = yield* executeAssistGeneration({
    prompt: input.prompt,
    modelSelection: primarySelection,
    settings: plan.settings,
    textGen: textGenOpt.value,
    fs: fsOpt.value,
  }).pipe(Effect.result);

  if (primaryOutcome._tag === "Success") {
    return primaryOutcome.success;
  }

  // In automatic mode, seamlessly fall back to the next healthy generator or ready CLI provider
  // when the primary model fails at runtime (e.g. outage, quota, or proxy disconnect).
  const fallbackSelection = resolveFallbackSelection();
  if (fallbackSelection !== null) {
    const fallbackOutcome = yield* executeAssistGeneration({
      prompt: input.prompt,
      modelSelection: fallbackSelection,
      settings: plan.settings,
      textGen: textGenOpt.value,
      fs: fsOpt.value,
    }).pipe(Effect.result);
    if (fallbackOutcome._tag === "Success") {
      return fallbackOutcome.success;
    }
  }

  return yield* primaryOutcome.failure;
});

export const enhancePrompt = Effect.fn("EvieAssist.enhancePrompt")(function* (
  input: EvieEnhancePromptInput,
) {
  const draft = truncateSafe(input.draft.trim(), MAX_DRAFT_INPUT_CHARS);
  if (draft.length === 0) {
    return yield* new EvieAssistError({
      message: "Draft prompt is empty.",
      code: "empty_draft",
    });
  }

  const workspaceRoot = yield* resolveWorkspaceRoot(input.projectId, input.workspaceRoot);

  // Gather optional context and resolve the target model concurrently with a tight ceiling so
  // large Git repos never stall interactive prompt enhancement.
  const [projectRules, gitSummary, recentTurns, preResolvedPlan] = yield* Effect.all(
    [
      input.includeProjectRules !== false && workspaceRoot
        ? readProjectRulesContext(workspaceRoot).pipe(
            Effect.timeoutOption(CONTEXT_GATHER_TIMEOUT),
            Effect.map(Option.getOrUndefined),
          )
        : Effect.undefined,
      input.includeGitStatus !== false && workspaceRoot
        ? readGitStatusContext(workspaceRoot).pipe(
            Effect.timeoutOption(CONTEXT_GATHER_TIMEOUT),
            Effect.map(Option.getOrUndefined),
          )
        : Effect.undefined,
      input.includeRecentTurns !== false && input.threadId
        ? readRecentTurnsContext(input.threadId).pipe(
            Effect.timeoutOption(CONTEXT_GATHER_TIMEOUT),
            Effect.map(Option.getOrUndefined),
          )
        : Effect.undefined,
      resolveAssistModelSelection({
        projectId: input.projectId,
        purpose: "enhance",
        explicitSelection: input.modelSelection,
      }),
    ],
    { concurrency: "unbounded" },
  );

  const contextTags: string[] = [];
  if (projectRules) contextTags.push(projectRules.fileName);
  if (gitSummary) contextTags.push("git");
  if (recentTurns) contextTags.push("history");

  const prompt = buildEviePromptEnhancePrompt(draft, {
    projectRules,
    gitSummary,
    recentTurns,
    customPreference: input.customPreference,
    targetLocale: input.targetLocale,
  });

  const generated = yield* runTextGenerationPrompt({
    prompt,
    projectId: input.projectId,
    purpose: "enhance",
    explicitSelection: input.modelSelection,
    preResolvedPlan,
    enableHeadStart: true,
  });
  const enhanced = sanitizeEvieGeneratedText(generated.transcription, "enhance");
  return {
    enhanced: enhanced.length > 0 ? enhanced : draft,
    contextTags,
  };
});

export const translateText = Effect.fn("EvieAssist.translateText")(function* (
  input: EvieTranslateInput,
) {
  const sourceText = truncateSafe(input.text.trim(), MAX_TRANSLATE_INPUT_CHARS);
  if (!needsTranslationForLocale(sourceText, input.targetLocale)) {
    return { translated: sourceText };
  }

  const cacheKey = hashTranslationKey({
    kind: input.kind,
    targetLocale: input.targetLocale,
    text: sourceText,
  });
  const cached = serverTranslationCache.get(cacheKey);
  if (cached !== undefined) {
    return { translated: cached };
  }

  const pending = serverTranslationCache.getInFlight(cacheKey);
  if (pending !== undefined) {
    const translated = yield* Deferred.await(pending);
    return { translated };
  }

  const deferred = yield* Deferred.make<string, EvieAssistError>();
  serverTranslationCache.setInFlight(cacheKey, deferred);

  let settled = false;
  return yield* runTextGenerationPrompt({
    prompt: buildEvieTranslationPrompt({
      kind: input.kind,
      text: sourceText,
      targetLocale: input.targetLocale,
    }),
    projectId: input.projectId,
    purpose: "translate",
    explicitSelection: input.modelSelection,
  }).pipe(
    Effect.map((generated) => {
      const cleaned = sanitizeEvieGeneratedText(generated.transcription, input.kind);
      return cleaned.length > 0 ? cleaned : sourceText;
    }),
    Effect.onExit((exit) =>
      Effect.gen(function* () {
        settled = true;
        serverTranslationCache.deleteInFlight(cacheKey);
        if (Exit.isSuccess(exit)) {
          serverTranslationCache.set(cacheKey, exit.value);
          yield* Deferred.succeed(deferred, exit.value).pipe(Effect.ignore);
          return;
        }
        const error = toAssistError(Cause.squash(exit.cause), "Translation failed.");
        yield* Deferred.fail(deferred, error).pipe(Effect.ignore);
      }),
    ),
    Effect.ensuring(
      Effect.suspend(() => {
        if (settled) return Effect.void;
        serverTranslationCache.deleteInFlight(cacheKey);
        return Deferred.fail(
          deferred,
          new EvieAssistError({ message: "Translation cancelled.", code: "cancelled" }),
        ).pipe(Effect.ignore);
      }),
    ),
    Effect.map((translated) => ({ translated })),
  );
});

const runBenchmarkProbe = Effect.fn("EvieAssist.runBenchmarkProbe")(function* (input: {
  readonly projectId: ProjectId | null | undefined;
  readonly purpose: AssistModelPurpose;
  readonly explicitSelection: ModelSelection | null | undefined;
  readonly prompt: string;
}) {
  const textGenOpt = yield* Effect.serviceOption(TextGeneration.TextGeneration);
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  const plan = yield* resolveAssistModelSelection({
    projectId: input.projectId,
    purpose: input.purpose,
    explicitSelection: input.explicitSelection,
    bypassCooldown: true,
  });
  const modelSelection = plan.selection;
  if (Option.isNone(textGenOpt) || Option.isNone(fsOpt)) {
    return {
      instanceId: modelSelection.instanceId,
      model: modelSelection.model,
      durationMs: 0,
      ok: false,
      error: "Text generation is not available in this server runtime.",
    } satisfies EvieAssistBenchmarkProbe;
  }
  const startedAt = performance.now();
  const outcome = yield* executeAssistGeneration({
    prompt: input.prompt,
    modelSelection,
    settings: plan.settings,
    textGen: textGenOpt.value,
    fs: fsOpt.value,
  }).pipe(Effect.result);
  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
  if (outcome._tag === "Success") {
    return {
      instanceId: modelSelection.instanceId,
      model: modelSelection.model,
      durationMs,
      ok: true,
    } satisfies EvieAssistBenchmarkProbe;
  }
  return {
    instanceId: modelSelection.instanceId,
    model: modelSelection.model,
    durationMs,
    ok: false,
    error: outcome.failure.message,
  } satisfies EvieAssistBenchmarkProbe;
});

export const benchmarkAssistModels = Effect.fn("EvieAssist.benchmark")(function* (
  input: EvieAssistBenchmarkInput,
) {
  const targetLocale = input.targetLocale?.trim() || "zh";
  const translate = yield* runBenchmarkProbe({
    projectId: input.projectId,
    purpose: "translate",
    explicitSelection: input.translateModelSelection,
    prompt: buildEvieTranslationPrompt({
      kind: "step",
      text: "Checking composer glow alignment in SidebarThreadRow.tsx.",
      targetLocale,
    }),
  });
  const enhance = yield* runBenchmarkProbe({
    projectId: input.projectId,
    purpose: "enhance",
    explicitSelection: input.enhanceModelSelection,
    prompt: buildEviePromptEnhancePrompt("帮我优化一下侧边栏样式别太吵", {
      targetLocale,
    }),
  });
  return { enhance, translate } satisfies EvieAssistBenchmarkResult;
});

export const triageThread = Effect.fn("EvieAssist.triageThread")(function* (
  input: EvieTriageInput,
) {
  const sanitizedInput: EvieTriageInput = {
    ...input,
    threadTitle: truncateSafe(redactSensitiveContext(input.threadTitle.trim()), 200),
    ...(input.projectTitle
      ? { projectTitle: truncateSafe(redactSensitiveContext(input.projectTitle.trim()), 120) }
      : {}),
    ...(input.providerLabel ? { providerLabel: truncateSafe(input.providerLabel.trim(), 60) } : {}),
    ...(input.activitySummary
      ? { activitySummary: truncateSafe(redactSensitiveContext(input.activitySummary.trim()), 320) }
      : {}),
    ...(input.latestAssistantExcerpt
      ? {
          latestAssistantExcerpt: truncateSafe(
            redactSensitiveContext(input.latestAssistantExcerpt.trim()),
            900,
          ),
        }
      : {}),
    ...(input.diffSummary
      ? { diffSummary: truncateSafe(redactSensitiveContext(input.diffSummary.trim()), 300) }
      : {}),
    ...(input.learnedRules
      ? {
          learnedRules: input.learnedRules
            .map((rule) => truncateSafe(redactSensitiveContext(rule.trim()), 160))
            .filter(Boolean)
            .slice(0, 12),
        }
      : {}),
    ...(input.recentCorrections
      ? {
          recentCorrections: input.recentCorrections
            .map((entry) => truncateSafe(redactSensitiveContext(entry.trim()), 160))
            .filter(Boolean)
            .slice(0, 10),
        }
      : {}),
  };

  const cacheKey = hashTriageKey(sanitizedInput);
  const cached = serverTriageCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const pending = serverTriageCache.getInFlight(cacheKey);
  if (pending !== undefined) {
    return yield* Deferred.await(pending);
  }

  const deferred = yield* Deferred.make<EvieTriageResult, EvieAssistError>();
  serverTriageCache.setInFlight(cacheKey, deferred);

  const fallbackPriority = defaultFallbackTriagePriority(sanitizedInput.urgency);
  let settled = false;

  return yield* runTextGenerationPrompt({
    prompt: buildEvieTriagePrompt(sanitizedInput),
    projectId: sanitizedInput.projectId,
    purpose: "translate",
    explicitSelection: sanitizedInput.modelSelection,
  }).pipe(
    Effect.map((generated) => parseEvieTriageResponse(generated.transcription, fallbackPriority)),
    Effect.onExit((exit) =>
      Effect.gen(function* () {
        settled = true;
        serverTriageCache.deleteInFlight(cacheKey);
        if (Exit.isSuccess(exit)) {
          serverTriageCache.set(cacheKey, exit.value);
          yield* Deferred.succeed(deferred, exit.value).pipe(Effect.ignore);
          return;
        }
        const error = toAssistError(Cause.squash(exit.cause), "Triage scoring failed.");
        yield* Deferred.fail(deferred, error).pipe(Effect.ignore);
      }),
    ),
    Effect.ensuring(
      Effect.suspend(() => {
        if (settled) return Effect.void;
        serverTriageCache.deleteInFlight(cacheKey);
        return Deferred.fail(
          deferred,
          new EvieAssistError({ message: "Triage scoring cancelled.", code: "cancelled" }),
        ).pipe(Effect.ignore);
      }),
    ),
  );
});

export const extractThreadTodos = Effect.fn("EvieAssist.extractThreadTodos")(function* (
  input: EvieExtractThreadTodosInput,
) {
  const threadsOpt = yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService);
  if (Option.isNone(threadsOpt)) {
    return { todos: [], rejectedUnverifiedCount: 0 } satisfies EvieExtractThreadTodosResult;
  }
  const records = yield* threadsOpt.value
    .getThreadRecords(input.threadId, ["messages", "runs"], {
      messageRoles: ["user", "assistant"],
    })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!records) {
    return { todos: [], rejectedUnverifiedCount: 0 } satisfies EvieExtractThreadTodosResult;
  }

  const chronological = selectChronologicalConversationMessages({
    messages: records.messages,
    runs: records.runs,
  })
    .flatMap((message) => {
      const text =
        message.role === "assistant"
          ? assistantCitationsToPlainText(message.text).trim()
          : message.text.trim();
      return text.length > 0
        ? [
            {
              id: message.id,
              role: message.role as "user" | "assistant",
              text: truncateSafe(redactSensitiveContext(text), 900),
            },
          ]
        : [];
    })
    .slice(-14);

  const userMessages = chronological
    .filter((entry) => entry.role === "user")
    .map((entry) => ({ id: entry.id, text: entry.text }));
  if (userMessages.length === 0) {
    return { todos: [], rejectedUnverifiedCount: 0 } satisfies EvieExtractThreadTodosResult;
  }

  const generated = yield* runTextGenerationPrompt({
    prompt: buildEvieTodoExtractPrompt({
      messages: chronological,
      targetLocale: input.targetLocale?.trim() || "zh",
    }),
    projectId: input.projectId,
    purpose: "translate",
    explicitSelection: input.modelSelection,
  });

  return parseEvieTodoExtractResponse({
    raw: generated.transcription,
    userMessages,
    threadId: input.threadId,
  }) satisfies EvieExtractThreadTodosResult;
});

export const recapThread = Effect.fn("EvieAssist.recapThread")(function* (
  input: EvieThreadRecapInput,
) {
  const nowIso = DateTime.formatIso(yield* DateTime.now);
  const threadsOpt = yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService);
  if (Option.isNone(threadsOpt)) {
    return {
      summary: "",
      bullets: [],
      anchorMessageId: null,
      generatedAt: nowIso,
      cached: false,
    } satisfies EvieThreadRecapResult;
  }
  const records = yield* threadsOpt.value
    .getThreadRecords(input.threadId, ["messages", "runs"], {
      messageRoles: ["user", "assistant"],
    })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!records) {
    return {
      summary: "",
      bullets: [],
      anchorMessageId: null,
      generatedAt: nowIso,
      cached: false,
    } satisfies EvieThreadRecapResult;
  }

  const allChronological = selectChronologicalConversationMessages({
    messages: records.messages,
    runs: records.runs,
  }).flatMap((message) => {
    const text =
      message.role === "assistant"
        ? assistantCitationsToPlainText(message.text).trim()
        : message.text.trim();
    return text.length > 0
      ? [
          {
            id: message.id,
            role: message.role as "user" | "assistant",
            text: truncateSafe(redactSensitiveContext(text), 700),
          },
        ]
      : [];
  });
  // Keep the opening user goal alongside the latest turns so summaries of long completed threads
  // preserve both what was originally asked and the final outcome.
  const chronological =
    allChronological.length > 10
      ? [allChronological[0]!, ...allChronological.slice(-9)]
      : allChronological;

  if (chronological.length === 0) {
    return {
      summary: "",
      bullets: [],
      anchorMessageId: null,
      generatedAt: nowIso,
      cached: false,
    } satisfies EvieThreadRecapResult;
  }

  const anchorMessageId = chronological[chronological.length - 1]?.id ?? null;
  const cacheKey = `${input.threadId}:${(input.targetLocale ?? "zh").toLowerCase()}`;
  const nowMs = yield* Clock.currentTimeMillis;
  const cached = threadRecapCache.get(cacheKey);
  if (cached && cached.anchorMessageId === anchorMessageId && nowMs < cached.expiresAtMs) {
    return { ...cached.result, cached: true } satisfies EvieThreadRecapResult;
  }

  const generated = yield* runTextGenerationPrompt({
    prompt: buildEvieThreadRecapPrompt({
      messages: chronological,
      targetLocale: input.targetLocale?.trim() || "zh",
    }),
    projectId: input.projectId,
    purpose: "translate",
    explicitSelection: input.modelSelection,
  });
  const parsed = parseEvieThreadRecapResponse(generated.transcription);
  const result: EvieThreadRecapResult = {
    summary: parsed.summary,
    bullets: parsed.bullets,
    anchorMessageId,
    generatedAt: nowIso,
    cached: false,
  };
  threadRecapCache.set(cacheKey, {
    expiresAtMs: nowMs + THREAD_RECAP_COOLDOWN_MS,
    anchorMessageId,
    result,
  });
  if (threadRecapCache.size > 128) {
    const oldest = threadRecapCache.keys().next().value;
    if (oldest !== undefined) threadRecapCache.delete(oldest);
  }
  return result;
});

export const analyzeSmartCapsule = Effect.fn("EvieAssist.analyzeSmartCapsule")(function* (
  input: EvieSmartCapsuleInput,
) {
  const targetLocale = input.targetLocale?.trim() || "zh";
  const sanitizedCandidates = input.candidates.slice(0, 10).map((candidate) => ({
    id: candidate.id.trim().slice(0, 32),
    kind: candidate.kind,
    label: truncateSafe(redactSensitiveContext(candidate.label.trim()), 80),
    target: truncateSafe(redactSensitiveContext(candidate.target.trim()), 260),
  }));
  const sanitizedAssistantText = truncateSafe(
    redactSensitiveContext(input.assistantText.trim()),
    2_200,
  );
  const sanitizedUserPrompt = input.userPrompt?.trim()
    ? truncateSafe(redactSensitiveContext(input.userPrompt.trim()), 500)
    : undefined;
  const latestRunFailed = input.latestRunFailed === true;

  const cacheKey = hashSmartCapsuleKey({
    sourceId: input.sourceId.trim(),
    userPrompt: sanitizedUserPrompt,
    assistantText: sanitizedAssistantText,
    candidates: sanitizedCandidates,
    latestRunFailed,
    targetLocale,
  });

  const cached = serverSmartCapsuleCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const pending = serverSmartCapsuleCache.getInFlight(cacheKey);
  if (pending !== undefined) {
    return yield* Deferred.await(pending);
  }

  const deferred = yield* Deferred.make<EvieSmartCapsuleResult, EvieAssistError>();
  serverSmartCapsuleCache.setInFlight(cacheKey, deferred);

  const validCandidateIds = new Set(sanitizedCandidates.map((candidate) => candidate.id));
  let settled = false;

  return yield* runTextGenerationPrompt({
    prompt: buildEvieSmartCapsulePrompt({
      userPrompt: sanitizedUserPrompt,
      assistantText: sanitizedAssistantText,
      candidates: sanitizedCandidates,
      latestRunFailed,
      targetLocale,
    }),
    projectId: input.projectId,
    purpose: "translate",
    explicitSelection: input.modelSelection,
  }).pipe(
    Effect.map((generated) =>
      parseEvieSmartCapsuleResponse(generated.transcription, validCandidateIds),
    ),
    Effect.onExit((exit) =>
      Effect.gen(function* () {
        settled = true;
        serverSmartCapsuleCache.deleteInFlight(cacheKey);
        if (Exit.isSuccess(exit)) {
          serverSmartCapsuleCache.set(cacheKey, exit.value);
          yield* Deferred.succeed(deferred, exit.value).pipe(Effect.ignore);
          return;
        }
        const error = toAssistError(Cause.squash(exit.cause), "Smart capsule analysis failed.");
        yield* Deferred.fail(deferred, error).pipe(Effect.ignore);
      }),
    ),
    Effect.ensuring(
      Effect.suspend(() => {
        if (settled) return Effect.void;
        serverSmartCapsuleCache.deleteInFlight(cacheKey);
        return Deferred.fail(
          deferred,
          new EvieAssistError({
            message: "Smart capsule analysis cancelled.",
            code: "cancelled",
          }),
        ).pipe(Effect.ignore);
      }),
    ),
  );
});

const EVIE_ASSIST_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "evie-assist-rpc-v1",
  ownerId: EVIE_ASSIST_FEATURE_ID,
  version: 1,
  namespace: EVIE_ASSIST_RPC_NAMESPACE,
  group: EvieAssistRpcGroup,
  requiredScopes: {
    [EVIE_ASSIST_RPC_METHODS.enhancePrompt]: AuthOrchestrationOperateScope,
    [EVIE_ASSIST_RPC_METHODS.translate]: AuthOrchestrationReadScope,
    [EVIE_ASSIST_RPC_METHODS.benchmark]: AuthOrchestrationReadScope,
    [EVIE_ASSIST_RPC_METHODS.triage]: AuthOrchestrationReadScope,
    [EVIE_ASSIST_RPC_METHODS.threadResources]: AuthOrchestrationReadScope,
    [EVIE_ASSIST_RPC_METHODS.extractThreadTodos]: AuthOrchestrationReadScope,
    [EVIE_ASSIST_RPC_METHODS.recapThread]: AuthOrchestrationReadScope,
    [EVIE_ASSIST_RPC_METHODS.smartCapsule]: AuthOrchestrationReadScope,
  },
  handlers: () =>
    EvieAssistRpcGroup.toLayer({
      [EVIE_ASSIST_RPC_METHODS.enhancePrompt]: (payload) => enhancePrompt(payload),
      [EVIE_ASSIST_RPC_METHODS.translate]: (payload) => translateText(payload),
      [EVIE_ASSIST_RPC_METHODS.benchmark]: (payload) => benchmarkAssistModels(payload),
      [EVIE_ASSIST_RPC_METHODS.triage]: (payload) => triageThread(payload),
      [EVIE_ASSIST_RPC_METHODS.threadResources]: (payload) => getThreadResources(payload.threadId),
      [EVIE_ASSIST_RPC_METHODS.extractThreadTodos]: (payload) => extractThreadTodos(payload),
      [EVIE_ASSIST_RPC_METHODS.recapThread]: (payload) => recapThread(payload),
      [EVIE_ASSIST_RPC_METHODS.smartCapsule]: (payload) => analyzeSmartCapsule(payload),
    }),
});

export const EVIE_ASSIST_SERVER_FEATURE = defineExperimentalServerFeature({
  id: EVIE_ASSIST_FEATURE_ID,
  version: 1,
  rpc: [EVIE_ASSIST_RPC_CONTRIBUTION],
});
