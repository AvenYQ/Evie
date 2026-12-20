import { useSyncExternalStore } from "react";
import type {
  VisualAnnotationColorId,
  VisualAnnotationItem,
  VisualAnnotationTool,
} from "./visualAnnotationTypes";

const MAX_HISTORY_ENTRIES = 50;
const MAX_STORED_DOCUMENTS = 40;

export interface DocumentAnnotationState {
  readonly active: boolean;
  readonly tool: VisualAnnotationTool;
  readonly color: VisualAnnotationColorId;
  readonly items: ReadonlyArray<VisualAnnotationItem>;
  readonly selectedId: string | null;
  readonly editingId: string | null;
  readonly past: ReadonlyArray<ReadonlyArray<VisualAnnotationItem>>;
  readonly future: ReadonlyArray<ReadonlyArray<VisualAnnotationItem>>;
  /** Archived items from the most recently sent round so the user can compare after model edits. */
  readonly lastSent: ReadonlyArray<VisualAnnotationItem>;
  readonly showLastSent: boolean;
}

const DEFAULT_DOCUMENT_STATE: DocumentAnnotationState = {
  active: false,
  tool: "arrow",
  color: "red",
  items: [],
  selectedId: null,
  editingId: null,
  past: [],
  future: [],
  lastSent: [],
  showLastSent: false,
};

const documents = new Map<string, DocumentAnnotationState>();
const listenersByKey = new Map<string, Set<() => void>>();

/** Clean unannotated page snapshots cached when a page is annotated, as fallback for virtualized pages. */
const pageSnapshots = new Map<string, HTMLCanvasElement>();
const MAX_PAGE_SNAPSHOTS = 32;

function snapshotCacheKey(docKey: string, pageIndex: number): string {
  return `${docKey}::p:${pageIndex}`;
}

export function cacheVisualPageSnapshot(
  docKey: string,
  pageIndex: number,
  source: HTMLCanvasElement | HTMLImageElement,
): void {
  const sourceW = source instanceof HTMLCanvasElement ? source.width : source.naturalWidth;
  const sourceH = source instanceof HTMLCanvasElement ? source.height : source.naturalHeight;
  if (sourceW <= 0 || sourceH <= 0) return;

  const maxSide = 2048;
  const scale = Math.min(1, maxSide / Math.max(sourceW, sourceH));
  const width = Math.max(1, Math.round(sourceW * scale));
  const height = Math.max(1, Math.round(sourceH * scale));
  const copy = document.createElement("canvas");
  copy.width = width;
  copy.height = height;
  const ctx = copy.getContext("2d");
  if (!ctx) return;
  try {
    ctx.drawImage(source, 0, 0, width, height);
  } catch {
    return;
  }

  const key = snapshotCacheKey(docKey, pageIndex);
  pageSnapshots.delete(key);
  pageSnapshots.set(key, copy);
  while (pageSnapshots.size > MAX_PAGE_SNAPSHOTS) {
    const oldest = pageSnapshots.keys().next().value;
    if (oldest === undefined) break;
    const evicted = pageSnapshots.get(oldest);
    if (evicted) {
      evicted.width = 0;
      evicted.height = 0;
    }
    pageSnapshots.delete(oldest);
  }
}

export function readCachedVisualPageSnapshot(
  docKey: string,
  pageIndex: number,
): HTMLCanvasElement | null {
  return pageSnapshots.get(snapshotCacheKey(docKey, pageIndex)) ?? null;
}

export function invalidateVisualPageSnapshots(docKey: string): void {
  const prefix = `${docKey}::p:`;
  for (const [key, canvas] of pageSnapshots.entries()) {
    if (!key.startsWith(prefix)) continue;
    canvas.width = 0;
    canvas.height = 0;
    pageSnapshots.delete(key);
  }
}

function notify(docKey: string): void {
  const listeners = listenersByKey.get(docKey);
  if (!listeners) return;
  for (const listener of listeners) listener();
}

export function readDocumentAnnotationState(docKey: string): DocumentAnnotationState {
  return documents.get(docKey) ?? DEFAULT_DOCUMENT_STATE;
}

