import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  Bot,
  BotRoomDetail,
  BotRoomMessage,
  BotRoomWork,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import {
  ArrowUpRightIcon,
  AtSignIcon,
  CheckIcon,
  CrownIcon,
  FileCode2Icon,
  FolderGit2Icon,
  LinkIcon,
  MessageSquareIcon,
  PauseIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
  UserMinusIcon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../../apps/web/src/components/ui/input.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { BotStageSizeControl } from "../BotChatStageHeader.tsx";
import {
  botRoomOrderKey,
  togglePinBot,
  updateBotOrganization,
  useBotOrganization,
} from "../botOrganization.ts";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { formatWorkStatusText } from "./BotRoomWorkDrawer.tsx";

export interface BotRoomRosterPanelProps {
  readonly environmentId?: EnvironmentId | undefined;
  readonly detail: BotRoomDetail;
  readonly allBots: ReadonlyArray<Bot>;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly threads: ReadonlyArray<{
    readonly id: ThreadId;
    readonly title: string;
    readonly projectId: ProjectId | null;
  }>;
  readonly initialSection?: "roster" | "context" | undefined;
  readonly onClose: () => void;
  readonly onMentionBot: (botName: string) => void;
  readonly onUpdateRoom: (patch: {
    readonly title?: string;
    readonly description?: string;
    readonly leadBotId?: TaskAgentId | null;
    readonly moderatorWrapUp?: boolean;
    readonly autoContinue?: boolean;
    readonly leadFirst?: boolean;
    readonly fastChat?: boolean;
  }) => Promise<void>;
  readonly onInspectWorkCard?: ((msg: BotRoomMessage) => void) | undefined;
  readonly onOpenWorkDrawer?: ((work: BotRoomWork) => void) | undefined;
  readonly onAddMember: (botId: TaskAgentId) => Promise<void>;
  readonly onRemoveMember: (botId: TaskAgentId) => Promise<void>;
  readonly onAddContextRef: (kind: "project" | "file" | "thread", value: string) => Promise<void>;
  readonly onRemoveContextRef: (index: number) => Promise<void>;
  readonly onTogglePause: () => Promise<void>;
  readonly onArchiveRoom: () => Promise<void>;
}

/**
 * GrokBot-style Room Details & Live Member Management Drawer.
 * Lets users add/remove Bots mid-discussion, switch Lead moderator, bind/unbind context,
 * edit room goal, inspect pinned decisions, pause/resume, or archive safely.
 */
export function BotRoomRosterPanel({
  environmentId,
  detail,
  allBots,
  botById,
  projects,
  threads,
  initialSection = "roster",
  onClose,
  onMentionBot,
  onUpdateRoom,
  onInspectWorkCard,
  onOpenWorkDrawer,
  onAddMember,
  onRemoveMember,
  onAddContextRef,
  onRemoveContextRef,
  onTogglePause,
  onArchiveRoom,
}: BotRoomRosterPanelProps) {
  const isZh = useIsZhLocale();
  const organization = useBotOrganization();
  const { room, messages, decisions } = detail;
  const roomPinKey = environmentId ? botRoomOrderKey(environmentId, room.id) : null;
  const isRoomPinned = roomPinKey !== null && organization.pinnedKeys.includes(roomPinKey);
  const roomWorks = detail.works ?? [];
  const legacyWorkCards =
    roomWorks.length > 0 ? [] : messages.filter((msg) => msg.kind === "work_card").toReversed();

  const [titleDraft, setTitleDraft] = useState<string>(room.title);
  const [descDraft, setDescDraft] = useState<string>(room.description);
  const [savingMeta, setSavingMeta] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [addingContext, setAddingContext] = useState(initialSection === "context");
  const [ctxKind, setCtxKind] = useState<"project" | "file" | "thread">("project");
  const [ctxValue, setCtxValue] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);

  const memberIdSet = new Set<string>(room.members.map((m) => m.botId));
  const availableBots = allBots.filter(
    (b) => !memberIdSet.has(b.agent.id) && b.agent.enabled && b.agent.archivedAt === null,
  );

  const metaDirty =
    titleDraft.trim() !== room.title.trim() || descDraft.trim() !== room.description.trim();

  const handleSaveMeta = async () => {
    if (!metaDirty || !titleDraft.trim() || savingMeta) return;
    setSavingMeta(true);
    try {
      await onUpdateRoom({
        title: titleDraft.trim(),
        description: descDraft.trim(),
      });
    } finally {
      setSavingMeta(false);
    }
  };

  return (
    <aside
      data-testid="bot-room-roster-panel"
      className="flex w-80 shrink-0 flex-col overflow-hidden border-l border-border/60 bg-card/45 text-xs"
    >
      {/* Drawer Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border/55 px-4 py-3">
        <span className="font-semibold text-foreground">
          {zhEn(isZh, "群聊信息与成员", "Room Details")}
        </span>
        <button
          type="button"
          aria-label={zhEn(isZh, "关闭群聊信息", "Close room details")}
          onClick={onClose}
          className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3.5" aria-hidden />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        {/* Room Tasks Progress List */}
        {roomWorks.length > 0 || legacyWorkCards.length > 0 ? (
          <section className="space-y-2" data-testid="bot-room-roster-tasks">
            <div className="text-[11px] font-medium text-muted-foreground">
              {zhEn(
                isZh,
                `本群任务 (${roomWorks.length + legacyWorkCards.length})`,
                `Room Tasks (${roomWorks.length + legacyWorkCards.length})`,
              )}
            </div>
            <ul className="space-y-1.5">
              {roomWorks.map((work) => {
                const isLive = work.status === "running";
                const isWarn =
                  work.status === "blocked" ||
                  work.status === "failed" ||
                  work.status === "awaiting_approval";
                const worker = botById.get(work.targetBotId);
                return (
                  <li key={work.id}>
                    <button
                      type="button"
                      onClick={() => onOpenWorkDrawer?.(work)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-border/55 bg-background/70 px-2.5 py-2 text-left transition-colors hover:bg-accent/50"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <BotAvatar
                          botId={work.targetBotId}
                          appearance={worker?.appearance}
                          size={20}
                          state={isLive ? "working" : isWarn ? "idle" : "done"}
                          live={isLive}
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{work.title}</div>
                          <div className="truncate text-[10.5px] text-muted-foreground">
                            {work.targetBotName} · {formatWorkStatusText(work.status, isZh)}
                          </div>
                        </div>
                      </div>
                      <ArrowUpRightIcon
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    </button>
                  </li>
                );
              })}
              {legacyWorkCards.map((card) => {
                const st = (card.workStatus ?? "").trim().toLowerCase();
                const isLive = st === "in progress" || st === "running" || st === "queued";
                const isWarn = st === "blocked" || st === "needs you" || st === "failed";
                const worker = card.authorBotId ? botById.get(card.authorBotId) : undefined;
                return (
                  <li
                    key={card.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border/55 bg-background/70 px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {card.authorBotId ? (
                        <BotAvatar
                          botId={card.authorBotId}
                          appearance={worker?.appearance}
                          size={20}
                          state={isLive ? "working" : isWarn ? "idle" : "done"}
                          live={isLive}
                        />
                      ) : null}
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">
                          {card.workTitle ?? card.text}
                        </div>
                        <div className="truncate text-[10.5px] text-muted-foreground">
                          {card.authorName} ·{" "}
                          {st === "in progress" || st === "running"
                            ? zhEn(isZh, "进行中", "Working")
                            : st === "queued"
                              ? zhEn(isZh, "排队中", "Queued")
                              : st === "blocked" || st === "needs you"
                                ? zhEn(isZh, "卡住了", "Needs You")
                                : st === "failed"
                                  ? zhEn(isZh, "没跑成功", "Failed")
                                  : zhEn(isZh, "已完成", "Done")}
                        </div>
                      </div>
                    </div>
                    {card.workThreadId && onInspectWorkCard ? (
                      <button
                        type="button"
                        onClick={() => onInspectWorkCard(card)}
                        aria-label={zhEn(isZh, "查看执行过程", "Inspect execution")}
                        className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <ArrowUpRightIcon className="size-3.5" aria-hidden />
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {/* Room Name & Topic */}
        <section className="space-y-2">
          <div className="text-[11px] font-medium text-muted-foreground">
            {zhEn(isZh, "群名称与目标", "Name & Goal")}
          </div>
          <Input
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            placeholder={zhEn(isZh, "群名称", "Room name")}
            className="h-8 text-xs"
          />
          <Input
            value={descDraft}
            onChange={(e) => setDescDraft(e.target.value)}
            placeholder={zhEn(isZh, "添加讨论目标或协作规则…", "Shared topic or rules…")}
            className="h-8 text-xs"
          />
          {metaDirty ? (
            <div className="flex justify-end">
              <Button
                size="xs"
                disabled={savingMeta || !titleDraft.trim()}
                onClick={() => void handleSaveMeta()}
              >
                <CheckIcon className="mr-1 size-3" aria-hidden />
                {zhEn(isZh, "保存修改", "Save")}
              </Button>
            </div>
          ) : null}

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/70 px-3 py-2">
            <span className="min-w-0">
              <span className="block text-[11.5px] text-foreground/90">
                {zhEn(isZh, "派活前先问我", "Ask before starting tasks")}
              </span>
              <span className="block text-[10.5px] text-muted-foreground">
                {zhEn(
                  isZh,
                  "关闭时组长直接安排成员开工，开启后每次干活前会先等你点确认",
                  "Off by default so the Lead starts teammates automatically; turn on to confirm first",
                )}
              </span>
            </span>
            <input
              type="checkbox"
              data-testid="bot-room-roster-require-approval"
              checked={room.autoContinue === false}
              onChange={(e) => void onUpdateRoom({ autoContinue: !e.target.checked })}
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/70 px-3 py-2">
            <span className="min-w-0">
              <span className="block text-[11.5px] text-foreground/90">
                {zhEn(isZh, "群聊快速回复", "Quick chat replies")}
              </span>
              <span className="block text-[10.5px] text-muted-foreground">
                {zhEn(
                  isZh,
                  "聊天时快速响应，真正动手干活时自动切到最高深度",
                  "Fast replies when talking; full depth automatically when executing work",
                )}
              </span>
            </span>
            <input
              type="checkbox"
              data-testid="bot-room-roster-fast-chat"
              checked={room.fastChat !== false}
              onChange={(e) => void onUpdateRoom({ fastChat: e.target.checked })}
            />
          </label>
          <div
            data-testid="bot-room-roster-avatar-size"
            className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/70 px-3 py-2"
          >
            <span className="text-[11.5px] text-foreground/90">
              {zhEn(isZh, "顶部悬浮头像", "Floating avatar")}
            </span>
            <BotStageSizeControl />
          </div>
        </section>

        {/* Live Member Roster */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              {zhEn(isZh, `群成员 (${room.members.length})`, `Members (${room.members.length})`)}
            </span>
            <Button
              size="xs"
              variant="ghost"
              data-testid="bot-room-add-member-toggle"
              onClick={() => setAddingMember((v) => !v)}
            >
              <UserPlusIcon className="mr-1 size-3" aria-hidden />
              {zhEn(isZh, "拉人进群", "Add Bot")}
            </Button>
          </div>

          {addingMember ? (
            <div
              data-testid="bot-room-add-member-picker"
              className="space-y-1.5 rounded-xl border border-border/70 bg-background/85 p-2"
            >
              {availableBots.length === 0 ? (
                <p className="px-1.5 py-1 text-[11px] text-muted-foreground">
                  {zhEn(
                    isZh,
                    "当前设备的全部可用 Bot 都已在群里。",
                    "All available Bots are already in this room.",
                  )}
                </p>
              ) : (
                availableBots.map((bot) => (
                  <button
                    key={bot.agent.id}
                    type="button"
                    data-testid={`bot-room-add-member-option-${bot.agent.id}`}
                    onClick={() => {
                      void onAddMember(bot.agent.id);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <BotAvatar
                        botId={bot.agent.id}
                        appearance={bot.appearance}
                        size={22}
                        state="idle"
                      />
                      <span className="truncate font-medium text-foreground">{bot.agent.name}</span>
                    </span>
                    <PlusIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  </button>
                ))
              )}
            </div>
          ) : null}

          <ul className="space-y-1.5">
            {room.members.map((member) => {
              const bot = botById.get(member.botId);
              const isLead = room.leadBotId === member.botId;
              const isThinking =
                room.runtime.active && room.runtime.thinkingBotIds.includes(member.botId);
              const isQueued =
                room.runtime.active && room.runtime.queuedBotIds.includes(member.botId);
              const canRemove = room.members.length > 1;
              return (
                <li
                  key={member.botId}
                  data-testid={`bot-room-roster-member-${member.botId}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border/55 bg-background/70 px-2.5 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <BotAvatar
                      botId={member.botId}
                      appearance={bot?.appearance}
                      size={26}
                      state={isThinking ? "thinking" : isQueued ? "working" : "idle"}
                      live={isThinking}
                      interactive
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate font-medium text-foreground">{member.name}</span>
                        {isLead ? (
                          <CrownIcon className="size-3 shrink-0 text-amber-500" aria-hidden />
                        ) : null}
                      </div>
                      <span className="block truncate text-[10.5px] text-muted-foreground">
                        {isThinking
                          ? zhEn(isZh, "正在回复…", "Replying…")
                          : isQueued
                            ? zhEn(isZh, "接下来回复", "Next up")
                            : isLead
                              ? zhEn(isZh, "组长", "Lead")
                              : `@${member.slug}`}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      aria-label={zhEn(isZh, `@${member.name}`, `Mention @${member.name}`)}
                      onClick={() => onMentionBot(member.name)}
                      className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <AtSignIcon className="size-3" aria-hidden />
                    </button>
                    {!isLead ? (
                      <button
                        type="button"
                        aria-label={zhEn(isZh, "设为组长", "Make Room Lead")}
                        onClick={() => void onUpdateRoom({ leadBotId: member.botId })}
                        className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-amber-500"
                      >
                        <CrownIcon className="size-3" aria-hidden />
                      </button>
                    ) : null}
                    {canRemove ? (
                      <button
                        type="button"
                        data-testid={`bot-room-remove-member-${member.botId}`}
                        aria-label={zhEn(isZh, "移出群聊", "Remove from room")}
                        onClick={() => void onRemoveMember(member.botId)}
                        className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      >
                        <UserMinusIcon className="size-3" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Bound Context */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              {zhEn(
                isZh,
                `共享上下文 (${room.contextRefs.length})`,
                `Shared Context (${room.contextRefs.length})`,
              )}
            </span>
            <Button size="xs" variant="ghost" onClick={() => setAddingContext((v) => !v)}>
              <LinkIcon className="mr-1 size-3" aria-hidden />
              {zhEn(isZh, "绑定", "Bind")}
            </Button>
          </div>

          {addingContext ? (
            <div className="space-y-2 rounded-xl border border-border/70 bg-background/85 p-2.5">
              <div className="flex gap-1.5">
                {(["project", "thread", "file"] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      setCtxKind(kind);
                      setCtxValue("");
                    }}
                    className={cn(
                      "flex-1 cursor-pointer rounded-lg border px-2 py-1 text-[11px] transition-colors",
                      ctxKind === kind
                        ? "border-primary/40 bg-primary/10 font-medium text-foreground"
                        : "border-border/60 text-muted-foreground hover:bg-accent/50",
                    )}
                  >
                    {kind === "project"
                      ? zhEn(isZh, "项目", "Project")
                      : kind === "thread"
                        ? zhEn(isZh, "对话", "Thread")
                        : zhEn(isZh, "文件", "File")}
                  </button>
                ))}
              </div>
              {ctxKind === "project" ? (
                <select
                  value={ctxValue}
                  onChange={(e) => setCtxValue(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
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
                  className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                >
                  <option value="">{zhEn(isZh, "选择对话线程…", "Select thread…")}</option>
                  {threads.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  value={ctxValue}
                  onChange={(e) => setCtxValue(e.target.value)}
                  placeholder={zhEn(isZh, "输入文件路径…", "File path…")}
                  className="h-8 text-xs"
                />
              )}
              <div className="flex justify-end gap-1.5">
                <Button size="xs" variant="ghost" onClick={() => setAddingContext(false)}>
                  {zhEn(isZh, "取消", "Cancel")}
                </Button>
                <Button
                  size="xs"
                  disabled={!ctxValue.trim()}
                  onClick={() => {
                    void onAddContextRef(ctxKind, ctxValue).then(() => {
                      setCtxValue("");
                      setAddingContext(false);
                    });
                  }}
                >
                  <PlusIcon className="mr-1 size-3" aria-hidden />
                  {zhEn(isZh, "添加", "Add")}
                </Button>
              </div>
            </div>
          ) : null}

          {room.contextRefs.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              {zhEn(
                isZh,
                "绑定项目、文件或对话后，所有 Bot 都会共享这份背景。",
                "Bind a project, file, or thread so every Bot shares the same context.",
              )}
            </p>
          ) : (
            <ul className="space-y-1">
              {room.contextRefs.map((ref, idx) => (
                <li
                  key={`${ref.kind}:${ref.id}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/55 bg-background/70 px-2.5 py-1.5"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {ref.kind === "project" ? (
                      <FolderGit2Icon
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    ) : ref.kind === "thread" ? (
                      <MessageSquareIcon
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    ) : (
                      <FileCode2Icon
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    )}
                    <span className="truncate text-foreground/90">{ref.label}</span>
                  </span>
                  <button
                    type="button"
                    aria-label={zhEn(isZh, "移除上下文", "Remove context")}
                    onClick={() => void onRemoveContextRef(idx)}
                    className="cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Pinned Decisions */}
        {decisions.length > 0 ? (
          <section className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <PinIcon className="size-3" aria-hidden />
              <span>
                {zhEn(
                  isZh,
                  `已定决议 (${decisions.length})`,
                  `Pinned Decisions (${decisions.length})`,
                )}
              </span>
            </div>
            <ul className="space-y-1.5">
              {decisions.map((decision) => (
                <li
                  key={decision.id}
                  className="rounded-xl border border-border/55 bg-background/70 px-2.5 py-2 text-[11.5px] leading-relaxed text-foreground/90"
                >
                  {decision.text}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Room Controls */}
        <section className="space-y-2 border-t border-border/55 pt-4">
          {roomPinKey !== null ? (
            <Button
              size="xs"
              variant="outline"
              data-testid="bot-room-roster-pin-toggle"
              className="w-full justify-center"
              onClick={() => updateBotOrganization((current) => togglePinBot(current, roomPinKey))}
            >
              {isRoomPinned ? (
                <>
                  <PinOffIcon className="mr-1.5 size-3" aria-hidden />
                  {zhEn(isZh, "取消置顶群聊", "Unpin Room")}
                </>
              ) : (
                <>
                  <PinIcon className="mr-1.5 size-3" aria-hidden />
                  {zhEn(isZh, "置顶群聊到侧边栏顶部", "Pin Room to Top")}
                </>
              )}
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            className="w-full justify-center"
            onClick={() => void onTogglePause()}
          >
            {room.paused ? (
              <>
                <PlayIcon className="mr-1.5 size-3" aria-hidden />
                {zhEn(isZh, "恢复群聊响应", "Resume Room")}
              </>
            ) : (
              <>
                <PauseIcon className="mr-1.5 size-3" aria-hidden />
                {zhEn(isZh, "暂时静音群聊", "Pause Room")}
              </>
            )}
          </Button>

          {confirmArchive ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-destructive/30 bg-destructive/8 p-2">
              <Button
                size="xs"
                variant="ghost"
                className="flex-1"
                onClick={() => setConfirmArchive(false)}
              >
                {zhEn(isZh, "取消", "Cancel")}
              </Button>
              <Button
                size="xs"
                variant="destructive"
                className="flex-1"
                onClick={() => void onArchiveRoom()}
              >
                {zhEn(isZh, "确认归档", "Confirm Archive")}
              </Button>
            </div>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              className="w-full justify-center text-muted-foreground hover:text-destructive"
              onClick={() => setConfirmArchive(true)}
            >
              <Trash2Icon className="mr-1.5 size-3" aria-hidden />
              {zhEn(isZh, "归档删除群聊", "Archive Room")}
            </Button>
          )}
        </section>
      </div>
    </aside>
  );
}
