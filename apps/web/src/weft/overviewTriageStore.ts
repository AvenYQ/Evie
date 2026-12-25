import type {
  EvieTriageDecisionKind,
  EvieTriageDecisionOption,
} from "@t3tools/shared/evieAssistContracts";
import { useSyncExternalStore } from "react";

import { randomUUID } from "../lib/utils";
import { fetchServerTriageMemory, saveServerTriageMemory } from "./evieWorkspaceStateClient";
import {
  EMPTY_OVERVIEW_TRIAGE_STATE,
  deriveLearnedProjectRule,
  type AiTriageEntry,
  type ManualPriorityEntry,
  type OverviewAiPriorityLevel,
  type OverviewPriorityLevel,
  type OverviewTriageRule,
  type OverviewTriageState,
  type TriageCorrectionEvent,
} from "./overviewTriage.logic";
import type { OverviewThreadUrgency } from "./workspaceOverview.logic";

export const OVERVIEW_TRIAGE_STORAGE_KEY = "evie:overview-triage:v1";

const MAX_MANUAL_ENTRIES = 240;
const MAX_AI_ENTRIES = 240;
const MAX_CORRECTIONS = 40;
const MAX_RULES = 48;

const VALID_LEVELS = new Set<OverviewPriorityLevel>(["urgent", "high", "medium", "low"]);
const VALID_AI_LEVELS = new Set<OverviewAiPriorityLevel>(["high", "medium", "low"]);

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedState: OverviewTriageState = EMPTY_OVERVIEW_TRIAGE_STATE;
let storageWritable = true;
let storageListenerAttached = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parseState(raw: string | null): OverviewTriageState {
  if (!raw) return EMPTY_OVERVIEW_TRIAGE_STATE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return EMPTY_OVERVIEW_TRIAGE_STATE;

    const manualByThreadKey: Record<string, ManualPriorityEntry> = {};
    if (isRecord(parsed.manualByThreadKey)) {
      for (const [key, entry] of Object.entries(parsed.manualByThreadKey)) {
        if (!key || !isRecord(entry)) continue;
        if (
          typeof entry.level !== "string" ||
          !VALID_LEVELS.has(entry.level as OverviewPriorityLevel)
        ) {
          continue;
        }
        manualByThreadKey[key] = {
          level: entry.level as OverviewPriorityLevel,
          updatedAt:
            typeof entry.updatedAt === "string" ? entry.updatedAt : new Date().toISOString(),
          ...(typeof entry.threadTitle === "string" ? { threadTitle: entry.threadTitle } : {}),
          ...(typeof entry.projectTitle === "string" ? { projectTitle: entry.projectTitle } : {}),
        };
      }
    }

    const aiByThreadKey: Record<string, AiTriageEntry> = {};
    if (isRecord(parsed.aiByThreadKey)) {
      for (const [key, entry] of Object.entries(parsed.aiByThreadKey)) {
        if (!key || !isRecord(entry)) continue;
        if (
          typeof entry.level !== "string" ||
          !VALID_AI_LEVELS.has(entry.level as OverviewAiPriorityLevel)
        ) {
          continue;
        }
        if (typeof entry.fingerprint !== "string" || !entry.fingerprint) continue;
        const decisionKind =
          entry.decisionKind === "question" ||
          entry.decisionKind === "review" ||
          entry.decisionKind === "info"
            ? entry.decisionKind
            : undefined;
        const parsedOptions: EvieTriageDecisionOption[] = [];
        if (Array.isArray(entry.options)) {
          for (const opt of entry.options) {
            if (!isRecord(opt)) continue;
            if (typeof opt.label !== "string" || typeof opt.replyText !== "string") continue;
            if (!opt.label.trim() || !opt.replyText.trim()) continue;
            parsedOptions.push({
              label: opt.label.trim(),
              replyText: opt.replyText.trim(),
              ...(typeof opt.description === "string" && opt.description.trim()
                ? { description: opt.description.trim() }
                : {}),
              ...(opt.recommended === true ? { recommended: true } : {}),
            });
          }
        }
        aiByThreadKey[key] = {
          level: entry.level as OverviewAiPriorityLevel,
          headline: typeof entry.headline === "string" ? entry.headline : "",
          reason: typeof entry.reason === "string" ? entry.reason : "",
          fingerprint: entry.fingerprint,
          updatedAt:
            typeof entry.updatedAt === "string" ? entry.updatedAt : new Date().toISOString(),
          ...(decisionKind ? { decisionKind } : {}),
          ...(typeof entry.question === "string" && entry.question.trim()
            ? { question: entry.question.trim() }
            : {}),
          ...(parsedOptions.length >= 2 ? { options: parsedOptions } : {}),
          ...(entry.hasExcerpt === true ? { hasExcerpt: true } : {}),
        };
      }
    }

    const rules: OverviewTriageRule[] = [];
    if (Array.isArray(parsed.rules)) {
      for (const entry of parsed.rules) {
        if (!isRecord(entry)) continue;
        if (typeof entry.id !== "string" || !entry.id) continue;
        if (typeof entry.label !== "string" || !entry.label.trim()) continue;
        const kind =
          entry.kind === "custom" || entry.kind === "keyword" || entry.kind === "project"
            ? entry.kind
            : null;
        if (!kind) continue;
        if (
          typeof entry.targetLevel !== "string" ||
          !VALID_AI_LEVELS.has(entry.targetLevel as OverviewAiPriorityLevel)
        ) {
          continue;
        }
        rules.push({
          id: entry.id,
          enabled: entry.enabled !== false,
          kind,
          label: entry.label.trim(),
          ...(typeof entry.pattern === "string" ? { pattern: entry.pattern } : {}),
          ...(typeof entry.projectKey === "string" ? { projectKey: entry.projectKey } : {}),
          ...(typeof entry.projectTitle === "string" ? { projectTitle: entry.projectTitle } : {}),
          targetLevel: entry.targetLevel as OverviewAiPriorityLevel,
          source: entry.source === "learned" ? "learned" : "user",
          createdAt:
            typeof entry.createdAt === "string" ? entry.createdAt : new Date().toISOString(),
        });
      }
    }

    const corrections: TriageCorrectionEvent[] = [];
    if (Array.isArray(parsed.corrections)) {
      for (const entry of parsed.corrections) {
        if (!isRecord(entry)) continue;
        if (
          typeof entry.id !== "string" ||
          typeof entry.threadKey !== "string" ||
          typeof entry.threadTitle !== "string" ||
          typeof entry.fromLevel !== "string" ||
          typeof entry.toLevel !== "string"
        ) {
          continue;
        }
        if (
          !VALID_LEVELS.has(entry.fromLevel as OverviewPriorityLevel) ||
          !VALID_LEVELS.has(entry.toLevel as OverviewPriorityLevel)
        ) {
          continue;
        }
        corrections.push({
          id: entry.id,
          threadKey: entry.threadKey,
          threadTitle: entry.threadTitle,
          projectKey: typeof entry.projectKey === "string" ? entry.projectKey : "",
          projectTitle: typeof entry.projectTitle === "string" ? entry.projectTitle : "",
          providerId: typeof entry.providerId === "string" ? entry.providerId : "other",
          urgency: (typeof entry.urgency === "string"
            ? entry.urgency
            : "unread") as OverviewThreadUrgency,
          fromLevel: entry.fromLevel as OverviewPriorityLevel,
          toLevel: entry.toLevel as OverviewPriorityLevel,
          createdAt:
            typeof entry.createdAt === "string" ? entry.createdAt : new Date().toISOString(),
        });
      }
    }

    return {
      manualByThreadKey,
      aiByThreadKey,
      rules: rules.slice(0, MAX_RULES),
      corrections: corrections.slice(0, MAX_CORRECTIONS),
      aiAutoTriageEnabled: parsed.aiAutoTriageEnabled !== false,
      rulesRevision:
        typeof parsed.rulesRevision === "number" && Number.isFinite(parsed.rulesRevision)
          ? Math.max(0, Math.floor(parsed.rulesRevision))
          : 0,
    };
  } catch {
    return EMPTY_OVERVIEW_TRIAGE_STATE;
  }
}

