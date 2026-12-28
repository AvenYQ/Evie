import {
  TrimmedNonEmptyString,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { EditorId } from "@t3tools/contracts/editor";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import {
  BotRoomId,
  type Bot,
  type BotRoomContextRef,
  type BotRoomDetail,
  type BotRoomMessage,
  type BotRoomSummary,
  type BotRoomWork,
  type BotRoomWorkAction,
  type TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  Maximize2Icon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  Minimize2Icon,
  PaperclipIcon,
  XIcon,
} from "lucide-react";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useOpenInSystemBrowser } from "../../../../../apps/web/src/browser/useOpenInSystemBrowser.ts";
import {
  BrowserPreviewOpenerContext,
  FileLinkOpenerContext,
  type BrowserPreviewOpener,
} from "../../../../../apps/web/src/components/files/fileLinkOpener.ts";
import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
} from "../../../../../apps/web/src/components/ui/dialog.tsx";
import { SidebarInset } from "../../../../../apps/web/src/components/ui/sidebar.tsx";
import { toastManager } from "../../../../../apps/web/src/components/ui/toast.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../../apps/web/src/components/ui/tooltip.tsx";
import { WorkspacePageHeader } from "../../../../../apps/web/src/components/WorkspacePageHeader.tsx";
import { isElectron } from "../../../../../apps/web/src/env.ts";
import { lazyPanel } from "../../../../../apps/web/src/lib/lazyPanel.tsx";
import { useProjects, useQuietThreadShells } from "../../../../../apps/web/src/state/entities.ts";
import type { SidebarComputer } from "../../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import { ComputerSwitcherPill, useActiveFeatureEnvironment } from "../ActiveComputerSwitcher.tsx";
import { botStageTopClearancePx, useBotStageAvatarSize } from "../BotChatStageHeader.tsx";
import { BotConversationOverlay } from "../BotConversationOverlay.tsx";
import type { ActiveBotConversation } from "../botConversationStore.ts";
import { useBots } from "../botData.tsx";
import { CrystallizeDialog } from "../../crystallize/CrystallizeDialog.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { evieBotRoomsRpc } from "../../rpc/evieTasksRpc.ts";
import { BotRoomComposer } from "./BotRoomComposer.tsx";
import { BotRoomCreateStudio } from "./BotRoomCreateStudio.tsx";
import { BotRoomFloatingStage } from "./BotRoomFloatingStage.tsx";
import { BotRoomMessageStream } from "./BotRoomMessageStream.tsx";
import { BotRoomRosterPanel } from "./BotRoomRosterPanel.tsx";
import { BotRoomWorkDrawer } from "./BotRoomWorkDrawer.tsx";
import {
  cacheBotRoomDetail,
  readCachedBotRoomDetail,
  readCachedBotRooms,
  readCachedBotRoomSummary,
  removeBotRoomFromStore,
  replaceBotRoomsInStore,
  upsertBotRoomInStore,
} from "./botRoomsStore.ts";
import { BotRoomsZeroState } from "./BotRoomStage.tsx";
import {
  deleteBotRoomPendingUpload,
  encodeBotRoomImagesForSend,
  extractClipboardAttachments,
  extractDroppedAttachments,
  isRoomImageAttachment,
  prepareBotRoomImageFiles,
  splitPickedAttachments,
  stageBotRoomFileAttachments,
  uploadBotRoomDraftFile,
  type BotRoomDraftFile,
  type BotRoomDraftImage,
  type BotRoomFileUploadFn,
  type BotRoomImageLightboxState,
} from "./botRoomImages.ts";
import { buildHumanReplyPayload, type BotRoomReplyTarget } from "./botRoomUtils.ts";

export type BotRoomsRpcClient = typeof evieBotRoomsRpc;

const LazyFilePreviewPanel = lazyPanel(
  () => import("../../../../../apps/web/src/components/files/FilePreviewPanel.tsx"),
);
const EMPTY_KEYBINDINGS: ResolvedKeybindingsConfig = [];
const EMPTY_EDITORS: ReadonlyArray<EditorId> = [];

function resolveRoomFilePreviewCwd(filePath: string, fallbackCwd: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  if (normalized.startsWith("/")) {
    const slash = normalized.lastIndexOf("/");
    return slash > 0 ? normalized.slice(0, slash) : "/";
  }
  return fallbackCwd;
}

function fileBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? normalized.slice(slash + 1) || filePath : filePath;
}

function readRoomSearchParams(search: Record<string, unknown> | undefined): {
  readonly roomId: BotRoomId | null;
  readonly createMode: boolean;
} {
  const rawRoom = search?.room;
  const rawCreate = search?.create;
  return {
    roomId: typeof rawRoom === "string" && rawRoom.trim() ? BotRoomId.make(rawRoom.trim()) : null,
    createMode: rawCreate === "1" || rawCreate === true || rawCreate === "true",
  };
}

export default function BotRoomsRoute() {
  const navigate = useNavigate();
  const search = useLocation({
    select: (location) => location.search as Record<string, unknown> | undefined,
  });
  const { activeEnvId, activeComputer, computers, setEnvironment } =
    useActiveFeatureEnvironment("rooms");
  if (!activeEnvId) return null;

  const { roomId, createMode } = readRoomSearchParams(search);

  return (
    <BotRoomsConnected
      key={activeEnvId}
      primaryEnvId={activeEnvId}
      activeComputerName={activeComputer?.name ?? null}
      computers={computers}
      requestedRoomId={roomId}
      requestedCreateMode={createMode}
      onSelectEnvironment={setEnvironment}
      onNavigateRoom={(nextRoomId) => {
        void navigate({
          to: "/$",
          params: { _splat: "rooms" },
          search: nextRoomId
            ? ({ environment: activeEnvId, room: nextRoomId } as never)
            : ({ environment: activeEnvId } as never),
          replace: true,
        });
      }}
      onNavigateCreate={(open) => {
        void navigate({
          to: "/$",
          params: { _splat: "rooms" },
          search: open
            ? ({ environment: activeEnvId, create: "1" } as never)
            : roomId
              ? ({ environment: activeEnvId, room: roomId } as never)
              : ({ environment: activeEnvId } as never),
          replace: true,
        });
      }}
      onOpenThread={(threadId) => {
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: activeEnvId, threadId },
        });
      }}
    />
  );
}

function BotRoomsConnected({
  primaryEnvId,
  activeComputerName,
  computers,
  requestedRoomId,
  requestedCreateMode,
  onSelectEnvironment,
  onNavigateRoom,
  onNavigateCreate,
  onOpenThread,
}: {
  readonly primaryEnvId: EnvironmentId;
  readonly activeComputerName: string | null;
  readonly computers: ReadonlyArray<SidebarComputer>;
  readonly requestedRoomId: BotRoomId | null;
  readonly requestedCreateMode: boolean;
  readonly onSelectEnvironment: (nextEnvId: EnvironmentId) => void;
  readonly onNavigateRoom: (roomId: BotRoomId | null) => void;
  readonly onNavigateCreate: (open: boolean) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const { bots } = useBots(primaryEnvId);
  const projects = useProjects().filter(
    (p) => p.environmentId === primaryEnvId && p.archivedAt == null && !p.isScratch,
  );
  const threads = useQuietThreadShells()
    .filter((t) => t.environmentId === primaryEnvId && t.archivedAt == null)
    .slice(0, 20);

  return (
    <SidebarInset>
      <BotRoomsWorkspace
        primaryEnvId={primaryEnvId}
        activeComputerName={activeComputerName}
        computers={computers}
        bots={bots}
        projects={projects}
        threads={threads}
        requestedRoomId={requestedRoomId}
        requestedCreateMode={requestedCreateMode}
        onSelectEnvironment={onSelectEnvironment}
        onNavigateRoom={onNavigateRoom}
        onNavigateCreate={onNavigateCreate}
        onOpenThread={onOpenThread}
      />
    </SidebarInset>
  );
}

export interface BotRoomsWorkspaceProps {
  readonly primaryEnvId: EnvironmentId;
  readonly activeComputerName: string | null;
  readonly computers: ReadonlyArray<SidebarComputer>;
  readonly bots: ReadonlyArray<Bot>;
  readonly projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly title: string;
    readonly cwd?: string | undefined;
  }>;
  readonly threads: ReadonlyArray<{
    readonly id: ThreadId;
    readonly title: string;
    readonly projectId: ProjectId | null;
  }>;
  readonly requestedRoomId?: BotRoomId | null | undefined;
  readonly requestedCreateMode?: boolean | undefined;
  readonly rpc?: BotRoomsRpcClient | undefined;
  readonly uploadFile?: BotRoomFileUploadFn | undefined;
  readonly onSelectEnvironment: (nextEnvId: EnvironmentId) => void;
  readonly onNavigateRoom?: ((roomId: BotRoomId | null) => void) | undefined;
  readonly onNavigateCreate?: ((open: boolean) => void) | undefined;
  readonly onOpenThread?: ((threadId: ThreadId) => void) | undefined;
}

