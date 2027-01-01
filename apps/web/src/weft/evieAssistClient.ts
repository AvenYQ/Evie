import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  EVIE_ASSIST_RPC_METHODS,
  type EvieAssistBenchmarkInput,
  type EvieAssistBenchmarkResult,
  EvieAssistRpcGroup,
  type EvieEnhancePromptInput,
  type EvieEnhancePromptResult,
  type EvieExtractThreadTodosInput,
  type EvieExtractThreadTodosResult,
  type EvieSmartCapsuleInput,
  type EvieSmartCapsuleResult,
  type EvieThreadRecapInput,
  type EvieThreadRecapResult,
  type EvieThreadResourcesInput,
  type EvieThreadResourcesResult,
  type EvieTranslateInput,
  type EvieTranslateResult,
  type EvieTriageInput,
  type EvieTriageResult,
  needsTranslationForLocale,
} from "@t3tools/shared/evieAssistContracts";
import { useSyncExternalStore } from "react";

import { requestExperimentalFeatureRpc } from "../product/FeatureRpc";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  readEnvironment,
  readEnvironmentProviders,
  readPrimaryEnvironmentId,
} from "../state/environments";
import { serverEnvironment } from "../state/server";
import { isAssistModelSelectionAvailableInEnvironment } from "./evieAssistConfig";

const CACHE_STORAGE_KEY = "evie.assist.translation-cache.v1";
const MAX_CACHE_ENTRIES = 300;
const MAX_CACHE_SERIALIZED_CHARS = 160_000;

export interface EvieAssistTransport {
  readonly enhancePrompt: (
    environmentId: EnvironmentId,
    input: EvieEnhancePromptInput,
  ) => Promise<EvieEnhancePromptResult>;
  readonly translate: (
    environmentId: EnvironmentId,
    input: EvieTranslateInput,
  ) => Promise<EvieTranslateResult>;
  readonly benchmark?: (
    environmentId: EnvironmentId,
    input: EvieAssistBenchmarkInput,
  ) => Promise<EvieAssistBenchmarkResult>;
  readonly triage?: (
    environmentId: EnvironmentId,
    input: EvieTriageInput,
  ) => Promise<EvieTriageResult>;
  readonly threadResources?: (
    environmentId: EnvironmentId,
    input: EvieThreadResourcesInput,
  ) => Promise<EvieThreadResourcesResult>;
  readonly extractThreadTodos?: (
    environmentId: EnvironmentId,
    input: EvieExtractThreadTodosInput,
  ) => Promise<EvieExtractThreadTodosResult>;
  readonly recapThread?: (
    environmentId: EnvironmentId,
    input: EvieThreadRecapInput,
  ) => Promise<EvieThreadRecapResult>;
  readonly smartCapsule?: (
    environmentId: EnvironmentId,
    input: EvieSmartCapsuleInput,
  ) => Promise<EvieSmartCapsuleResult>;
}

const defaultTransport: EvieAssistTransport = {
  enhancePrompt: (environmentId, input) =>
    requestExperimentalFeatureRpc(
      environmentId,
      EvieAssistRpcGroup,
      (client) => client[EVIE_ASSIST_RPC_METHODS.enhancePrompt](input),
      { method: EVIE_ASSIST_RPC_METHODS.enhancePrompt, input },
    ),
  translate: (environmentId, input) =>
    requestExperimentalFeatureRpc(
      environmentId,
      EvieAssistRpcGroup,
      (client) => client[EVIE_ASSIST_RPC_METHODS.translate](input),
      { method: EVIE_ASSIST_RPC_METHODS.translate, input },
    ),
  benchmark: (environmentId, input) =>
    requestExperimentalFeatureRpc(
      environmentId,
      EvieAssistRpcGroup,
      (client) => client[EVIE_ASSIST_RPC_METHODS.benchmark](input),
      { method: EVIE_ASSIST_RPC_METHODS.benchmark, input },
    ),
  triage: (environmentId, input) =>
    requestExperimentalFeatureRpc(
      environmentId,
      EvieAssistRpcGroup,
      (client) => client[EVIE_ASSIST_RPC_METHODS.triage](input),
      { method: EVIE_ASSIST_RPC_METHODS.triage, input },
    ),
  threadResources: (environmentId, input) =>
    requestExperimentalFeatureRpc(
      environmentId,
      EvieAssistRpcGroup,
      (client) => client[EVIE_ASSIST_RPC_METHODS.threadResources](input),
      { method: EVIE_ASSIST_RPC_METHODS.threadResources, input },
    ),
  extractThreadTodos: (environmentId, input) =>
    requestExperimentalFeatureRpc(
      environmentId,
      EvieAssistRpcGroup,
      (client) => client[EVIE_ASSIST_RPC_METHODS.extractThreadTodos](input),
      { method: EVIE_ASSIST_RPC_METHODS.extractThreadTodos, input },
    ),
  recapThread: (environmentId, input) =>
    requestExperimentalFeatureRpc(
      environmentId,
      EvieAssistRpcGroup,
      (client) => client[EVIE_ASSIST_RPC_METHODS.recapThread](input),
      { method: EVIE_ASSIST_RPC_METHODS.recapThread, input },
    ),
  smartCapsule: (environmentId, input) =>
    requestExperimentalFeatureRpc(
      environmentId,
      EvieAssistRpcGroup,
      (client) => client[EVIE_ASSIST_RPC_METHODS.smartCapsule](input),
      { method: EVIE_ASSIST_RPC_METHODS.smartCapsule, input },
    ),
};