function pruneMapByUpdatedAt<T extends { readonly updatedAt: string }>(
  map: Readonly<Record<string, T>>,
  maxEntries: number,
): Readonly<Record<string, T>> {
  const entries = Object.entries(map);
  if (entries.length <= maxEntries) return map;
  const kept = entries
    .toSorted((left, right) => right[1].updatedAt.localeCompare(left[1].updatedAt))
    .slice(0, maxEntries);
  return Object.fromEntries(kept);
}

function emitChange(): void {
  for (const listener of listeners) listener();
}

let pendingServerSaveTimer: number | null = null;
let triageServerSyncDone = false;

function scheduleServerTriagePersist(serialized: string): void {
  if (typeof window === "undefined") return;
  if (pendingServerSaveTimer !== null) {
    window.clearTimeout(pendingServerSaveTimer);
  }
  pendingServerSaveTimer = window.setTimeout(() => {
    pendingServerSaveTimer = null;
    void saveServerTriageMemory({ stateJson: serialized }).catch(() => {
      // Offline fallback: localStorage keeps the latest state until next sync.
    });
  }, 400);
}

/**
 * Syncs Triage memory with SQLite (`evie_triage_memory`) across devices/sessions.
 * If server storage is empty and localStorage has data, migrates local state once.
 */
