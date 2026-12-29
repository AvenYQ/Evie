import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotRoomDetail, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import {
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
import { useState, type ReactNode } from "react";

import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../../apps/web/src/components/ui/input.tsx";
import { Switch } from "../../../../../apps/web/src/components/ui/switch.tsx";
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

const OPAQUE_SLUG_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^[0-9a-f]{12,}$/i;

function formatMemberSecondaryLabel(input: {
  readonly isThinking: boolean;
  readonly isQueued: boolean;
  readonly isLead: boolean;
  readonly slug: string;
  readonly isZh: boolean;
}): string {
  if (input.isThinking) return zhEn(input.isZh, "正在回复…", "Replying…");
  if (input.isQueued) return zhEn(input.isZh, "接下来回复", "Next up");
  if (input.isLead) return zhEn(input.isZh, "群组长", "Room Lead");
  const cleanSlug = input.slug.trim();
  if (cleanSlug.length > 0 && !OPAQUE_SLUG_RE.test(cleanSlug)) {
    return `@${cleanSlug}`;
  }
  return zhEn(input.isZh, "群成员", "Member");
}

function DrawerSection({
  title,
  count,
  action,
  testId,
  children,
}: {
  readonly title: string;
  readonly count?: number | undefined;
  readonly action?: ReactNode;
  readonly testId?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-1.5" data-testid={testId}>
      <div className="flex min-h-6 items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
          <span className="truncate">{title}</span>
          {count !== undefined ? <span className="tabular-nums opacity-70">{count}</span> : null}
        </div>
        {action ? <div className="flex shrink-0 items-center">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

const GROUP_SURFACE_CLASS =
  "overflow-hidden rounded-xl border border-border/60 bg-background/80 divide-y divide-border/45";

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
  readonly onAddMember: (botId: TaskAgentId) => Promise<void>;
  readonly onRemoveMember: (botId: TaskAgentId) => Promise<void>;
  readonly onAddContextRef: (kind: "project" | "file" | "thread", value: string) => Promise<void>;
  readonly onRemoveContextRef: (index: number) => Promise<void>;
  readonly onTogglePause: () => Promise<void>;
  readonly onArchiveRoom: () => Promise<void>;
}

/**
 * Raycast-aligned Room Settings & Member Inspector Drawer.
 * Enforces a strict two-step type scale (`13px` primary / `11.5px` secondary) and unified
 * hairline-divided grouped surfaces matching Evie's sidebar and Settings visual system.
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
  onAddMember,
  onRemoveMember,
  onAddContextRef,
  onRemoveContextRef,
  onTogglePause,
  onArchiveRoom,
}: BotRoomRosterPanelProps) {
  const isZh = useIsZhLocale();
  const organization = useBotOrganization();
  const { room, decisions } = detail;
  const roomPinKey = environmentId ? botRoomOrderKey(environmentId, room.id) : null;
  const isRoomPinned = roomPinKey !== null && organization.pinnedKeys.includes(roomPinKey);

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
      className="flex w-80 shrink-0 flex-col overflow-hidden border-l border-border/60 bg-sidebar/45 text-[13px] leading-[1.45] text-foreground antialiased"
    >
      {/* Drawer Header */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/55 px-4">
        <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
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

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3.5 py-4">
        {/* 1. Room Name & Goal */}
        <DrawerSection
          title={zhEn(isZh, "基本资料", "Name & Goal")}
          action={
            metaDirty ? (
              <button
                type="button"
                disabled={savingMeta || !titleDraft.trim()}
                onClick={() => void handleSaveMeta()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[11.5px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckIcon className="size-3" aria-hidden />
                <span>{zhEn(isZh, "保存", "Save")}</span>
              </button>
            ) : null
          }
        >
          <div
            className={cn(
              GROUP_SURFACE_CLASS,
              "transition-colors focus-within:border-foreground/25",
            )}
          >
            <label className="block px-3 py-2">
              <span className="mb-0.5 block text-[11.5px] text-muted-foreground">
                {zhEn(isZh, "群名称", "Name")}
              </span>
              <input
                type="text"
                data-testid="bot-room-roster-title-input"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSaveMeta();
                  }
                }}
                placeholder={zhEn(isZh, "输入群名称…", "Room name…")}
                className="block w-full bg-transparent text-[13px] font-medium leading-[1.45] text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
              />
            </label>
            <label className="block px-3 py-2">
              <span className="mb-0.5 block text-[11.5px] text-muted-foreground">
                {zhEn(isZh, "目标与规则", "Goal & Rules")}
              </span>
              <textarea
                rows={2}
                data-testid="bot-room-roster-desc-input"
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSaveMeta();
                  }
                }}
                placeholder={zhEn(isZh, "添加讨论目标或协作规则…", "Shared topic or rules…")}
                className="block w-full resize-none bg-transparent text-[13px] leading-[1.45] text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
              />
            </label>
          </div>
        </DrawerSection>

        {/* 2. Display & Response Preferences */}
        <DrawerSection title={zhEn(isZh, "对话与显示", "Preferences")}>
          <div className={GROUP_SURFACE_CLASS}>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-foreground">
                  {zhEn(isZh, "智能极速闲聊", "Smart fast chat")}
                </div>
                <div className="mt-0.5 text-[11.5px] leading-[1.4] text-muted-foreground">
                  {zhEn(
                    isZh,
                    "默认关闭，全程按各 Bot 单聊档位运行；开启后简短闲聊降档提速，干活、带文件或 @ 交棒自动切回单 Bot 设定档位",
                    "Off by default to keep each Bot's configured tier; when on, quick chat uses low effort while work, files, and @handoffs restore each Bot's full tier",
                  )}
                </div>
              </div>
              <Switch
                size="sm"
                data-testid="bot-room-roster-fast-chat"
                aria-label={zhEn(isZh, "智能极速闲聊", "Smart fast chat")}
                checked={room.fastChat === true}
                onCheckedChange={(checked) => void onUpdateRoom({ fastChat: checked })}
              />
            </div>

            <div
              data-testid="bot-room-roster-avatar-size"
              className="flex items-center justify-between gap-3 px-3 py-2.5"
            >
              <span className="text-[13px] font-medium text-foreground">
                {zhEn(isZh, "顶部悬浮头像", "Floating avatar")}
              </span>
              <BotStageSizeControl />
            </div>
          </div>
        </DrawerSection>

        {/* 4. Live Member Roster */}
        <DrawerSection
          title={zhEn(isZh, "群成员", "Members")}
          count={room.members.length}
          action={
            <button
              type="button"
              data-testid="bot-room-add-member-toggle"
              onClick={() => setAddingMember((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <UserPlusIcon className="size-3" aria-hidden />
              <span>{zhEn(isZh, "拉人进群", "Add Bot")}</span>
            </button>
          }
        >
          {addingMember ? (
            <div
              data-testid="bot-room-add-member-picker"
              className="mb-1.5 overflow-hidden rounded-xl border border-border/70 bg-background/95 p-1"
            >
              {availableBots.length === 0 ? (
                <p className="px-2.5 py-2 text-[11.5px] text-muted-foreground">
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
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {bot.agent.name}
                      </span>
                    </span>
                    <PlusIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  </button>
                ))
              )}
            </div>
          ) : null}

          <ul className={GROUP_SURFACE_CLASS}>
            {room.members.map((member) => {
              const bot = botById.get(member.botId);
              const isLead = room.leadBotId === member.botId;
              const isThinking =
                room.runtime.active && room.runtime.thinkingBotIds.includes(member.botId);
              const isQueued =
                room.runtime.active && room.runtime.queuedBotIds.includes(member.botId);
              const canRemove = room.members.length > 1;
              const secondaryLabel = formatMemberSecondaryLabel({
                isThinking,
                isQueued,
                isLead,
                slug: member.slug,
                isZh,
              });
              return (
                <li
                  key={member.botId}
                  data-testid={`bot-room-roster-member-${member.botId}`}
                  className="group/member flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-accent/40"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <BotAvatar
                      botId={member.botId}
                      appearance={bot?.appearance}
                      size={24}
                      state={isThinking ? "thinking" : isQueued ? "working" : "idle"}
                      live={isThinking}
                      interactive
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-[13px] font-medium text-foreground">
                          {member.name}
                        </span>
                        {isLead ? (
                          <CrownIcon className="size-3 shrink-0 text-amber-500" aria-hidden />
                        ) : null}
                      </div>
                      <span
                        className={cn(
                          "block truncate text-[11.5px]",
                          isThinking ? "text-sky-600 dark:text-sky-400" : "text-muted-foreground",
                        )}
                      >
                        {secondaryLabel}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5 text-muted-foreground/65 transition-colors group-hover/member:text-muted-foreground">
                    <button
                      type="button"
                      aria-label={zhEn(isZh, `@${member.name}`, `Mention @${member.name}`)}
                      onClick={() => onMentionBot(member.name)}
                      className="flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <AtSignIcon className="size-3.5" aria-hidden />
                    </button>
                    {!isLead ? (
                      <button
                        type="button"
                        aria-label={zhEn(isZh, "设为组长", "Make Room Lead")}
                        onClick={() => void onUpdateRoom({ leadBotId: member.botId })}
                        className="flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-amber-500"
                      >
                        <CrownIcon className="size-3.5" aria-hidden />
                      </button>
                    ) : null}
                    {canRemove ? (
                      <button
                        type="button"
                        data-testid={`bot-room-remove-member-${member.botId}`}
                        aria-label={zhEn(isZh, "移出群聊", "Remove from room")}
                        onClick={() => void onRemoveMember(member.botId)}
                        className="flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-destructive/10 hover:text-destructive"
                      >
                        <UserMinusIcon className="size-3.5" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </DrawerSection>

        {/* 5. Shared Context */}
        <DrawerSection
          title={zhEn(isZh, "共享上下文", "Shared Context")}
          count={room.contextRefs.length}
          action={
            <button
              type="button"
              onClick={() => setAddingContext((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <LinkIcon className="size-3" aria-hidden />
              <span>{zhEn(isZh, "绑定", "Bind")}</span>
            </button>
          }
        >
          {addingContext ? (
            <div className="mb-1.5 space-y-2 rounded-xl border border-border/70 bg-background/95 p-2.5">
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/60 p-0.5">
                {(["project", "thread", "file"] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      setCtxKind(kind);
                      setCtxValue("");
                    }}
                    className={cn(
                      "cursor-pointer rounded-md py-1 text-[11.5px] font-medium transition-colors",
                      ctxKind === kind
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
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
                  className="h-7.5 w-full rounded-lg border border-input bg-background px-2 text-[13px] text-foreground outline-none focus:border-ring"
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
                  className="h-7.5 w-full rounded-lg border border-input bg-background px-2 text-[13px] text-foreground outline-none focus:border-ring"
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
                  size="compact"
                  value={ctxValue}
                  onChange={(e) => setCtxValue(e.target.value)}
                  placeholder={zhEn(isZh, "输入文件路径…", "File path…")}
                  className="text-[13px] sm:text-[13px]"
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
            <div className="rounded-xl border border-border/60 bg-background/60 px-3 py-2.5 text-[11.5px] leading-[1.45] text-muted-foreground">
              {zhEn(
                isZh,
                "绑定项目、文件或对话后，所有 Bot 都会共享这份背景。",
                "Bind a project, file, or thread so every Bot shares the same context.",
              )}
            </div>
          ) : (
            <ul className={GROUP_SURFACE_CLASS}>
              {room.contextRefs.map((ref, idx) => (
                <li
                  key={`${ref.kind}:${ref.id}`}
                  className="flex items-center justify-between gap-2 px-3 py-2"
                >
                  <span className="flex min-w-0 items-center gap-2">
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
                    <span className="truncate text-[13px] text-foreground">{ref.label}</span>
                  </span>
                  <button
                    type="button"
                    aria-label={zhEn(isZh, "移除上下文", "Remove context")}
                    onClick={() => void onRemoveContextRef(idx)}
                    className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DrawerSection>

        {/* 6. Pinned Decisions */}
        {decisions.length > 0 ? (
          <DrawerSection
            title={zhEn(isZh, "已定决议", "Pinned Decisions")}
            count={decisions.length}
          >
            <ul className={GROUP_SURFACE_CLASS}>
              {decisions.map((decision) => (
                <li
                  key={decision.id}
                  className="px-3 py-2.5 text-[13px] leading-[1.5] text-foreground/90"
                >
                  {decision.text}
                </li>
              ))}
            </ul>
          </DrawerSection>
        ) : null}

        {/* 7. Room Actions (unified Raycast grouped action rows) */}
        <DrawerSection title={zhEn(isZh, "群聊操作", "Actions")}>
          <div className={GROUP_SURFACE_CLASS}>
            {roomPinKey !== null ? (
              <button
                type="button"
                data-testid="bot-room-roster-pin-toggle"
                onClick={() =>
                  updateBotOrganization((current) => togglePinBot(current, roomPinKey))
                }
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left text-[13px] text-foreground transition-colors hover:bg-accent/55"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  {isRoomPinned ? (
                    <PinOffIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  ) : (
                    <PinIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="truncate">
                    {isRoomPinned
                      ? zhEn(isZh, "取消置顶群聊", "Unpin Room")
                      : zhEn(isZh, "置顶到侧边栏", "Pin to Sidebar")}
                  </span>
                </span>
                {isRoomPinned ? (
                  <span className="shrink-0 text-[11.5px] text-muted-foreground">
                    {zhEn(isZh, "已置顶", "Pinned")}
                  </span>
                ) : null}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void onTogglePause()}
              className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left text-[13px] text-foreground transition-colors hover:bg-accent/55"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {room.paused ? (
                  <PlayIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <PauseIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="truncate">
                  {room.paused
                    ? zhEn(isZh, "恢复群聊响应", "Resume Room")
                    : zhEn(isZh, "暂时静音群聊", "Pause Room")}
                </span>
              </span>
              {room.paused ? (
                <span className="shrink-0 text-[11.5px] text-amber-600 dark:text-amber-400">
                  {zhEn(isZh, "已静音", "Paused")}
                </span>
              ) : null}
            </button>

            {confirmArchive ? (
              <div className="flex items-center justify-between gap-2 bg-destructive/6 px-3 py-2">
                <span className="text-[11.5px] font-medium text-destructive">
                  {zhEn(isZh, "确认归档此群聊？", "Archive this room?")}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmArchive(false)}
                    className="cursor-pointer rounded-md px-2 py-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {zhEn(isZh, "取消", "Cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onArchiveRoom()}
                    className="cursor-pointer rounded-md bg-destructive px-2 py-1 text-[11.5px] font-medium text-destructive-foreground transition-opacity hover:opacity-90"
                  >
                    {zhEn(isZh, "确认归档", "Archive")}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmArchive(true)}
                className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-destructive/8 hover:text-destructive"
              >
                <Trash2Icon className="size-3.5 shrink-0" aria-hidden />
                <span>{zhEn(isZh, "归档删除群聊", "Archive Room")}</span>
              </button>
            )}
          </div>
        </DrawerSection>
      </div>
    </aside>
  );
}