let activeTransport: EvieAssistTransport = defaultTransport;

/** Test-only transport seam for deterministic browser tests without a live LLM. */
export function setEvieAssistTransportForTest(transport: EvieAssistTransport | null): void {
  activeTransport = transport ?? defaultTransport;
}

function fnv1aHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `${text.length.toString(36)}:${hash.toString(36)}`;
}

function cacheKeyFor(input: Pick<EvieTranslateInput, "kind" | "targetLocale" | "text">): string {
  return `${input.kind}:${input.targetLocale.toLowerCase()}:${fnv1aHash(input.text.trim())}`;
}

let cacheMap: Map<string, string> | null = null;
const inFlightTranslations = new Map<string, Promise<string>>();
const cacheListeners = new Set<() => void>();

function emitCacheChange(): void {
  for (const listener of cacheListeners) listener();
}

function loadCacheMap(): Map<string, string> {
  if (cacheMap) return cacheMap;
  const map = new Map<string, string>();
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(CACHE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (
              Array.isArray(entry) &&
              entry.length === 2 &&
              typeof entry[0] === "string" &&
              typeof entry[1] === "string"
            ) {
              map.set(entry[0], entry[1]);
            }
          }
        }
      }
    } catch {
      // Ignore malformed storage entries.
    }
  }
  cacheMap = map;
  return map;
}

