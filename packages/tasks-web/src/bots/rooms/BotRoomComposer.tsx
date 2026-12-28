import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotRoomSummary, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import {
  AlertCircleIcon,
  CornerUpLeftIcon,
  CornerUpRightIcon,
  CrownIcon,
  FileCode2Icon,
  FileIcon,
  FolderGit2Icon,
  FolderIcon,
  MessageSquareIcon,
  PaperclipIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  SquareIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

import {
  ComposerSurface,
  composerMainSurfaceClassName,
} from "../../../../../apps/web/src/components/chat/ComposerSurface.tsx";
import {
  StageBackdropButtonArt,
  useSidebarStageBackdropVariant,
} from "../../../../../apps/web/src/components/SidebarStageBackdrop.tsx";
import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../../apps/web/src/components/ui/input.tsx";
import { Spinner } from "../../../../../apps/web/src/components/ui/spinner.tsx";
import { toastManager } from "../../../../../apps/web/src/components/ui/toast.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../../apps/web/src/components/ui/tooltip.tsx";
import { useEnvironmentIdentificationMode } from "../../../../../apps/web/src/hooks/useSettings.ts";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import {
  extractClipboardAttachments,
  formatRoomFileSize,
  type BotRoomDraftFile,
  type BotRoomDraftImage,
} from "./botRoomImages.ts";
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
  readonly draftImages: ReadonlyArray<BotRoomDraftImage>;
  readonly draftFiles: ReadonlyArray<BotRoomDraftFile>;
  readonly preparingImageCount: number;
  readonly sending: boolean;
  readonly replyTarget: BotRoomReplyTarget | null;
  readonly selectedTargetBotIds: ReadonlyArray<TaskAgentId>;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly onDraftChange: (next: string) => void;
  readonly onAttachFiles: (files: ReadonlyArray<File>) => void;
  readonly onAttachFolders?: ((folders: ReadonlyArray<File>) => void) | undefined;
  readonly onPickFolder?: (() => void) | undefined;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onRemoveDraftFile: (fileId: string) => void;
  readonly onRetryDraftFile: (fileId: string) => void;
  readonly onPreviewDraftImage: (imageId: string) => void;
  readonly onClearReply: () => void;
  readonly onToggleTargetBot: (botId: TaskAgentId) => void;
  readonly onSelectAllTargets: () => void;
  readonly onAddContextRef: (kind: "project" | "file" | "thread", value: string) => Promise<void>;
  readonly onRemoveContextRef: (index: number) => Promise<void>;
  readonly onSend: () => void;
  readonly onStop: () => void;
  readonly onResume: () => void;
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
  draftImages,
  draftFiles,
  preparingImageCount,
  sending,
  replyTarget,
  selectedTargetBotIds,
  textareaRef,
  onDraftChange,
  onAttachFiles,
  onAttachFolders,
  onPickFolder,
  onRemoveDraftImage,
  onRemoveDraftFile,
  onRetryDraftFile,
  onPreviewDraftImage,
  onClearReply,
  onToggleTargetBot,
  onSelectAllTargets: _onSelectAllTargets,
  onAddContextRef,
  onRemoveContextRef,
  onSend,
  onStop,
  onResume,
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
  const contextPopoverRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const stageBackdropVariant = useSidebarStageBackdropVariant(environmentIdentificationMode);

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
      if (!(event.target instanceof Node)) return;
      const insideTrigger = contextAnchorRef.current?.contains(event.target) ?? false;
      const insidePopover = contextPopoverRef.current?.contains(event.target) ?? false;
      if (!insideTrigger && !insidePopover) {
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
        `请群里所有 ${room.members.length} 位成员依次回复`,
        `Ask all ${room.members.length} Bots to reply in turn`,
      ),
      insertValue: zhEn(isZh, "全员", "everyone"),
      isAll: true,
      isLead: false,
    };
    const memberOptions: MentionOption[] = room.members
      .filter((member) => member.enabled)
      .map((member) => {
        const bot = botById.get(member.botId);
        const isLead = room.leadBotId ? room.leadBotId === member.botId : member.role === "lead";
        const cleanSlug = member.slug.trim();
        const isOpaqueSlug =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^[0-9a-f]{12,}$/i.test(
            cleanSlug,
          );
        const rolePreview = bot?.agent.config.instructions?.trim().split(/\r?\n/u)[0]?.trim() ?? "";
        const sublabel =
          cleanSlug.length > 0 && !isOpaqueSlug
            ? `@${cleanSlug}`
            : rolePreview ||
              (isLead ? zhEn(isZh, "群组长", "Room Lead") : zhEn(isZh, "群成员", "Member"));
        return {
          id: member.botId,
          label: member.name,
          sublabel,
          insertValue: member.name,
          isAll: false,
          isLead,
          bot,
        };
      });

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
          className="relative z-30 mb-3 flex items-center justify-between gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3.5 py-1.5 text-xs text-amber-700 dark:text-amber-300"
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
    if (thinkingNames) {
      parts.push(zhEn(isZh, `${thinkingNames} 正在回复…`, `${thinkingNames} replying…`));
    }
    if (nextNames) {
      parts.push(zhEn(isZh, `接下来：${nextNames}`, `Next: ${nextNames}`));
    }

    return (
      <div
        data-testid="bot-room-status-capsule"
        className="relative z-30 mb-3 flex items-center justify-between gap-2 rounded-full border border-border/70 bg-card/90 px-3.5 py-1 text-[11.5px] text-muted-foreground shadow-2xs backdrop-blur-md"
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

  const uploadingFileCount = draftFiles.filter((file) => file.status === "uploading").length;
  const failedFileCount = draftFiles.filter((file) => file.status === "error").length;
  const totalStagedAttachments = draftImages.length + draftFiles.length;
  const canSend =
    !sending &&
    preparingImageCount === 0 &&
    uploadingFileCount === 0 &&
    failedFileCount === 0 &&
    (draft.trim().length > 0 || totalStagedAttachments > 0);
  const replyBot = replyTarget?.botId ? botById.get(replyTarget.botId) : undefined;

  const primaryAction = sending ? "busy" : rt.active ? "steer" : "send";
  const submitLabel = rt.active
    ? zhEn(isZh, "插话发送（打断当前讨论）", "Send and interrupt")
    : zhEn(isZh, "发送", "Send");

  return (
    <div
      data-workspace-area="composer"
      className="relative z-20 shrink-0 px-4 pt-1.5 pb-4 sm:px-8 sm:pt-2"
    >
      <div
        data-chat-composer-stack="true"
        data-weft-thread-key={`room:${room.id}`}
        className="group/composer-stack chat-content-lane relative z-10"
      >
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

        {/* Attachment & Shared Room Context Popover (stacked outside ComposerSurface.Shell so it renders above atmosphere sky canvas) */}
        {contextOpen ? (
          <div
            ref={contextPopoverRef}
            data-testid="bot-room-context-popover"
            className="absolute bottom-full left-0 z-30 mb-2 w-80 space-y-2.5 rounded-2xl border border-border/80 bg-popover/95 p-3 text-xs shadow-lg backdrop-blur-xl"
          >
            <div className="space-y-1">
              <button
                type="button"
                data-testid="bot-room-pick-files-action"
                onClick={() => {
                  setContextOpen(false);
                  fileInputRef.current?.click();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                <FileIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span>{zhEn(isZh, "选择文件或图片…", "Files or images…")}</span>
              </button>
              {onPickFolder ? (
                <button
                  type="button"
                  data-testid="bot-room-pick-folder-action"
                  onClick={() => {
                    setContextOpen(false);
                    onPickFolder();
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent"
                >
                  <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span>{zhEn(isZh, "选择文件夹…", "Folder…")}</span>
                </button>
              ) : null}
            </div>

            <div className="border-t border-border/60 pt-2.5">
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
                size="compact"
                value={ctxValue}
                onChange={(e) => setCtxValue(e.target.value)}
                placeholder={zhEn(isZh, "输入文件路径…", "File path…")}
                className="text-[13px] sm:text-[13px]"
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

        {/* Shared Evie Composer Shell (inherits Composer Atmosphere + every theme skin 1:1 with 1:1 chat) */}
        <ComposerSurface.Shell>
          <ComposerSurface.Host>
            <div className="relative z-10">
              <form
                data-chat-composer-form="true"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (canSend) onSend();
                }}
                className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
              >
                <div className="relative">
                  <div
                    data-chat-composer-main-surface="true"
                    data-chat-composer-running={rt.active ? "true" : "false"}
                    className={composerMainSurfaceClassName()}
                  >
                    <div
                      data-chat-composer-surface="true"
                      className="rounded-2xl transition-[background-color] duration-200"
                    >
                      {/* Attached Reply-to Banner */}
                      {replyTarget ? (
                        <div
                          data-testid="bot-room-reply-banner"
                          className="flex items-center justify-between gap-2 rounded-t-[inherit] border-b border-border/55 bg-muted/40 px-3.5 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <CornerUpLeftIcon
                              className="size-3.5 shrink-0 text-primary"
                              aria-hidden
                            />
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
                            <span className="truncate text-muted-foreground">
                              {replyTarget.snippet}
                            </span>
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

                      {/* Staged Attachments + Clean Borderless Auto-Growing Textarea */}
                      <div
                        data-chat-composer-body="true"
                        className="relative px-4 pt-3.5 pb-2 sm:pt-4"
                      >
                        {draftImages.length > 0 || preparingImageCount > 0 ? (
                          <div
                            data-testid="bot-room-composer-images"
                            className="mb-2.5 flex flex-wrap items-center gap-2"
                          >
                            {draftImages.map((image) => (
                              <div
                                key={image.id}
                                data-testid={`bot-room-draft-image-${image.id}`}
                                className="group/img relative size-14 shrink-0 overflow-hidden rounded-xl border border-border/75 bg-muted/35"
                              >
                                <button
                                  type="button"
                                  onClick={() => onPreviewDraftImage(image.id)}
                                  aria-label={zhEn(
                                    isZh,
                                    `预览图片 ${image.name}`,
                                    `Preview ${image.name}`,
                                  )}
                                  className="block size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <img
                                    src={image.previewUrl}
                                    alt={image.name}
                                    className="size-full object-cover"
                                  />
                                </button>
                                <button
                                  type="button"
                                  data-testid={`bot-room-draft-image-remove-${image.id}`}
                                  aria-label={zhEn(
                                    isZh,
                                    `移除图片 ${image.name}`,
                                    `Remove ${image.name}`,
                                  )}
                                  onClick={() => onRemoveDraftImage(image.id)}
                                  className="absolute top-1 right-1 flex size-4.5 cursor-pointer items-center justify-center rounded-full bg-background/90 text-foreground/85 shadow-xs ring-1 ring-border/70 transition-opacity hover:bg-background hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover/img:opacity-100"
                                >
                                  <XIcon className="size-3" aria-hidden />
                                </button>
                              </div>
                            ))}
                            {Array.from({ length: preparingImageCount }, (_, idx) => (
                              <div
                                key={`preparing-${idx}`}
                                data-testid="bot-room-draft-image-preparing"
                                className="flex size-14 shrink-0 items-center justify-center rounded-xl border border-dashed border-border/75 bg-muted/35"
                              >
                                <Spinner size="xs" />
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {draftFiles.length > 0 ? (
                          <div
                            data-testid="bot-room-composer-files"
                            className="mb-2.5 flex flex-wrap items-center gap-1.5"
                          >
                            {draftFiles.map((file) => (
                              <div
                                key={file.id}
                                data-testid={`bot-room-draft-file-${file.id}`}
                                data-upload-status={file.status}
                                className={cn(
                                  "inline-flex max-w-64 items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs",
                                  file.status === "error"
                                    ? "border-destructive/45 bg-destructive/10 text-destructive"
                                    : "border-border/70 bg-muted/40 text-foreground",
                                )}
                              >
                                {file.status === "uploading" ? (
                                  <Spinner size="xs" className="shrink-0" />
                                ) : file.status === "error" ? (
                                  <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden />
                                ) : (
                                  <FileIcon
                                    className="size-3.5 shrink-0 text-muted-foreground"
                                    aria-hidden
                                  />
                                )}
                                <span className="min-w-0 truncate font-medium">{file.name}</span>
                                <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">
                                  {file.status === "uploading"
                                    ? zhEn(isZh, "上传中…", "Uploading…")
                                    : file.status === "error"
                                      ? zhEn(isZh, "失败", "Failed")
                                      : formatRoomFileSize(file.sizeBytes)}
                                </span>
                                {file.status === "error" ? (
                                  <button
                                    type="button"
                                    data-testid={`bot-room-draft-file-retry-${file.id}`}
                                    aria-label={zhEn(
                                      isZh,
                                      `重试上传 ${file.name}`,
                                      `Retry upload ${file.name}`,
                                    )}
                                    onClick={() => onRetryDraftFile(file.id)}
                                    className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-destructive/15"
                                  >
                                    <RotateCcwIcon className="size-3" aria-hidden />
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  data-testid={`bot-room-draft-file-remove-${file.id}`}
                                  aria-label={zhEn(
                                    isZh,
                                    `移除文件 ${file.name}`,
                                    `Remove ${file.name}`,
                                  )}
                                  onClick={() => onRemoveDraftFile(file.id)}
                                  className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                >
                                  <XIcon className="size-3" aria-hidden />
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        <textarea
                          ref={textareaRef}
                          rows={1}
                          data-testid="bot-room-composer"
                          value={draft}
                          onPaste={(e) => {
                            const extracted = extractClipboardAttachments(e.clipboardData);
                            if (extracted.kind === "unready") {
                              e.preventDefault();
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
                                e.preventDefault();
                              }
                              const combined = [...extracted.images, ...extracted.files];
                              if (combined.length > 0) onAttachFiles(combined);
                              if (extracted.folders.length > 0)
                                onAttachFolders?.(extracted.folders);
                            }
                          }}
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
                                  index:
                                    (clampedIndex - 1 + mentionOptions.length) %
                                    mentionOptions.length,
                                });
                                return;
                              }
                              if (
                                (e.key === "Enter" || e.key === "Tab") &&
                                !e.nativeEvent.isComposing
                              ) {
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
                              if (canSend) onSend();
                            }
                          }}
                          placeholder={
                            totalStagedAttachments > 0
                              ? zhEn(
                                  isZh,
                                  "补充一句说明，或直接按 Enter 发送…",
                                  "Add a note, or press Enter to send…",
                                )
                              : replyTarget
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
                                        "给群里发消息，输入 @ 可点名指定 Bot…",
                                        "Message the room, type @ to mention a Bot…",
                                      )
                          }
                          className="block max-h-40 w-full resize-none bg-transparent font-(family-name:--font-composer,var(--font-sans)) text-(length:--font-size-prompt,var(--text-sm)) leading-relaxed text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
                        />
                      </div>

                      {/* Bottom Action Bar: Single Unified Ghost Paperclip + Target Chips + Themed Primary Send */}
                      <div
                        data-chat-composer-footer="true"
                        className="flex min-w-0 flex-wrap items-center justify-between gap-2 overflow-visible px-2.5 pt-0.5 pb-2.5"
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                          <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            data-testid="bot-room-file-input"
                            className="hidden"
                            onChange={(e) => {
                              const files = e.currentTarget.files
                                ? Array.from(e.currentTarget.files)
                                : [];
                              e.currentTarget.value = "";
                              if (files.length > 0) onAttachFiles(files);
                            }}
                          />

                          {/* Single Unified Attachment & Shared Context Trigger (mirrors 1:1 Bot ghost paperclip) */}
                          <div ref={contextAnchorRef} className="relative">
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <button
                                    type="button"
                                    data-testid="bot-room-context-trigger"
                                    aria-expanded={contextOpen}
                                    aria-label={zhEn(
                                      isZh,
                                      "添加附件或挂载群聊上下文",
                                      "Attach files or room context",
                                    )}
                                    onClick={() => setContextOpen((v) => !v)}
                                    className={cn(
                                      "inline-flex h-7 min-w-7 cursor-pointer items-center justify-center gap-1 rounded-full border text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                                      contextOpen ||
                                        room.contextRefs.length > 0 ||
                                        totalStagedAttachments > 0
                                        ? "border-primary/35 bg-primary/10 px-2 text-primary hover:bg-primary/15"
                                        : "border-transparent bg-transparent px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground",
                                    )}
                                  />
                                }
                              >
                                <PaperclipIcon className="size-[15px] translate-y-px" aria-hidden />
                                {room.contextRefs.length + totalStagedAttachments > 0 ? (
                                  <span className="tabular-nums">
                                    {room.contextRefs.length + totalStagedAttachments}
                                  </span>
                                ) : null}
                              </TooltipTrigger>
                              <TooltipPopup side="top">
                                {zhEn(
                                  isZh,
                                  "添加文件 / 图片或挂载共享上下文",
                                  "Attach files, images, or shared context",
                                )}
                              </TooltipPopup>
                            </Tooltip>
                          </div>

                          {/* Show removable target chips ONLY when specific Bots were picked (e.g. from stream/roster) */}
                          {selectedTargetBotIds.length > 0 ? (
                            <>
                              <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border/65" />
                              {selectedTargetBotIds.map((botId) => {
                                const member = room.members.find((m) => m.botId === botId);
                                if (!member) return null;
                                const bot = botById.get(member.botId);
                                return (
                                  <button
                                    key={member.botId}
                                    type="button"
                                    data-testid={`bot-room-quick-mention-${member.botId}`}
                                    aria-pressed
                                    onClick={() => {
                                      onToggleTargetBot(member.botId);
                                      window.requestAnimationFrame(() =>
                                        textareaRef.current?.focus(),
                                      );
                                    }}
                                    className="inline-flex h-7 max-w-40 cursor-pointer items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 pr-2 pl-1.5 text-[11px] font-medium text-foreground outline-none transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    <BotAvatar
                                      botId={member.botId}
                                      appearance={bot?.appearance}
                                      size={15}
                                      state="idle"
                                    />
                                    <span className="truncate">@{member.name}</span>
                                    <XIcon className="size-3 shrink-0 opacity-65" aria-hidden />
                                  </button>
                                );
                              })}
                            </>
                          ) : null}
                        </div>

                        <div
                          data-chat-composer-actions="right"
                          className="flex shrink-0 items-center gap-1.5"
                        >
                          <Tooltip>
                            <TooltipTrigger render={<span className="ms-1 inline-flex" />}>
                              <button
                                type="submit"
                                disabled={!canSend}
                                data-testid="bot-room-send-btn"
                                data-composer-action={primaryAction}
                                aria-label={submitLabel}
                                aria-busy={sending || undefined}
                                className={cn(
                                  "relative isolate flex h-8 w-8 items-center justify-center overflow-hidden rounded-full shadow-xs transition-[transform,background-color,box-shadow] duration-180 ease-arrival active:duration-65 active:ease-out enabled:cursor-pointer enabled:inset-shadow-control-highlight enabled:active:scale-[0.95] active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:shadow-none sm:h-7.5 sm:w-7.5 [&_svg]:pointer-events-none",
                                  stageBackdropVariant
                                    ? "bg-transparent text-white enabled:shadow-black/24 enabled:hover:brightness-110 disabled:opacity-64"
                                    : "bg-message-action text-message-action-foreground enabled:shadow-message-action/24 hover:bg-message-action-hover disabled:bg-foreground/12 disabled:text-muted-foreground",
                                )}
                              >
                                {stageBackdropVariant ? (
                                  <span
                                    className="pointer-events-none absolute inset-0 -z-10"
                                    aria-hidden="true"
                                  >
                                    <StageBackdropButtonArt variant={stageBackdropVariant} />
                                  </span>
                                ) : null}
                                {sending ? (
                                  <Spinner size="sm" aria-hidden="true" />
                                ) : rt.active ? (
                                  <CornerUpRightIcon className="size-[15px]" aria-hidden="true" />
                                ) : (
                                  <svg
                                    width="14"
                                    height="14"
                                    viewBox="0 0 14 14"
                                    fill="none"
                                    aria-hidden="true"
                                  >
                                    <path
                                      d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                                      stroke="currentColor"
                                      strokeWidth="1.8"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    />
                                  </svg>
                                )}
                              </button>
                            </TooltipTrigger>
                            <TooltipPopup side="top">{submitLabel}</TooltipPopup>
                          </Tooltip>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </form>
            </div>
          </ComposerSurface.Host>
        </ComposerSurface.Shell>
      </div>
    </div>
  );
}