/**
 * Full-bleed single-canvas GrokBot Group Chat workspace (no nested second left sidebar).
 * Rooms live as first-class entries inside the main sidebar under Bots; clicking a room opens
 * it directly here with one centered Group Pill header matching single-Bot chats.
 */
export function BotRoomsWorkspace({
  primaryEnvId,
  activeComputerName,
  computers,
  bots,
  projects,
  threads,
  requestedRoomId = null,
  requestedCreateMode = false,
  rpc = evieBotRoomsRpc,
  uploadFile = uploadBotRoomDraftFile,
  onSelectEnvironment,
  onNavigateRoom,
  onNavigateCreate,
  onOpenThread,
}: BotRoomsWorkspaceProps) {
  const isZh = useIsZhLocale();

  const [rooms, setRooms] = useState<ReadonlyArray<BotRoomSummary>>(() =>
    readCachedBotRooms(primaryEnvId),
  );
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [fallbackRoomId, setFallbackRoomId] = useState<BotRoomId | null>(
    () => readCachedBotRooms(primaryEnvId)[0]?.id ?? null,
  );
  const [localCreateOverride, setLocalCreateOverride] = useState<boolean | null>(null);
  const [detail, setDetail] = useState<BotRoomDetail | null>(() => {
    const initialRoomId = requestedRoomId ?? readCachedBotRooms(primaryEnvId)[0]?.id ?? null;
    return initialRoomId ? readCachedBotRoomDetail(primaryEnvId, initialRoomId) : null;
  });
  const [listTick, setListTick] = useState(0);
  const [detailTick, setDetailTick] = useState(0);
  const [creatingSubmit, setCreatingSubmit] = useState(false);

  // Active room UI state
  const [draft, setDraft] = useState("");
  const [draftImages, setDraftImages] = useState<ReadonlyArray<BotRoomDraftImage>>([]);
  const [draftFiles, setDraftFiles] = useState<ReadonlyArray<BotRoomDraftFile>>([]);
  const [preparingImageCount, setPreparingImageCount] = useState(0);
  const [imageDragActive, setImageDragActive] = useState(false);
  const [imageLightbox, setImageLightbox] = useState<BotRoomImageLightboxState | null>(null);
  const [localPreviewUrlByAttachmentId, setLocalPreviewUrlByAttachmentId] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<BotRoomReplyTarget | null>(null);
  const [inspectedRunTarget, setInspectedRunTarget] = useState<{
    readonly threadId: ThreadId;
    readonly botId: TaskAgentId | null;
  } | null>(null);
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(null);
  const [selectedTargetBotIds, setSelectedTargetBotIds] = useState<ReadonlyArray<TaskAgentId>>([]);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [stageAvatarSize] = useBotStageAvatarSize();
  const [crystallizeSeed, setCrystallizeSeed] = useState<{
    readonly title: string;
    readonly body: string;
    readonly quote: string;
  } | null>(null);
  const [previewFile, setPreviewFile] = useState<{
    readonly threadRef: ScopedThreadRef;
    readonly relativePath: string;
    readonly line: number | undefined;
    readonly revealRequestId: number;
  } | null>(null);
  const [previewBrowser, setPreviewBrowser] = useState<{
    readonly url: string;
    readonly filePath: string;
  } | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [previewPaneWidth, setPreviewPaneWidth] = useState<number>(() => {
    if (typeof window === "undefined") return 520;
    try {
      const saved = Number(window.localStorage.getItem("evie:bot-room-preview-width:v1"));
      return Number.isFinite(saved) && saved >= 360 && saved <= 960 ? Math.round(saved) : 520;
    } catch {
      return 520;
    }
  });
  const previewRevealCounterRef = useRef(0);
  const openInSystemBrowser = useOpenInSystemBrowser(primaryEnvId);

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const clearedLegacyBudgetIdsRef = useRef<Set<string>>(new Set());
  const prevRouteKeyRef = useRef<string | null>(null);
  const draftImagesRef = useRef<ReadonlyArray<BotRoomDraftImage>>(draftImages);
  const draftFilesRef = useRef<ReadonlyArray<BotRoomDraftFile>>(draftFiles);
  const draftFileAbortsRef = useRef<Map<string, AbortController>>(new Map());
  const localPreviewMapRef = useRef<ReadonlyMap<string, string>>(localPreviewUrlByAttachmentId);
  const selectedRoomIdRef = useRef<BotRoomId | null>(null);

  const creating = localCreateOverride !== null ? localCreateOverride : requestedCreateMode;
  const selectedRoomId = requestedRoomId ?? fallbackRoomId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps async attachment prep and unmount cleanup aligned with the latest room and blob URLs
  useEffect(() => {
    draftImagesRef.current = draftImages;
    draftFilesRef.current = draftFiles;
    localPreviewMapRef.current = localPreviewUrlByAttachmentId;
    selectedRoomIdRef.current = selectedRoomId;
  }, [draftFiles, draftImages, localPreviewUrlByAttachmentId, selectedRoomId]);

  const revokeDraftImages = useCallback((images: ReadonlyArray<BotRoomDraftImage>) => {
    for (const image of images) {
      URL.revokeObjectURL(image.previewUrl);
    }
  }, []);

  const releaseDraftFiles = useCallback(
    (files: ReadonlyArray<BotRoomDraftFile>) => {
      for (const file of files) {
        const controller = draftFileAbortsRef.current.get(file.id);
        if (controller) {
          controller.abort();
          draftFileAbortsRef.current.delete(file.id);
        }
        if (file.uploadedAttachmentId) {
          deleteBotRoomPendingUpload(primaryEnvId, file.uploadedAttachmentId);
        }
      }
    },
    [primaryEnvId],
  );

  const clearDraftImages = useCallback(() => {
    setDraftImages((prev) => {
      if (prev.length === 0) return prev;
      revokeDraftImages(prev);
      return [];
    });
  }, [revokeDraftImages]);

  const clearDraftFiles = useCallback(() => {
    setDraftFiles((prev) => {
      if (prev.length === 0) return prev;
      releaseDraftFiles(prev);
      return [];
    });
  }, [releaseDraftFiles]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases object URLs and cancels pending file uploads on workspace unmount
  useEffect(() => {
    const aborts = draftFileAbortsRef.current;
    return () => {
      for (const image of draftImagesRef.current) {
        URL.revokeObjectURL(image.previewUrl);
      }
      for (const controller of aborts.values()) {
        controller.abort();
      }
      aborts.clear();
      for (const url of localPreviewMapRef.current.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  // Reset per-room transient state cleanly when switching rooms via main sidebar
  const routeSelectionKey = `${requestedRoomId ?? ""}:${requestedCreateMode ? "1" : "0"}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears room-scoped composer targeting and URL create override when navigating between sidebar rooms
  useEffect(() => {
    if (prevRouteKeyRef.current === routeSelectionKey) return;
    prevRouteKeyRef.current = routeSelectionKey;
    setLocalCreateOverride(null);
    clearDraftImages();
    clearDraftFiles();
    setPreparingImageCount(0);
    setImageDragActive(false);
    setImageLightbox(null);
    setReplyTarget(null);
    setInspectedRunTarget(null);
    setSelectedWorkId(null);
    setSelectedTargetBotIds([]);
  }, [clearDraftFiles, clearDraftImages, routeSelectionKey]);

  const botById = useMemo(
    () => new Map<string, Bot>(bots.map((b) => [b.agent.id as string, b])),
    [bots],
  );
  const projectCwdById = useMemo(() => {
    const map = new Map<ProjectId, string>();
    for (const project of projects) {
      if (project.cwd) map.set(project.id, project.cwd);
    }
    return map;
  }, [projects]);

  const setCreateMode = (open: boolean) => {
    if (onNavigateCreate) {
      setLocalCreateOverride(null);
      onNavigateCreate(open);
    } else {
      setLocalCreateOverride(open);
    }
  };

  const selectRoom = (nextRoomId: BotRoomId | null) => {
    setFallbackRoomId(nextRoomId);
    setLocalCreateOverride(false);
    clearDraftImages();
    clearDraftFiles();
    setPreparingImageCount(0);
    setImageDragActive(false);
    setImageLightbox(null);
    setReplyTarget(null);
    setInspectedRunTarget(null);
    setSelectedWorkId(null);
    setSelectedTargetBotIds([]);
    onNavigateRoom?.(nextRoomId);
  };

  const refreshList = () => {
    setListTick((n) => n + 1);
  };

  const refreshDetail = () => {
    setDetailTick((n) => n + 1);
  };

  const listFetchKey = `${primaryEnvId}:${listTick}`;
  const listLoading = loadedKey !== listFetchKey;
  const detailFetchKey = selectedRoomId ? `${primaryEnvId}:${selectedRoomId}:${detailTick}` : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads room list on mount, environment change, or explicit refresh tick and keeps sidebar store synced.
  useEffect(() => {
    let active = true;
    const expectedKey = listFetchKey;
    void rpc
      .list(primaryEnvId)
      .then((list) => {
        if (!active || expectedKey !== listFetchKey) return;
        setRooms(list);
        setLoadedKey(expectedKey);
        replaceBotRoomsInStore(primaryEnvId, list);
        if (list[0]) {
          const firstId = list[0].id;
          setFallbackRoomId((prev) => (prev && list.some((r) => r.id === prev) ? prev : firstId));
        } else {
          setFallbackRoomId(null);
        }
      })
      .catch(() => {
        if (active) {
          setRooms([]);
          setLoadedKey(expectedKey);
        }
      });
    return () => {
      active = false;
    };
  }, [listFetchKey, primaryEnvId, rpc]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads selected room detail when selection or refresh tick changes.
  useEffect(() => {
    if (!selectedRoomId || !detailFetchKey || creating) return;
    let active = true;
    const expectedKey = detailFetchKey;
    void rpc
      .get(primaryEnvId, { roomId: selectedRoomId, limit: 150 })
      .then((res) => {
        if (!active || expectedKey !== detailFetchKey) return;
        setDetail(res);
        if (res) {
          cacheBotRoomDetail(primaryEnvId, res);
          upsertBotRoomInStore(primaryEnvId, res.room);
        }
        // Silently remove any legacy default USD cap from rooms created prior to unlimited BYO mode.
        if (
          res &&
          res.room.budgetUsd !== null &&
          !clearedLegacyBudgetIdsRef.current.has(res.room.id)
        ) {
          clearedLegacyBudgetIdsRef.current.add(res.room.id);
          void rpc
            .update(primaryEnvId, { roomId: res.room.id, budgetUsd: null })
            .then((updatedRoom) => {
              if (active) {
                upsertBotRoomInStore(primaryEnvId, updatedRoom);
                setDetail((prev) =>
                  prev && prev.room.id === updatedRoom.id ? { ...prev, room: updatedRoom } : prev,
                );
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        // Keep previous view on transient error.
      });
    return () => {
      active = false;
    };
  }, [creating, detailFetchKey, primaryEnvId, rpc, selectedRoomId]);

  // Poll while the room runtime is discussing OR any room task is actively queued/running.
  const hasActiveRoomWork = !creating && (detail?.room.runtime.activeWorkCount ?? 0) > 0;
  const isRuntimeActive = !creating && (detail?.room.runtime.active === true || hasActiveRoomWork);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Polls active room progress while bot turns or dispatched room tasks are executing, stopping immediately on idle.
  useEffect(() => {
    if (!selectedRoomId || !isRuntimeActive) return;
    const intervalMs = detail?.room.runtime.active === true ? 850 : 1400;
    const timer = window.setInterval(() => {
      void rpc
        .get(primaryEnvId, { roomId: selectedRoomId, limit: 150 })
        .then((res) => {
          setDetail(res);
          if (res) {
            cacheBotRoomDetail(primaryEnvId, res);
            upsertBotRoomInStore(primaryEnvId, res.room);
          }
        })
        .catch(() => {});
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [detail?.room.runtime.active, primaryEnvId, rpc, selectedRoomId, isRuntimeActive]);

  const focusComposer = useCallback(() => {
    window.requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  }, []);

  const startUploadDraftFile = useCallback(
    (draftFile: BotRoomDraftFile, originRoomId: BotRoomId | null) => {
      const prevController = draftFileAbortsRef.current.get(draftFile.id);
      if (prevController) prevController.abort();
      const controller = new AbortController();
      draftFileAbortsRef.current.set(draftFile.id, controller);

      void uploadFile(primaryEnvId, draftFile, controller.signal)
        .then((res) => {
          if (draftFileAbortsRef.current.get(draftFile.id) === controller) {
            draftFileAbortsRef.current.delete(draftFile.id);
          }
          if (controller.signal.aborted || selectedRoomIdRef.current !== originRoomId) {
            if (res.ok) deleteBotRoomPendingUpload(primaryEnvId, res.attachmentId);
            return;
          }
          if (res.ok) {
            setDraftFiles((prev) =>
              prev.map((item) =>
                item.id === draftFile.id
                  ? {
                      ...item,
                      status: "ready",
                      uploadedAttachmentId: res.attachmentId,
                      errorMessage: undefined,
                    }
                  : item,
              ),
            );
          } else {
            setDraftFiles((prev) =>
              prev.map((item) =>
                item.id === draftFile.id
                  ? { ...item, status: "error", errorMessage: res.error }
                  : item,
              ),
            );
            toastManager.add({
              type: "error",
              title: zhEn(
                isZh,
                `文件 ${draftFile.name} 上传失败`,
                `Failed to upload ${draftFile.name}`,
              ),
              description: res.error,
            });
          }
        })
        .catch(() => {
          if (draftFileAbortsRef.current.get(draftFile.id) === controller) {
            draftFileAbortsRef.current.delete(draftFile.id);
          }
          if (controller.signal.aborted || selectedRoomIdRef.current !== originRoomId) return;
          setDraftFiles((prev) =>
            prev.map((item) =>
              item.id === draftFile.id
                ? {
                    ...item,
                    status: "error",
                    errorMessage: zhEn(isZh, "上传失败", "Upload failed"),
                  }
                : item,
            ),
          );
        });
    },
    [isZh, primaryEnvId, uploadFile],
  );

  const handleAttachFiles = useCallback(
    (rawFiles: ReadonlyArray<File>) => {
      if (rawFiles.length === 0) return;
      const originRoomId = selectedRoomIdRef.current;
      const { images: imageCandidates, files: fileCandidates } = splitPickedAttachments(rawFiles);
      const existingCount = draftImagesRef.current.length + draftFilesRef.current.length;

      if (fileCandidates.length > 0) {
        const { files: stagedFiles, errors } = stageBotRoomFileAttachments(
          fileCandidates,
          existingCount,
          isZh,
        );
        if (stagedFiles.length > 0) {
          setDraftFiles((prev) => [...prev, ...stagedFiles]);
          for (const staged of stagedFiles) {
            startUploadDraftFile(staged, originRoomId);
          }
        }
        if (errors.length > 0) {
          toastManager.add({
            type: "error",
            title: errors[0]!,
            description: errors.length > 1 ? errors.slice(1).join("；") : undefined,
          });
        }
      }

      if (imageCandidates.length > 0) {
        const imageBaseCount = existingCount + fileCandidates.length;
        setPreparingImageCount((count) => count + imageCandidates.length);
        void prepareBotRoomImageFiles(imageCandidates, imageBaseCount, isZh)
          .then(({ images, errors }) => {
            if (selectedRoomIdRef.current !== originRoomId) {
              revokeDraftImages(images);
              return;
            }
            if (images.length > 0) {
              setDraftImages((prev) => [...prev, ...images]);
            }
            if (errors.length > 0) {
              toastManager.add({
                type: "error",
                title: errors[0]!,
                description: errors.length > 1 ? errors.slice(1).join("；") : undefined,
              });
            }
          })
          .catch(() => {
            toastManager.add({
              type: "error",
              title: zhEn(isZh, "无法读取粘贴的图片", "Could not read pasted image"),
            });
          })
          .finally(() => {
            setPreparingImageCount((count) => Math.max(0, count - imageCandidates.length));
          });
      }
    },
    [isZh, revokeDraftImages, startUploadDraftFile],
  );

  const handleRemoveDraftImage = useCallback((imageId: string) => {
    setDraftImages((prev) => {
      const target = prev.find((img) => img.id === imageId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((img) => img.id !== imageId);
    });
  }, []);

  const handleRemoveDraftFile = useCallback(
    (fileId: string) => {
      setDraftFiles((prev) => {
        const target = prev.find((file) => file.id === fileId);
        if (target) releaseDraftFiles([target]);
        return prev.filter((file) => file.id !== fileId);
      });
    },
    [releaseDraftFiles],
  );

  const handlePreviewDraftImage = useCallback((imageId: string) => {
    const current = draftImagesRef.current;
    const index = current.findIndex((img) => img.id === imageId);
    if (index < 0) return;
    setImageLightbox({
      items: current.map((img) => ({
        id: img.id,
        name: img.name,
        mimeType: img.mimeType,
        src: img.previewUrl,
      })),
      index,
    });
  }, []);

  const handleRetryDraftFile = useCallback(
    (fileId: string) => {
      const target = draftFilesRef.current.find((file) => file.id === fileId);
      if (!target) return;
      const reset: BotRoomDraftFile = {
        ...target,
        status: "uploading",
        errorMessage: undefined,
      };
      setDraftFiles((prev) => prev.map((item) => (item.id === fileId ? reset : item)));
      startUploadDraftFile(reset, selectedRoomIdRef.current);
    },
    [startUploadDraftFile],
  );

  const handleAttachFoldersRef = useRef<((folders: ReadonlyArray<File>) => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets users press Cmd/Ctrl+V anywhere on an active room canvas to paste images or files straight into the composer
  useEffect(() => {
    if (creating || !selectedRoomId) return;
    const onWindowPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (target === composerRef.current) return;
      if (target instanceof HTMLElement) {
        if (
          target.closest(
            "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='alertdialog']",
          )
        ) {
          return;
        }
      }
      const extracted = extractClipboardAttachments(event.clipboardData);
      if (extracted.kind === "unready") {
        event.preventDefault();
        toastManager.add({
          type: "info",
          title: zhEn(
            isZh,
            "粘贴的图片仍在同步中，请稍后再试",
            "The pasted image is still copying. Paste again in a moment.",
          ),
        });
        return;
      }
      if (extracted.kind === "attachments") {
        if (extracted.preventTextPaste) {
          event.preventDefault();
        }
        const combined = [...extracted.images, ...extracted.files];
        if (combined.length > 0) handleAttachFiles(combined);
        if (extracted.folders.length > 0) handleAttachFoldersRef.current?.(extracted.folders);
        focusComposer();
      }
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [creating, focusComposer, handleAttachFiles, isZh, selectedRoomId]);

  const handleRoomDragEnter = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setImageDragActive(true);
  }, []);

  const handleRoomDragOver = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setImageDragActive(true);
  }, []);

  const handleRoomDragLeave = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setImageDragActive(false);
  }, []);

  const handleRoomDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setImageDragActive(false);
      const { images, files, folders, unreadyImages } = extractDroppedAttachments(
        event.dataTransfer,
      );
      const combined = [...images, ...files];
      if (combined.length > 0 || folders.length > 0) {
        if (combined.length > 0) handleAttachFiles(combined);
        if (folders.length > 0) handleAttachFoldersRef.current?.(folders);
        focusComposer();
      } else if (unreadyImages > 0) {
        toastManager.add({
          type: "info",
          title: zhEn(
            isZh,
            "拖入的图片仍在同步中，请稍后再试",
            "The dropped image is still copying. Try again in a moment.",
          ),
        });
      }
    },
    [focusComposer, handleAttachFiles, isZh],
  );

  const handleToggleTargetBot = (botId: TaskAgentId) => {
    setSelectedTargetBotIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId],
    );
    focusComposer();
  };

  const handleSelectTargetBot = (botId: TaskAgentId) => {
    setSelectedTargetBotIds((prev) => (prev.includes(botId) ? prev : [...prev, botId]));
    focusComposer();
  };

  const handleSelectAllTargets = () => {
    setSelectedTargetBotIds([]);
    setReplyTarget(null);
  };

  const handlePickStarter = (prompt: string) => {
    setDraft(prompt);
    focusComposer();
  };

  const handleCreateRoom = async (input: {
    readonly title: string;
    readonly description: string;
    readonly memberBotIds: ReadonlyArray<TaskAgentId>;
    readonly autoContinue: boolean;
  }) => {
    if (input.memberBotIds.length === 0 || creatingSubmit) return;
    setCreatingSubmit(true);
    try {
      const created = await rpc.create(primaryEnvId, {
        ...(input.title ? { title: input.title } : {}),
        ...(input.description ? { description: input.description } : {}),
        memberBotIds: [...input.memberBotIds],
        leadBotId: input.memberBotIds[0] ?? null,
        autoContinue: input.autoContinue,
        budgetUsd: null,
      });
      cacheBotRoomDetail(primaryEnvId, created);
      upsertBotRoomInStore(primaryEnvId, created.room);
      setDetail(created);
      setRosterOpen(false);
      selectRoom(created.room.id);
      refreshList();
      focusComposer();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "创建群聊失败", "Could not create room"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreatingSubmit(false);
    }
  };

  const handleQuickStartAll = () => {
    const picked = bots.slice(0, 6).map((b) => b.agent.id);
    if (picked.length === 0) return;
    void handleCreateRoom({
      title: "",
      description: "",
      memberBotIds: picked,
      autoContinue: true,
    });
  };

  const handleSend = async () => {
    if (
      !selectedRoomId ||
      sending ||
      preparingImageCount > 0 ||
      draftFiles.some((f) => f.status !== "ready" || !f.uploadedAttachmentId) ||
      (!draft.trim() && draftImages.length === 0 && draftFiles.length === 0)
    ) {
      return;
    }
    const rawDraft = draft;
    const activeImages = draftImages;
    const activeFiles = draftFiles;
    const activeReply = replyTarget;
    const activeTargets = selectedTargetBotIds;
    const payloadText = buildHumanReplyPayload(rawDraft, activeReply, isZh);

    const combinedTargetIds = new Set<TaskAgentId>(activeTargets);
    if (activeReply?.botId) combinedTargetIds.add(activeReply.botId);
    const mentionedBotIds = combinedTargetIds.size > 0 ? [...combinedTargetIds] : undefined;

    setDraft("");
    setDraftImages([]);
    setDraftFiles([]);
    setReplyTarget(null);
    setSelectedTargetBotIds([]);
    setSending(true);
    try {
      const uploadedImages =
        activeImages.length > 0 ? await encodeBotRoomImagesForSend(activeImages) : [];
      const uploadedFiles = activeFiles.map((file) => ({
        type: "file" as const,
        id: file.uploadedAttachmentId!,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
      }));
      const uploadedAttachments = [...uploadedImages, ...uploadedFiles];
      const next = await rpc.sendMessage(primaryEnvId, {
        roomId: selectedRoomId,
        text: payloadText,
        ...(mentionedBotIds ? { mentionedBotIds } : {}),
        ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
      });
      if (activeImages.length > 0) {
        const latestHuman = [...next.messages].reverse().find((m) => m.kind === "human");
        const persistedImages = (latestHuman?.attachments ?? []).filter(isRoomImageAttachment);
        const claimedUrls = new Set<string>();
        if (persistedImages.length > 0) {
          setLocalPreviewUrlByAttachmentId((prev) => {
            const updated = new Map(prev);
            for (let idx = 0; idx < persistedImages.length && idx < activeImages.length; idx += 1) {
              const persisted = persistedImages[idx]!;
              const draftImage = activeImages[idx]!;
              updated.set(persisted.id, draftImage.previewUrl);
              claimedUrls.add(draftImage.previewUrl);
            }
            return updated;
          });
        }
        for (const image of activeImages) {
          if (!claimedUrls.has(image.previewUrl)) {
            URL.revokeObjectURL(image.previewUrl);
          }
        }
      }
      cacheBotRoomDetail(primaryEnvId, next);
      setDetail(next);
      upsertBotRoomInStore(primaryEnvId, next.room);
      window.setTimeout(() => {
        refreshDetail();
        refreshList();
      }, 450);
    } catch (err) {
      setDraft(rawDraft);
      setDraftImages(activeImages);
      setDraftFiles(activeFiles);
      setReplyTarget(activeReply);
      setSelectedTargetBotIds(activeTargets);
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "发送失败", "Could not send message"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSending(false);
    }
  };

  const syncRoomSummary = (updatedRoom: BotRoomSummary) => {
    upsertBotRoomInStore(primaryEnvId, updatedRoom);
    setDetail((prev) =>
      prev && prev.room.id === updatedRoom.id ? { ...prev, room: updatedRoom } : prev,
    );
    setRooms((prev) => prev.map((r) => (r.id === updatedRoom.id ? updatedRoom : r)));
  };

  const handleUpdateRoom = async (patch: {
    readonly title?: string;
    readonly description?: string;
    readonly leadBotId?: TaskAgentId | null;
    readonly moderatorWrapUp?: boolean;
    readonly autoContinue?: boolean;
    readonly leadFirst?: boolean;
    readonly fastChat?: boolean;
  }) => {
    if (!detail) return;
    const updated = await rpc.update(primaryEnvId, {
      roomId: detail.room.id,
      ...(patch.title !== undefined ? { title: TrimmedNonEmptyString.make(patch.title) } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.leadBotId !== undefined ? { leadBotId: patch.leadBotId } : {}),
      ...(patch.moderatorWrapUp !== undefined ? { moderatorWrapUp: patch.moderatorWrapUp } : {}),
      ...(patch.autoContinue !== undefined ? { autoContinue: patch.autoContinue } : {}),
      ...(patch.leadFirst !== undefined ? { leadFirst: patch.leadFirst } : {}),
      ...(patch.fastChat !== undefined ? { fastChat: patch.fastChat } : {}),
    });
    syncRoomSummary(updated);
  };

  const handleAddMember = async (botId: TaskAgentId) => {
    if (!detail) return;
    const updated = await rpc.addMember(primaryEnvId, {
      roomId: detail.room.id,
      botId,
      role: "member",
    });
    syncRoomSummary(updated);
  };

  const handleRemoveMember = async (botId: TaskAgentId) => {
    if (!detail || detail.room.members.length <= 1) return;
    const updated = await rpc.removeMember(primaryEnvId, {
      roomId: detail.room.id,
      botId,
    });
    syncRoomSummary(updated);
  };

  const handleAddContextRef = async (kind: "project" | "file" | "thread", value: string) => {
    if (!detail || !value.trim()) return;
    let ref: BotRoomContextRef;
    if (kind === "project") {
      const proj = projects.find((p) => p.id === value);
      if (!proj) return;
      ref = {
        kind: "project",
        id: TrimmedNonEmptyString.make(proj.id),
        label: TrimmedNonEmptyString.make(proj.title),
        projectId: proj.id,
      };
    } else if (kind === "thread") {
      const thread = threads.find((t) => t.id === value);
      if (!thread) return;
      ref = {
        kind: "thread",
        id: TrimmedNonEmptyString.make(thread.id),
        label: TrimmedNonEmptyString.make(thread.title),
        projectId: thread.projectId,
      };
    } else {
      const trimmedPath = value.trim();
      const base = trimmedPath.split("/").pop() || trimmedPath;
      ref = {
        kind: "file",
        id: TrimmedNonEmptyString.make(trimmedPath),
        label: TrimmedNonEmptyString.make(base),
        projectId: projects[0]?.id ?? null,
      };
    }
    const updated = await rpc.update(primaryEnvId, {
      roomId: detail.room.id,
      contextRefs: [...detail.room.contextRefs, ref],
    });
    syncRoomSummary(updated);
  };

  const handleRemoveContextRef = async (index: number) => {
    if (!detail) return;
    const nextRefs = detail.room.contextRefs.filter((_, i) => i !== index);
    const updated = await rpc.update(primaryEnvId, {
      roomId: detail.room.id,
      contextRefs: nextRefs,
    });
    syncRoomSummary(updated);
  };

  const desktopPickFolder =
    typeof window !== "undefined" ? window.desktopBridge?.pickFolder : undefined;

  const handleAttachFolders = (folders: ReadonlyArray<File>) => {
    if (folders.length === 0 || !detail) return;
    const getPathForFile =
      typeof window !== "undefined" ? window.desktopBridge?.getPathForFile : undefined;
    const newRefs: BotRoomContextRef[] = [];
    const existingIds = new Set(detail.room.contextRefs.map((ref) => ref.id as string));
    let missingPathCount = 0;

    for (const folder of folders) {
      const localPath = getPathForFile?.(folder)?.trim() ?? "";
      if (!localPath) {
        missingPathCount += 1;
        continue;
      }
      if (existingIds.has(localPath)) continue;
      existingIds.add(localPath);
      const base = localPath.split(/[\\/]/).filter(Boolean).pop() || localPath;
      newRefs.push({
        kind: "file",
        id: TrimmedNonEmptyString.make(localPath),
        label: TrimmedNonEmptyString.make(base),
        projectId: projects[0]?.id ?? null,
      });
    }

    if (newRefs.length > 0) {
      void rpc
        .update(primaryEnvId, {
          roomId: detail.room.id,
          contextRefs: [...detail.room.contextRefs, ...newRefs],
        })
        .then((updated) => {
          syncRoomSummary(updated);
          toastManager.add({
            type: "info",
            title: zhEn(
              isZh,
              `已挂载文件夹到群聊上下文：${newRefs.map((r) => r.label).join("、")}`,
              `Attached folder to room context: ${newRefs.map((r) => r.label).join(", ")}`,
            ),
          });
        })
        .catch(() => {});
    } else if (missingPathCount > 0) {
      toastManager.add({
        type: "info",
        title: zhEn(
          isZh,
          "无法直接获取该文件夹路径，可通过左下角回形针手动添加",
          "Could not resolve folder path; add it from the paperclip menu instead.",
        ),
      });
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes latest folder-attach handler to the window-level paste listener
  useEffect(() => {
    handleAttachFoldersRef.current = handleAttachFolders;
  });

  const handlePickFolder = async () => {
    if (!desktopPickFolder || !detail) return;
    const picked = await desktopPickFolder().catch(() => null);
    if (!picked) return;
    await handleAddContextRef("file", picked);
  };

  const handleTogglePause = async () => {
    if (!detail) return;
    const updated = detail.room.paused
      ? await rpc.resume(primaryEnvId, detail.room.id)
      : await rpc.pause(primaryEnvId, { roomId: detail.room.id });
    syncRoomSummary(updated);
  };

  const handleArchiveRoom = async () => {
    if (!detail) return;
    const removedId = detail.room.id;
    await rpc.remove(primaryEnvId, removedId);
    removeBotRoomFromStore(primaryEnvId, removedId);
    const remaining = rooms.filter((r) => r.id !== removedId);
    setRooms(remaining);
    setRosterOpen(false);
    setDetail(null);
    selectRoom(remaining[0]?.id ?? null);
    refreshList();
  };

  const handlePinDecision = async (msg: BotRoomMessage) => {
    if (!detail) return;
    const snippet = msg.text.trim().slice(0, 400);
    if (!snippet) return;
    await rpc.pinDecision(primaryEnvId, {
      roomId: detail.room.id,
      text: TrimmedNonEmptyString.make(snippet),
    });
    refreshDetail();
    toastManager.add({
      type: "success",
      title: zhEn(isZh, "已固定为群决议", "Pinned as room decision"),
    });
  };

  const handleOpenRoomFile = useCallback(
    (threadRef: ScopedThreadRef, relativePath: string, line: number | undefined) => {
      previewRevealCounterRef.current += 1;
      setRosterOpen(false);
      setPreviewBrowser(null);
      setPreviewExpanded(false);
      setPreviewFile({
        threadRef,
        relativePath,
        line,
        revealRequestId: previewRevealCounterRef.current,
      });
    },
    [],
  );

  const handleOpenRoomBrowserPreview = useCallback<BrowserPreviewOpener>(({ url, filePath }) => {
    setRosterOpen(false);
    setPreviewFile(null);
    setPreviewExpanded(false);
    setPreviewBrowser({ url, filePath });
  }, []);

  const closeRoomPreview = useCallback(() => {
    setPreviewFile(null);
    setPreviewBrowser(null);
    setPreviewExpanded(false);
  }, []);

  const handlePreviewResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const handle = event.currentTarget;
      handle.setPointerCapture(event.pointerId);
      const startX = event.clientX;
      const startWidth = previewPaneWidth;
      let latestWidth = startWidth;
      const maxWidth = Math.max(480, Math.min(960, Math.round(window.innerWidth * 0.68)));
      const onMove = (moveEvent: PointerEvent) => {
        latestWidth = Math.max(
          360,
          Math.min(maxWidth, Math.round(startWidth + (startX - moveEvent.clientX))),
        );
        setPreviewPaneWidth(latestWidth);
      };
      const onEnd = () => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onEnd);
        handle.removeEventListener("pointercancel", onEnd);
        try {
          window.localStorage.setItem("evie:bot-room-preview-width:v1", String(latestWidth));
        } catch {}
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onEnd);
      handle.addEventListener("pointercancel", onEnd);
    },
    [previewPaneWidth],
  );

  const hasRoomPreview = previewFile !== null || previewBrowser !== null;
  const dockedPreviewOpen = hasRoomPreview && !previewExpanded;
  const activePreviewTitle = previewFile
    ? fileBasename(previewFile.relativePath)
    : previewBrowser
      ? fileBasename(previewBrowser.filePath)
      : "";

  const defaultRoomCwd = projects.find((p) => p.cwd)?.cwd ?? "/";
  const previewFileCwd = previewFile
    ? resolveRoomFilePreviewCwd(previewFile.relativePath, defaultRoomCwd)
    : defaultRoomCwd;

  const hydratedDetail =
    detail !== null && (!selectedRoomId || detail.room.id === selectedRoomId)
      ? detail
      : selectedRoomId !== null
        ? readCachedBotRoomDetail(primaryEnvId, selectedRoomId)
        : null;
  const cachedRoomSummary =
    hydratedDetail === null && selectedRoomId !== null
      ? (readCachedBotRoomSummary(primaryEnvId, selectedRoomId) ??
        rooms.find((r) => r.id === selectedRoomId) ??
        null)
      : null;
  const activeDetail: BotRoomDetail | null =
    hydratedDetail ??
    (cachedRoomSummary !== null ? { room: cachedRoomSummary, messages: [], decisions: [] } : null);
  const hydratingRoom = hydratedDetail === null && cachedRoomSummary !== null;

  // Never flash the legacy bordered WorkspacePageHeader while opening or hydrating an active room.
  const showPageHeader =
    creating || (!selectedRoomId && activeDetail === null && !listLoading && rooms.length === 0);
  const selectedWork = useMemo<BotRoomWork | null>(() => {
    if (!selectedWorkId || !activeDetail?.works) return null;
    return activeDetail.works.find((w) => w.id === selectedWorkId) ?? null;
  }, [activeDetail?.works, selectedWorkId]);

  const handleActOnWork = useCallback(
    (workId: BotRoomWork["id"], action: BotRoomWorkAction) => {
      if (!activeDetail) return;
      void rpc
        .actOnWork(primaryEnvId, { roomId: activeDetail.room.id, workId, action })
        .then(() => refreshDetail())
        .catch((err) => {
          toastManager.add({
            type: "error",
            title: zhEn(isZh, "操作失败", "Action failed"),
            description: err instanceof Error ? err.message : undefined,
          });
        });
    },
    [activeDetail, isZh, primaryEnvId, refreshDetail, rpc],
  );

  const openWorkDrawer = useCallback((work: BotRoomWork) => {
    setRosterOpen(false);
    setPreviewFile(null);
    setPreviewBrowser(null);
    setSelectedWorkId(work.id);
  }, []);

  const inspectedConversation: ActiveBotConversation | null = useMemo(() => {
    if (!inspectedRunTarget || !activeDetail) return null;
    const workerBot = inspectedRunTarget.botId
      ? (botById.get(inspectedRunTarget.botId) ?? null)
      : null;
    const leadBot = activeDetail.room.leadBotId
      ? (botById.get(activeDetail.room.leadBotId) ?? null)
      : null;
    const hostBot = workerBot ?? leadBot ?? bots[0] ?? null;
    if (!hostBot) return null;
    return {
      environmentId: primaryEnvId,
      hostThreadId: hostBot.threadId,
      targetThreadId: inspectedRunTarget.threadId,
      currentBot: hostBot,
      peerBot: null,
      peerName: activeDetail.room.title,
      direction: "incoming",
    };
  }, [activeDetail, botById, bots, inspectedRunTarget, primaryEnvId]);

  return (
    <div
      data-testid="evie-bot-rooms-page"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
    >
      {/* Keep the standard page header only for room creation and confirmed zero-rooms showcase.
          Active group chats (including during initial hydration) stay strictly full-bleed. */}
      {showPageHeader ? (
        <WorkspacePageHeader
          electron={isElectron}
          className="justify-between gap-3 border-b border-border/55"
        >
          <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
            <MessagesSquareIcon className="size-4 text-foreground/75" aria-hidden />
            <h1 className="text-sm font-medium">
              {creating
                ? zhEn(isZh, "新建 Bot 群聊", "New Bot Room")
                : zhEn(isZh, "Bot 群聊", "Bot Rooms")}
            </h1>
          </div>
          <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
            <ComputerSwitcherPill
              computers={computers}
              activeEnvId={primaryEnvId}
              onChange={onSelectEnvironment}
            />
            {!creating ? (
              <Button
                size="xs"
                data-testid="bot-rooms-create-btn"
                className="[-webkit-app-region:no-drag]"
                onClick={() => setCreateMode(true)}
              >
                <MessageSquarePlusIcon className="mr-1 size-3.5" aria-hidden />
                {zhEn(isZh, "新建群聊", "New Room")}
              </Button>
            ) : null}
          </div>
        </WorkspacePageHeader>
      ) : null}

      {/* Full-Bleed Main Canvas (Zero nested left room-list sidebar!) */}
      <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {creating ? (
          <BotRoomCreateStudio
            bots={bots}
            activeComputerName={computers.length > 1 ? activeComputerName : null}
            submitting={creatingSubmit}
            onCancel={() => setCreateMode(false)}
            onCreate={handleCreateRoom}
          />
        ) : !activeDetail && rooms.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            {listLoading || selectedRoomId !== null ? (
              <p className="text-xs text-muted-foreground">
                {zhEn(isZh, "加载群聊中…", "Loading room…")}
              </p>
            ) : (
              <BotRoomsZeroState
                bots={bots}
                activeComputerName={activeComputerName}
                multiComputer={computers.length > 1}
                onCreateCustom={() => setCreateMode(true)}
                onQuickStartAll={bots.length >= 2 ? handleQuickStartAll : undefined}
              />
            )}
          </div>
        ) : activeDetail ? (
          <FileLinkOpenerContext value={handleOpenRoomFile}>
            <BrowserPreviewOpenerContext value={handleOpenRoomBrowserPreview}>
              <div
                data-workspace-area="conversation"
                onDragEnter={handleRoomDragEnter}
                onDragOver={handleRoomDragOver}
                onDragLeave={handleRoomDragLeave}
                onDrop={handleRoomDrop}
                className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
              >
                {imageDragActive ? (
                  <div
                    data-testid="bot-room-image-drop-overlay"
                    className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-primary/50 bg-background/85 backdrop-blur-sm"
                  >
                    <span className="flex size-11 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                      <PaperclipIcon className="size-5" aria-hidden />
                    </span>
                    <p className="text-sm font-medium text-foreground">
                      {zhEn(
                        isZh,
                        "松开即可将文件或图片添加到群聊",
                        "Drop files or images to attach to this room",
                      )}
                    </p>
                  </div>
                ) : null}
                {isElectron ? (
                  <div
                    aria-hidden
                    data-testid="bot-room-electron-drag-strip"
                    className="drag-region absolute inset-x-0 top-0 z-15 h-[22px]"
                  />
                ) : null}
                {inspectedConversation ? (
                  <BotConversationOverlay
                    conversation={inspectedConversation}
                    onClose={() => setInspectedRunTarget(null)}
                  />
                ) : (
                  <BotRoomFloatingStage
                    detail={activeDetail}
                    botById={botById}
                    rosterOpen={rosterOpen}
                    activeComputerName={activeComputerName}
                    multiComputer={computers.length > 1}
                    onToggleRoster={() => {
                      setRosterOpen((prev) => {
                        const next = !prev;
                        if (next) {
                          setSelectedWorkId(null);
                          if (!previewExpanded) {
                            setPreviewFile(null);
                            setPreviewBrowser(null);
                          }
                        }
                        return next;
                      });
                    }}
                  />
                )}
                <BotRoomMessageStream
                  environmentId={primaryEnvId}
                  detail={activeDetail}
                  botById={botById}
                  projectCwdById={projectCwdById}
                  topClearancePx={botStageTopClearancePx(stageAvatarSize)}
                  hydrating={hydratingRoom}
                  localPreviewUrlByAttachmentId={localPreviewUrlByAttachmentId}
                  onExpandImages={setImageLightbox}
                  onSelectTargetBot={handleSelectTargetBot}
                  onPickStarter={handlePickStarter}
                  onReplyMessage={(target) => {
                    setReplyTarget(target);
                    focusComposer();
                  }}
                  onPinDecision={(msg) => void handlePinDecision(msg)}
                  onCrystallizeMessage={(msg) =>
                    setCrystallizeSeed({
                      title: `${activeDetail.room.title} · ${msg.authorName}`,
                      body: msg.text,
                      quote: msg.text.slice(0, 220),
                    })
                  }
                  onDispatchProposal={(messageId) => {
                    void rpc
                      .dispatchProposal(primaryEnvId, { roomId: activeDetail.room.id, messageId })
                      .then(() => refreshDetail());
                  }}
                  onDismissProposal={(messageId) => {
                    void rpc
                      .dismissProposal(primaryEnvId, { roomId: activeDetail.room.id, messageId })
                      .then(() => refreshDetail());
                  }}
                  onActOnWork={handleActOnWork}
                  onOpenWorkDrawer={openWorkDrawer}
                  onInspectWorkCard={(card) => {
                    if (card.workThreadId) {
                      setInspectedRunTarget({
                        threadId: card.workThreadId,
                        botId: card.authorBotId,
                      });
                    }
                  }}
                  onOpenThread={onOpenThread}
                />

                <BotRoomComposer
                  room={activeDetail.room}
                  botById={botById}
                  projects={projects}
                  threads={threads}
                  draft={draft}
                  draftImages={draftImages}
                  draftFiles={draftFiles}
                  preparingImageCount={preparingImageCount}
                  sending={sending}
                  replyTarget={replyTarget}
                  selectedTargetBotIds={selectedTargetBotIds}
                  textareaRef={composerRef}
                  onDraftChange={setDraft}
                  onAttachFiles={handleAttachFiles}
                  onAttachFolders={handleAttachFolders}
                  onPickFolder={desktopPickFolder ? () => void handlePickFolder() : undefined}
                  onRemoveDraftImage={handleRemoveDraftImage}
                  onRemoveDraftFile={handleRemoveDraftFile}
                  onRetryDraftFile={handleRetryDraftFile}
                  onPreviewDraftImage={handlePreviewDraftImage}
                  onClearReply={() => setReplyTarget(null)}
                  onToggleTargetBot={handleToggleTargetBot}
                  onSelectAllTargets={handleSelectAllTargets}
                  onAddContextRef={handleAddContextRef}
                  onRemoveContextRef={handleRemoveContextRef}
                  onSend={() => void handleSend()}
                  onStop={() => {
                    void rpc.stop(primaryEnvId, activeDetail.room.id).then(() => refreshDetail());
                  }}
                  onResume={() => void handleTogglePause()}
                />
              </div>

              {dockedPreviewOpen ? (
                <aside
                  data-testid="bot-room-preview-pane"
                  style={{ width: `${previewPaneWidth}px` }}
                  className="relative flex h-full max-w-[68%] min-w-[340px] shrink-0 flex-col border-l border-border/65 bg-background"
                >
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={zhEn(isZh, "调整预览栏宽度", "Resize preview pane")}
                    onPointerDown={handlePreviewResizePointerDown}
                    className="group absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize"
                  >
                    <div className="mx-auto h-full w-px bg-transparent transition-colors group-hover:bg-primary/50" />
                  </div>
                  <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/55 px-3">
                    <span className="min-w-0 truncate text-xs font-medium text-foreground">
                      {activePreviewTitle}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {previewBrowser ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            void openInSystemBrowser(previewBrowser.url).catch(() => {
                              window.open(previewBrowser.url, "_blank", "noopener,noreferrer");
                            });
                          }}
                        >
                          <ExternalLinkIcon className="mr-1 size-3" aria-hidden />
                          {zhEn(isZh, "浏览器打开", "Browser")}
                        </Button>
                      ) : null}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              data-testid="bot-room-preview-expand"
                              aria-label={zhEn(isZh, "放大弹窗预览", "Expand preview")}
                              onClick={() => setPreviewExpanded(true)}
                            />
                          }
                        >
                          <Maximize2Icon className="size-3.5" aria-hidden />
                        </TooltipTrigger>
                        <TooltipPopup side="bottom">
                          {zhEn(isZh, "放大查看", "Expand preview")}
                        </TooltipPopup>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              data-testid="bot-room-preview-close"
                              aria-label={zhEn(isZh, "关闭预览栏", "Close preview")}
                              onClick={closeRoomPreview}
                            />
                          }
                        >
                          <XIcon className="size-3.5" aria-hidden />
                        </TooltipTrigger>
                        <TooltipPopup side="bottom">
                          {zhEn(isZh, "关闭预览", "Close preview")}
                        </TooltipPopup>
                      </Tooltip>
                    </div>
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    {previewFile ? (
                      <Suspense fallback={null}>
                        <LazyFilePreviewPanel
                          environmentId={previewFile.threadRef.environmentId}
                          cwd={previewFileCwd}
                          projectName={activeDetail.room.title}
                          projectId={projects[0]?.id}
                          threadRef={previewFile.threadRef}
                          composerDraftTarget={previewFile.threadRef}
                          keybindings={EMPTY_KEYBINDINGS}
                          availableEditors={EMPTY_EDITORS}
                          openInShortcutEnabled={false}
                          relativePath={previewFile.relativePath}
                          revealLine={previewFile.line ?? null}
                          revealRequestId={previewFile.revealRequestId}
                          onOpenFile={(path) =>
                            handleOpenRoomFile(previewFile.threadRef, path, undefined)
                          }
                          onNavigateFolder={() => {}}
                          folderTrail={undefined}
                          onPendingChange={() => {}}
                          selectedFilePending={false}
                          workspaceMutationId={null}
                        />
                      </Suspense>
                    ) : previewBrowser ? (
                      <iframe
                        src={previewBrowser.url}
                        title={fileBasename(previewBrowser.filePath)}
                        sandbox="allow-scripts allow-forms allow-popups allow-downloads"
                        className="min-h-0 w-full flex-1 border-0 bg-white"
                      />
                    ) : null}
                  </div>
                </aside>
              ) : selectedWork ? (
                <BotRoomWorkDrawer
                  environmentId={primaryEnvId}
                  work={selectedWork}
                  workerBot={botById.get(selectedWork.targetBotId)}
                  projectCwdById={projectCwdById}
                  onClose={() => setSelectedWorkId(null)}
                  onActOnWork={handleActOnWork}
                  onInspectThread={(threadId, work) =>
                    setInspectedRunTarget({ threadId, botId: work.targetBotId })
                  }
                />
              ) : rosterOpen ? (
                <BotRoomRosterPanel
                  key={activeDetail.room.id}
                  environmentId={primaryEnvId}
                  detail={activeDetail}
                  allBots={bots}
                  botById={botById}
                  projects={projects}
                  threads={threads}
                  onClose={() => setRosterOpen(false)}
                  onMentionBot={(botName) => {
                    const matched = activeDetail.room.members.find((m) => m.name === botName);
                    if (matched) handleSelectTargetBot(matched.botId);
                  }}
                  onUpdateRoom={handleUpdateRoom}
                  onOpenWorkDrawer={openWorkDrawer}
                  onInspectWorkCard={(card) => {
                    if (card.workThreadId) {
                      setInspectedRunTarget({
                        threadId: card.workThreadId,
                        botId: card.authorBotId,
                      });
                    }
                  }}
                  onAddMember={handleAddMember}
                  onRemoveMember={handleRemoveMember}
                  onAddContextRef={handleAddContextRef}
                  onRemoveContextRef={handleRemoveContextRef}
                  onTogglePause={handleTogglePause}
                  onArchiveRoom={handleArchiveRoom}
                />
              ) : null}
            </BrowserPreviewOpenerContext>
          </FileLinkOpenerContext>
        ) : (
          <div className="flex h-full flex-1 items-center justify-center text-xs text-muted-foreground">
            {zhEn(isZh, "加载群聊中…", "Loading room…")}
          </div>
        )}
      </main>

      {crystallizeSeed ? (
        <CrystallizeDialog
          environmentId={primaryEnvId}
          initialTitle={crystallizeSeed.title}
          initialBody={crystallizeSeed.body}
          initialQuote={crystallizeSeed.quote}
          projectId={projects[0]?.id ?? null}
          onClose={() => setCrystallizeSeed(null)}
        />
      ) : null}

      {/* Room Image Lightbox */}
      <Dialog
        open={imageLightbox !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setImageLightbox(null);
        }}
      >
        <DialogPopup
          data-testid="bot-room-image-lightbox"
          className="flex max-h-[90dvh] max-w-5xl flex-col overflow-hidden"
          closeButtonSize="icon-xs"
          onKeyDown={(e) => {
            if (!imageLightbox || imageLightbox.items.length <= 1) return;
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setImageLightbox((prev) =>
                prev
                  ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length }
                  : null,
              );
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              setImageLightbox((prev) =>
                prev ? { ...prev, index: (prev.index + 1) % prev.items.length } : null,
              );
            }
          }}
        >
          {imageLightbox && imageLightbox.items[imageLightbox.index] ? (
            <>
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/55 px-4 py-2.5 pe-11">
                <DialogTitle className="min-w-0 truncate text-xs font-medium text-foreground">
                  {imageLightbox.items[imageLightbox.index]!.name}
                  {imageLightbox.items.length > 1
                    ? ` (${imageLightbox.index + 1}/${imageLightbox.items.length})`
                    : ""}
                </DialogTitle>
              </div>
              <div className="relative flex min-h-0 flex-1 items-center justify-center bg-muted/20 p-4">
                {imageLightbox.items.length > 1 ? (
                  <Button
                    size="icon-xs"
                    variant="outline"
                    aria-label={zhEn(isZh, "上一张", "Previous image")}
                    onClick={() =>
                      setImageLightbox((prev) =>
                        prev
                          ? {
                              ...prev,
                              index: (prev.index - 1 + prev.items.length) % prev.items.length,
                            }
                          : null,
                      )
                    }
                    className="absolute left-3 z-10 rounded-full bg-background/90"
                  >
                    <ChevronLeftIcon className="size-4" aria-hidden />
                  </Button>
                ) : null}
                <img
                  src={imageLightbox.items[imageLightbox.index]!.src}
                  alt={imageLightbox.items[imageLightbox.index]!.name}
                  className="max-h-[76dvh] max-w-full rounded-xl object-contain shadow-sm"
                />
                {imageLightbox.items.length > 1 ? (
                  <Button
                    size="icon-xs"
                    variant="outline"
                    aria-label={zhEn(isZh, "下一张", "Next image")}
                    onClick={() =>
                      setImageLightbox((prev) =>
                        prev
                          ? {
                              ...prev,
                              index: (prev.index + 1) % prev.items.length,
                            }
                          : null,
                      )
                    }
                    className="absolute right-3 z-10 rounded-full bg-background/90"
                  >
                    <ChevronRightIcon className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogPopup>
      </Dialog>

      {/* Optional Expanded Full-Width Preview Modal (triggered via top-right Maximize button in split pane) */}
      <Dialog
        open={previewExpanded && previewFile !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPreviewExpanded(false);
        }}
      >
        <DialogPopup
          data-testid="bot-room-file-preview-dialog"
          className="flex h-[min(86dvh,56rem)] max-w-5xl flex-col overflow-hidden"
          closeButtonSize="icon-xs"
        >
          {previewFile ? (
            <>
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/55 px-4 py-2 pe-11">
                <DialogTitle
                  className="min-w-0 truncate text-xs font-medium text-foreground"
                  dir="ltr"
                >
                  {previewFile.relativePath}
                </DialogTitle>
                <Button size="xs" variant="ghost" onClick={() => setPreviewExpanded(false)}>
                  <Minimize2Icon className="mr-1 size-3" aria-hidden />
                  {zhEn(isZh, "停靠右侧栏", "Dock to side")}
                </Button>
              </div>
              <FileLinkOpenerContext value={handleOpenRoomFile}>
                <BrowserPreviewOpenerContext value={handleOpenRoomBrowserPreview}>
                  <Suspense fallback={null}>
                    <LazyFilePreviewPanel
                      dialog
                      environmentId={previewFile.threadRef.environmentId}
                      cwd={previewFileCwd}
                      projectName={activeDetail?.room.title ?? "Evie"}
                      projectId={projects[0]?.id}
                      threadRef={previewFile.threadRef}
                      composerDraftTarget={previewFile.threadRef}
                      keybindings={EMPTY_KEYBINDINGS}
                      availableEditors={EMPTY_EDITORS}
                      openInShortcutEnabled={false}
                      relativePath={previewFile.relativePath}
                      revealLine={previewFile.line ?? null}
                      revealRequestId={previewFile.revealRequestId}
                      onOpenFile={(path) =>
                        handleOpenRoomFile(previewFile.threadRef, path, undefined)
                      }
                      onNavigateFolder={() => {}}
                      folderTrail={undefined}
                      onPendingChange={() => {}}
                      selectedFilePending={false}
                      workspaceMutationId={null}
                    />
                  </Suspense>
                </BrowserPreviewOpenerContext>
              </FileLinkOpenerContext>
            </>
          ) : null}
        </DialogPopup>
      </Dialog>

      {/* Optional Expanded Full-Width Interactive HTML Preview Modal */}
      <Dialog
        open={previewExpanded && previewBrowser !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPreviewExpanded(false);
        }}
      >
        <DialogPopup
          data-testid="bot-room-browser-preview-dialog"
          className="flex h-[min(88dvh,60rem)] max-w-6xl flex-col overflow-hidden"
          closeButtonSize="icon-xs"
        >
          {previewBrowser ? (
            <>
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background px-4 py-2.5 pe-11">
                <DialogTitle className="min-w-0 truncate text-sm font-medium text-foreground">
                  {fileBasename(previewBrowser.filePath)}
                </DialogTitle>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button size="xs" variant="ghost" onClick={() => setPreviewExpanded(false)}>
                    <Minimize2Icon className="mr-1 size-3" aria-hidden />
                    {zhEn(isZh, "停靠右侧栏", "Dock to side")}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      void openInSystemBrowser(previewBrowser.url).catch(() => {
                        window.open(previewBrowser.url, "_blank", "noopener,noreferrer");
                      });
                    }}
                  >
                    <ExternalLinkIcon className="mr-1 size-3.5" aria-hidden />
                    {zhEn(isZh, "在外部浏览器打开", "Open in browser")}
                  </Button>
                </div>
              </div>
              <iframe
                src={previewBrowser.url}
                title={fileBasename(previewBrowser.filePath)}
                sandbox="allow-scripts allow-forms allow-popups allow-downloads"
                className="min-h-0 w-full flex-1 border-0 bg-white"
              />
            </>
          ) : null}
        </DialogPopup>
      </Dialog>
    </div>
  );
}