function writeDocumentState(
  docKey: string,
  updater: (current: DocumentAnnotationState) => DocumentAnnotationState,
): DocumentAnnotationState {
  const current = readDocumentAnnotationState(docKey);
  const next = updater(current);
  if (next === current) return current;
  documents.delete(docKey);
  documents.set(docKey, next);
  while (documents.size > MAX_STORED_DOCUMENTS) {
    const oldest = documents.keys().next().value;
    if (oldest === undefined || oldest === docKey) break;
    documents.delete(oldest);
  }
  notify(docKey);
  return next;
}

function pushHistory(
  past: ReadonlyArray<ReadonlyArray<VisualAnnotationItem>>,
  snapshot: ReadonlyArray<VisualAnnotationItem>,
): ReadonlyArray<ReadonlyArray<VisualAnnotationItem>> {
  const next = [...past, snapshot];
  return next.length > MAX_HISTORY_ENTRIES ? next.slice(next.length - MAX_HISTORY_ENTRIES) : next;
}

export function setAnnotationActive(docKey: string, active: boolean): void {
  writeDocumentState(docKey, (current) => {
    if (current.active === active) return current;
    return {
      ...current,
      active,
      ...(active ? {} : { editingId: null, selectedId: null }),
    };
  });
}

export function toggleAnnotationActive(docKey: string): void {
  const current = readDocumentAnnotationState(docKey);
  setAnnotationActive(docKey, !current.active);
}

export function setAnnotationTool(docKey: string, tool: VisualAnnotationTool): void {
  writeDocumentState(docKey, (current) =>
    current.tool === tool
      ? current
      : {
          ...current,
          tool,
          ...(tool !== "select" ? { editingId: null, selectedId: null } : {}),
        },
  );
}

export function setAnnotationColor(docKey: string, color: VisualAnnotationColorId): void {
  writeDocumentState(docKey, (current) => {
    const canRecolorSelected =
      current.selectedId !== null &&
      (current.tool === "select" || current.editingId === current.selectedId);
    const updatedItems = canRecolorSelected
      ? current.items.map((item) => (item.id === current.selectedId ? { ...item, color } : item))
      : current.items;
    const itemChanged =
      updatedItems !== current.items && updatedItems.some((item, i) => item !== current.items[i]);
    if (current.color === color && !itemChanged) return current;
    return {
      ...current,
      color,
      ...(itemChanged
        ? {
            items: updatedItems,
            past: pushHistory(current.past, current.items),
            future: [],
          }
        : {}),
    };
  });
}

export function addVisualAnnotation(
  docKey: string,
  item: VisualAnnotationItem,
  options?: { readonly editImmediately?: boolean },
): void {
  const editImmediately = options?.editImmediately ?? true;
  writeDocumentState(docKey, (current) => ({
    ...current,
    active: true,
    items: [...current.items, item],
    selectedId: item.id,
    editingId: editImmediately ? item.id : null,
    past: pushHistory(current.past, current.items),
    future: [],
    showLastSent: false,
  }));
}

export function updateVisualAnnotation(
  docKey: string,
  id: string,
  updater: (item: VisualAnnotationItem) => VisualAnnotationItem,
  options?: { readonly recordHistory?: boolean },
): void {
  const recordHistory = options?.recordHistory ?? false;
  writeDocumentState(docKey, (current) => {
    let changed = false;
    const nextItems = current.items.map((item) => {
      if (item.id !== id) return item;
      const updated = updater(item);
      if (updated !== item) changed = true;
      return updated;
    });
    if (!changed) return current;
    return {
      ...current,
      items: nextItems,
      ...(recordHistory ? { past: pushHistory(current.past, current.items), future: [] } : {}),
    };
  });
}

export function snapshotAnnotationHistory(docKey: string): void {
  writeDocumentState(docKey, (current) => ({
    ...current,
    past: pushHistory(current.past, current.items),
    future: [],
  }));
}

export function deleteVisualAnnotation(docKey: string, id: string): void {
  writeDocumentState(docKey, (current) => {
    const nextItems = current.items.filter((item) => item.id !== id);
    if (nextItems.length === current.items.length) return current;
    return {
      ...current,
      items: nextItems,
      selectedId: current.selectedId === id ? null : current.selectedId,
      editingId: current.editingId === id ? null : current.editingId,
      past: pushHistory(current.past, current.items),
      future: [],
    };
  });
}

