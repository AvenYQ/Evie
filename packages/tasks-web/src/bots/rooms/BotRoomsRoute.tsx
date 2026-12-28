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
  ChevronDownIcon,
  ChevronUpIcon,
  ExternalLinkIcon,
  Maximize2Icon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  Minimize2Icon,
  PinIcon,
  XIcon,
} from "lucide-react";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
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
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { useProjects, useQuietThreadShells } from "../../../../../apps/web/src/state/entities.ts";
import type { SidebarComputer } from "../../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import { ComputerSwitcherPill, useActiveFeatureEnvironment } from "../ActiveComputerSwitcher.tsx";
import { BotConversationOverlay } from "../BotConversationOverlay.tsx";
import type { ActiveBotConversation } from "../botConversationStore.ts";
import { useBots } from "../botData.tsx";
import { CrystallizeDialog } from "../../crystallize/CrystallizeDialog.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { evieBotRoomsRpc } from "../../rpc/evieTasksRpc.ts";
import { BotRoomAvatarCluster } from "./BotRoomAvatarCluster.tsx";
import { BotRoomComposer } from "./BotRoomComposer.tsx";
import { BotRoomCreateStudio } from "./BotRoomCreateStudio.tsx";
import { BotRoomMessageStream } from "./BotRoomMessageStream.tsx";
import { BotRoomRosterPanel } from "./BotRoomRosterPanel.tsx";
import { BotRoomWorkDrawer } from "./BotRoomWorkDrawer.tsx";
import {
  removeBotRoomFromStore,
  replaceBotRoomsInStore,
  upsertBotRoomInStore,
} from "./botRoomsStore.ts";
import { BotRoomsZeroState } from "./BotRoomStage.tsx";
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
  onSelectEnvironment,
  onNavigateRoom,
  onNavigateCreate,
  onOpenThread,
}: BotRoomsWorkspaceProps) {
  const isZh = useIsZhLocale();

  const [rooms, setRooms] = useState<ReadonlyArray<BotRoomSummary>>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [fallbackRoomId, setFallbackRoomId] = useState<BotRoomId | null>(null);
  const [localCreateOverride, setLocalCreateOverride] = useState<boolean | null>(null);
  const [detail, setDetail] = useState<BotRoomDetail | null>(null);
  const [listTick, setListTick] = useState(0);
  const [detailTick, setDetailTick] = useState(0);
  const [creatingSubmit, setCreatingSubmit] = useState(false);

  // Active room UI state
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<BotRoomReplyTarget | null>(null);
  const [inspectedRunTarget, setInspectedRunTarget] = useState<{
    readonly threadId: ThreadId;
    readonly botId: TaskAgentId | null;
  } | null>(null);
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(null);
  const [selectedTargetBotIds, setSelectedTargetBotIds] = useState<ReadonlyArray<TaskAgentId>>([]);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [decisionsExpanded, setDecisionsExpanded] = useState(false);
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

  const creating = localCreateOverride !== null ? localCreateOverride : requestedCreateMode;
  const selectedRoomId = requestedRoomId ?? fallbackRoomId;

  // Reset per-room transient state cleanly when switching rooms via main sidebar
  const routeSelectionKey = `${requestedRoomId ?? ""}:${requestedCreateMode ? "1" : "0"}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears room-scoped composer targeting and URL create override when navigating between sidebar rooms
  useEffect(() => {
    if (prevRouteKeyRef.current === routeSelectionKey) return;
    prevRouteKeyRef.current = routeSelectionKey;
    setLocalCreateOverride(null);
    setReplyTarget(null);
    setInspectedRunTarget(null);
    setSelectedWorkId(null);
    setSelectedTargetBotIds([]);
    setDecisionsExpanded(false);
  }, [routeSelectionKey]);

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
    setReplyTarget(null);
    setInspectedRunTarget(null);
    setSelectedWorkId(null);
    setSelectedTargetBotIds([]);
    setDecisionsExpanded(false);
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
          if (res) upsertBotRoomInStore(primaryEnvId, res.room);
        })
        .catch(() => {});
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [detail?.room.runtime.active, primaryEnvId, rpc, selectedRoomId, isRuntimeActive]);

  const focusComposer = () => {
    window.requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  };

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
    if (!selectedRoomId || !draft.trim() || sending) return;
    const rawDraft = draft;
    const activeReply = replyTarget;
    const activeTargets = selectedTargetBotIds;
    const payloadText = buildHumanReplyPayload(rawDraft, activeReply, isZh);

    const combinedTargetIds = new Set<TaskAgentId>(activeTargets);
    if (activeReply?.botId) combinedTargetIds.add(activeReply.botId);
    const mentionedBotIds = combinedTargetIds.size > 0 ? [...combinedTargetIds] : undefined;

    setDraft("");
    setReplyTarget(null);
    setSelectedTargetBotIds([]);
    setSending(true);
    try {
      const next = await rpc.sendMessage(primaryEnvId, {
        roomId: selectedRoomId,
        text: TrimmedNonEmptyString.make(payloadText),
        ...(mentionedBotIds ? { mentionedBotIds } : {}),
      });
      setDetail(next);
      upsertBotRoomInStore(primaryEnvId, next.room);
      window.setTimeout(() => {
        refreshDetail();
        refreshList();
      }, 450);
    } catch (err) {
      setDraft(rawDraft);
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

  const showingActiveRoom = !creating && detail !== null;
  const selectedWork = useMemo<BotRoomWork | null>(() => {
    if (!selectedWorkId || !detail?.works) return null;
    return detail.works.find((w) => w.id === selectedWorkId) ?? null;
  }, [detail?.works, selectedWorkId]);

  const handleActOnWork = useCallback(
    (workId: BotRoomWork["id"], action: BotRoomWorkAction) => {
      if (!detail) return;
      void rpc
        .actOnWork(primaryEnvId, { roomId: detail.room.id, workId, action })
        .then(() => refreshDetail())
        .catch((err) => {
          toastManager.add({
            type: "error",
            title: zhEn(isZh, "操作失败", "Action failed"),
            description: err instanceof Error ? err.message : undefined,
          });
        });
    },
    [detail, isZh, primaryEnvId, refreshDetail, rpc],
  );

  const openWorkDrawer = useCallback((work: BotRoomWork) => {
    setRosterOpen(false);
    setPreviewFile(null);
    setPreviewBrowser(null);
    setSelectedWorkId(work.id);
  }, []);

  const inspectedConversation: ActiveBotConversation | null = useMemo(() => {
    if (!inspectedRunTarget || !detail) return null;
    const workerBot = inspectedRunTarget.botId
      ? (botById.get(inspectedRunTarget.botId) ?? null)
      : null;
    const leadBot = detail.room.leadBotId ? (botById.get(detail.room.leadBotId) ?? null) : null;
    const hostBot = workerBot ?? leadBot ?? bots[0] ?? null;
    if (!hostBot) return null;
    return {
      environmentId: primaryEnvId,
      hostThreadId: hostBot.threadId,
      targetThreadId: inspectedRunTarget.threadId,
      currentBot: hostBot,
      peerBot: null,
      peerName: detail.room.title,
      direction: "incoming",
    };
  }, [botById, bots, detail, inspectedRunTarget, primaryEnvId]);

  return (
    <div
      data-testid="evie-bot-rooms-page"
      className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
    >
      {/* SINGLE Clean Top Bar — matches single-Bot chat 1:1 (one centered Group Pill!) */}
      <WorkspacePageHeader
        electron={isElectron}
        className={cn(
          "border-b border-border/55",
          showingActiveRoom
            ? "grid grid-cols-[1fr_auto_1fr] items-center gap-3"
            : "justify-between gap-3",
        )}
      >
        {showingActiveRoom ? (
          <>
            <div aria-hidden className="min-w-0" />
            <div className="flex justify-center [-webkit-app-region:no-drag]">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      data-testid="bot-room-header-pill"
                      aria-label={zhEn(isZh, "群聊成员与设置", "Room members & settings")}
                      aria-pressed={rosterOpen}
                      onClick={() => {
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
                      className={cn(
                        "inline-flex h-8 max-w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-full border py-1 pr-3.5 pl-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        rosterOpen
                          ? "border-border bg-accent/70"
                          : "border-border/60 bg-card/75 hover:border-border hover:bg-accent/50",
                      )}
                    />
                  }
                >
                  <BotRoomAvatarCluster
                    members={detail.room.members}
                    botById={botById}
                    thinkingBotIds={
                      detail.room.runtime.active ? detail.room.runtime.thinkingBotIds : []
                    }
                    size={20}
                    maxVisible={4}
                    interactive
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {detail.room.title}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {zhEn(
                          isZh,
                          `${detail.room.members.length} 位 Bot`,
                          `${detail.room.members.length} Bots`,
                        )}
                      </span>
                      {detail.room.paused ? (
                        <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.25 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          {zhEn(isZh, "已静音", "Paused")}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </TooltipTrigger>
                <TooltipPopup side="bottom">
                  {computers.length > 1 && activeComputerName ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span>{zhEn(isZh, "群聊成员与设置", "Room members & settings")}</span>
                      <span aria-hidden className="opacity-50">
                        ·
                      </span>
                      <span className="text-muted-foreground">{activeComputerName}</span>
                    </span>
                  ) : (
                    zhEn(isZh, "群聊成员与设置", "Room members & settings")
                  )}
                </TooltipPopup>
              </Tooltip>
            </div>
            <div className="flex shrink-0 items-center justify-end gap-1.5 [-webkit-app-region:no-drag]">
              {detail.decisions.length > 0 ? (
                <button
                  type="button"
                  data-testid="bot-room-decisions-toggle"
                  onClick={() => setDecisionsExpanded((v) => !v)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-primary/25 bg-primary/8 px-2.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/14"
                >
                  <PinIcon className="size-3" aria-hidden />
                  <span>
                    {zhEn(
                      isZh,
                      `${detail.decisions.length} 条决议`,
                      `${detail.decisions.length} pinned`,
                    )}
                  </span>
                  {decisionsExpanded ? (
                    <ChevronUpIcon className="size-3" aria-hidden />
                  ) : (
                    <ChevronDownIcon className="size-3" aria-hidden />
                  )}
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <>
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
          </>
        )}
      </WorkspacePageHeader>

      {/* Expandable Pinned Decisions Ribbon */}
      {showingActiveRoom && decisionsExpanded && detail.decisions.length > 0 ? (
        <div
          data-testid="bot-room-decisions-drawer"
          className="shrink-0 border-b border-border/55 bg-primary/[0.04] px-4 py-2.5 text-xs sm:px-8"
        >
          <div className="chat-content-lane space-y-1.5">
            {detail.decisions.map((decision) => (
              <div key={decision.id} className="flex items-start gap-2">
                <PinIcon className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
                <p className="min-w-0 flex-1 leading-relaxed text-foreground/90">{decision.text}</p>
              </div>
            ))}
          </div>
        </div>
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
        ) : !detail && rooms.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            {listLoading ? (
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
        ) : detail ? (
          <FileLinkOpenerContext value={handleOpenRoomFile}>
            <BrowserPreviewOpenerContext value={handleOpenRoomBrowserPreview}>
              <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
                {inspectedConversation ? (
                  <BotConversationOverlay
                    conversation={inspectedConversation}
                    onClose={() => setInspectedRunTarget(null)}
                  />
                ) : null}
                <BotRoomMessageStream
                  environmentId={primaryEnvId}
                  detail={detail}
                  botById={botById}
                  projectCwdById={projectCwdById}
                  onSelectTargetBot={handleSelectTargetBot}
                  onPickStarter={handlePickStarter}
                  onReplyMessage={(target) => {
                    setReplyTarget(target);
                    focusComposer();
                  }}
                  onPinDecision={(msg) => void handlePinDecision(msg)}
                  onCrystallizeMessage={(msg) =>
                    setCrystallizeSeed({
                      title: `${detail.room.title} · ${msg.authorName}`,
                      body: msg.text,
                      quote: msg.text.slice(0, 220),
                    })
                  }
                  onDispatchProposal={(messageId) => {
                    void rpc
                      .dispatchProposal(primaryEnvId, { roomId: detail.room.id, messageId })
                      .then(() => refreshDetail());
                  }}
                  onDismissProposal={(messageId) => {
                    void rpc
                      .dismissProposal(primaryEnvId, { roomId: detail.room.id, messageId })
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
                  room={detail.room}
                  botById={botById}
                  projects={projects}
                  threads={threads}
                  draft={draft}
                  sending={sending}
                  replyTarget={replyTarget}
                  selectedTargetBotIds={selectedTargetBotIds}
                  textareaRef={composerRef}
                  onDraftChange={setDraft}
                  onClearReply={() => setReplyTarget(null)}
                  onToggleTargetBot={handleToggleTargetBot}
                  onSelectAllTargets={handleSelectAllTargets}
                  onAddContextRef={handleAddContextRef}
                  onRemoveContextRef={handleRemoveContextRef}
                  onSend={() => void handleSend()}
                  onStop={() => {
                    void rpc.stop(primaryEnvId, detail.room.id).then(() => refreshDetail());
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
                          projectName={detail.room.title}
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
                  key={detail.room.id}
                  environmentId={primaryEnvId}
                  detail={detail}
                  allBots={bots}
                  botById={botById}
                  projects={projects}
                  threads={threads}
                  onClose={() => setRosterOpen(false)}
                  onMentionBot={(botName) => {
                    const matched = detail.room.members.find((m) => m.name === botName);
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
                      projectName={detail?.room.title ?? "Evie"}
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
