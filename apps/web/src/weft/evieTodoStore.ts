import {
  TrimmedNonEmptyString,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import { TaskId, type PersonTodoRecord } from "@t3tools/tasks-contracts/v1";
import { useSyncExternalStore } from "react";

import { randomUUID } from "../lib/utils";
import {
  deleteServerPersonTodo,
  getConnectedWorkspaceEnvId,
  importServerLocalTodos,
  listServerPersonTodos,
  upsertServerPersonTodo,
} from "./evieWorkspaceStateClient";

export const EVIE_TODOS_STORAGE_KEY = "evie:workspace:todos:v1";
const EVIE_TODOS_IMPORTED_FLAG_KEY = "evie:workspace:todos:imported-v1";

export interface EvieTodoItem {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly completed: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
  readonly projectRef: ScopedProjectRef | null;
  readonly linkedThreadRef: ScopedThreadRef | null;
  readonly sourceQuote?: string | null;
  readonly sourceMessageId?: string | null;
}

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedItems: ReadonlyArray<EvieTodoItem> = [];
let storageWritable = true;
let storageListenerAttached = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseProjectRef(value: unknown): ScopedProjectRef | null {
  if (!isRecord(value)) return null;
  if (typeof value.environmentId !== "string" || typeof value.projectId !== "string") return null;
  if (value.environmentId.length === 0 || value.projectId.length === 0) return null;
  return {
    environmentId: value.environmentId as EnvironmentId,
    projectId: value.projectId as ProjectId,
  };
}

function parseThreadRef(value: unknown): ScopedThreadRef | null {
  if (!isRecord(value)) return null;
  if (typeof value.environmentId !== "string" || typeof value.threadId !== "string") return null;
  if (value.environmentId.length === 0 || value.threadId.length === 0) return null;
  return {
    environmentId: value.environmentId as EnvironmentId,
    threadId: value.threadId as ThreadId,
  };
}

function parseTodosJson(raw: string | null): ReadonlyArray<EvieTodoItem> {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: EvieTodoItem[] = [];
    for (const entry of parsed) {
      if (!isRecord(entry)) continue;
      if (typeof entry.id !== "string" || entry.id.length === 0) continue;
      if (typeof entry.title !== "string" || entry.title.trim().length === 0) continue;
      const createdAt =
        typeof entry.createdAt === "string" ? entry.createdAt : new Date().toISOString();
      const updatedAt = typeof entry.updatedAt === "string" ? entry.updatedAt : createdAt;
      items.push({
        id: entry.id,
        title: entry.title,
        note: typeof entry.note === "string" ? entry.note : "",
        completed: entry.completed === true,
        createdAt,
        updatedAt,
        completedAt: typeof entry.completedAt === "string" ? entry.completedAt : null,
        projectRef: parseProjectRef(entry.projectRef),
        linkedThreadRef: parseThreadRef(entry.linkedThreadRef),
        ...(typeof entry.sourceQuote === "string" ? { sourceQuote: entry.sourceQuote } : {}),
        ...(typeof entry.sourceMessageId === "string"
          ? { sourceMessageId: entry.sourceMessageId }
          : {}),
      });
    }
    return items;
  } catch {
    return [];
  }
}

function getStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function getEvieTodosSnapshot(): ReadonlyArray<EvieTodoItem> {
  const store = getStorage();
  if (store === null || !storageWritable) return cachedItems;
  let raw: string | null;
  try {
    raw = store.getItem(EVIE_TODOS_STORAGE_KEY);
  } catch {
    return cachedItems;
  }
  if (raw === cachedRaw) return cachedItems;
  cachedRaw = raw;
  cachedItems = parseTodosJson(raw);
  return cachedItems;
}

function emitChange(): void {
  for (const listener of listeners) listener();
}

function writeTodos(next: ReadonlyArray<EvieTodoItem>): void {
  const serialized = JSON.stringify(next);
  cachedRaw = serialized;
  cachedItems = next;
  const store = getStorage();
  if (store !== null) {
    try {
      store.setItem(EVIE_TODOS_STORAGE_KEY, serialized);
      storageWritable = true;
    } catch {
      // Keep in-memory state if storage is full or blocked.
      storageWritable = false;
    }
  } else {
    storageWritable = false;
  }
  emitChange();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  storageListenerAttached = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== EVIE_TODOS_STORAGE_KEY) return;
    cachedRaw = undefined;
    emitChange();
  });
}

