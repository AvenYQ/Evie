import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import {
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { isEditableFocused } from "~/lib/editableFocus";
import { useEnvironmentScope } from "~/state/session";
import { useWeftMessages } from "../i18n";
import {
  exportAnnotatedDocumentBatch,
  type CapturePageSource,
  type ExportedVisualAnnotationPage,
  type ExtractPageText,
} from "./visualAnnotationExport";
import {
  addVisualAnnotation,
  archiveSentVisualAnnotations,
  cacheVisualPageSnapshot,
  clearAllVisualAnnotations,
  clearPageVisualAnnotations,
  deleteVisualAnnotation,
  invalidateVisualPageSnapshots,
  readCachedVisualPageSnapshot,
  readDocumentAnnotationState,
  redoVisualAnnotation,
  setAnnotationActive,
  setAnnotationColor,
  setAnnotationTool,
  setEditingAnnotationId,
  setSelectedAnnotationId,
  snapshotAnnotationHistory,
  toggleAnnotationActive,
  toggleShowLastSentAnnotations,
  undoVisualAnnotation,
  updateVisualAnnotation,
  useDocumentAnnotationState,
  type DocumentAnnotationState,
} from "./visualAnnotationStore";
import {
  numberAnnotations,
  type NumberedVisualAnnotation,
  type VisualAnnotationColorId,
  type VisualAnnotationItem,
  type VisualAnnotationTool,
  type VisualDocumentKind,
  type VisualPageMetrics,
} from "./visualAnnotationTypes";

export interface VisualAnnotationSendItem {
  readonly annotation: PreviewAnnotationPayload;
  readonly image: ComposerImageAttachment | null;
}

export type SendVisualAnnotationsBatch = (
  items: ReadonlyArray<VisualAnnotationSendItem>,
) => Promise<boolean>;

interface VisualAnnotationHostValue {
  readonly docKey: string;
  readonly filePath: string;
  readonly displayName: string;
  readonly revisionKey: string;
  readonly visible: boolean;
  readonly canSend: boolean;
  readonly sendBatch: (items: ReadonlyArray<ExportedVisualAnnotationPage>) => Promise<boolean>;
  readonly attachBatch: (items: ReadonlyArray<ExportedVisualAnnotationPage>) => void;
}

const VisualAnnotationHostContext = createContext<VisualAnnotationHostValue | null>(null);

export function VisualAnnotationHostProvider(props: {
  readonly threadRef: ScopedThreadRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly filePath: string | null;
  readonly displayName: string | null;
  readonly revisionKey: string;
  readonly visible?: boolean | undefined;
  readonly canOperate?: boolean | undefined;
  readonly onSendAnnotations?: SendVisualAnnotationsBatch | undefined;
  readonly children: ReactNode;
}) {
  const envCanOperate = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthOrchestrationOperateScope,
  );
  const canOperate = props.canOperate ?? envCanOperate;
  const addPreviewAnnotation = useComposerDraftStore((store) => store.addPreviewAnnotation);
  const addImage = useComposerDraftStore((store) => store.addImage);

  const threadKey = scopedThreadKey(props.threadRef);
  const docKey = props.filePath ? `${threadKey}::${props.filePath}` : null;
  const lastRevisionRef = useRef<{ docKey: string | null; revisionKey: string }>({
    docKey,
    revisionKey: props.revisionKey,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidates cached clean page bitmaps when the underlying file updates on disk so exports never composite stale slides
  useEffect(() => {
    const prev = lastRevisionRef.current;
    if (prev.docKey === docKey && prev.revisionKey !== props.revisionKey && docKey !== null) {
      invalidateVisualPageSnapshots(docKey);
    }
    lastRevisionRef.current = { docKey, revisionKey: props.revisionKey };
  }, [docKey, props.revisionKey]);

  const {
    filePath,
    displayName,
    revisionKey,
    visible = true,
    composerDraftTarget,
    onSendAnnotations,
  } = props;
  const value: VisualAnnotationHostValue | null =
    !docKey || !filePath || !displayName
      ? null
      : {
          docKey,
          filePath,
          displayName,
          revisionKey,
          visible,
          canSend: canOperate && onSendAnnotations !== undefined,
          sendBatch: async (items) => {
            if (!onSendAnnotations || !canOperate) return false;
            return onSendAnnotations(
              items.map((entry) => ({ annotation: entry.annotation, image: entry.image })),
            );
          },
          attachBatch: (items) => {
            for (const entry of items) {
              addPreviewAnnotation(composerDraftTarget, entry.annotation);
              if (entry.image) {
                addImage(composerDraftTarget, entry.image);
              }
            }
          },
        };

  return (
    <VisualAnnotationHostContext.Provider value={value}>
      {props.children}
    </VisualAnnotationHostContext.Provider>
  );
}

export function useVisualAnnotationHost(): VisualAnnotationHostValue | null {
  return useContext(VisualAnnotationHostContext);
}

export interface VisualAnnotationSurfaceController {
  readonly docKey: string;
  readonly documentKind: VisualDocumentKind;
  readonly totalPages: number;
  readonly currentPage: number;
  readonly canSend: boolean;
  readonly sending: boolean;
  readonly state: DocumentAnnotationState;
  readonly numberedItems: ReadonlyArray<NumberedVisualAnnotation>;
  readonly numberedLastSent: ReadonlyArray<NumberedVisualAnnotation>;
  readonly annotatedPageCount: number;
  readonly toggleActive: () => void;
  readonly setActive: (active: boolean) => void;
  readonly setTool: (tool: VisualAnnotationTool) => void;
  readonly setColor: (color: VisualAnnotationColorId) => void;
  readonly addItem: (item: VisualAnnotationItem, editImmediately?: boolean) => void;
  readonly updateItem: (
    id: string,
    updater: (item: VisualAnnotationItem) => VisualAnnotationItem,
    recordHistory?: boolean,
  ) => void;
  readonly snapshotHistory: () => void;
  readonly deleteItem: (id: string) => void;
  readonly selectItem: (id: string | null) => void;
  readonly editItem: (id: string | null) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly clearPage: (pageIndex: number) => void;
  readonly clearAll: () => void;
  readonly toggleLastSent: () => void;
  readonly jumpToPage: (pageIndex: number) => void;
  readonly getPageAspect: (pageIndex: number) => number;
  readonly cachePageSnapshot: (
    pageIndex: number,
    source: HTMLCanvasElement | HTMLImageElement | null,
  ) => void;
  readonly sendToModel: () => Promise<void>;
  readonly attachToComposer: () => Promise<void>;
}

export function useVisualAnnotationSurface(input: {
  readonly documentKind: VisualDocumentKind;
  readonly totalPages: number;
  readonly currentPage: number;
  readonly onJumpToPage?: (pageIndex: number) => void;
  readonly getPageMetrics: (pageIndex: number) => VisualPageMetrics;
  readonly capturePage: CapturePageSource;
  readonly extractPageText?: ExtractPageText;
  readonly containerRef?: { readonly current: HTMLElement | null };
}): VisualAnnotationSurfaceController | null {
  const host = useVisualAnnotationHost();
  const t = useWeftMessages();
  const state = useDocumentAnnotationState(host?.docKey ?? null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);

  const numberedItems = numberAnnotations(state.items);
  const numberedLastSent = numberAnnotations(state.lastSent);
  const annotatedPageSet = new Set<number>();
  for (const item of state.items) annotatedPageSet.add(item.pageIndex);
  const annotatedPageCount = annotatedPageSet.size;

  const exportBatch = useEffectEvent(async () => {
    if (!host) return null;
    setEditingAnnotationId(host.docKey, null);
    const items = readDocumentAnnotationState(host.docKey).items;
    if (items.length === 0) return null;

    const controller = new AbortController();
    const captureWithFallback: CapturePageSource = async (pageIndex, signal) => {
      const fresh = await input.capturePage(pageIndex, signal).catch(() => null);
      if (fresh) return fresh;
      return readCachedVisualPageSnapshot(host.docKey, pageIndex);
    };
    return exportAnnotatedDocumentBatch({
      filePath: host.filePath,
      displayName: host.displayName,
      documentKind: input.documentKind,
      totalPages: input.totalPages,
      items,
      getPageMetrics: input.getPageMetrics,
      capturePage: captureWithFallback,
      ...(input.extractPageText ? { extractPageText: input.extractPageText } : {}),
      signal: controller.signal,
    });
  });

  const sendToModel = useEffectEvent(async () => {
    if (!host || sendingRef.current) return;
    if (!host.canSend) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: t.vaReadOnlySendHint,
        }),
      );
      return;
    }
    if (readDocumentAnnotationState(host.docKey).items.length === 0) return;

    sendingRef.current = true;
    setSending(true);
    try {
      const exported = await exportBatch();
      if (!exported || exported.items.length === 0) return;
      if (exported.truncatedPages > 0) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: t.vaAttachmentCapWarning(
              PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
              exported.totalAnnotatedPages,
            ),
          }),
        );
      }
      const ok = await host.sendBatch(exported.items);
      if (ok) {
        archiveSentVisualAnnotations(host.docKey);
        setAnnotationActive(host.docKey, false);
        toastManager.add(
          stackedThreadToast({
            type: "success",
            title: t.vaSentToast(exported.annotationCount, exported.items.length),
          }),
        );
      }
    } catch (error) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: t.vaExportFailedTitle,
          description: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  });

  const attachToComposer = useEffectEvent(async () => {
    if (!host || sendingRef.current) return;
    if (readDocumentAnnotationState(host.docKey).items.length === 0) return;

    sendingRef.current = true;
    setSending(true);
    try {
      const exported = await exportBatch();
      if (!exported || exported.items.length === 0) return;
      host.attachBatch(exported.items);
      archiveSentVisualAnnotations(host.docKey);
      setAnnotationActive(host.docKey, false);
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: t.vaAttachedToast(exported.items.length),
        }),
      );
    } catch (error) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: t.vaExportFailedTitle,
          description: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  });

  const handleScopedKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!host || !host.visible || !state.active) return;
    if (event.isComposing || event.keyCode === 229) return;
    const container = input.containerRef?.current;
    if (container?.closest("[inert]")) return;
    if (
      container &&
      typeof container.checkVisibility === "function" &&
      !container.checkVisibility({ visibilityProperty: true })
    ) {
      return;
    }
    const target = event.target instanceof Node ? event.target : null;
    if (
      container &&
      target &&
      target !== document.body &&
      !container.contains(target) &&
      !(target instanceof HTMLElement && target.closest("[data-weft-visual-annotation-bar]"))
    ) {
      return;
    }

    if (isEditableFocused(document.activeElement)) {
      return;
    }

    const mod = event.metaKey || event.ctrlKey;
    const lower = event.key.toLowerCase();

    if (mod && event.key === "Enter" && state.items.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      void sendToModel();
      return;
    }
    if (mod && lower === "z") {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) redoVisualAnnotation(host.docKey);
      else undoVisualAnnotation(host.docKey);
      return;
    }
    if (!mod && !event.altKey) {
      if (lower === "v") {
        event.preventDefault();
        setAnnotationTool(host.docKey, "select");
        return;
      }
      if (lower === "a") {
        event.preventDefault();
        setAnnotationTool(host.docKey, "arrow");
        return;
      }
      if (lower === "r") {
        event.preventDefault();
        setAnnotationTool(host.docKey, "rect");
        return;
      }
      if (lower === "b") {
        event.preventDefault();
        setAnnotationTool(host.docKey, "brush");
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && state.selectedId) {
        event.preventDefault();
        deleteVisualAnnotation(host.docKey, state.selectedId);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (state.editingId) setEditingAnnotationId(host.docKey, null);
        else if (state.selectedId) setSelectedAnnotationId(host.docKey, null);
        else setAnnotationActive(host.docKey, false);
      }
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds scoped keyboard shortcuts (tool switches, undo/redo, delete, Escape, Cmd+Enter) only while annotation mode is active
  useEffect(() => {
    if (!host || !host.visible || !state.active) return;
    const listener = (event: KeyboardEvent) => handleScopedKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [host, state.active]);

  if (!host) return null;

  return {
    docKey: host.docKey,
    documentKind: input.documentKind,
    totalPages: input.totalPages,
    currentPage: input.currentPage,
    canSend: host.canSend,
    sending,
    state,
    numberedItems,
    numberedLastSent,
    annotatedPageCount,
    toggleActive: () => toggleAnnotationActive(host.docKey),
    setActive: (active) => setAnnotationActive(host.docKey, active),
    setTool: (tool) => setAnnotationTool(host.docKey, tool),
    setColor: (color) => setAnnotationColor(host.docKey, color),
    addItem: (item, editImmediately) =>
      addVisualAnnotation(
        host.docKey,
        item,
        editImmediately === undefined ? undefined : { editImmediately },
      ),
    updateItem: (id, updater, recordHistory) =>
      updateVisualAnnotation(
        host.docKey,
        id,
        updater,
        recordHistory === undefined ? undefined : { recordHistory },
      ),
    snapshotHistory: () => snapshotAnnotationHistory(host.docKey),
    deleteItem: (id) => deleteVisualAnnotation(host.docKey, id),
    selectItem: (id) => setSelectedAnnotationId(host.docKey, id),
    editItem: (id) => setEditingAnnotationId(host.docKey, id),
    undo: () => undoVisualAnnotation(host.docKey),
    redo: () => redoVisualAnnotation(host.docKey),
    clearPage: (pageIndex) => clearPageVisualAnnotations(host.docKey, pageIndex),
    clearAll: () => clearAllVisualAnnotations(host.docKey),
    toggleLastSent: () => toggleShowLastSentAnnotations(host.docKey),
    jumpToPage: (pageIndex) => input.onJumpToPage?.(pageIndex),
    getPageAspect: (pageIndex) => {
      const metrics = input.getPageMetrics(pageIndex);
      if (metrics.widthPx > 0 && metrics.heightPx > 0) {
        return metrics.widthPx / metrics.heightPx;
      }
      return 16 / 9;
    },
    cachePageSnapshot: (pageIndex, source) => {
      if (source) cacheVisualPageSnapshot(host.docKey, pageIndex, source);
    },
    sendToModel: () => sendToModel(),
    attachToComposer: () => attachToComposer(),
  };
}