function persistCacheMap(map: Map<string, string>): void {
  while (map.size > MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  if (typeof window === "undefined") return;
  try {
    let entries = [...map.entries()];
    let serialized = JSON.stringify(entries);
    while (serialized.length > MAX_CACHE_SERIALIZED_CHARS && entries.length > 1) {
      const drop = Math.max(1, Math.floor(entries.length / 4));
      const dropped = entries.slice(0, drop);
      for (const [key] of dropped) map.delete(key);
      entries = entries.slice(drop);
      serialized = JSON.stringify(entries);
    }
    window.localStorage.setItem(CACHE_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota errors.
  }
}

export function getCachedEvieTranslation(
  input: Pick<EvieTranslateInput, "kind" | "targetLocale" | "text">,
): string | null {
  const trimmed = input.text.trim();
  if (!trimmed) return null;
  const map = loadCacheMap();
  const key = cacheKeyFor({ ...input, text: trimmed });
  const hit = map.get(key);
  if (hit === undefined) return null;
  map.delete(key);
  map.set(key, hit);
  return hit;
}

export function getEvieTranslationCacheCount(): number {
  return loadCacheMap().size;
}

export function clearEvieTranslationCache(): void {
  const map = loadCacheMap();
  map.clear();
  inFlightTranslations.clear();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(CACHE_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
  emitCacheChange();
}

function subscribeEvieTranslationCache(listener: () => void): () => void {
  cacheListeners.add(listener);
  return () => {
    cacheListeners.delete(listener);
  };
}

export function useEvieTranslationCacheCount(): number {
  return useSyncExternalStore(subscribeEvieTranslationCache, getEvieTranslationCacheCount, () => 0);
}

function sanitizeAssistModelSelectionForEnvironment(
  environmentId: EnvironmentId,
  selection: ModelSelection | null | undefined,
): ModelSelection | null | undefined {
  if (!selection) return selection;
  const serverSettings = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
  const providers = readEnvironmentProviders(environmentId);
  if (!serverSettings && !providers) return selection;
  return isAssistModelSelectionAvailableInEnvironment({
    selection,
    serverSettings,
    providers,
  })
    ? selection
    : null;
}

function hasEnabledTextGenerator(environmentId: EnvironmentId): boolean {
  const serverSettings = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
  if (!serverSettings) return false;
  return Object.values(serverSettings.textGenerators).some((config) => config.enabled);
}

/**
 * When a linked remote environment (e.g. a secondary Mac) has no direct HTTP Text Generator
 * configured and no dedicated override pinned, borrow the primary environment's fast direct
 * Text Generator (such as Google AI Studio Flash) instead of paying a 5-7s remote CLI cold start.
 */
function resolveFastAssistExecutionEnvironment(
  environmentId: EnvironmentId,
  pinnedSelection: ModelSelection | null | undefined,
): { readonly targetEnvironmentId: EnvironmentId; readonly borrowedPrimary: boolean } {
  if (pinnedSelection) {
    return { targetEnvironmentId: environmentId, borrowedPrimary: false };
  }
  const targetSettings = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
  if (!targetSettings || hasEnabledTextGenerator(environmentId)) {
    return { targetEnvironmentId: environmentId, borrowedPrimary: false };
  }
  const primaryId = readPrimaryEnvironmentId();
  if (!primaryId || primaryId === environmentId) {
    return { targetEnvironmentId: environmentId, borrowedPrimary: false };
  }
  const primaryEnv = readEnvironment(primaryId);
  if (primaryEnv?.connection.phase !== "connected" || !hasEnabledTextGenerator(primaryId)) {
    return { targetEnvironmentId: environmentId, borrowedPrimary: false };
  }
  return { targetEnvironmentId: primaryId, borrowedPrimary: true };
}

export async function requestPromptEnhancement(
  environmentId: EnvironmentId,
  input: EvieEnhancePromptInput,
): Promise<EvieEnhancePromptResult> {
  const sanitizedSelection = sanitizeAssistModelSelectionForEnvironment(
    environmentId,
    input.modelSelection,
  );
  const { targetEnvironmentId, borrowedPrimary } = resolveFastAssistExecutionEnvironment(
    environmentId,
    sanitizedSelection,
  );
  const { modelSelection: _ignored, projectId, threadId, ...rest } = input;
  const payload: EvieEnhancePromptInput = {
    ...rest,
    ...(borrowedPrimary ? {} : { projectId, threadId }),
    ...(sanitizedSelection ? { modelSelection: sanitizedSelection } : {}),
  };
  return activeTransport.enhancePrompt(targetEnvironmentId, payload);
}

export async function requestEvieAssistBenchmark(
  environmentId: EnvironmentId,
  input: EvieAssistBenchmarkInput,
): Promise<EvieAssistBenchmarkResult> {
  const runner = activeTransport.benchmark ?? defaultTransport.benchmark;
  if (!runner) {
    throw new Error("Benchmark transport is unavailable.");
  }
  const enhanceModelSelection =
    sanitizeAssistModelSelectionForEnvironment(environmentId, input.enhanceModelSelection) ?? null;
  const translateModelSelection =
    sanitizeAssistModelSelectionForEnvironment(environmentId, input.translateModelSelection) ??
    null;
  return runner(environmentId, {
    ...input,
    enhanceModelSelection,
    translateModelSelection,
  });
}

export async function requestEvieTranslation(
  environmentId: EnvironmentId,
  input: EvieTranslateInput,
): Promise<string> {
  const trimmed = input.text.trim();
  if (!needsTranslationForLocale(trimmed, input.targetLocale)) {
    return trimmed;
  }

  const key = cacheKeyFor({ ...input, text: trimmed });
  const cached = getCachedEvieTranslation({ ...input, text: trimmed });
  if (cached !== null) return cached;

  const existing = inFlightTranslations.get(key);
  if (existing) return existing;

  const sanitizedSelection = sanitizeAssistModelSelectionForEnvironment(
    environmentId,
    input.modelSelection,
  );
  const { targetEnvironmentId, borrowedPrimary } = resolveFastAssistExecutionEnvironment(
    environmentId,
    sanitizedSelection,
  );
  const { modelSelection: _ignored, projectId, ...rest } = input;
  const payload: EvieTranslateInput = {
    ...rest,
    text: trimmed,
    ...(borrowedPrimary ? {} : { projectId }),
    ...(sanitizedSelection ? { modelSelection: sanitizedSelection } : {}),
  };

  const promise = activeTransport
    .translate(targetEnvironmentId, payload)
    .then((result) => {
      const translated = result.translated.trim() || trimmed;
      const map = loadCacheMap();
      map.set(key, translated);
      persistCacheMap(map);
      emitCacheChange();
      return translated;
    })
    .finally(() => {
      inFlightTranslations.delete(key);
    });

  inFlightTranslations.set(key, promise);
  return promise;
}

/**
 * Returns true when a fast direct HTTP Text Generator (e.g. Google AI Studio Flash-Lite)
 * is ready on this environment or the connected primary environment, or a test transport
 * is explicitly mounted — allowing zero-CLI-overhead background triage scoring.
 */
export function hasFastDirectAssistGenerator(environmentId: EnvironmentId): boolean {
  if (activeTransport !== defaultTransport && activeTransport.triage !== undefined) {
    return true;
  }
  if (hasEnabledTextGenerator(environmentId)) return true;
  const primaryId = readPrimaryEnvironmentId();
  if (!primaryId || primaryId === environmentId) return false;
  const primaryEnv = readEnvironment(primaryId);
  return primaryEnv?.connection.phase === "connected" && hasEnabledTextGenerator(primaryId);
}

export async function requestEvieTriage(
  environmentId: EnvironmentId,
  input: EvieTriageInput,
): Promise<EvieTriageResult> {
  const runner = activeTransport.triage ?? defaultTransport.triage;
  if (!runner) {
    throw new Error("Triage transport is unavailable.");
  }
  let sanitizedSelection = sanitizeAssistModelSelectionForEnvironment(
    environmentId,
    input.modelSelection,
  );
  let targetEnvironmentId = environmentId;
  let borrowedPrimary = false;

  // When a dedicated triage model is pinned on the primary machine (e.g. a fast Text Generator
  // or provider configured on Mac mini), borrow primary execution for remote device threads.
  if (input.modelSelection && !sanitizedSelection) {
    const primaryId = readPrimaryEnvironmentId();
    if (primaryId && primaryId !== environmentId) {
      const primaryEnv = readEnvironment(primaryId);
      const primarySanitized =
        primaryEnv?.connection.phase === "connected"
          ? sanitizeAssistModelSelectionForEnvironment(primaryId, input.modelSelection)
          : null;
      if (primarySanitized) {
        sanitizedSelection = primarySanitized;
        targetEnvironmentId = primaryId;
        borrowedPrimary = true;
      }
    }
  }

  if (!borrowedPrimary) {
    const resolved = resolveFastAssistExecutionEnvironment(environmentId, sanitizedSelection);
    targetEnvironmentId = resolved.targetEnvironmentId;
    borrowedPrimary = resolved.borrowedPrimary;
  }

  const { modelSelection: _ignored, projectId, ...rest } = input;
  const payload: EvieTriageInput = {
    ...rest,
    ...(borrowedPrimary ? {} : { projectId }),
    ...(sanitizedSelection ? { modelSelection: sanitizedSelection } : {}),
  };
  return runner(targetEnvironmentId, payload);
}

export async function fetchThreadResources(
  environmentId: EnvironmentId,
  input: EvieThreadResourcesInput,
): Promise<EvieThreadResourcesResult> {
  const runner = activeTransport.threadResources ?? defaultTransport.threadResources;
  if (!runner) {
    throw new Error("Thread resources transport is unavailable.");
  }
  return runner(environmentId, input);
}

export async function extractThreadTodos(
  environmentId: EnvironmentId,
  input: EvieExtractThreadTodosInput,
): Promise<EvieExtractThreadTodosResult> {
  const runner = activeTransport.extractThreadTodos ?? defaultTransport.extractThreadTodos;
  if (!runner) {
    throw new Error("Todo extraction transport is unavailable.");
  }
  const sanitizedSelection = sanitizeAssistModelSelectionForEnvironment(
    environmentId,
    input.modelSelection,
  );
  const { modelSelection: _ignored, ...rest } = input;
  return runner(environmentId, {
    ...rest,
    ...(sanitizedSelection ? { modelSelection: sanitizedSelection } : {}),
  });
}

export async function fetchThreadRecap(
  environmentId: EnvironmentId,
  input: EvieThreadRecapInput,
): Promise<EvieThreadRecapResult> {
  const runner = activeTransport.recapThread ?? defaultTransport.recapThread;
  if (!runner) {
    throw new Error("Thread recap transport is unavailable.");
  }
  const sanitizedSelection = sanitizeAssistModelSelectionForEnvironment(
    environmentId,
    input.modelSelection,
  );
  const { modelSelection: _ignored, ...rest } = input;
  return runner(environmentId, {
    ...rest,
    ...(sanitizedSelection ? { modelSelection: sanitizedSelection } : {}),
  });
}

const MAX_SMART_CAPSULE_CACHE_ENTRIES = 128;
const smartCapsuleCache = new Map<string, EvieSmartCapsuleResult>();
const inFlightSmartCapsules = new Map<string, Promise<EvieSmartCapsuleResult>>();

function smartCapsuleCacheKey(sourceId: string, targetLocale: string): string {
  return `${sourceId}::${targetLocale.trim().toLowerCase() || "zh"}`;
}

export function clearEvieSmartCapsuleCacheForTest(): void {
  smartCapsuleCache.clear();
  inFlightSmartCapsules.clear();
}

export function getCachedEvieSmartCapsule(
  sourceId: string,
  targetLocale: string,
): EvieSmartCapsuleResult | null {
  const key = smartCapsuleCacheKey(sourceId, targetLocale);
  const hit = smartCapsuleCache.get(key);
  if (!hit) return null;
  smartCapsuleCache.delete(key);
  smartCapsuleCache.set(key, hit);
  return hit;
}

/**
 * Auto-smart trigger gate: returns true only when a direct HTTP fast Text Generator is enabled
 * on this environment (or the connected primary machine), or a test transport overrides
 * `smartCapsule` — avoiding silent CLI cold starts or main-subscription burn on every turn.
 */
export function hasFastDirectSmartCapsuleGenerator(environmentId: EnvironmentId): boolean {
  if (activeTransport !== defaultTransport && activeTransport.smartCapsule !== undefined) {
    return true;
  }
  if (hasEnabledTextGenerator(environmentId)) return true;
  const primaryId = readPrimaryEnvironmentId();
  if (!primaryId || primaryId === environmentId) return false;
  const primaryEnv = readEnvironment(primaryId);
  return primaryEnv?.connection.phase === "connected" && hasEnabledTextGenerator(primaryId);
}

export async function requestEvieSmartCapsule(
  environmentId: EnvironmentId,
  input: EvieSmartCapsuleInput,
): Promise<EvieSmartCapsuleResult> {
  const runner = activeTransport.smartCapsule ?? defaultTransport.smartCapsule;
  if (!runner) {
    throw new Error("Smart capsule transport is unavailable.");
  }
  const locale = input.targetLocale?.trim() || "zh";
  const key = smartCapsuleCacheKey(input.sourceId, locale);
  const cached = getCachedEvieSmartCapsule(input.sourceId, locale);
  if (cached !== null) return cached;

  const existing = inFlightSmartCapsules.get(key);
  if (existing) return existing;

  let sanitizedSelection = sanitizeAssistModelSelectionForEnvironment(
    environmentId,
    input.modelSelection,
  );
  let targetEnvironmentId = environmentId;
  let borrowedPrimary = false;

  if (input.modelSelection && !sanitizedSelection) {
    const primaryId = readPrimaryEnvironmentId();
    if (primaryId && primaryId !== environmentId) {
      const primaryEnv = readEnvironment(primaryId);
      const primarySanitized =
        primaryEnv?.connection.phase === "connected"
          ? sanitizeAssistModelSelectionForEnvironment(primaryId, input.modelSelection)
          : null;
      if (primarySanitized) {
        sanitizedSelection = primarySanitized;
        targetEnvironmentId = primaryId;
        borrowedPrimary = true;
      }
    }
  }

  if (!borrowedPrimary) {
    const resolved = resolveFastAssistExecutionEnvironment(environmentId, sanitizedSelection);
    targetEnvironmentId = resolved.targetEnvironmentId;
    borrowedPrimary = resolved.borrowedPrimary;
  }

  const { modelSelection: _ignored, projectId, ...rest } = input;
  const payload: EvieSmartCapsuleInput = {
    ...rest,
    targetLocale: locale,
    ...(borrowedPrimary ? {} : { projectId }),
    ...(sanitizedSelection ? { modelSelection: sanitizedSelection } : {}),
  };

  const promise = runner(targetEnvironmentId, payload)
    .then((result) => {
      if (smartCapsuleCache.has(key)) smartCapsuleCache.delete(key);
      smartCapsuleCache.set(key, result);
      while (smartCapsuleCache.size > MAX_SMART_CAPSULE_CACHE_ENTRIES) {
        const oldest = smartCapsuleCache.keys().next().value;
        if (oldest === undefined) break;
        smartCapsuleCache.delete(oldest);
      }
      return result;
    })
    .finally(() => {
      inFlightSmartCapsules.delete(key);
    });

  inFlightSmartCapsules.set(key, promise);
  return promise;
}
