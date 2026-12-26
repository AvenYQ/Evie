import {
  TrimmedNonEmptyString,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  type Bot,
  type BotRoomContextRef,
  type BotRoomDetail,
  type BotRoomId,
  type BotRoomMessage,
  type BotRoomSummary,
  type TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { useNavigate } from "@tanstack/react-router";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  PauseIcon,
  PinIcon,
  PlayIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  UserPlusIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { SidebarInset } from "../../../../../apps/web/src/components/ui/sidebar.tsx";
import { toastManager } from "../../../../../apps/web/src/components/ui/toast.tsx";
import { WorkspacePageHeader } from "../../../../../apps/web/src/components/WorkspacePageHeader.tsx";
import { isElectron } from "../../../../../apps/web/src/env.ts";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { useProjects, useQuietThreadShells } from "../../../../../apps/web/src/state/entities.ts";
import type { SidebarComputer } from "../../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import { ComputerSwitcherPill, useActiveFeatureEnvironment } from "../ActiveComputerSwitcher.tsx";
import { cleanTimelinePreviewText } from "../BotTimelineExchangeCard.tsx";
import { useBots } from "../botData.tsx";
import { CrystallizeDialog } from "../../crystallize/CrystallizeDialog.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { evieBotRoomsRpc } from "../../rpc/evieTasksRpc.ts";
import { BotRoomAvatarCluster } from "./BotRoomAvatarCluster.tsx";
import { BotRoomComposer } from "./BotRoomComposer.tsx";
import { BotRoomCreateStudio } from "./BotRoomCreateStudio.tsx";
import { BotRoomMessageStream } from "./BotRoomMessageStream.tsx";
import { BotRoomRosterPanel } from "./BotRoomRosterPanel.tsx";
import { BotRoomsZeroState } from "./BotRoomStage.tsx";
import {
  appendMentionToDraft,
  buildHumanReplyPayload,
  formatRelativeRoomTime,
  type BotRoomReplyTarget,
} from "./botRoomUtils.ts";

export type BotRoomsRpcClient = typeof evieBotRoomsRpc;

export default function BotRoomsRoute() {
  const navigate = useNavigate();
  const { activeEnvId, activeComputer, computers, setEnvironment } =
    useActiveFeatureEnvironment("rooms");
  if (!activeEnvId) return null;
  return (
    <BotRoomsConnected
      key={activeEnvId}
      primaryEnvId={activeEnvId}
      activeComputerName={activeComputer?.name ?? null}
      computers={computers}
      onSelectEnvironment={setEnvironment}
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
  onSelectEnvironment,
  onOpenThread,
}: {
  readonly primaryEnvId: EnvironmentId;
  readonly activeComputerName: string | null;
  readonly computers: ReadonlyArray<SidebarComputer>;
  readonly onSelectEnvironment: (nextEnvId: EnvironmentId) => void;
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
        onSelectEnvironment={onSelectEnvironment}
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
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly threads: ReadonlyArray<{
    readonly id: ThreadId;
    readonly title: string;
    readonly projectId: ProjectId | null;
  }>;
  readonly rpc?: BotRoomsRpcClient | undefined;
  readonly onSelectEnvironment: (nextEnvId: EnvironmentId) => void;
  readonly onOpenThread?: ((threadId: ThreadId) => void) | undefined;
}

export function BotRoomsWorkspace({
  primaryEnvId,
  activeComputerName,
  computers,
  bots,
  projects,
  threads,
  rpc = evieBotRoomsRpc,
  onSelectEnvironment,
  onOpenThread,
}: BotRoomsWorkspaceProps) {
  const isZh = useIsZhLocale();

  const [rooms, setRooms] = useState<ReadonlyArray<BotRoomSummary>>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<BotRoomId | null>(null);
  const [detail, setDetail] = useState<BotRoomDetail | null>(null);
  const [listTick, setListTick] = useState(0);
  const [detailTick, setDetailTick] = useState(0);
  const [creating, setCreating] = useState(false);
  const [creatingSubmit, setCreatingSubmit] = useState(false);
  const [roomFilter, setRoomFilter] = useState("");

  // Active room UI state
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<BotRoomReplyTarget | null>(null);
  const [rosterSection, setRosterSection] = useState<"roster" | "context" | null>(null);
  const [decisionsExpanded, setDecisionsExpanded] = useState(false);
  const [crystallizeSeed, setCrystallizeSeed] = useState<{
    readonly title: string;
    readonly body: string;
    readonly quote: string;
  } | null>(null);

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const clearedLegacyBudgetIdsRef = useRef<Set<string>>(new Set());

  const botById = useMemo(
    () => new Map<string, Bot>(bots.map((b) => [b.agent.id as string, b])),
    [bots],
  );

  const refreshList = () => {
    setListTick((n) => n + 1);
  };

  const refreshDetail = () => {
    setDetailTick((n) => n + 1);
  };

  const listFetchKey = `${primaryEnvId}:${listTick}`;
  const listLoading = loadedKey !== listFetchKey;
  const detailFetchKey = selectedRoomId ? `${primaryEnvId}:${selectedRoomId}:${detailTick}` : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads room list on mount, environment change, or explicit refresh tick.
  useEffect(() => {
    let active = true;
    const expectedKey = listFetchKey;
    void rpc
      .list(primaryEnvId)
      .then((list) => {
        if (!active || expectedKey !== listFetchKey) return;
        setRooms(list);
        setLoadedKey(expectedKey);
        if (list[0]) {
          const firstId = list[0].id;
          setSelectedRoomId((prev) => (prev && list.some((r) => r.id === prev) ? prev : firstId));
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
    if (!selectedRoomId || !detailFetchKey) return;
    let active = true;
    const expectedKey = detailFetchKey;
    void rpc
      .get(primaryEnvId, { roomId: selectedRoomId, limit: 150 })
      .then((res) => {
        if (!active || expectedKey !== detailFetchKey) return;
        setDetail(res);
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
  }, [detailFetchKey, primaryEnvId, rpc, selectedRoomId]);

  // Poll only while the room runtime is actively running fan-out/relay turns; zero idle polling.
  const isRuntimeActive = detail?.room.runtime.active === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Polls active room progress while bot turns are executing, stopping immediately on idle.
  useEffect(() => {
    if (!selectedRoomId || !isRuntimeActive) return;
    const timer = window.setInterval(() => {
      void rpc
        .get(primaryEnvId, { roomId: selectedRoomId, limit: 150 })
        .then((res) => setDetail(res))
        .catch(() => {});
    }, 850);
    return () => window.clearInterval(timer);
  }, [primaryEnvId, rpc, selectedRoomId, isRuntimeActive]);

  const focusComposer = () => {
    window.requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  };

  const handleMentionBot = (botName: string) => {
    setDraft((prev) => appendMentionToDraft(prev, botName));
    focusComposer();
  };

  const handlePickStarter = (prompt: string) => {
    setDraft(prompt);
    focusComposer();
  };

  const handleCreateRoom = async (input: {
    readonly title: string;
    readonly description: string;
    readonly memberBotIds: ReadonlyArray<TaskAgentId>;
    readonly moderatorWrapUp: boolean;
  }) => {
    if (input.memberBotIds.length === 0 || creatingSubmit) return;
    setCreatingSubmit(true);
    try {
      const created = await rpc.create(primaryEnvId, {
        ...(input.title ? { title: input.title } : {}),
        ...(input.description ? { description: input.description } : {}),
        memberBotIds: [...input.memberBotIds],
        leadBotId: input.memberBotIds[0] ?? null,
        moderatorWrapUp: input.moderatorWrapUp,
        budgetUsd: null,
      });
      setCreating(false);
      setSelectedRoomId(created.room.id);
      setDetail(created);
      setReplyTarget(null);
      setRosterSection(null);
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
      moderatorWrapUp: false,
    });
  };

  const handleSend = async () => {
    if (!selectedRoomId || !draft.trim() || sending) return;
    const rawDraft = draft;
    const activeReply = replyTarget;
    const payloadText = buildHumanReplyPayload(rawDraft, activeReply, isZh);
    const mentionedBotIds = activeReply?.botId ? [activeReply.botId] : undefined;

    setDraft("");
    setReplyTarget(null);
    setSending(true);
    try {
      const next = await rpc.sendMessage(primaryEnvId, {
        roomId: selectedRoomId,
        text: TrimmedNonEmptyString.make(payloadText),
        ...(mentionedBotIds ? { mentionedBotIds } : {}),
      });
      setDetail(next);
      window.setTimeout(() => {
        refreshDetail();
        refreshList();
      }, 450);
    } catch (err) {
      setDraft(rawDraft);
      setReplyTarget(activeReply);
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
  }) => {
    if (!detail) return;
    const updated = await rpc.update(primaryEnvId, {
      roomId: detail.room.id,
      ...(patch.title !== undefined ? { title: TrimmedNonEmptyString.make(patch.title) } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.leadBotId !== undefined ? { leadBotId: patch.leadBotId } : {}),
      ...(patch.moderatorWrapUp !== undefined ? { moderatorWrapUp: patch.moderatorWrapUp } : {}),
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
    setRosterSection(null);
    setReplyTarget(null);
    setDetail(null);
    setSelectedRoomId(null);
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

  const filteredRooms = useMemo(() => {
    const q = roomFilter.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.members.some((m) => m.name.toLowerCase().includes(q)) ||
        (r.lastMessagePreview?.toLowerCase().includes(q) ?? false),
    );
  }, [roomFilter, rooms]);

  return (
    <div
      data-testid="evie-bot-rooms-page"
      className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
    >
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between gap-3 border-b border-border/60"
      >
        <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
          <MessagesSquareIcon className="size-4 text-foreground/75" aria-hidden />
          <h1 className="text-sm font-medium">{zhEn(isZh, "Bot 群聊", "Bot Rooms")}</h1>
          {rooms.length > 0 ? (
            <span className="rounded-full bg-muted/70 px-2 py-0.5 text-[10.5px] tabular-nums text-muted-foreground">
              {rooms.length}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
          <ComputerSwitcherPill
            computers={computers}
            activeEnvId={primaryEnvId}
            onChange={onSelectEnvironment}
          />
          <Button
            size="xs"
            data-testid="bot-rooms-create-btn"
            className="[-webkit-app-region:no-drag]"
            onClick={() => setCreating((v) => !v)}
          >
            <MessageSquarePlusIcon className="mr-1 size-3.5" aria-hidden />
            {zhEn(isZh, "新建群聊", "New Room")}
          </Button>
        </div>
      </WorkspacePageHeader>

      {!creating && rooms.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          {listLoading ? (
            <p className="text-xs text-muted-foreground">
              {zhEn(isZh, "加载群聊列表中…", "Loading rooms…")}
            </p>
          ) : (
            <BotRoomsZeroState
              bots={bots}
              activeComputerName={activeComputerName}
              multiComputer={computers.length > 1}
              onCreateCustom={() => setCreating(true)}
              onQuickStartAll={bots.length >= 2 ? handleQuickStartAll : undefined}
            />
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Room Rail (GrokBot / iMessage Group List) */}
          <aside className="flex w-72 shrink-0 flex-col border-r border-border/65 bg-muted/15">
            {rooms.length >= 4 ? (
              <div className="border-b border-border/45 p-2.5">
                <div className="relative flex items-center">
                  <SearchIcon
                    className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground/70"
                    aria-hidden
                  />
                  <input
                    type="search"
                    value={roomFilter}
                    onChange={(e) => setRoomFilter(e.target.value)}
                    placeholder={zhEn(isZh, "搜索群聊或成员…", "Filter rooms…")}
                    className="h-7.5 w-full rounded-lg border border-border/60 bg-background/80 pr-2.5 pl-8 text-xs text-foreground placeholder:text-muted-foreground/70 focus:border-primary/40 focus:outline-none"
                  />
                </div>
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
              {rooms.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/70 bg-background/60 p-4 text-center text-xs text-muted-foreground">
                  {zhEn(
                    isZh,
                    "创建完成后，群聊会出现在这里。",
                    "Your new room will appear here once created.",
                  )}
                </div>
              ) : filteredRooms.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted-foreground">
                  {zhEn(isZh, "没有匹配的群聊", "No matching rooms")}
                </div>
              ) : (
                <ul className="space-y-1">
                  {filteredRooms.map((room) => {
                    const selected = room.id === selectedRoomId && !creating;
                    const preview = cleanTimelinePreviewText(room.lastMessagePreview, 60);
                    const timeLabel = formatRelativeRoomTime(room.updatedAt, isZh);
                    return (
                      <li key={room.id}>
                        <button
                          type="button"
                          data-testid={`bot-room-list-item-${room.id}`}
                          onClick={() => {
                            setCreating(false);
                            setSelectedRoomId(room.id);
                            setReplyTarget(null);
                            setDecisionsExpanded(false);
                          }}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2.5 text-left transition-all duration-150",
                            selected
                              ? "border-border/80 bg-card shadow-2xs"
                              : "border-transparent hover:bg-accent/45",
                          )}
                        >
                          <BotRoomAvatarCluster
                            members={room.members}
                            botById={botById}
                            thinkingBotIds={room.runtime.active ? room.runtime.thinkingBotIds : []}
                            size={20}
                            maxVisible={3}
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-xs font-medium text-foreground">
                                {room.title}
                              </span>
                              <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/75">
                                {timeLabel}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-[11px] text-muted-foreground">
                                {room.runtime.active
                                  ? zhEn(isZh, "正在讨论中…", "Discussing…")
                                  : preview ||
                                    zhEn(
                                      isZh,
                                      `${room.members.length} 位 Bot 就绪`,
                                      `${room.members.length} Bots ready`,
                                    )}
                              </span>
                              {room.runtime.active ? (
                                <span
                                  aria-hidden
                                  className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
                                />
                              ) : room.paused ? (
                                <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.25 text-[9.5px] font-medium text-amber-700 dark:text-amber-300">
                                  {zhEn(isZh, "静音", "Paused")}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>

          {/* Main Area */}
          <main className="flex min-w-0 flex-1 overflow-hidden">
            {creating ? (
              <BotRoomCreateStudio
                bots={bots}
                activeComputerName={computers.length > 1 ? activeComputerName : null}
                submitting={creatingSubmit}
                onCancel={() => setCreating(false)}
                onCreate={handleCreateRoom}
              />
            ) : detail ? (
              <>
                <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                  {/* Serene GrokBot Room Header Bar (Centered Group Pill, zero USD budget clutter!) */}
                  <div className="shrink-0 border-b border-border/55 bg-background/85 px-4 py-2.5 backdrop-blur-md">
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                      <div aria-hidden className="min-w-0" />
                      <button
                        type="button"
                        data-testid="bot-room-header-pill"
                        onClick={() =>
                          setRosterSection((prev) => (prev === "roster" ? null : "roster"))
                        }
                        className={cn(
                          "inline-flex max-w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-full border py-1 pr-3.5 pl-1.5 text-left transition-colors",
                          rosterSection !== null
                            ? "border-border bg-accent/70"
                            : "border-border/60 bg-card/75 hover:border-border hover:bg-accent/50",
                        )}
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
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center justify-end gap-1.5">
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

                        <Button
                          size="xs"
                          variant={rosterSection === "roster" ? "secondary" : "ghost"}
                          data-testid="bot-room-roster-toggle"
                          onClick={() =>
                            setRosterSection((prev) => (prev === "roster" ? null : "roster"))
                          }
                        >
                          <UserPlusIcon className="mr-1 size-3" aria-hidden />
                          {zhEn(isZh, "成员", "Members")}
                        </Button>

                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={
                            detail.room.paused
                              ? zhEn(isZh, "恢复群聊", "Resume room")
                              : zhEn(isZh, "静音群聊", "Pause room")
                          }
                          onClick={() => void handleTogglePause()}
                        >
                          {detail.room.paused ? (
                            <PlayIcon className="size-3.5" aria-hidden />
                          ) : (
                            <PauseIcon className="size-3.5" aria-hidden />
                          )}
                        </Button>

                        <Button
                          size="xs"
                          variant={rosterSection !== null ? "secondary" : "ghost"}
                          aria-label={zhEn(isZh, "群聊设置与详情", "Room details")}
                          onClick={() =>
                            setRosterSection((prev) => (prev !== null ? null : "roster"))
                          }
                        >
                          <SlidersHorizontalIcon className="size-3.5" aria-hidden />
                        </Button>
                      </div>
                    </div>

                    {/* Expandable Pinned Decisions Ribbon */}
                    {decisionsExpanded && detail.decisions.length > 0 ? (
                      <div
                        data-testid="bot-room-decisions-drawer"
                        className="mt-2.5 space-y-1.5 rounded-xl border border-primary/20 bg-primary/[0.04] p-2.5 text-xs"
                      >
                        {detail.decisions.map((decision) => (
                          <div key={decision.id} className="flex items-start gap-2">
                            <PinIcon className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
                            <p className="min-w-0 flex-1 leading-relaxed text-foreground/90">
                              {decision.text}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {/* Transcript + Live Roundtable / Thinking Bubbles */}
                  <BotRoomMessageStream
                    environmentId={primaryEnvId}
                    detail={detail}
                    botById={botById}
                    onMentionBot={handleMentionBot}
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
                    onOpenThread={onOpenThread}
                  />

                  {/* Floating GrokBot/Evie Composer */}
                  <BotRoomComposer
                    room={detail.room}
                    botById={botById}
                    draft={draft}
                    sending={sending}
                    replyTarget={replyTarget}
                    textareaRef={composerRef}
                    onDraftChange={setDraft}
                    onClearReply={() => setReplyTarget(null)}
                    onSend={() => void handleSend()}
                    onStop={() => {
                      void rpc.stop(primaryEnvId, detail.room.id).then(() => refreshDetail());
                    }}
                    onResume={() => void handleTogglePause()}
                    onToggleContextDrawer={() =>
                      setRosterSection((prev) => (prev === "context" ? null : "context"))
                    }
                  />
                </div>

                {/* Slide-in Room Details & Live Member Management Drawer */}
                {rosterSection !== null ? (
                  <BotRoomRosterPanel
                    key={`${detail.room.id}:${rosterSection}`}
                    detail={detail}
                    allBots={bots}
                    botById={botById}
                    projects={projects}
                    threads={threads}
                    initialSection={rosterSection}
                    onClose={() => setRosterSection(null)}
                    onMentionBot={handleMentionBot}
                    onUpdateRoom={handleUpdateRoom}
                    onAddMember={handleAddMember}
                    onRemoveMember={handleRemoveMember}
                    onAddContextRef={handleAddContextRef}
                    onRemoveContextRef={handleRemoveContextRef}
                    onTogglePause={handleTogglePause}
                    onArchiveRoom={handleArchiveRoom}
                  />
                ) : null}
              </>
            ) : (
              <div className="flex h-full flex-1 items-center justify-center text-xs text-muted-foreground">
                {zhEn(
                  isZh,
                  "选择左侧群聊，或新建一个 Bot 群聊",
                  "Pick a Bot Room or create a new one",
                )}
              </div>
            )}
          </main>
        </div>
      )}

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
    </div>
  );
}
