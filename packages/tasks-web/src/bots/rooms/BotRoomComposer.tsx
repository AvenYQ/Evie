import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotRoomSummary, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import {
  ArrowUpIcon,
  CornerUpLeftIcon,
  CrownIcon,
  FileCode2Icon,
  FolderGit2Icon,
  MessageSquareIcon,
  PaperclipIcon,
  PlayIcon,
  PlusIcon,
  Repeat2Icon,
  SquareIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../../apps/web/src/components/ui/input.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../../apps/web/src/components/ui/tooltip.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import {
  findActiveAtTrigger,
  insertMentionAtTrigger,
  type BotRoomReplyTarget,
} from "./botRoomUtils.ts";

interface MentionOption {
  readonly id: string;
  readonly label: string;
  readonly sublabel: string;
  readonly insertValue: string;
  readonly isAll: boolean;
  readonly isLead: boolean;
  readonly bot?: Bot | undefined;
}

export interface BotRoomComposerProps {
  readonly room: BotRoomSummary;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly threads: ReadonlyArray<{
    readonly id: ThreadId;
    readonly title: string;
    readonly projectId: ProjectId | null;
  }>;
  readonly draft: string;
  readonly sending: boolean;
  readonly replyTarget: BotRoomReplyTarget | null;
  readonly selectedTargetBotIds: ReadonlyArray<TaskAgentId>;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly onDraftChange: (next: string) => void;
  readonly onClearReply: () => void;
  readonly onToggleTargetBot: (botId: TaskAgentId) => void;
  readonly onSelectAllTargets: () => void;
  readonly onAddContextRef: (kind: "project" | "file" | "thread", value: string) => Promise<void>;
  readonly onRemoveContextRef: (index: number) => Promise<void>;
  readonly onSend: () => void;
  readonly onStop: () => void;
  readonly onResume: () => void;
  readonly onToggleAutoContinue?: (() => void) | undefined;
  readonly onToggleLeadFirst?: (() => void) | undefined;
}

/**
 * Floating multi-Bot composer with inline `@` autocomplete, inline context popover, and real
 * toggleable recipient buttons (`All` + each Bot).
 */
export function BotRoomComposer({
  room,
  botById,
  projects,
  threads,
  draft,
  sending,
  replyTarget,
  selectedTargetBotIds,
  textareaRef,
  onDraftChange,
  onClearReply,
  onToggleTargetBot,
  onSelectAllTargets,
  onAddContextRef,
  onRemoveContextRef,
  onSend,
  onStop,
  onResume,
  onToggleAutoContinue,
  onToggleLeadFirst,
}: BotRoomComposerProps) {
  const isZh = useIsZhLocale();
  const [cursorPos, setCursorPos] = useState(0);
  const [menuDismissedAt, setMenuDismissedAt] = useState<string | null>(null);
  const [mentionSelection, setMentionSelection] = useState<{
    readonly key: string | null;
    readonly index: number;
  }>({ key: null, index: 0 });
  const [contextOpen, setContextOpen] = useState(false);
  const [ctxKind, setCtxKind] = useState<"project" | "thread" | "file">("project");
  const [ctxValue, setCtxValue] = useState("");
  const contextAnchorRef = useRef<HTMLDivElement | null>(null);

  const rt = room.runtime;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs imperative textarea scrollHeight with draft content length
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (draft.length === 0) {
      el.style.height = "40px";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(160, Math.max(40, el.scrollHeight))}px`;
  }, [draft, textareaRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes inline context popover on outside pointerdown or Escape
  useEffect(() => {
    if (!contextOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        contextAnchorRef.current &&
        event.target instanceof Node &&
        !contextAnchorRef.current.contains(event.target)
      ) {
        setContextOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextOpen]);

  const activeTrigger = useMemo(() => findActiveAtTrigger(draft, cursorPos), [draft, cursorPos]);
  const triggerKey = activeTrigger ? `${activeTrigger.start}:${activeTrigger.query}` : null;

  const mentionOptions = useMemo<ReadonlyArray<MentionOption>>(() => {
    if (!activeTrigger) return [];
    const q = activeTrigger.query.trim().toLowerCase();
    const allOption: MentionOption = {
      id: "__all__",
      label: zhEn(isZh, "全员", "everyone"),
      sublabel: zhEn(
        isZh,
        `唤醒全部 ${room.members.length} 位 Bot 并发盲答`,
        `Wake all ${room.members.length} Bots in parallel`,
      ),
      insertValue: "all",
      isAll: true,
      isLead: false,
    };
    const memberOptions: MentionOption[] = room.members
      .filter((member) => member.enabled)
      .map((member) => ({
        id: member.botId,
        label: member.name,
        sublabel: `@${member.slug}`,
        insertValue: member.name,
        isAll: false,
        isLead: room.leadBotId === member.botId || member.role === "lead",
        bot: botById.get(member.botId),
      }));

    const combined = [allOption, ...memberOptions];
    if (!q) return combined;
    return combined.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.insertValue.toLowerCase().includes(q) ||
        opt.sublabel.toLowerCase().includes(q) ||
        (opt.isAll && ("all".startsWith(q) || "全员".includes(q) || "everyone".startsWith(q))),
    );
  }, [activeTrigger, botById, isZh, room.leadBotId, room.members]);

  const showMentionMenu =
    activeTrigger !== null &&
    mentionOptions.length > 0 &&
    (triggerKey === null || menuDismissedAt !== triggerKey);

  const clampedIndex =
    mentionSelection.key !== triggerKey
      ? 0
      : Math.min(mentionSelection.index, Math.max(0, mentionOptions.length - 1));

  const applyMentionOption = (option: MentionOption) => {
    if (!activeTrigger) return;
    const { nextValue, nextCursor } = insertMentionAtTrigger(
      draft,
      activeTrigger,
      option.insertValue,
    );
    onDraftChange(nextValue);
    setCursorPos(nextCursor);
    setMenuDismissedAt(null);
    setMentionSelection({ key: null, index: 0 });
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const selectedSet = useMemo(() => new Set<string>(selectedTargetBotIds), [selectedTargetBotIds]);
  const hasInlineMention = useMemo(() => {
    const lower = draft.toLowerCase();
    return room.members.some(
      (m) =>
        lower.includes(`@${m.name.toLowerCase()}`) ||
        lower.includes(`＠${m.name.toLowerCase()}`) ||
        lower.includes(`@${m.slug.toLowerCase()}`),
    );
  }, [draft, room.members]);

  const isBroadcastingAll =
    selectedTargetBotIds.length === 0 && replyTarget?.botId == null && !hasInlineMention;

  const selectedNamesSummary = useMemo(() => {
    const names: string[] = [];
    for (const member of room.members) {
      if (selectedSet.has(member.botId) || replyTarget?.botId === member.botId) {
        names.push(member.name);
      }
    }
    return names;
  }, [replyTarget?.botId, room.members, selectedSet]);

  const renderStatusCapsule = () => {
    if (room.paused) {
      const isLegacyBudgetPause =
        room.pauseReason?.toLowerCase().includes("budget") || room.pauseReason?.includes("$");
      return (
        <div
          data-testid="bot-room-status-capsule"
          className="mb-2 flex items-center justify-between gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3.5 py-1.5 text-xs text-amber-700 dark:text-amber-300"
        >
          <span className="truncate">
            {isLegacyBudgetPause
              ? zhEn(isZh, "群聊已暂停，点击恢复即可继续讨论", "Room paused. Resume to continue.")
              : room.pauseReason || zhEn(isZh, "群聊已暂停", "Room paused")}
          </span>
          <Button size="xs" variant="ghost" onClick={onResume}>
            <PlayIcon className="mr-1 size-3" aria-hidden />
            {zhEn(isZh, "恢复", "Resume")}
          </Button>
        </div>
      );
    }

    if (!rt.active) return null;

    const thinkingNames = rt.thinkingBotIds
      .map(
        (id) => botById.get(id)?.agent.name ?? room.members.find((m) => m.botId === id)?.name ?? id,
      )
      .join("、");
    const nextNames = rt.queuedBotIds
      .slice(0, 2)
      .map(
        (id) => botById.get(id)?.agent.name ?? room.members.find((m) => m.botId === id)?.name ?? id,
      )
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
      parts.push(zhEn(isZh, `思考中：${thinkingNames}`, `Thinking: ${thinkingNames}`));
    }
    if (nextNames) {
      parts.push(zhEn(isZh, `接力：${nextNames}`, `Next: ${nextNames}`));
    }

    return (
      <div
        data-testid="bot-room-status-capsule"
        className="mb-2 flex items-center justify-between gap-2 rounded-full border border-primary/25 bg-card/90 px-3.5 py-1 text-[11.5px] text-muted-foreground shadow-2xs backdrop-blur-md"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
          <span className="truncate tabular-nums">
            {parts.join(" · ") || zhEn(isZh, "Bot 正在讨论中…", "Bots discussing…")}
          </span>
        </div>
        <Button size="xs" variant="ghost" onClick={onStop}>
          <SquareIcon className="mr-1 size-2.5" aria-hidden />
          {zhEn(isZh, "停止", "Stop")}
        </Button>
      </div>
    );
  };

  const canSend = !sending && draft.trim().length > 0;
  const replyBot = replyTarget?.botId ? botById.get(replyTarget.botId) : undefined;

  return (
    <div className="shrink-0 bg-gradient-to-t from-background via-background/95 to-transparent px-4 pt-2 pb-4 sm:px-8">
      <div className="chat-content-lane relative">
        {renderStatusCapsule()}

        {/* Inline `@` Mention Autocomplete Popover */}
        {showMentionMenu ? (
          <div
            role="listbox"
            data-testid="bot-room-mention-menu"
            className="absolute right-0 bottom-full left-0 z-30 mb-2 max-h-60 overflow-y-auto rounded-2xl border border-border/80 bg-popover/95 p-1.5 shadow-lg backdrop-blur-xl"
          >
            <div className="px-2.5 py-1 text-[10.5px] font-medium text-muted-foreground">
              {zhEn(
                isZh,
                "选择要 @ 点名的 Bot（↑↓ 选择，Enter 插入）",
                "Mention a Bot (↑↓, Enter)",
              )}
            </div>
            {mentionOptions.map((opt, idx) => {
              const active = idx === clampedIndex;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-testid={`bot-room-mention-option-${opt.id}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMentionOption(opt);
                  }}
                  onMouseEnter={() => {
                    setMentionSelection({ key: triggerKey, index: idx });
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors",
                    active ? "bg-accent text-foreground" : "text-foreground/85 hover:bg-accent/55",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {opt.isAll ? (
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
                        <UsersIcon className="size-3.5" aria-hidden />
                      </span>
                    ) : (
                      <BotAvatar
                        botId={opt.id}
                        appearance={opt.bot?.appearance}
                        size={22}
                        state="idle"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium">@{opt.label}</span>
                        {opt.isLead ? (
                          <CrownIcon className="size-3 shrink-0 text-amber-500" aria-hidden />
                        ) : null}
                      </div>
                      <span className="block truncate text-[10.5px] text-muted-foreground">
                        {opt.sublabel}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Floating Evie / GrokBot Rounded Composer Card */}
        <div className="rounded-[22px] border border-border/75 bg-card/95 shadow-sm ring-4 ring-muted/35 transition-all duration-150 focus-within:border-primary/40 focus-within:ring-primary/10">
          {/* Attached Reply-to Banner */}
          {replyTarget ? (
            <div
              data-testid="bot-room-reply-banner"
              className="flex items-center justify-between gap-2 rounded-t-[21px] border-b border-border/55 bg-muted/40 px-3.5 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <CornerUpLeftIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                {replyTarget.botId ? (
                  <BotAvatar
                    botId={replyTarget.botId}
                    appearance={replyBot?.appearance}
                    size={16}
                    state="idle"
                  />
                ) : null}
                <span className="shrink-0 font-medium text-foreground">
                  {zhEn(
                    isZh,
                    `回复 ${replyTarget.authorName}`,
                    `Replying to ${replyTarget.authorName}`,
                  )}
                </span>
                <span className="truncate text-muted-foreground">{replyTarget.snippet}</span>
              </div>
              <button
                type="button"
                aria-label={zhEn(isZh, "取消回复", "Cancel reply")}
                onClick={onClearReply}
                className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <XIcon className="size-3.5" aria-hidden />
              </button>
            </div>
          ) : null}

          {/* Clean Borderless Auto-Growing Textarea */}
          <div className="px-4 pt-3 pb-1.5">
            <textarea
              ref={textareaRef}
              rows={1}
              data-testid="bot-room-composer"
              value={draft}
              onChange={(e) => {
                const nextVal = e.target.value;
                const nextPos = e.target.selectionStart ?? nextVal.length;
                onDraftChange(nextVal);
                setCursorPos(nextPos);
                setMenuDismissedAt(null);
              }}
              onClick={(e) => {
                setCursorPos(e.currentTarget.selectionStart ?? draft.length);
              }}
              onKeyUp={(e) => {
                if (
                  e.key === "ArrowLeft" ||
                  e.key === "ArrowRight" ||
                  e.key === "Home" ||
                  e.key === "End"
                ) {
                  setCursorPos(e.currentTarget.selectionStart ?? draft.length);
                }
              }}
              onKeyDown={(e) => {
                if (showMentionMenu) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setMentionSelection({
                      key: triggerKey,
                      index: (clampedIndex + 1) % mentionOptions.length,
                    });
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setMentionSelection({
                      key: triggerKey,
                      index: (clampedIndex - 1 + mentionOptions.length) % mentionOptions.length,
                    });
                    return;
                  }
                  if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    const picked = mentionOptions[clampedIndex];
                    if (picked) applyMentionOption(picked);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setMenuDismissedAt(triggerKey);
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  onSend();
                }
              }}
              placeholder={
                replyTarget
                  ? zhEn(
                      isZh,
                      `向 ${replyTarget.authorName} 追问或补充…`,
                      `Reply directly to ${replyTarget.authorName}…`,
                    )
                  : selectedNamesSummary.length > 0
                    ? zhEn(
                        isZh,
                        `只发给 ${selectedNamesSummary.join("、")}…`,
                        `Direct message to ${selectedNamesSummary.join(", ")}…`,
                      )
                    : rt.active
                      ? zhEn(
                          isZh,
                          "输入新消息可立即打断并切换讨论方向…",
                          "Send anytime to steer or interrupt…",
                        )
                      : zhEn(
                          isZh,
                          "给群里发消息（默认唤醒全员），点下方 Bot 胶囊或输入 @ 点名…",
                          "Message all Bots, click a Bot pill below, or type @…",
                        )
              }
              className="block max-h-40 w-full resize-none bg-transparent font-(family-name:--font-composer,var(--font-sans)) text-(length:--font-size-prompt,var(--text-sm)) leading-relaxed text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
            />
          </div>

          {/* Bottom Action Bar: Inline Context Popover + Real Toggleable Target Pills + Send */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-1 pb-2.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              {/* Inline Context Attachment Popover (never opens the right room-details drawer!) */}
              <div ref={contextAnchorRef} className="relative">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        data-testid="bot-room-context-trigger"
                        aria-expanded={contextOpen}
                        aria-label={zhEn(isZh, "挂载群聊上下文", "Attach room context")}
                        onClick={() => setContextOpen((v) => !v)}
                        className={cn(
                          "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                          contextOpen || room.contextRefs.length > 0
                            ? "border-primary/35 bg-primary/10 text-primary hover:bg-primary/15"
                            : "border-border/60 bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      />
                    }
                  >
                    <PaperclipIcon className="size-3.5" aria-hidden />
                    {room.contextRefs.length > 0 ? (
                      <span className="tabular-nums">{room.contextRefs.length}</span>
                    ) : null}
                  </TooltipTrigger>
                  <TooltipPopup side="top">
                    {zhEn(isZh, "挂载共享上下文（项目 / 对话 / 文件）", "Attach shared context")}
                  </TooltipPopup>
                </Tooltip>

                {contextOpen ? (
                  <div
                    data-testid="bot-room-context-popover"
                    className="absolute bottom-full left-0 z-30 mb-2 w-80 space-y-2.5 rounded-2xl border border-border/80 bg-popover/95 p-3 text-xs shadow-lg backdrop-blur-xl"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">
                        {zhEn(isZh, "群聊共享上下文", "Shared Room Context")}
                      </span>
                      <button
                        type="button"
                        aria-label={zhEn(isZh, "关闭", "Close")}
                        onClick={() => setContextOpen(false)}
                        className="flex size-5 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <XIcon className="size-3.5" aria-hidden />
                      </button>
                    </div>

                    {room.contextRefs.length > 0 ? (
                      <ul className="max-h-28 space-y-1 overflow-y-auto">
                        {room.contextRefs.map((ref, idx) => (
                          <li
                            key={`${ref.kind}:${ref.id}`}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/80 px-2.5 py-1.5"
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
                    ) : null}

                    <div className="flex gap-1">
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

                    <div className="flex justify-end">
                      <Button
                        size="xs"
                        disabled={!ctxValue.trim()}
                        onClick={() => {
                          void onAddContextRef(ctxKind, ctxValue).then(() => {
                            setCtxValue("");
                          });
                        }}
                      >
                        <PlusIcon className="mr-1 size-3" aria-hidden />
                        {zhEn(isZh, "挂载", "Attach")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>

              <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border/65" />

              {/* Real Clickable Default Routing Reset Toggle Button ("Lead first" vs "All") */}
              <button
                type="button"
                data-testid="bot-room-target-all"
                aria-pressed={isBroadcastingAll}
                onClick={() => {
                  onSelectAllTargets();
                  window.requestAnimationFrame(() => textareaRef.current?.focus());
                }}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  isBroadcastingAll
                    ? "border-primary/40 bg-primary/12 text-foreground"
                    : "border-border/55 bg-background/60 text-muted-foreground hover:border-border hover:bg-accent/65 hover:text-foreground",
                )}
              >
                {room.leadFirst === true && room.leadBotId ? (
                  <>
                    <CrownIcon className="size-3" aria-hidden />
                    <span>{zhEn(isZh, "主持人先接", "Lead first")}</span>
                  </>
                ) : (
                  <>
                    <UsersIcon className="size-3" aria-hidden />
                    <span>{zhEn(isZh, "全员", "All")}</span>
                  </>
                )}
              </button>

              {/* Real Toggleable Per-Bot Target Pills */}
              {room.members.map((member) => {
                const bot = botById.get(member.botId);
                const lowerDraft = draft.toLowerCase();
                const isInlineMentioned =
                  lowerDraft.includes(`@${member.name.toLowerCase()}`) ||
                  lowerDraft.includes(`＠${member.name.toLowerCase()}`) ||
                  lowerDraft.includes(`@${member.slug.toLowerCase()}`);
                const isSelected =
                  selectedSet.has(member.botId) ||
                  replyTarget?.botId === member.botId ||
                  isInlineMentioned;
                const isThinking = rt.active && rt.thinkingBotIds.includes(member.botId);
                return (
                  <button
                    key={member.botId}
                    type="button"
                    data-testid={`bot-room-quick-mention-${member.botId}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      onToggleTargetBot(member.botId);
                      window.requestAnimationFrame(() => textareaRef.current?.focus());
                    }}
                    className={cn(
                      "inline-flex h-7 max-w-40 cursor-pointer items-center gap-1.5 rounded-full border pr-2.5 pl-1.5 text-[11px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected
                        ? "border-primary/45 bg-primary/12 font-medium text-foreground"
                        : "border-border/55 bg-background/60 text-muted-foreground hover:border-border hover:bg-accent/65 hover:text-foreground",
                    )}
                  >
                    <BotAvatar
                      botId={member.botId}
                      appearance={bot?.appearance}
                      size={16}
                      state={isThinking ? "thinking" : "idle"}
                      live={isThinking}
                    />
                    <span className="truncate">{member.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {onToggleLeadFirst && room.members.length >= 2 && room.leadBotId ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        data-testid="bot-room-lead-first-toggle"
                        aria-pressed={room.leadFirst === true}
                        onClick={onToggleLeadFirst}
                        className={cn(
                          "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                          room.leadFirst === true
                            ? "border-primary/40 bg-primary/12 text-primary"
                            : "border-border/55 bg-background/60 text-muted-foreground hover:border-border hover:bg-accent/65 hover:text-foreground",
                        )}
                      />
                    }
                  >
                    <CrownIcon className="size-3" aria-hidden />
                    <span>
                      {room.leadFirst === true
                        ? zhEn(isZh, "单线统筹", "Lead-first")
                        : zhEn(isZh, "全员盲答", "Broadcast")}
                    </span>
                  </TooltipTrigger>
                  <TooltipPopup side="top" className="max-w-60">
                    {room.leadFirst === true
                      ? zhEn(
                          isZh,
                          "单线统筹已开启：未点名时只由主持人先接单再按需 @ 专才，大幅节省 Token 并避免重复发言。",
                          "Lead-first routing is on: unmentioned messages go to the Lead Bot first to save tokens; use @all to broadcast.",
                        )
                      : zhEn(
                          isZh,
                          "全员盲答模式：未点名时唤醒全部成员并发独立发言。点击切回主持人单线统筹。",
                          "Broadcast mode: unmentioned messages wake all Bots in parallel. Click to switch to Lead-first routing.",
                        )}
                  </TooltipPopup>
                </Tooltip>
              ) : null}
              {onToggleAutoContinue ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        data-testid="bot-room-auto-continue-toggle"
                        aria-pressed={room.autoContinue === true}
                        onClick={onToggleAutoContinue}
                        className={cn(
                          "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                          room.autoContinue === true
                            ? "border-primary/40 bg-primary/12 text-primary"
                            : "border-border/55 bg-background/60 text-muted-foreground hover:border-border hover:bg-accent/65 hover:text-foreground",
                        )}
                      />
                    }
                  >
                    <Repeat2Icon className="size-3" aria-hidden />
                    <span>
                      {room.autoContinue === true
                        ? zhEn(isZh, "全自动接力", "Auto relay")
                        : zhEn(isZh, "手动下一棒", "Step-by-step")}
                    </span>
                  </TooltipTrigger>
                  <TooltipPopup side="top" className="max-w-60">
                    {room.autoContinue === true
                      ? zhEn(
                          isZh,
                          "已开启全自动：Bot 完成后自动在群里交接并推进后续任务，无需逐棒确认。",
                          "Autonomous relay is on: bots report back and automatically dispatch the next baton until done.",
                        )
                      : zhEn(
                          isZh,
                          "默认手动交接：每棒完成后在群里汇报并等你点下一棒；也可在消息里直接交代「你们自己完成所有」。",
                          "Manual handoff: bots report back and wait for your click on the next baton (or say 'complete everything autonomously').",
                        )}
                  </TooltipPopup>
                </Tooltip>
              ) : null}
              <button
                type="button"
                disabled={!canSend}
                data-testid="bot-room-send-btn"
                aria-label={
                  rt.active
                    ? zhEn(isZh, "发送并打断", "Send and interrupt")
                    : zhEn(isZh, "发送", "Send")
                }
                onClick={onSend}
                className={cn(
                  "inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-3 text-xs font-medium transition-all",
                  canSend
                    ? "bg-foreground text-background shadow-2xs hover:opacity-90"
                    : "cursor-not-allowed bg-muted text-muted-foreground/65",
                )}
              >
                <span>
                  {rt.active ? zhEn(isZh, "插话发送", "Steer") : zhEn(isZh, "发送", "Send")}
                </span>
                <ArrowUpIcon className="size-3.5" aria-hidden />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