export async function syncOverviewTriageWithServer(): Promise<void> {
  if (triageServerSyncDone) return;
  const remote = await fetchServerTriageMemory().catch(() => null);
  if (!remote) return;
  triageServerSyncDone = true;

  const remoteTrimmed = remote.stateJson.trim();
  const remoteHasData = remoteTrimmed.length > 2 && remoteTrimmed !== "{}";
  const local = getOverviewTriageState();
  const localHasData =
    Object.keys(local.manualByThreadKey).length > 0 ||
    local.rules.length > 0 ||
    local.corrections.length > 0;

  if (remoteHasData) {
    const parsed = parseState(remote.stateJson);
    const serialized = JSON.stringify(parsed);
    cachedRaw = serialized;
    cachedState = parsed;
    try {
      getStorage()?.setItem(OVERVIEW_TRIAGE_STORAGE_KEY, serialized);
    } catch {
      // Ignore storage errors.
    }
    emitChange();
  } else if (localHasData) {
    void saveServerTriageMemory({ stateJson: JSON.stringify(local) }).catch(() => {});
  }
}

function writeState(next: OverviewTriageState): void {
  const bounded: OverviewTriageState = {
    ...next,
    manualByThreadKey: pruneMapByUpdatedAt(next.manualByThreadKey, MAX_MANUAL_ENTRIES),
    aiByThreadKey: pruneMapByUpdatedAt(next.aiByThreadKey, MAX_AI_ENTRIES),
    rules: next.rules.slice(0, MAX_RULES),
    corrections: next.corrections.slice(0, MAX_CORRECTIONS),
  };
  const serialized = JSON.stringify(bounded);
  cachedRaw = serialized;
  cachedState = bounded;
  const store = getStorage();
  if (store !== null) {
    try {
      store.setItem(OVERVIEW_TRIAGE_STORAGE_KEY, serialized);
      storageWritable = true;
    } catch {
      storageWritable = false;
    }
  } else {
    storageWritable = false;
  }
  scheduleServerTriagePersist(serialized);
  emitChange();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  storageListenerAttached = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== OVERVIEW_TRIAGE_STORAGE_KEY) return;
    cachedRaw = undefined;
    emitChange();
  });
}

export function getOverviewTriageState(): OverviewTriageState {
  const store = getStorage();
  if (store === null || !storageWritable) return cachedState;
  let raw: string | null;
  try {
    raw = store.getItem(OVERVIEW_TRIAGE_STORAGE_KEY);
  } catch {
    return cachedState;
  }
  if (raw === cachedRaw) return cachedState;
  cachedRaw = raw;
  cachedState = parseState(raw);
  return cachedState;
}