export function setSelectedAnnotationId(docKey: string, id: string | null): void {
  writeDocumentState(docKey, (current) =>
    current.selectedId === id ? current : { ...current, selectedId: id },
  );
}

export function setEditingAnnotationId(docKey: string, id: string | null): void {
  writeDocumentState(docKey, (current) =>
    current.editingId === id
      ? current
      : {
          ...current,
          editingId: id,
          ...(id !== null
            ? { selectedId: id }
            : current.tool !== "select"
              ? { selectedId: null }
              : {}),
        },
  );
}

export function undoVisualAnnotation(docKey: string): void {
  writeDocumentState(docKey, (current) => {
    if (current.past.length === 0) return current;
    const previous = current.past[current.past.length - 1]!;
    const stillHasSelected =
      current.selectedId !== null && previous.some((item) => item.id === current.selectedId);
    return {
      ...current,
      items: previous,
      past: current.past.slice(0, -1),
      future: [current.items, ...current.future].slice(0, MAX_HISTORY_ENTRIES),
      selectedId: stillHasSelected ? current.selectedId : null,
      editingId: null,
    };
  });
}

export function redoVisualAnnotation(docKey: string): void {
  writeDocumentState(docKey, (current) => {
    if (current.future.length === 0) return current;
    const [nextItems, ...restFuture] = current.future;
    if (!nextItems) return current;
    const stillHasSelected =
      current.selectedId !== null && nextItems.some((item) => item.id === current.selectedId);
    return {
      ...current,
      items: nextItems,
      past: pushHistory(current.past, current.items),
      future: restFuture,
      selectedId: stillHasSelected ? current.selectedId : null,
      editingId: null,
    };
  });
}

export function clearPageVisualAnnotations(docKey: string, pageIndex: number): void {
  writeDocumentState(docKey, (current) => {
    const nextItems = current.items.filter((item) => item.pageIndex !== pageIndex);
    if (nextItems.length === current.items.length) return current;
    return {
      ...current,
      items: nextItems,
      selectedId: null,
      editingId: null,
      past: pushHistory(current.past, current.items),
      future: [],
    };
  });
}

export function clearAllVisualAnnotations(docKey: string): void {
  writeDocumentState(docKey, (current) => {
    if (current.items.length === 0) return current;
    return {
      ...current,
      items: [],
      selectedId: null,
      editingId: null,
      past: pushHistory(current.past, current.items),
      future: [],
    };
  });
}

export function archiveSentVisualAnnotations(docKey: string): void {
  writeDocumentState(docKey, (current) => {
    if (current.items.length === 0) return current;
    return {
      ...current,
      lastSent: current.items,
      showLastSent: false,
      items: [],
      selectedId: null,
      editingId: null,
      past: [],
      future: [],
    };
  });
}

export function toggleShowLastSentAnnotations(docKey: string): void {
  writeDocumentState(docKey, (current) =>
    current.lastSent.length === 0 ? current : { ...current, showLastSent: !current.showLastSent },
  );
}

/** Test utility to reset store state between unit tests. */
export function resetVisualAnnotationStore(): void {
  documents.clear();
  for (const canvas of pageSnapshots.values()) {
    canvas.width = 0;
    canvas.height = 0;
  }
  pageSnapshots.clear();
}

const subscribeNever = () => () => undefined;

export function useDocumentAnnotationState(docKey: string | null): DocumentAnnotationState {
  const subscribe =
    docKey === null
      ? subscribeNever
      : (listener: () => void) => {
          let set = listenersByKey.get(docKey);
          if (!set) {
            set = new Set();
            listenersByKey.set(docKey, set);
          }
          set.add(listener);
          return () => {
            const existing = listenersByKey.get(docKey);
            if (!existing) return;
            existing.delete(listener);
            if (existing.size === 0) listenersByKey.delete(docKey);
          };
        };

  return useSyncExternalStore(
    subscribe,
    () => (docKey === null ? DEFAULT_DOCUMENT_STATE : readDocumentAnnotationState(docKey)),
    () => DEFAULT_DOCUMENT_STATE,
  );
}
