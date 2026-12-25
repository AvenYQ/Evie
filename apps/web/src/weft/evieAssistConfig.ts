import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type ServerProvider,
} from "@t3tools/contracts/server";
import {
  isUnconfiguredDefaultInstanceEnabled,
  resolveProviderInstanceEnabled,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { useSyncExternalStore } from "react";

type EvieAssistModelPurpose = "enhance" | "translate" | "triage";
export type EvieTranslationDisplayMode = "bilingual" | "translated-only";
export type EvieTranslationTargetLocale = "follow" | "zh" | "en" | "ja" | "ko";

export interface EvieAssistConfig {
  readonly promptEnhancerEnabled: boolean;
  readonly promptEnhancerShortcutEnabled: boolean;
  readonly promptEnhancerIncludeProjectRules: boolean;
  readonly promptEnhancerIncludeGitStatus: boolean;
  readonly promptEnhancerIncludeRecentTurns: boolean;
  readonly promptEnhancerCustomPreference: string;
  readonly promptEnhancerModelSelection: ModelSelection | null;
  readonly promptEnhancerModelSelectionsByEnv: Readonly<Record<string, ModelSelection | null>>;
  readonly thinkingTranslationEnabled: boolean;
  readonly stepSummaryTranslationEnabled: boolean;
  readonly autoTranslateNewThreadTitle: boolean;
  readonly translationDisplayMode: EvieTranslationDisplayMode;
  readonly translationTargetLocale: EvieTranslationTargetLocale;
  readonly translationModelSelection: ModelSelection | null;
  readonly translationModelSelectionsByEnv: Readonly<Record<string, ModelSelection | null>>;
  readonly triageModelSelection: ModelSelection | null;
  readonly triageModelSelectionsByEnv: Readonly<Record<string, ModelSelection | null>>;
}

export const MAX_CUSTOM_REWRITE_PREFERENCE_CHARS = 1000;

const DEFAULT_EVIE_ASSIST_CONFIG: EvieAssistConfig = {
  promptEnhancerEnabled: true,
  promptEnhancerShortcutEnabled: true,
  promptEnhancerIncludeProjectRules: true,
  promptEnhancerIncludeGitStatus: true,
  promptEnhancerIncludeRecentTurns: true,
  promptEnhancerCustomPreference: "",
  promptEnhancerModelSelection: null,
  promptEnhancerModelSelectionsByEnv: {},
  thinkingTranslationEnabled: false,
  stepSummaryTranslationEnabled: false,
  autoTranslateNewThreadTitle: false,
  translationDisplayMode: "bilingual",
  translationTargetLocale: "follow",
  translationModelSelection: null,
  translationModelSelectionsByEnv: {},
  triageModelSelection: null,
  triageModelSelectionsByEnv: {},
};

const STORAGE_KEY = "evie.assist.config.v1";
const VALID_DISPLAY_MODES = new Set<EvieTranslationDisplayMode>(["bilingual", "translated-only"]);
const VALID_TARGET_LOCALES = new Set<EvieTranslationTargetLocale>([
  "follow",
  "zh",
  "en",
  "ja",
  "ko",
]);

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function readModelSelection(value: unknown): ModelSelection | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const instanceId = typeof record.instanceId === "string" ? record.instanceId.trim() : "";
  const model = typeof record.model === "string" ? record.model.trim() : "";
  if (!instanceId || !model) return null;
  const options = Array.isArray(record.options)
    ? record.options.filter(
        (entry): entry is { readonly id: string; readonly value: string } =>
          Boolean(entry) &&
          typeof entry === "object" &&
          typeof (entry as Record<string, unknown>).id === "string" &&
          typeof (entry as Record<string, unknown>).value === "string",
      )
    : undefined;
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    model,
    ...(options && options.length > 0 ? { options } : {}),
  };
}

function readModelSelectionMap(value: unknown): Readonly<Record<string, ModelSelection | null>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, ModelSelection | null> = {};
  for (const [envId, entry] of Object.entries(value as Record<string, unknown>)) {
    const trimmedEnvId = envId.trim();
    if (!trimmedEnvId) continue;
    if (entry === null) {
      result[trimmedEnvId] = null;
      continue;
    }
    const parsed = readModelSelection(entry);
    if (parsed !== null) {
      result[trimmedEnvId] = parsed;
    }
  }
  return result;
}

