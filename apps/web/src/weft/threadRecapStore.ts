import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { EvieThreadRecapResult } from "@t3tools/shared/evieAssistContracts";
import { useSyncExternalStore } from "react";

import { fetchThreadRecap } from "./evieAssistClient";

const STORAGE_KEY = "evie:thread-recaps:v1";
const MAX_CACHED_RECAPS = 250;

export interface CachedThreadRecap {
  readonly threadKey: string;
  readonly locale: string;
  readonly summary: string;
  readonly bullets: ReadonlyArray<string>;
  readonly anchorMessageId: string | null;
  readonly generatedAt: string;
  readonly updatedAtMs: number;
}

export interface ThreadRecapStoreSnapshot {
  readonly byThreadKey: Readonly<Record<string, CachedThreadRecap>>;
  readonly loadingKeys: ReadonlySet<string>;
  readonly errorByKey: Readonly<Record<string, string>>;
}

function normalizeLocale(locale: string | undefined): string {
  const trimmed = (locale ?? "zh").trim().toLowerCase();
  if (!trimmed) return "zh";
  return trimmed.split("-")[0] || "zh";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readPersistedRecaps(): Record<string, CachedThreadRecap> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const entries: Record<string, CachedThreadRecap> = {};
    for (const [key, item] of Object.entries(parsed)) {
      if (!isRecord(item)) continue;
      const summary = typeof item.summary === "string" ? item.summary.trim() : "";
      const bullets = Array.isArray(item.bullets)
        ? item.bullets
            .filter(
              (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
            )
            .map((entry) => entry.trim())
            .slice(0, 5)
        : [];
      if (!summary && bullets.length === 0) continue;
      entries[key] = {
        threadKey: typeof item.threadKey === "string" ? item.threadKey : key,
        locale: normalizeLocale(typeof item.locale === "string" ? item.locale : "zh"),
        summary: summary || bullets[0] || "",
        bullets,
        anchorMessageId: typeof item.anchorMessageId === "string" ? item.anchorMessageId : null,
        generatedAt:
          typeof item.generatedAt === "string" ? item.generatedAt : new Date(0).toISOString(),
        updatedAtMs:
          typeof item.updatedAtMs === "number" && Number.isFinite(item.updatedAtMs)
            ? item.updatedAtMs
            : 0,
      };
    }
    return entries;
  } catch {
    return {};
  }
}

function pruneRecapMap(
  source: Readonly<Record<string, CachedThreadRecap>>,
): Record<string, CachedThreadRecap> {
  const entries = Object.entries(source);
  if (entries.length <= MAX_CACHED_RECAPS) return { ...source };
  entries.sort((left, right) => right[1].updatedAtMs - left[1].updatedAtMs);
  return Object.fromEntries(entries.slice(0, MAX_CACHED_RECAPS));
}

function persistRecaps(map: Readonly<Record<string, CachedThreadRecap>>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

let byThreadKey: Record<string, CachedThreadRecap> = readPersistedRecaps();
let loadingKeys = new Set<string>();
let errorByKey: Record<string, string> = {};
const inflight = new Map<string, Promise<CachedThreadRecap | null>>();
const listeners = new Set<() => void>();

let snapshot: ThreadRecapStoreSnapshot = {
  byThreadKey,
  loadingKeys,
  errorByKey,
};

function emit(): void {
  snapshot = {
    byThreadKey,
    loadingKeys,
    errorByKey,
  };
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeThreadRecaps(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getThreadRecapStoreSnapshot(): ThreadRecapStoreSnapshot {
  return snapshot;
}

export function useThreadRecapStore(): ThreadRecapStoreSnapshot {
  return useSyncExternalStore(
    subscribeThreadRecaps,
    getThreadRecapStoreSnapshot,
    getThreadRecapStoreSnapshot,
  );
}

export function saveCachedThreadRecap(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly locale: string;
  readonly recap: EvieThreadRecapResult;
}): CachedThreadRecap | null {
  const summary = input.recap.summary.trim();
  const bullets = input.recap.bullets.map((item) => item.trim()).filter(Boolean);
  if (!summary && bullets.length === 0) return null;
  const threadKey = scopedThreadKey(scopeThreadRef(input.environmentId, input.threadId));
  const entry: CachedThreadRecap = {
    threadKey,
    locale: normalizeLocale(input.locale),
    summary: summary || bullets[0] || "",
    bullets,
    anchorMessageId: input.recap.anchorMessageId,
    generatedAt: input.recap.generatedAt,
    updatedAtMs: Date.now(),
  };
  byThreadKey = pruneRecapMap({ ...byThreadKey, [threadKey]: entry });
  if (threadKey in errorByKey) {
    const nextErrors = { ...errorByKey };
    delete nextErrors[threadKey];
    errorByKey = nextErrors;
  }
  persistRecaps(byThreadKey);
  emit();
  return entry;
}

export function getCachedThreadRecap(threadKey: string, locale?: string): CachedThreadRecap | null {
  const entry = byThreadKey[threadKey];
  if (!entry) return null;
  if (locale && entry.locale !== normalizeLocale(locale)) return null;
  return entry;
}

/**
 * Loads and persists a thread recap via `evie.assist.recapThread`, deduplicating concurrent
 * requests for the same thread and skipping the RPC when a matching local cache entry exists.
 */
export function ensureThreadRecap(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId?: ProjectId | null;
  readonly locale: string;
  readonly modelSelection?: ModelSelection | null;
  readonly force?: boolean;
  readonly silent?: boolean;
}): Promise<CachedThreadRecap | null> {
  const threadKey = scopedThreadKey(scopeThreadRef(input.environmentId, input.threadId));
  const targetLocale = normalizeLocale(input.locale);

  if (!input.force) {
    const existing = byThreadKey[threadKey];
    if (existing && existing.locale === targetLocale) {
      return Promise.resolve(existing);
    }
  }

  const inflightKey = `${threadKey}:${targetLocale}`;
  const pending = inflight.get(inflightKey);
  if (pending) return pending;

  loadingKeys = new Set(loadingKeys);
  loadingKeys.add(threadKey);
  if (threadKey in errorByKey) {
    const nextErrors = { ...errorByKey };
    delete nextErrors[threadKey];
    errorByKey = nextErrors;
  }
  emit();

  const promise = fetchThreadRecap(input.environmentId, {
    threadId: input.threadId,
    ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
    targetLocale,
    ...(input.modelSelection !== undefined ? { modelSelection: input.modelSelection } : {}),
  })
    .then((res) =>
      saveCachedThreadRecap({
        environmentId: input.environmentId,
        threadId: input.threadId,
        locale: targetLocale,
        recap: res,
      }),
    )
    .catch((err: unknown) => {
      if (!input.silent) {
        errorByKey = {
          ...errorByKey,
          [threadKey]: err instanceof Error ? err.message : "Could not generate recap.",
        };
      }
      return null;
    })
    .finally(() => {
      inflight.delete(inflightKey);
      if (loadingKeys.has(threadKey)) {
        loadingKeys = new Set(loadingKeys);
        loadingKeys.delete(threadKey);
      }
      emit();
    });

  inflight.set(inflightKey, promise);
  return promise;
}

export function resetThreadRecapStoreForTests(): void {
  byThreadKey = {};
  loadingKeys = new Set();
  errorByKey = {};
  inflight.clear();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore restricted storage.
    }
  }
  emit();
}