export function subscribeOverviewTriageState(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOverviewTriageState(): OverviewTriageState {
  return useSyncExternalStore(
    subscribeOverviewTriageState,
    getOverviewTriageState,
    () => EMPTY_OVERVIEW_TRIAGE_STATE,
  );
}

/**
 * Sets a thread's manual priority (always authoritative over AI/rules), records a transparent
 * correction event for the learning loop, and synthesizes a visible learned project rule once
 * consistent signals accumulate.
 */
export function setManualThreadPriority(input: {
  readonly threadKey: string;
  readonly level: OverviewPriorityLevel;
  readonly previousLevel: OverviewPriorityLevel;
  readonly threadTitle: string;
  readonly projectKey: string;
  readonly projectTitle: string;
  readonly providerId: string;
  readonly urgency: OverviewThreadUrgency;
  readonly nowIso?: string;
}): void {
  const current = getOverviewTriageState();
  const nowIso = input.nowIso ?? new Date().toISOString();

  const nextManual: Record<string, ManualPriorityEntry> = {
    ...current.manualByThreadKey,
    [input.threadKey]: {
      level: input.level,
      updatedAt: nowIso,
      threadTitle: input.threadTitle,
      projectTitle: input.projectTitle,
    },
  };

  let nextCorrections = current.corrections;
  let nextRules = current.rules;
  let bumpRevision = false;

  if (input.level !== input.previousLevel) {
    const event: TriageCorrectionEvent = {
      id: `corr:${randomUUID()}`,
      threadKey: input.threadKey,
      threadTitle: input.threadTitle,
      projectKey: input.projectKey,
      projectTitle: input.projectTitle,
      providerId: input.providerId,
      urgency: input.urgency,
      fromLevel: input.previousLevel,
      toLevel: input.level,
      createdAt: nowIso,
    };
    nextCorrections = [event, ...current.corrections].slice(0, MAX_CORRECTIONS);
    bumpRevision = true;

    const learnedRule = deriveLearnedProjectRule({
      projectKey: input.projectKey,
      projectTitle: input.projectTitle,
      corrections: nextCorrections,
      existingRules: current.rules,
      nowIso,
    });
    if (learnedRule) {
      const idx = current.rules.findIndex((rule) => rule.id === learnedRule.id);
      if (idx >= 0) {
        nextRules = current.rules.map((rule, i) => (i === idx ? learnedRule : rule));
      } else {
        nextRules = [learnedRule, ...current.rules];
      }
    }
  }

  writeState({
    ...current,
    manualByThreadKey: nextManual,
    corrections: nextCorrections,
    rules: nextRules,
    rulesRevision: bumpRevision ? current.rulesRevision + 1 : current.rulesRevision,
  });
}

export function clearManualThreadPriority(threadKey: string): void {
  const current = getOverviewTriageState();
  if (!Object.hasOwn(current.manualByThreadKey, threadKey)) return;
  const nextManual = { ...current.manualByThreadKey };
  delete nextManual[threadKey];
  writeState({
    ...current,
    manualByThreadKey: nextManual,
  });
}

export function saveAiTriageResult(input: {
  readonly threadKey: string;
  readonly level: OverviewAiPriorityLevel;
  readonly headline: string;
  readonly reason: string;
  readonly fingerprint: string;
  readonly decisionKind?: EvieTriageDecisionKind;
  readonly question?: string;
  readonly options?: ReadonlyArray<EvieTriageDecisionOption>;
  readonly hasExcerpt?: boolean;
  readonly nowIso?: string;
}): void {
  const current = getOverviewTriageState();
  const existing = current.aiByThreadKey[input.threadKey];
  const nextEntry: AiTriageEntry = {
    level: input.level,
    headline: input.headline,
    reason: input.reason,
    fingerprint: input.fingerprint,
    updatedAt: input.nowIso ?? new Date().toISOString(),
    ...(input.decisionKind ? { decisionKind: input.decisionKind } : {}),
    ...(input.question?.trim() ? { question: input.question.trim() } : {}),
    ...(input.options && input.options.length >= 2 ? { options: input.options } : {}),
    ...(input.hasExcerpt ? { hasExcerpt: true } : {}),
  };
  if (
    existing &&
    existing.fingerprint === nextEntry.fingerprint &&
    existing.level === nextEntry.level &&
    existing.headline === nextEntry.headline &&
    existing.reason === nextEntry.reason &&
    existing.decisionKind === nextEntry.decisionKind &&
    existing.question === nextEntry.question &&
    existing.hasExcerpt === nextEntry.hasExcerpt &&
    JSON.stringify(existing.options ?? []) === JSON.stringify(nextEntry.options ?? [])
  ) {
    return;
  }
  writeState({
    ...current,
    aiByThreadKey: {
      ...current.aiByThreadKey,
      [input.threadKey]: nextEntry,
    },
  });
}

export function addOverviewTriageRule(input: {
  readonly kind: "custom" | "keyword" | "project";
  readonly label: string;
  readonly pattern?: string;
  readonly projectKey?: string;
  readonly projectTitle?: string;
  readonly targetLevel: OverviewAiPriorityLevel;
}): OverviewTriageRule | null {
  const label = input.label.trim();
  if (!label) return null;
  const current = getOverviewTriageState();
  const nowIso = new Date().toISOString();

  // Replace an existing project rule for the same projectKey so duplicates don't pile up.
  const filtered =
    input.kind === "project" && input.projectKey
      ? current.rules.filter(
          (rule) => !(rule.kind === "project" && rule.projectKey === input.projectKey),
        )
      : current.rules;

  const rule: OverviewTriageRule = {
    id: `rule:${randomUUID()}`,
    enabled: true,
    kind: input.kind,
    label,
    ...(input.pattern?.trim() ? { pattern: input.pattern.trim() } : {}),
    ...(input.projectKey ? { projectKey: input.projectKey } : {}),
    ...(input.projectTitle?.trim() ? { projectTitle: input.projectTitle.trim() } : {}),
    targetLevel: input.targetLevel,
    source: "user",
    createdAt: nowIso,
  };

  writeState({
    ...current,
    rules: [rule, ...filtered],
    rulesRevision: current.rulesRevision + 1,
  });
  return rule;
}

export function toggleOverviewTriageRule(ruleId: string): void {
  const current = getOverviewTriageState();
  const nextRules = current.rules.map((rule) =>
    rule.id === ruleId ? { ...rule, enabled: !rule.enabled } : rule,
  );
  writeState({
    ...current,
    rules: nextRules,
    rulesRevision: current.rulesRevision + 1,
  });
}

export function removeOverviewTriageRule(ruleId: string): void {
  const current = getOverviewTriageState();
  const nextRules = current.rules.filter((rule) => rule.id !== ruleId);
  if (nextRules.length === current.rules.length) return;
  writeState({
    ...current,
    rules: nextRules,
    rulesRevision: current.rulesRevision + 1,
  });
}

export function removeTriageCorrection(correctionId: string): void {
  const current = getOverviewTriageState();
  const nextCorrections = current.corrections.filter((event) => event.id !== correctionId);
  if (nextCorrections.length === current.corrections.length) return;
  writeState({
    ...current,
    corrections: nextCorrections,
    rulesRevision: current.rulesRevision + 1,
  });
}

export function setAiAutoTriageEnabled(enabled: boolean): void {
  const current = getOverviewTriageState();
  if (current.aiAutoTriageEnabled === enabled) return;
  writeState({
    ...current,
    aiAutoTriageEnabled: enabled,
  });
}

export function clearLearnedTriageMemory(): void {
  const current = getOverviewTriageState();
  writeState({
    ...current,
    aiByThreadKey: {},
    corrections: [],
    rules: current.rules.filter((rule) => rule.source !== "learned"),
    rulesRevision: current.rulesRevision + 1,
  });
}

export function resetOverviewTriageStateForTests(): void {
  cachedRaw = undefined;
  cachedState = EMPTY_OVERVIEW_TRIAGE_STATE;
  storageWritable = true;
  triageServerSyncDone = false;
  if (pendingServerSaveTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(pendingServerSaveTimer);
    pendingServerSaveTimer = null;
  }
  const store = getStorage();
  if (store !== null) {
    try {
      store.removeItem(OVERVIEW_TRIAGE_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  emitChange();
}