export function subscribeEvieTodos(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function createTodoId(): string {
  return `todo-${randomUUID()}`;
}

function toEvieTodoItem(record: PersonTodoRecord, environmentId: EnvironmentId): EvieTodoItem {
  return {
    id: record.id,
    title: record.title,
    note: record.note,
    completed: record.completed,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt,
    projectRef: { environmentId, projectId: record.projectId },
    linkedThreadRef: record.linkedThreadId
      ? { environmentId, threadId: record.linkedThreadId }
      : null,
    sourceQuote: record.sourceQuote ?? null,
    sourceMessageId: record.sourceMessageId ?? null,
  };
}

let serverSyncInFlight = false;

/**
 * Syncs local optimistic Todos with SQLite-backed `EvieWorkspaceStateService`.
 * Performs a one-shot idempotent import of any existing `localStorage` Todos while keeping
 * `localStorage` intact as offline cache and rollback backup.
 */
export async function syncEvieTodosWithServer(): Promise<void> {
  if (serverSyncInFlight) return;
  const envId = getConnectedWorkspaceEnvId();
  if (!envId) return;
  serverSyncInFlight = true;
  try {
    const store = getStorage();
    const alreadyImported = store?.getItem(EVIE_TODOS_IMPORTED_FLAG_KEY) === "1";
    const localSnapshot = getEvieTodosSnapshot();

    if (!alreadyImported && localSnapshot.length > 0) {
      await importServerLocalTodos(
        {
          items: localSnapshot.map((item) => ({
            legacyId: item.id,
            title: TrimmedNonEmptyString.make(item.title),
            note: item.note,
            completed: item.completed,
            ...(item.projectRef ? { projectId: item.projectRef.projectId } : {}),
            ...(item.linkedThreadRef ? { linkedThreadId: item.linkedThreadRef.threadId } : {}),
            createdAt: item.createdAt,
          })),
        },
        envId,
      ).catch(() => null);
      try {
        store?.setItem(EVIE_TODOS_IMPORTED_FLAG_KEY, "1");
      } catch {
        // Ignore storage errors.
      }
    }

    const remote = await listServerPersonTodos(true, envId).catch(() => null);
    if (!remote) return;
    if (remote.length > 0 || alreadyImported) {
      writeTodos(remote.map((record) => toEvieTodoItem(record, envId)));
    }
  } finally {
    serverSyncInFlight = false;
  }
}

function mirrorTodoUpsertToServer(item: EvieTodoItem): void {
  const envId = getConnectedWorkspaceEnvId(item.projectRef?.environmentId ?? null);
  if (!envId) return;
  void upsertServerPersonTodo(
    {
      id: TaskId.make(item.id),
      title: TrimmedNonEmptyString.make(item.title),
      note: item.note,
      completed: item.completed,
      projectId: item.projectRef?.projectId ?? null,
      linkedThreadId: item.linkedThreadRef?.threadId ?? null,
      sourceQuote: item.sourceQuote ?? null,
      sourceMessageId: item.sourceMessageId ?? null,
    },
    envId,
  ).catch(() => {
    // Offline or no project yet: local cache stays authoritative until next sync.
  });
}

export function addEvieTodo(input: {
  readonly title: string;
  readonly note?: string;
  readonly projectRef?: ScopedProjectRef | null;
  readonly linkedThreadRef?: ScopedThreadRef | null;
  readonly sourceQuote?: string | null;
  readonly sourceMessageId?: string | null;
}): EvieTodoItem | null {
  const title = input.title.trim();
  if (title.length === 0) return null;
  const now = new Date().toISOString();
  const item: EvieTodoItem = {
    id: createTodoId(),
    title,
    note: (input.note ?? "").trim(),
    completed: false,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    projectRef: input.projectRef ?? null,
    linkedThreadRef: input.linkedThreadRef ?? null,
    sourceQuote: input.sourceQuote ?? null,
    sourceMessageId: input.sourceMessageId ?? null,
  };
  writeTodos([item, ...getEvieTodosSnapshot()]);
  mirrorTodoUpsertToServer(item);
  return item;
}

export function toggleEvieTodo(id: string): void {
  const now = new Date().toISOString();
  const current = getEvieTodosSnapshot();
  let updatedItem: EvieTodoItem | null = null;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    updatedItem = {
      ...item,
      completed: !item.completed,
      updatedAt: now,
      completedAt: !item.completed ? now : null,
    };
    return updatedItem;
  });
  writeTodos(next);
  if (updatedItem) mirrorTodoUpsertToServer(updatedItem);
}

export function updateEvieTodo(
  id: string,
  patch: {
    readonly title?: string;
    readonly note?: string;
    readonly projectRef?: ScopedProjectRef | null;
    readonly linkedThreadRef?: ScopedThreadRef | null;
  },
): void {
  const now = new Date().toISOString();
  const current = getEvieTodosSnapshot();
  let updatedItem: EvieTodoItem | null = null;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    const nextTitle = patch.title !== undefined ? patch.title.trim() : item.title;
    if (nextTitle.length === 0) return item;
    updatedItem = {
      ...item,
      title: nextTitle,
      note: patch.note !== undefined ? patch.note.trim() : item.note,
      projectRef: patch.projectRef !== undefined ? patch.projectRef : item.projectRef,
      linkedThreadRef:
        patch.linkedThreadRef !== undefined ? patch.linkedThreadRef : item.linkedThreadRef,
      updatedAt: now,
    };
    return updatedItem;
  });
  writeTodos(next);
  if (updatedItem) mirrorTodoUpsertToServer(updatedItem);
}

export function removeEvieTodo(id: string): void {
  const current = getEvieTodosSnapshot();
  const target = current.find((item) => item.id === id);
  const next = current.filter((item) => item.id !== id);
  if (next.length === current.length) return;
  writeTodos(next);
  if (target) {
    void deleteServerPersonTodo(
      TaskId.make(target.id),
      target.projectRef?.environmentId ?? null,
    ).catch(() => {});
  }
}

export function clearCompletedEvieTodos(): void {
  const current = getEvieTodosSnapshot();
  const removed = current.filter((item) => item.completed);
  const next = current.filter((item) => !item.completed);
  writeTodos(next);
  for (const item of removed) {
    void deleteServerPersonTodo(TaskId.make(item.id), item.projectRef?.environmentId ?? null).catch(
      () => {},
    );
  }
}

export function resetEvieTodosForTests(): void {
  cachedRaw = undefined;
  cachedItems = [];
  storageWritable = true;
  const store = getStorage();
  if (store !== null) {
    try {
      store.removeItem(EVIE_TODOS_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  emitChange();
}

export function useEvieTodos(): ReadonlyArray<EvieTodoItem> {
  return useSyncExternalStore(subscribeEvieTodos, getEvieTodosSnapshot, getEvieTodosSnapshot);
}

export function useOpenEvieTodoCount(): number {
  const todos = useEvieTodos();
  let count = 0;
  for (const todo of todos) {
    if (!todo.completed) count += 1;
  }
  return count;
}
