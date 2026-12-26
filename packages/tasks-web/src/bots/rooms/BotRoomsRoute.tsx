import { TrimmedNonEmptyString, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type Bot,
  type BotRoomContextRef,
  type BotRoomDetail,
  type BotRoomId,
  type BotRoomMessage,
  type BotRoomSummary,
  type TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import {
  CheckCircle2Icon,
  LinkIcon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  PauseIcon,
  PinIcon,
  PlayIcon,
  PlusIcon,
  SendHorizontalIcon,
  SparklesIcon,
  SquareIcon,
  Trash2Icon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../../apps/web/src/components/ui/input.tsx";
import { SidebarInset } from "../../../../../apps/web/src/components/ui/sidebar.tsx";
import { Textarea } from "../../../../../apps/web/src/components/ui/textarea.tsx";
import { toastManager } from "../../../../../apps/web/src/components/ui/toast.tsx";
import { WorkspacePageHeader } from "../../../../../apps/web/src/components/WorkspacePageHeader.tsx";
import { isElectron } from "../../../../../apps/web/src/env.ts";
import { useProjects, useQuietThreadShells } from "../../../../../apps/web/src/state/entities.ts";
import type { SidebarComputer } from "../../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import { ComputerSwitcherPill, useActiveFeatureEnvironment } from "../ActiveComputerSwitcher.tsx";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { useBots } from "../botData.tsx";
import { CrystallizeDialog } from "../../crystallize/CrystallizeDialog.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { evieBotRoomsRpc } from "../../rpc/evieTasksRpc.ts";

export default function BotRoomsRoute() {
  const { activeEnvId, activeComputer, computers, setEnvironment } =
    useActiveFeatureEnvironment("rooms");
  if (!activeEnvId) return null;
  return (
    <BotRoomsContent
      key={activeEnvId}
      primaryEnvId={activeEnvId}
      activeComputerName={activeComputer?.name ?? null}
      computers={computers}
      onSelectEnvironment={setEnvironment}
    />
  );
}

function BotRoomsContent({
  primaryEnvId,
  activeComputerName,
  computers,
  onSelectEnvironment,
}: {
  readonly primaryEnvId: EnvironmentId;
  readonly activeComputerName: string | null;
  readonly computers: ReadonlyArray<SidebarComputer>;
  readonly onSelectEnvironment: (nextEnvId: EnvironmentId) => void;
}) {
  const isZh = useIsZhLocale();
  const { bots } = useBots(primaryEnvId);
  const projects = useProjects().filter(
    (p) => p.environmentId === primaryEnvId && p.archivedAt == null && !p.isScratch,
  );
  const threads = useQuietThreadShells()
    .filter((t) => t.environmentId === primaryEnvId && t.archivedAt == null)
    .slice(0, 20);

  const [rooms, setRooms] = useState<ReadonlyArray<BotRoomSummary>>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<BotRoomId | null>(null);
  const [detail, setDetail] = useState<BotRoomDetail | null>(null);
  const [listTick, setListTick] = useState(0);
  const [detailTick, setDetailTick] = useState(0);
  const [creating, setCreating] = useState(false);

  // Create form state
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [pickedBotIds, setPickedBotIds] = useState<TaskAgentId[]>([]);
  const [newModeratorWrapUp, setNewModeratorWrapUp] = useState(false);
  const [newBudget, setNewBudget] = useState("1.00");

  // Chat composer & context ref form
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [addingContext, setAddingContext] = useState(false);
  const [ctxKind, setCtxKind] = useState<"project" | "file" | "thread">("project");
  const [ctxValue, setCtxValue] = useState("");
  const [crystallizeSeed, setCrystallizeSeed] = useState<{
    readonly title: string;
    readonly body: string;
    readonly quote: string;
  } | null>(null);

  const botById = new Map<string, Bot>(bots.map((b) => [b.agent.id as string, b]));

  const refreshList = () => {
    setListTick((n) => n + 1);
  };

  const refreshDetail = (_roomId?: BotRoomId) => {
    setDetailTick((n) => n + 1);
  };

  const listFetchKey = `${primaryEnvId}:${listTick}`;
  const listLoading = loadedKey !== listFetchKey;
  const detailFetchKey = selectedRoomId ? `${primaryEnvId}:${selectedRoomId}:${detailTick}` : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads room list on mount, environment change, or explicit refresh tick.
  useEffect(() => {
    let active = true;
    const expectedKey = listFetchKey;
    void evieBotRoomsRpc
      .list(primaryEnvId)
      .then((list) => {
        if (!active || expectedKey !== listFetchKey) return;
        setRooms(list);
        setLoadedKey(expectedKey);
        if (list[0]) {
          const firstId = list[0].id;
          setSelectedRoomId((prev) => prev ?? firstId);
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
  }, [listFetchKey, primaryEnvId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads selected room messages when selection or refresh tick changes.
  useEffect(() => {
    if (!selectedRoomId || !detailFetchKey) return;
    let active = true;
    const expectedKey = detailFetchKey;
    void evieBotRoomsRpc
      .get(primaryEnvId, { roomId: selectedRoomId, limit: 150 })
      .then((res) => {
        if (active && expectedKey === detailFetchKey) setDetail(res);
      })
      .catch(() => {
        // Keep previous view on transient error.
      });
    return () => {
      active = false;
    };
  }, [detailFetchKey, primaryEnvId, selectedRoomId]);

  // Poll only while the room runtime is actively running fan-out/relay turns; zero idle polling.
  const isRuntimeActive = detail?.room.runtime.active === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Polls active room progress while bot turns are executing, stopping immediately on idle.
  useEffect(() => {
    if (!selectedRoomId || !isRuntimeActive) return;
    const timer = window.setInterval(() => {
      void evieBotRoomsRpc
        .get(primaryEnvId, { roomId: selectedRoomId, limit: 150 })
        .then((res) => setDetail(res))
        .catch(() => {});
    }, 850);
    return () => window.clearInterval(timer);
  }, [primaryEnvId, selectedRoomId, isRuntimeActive]);

  const handleCreateRoom = async () => {
    if (!primaryEnvId || pickedBotIds.length === 0) return;
    const parsedBudget = Number.parseFloat(newBudget);
    try {
      const created = await evieBotRoomsRpc.create(primaryEnvId, {
        ...(newTitle.trim() ? { title: newTitle.trim() } : {}),
        ...(newDesc.trim() ? { description: newDesc.trim() } : {}),
        memberBotIds: pickedBotIds,
        leadBotId: pickedBotIds[0] ?? null,
        moderatorWrapUp: newModeratorWrapUp,
        budgetUsd: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : null,
      });
      setCreating(false);
      setNewTitle("");
      setNewDesc("");
      setPickedBotIds([]);
      setSelectedRoomId(created.room.id);
      setDetail(created);
      await refreshList();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "创建群聊失败", "Could not create room"),
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleSend = async () => {
    if (!primaryEnvId || !selectedRoomId || !draft.trim() || sending) return;
    const text = draft.trim();
    setDraft("");
    setSending(true);
    try {
      const next = await evieBotRoomsRpc.sendMessage(primaryEnvId, {
        roomId: selectedRoomId,
        text: TrimmedNonEmptyString.make(text),
      });
      setDetail(next);
      // Schedule one quick follow-up fetch so fast replies appear right away even if idle already.
      window.setTimeout(() => {
        void refreshDetail(selectedRoomId);
        void refreshList();
      }, 450);
    } catch (err) {
      setDraft(text);
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "发送失败", "Could not send message"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSending(false);
    }
  };

  const handleAddContextRef = async () => {
    if (!primaryEnvId || !detail || !ctxValue.trim()) return;
    let ref: BotRoomContextRef;
    if (ctxKind === "project") {
      const proj = projects.find((p) => p.id === ctxValue);
      if (!proj) return;
      ref = {
        kind: "project",
        id: TrimmedNonEmptyString.make(proj.id),
        label: TrimmedNonEmptyString.make(proj.title),
        projectId: proj.id,
      };
    } else if (ctxKind === "thread") {
      const thread = threads.find((t) => t.id === ctxValue);
      if (!thread) return;
      ref = {
        kind: "thread",
        id: TrimmedNonEmptyString.make(thread.id),
        label: TrimmedNonEmptyString.make(thread.title),
        projectId: thread.projectId,
      };
    } else {
      const trimmedPath = ctxValue.trim();
      const base = trimmedPath.split("/").pop() || trimmedPath;
      ref = {
        kind: "file",
        id: TrimmedNonEmptyString.make(trimmedPath),
        label: TrimmedNonEmptyString.make(base),
        projectId: projects[0]?.id ?? null,
      };
    }

    const updated = await evieBotRoomsRpc.update(primaryEnvId, {
      roomId: detail.room.id,
      contextRefs: [...detail.room.contextRefs, ref],
    });
    setDetail((prev) => (prev ? { ...prev, room: updated } : prev));
    setCtxValue("");
    setAddingContext(false);
  };

  const handleRemoveContextRef = async (index: number) => {
    if (!primaryEnvId || !detail) return;
    const nextRefs = detail.room.contextRefs.filter((_, i) => i !== index);
    const updated = await evieBotRoomsRpc.update(primaryEnvId, {
      roomId: detail.room.id,
      contextRefs: nextRefs,
    });
    setDetail((prev) => (prev ? { ...prev, room: updated } : prev));
  };

  const handlePinDecision = async (msg: BotRoomMessage) => {
    if (!primaryEnvId || !detail) return;
    const snippet = msg.text.trim().slice(0, 400);
    if (!snippet) return;
    await evieBotRoomsRpc.pinDecision(primaryEnvId, {
      roomId: detail.room.id,
      text: TrimmedNonEmptyString.make(snippet),
    });
    await refreshDetail(detail.room.id);
    toastManager.add({
      type: "success",
      title: zhEn(isZh, "已固定为群决议", "Pinned as room decision"),
    });
  };

  const renderStatusCapsule = () => {
    if (!detail) return null;
    const rt = detail.room.runtime;
    if (detail.room.paused) {
      return (
        <div
          data-testid="bot-room-status-capsule"
          className="flex items-center justify-between gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-[11px] text-amber-700 dark:text-amber-300"
        >
          <span>{detail.room.pauseReason || zhEn(isZh, "群聊已暂停", "Room paused")}</span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              if (!primaryEnvId) return;
              void evieBotRoomsRpc.resume(primaryEnvId, detail.room.id).then((room) => {
                setDetail((prev) => (prev ? { ...prev, room } : prev));
              });
            }}
          >
            <PlayIcon className="mr-1 size-3" aria-hidden />
            {zhEn(isZh, "恢复", "Resume")}
          </Button>
        </div>
      );
    }
    if (!rt.active) return null;
    const thinkingNames = rt.thinkingBotIds
      .map((id) => botById.get(id)?.agent.name ?? id)
      .join("、");
    const nextNames = rt.queuedBotIds
      .slice(0, 2)
      .map((id) => botById.get(id)?.agent.name ?? id)
      .join("、");
    const parts: string[] = [];
    if (rt.fanoutTotal > 0) {
      parts.push(
        zhEn(
          isZh,
          `${rt.fanoutCompleted}/${rt.fanoutTotal} 已回复`,
          `${rt.fanoutCompleted}/${rt.fanoutTotal} replied`,
        ),
      );
    }
    if (thinkingNames) {
      parts.push(zhEn(isZh, `正在思考：${thinkingNames}`, `Thinking: ${thinkingNames}`));
    }
    if (nextNames) {
      parts.push(zhEn(isZh, `接下来：${nextNames}`, `Next: ${nextNames}`));
    }
    return (
      <div
        data-testid="bot-room-status-capsule"
        className="flex items-center justify-between gap-2 rounded-full border border-border/70 bg-muted/50 px-3 py-1 text-[11px] text-muted-foreground"
      >
        <span className="truncate">
          {parts.join(" · ") || zhEn(isZh, "讨论进行中…", "Discussing…")}
        </span>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            if (!primaryEnvId) return;
            void evieBotRoomsRpc.stop(primaryEnvId, detail.room.id).then(() => {
              void refreshDetail(detail.room.id);
            });
          }}
        >
          <SquareIcon className="mr-1 size-2.5" aria-hidden />
          {zhEn(isZh, "停止", "Stop")}
        </Button>
      </div>
    );
  };

  return (
    <SidebarInset>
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
            <h1 className="text-sm font-medium">
              {zhEn(isZh, "Bot 群聊 (Bot Rooms)", "Bot Rooms")}
            </h1>
            <span className="text-xs text-muted-foreground">
              {zhEn(
                isZh,
                "首轮并发盲答 · 后续 @ 接力 · 写入需确认派发",
                "Parallel round-1 · @mention relay · Proposal dispatch",
              )}
            </span>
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
              <div
                data-testid="bot-rooms-empty-state"
                className="flex max-w-md flex-col items-center gap-3 text-center"
              >
                <div className="flex size-11 items-center justify-center rounded-2xl border border-border/70 bg-muted/45 text-foreground/75">
                  <MessagesSquareIcon className="size-5" aria-hidden />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-medium text-foreground">
                    {computers.length > 1 && activeComputerName
                      ? zhEn(
                          isZh,
                          `${activeComputerName} 还没有 Bot 群聊`,
                          `No Bot Rooms on ${activeComputerName} yet`,
                        )
                      : zhEn(isZh, "还没有 Bot 群聊", "No Bot Rooms yet")}
                  </h2>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {zhEn(
                      isZh,
                      "拉几个 Bot 进同一个讨论室一起评审架构或方案：首轮并发盲答、后续 @ 接力，涉及代码修改时需你确认派发。",
                      "Bring multiple Bots into one room for architecture or plan reviews: parallel round-1 answers, @mention relay, and approval-gated dispatch.",
                    )}
                  </p>
                </div>
                <Button
                  size="sm"
                  data-testid="bot-rooms-empty-create-btn"
                  onClick={() => setCreating(true)}
                >
                  <MessageSquarePlusIcon className="mr-1.5 size-3.5" aria-hidden />
                  {computers.length > 1 && activeComputerName
                    ? zhEn(
                        isZh,
                        `在 ${activeComputerName} 上新建群聊`,
                        `New Room on ${activeComputerName}`,
                      )
                    : zhEn(isZh, "新建 Bot 群聊", "Create Bot Room")}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Left Room List */}
            <aside className="w-68 shrink-0 overflow-y-auto border-r border-border bg-muted/20 p-2.5">
              {rooms.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/70 bg-background/60 p-4 text-center text-xs text-muted-foreground">
                  {zhEn(
                    isZh,
                    "保存右侧表单后，新建的群聊会出现在这里。",
                    "Your new room will appear here once created.",
                  )}
                </div>
              ) : (
                <ul className="space-y-1">
                  {rooms.map((room) => {
                    const selected = room.id === selectedRoomId && !creating;
                    return (
                      <li key={room.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setCreating(false);
                            setSelectedRoomId(room.id);
                          }}
                          className={`flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                            selected
                              ? "border-foreground/20 bg-accent/65 text-foreground"
                              : "border-transparent hover:bg-accent/35 text-muted-foreground"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate font-medium text-foreground">
                              {room.title}
                            </span>
                            <span className="shrink-0 text-[10px] text-muted-foreground">
                              {room.members.length}
                            </span>
                          </div>
                          {room.lastMessagePreview ? (
                            <span className="line-clamp-1 text-[11px] text-muted-foreground">
                              {room.lastMessagePreview}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>

            {/* Main Area */}
            <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {creating ? (
                <div className="mx-auto w-full max-w-xl space-y-4 overflow-y-auto p-6 text-xs">
                  <h2 className="text-sm font-semibold">
                    {zhEn(isZh, "创建多 Bot 群聊", "Create Multi-Bot Room")}
                  </h2>
                  <label className="block space-y-1">
                    <span className="text-muted-foreground">
                      {zhEn(isZh, "群名称（留空自动按成员命名）", "Room title (optional)")}
                    </span>
                    <Input
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder={zhEn(isZh, "如：架构评审群", "e.g. Architecture Review")}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-muted-foreground">
                      {zhEn(isZh, "讨论背景 / 规则说明", "Topic / room description")}
                    </span>
                    <Input
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder={zhEn(isZh, "简短描述本群目标", "Optional shared goal")}
                    />
                  </label>
                  <div className="space-y-2">
                    <span className="font-medium">
                      {zhEn(isZh, "选择群成员 Bot", "Select member Bots")}
                    </span>
                    {bots.length === 0 ? (
                      <p className="text-muted-foreground">
                        {zhEn(
                          isZh,
                          "请先在左侧栏创建至少一个 Bot。",
                          "Create at least one Bot first.",
                        )}
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {bots.map((bot) => {
                          const checked = pickedBotIds.includes(bot.agent.id);
                          return (
                            <button
                              key={bot.agent.id}
                              type="button"
                              onClick={() =>
                                setPickedBotIds((prev) =>
                                  prev.includes(bot.agent.id)
                                    ? prev.filter((id) => id !== bot.agent.id)
                                    : [...prev, bot.agent.id],
                                )
                              }
                              className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                                checked
                                  ? "border-foreground/35 bg-accent/60"
                                  : "border-border/70 hover:bg-accent/30"
                              }`}
                            >
                              <BotAvatar
                                botId={bot.agent.id}
                                appearance={bot.appearance}
                                state="idle"
                                size={22}
                              />
                              <span className="truncate font-medium">{bot.agent.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={newModeratorWrapUp}
                        onChange={(e) => setNewModeratorWrapUp(e.target.checked)}
                      />
                      <span>{zhEn(isZh, "首位 Bot 作为主持人收尾总结", "Moderator wrap-up")}</span>
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">
                        {zhEn(isZh, "预算上限 (USD)", "Budget cap (USD)")}
                      </span>
                      <Input
                        type="number"
                        step="0.1"
                        min="0.05"
                        value={newBudget}
                        onChange={(e) => setNewBudget(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
                      {zhEn(isZh, "取消", "Cancel")}
                    </Button>
                    <Button
                      size="sm"
                      disabled={pickedBotIds.length === 0}
                      onClick={() => void handleCreateRoom()}
                    >
                      {zhEn(isZh, "创建并进入群聊", "Create Room")}
                    </Button>
                  </div>
                </div>
              ) : detail ? (
                <>
                  {/* Room Sub-header: members, context refs, budget, controls */}
                  <div className="flex flex-col gap-2 border-b border-border/60 bg-card/30 px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <h2 className="truncate text-sm font-semibold">{detail.room.title}</h2>
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10.5px] text-muted-foreground">
                          <UsersIcon className="size-3" aria-hidden />
                          {detail.room.members.map((m) => m.name).join(" · ")}
                        </span>
                        {detail.room.budgetUsd !== null ? (
                          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                            ${detail.room.spentUsd.toFixed(3)} / ${detail.room.budgetUsd.toFixed(2)}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setAddingContext((v) => !v)}
                        >
                          <LinkIcon className="mr-1 size-3" aria-hidden />
                          {zhEn(isZh, "绑定上下文", "Context")}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            if (!primaryEnvId) return;
                            const fn = detail.room.paused
                              ? evieBotRoomsRpc.resume(primaryEnvId, detail.room.id)
                              : evieBotRoomsRpc.pause(primaryEnvId, { roomId: detail.room.id });
                            void fn.then((room) =>
                              setDetail((prev) => (prev ? { ...prev, room } : prev)),
                            );
                          }}
                        >
                          {detail.room.paused ? (
                            <>
                              <PlayIcon className="mr-1 size-3" aria-hidden />
                              {zhEn(isZh, "恢复", "Resume")}
                            </>
                          ) : (
                            <>
                              <PauseIcon className="mr-1 size-3" aria-hidden />
                              {zhEn(isZh, "暂停", "Pause")}
                            </>
                          )}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={zhEn(isZh, "删除群聊", "Archive room")}
                          onClick={() => {
                            if (!primaryEnvId) return;
                            void evieBotRoomsRpc.remove(primaryEnvId, detail.room.id).then(() => {
                              setSelectedRoomId(null);
                              setDetail(null);
                              void refreshList();
                            });
                          }}
                        >
                          <Trash2Icon className="size-3.5 text-muted-foreground hover:text-destructive" />
                        </Button>
                      </div>
                    </div>

                    {/* Bound Context Refs */}
                    {detail.room.contextRefs.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {detail.room.contextRefs.map((ref) => (
                          <span
                            key={`${ref.kind}:${ref.id}`}
                            className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/70 px-2 py-0.5 text-[11px]"
                          >
                            <span className="uppercase text-[9.5px] text-muted-foreground">
                              {ref.kind}
                            </span>
                            <span className="max-w-44 truncate">{ref.label}</span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleRemoveContextRef(
                                  detail.room.contextRefs.findIndex(
                                    (entry) => entry.kind === ref.kind && entry.id === ref.id,
                                  ),
                                )
                              }
                              className="cursor-pointer text-muted-foreground hover:text-foreground"
                            >
                              <XIcon className="size-3" aria-hidden />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {addingContext ? (
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-background p-2">
                        <select
                          value={ctxKind}
                          onChange={(e) => {
                            setCtxKind(e.target.value as "project" | "file" | "thread");
                            setCtxValue("");
                          }}
                          className="h-7 rounded-md border border-border bg-background px-2 text-xs"
                        >
                          <option value="project">{zhEn(isZh, "项目", "Project")}</option>
                          <option value="file">{zhEn(isZh, "文件", "File")}</option>
                          <option value="thread">{zhEn(isZh, "对话线程", "Thread")}</option>
                        </select>
                        {ctxKind === "project" ? (
                          <select
                            value={ctxValue}
                            onChange={(e) => setCtxValue(e.target.value)}
                            className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-xs"
                          >
                            <option value="">{zhEn(isZh, "选择项目…", "Select project…")}</option>
                            {projects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.title}
                              </option>
                            ))}
                          </select>
                        ) : ctxKind === "thread" ? (
                          <select
                            value={ctxValue}
                            onChange={(e) => setCtxValue(e.target.value)}
                            className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-xs"
                          >
                            <option value="">{zhEn(isZh, "选择线程…", "Select thread…")}</option>
                            {threads.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.title}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Input
                            className="h-7 flex-1 text-xs"
                            value={ctxValue}
                            onChange={(e) => setCtxValue(e.target.value)}
                            placeholder={zhEn(isZh, "输入绝对或项目内文件路径…", "File path…")}
                          />
                        )}
                        <Button size="xs" onClick={() => void handleAddContextRef()}>
                          <PlusIcon className="mr-1 size-3" aria-hidden />
                          {zhEn(isZh, "绑定", "Bind")}
                        </Button>
                      </div>
                    ) : null}

                    {/* Pinned Decisions */}
                    {detail.decisions.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/60 bg-muted/35 px-2.5 py-1.5 text-[11px]">
                        <PinIcon className="size-3 shrink-0 text-foreground/70" aria-hidden />
                        <span className="font-medium">
                          {zhEn(isZh, "已定结论：", "Decisions:")}
                        </span>
                        <span className="truncate text-muted-foreground">
                          {detail.decisions[0]?.text}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* IM Bubble Timeline */}
                  <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 scrollbar-gutter-both">
                    {detail.messages.length === 0 ? (
                      <div className="mx-auto max-w-md rounded-xl border border-dashed border-border/70 p-6 text-center text-xs text-muted-foreground">
                        {zhEn(
                          isZh,
                          "发一条消息即可唤醒全员并发盲答，或使用 @名字 点名特定 Bot。讨论中随时发消息可立即打断重来。",
                          "Send a message to wake all Bots in parallel, or @mention a specific Bot. Sending while Bots reply immediately preempts.",
                        )}
                      </div>
                    ) : null}

                    {detail.messages.map((msg) => {
                      if (msg.kind === "system") {
                        return (
                          <div
                            key={msg.id}
                            className="text-center text-[11px] text-muted-foreground"
                          >
                            {msg.text}
                          </div>
                        );
                      }
                      if (msg.kind === "decision") {
                        return (
                          <div
                            key={msg.id}
                            className="mx-auto flex max-w-xl items-start gap-2 rounded-lg border border-border/80 bg-muted/45 px-3 py-2 text-xs"
                          >
                            <PinIcon className="mt-0.5 size-3.5 shrink-0 text-foreground/75" />
                            <div className="min-w-0 flex-1">
                              <span className="font-medium">
                                {zhEn(isZh, "已固定决议", "Pinned Decision")}
                              </span>
                              <p className="mt-0.5 whitespace-pre-wrap text-foreground/90">
                                {msg.text}
                              </p>
                            </div>
                          </div>
                        );
                      }
                      if (msg.kind === "proposal" && msg.proposal) {
                        const prop = msg.proposal;
                        return (
                          <div
                            key={msg.id}
                            data-testid={`bot-room-proposal-${prop.proposalId}`}
                            className="mx-auto max-w-xl space-y-2 rounded-xl border border-border bg-card p-3 text-xs shadow-2xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-foreground">
                                {prop.kind === "write"
                                  ? zhEn(isZh, "变更行动建议", "Write Action Proposal")
                                  : zhEn(isZh, "只读调研建议", "Research Proposal")}
                                {" · "}
                                {prop.targetBotName}
                              </span>
                              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                                {prop.status}
                              </span>
                            </div>
                            <p className="font-medium text-foreground">{prop.title}</p>
                            <p className="whitespace-pre-wrap text-muted-foreground">{prop.task}</p>
                            {prop.readOnlyFallbackReason ? (
                              <p className="rounded bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                                {prop.readOnlyFallbackReason}
                              </p>
                            ) : null}
                            {prop.status === "pending" ? (
                              <div className="flex items-center justify-end gap-1.5 pt-1">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => {
                                    if (!primaryEnvId) return;
                                    void evieBotRoomsRpc
                                      .dismissProposal(primaryEnvId, {
                                        roomId: detail.room.id,
                                        messageId: msg.id,
                                      })
                                      .then(() => refreshDetail(detail.room.id));
                                  }}
                                >
                                  {zhEn(isZh, "忽略", "Dismiss")}
                                </Button>
                                <Button
                                  size="xs"
                                  onClick={() => {
                                    if (!primaryEnvId) return;
                                    void evieBotRoomsRpc
                                      .dispatchProposal(primaryEnvId, {
                                        roomId: detail.room.id,
                                        messageId: msg.id,
                                      })
                                      .then(() => refreshDetail(detail.room.id));
                                  }}
                                >
                                  <CheckCircle2Icon className="mr-1 size-3" aria-hidden />
                                  {zhEn(isZh, "一键派发执行", "Dispatch Task")}
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        );
                      }
                      if (msg.kind === "work_card") {
                        return (
                          <div
                            key={msg.id}
                            className="mx-auto max-w-xl rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
                          >
                            {msg.text}
                          </div>
                        );
                      }
                      if (msg.kind === "human") {
                        return (
                          <div key={msg.id} className="flex justify-end">
                            <div className="max-w-[78%] rounded-2xl rounded-tr-sm bg-foreground px-3.5 py-2 text-xs whitespace-pre-wrap text-background">
                              {msg.text}
                            </div>
                          </div>
                        );
                      }

                      // Bot message bubble (left)
                      const bot = msg.authorBotId ? botById.get(msg.authorBotId) : undefined;
                      return (
                        <div key={msg.id} className="group flex items-start gap-2.5">
                          <div className="mt-0.5 shrink-0">
                            <BotAvatar
                              botId={msg.authorBotId ?? "bot"}
                              appearance={bot?.appearance}
                              state="idle"
                              size={26}
                            />
                          </div>
                          <div className="min-w-0 max-w-[80%] space-y-1">
                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="font-medium text-foreground">{msg.authorName}</span>
                              {msg.authorSlug ? (
                                <span className="font-mono text-[10px]">@{msg.authorSlug}</span>
                              ) : null}
                            </div>
                            <div className="rounded-2xl rounded-tl-sm border border-border/75 bg-card/80 px-3.5 py-2 text-xs leading-relaxed whitespace-pre-wrap text-foreground">
                              {msg.text}
                            </div>
                            <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                              <button
                                type="button"
                                onClick={() => void handlePinDecision(msg)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                <PinIcon className="size-3" aria-hidden />
                                {zhEn(isZh, "固定为决议", "Pin decision")}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setCrystallizeSeed({
                                    title: `${detail.room.title} · ${msg.authorName}`,
                                    body: msg.text,
                                    quote: msg.text.slice(0, 220),
                                  })
                                }
                                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                <SparklesIcon className="size-3" aria-hidden />
                                {zhEn(isZh, "沉淀为资产", "Crystallize")}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quiet Status Capsule + Composer */}
                  <div className="space-y-2 border-t border-border/60 bg-background px-4 py-3">
                    {renderStatusCapsule()}

                    <div className="flex flex-wrap items-center gap-1">
                      {detail.room.members.map((m) => (
                        <button
                          key={m.botId}
                          type="button"
                          onClick={() =>
                            setDraft(
                              (prev) =>
                                `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${m.name} `,
                            )
                          }
                          className="cursor-pointer rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          @{m.name}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-end gap-2">
                      <Textarea
                        rows={2}
                        data-testid="bot-room-composer"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void handleSend();
                          }
                        }}
                        placeholder={zhEn(
                          isZh,
                          "输入问题唤醒全员，或 @Bot 点名（Enter 发送，Shift+Enter 换行）…",
                          "Message the room or @mention a Bot (Enter to send)…",
                        )}
                        className="flex-1 resize-none text-xs"
                      />
                      <Button
                        size="sm"
                        disabled={sending || !draft.trim()}
                        data-testid="bot-room-send-btn"
                        onClick={() => void handleSend()}
                      >
                        <SendHorizontalIcon className="mr-1 size-3.5" aria-hidden />
                        {zhEn(isZh, "发送", "Send")}
                      </Button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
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
      </div>

      {crystallizeSeed && primaryEnvId ? (
        <CrystallizeDialog
          environmentId={primaryEnvId}
          initialTitle={crystallizeSeed.title}
          initialBody={crystallizeSeed.body}
          initialQuote={crystallizeSeed.quote}
          projectId={projects[0]?.id ?? null}
          onClose={() => setCrystallizeSeed(null)}
        />
      ) : null}
    </SidebarInset>
  );
}
