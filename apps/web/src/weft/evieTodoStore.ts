import type {
  EnvironmentId,
  ProjectId,
  ScopedProjectRef,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { randomUUID } from "../lib/utils";

export const EVIE_TODOS_STORAGE_KEY = "evie:workspace:todos:v1";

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
  return `todo:${randomUUID()}`;
}

export function addEvieTodo(input: {
  readonly title: string;
  readonly note?: string;
  readonly projectRef?: ScopedProjectRef | null;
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
    linkedThreadRef: null,
  };
  writeTodos([item, ...getEvieTodosSnapshot()]);
  return item;
}

export function toggleEvieTodo(id: string): void {
  const now = new Date().toISOString();
  const current = getEvieTodosSnapshot();
  const next = current.map((item) =>
    item.id === id
      ? {
          ...item,
          completed: !item.completed,
          updatedAt: now,
          completedAt: !item.completed ? now : null,
        }
      : item,
  );
  writeTodos(next);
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
  const next = current.map((item) => {
    if (item.id !== id) return item;
    const nextTitle = patch.title !== undefined ? patch.title.trim() : item.title;
    if (nextTitle.length === 0) return item;
    return {
      ...item,
      title: nextTitle,
      note: patch.note !== undefined ? patch.note.trim() : item.note,
      projectRef: patch.projectRef !== undefined ? patch.projectRef : item.projectRef,
      linkedThreadRef:
        patch.linkedThreadRef !== undefined ? patch.linkedThreadRef : item.linkedThreadRef,
      updatedAt: now,
    };
  });
  writeTodos(next);
}

export function removeEvieTodo(id: string): void {
  const current = getEvieTodosSnapshot();
  const next = current.filter((item) => item.id !== id);
  if (next.length === current.length) return;
  writeTodos(next);
}

export function clearCompletedEvieTodos(): void {
  const current = getEvieTodosSnapshot();
  const next = current.filter((item) => !item.completed);
  if (next.length === current.length) return;
  writeTodos(next);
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