function readStoredConfig(): EvieAssistConfig {
  if (typeof window === "undefined") return DEFAULT_EVIE_ASSIST_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_EVIE_ASSIST_CONFIG;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const displayMode =
      typeof parsed.translationDisplayMode === "string" &&
      VALID_DISPLAY_MODES.has(parsed.translationDisplayMode as EvieTranslationDisplayMode)
        ? (parsed.translationDisplayMode as EvieTranslationDisplayMode)
        : DEFAULT_EVIE_ASSIST_CONFIG.translationDisplayMode;
    const targetLocale =
      typeof parsed.translationTargetLocale === "string" &&
      VALID_TARGET_LOCALES.has(parsed.translationTargetLocale as EvieTranslationTargetLocale)
        ? (parsed.translationTargetLocale as EvieTranslationTargetLocale)
        : DEFAULT_EVIE_ASSIST_CONFIG.translationTargetLocale;
    const customPreference =
      typeof parsed.promptEnhancerCustomPreference === "string"
        ? parsed.promptEnhancerCustomPreference.slice(0, MAX_CUSTOM_REWRITE_PREFERENCE_CHARS)
        : DEFAULT_EVIE_ASSIST_CONFIG.promptEnhancerCustomPreference;

    return {
      promptEnhancerEnabled: readBoolean(
        parsed.promptEnhancerEnabled,
        DEFAULT_EVIE_ASSIST_CONFIG.promptEnhancerEnabled,
      ),
      promptEnhancerShortcutEnabled: readBoolean(
        parsed.promptEnhancerShortcutEnabled,
        DEFAULT_EVIE_ASSIST_CONFIG.promptEnhancerShortcutEnabled,
      ),
      promptEnhancerIncludeProjectRules: readBoolean(
        parsed.promptEnhancerIncludeProjectRules,
        DEFAULT_EVIE_ASSIST_CONFIG.promptEnhancerIncludeProjectRules,
      ),
      promptEnhancerIncludeGitStatus: readBoolean(
        parsed.promptEnhancerIncludeGitStatus,
        DEFAULT_EVIE_ASSIST_CONFIG.promptEnhancerIncludeGitStatus,
      ),
      promptEnhancerIncludeRecentTurns: readBoolean(
        parsed.promptEnhancerIncludeRecentTurns,
        DEFAULT_EVIE_ASSIST_CONFIG.promptEnhancerIncludeRecentTurns,
      ),
      promptEnhancerCustomPreference: customPreference,
      promptEnhancerModelSelection: readModelSelection(parsed.promptEnhancerModelSelection),
      promptEnhancerModelSelectionsByEnv: readModelSelectionMap(
        parsed.promptEnhancerModelSelectionsByEnv,
      ),
      thinkingTranslationEnabled: readBoolean(
        parsed.thinkingTranslationEnabled,
        DEFAULT_EVIE_ASSIST_CONFIG.thinkingTranslationEnabled,
      ),
      stepSummaryTranslationEnabled: readBoolean(
        parsed.stepSummaryTranslationEnabled,
        DEFAULT_EVIE_ASSIST_CONFIG.stepSummaryTranslationEnabled,
      ),
      autoTranslateNewThreadTitle: readBoolean(
        parsed.autoTranslateNewThreadTitle,
        DEFAULT_EVIE_ASSIST_CONFIG.autoTranslateNewThreadTitle,
      ),
      translationDisplayMode: displayMode,
      translationTargetLocale: targetLocale,
      translationModelSelection: readModelSelection(parsed.translationModelSelection),
      translationModelSelectionsByEnv: readModelSelectionMap(
        parsed.translationModelSelectionsByEnv,
      ),
      triageModelSelection: readModelSelection(parsed.triageModelSelection),
      triageModelSelectionsByEnv: readModelSelectionMap(parsed.triageModelSelectionsByEnv),
    };
  } catch {
    return DEFAULT_EVIE_ASSIST_CONFIG;
  }
}

let cachedConfig: EvieAssistConfig | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function getEvieAssistConfig(): EvieAssistConfig {
  if (!cachedConfig) {
    cachedConfig = readStoredConfig();
  }
  return cachedConfig;
}

export function updateEvieAssistConfig(patch: Partial<EvieAssistConfig>): EvieAssistConfig {
  const prev = getEvieAssistConfig();
  const next: EvieAssistConfig = {
    ...prev,
    ...patch,
    promptEnhancerCustomPreference:
      patch.promptEnhancerCustomPreference !== undefined
        ? patch.promptEnhancerCustomPreference.slice(0, MAX_CUSTOM_REWRITE_PREFERENCE_CHARS)
        : prev.promptEnhancerCustomPreference,
  };
  cachedConfig = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors.
    }
  }
  emit();
  return next;
}

export function resetEvieAssistConfig(): EvieAssistConfig {
  return updateEvieAssistConfig(DEFAULT_EVIE_ASSIST_CONFIG);
}

function subscribeEvieAssistConfig(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useEvieAssistConfig(): EvieAssistConfig {
  return useSyncExternalStore(
    subscribeEvieAssistConfig,
    getEvieAssistConfig,
    () => DEFAULT_EVIE_ASSIST_CONFIG,
  );
}

export function getDedicatedAssistModelSelection(
  config: EvieAssistConfig,
  purpose: EvieAssistModelPurpose,
  environmentId: EnvironmentId | null | undefined,
): ModelSelection | null {
  const byEnv =
    purpose === "enhance"
      ? config.promptEnhancerModelSelectionsByEnv
      : purpose === "translate"
        ? config.translationModelSelectionsByEnv
        : config.triageModelSelectionsByEnv;
  if (environmentId && Object.hasOwn(byEnv, environmentId)) {
    return byEnv[environmentId] ?? null;
  }
  return purpose === "enhance"
    ? config.promptEnhancerModelSelection
    : purpose === "translate"
      ? config.translationModelSelection
      : config.triageModelSelection;
}

export function setDedicatedAssistModelSelection(
  purpose: EvieAssistModelPurpose,
  environmentId: EnvironmentId | null | undefined,
  selection: ModelSelection | null,
): EvieAssistConfig {
  const current = getEvieAssistConfig();
  if (!environmentId) {
    return updateEvieAssistConfig(
      purpose === "enhance"
        ? { promptEnhancerModelSelection: selection }
        : purpose === "translate"
          ? { translationModelSelection: selection }
          : { triageModelSelection: selection },
    );
  }
  if (purpose === "enhance") {
    return updateEvieAssistConfig({
      promptEnhancerModelSelectionsByEnv: {
        ...current.promptEnhancerModelSelectionsByEnv,
        [environmentId]: selection,
      },
      ...(selection === null &&
      current.promptEnhancerModelSelection !== null &&
      Object.keys(current.promptEnhancerModelSelectionsByEnv).length === 0
        ? { promptEnhancerModelSelection: null }
        : {}),
    });
  }
  if (purpose === "translate") {
    return updateEvieAssistConfig({
      translationModelSelectionsByEnv: {
        ...current.translationModelSelectionsByEnv,
        [environmentId]: selection,
      },
      ...(selection === null &&
      current.translationModelSelection !== null &&
      Object.keys(current.translationModelSelectionsByEnv).length === 0
        ? { translationModelSelection: null }
        : {}),
    });
  }
  return updateEvieAssistConfig({
    triageModelSelectionsByEnv: {
      ...current.triageModelSelectionsByEnv,
      [environmentId]: selection,
    },
    ...(selection === null &&
    current.triageModelSelection !== null &&
    Object.keys(current.triageModelSelectionsByEnv).length === 0
      ? { triageModelSelection: null }
      : {}),
  });
}

export function isAssistModelSelectionAvailableInEnvironment(input: {
  readonly selection: ModelSelection;
  readonly serverSettings:
    | Pick<ServerSettings, "providerInstances" | "textGenerators">
    | null
    | undefined;
  readonly providers: ReadonlyArray<ServerProvider> | null | undefined;
}): boolean {
  const { selection, serverSettings, providers } = input;
  if (!serverSettings && !providers) {
    return true;
  }
  if (serverSettings && Object.hasOwn(serverSettings.textGenerators, selection.instanceId)) {
    return serverSettings.textGenerators[selection.instanceId]?.enabled === true;
  }
  if (providers && providers.length > 0) {
    const matched = providers.find((candidate) => candidate.instanceId === selection.instanceId);
    if (!matched) return false;
    return (
      matched.enabled &&
      matched.installed &&
      matched.status !== "error" &&
      matched.auth.status !== "unauthenticated" &&
      isProviderAvailable(matched) &&
      isProviderTextGenerationCapable(matched)
    );
  }
  if (serverSettings) {
    const instanceConfig = Object.hasOwn(serverSettings.providerInstances, selection.instanceId)
      ? serverSettings.providerInstances[selection.instanceId]
      : undefined;
    if (instanceConfig !== undefined) {
      return resolveProviderInstanceEnabled(instanceConfig);
    }
    return isUnconfiguredDefaultInstanceEnabled(selection.instanceId);
  }
  return true;
}

export function resolveDedicatedAssistModelSelectionForEnvironment(input: {
  readonly config: EvieAssistConfig;
  readonly purpose: EvieAssistModelPurpose;
  readonly environmentId: EnvironmentId | null | undefined;
  readonly serverSettings:
    | Pick<ServerSettings, "providerInstances" | "textGenerators">
    | null
    | undefined;
  readonly providers: ReadonlyArray<ServerProvider> | null | undefined;
}): ModelSelection | null {
  const candidate = getDedicatedAssistModelSelection(
    input.config,
    input.purpose,
    input.environmentId,
  );
  if (!candidate) return null;
  return isAssistModelSelectionAvailableInEnvironment({
    selection: candidate,
    serverSettings: input.serverSettings,
    providers: input.providers,
  })
    ? candidate
    : null;
}

/** Resolves the effective BCP-47 target locale when the setting is "follow". */
export function resolveEffectiveTranslationLocale(
  settingLocale: EvieTranslationTargetLocale,
  explicitUiLocale?: string | null,
): string {
  if (settingLocale !== "follow") return settingLocale;
  const candidate =
    explicitUiLocale?.trim() ||
    (typeof document !== "undefined" ? document.documentElement.lang?.trim() : "") ||
    (typeof navigator !== "undefined" ? navigator.language?.trim() : "") ||
    "zh";
  const normalized = candidate.toLowerCase();
  if (normalized.startsWith("zh")) return "zh";
  if (normalized.startsWith("ja")) return "ja";
  if (normalized.startsWith("ko")) return "ko";
  if (normalized.startsWith("en")) return "en";
  return normalized.split("-")[0] || "zh";
}
