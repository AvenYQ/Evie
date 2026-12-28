import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatFileAttachment, ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import type {
  Bot,
  BotRoomDetail,
  BotRoomMessage,
  BotRoomWork,
  BotRoomWorkAction,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import * as Option from "effect/Option";
import { useGT, useLocale } from "gt-react";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  AtSignIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ClockIcon,
  CopyIcon,
  CornerUpLeftIcon,
  CrownIcon,
  FileIcon,
  PinIcon,
  PlayIcon,
  RotateCcwIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import { useAssetUrls } from "../../../../../apps/web/src/assets/assetUrls.ts";
import ChatMarkdown from "../../../../../apps/web/src/components/ChatMarkdown.tsx";
import { AttachmentImage } from "../../../../../apps/web/src/components/media/AttachmentImage.tsx";
import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { Spinner } from "../../../../../apps/web/src/components/ui/spinner.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { useQuietThreadShell } from "../../../../../apps/web/src/state/entities.ts";
import { useEnvironmentThread } from "../../../../../apps/web/src/state/threads.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { cleanTimelinePreviewText } from "../BotTimelineExchangeCard.tsx";
import { DeliveryReceiptCard } from "../HonestReceiptBadge.tsx";
import { formatDialogueTimestamp, shouldShowTimestampDivider } from "../botConversationMessages.ts";
import { deriveBotSubagentLiveActivity } from "../botSubagentActivity.ts";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { BotRoomEmptyRoundtable } from "./BotRoomStage.tsx";
import { formatWorkGateReason, formatWorkStatusText } from "./BotRoomWorkDrawer.tsx";
import {
  formatRoomFileSize,
  isRoomFileAttachment,
  isRoomImageAttachment,
  type BotRoomImageLightboxItem,
  type BotRoomImageLightboxState,
} from "./botRoomImages.ts";
import {
  extractHandoffMentions,
  parseHumanReplyEnvelope,
  resolveMemberAccent,
  type BotRoomReplyTarget,
} from "./botRoomUtils.ts";

function shortBotMentionLabel(name: string): string {
  const trimmed = name.trim();
  const dotIdx = Math.max(trimmed.lastIndexOf("·"), trimmed.lastIndexOf("・"));
  if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
    return trimmed.slice(dotIdx + 1).trim();
  }
  return trimmed;
}

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

function CopyMessageButton({ text, isZh }: { readonly text: string; readonly isZh: boolean }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).catch(() => {});
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      }}
      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      {copied ? (
        <CheckIcon className="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden />
      ) : (
        <CopyIcon className="size-3" aria-hidden />
      )}
      <span>{copied ? zhEn(isZh, "已复制", "Copied") : zhEn(isZh, "复制", "Copy")}</span>
    </button>
  );
}

function formatWorkElapsed(
  startedAt: string | null | undefined,
  completedAt: string | null | undefined,
  nowMs: number,
  isZh: boolean,
): string | null {
  const startMs = parseIsoMs(startedAt);
  if (startMs === null) return null;
  const endMs = parseIsoMs(completedAt) ?? nowMs;
  const secs = Math.max(0, Math.round((endMs - startMs) / 1000));
  if (secs < 60) return isZh ? `${secs} 秒` : `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return isZh
    ? rem > 0
      ? `${mins} 分 ${rem} 秒`
      : `${mins} 分`
    : rem > 0
      ? `${mins}m ${rem}s`
      : `${mins}m`;
}

function LiveRoomWorkSteps({
  environmentId,
  threadId,
  isZh,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isZh: boolean;
}) {
  const gt = useGT();
  const threadState = useEnvironmentThread(environmentId, threadId);
  const projection = Option.getOrNull(threadState.data);
  const activity = useMemo(() => deriveBotSubagentLiveActivity(projection, gt), [gt, projection]);

  if (!activity.currentAction && activity.recentSteps.length === 0) return null;

  const tailSteps = activity.recentSteps.slice(-2);

  return (
    <div
      data-testid="bot-room-work-card-live-steps"
      className="mt-2 space-y-1 border-t border-border/45 pt-2 text-[11.5px] text-muted-foreground"
    >
      {tailSteps.length > 0 ? (
        tailSteps.map((step) => (
          <div key={step.id} className="flex items-center gap-1.5 min-w-0">
            <span className="shrink-0">
              {step.status === "running" ? (
                <Spinner size="xs" />
              ) : step.status === "failed" ? (
                <AlertCircleIcon className="size-3 text-destructive" aria-hidden />
              ) : (
                <CheckIcon
                  className="size-3 text-emerald-600/80 dark:text-emerald-400/80"
                  aria-hidden
                />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate text-foreground/80">{step.label}</span>
          </div>
        ))
      ) : activity.currentAction ? (
        <div className="flex items-center gap-1.5 min-w-0">
          <Spinner size="xs" />
          <span className="min-w-0 flex-1 truncate text-foreground/80">
            {activity.currentAction}
          </span>
        </div>
      ) : null}
      {activity.stepCount > 2 ? (
        <div className="text-[10.5px] tabular-nums text-muted-foreground/75">
          {zhEn(isZh, `已执行 ${activity.stepCount} 步`, `${activity.stepCount} steps so far`)}
        </div>
      ) : null}
    </div>
  );
}

function RoomWorkCard({
  environmentId,
  msg,
  workerBot,
  isZh,
  hasCompletionReport,
  onInspect,
}: {
  readonly environmentId: EnvironmentId;
  readonly msg: BotRoomMessage;
  readonly workerBot: Bot | undefined;
  readonly isZh: boolean;
  readonly hasCompletionReport: boolean;
  readonly onInspect?: ((msg: BotRoomMessage) => void) | undefined;
}) {
  const threadRef = msg.workThreadId ? scopeThreadRef(environmentId, msg.workThreadId) : null;
  const liveShell = useQuietThreadShell(threadRef);
  const rawStatus = (msg.workStatus ?? "").trim().toLowerCase();
  const isShellRunning = liveShell?.runtime?.status === "running";
  const isQueued = !isShellRunning && (rawStatus === "queued" || rawStatus === "to do");
  const isRunning = isShellRunning || rawStatus === "in progress" || rawStatus === "running";
  const isBlocked = rawStatus === "blocked" || rawStatus === "needs you";
  const isFailed = rawStatus === "failed";
  const isStopped = rawStatus === "stopped" || rawStatus === "cancelled";
  const isDone = !isQueued && !isRunning && !isBlocked && !isFailed && !isStopped;

  const [nowMs, setNowMs] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks live elapsed duration once per second only while this room task is actively running
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const elapsed = formatWorkElapsed(
    msg.workStartedAt ?? msg.createdAt,
    isRunning ? null : (msg.workCompletedAt ?? null),
    nowMs,
    isZh,
  );
  const title = msg.workTitle?.trim() || msg.text;
  const statusLabel = isQueued
    ? zhEn(isZh, "已入队，等待开工", "Queued")
    : isRunning
      ? zhEn(isZh, "执行中", "Working")
      : isBlocked
        ? zhEn(isZh, "需你确认", "Needs You")
        : isFailed
          ? zhEn(isZh, "执行失败", "Failed")
          : isStopped
            ? zhEn(isZh, "已停止", "Stopped")
            : zhEn(isZh, "已完成", "Completed");

  const avatarState = isRunning ? "working" : isDone ? "done" : "idle";
  const canInspect = Boolean(msg.workThreadId && onInspect);

  // Once the full completion report is posted directly in the room, settle this card into a quiet 1-line ribbon.
  if (isDone && hasCompletionReport) {
    return (
      <div
        data-testid="bot-room-work-card"
        data-work-status="completed"
        data-work-settled="true"
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-border/50 bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground"
      >
        <div className="flex min-w-0 items-center gap-2">
          <CheckIcon
            className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden
          />
          <span className="truncate">
            <span className="font-medium text-foreground/85">{msg.authorName}</span>
            {" · "}
            {title}
            {elapsed ? ` · ${elapsed}` : ""}
          </span>
        </div>
        {canInspect ? (
          <button
            type="button"
            data-testid="bot-room-work-card-inspect"
            onClick={() => onInspect?.(msg)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <span>{zhEn(isZh, "查看过程", "Inspect")}</span>
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-testid="bot-room-work-card"
      data-work-status={
        isRunning
          ? "running"
          : isQueued
            ? "queued"
            : isBlocked
              ? "blocked"
              : isFailed
                ? "failed"
                : isStopped
                  ? "stopped"
                  : "completed"
      }
      className={cn(
        "w-full rounded-2xl border px-3.5 py-2.5 text-xs transition-colors",
        isRunning
          ? "border-primary/30 bg-primary/[0.04]"
          : isBlocked
            ? "border-amber-500/35 bg-amber-500/[0.06]"
            : isFailed
              ? "border-destructive/35 bg-destructive/[0.05]"
              : "border-border/65 bg-card/75",
      )}
    >
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {msg.authorBotId ? (
            <BotAvatar
              botId={msg.authorBotId}
              appearance={workerBot?.appearance}
              size={22}
              state={avatarState}
              live={isRunning}
            />
          ) : (
            <WrenchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-medium text-foreground">{msg.authorName}</span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.25 text-[10.5px] font-medium",
                  isRunning
                    ? "bg-primary/14 text-primary"
                    : isQueued
                      ? "bg-muted text-muted-foreground"
                      : isBlocked
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : isFailed
                          ? "bg-destructive/15 text-destructive"
                          : isStopped
                            ? "bg-muted text-muted-foreground"
                            : "bg-emerald-500/14 text-emerald-700 dark:text-emerald-300",
                )}
              >
                {isRunning ? (
                  <Spinner size="xs" />
                ) : isQueued ? (
                  <ClockIcon className="size-2.5" aria-hidden />
                ) : isBlocked || isFailed ? (
                  <AlertCircleIcon className="size-2.5" aria-hidden />
                ) : isDone ? (
                  <CheckIcon className="size-2.5" aria-hidden />
                ) : null}
                <span>{statusLabel}</span>
                {elapsed ? <span className="opacity-75">· {elapsed}</span> : null}
              </span>
            </div>
            <p className="truncate text-[12px] text-foreground/85">{title}</p>
          </div>
        </div>
        {canInspect ? (
          <button
            type="button"
            data-testid="bot-room-work-card-inspect"
            onClick={() => onInspect?.(msg)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/75 bg-background px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
          >
            <span>{zhEn(isZh, "查看过程", "Inspect")}</span>
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </button>
        ) : null}
      </div>
      {isRunning && msg.workThreadId ? (
        <LiveRoomWorkSteps environmentId={environmentId} threadId={msg.workThreadId} isZh={isZh} />
      ) : null}
      {msg.workError && (isBlocked || isFailed) ? (
        <p className="mt-2 line-clamp-2 rounded-lg bg-background/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
          {msg.workError}
        </p>
      ) : msg.workSummary && isDone ? (
        <p className="mt-2 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
          {msg.workSummary}
        </p>
      ) : null}
    </div>
  );
}

const LONG_BOT_MSG_CHAR_THRESHOLD = 620;
const LONG_BOT_MSG_LINE_THRESHOLD = 11;

function CollapsibleBotProse({
  text,
  cwd,
  threadRef,
  isZh,
}: {
  readonly text: string;
  readonly cwd: string | undefined;
  readonly threadRef: ReturnType<typeof scopeThreadRef> | undefined;
  readonly isZh: boolean;
}) {
  const isLong =
    text.length > LONG_BOT_MSG_CHAR_THRESHOLD ||
    text.split(/\r?\n/u).length > LONG_BOT_MSG_LINE_THRESHOLD;
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <div className={cn("relative", isLong && !expanded && "max-h-56 overflow-hidden")}>
        <ChatMarkdown
          text={text}
          cwd={cwd}
          threadRef={threadRef}
          isStreaming={false}
          renderInsights
          previewMarkdownFences
          lineBreaks={shouldPreserveAssistantLineBreaks(text)}
        />
        {isLong && !expanded ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-background via-background/80 to-transparent"
          />
        ) : null}
      </div>
      {isLong ? (
        <button
          type="button"
          data-testid="bot-room-expand-prose"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {expanded ? (
            <>
              <ChevronUpIcon className="size-3" aria-hidden />
              <span>{zhEn(isZh, "收起", "Show less")}</span>
            </>
          ) : (
            <>
              <ChevronDownIcon className="size-3" aria-hidden />
              <span>{zhEn(isZh, "展开全文", "Read full message")}</span>
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}

function RoomWorkRow({
  environmentId,
  work,
  workerBot,
  isZh,
  onOpenDrawer,
  onActOnWork,
}: {
  readonly environmentId: EnvironmentId;
  readonly work: BotRoomWork;
  readonly workerBot: Bot | undefined;
  readonly isZh: boolean;
  readonly onOpenDrawer?: ((work: BotRoomWork) => void) | undefined;
  readonly onActOnWork?:
    | ((workId: BotRoomWork["id"], action: BotRoomWorkAction) => void)
    | undefined;
}) {
  const threadRef = work.threadId ? scopeThreadRef(environmentId, work.threadId) : null;
  const liveShell = useQuietThreadShell(threadRef);
  const isRunning = work.status === "running" || liveShell?.runtime?.status === "running";
  const isQueued = !isRunning && work.status === "queued";
  const isAwaiting = work.status === "awaiting_approval";
  const isBlocked = work.status === "blocked";
  const isFailed = work.status === "failed";
  const isDone = work.status === "done";

  const [nowMs, setNowMs] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks live elapsed duration once per second only while this room work is running
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const elapsed = formatWorkElapsed(
    work.startedAt ?? work.createdAt,
    isRunning ? null : (work.completedAt ?? null),
    nowMs,
    isZh,
  );
  const statusLabel = formatWorkStatusText(work.status, isZh);
  const gateText = isAwaiting ? formatWorkGateReason(work.gateReason, isZh) : null;

  return (
    <div
      data-testid={`bot-room-work-row-${work.id}`}
      data-work-status={work.status}
      className={cn(
        "w-full rounded-xl border px-3 py-2 text-xs transition-colors",
        isRunning
          ? "border-primary/25 bg-primary/[0.03]"
          : isAwaiting || isBlocked
            ? "border-amber-500/30 bg-amber-500/[0.05]"
            : isFailed
              ? "border-destructive/30 bg-destructive/[0.04]"
              : "border-border/50 bg-muted/25",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="bot-room-work-row-open"
          onClick={() => onOpenDrawer?.(work)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <BotAvatar
            botId={work.targetBotId}
            appearance={workerBot?.appearance}
            size={20}
            state={isRunning ? "working" : isDone ? "done" : "idle"}
            live={isRunning}
          />
          <span className="shrink-0 font-medium text-foreground">{work.targetBotName}</span>
          <span className="text-muted-foreground/60">·</span>
          <span className="min-w-0 flex-1 truncate text-foreground/85">{work.title}</span>
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.25 text-[10.5px] font-medium",
              isRunning
                ? "bg-primary/14 text-primary"
                : isQueued
                  ? "bg-muted text-muted-foreground"
                  : isDone
                    ? "bg-emerald-500/14 text-emerald-700 dark:text-emerald-300"
                    : isAwaiting || isBlocked
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : isFailed
                        ? "bg-destructive/15 text-destructive"
                        : "bg-muted text-muted-foreground",
            )}
          >
            {isRunning ? (
              <Spinner size="xs" />
            ) : isQueued ? (
              <ClockIcon className="size-2.5" aria-hidden />
            ) : isDone ? (
              <CheckIcon className="size-2.5" aria-hidden />
            ) : isAwaiting || isBlocked || isFailed ? (
              <AlertCircleIcon className="size-2.5" aria-hidden />
            ) : null}
            <span>{statusLabel}</span>
            {elapsed && (isRunning || isDone) ? (
              <span className="opacity-75">· {elapsed}</span>
            ) : null}
          </span>
          {onOpenDrawer ? (
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/65" aria-hidden />
          ) : null}
        </button>

        {isAwaiting && onActOnWork ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="xs"
              variant="ghost"
              data-testid={`bot-room-work-dismiss-${work.id}`}
              onClick={() => onActOnWork(work.id, "dismiss")}
            >
              {zhEn(isZh, "先不用", "Skip")}
            </Button>
            <Button
              size="xs"
              data-testid={`bot-room-work-approve-${work.id}`}
              onClick={() =>
                onActOnWork(
                  work.id,
                  work.gateReason === "lineage_attempt_limit" ? "continue_lineage" : "approve",
                )
              }
            >
              <PlayIcon className="mr-1 size-3" aria-hidden />
              {work.gateReason === "lineage_attempt_limit"
                ? zhEn(isZh, "继续一轮", "Continue")
                : zhEn(isZh, "开始", "Start")}
            </Button>
          </div>
        ) : isFailed && onActOnWork ? (
          <Button
            size="xs"
            variant="outline"
            data-testid={`bot-room-work-retry-${work.id}`}
            onClick={() => onActOnWork(work.id, "retry")}
          >
            <RotateCcwIcon className="mr-1 size-3" aria-hidden />
            {zhEn(isZh, "重试", "Retry")}
          </Button>
        ) : null}
      </div>

      {gateText ? (
        <p className="mt-1.5 pl-7 text-[11px] text-muted-foreground">{gateText}</p>
      ) : null}
      {isRunning && work.threadId ? (
        <div className="pl-7">
          <LiveRoomWorkSteps environmentId={environmentId} threadId={work.threadId} isZh={isZh} />
        </div>
      ) : null}
      {isDone && work.summary ? (
        <p className="mt-1 line-clamp-1 pl-7 text-[11px] text-muted-foreground">{work.summary}</p>
      ) : (isFailed || isBlocked) && work.errorText ? (
        <p className="mt-1 line-clamp-1 pl-7 text-[11px] text-muted-foreground">{work.errorText}</p>
      ) : null}
    </div>
  );
}

function HumanMessageImages({
  environmentId,
  images,
  hasTextBelow,
  localPreviewUrlByAttachmentId,
  isZh,
  onExpandImages,
}: {
  readonly environmentId: EnvironmentId;
  readonly images: ReadonlyArray<ChatImageAttachment>;
  readonly hasTextBelow: boolean;
  readonly localPreviewUrlByAttachmentId?: ReadonlyMap<string, string> | undefined;
  readonly isZh: boolean;
  readonly onExpandImages?: ((preview: BotRoomImageLightboxState) => void) | undefined;
}) {
  const resources = useMemo(
    () =>
      images.map((image) => ({
        _tag: "attachment" as const,
        attachmentId: image.id,
      })),
    [images],
  );
  const signedUrls = useAssetUrls(environmentId, resources);

  const resolvedImages = useMemo(
    () =>
      images.map((image, index) => ({
        image,
        src: signedUrls[index] ?? localPreviewUrlByAttachmentId?.get(image.id) ?? null,
      })),
    [images, localPreviewUrlByAttachmentId, signedUrls],
  );

  const openLightbox = (clickedId: string) => {
    if (!onExpandImages) return;
    const lightboxItems: BotRoomImageLightboxItem[] = [];
    let clickedIndex = 0;
    for (const entry of resolvedImages) {
      if (!entry.src) continue;
      if (entry.image.id === clickedId) clickedIndex = lightboxItems.length;
      lightboxItems.push({
        id: entry.image.id,
        name: entry.image.name,
        mimeType: entry.image.mimeType,
        src: entry.src,
      });
    }
    if (lightboxItems.length > 0) {
      onExpandImages({ items: lightboxItems, index: clickedIndex });
    }
  };

  const single = resolvedImages.length === 1;

  return (
    <div
      data-testid="bot-room-human-images"
      className={cn(
        hasTextBelow && "mb-2",
        single ? "inline-block max-w-full" : "grid max-w-sm grid-cols-2 gap-1.5",
      )}
    >
      {resolvedImages.map(({ image, src }) => (
        <div
          key={image.id}
          data-testid={`bot-room-human-image-${image.id}`}
          className={cn(
            "relative overflow-hidden rounded-xl bg-background/60 ring-1 ring-inset ring-black/10 dark:ring-white/12",
            !single && "aspect-[4/3]",
          )}
        >
          {src ? (
            <button
              type="button"
              onClick={() => openLightbox(image.id)}
              aria-label={zhEn(isZh, `查看大图 ${image.name}`, `Preview ${image.name}`)}
              className="block size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <AttachmentImage
                name={image.name}
                mimeType={image.mimeType}
                src={src}
                alt={image.name}
                decoding="async"
                loading="lazy"
                className={cn(
                  "block transform-gpu",
                  single ? "max-h-64 max-w-full object-contain" : "size-full object-cover",
                )}
              />
            </button>
          ) : (
            <div
              className={cn(
                "flex min-h-[72px] items-center justify-center px-3 py-4 text-center text-[11px] text-muted-foreground",
                single && "w-48 max-w-full",
              )}
            >
              <span className="truncate">{image.name}</span>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function HumanMessageFiles({
  environmentId,
  files,
  hasTextBelow,
  isZh,
}: {
  readonly environmentId: EnvironmentId;
  readonly files: ReadonlyArray<ChatFileAttachment>;
  readonly hasTextBelow: boolean;
  readonly isZh: boolean;
}) {
  const resources = useMemo(
    () =>
      files.map((file) => ({
        _tag: "attachment" as const,
        attachmentId: file.id,
      })),
    [files],
  );
  const signedUrls = useAssetUrls(environmentId, resources);

  return (
    <div
      data-testid="bot-room-human-files"
      className={cn("flex flex-wrap items-center gap-1.5", hasTextBelow && "mb-2")}
    >
      {files.map((file, index) => {
        const href = signedUrls[index];
        const chipClass =
          "inline-flex max-w-64 items-center gap-1.5 rounded-xl bg-background/70 px-2.5 py-1.5 text-xs text-foreground ring-1 ring-inset ring-black/8 dark:ring-white/12";
        const content = (
          <>
            <FileIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 truncate font-medium">{file.name}</span>
            <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">
              {formatRoomFileSize(file.sizeBytes)}
            </span>
          </>
        );
        return href ? (
          <a
            key={file.id}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            download={file.name}
            data-testid={`bot-room-human-file-${file.id}`}
            aria-label={zhEn(isZh, `打开附件 ${file.name}`, `Open attachment ${file.name}`)}
            className={cn(chipClass, "transition-colors hover:bg-background/95")}
          >
            {content}
          </a>
        ) : (
          <div key={file.id} data-testid={`bot-room-human-file-${file.id}`} className={chipClass}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

export interface BotRoomMessageStreamProps {
  readonly environmentId: EnvironmentId;
  readonly detail: BotRoomDetail;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly projectCwdById?: ReadonlyMap<ProjectId, string> | undefined;
  readonly topClearancePx?: number | undefined;
  readonly hydrating?: boolean | undefined;
  readonly localPreviewUrlByAttachmentId?: ReadonlyMap<string, string> | undefined;
  readonly onExpandImages?: ((preview: BotRoomImageLightboxState) => void) | undefined;
  readonly onSelectTargetBot: (botId: TaskAgentId) => void;
  readonly onPickStarter: (prompt: string) => void;
  readonly onReplyMessage: (target: BotRoomReplyTarget) => void;
  readonly onPinDecision: (msg: BotRoomMessage) => void;
  readonly onCrystallizeMessage: (msg: BotRoomMessage) => void;
  readonly onDispatchProposal: (messageId: BotRoomMessage["id"]) => void;
  readonly onDismissProposal: (messageId: BotRoomMessage["id"]) => void;
  readonly onActOnWork?:
    | ((workId: BotRoomWork["id"], action: BotRoomWorkAction) => void)
    | undefined;
  readonly onOpenWorkDrawer?: ((work: BotRoomWork) => void) | undefined;
  readonly onInspectWorkCard?: ((msg: BotRoomMessage) => void) | undefined;
  readonly onOpenThread?: ((threadId: ThreadId) => void) | undefined;
}

export function BotRoomMessageStream({
  environmentId,
  detail,
  botById,
  projectCwdById,
  topClearancePx = 86,
  hydrating = false,
  localPreviewUrlByAttachmentId,
  onExpandImages,
  onSelectTargetBot,
  onPickStarter,
  onReplyMessage,
  onPinDecision,
  onCrystallizeMessage,
  onDispatchProposal,
  onDismissProposal,
  onActOnWork,
  onOpenWorkDrawer,
  onInspectWorkCard,
  onOpenThread,
}: BotRoomMessageStreamProps) {
  const isZh = useIsZhLocale();
  const locale = useLocale();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastRoomIdRef = useRef<string | null>(null);
  const lastScrollKeyRef = useRef<string | null>(null);

  const { room, messages } = detail;
  const workById = useMemo(() => {
    const map = new Map<string, BotRoomWork>();
    for (const work of detail.works ?? []) {
      map.set(work.id, work);
    }
    return map;
  }, [detail.works]);
  const { workCardTaskIds, reportedTaskIds } = useMemo(() => {
    const cards = new Set<string>();
    const reported = new Set<string>();
    for (const message of messages) {
      if (!message.workTaskId) continue;
      if (message.kind === "work_card") cards.add(message.workTaskId);
      if (message.kind === "bot") reported.add(message.workTaskId);
    }
    return { workCardTaskIds: cards, reportedTaskIds: reported };
  }, [messages]);
  const rt = room.runtime;
  const thinkingBotIds = rt.active ? rt.thinkingBotIds : [];
  const queuedBotIds = rt.active ? rt.queuedBotIds : [];
  const scrollTriggerKey = `${room.id}:${messages.length}:${thinkingBotIds.length}:${queuedBotIds.length}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-scrolls the transcript to bottom on room switch and when new messages or live thinking bubbles arrive near bottom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || lastScrollKeyRef.current === scrollTriggerKey) return;
    lastScrollKeyRef.current = scrollTriggerKey;
    const isRoomSwitch = lastRoomIdRef.current !== room.id;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (isRoomSwitch || distanceFromBottom < 140) {
      el.scrollTop = el.scrollHeight;
      lastRoomIdRef.current = room.id;
    }
  }, [room.id, scrollTriggerKey]);

  const thinkingPhaseText = zhEn(isZh, "正在回复…", "Replying…");

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        ref={scrollRef}
        data-testid="bot-room-message-stream"
        style={{ paddingTop: topClearancePx }}
        className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 pb-8 sm:px-8"
      >
        {hydrating ? null : messages.length === 0 && !rt.active ? (
          <BotRoomEmptyRoundtable
            room={room}
            botById={botById}
            onSelectBot={onSelectTargetBot}
            onPickStarter={onPickStarter}
          />
        ) : (
          <div className="chat-content-lane flex flex-col gap-5">
            {messages.map((msg, index) => {
              const previous = index > 0 ? messages[index - 1]! : null;
              const prevMs = parseIsoMs(previous?.createdAt);
              const currMs = parseIsoMs(msg.createdAt);
              const showTimeDivider = shouldShowTimestampDivider(prevMs, currMs);

              const timeDivider =
                showTimeDivider && currMs !== null ? (
                  <div className="py-1.5 text-center text-[11px] tabular-nums text-muted-foreground/70">
                    {formatDialogueTimestamp(currMs, locale)}
                  </div>
                ) : null;

              if (msg.hiddenReason) {
                return null;
              }

              if (msg.kind === "work") {
                const work = msg.workId ? workById.get(msg.workId) : undefined;
                if (!work) return null;
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <RoomWorkRow
                      environmentId={environmentId}
                      work={work}
                      workerBot={botById.get(work.targetBotId)}
                      isZh={isZh}
                      onOpenDrawer={onOpenWorkDrawer}
                      onActOnWork={onActOnWork}
                    />
                  </Fragment>
                );
              }

              if (msg.kind === "system") {
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div className="flex justify-center py-0.5">
                      <span className="rounded-full bg-muted/55 px-3 py-0.5 text-[11px] text-muted-foreground">
                        {msg.text}
                      </span>
                    </div>
                  </Fragment>
                );
              }

              if (msg.kind === "decision") {
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div
                      data-bot-room-compact-markdown=""
                      className="flex w-full items-start gap-2.5 rounded-2xl border border-primary/20 bg-primary/[0.04] px-4 py-3 text-xs"
                    >
                      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
                        <PinIcon className="size-3.5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <span className="text-[11px] font-semibold tracking-wide text-primary">
                          {zhEn(isZh, "已固定群决议", "Pinned Room Decision")}
                        </span>
                        <ChatMarkdown
                          text={msg.text}
                          cwd={undefined}
                          isStreaming={false}
                          lineBreaks
                          className="text-foreground/95"
                        />
                      </div>
                    </div>
                  </Fragment>
                );
              }

              if (msg.kind === "proposal" && msg.proposal) {
                const prop = msg.proposal;
                // Once dispatched into a live work_card, avoid duplicating the same task in two stacked boxes.
                if (
                  prop.status !== "pending" &&
                  prop.dispatchedTaskId &&
                  workCardTaskIds.has(prop.dispatchedTaskId)
                ) {
                  return null;
                }
                if (prop.status === "dismissed") {
                  return (
                    <Fragment key={msg.id}>
                      {timeDivider}
                      <div
                        data-testid={`bot-room-proposal-${prop.proposalId}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border/45 bg-muted/25 px-3 py-1.5 text-xs text-muted-foreground"
                      >
                        <span className="truncate">
                          {prop.targetBotName} · {prop.title}
                        </span>
                        <span className="shrink-0 text-[11px]">
                          {zhEn(isZh, "已忽略", "Dismissed")}
                        </span>
                      </div>
                    </Fragment>
                  );
                }
                const targetBot = botById.get(prop.targetBotId);
                const statusBadgeLabel =
                  prop.status === "pending"
                    ? zhEn(isZh, "待确认", "Pending")
                    : prop.status === "dispatched"
                      ? zhEn(isZh, "已派发", "Dispatched")
                      : prop.status === "completed"
                        ? zhEn(isZh, "已完成", "Completed")
                        : zhEn(isZh, "失败", "Failed");
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div
                      data-testid={`bot-room-proposal-${prop.proposalId}`}
                      className="w-full space-y-2.5 rounded-2xl border border-border/75 bg-card/85 p-4 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <BotAvatar
                            botId={prop.targetBotId}
                            appearance={targetBot?.appearance}
                            size={24}
                            state={prop.status === "dispatched" ? "working" : "idle"}
                          />
                          <div className="min-w-0">
                            <span className="block truncate font-semibold text-foreground">
                              {prop.targetBotName}
                            </span>
                            <span className="text-[10.5px] text-muted-foreground">
                              {prop.kind === "write"
                                ? zhEn(isZh, "代码/文件变更建议", "Write Action Proposal")
                                : zhEn(isZh, "只读深度调研建议", "Research Proposal")}
                            </span>
                          </div>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium",
                            prop.status === "pending"
                              ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                              : prop.status === "dispatched" || prop.status === "completed"
                                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                : "bg-muted text-muted-foreground",
                          )}
                        >
                          {statusBadgeLabel}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-foreground">{prop.title}</p>
                      <details className="text-[11px] text-muted-foreground">
                        <summary className="cursor-pointer select-none hover:text-foreground">
                          {zhEn(isZh, "查看任务内容", "View task details")}
                        </summary>
                        <div data-bot-room-compact-markdown="" className="mt-1.5">
                          <ChatMarkdown
                            text={prop.task}
                            cwd={undefined}
                            isStreaming={false}
                            lineBreaks
                            className="text-muted-foreground"
                          />
                        </div>
                      </details>
                      {prop.status === "pending" && prop.readOnlyFallbackReason ? (
                        <p className="rounded-lg border border-border/60 bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                          {prop.readOnlyFallbackReason.includes("Serial")
                            ? zhEn(
                                isZh,
                                "当时群里有另一项任务在运行，确认后可手动启动。",
                                "Another task was running at that time; click Start if still needed.",
                              )
                            : zhEn(
                                isZh,
                                "这项检查需要先确认才能开始。",
                                "Confirm below to start this check.",
                              )}
                        </p>
                      ) : null}
                      {prop.status === "pending" ? (
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => onDismissProposal(msg.id)}
                          >
                            {zhEn(isZh, "先不用", "Skip")}
                          </Button>
                          <Button size="xs" onClick={() => onDispatchProposal(msg.id)}>
                            <CheckCircle2Icon className="mr-1 size-3" aria-hidden />
                            {zhEn(isZh, "开始", "Start")}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </Fragment>
                );
              }

              if (msg.kind === "work_card") {
                const workerBot = msg.authorBotId ? botById.get(msg.authorBotId) : undefined;
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <RoomWorkCard
                      environmentId={environmentId}
                      msg={msg}
                      workerBot={workerBot}
                      isZh={isZh}
                      hasCompletionReport={Boolean(
                        msg.workTaskId && reportedTaskIds.has(msg.workTaskId),
                      )}
                      onInspect={
                        onInspectWorkCard ??
                        (msg.workThreadId && onOpenThread
                          ? () => onOpenThread(msg.workThreadId!)
                          : undefined)
                      }
                    />
                  </Fragment>
                );
              }

              if (msg.kind === "human") {
                const parsedHuman = parseHumanReplyEnvelope(msg.text);
                const humanImages = (msg.attachments ?? []).filter(isRoomImageAttachment);
                const humanFiles = (msg.attachments ?? []).filter(isRoomFileAttachment);
                const hasBodyText = parsedHuman.body.trim().length > 0;
                const explicitIds = msg.mentionedBotIds ?? [];
                const calledTargets =
                  explicitIds.length > 0
                    ? explicitIds.map((botId) => {
                        const bot = botById.get(botId);
                        const member = room.members.find((m) => m.botId === botId);
                        return {
                          botId,
                          name: bot?.agent.name ?? member?.name ?? botId,
                          bot,
                        };
                      })
                    : extractHandoffMentions(parsedHuman.body, room.members, null).map((m) => ({
                        botId: m.botId,
                        name: m.name,
                        bot: botById.get(m.botId),
                      }));

                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div className="flex justify-end" data-message-role="user">
                      <div
                        data-user-message-bubble=""
                        className="relative min-w-0 max-w-[80%] rounded-2xl bg-message p-3 text-message-foreground"
                      >
                        {calledTargets.length > 0 ? (
                          <div
                            data-testid="bot-room-human-mentions"
                            className="mb-1.5 flex flex-wrap items-center gap-1.5"
                          >
                            {calledTargets.map((target) => (
                              <button
                                key={target.botId}
                                type="button"
                                aria-label={target.name}
                                data-testid={`bot-room-human-mention-${target.botId}`}
                                onClick={() => onSelectTargetBot(target.botId)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-background/65 py-0.5 pr-2 pl-1 text-xs font-medium text-foreground/85 transition-colors hover:bg-background/90"
                              >
                                <span className="pl-0.5 text-[11px] text-muted-foreground/85">
                                  @
                                </span>
                                <BotAvatar
                                  botId={target.botId}
                                  appearance={target.bot?.appearance}
                                  size={16}
                                  state="idle"
                                />
                                <span>{shortBotMentionLabel(target.name)}</span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                        {parsedHuman.replyAuthor ? (
                          <div className="mb-2 flex items-center gap-1.5 rounded-lg bg-background/55 px-2.5 py-1 text-xs text-muted-foreground">
                            <CornerUpLeftIcon className="size-3 shrink-0" aria-hidden />
                            <span className="shrink-0 font-medium text-foreground/85">
                              {parsedHuman.replyAuthor}
                            </span>
                            {parsedHuman.replySnippet ? (
                              <span className="truncate">{parsedHuman.replySnippet}</span>
                            ) : null}
                          </div>
                        ) : null}
                        {humanImages.length > 0 ? (
                          <HumanMessageImages
                            environmentId={environmentId}
                            images={humanImages}
                            hasTextBelow={humanFiles.length > 0 || hasBodyText}
                            localPreviewUrlByAttachmentId={localPreviewUrlByAttachmentId}
                            isZh={isZh}
                            onExpandImages={onExpandImages}
                          />
                        ) : null}
                        {humanFiles.length > 0 ? (
                          <HumanMessageFiles
                            environmentId={environmentId}
                            files={humanFiles}
                            hasTextBelow={hasBodyText}
                            isZh={isZh}
                          />
                        ) : null}
                        {hasBodyText ? (
                          <ChatMarkdown
                            text={parsedHuman.body}
                            cwd={undefined}
                            isStreaming={false}
                            lineBreaks
                            parseRawHtml={false}
                            className="text-message-foreground user-message-markdown"
                          />
                        ) : null}
                      </div>
                    </div>
                  </Fragment>
                );
              }

              // Frameless editorial Bot prose unified 1:1 with Evie regular chat typography
              const bot = msg.authorBotId ? botById.get(msg.authorBotId) : undefined;
              const isLead = msg.authorBotId !== null && room.leadBotId === msg.authorBotId;
              const accent = resolveMemberAccent(msg.authorBotId ?? msg.authorName, bot);
              const sameSpeakerAsPrev =
                !showTimeDivider &&
                previous?.kind === "bot" &&
                previous.authorBotId === msg.authorBotId;
              const handoffs = extractHandoffMentions(msg.text, room.members, msg.authorBotId);
              const msgThreadId = msg.workThreadId ?? bot?.threadId ?? null;
              const msgThreadRef = msgThreadId
                ? scopeThreadRef(environmentId, msgThreadId)
                : undefined;
              const msgCwd = bot?.projectId ? projectCwdById?.get(bot.projectId) : undefined;
              const isTaskDelivery = Boolean(msg.workTaskId);
              const deliveryStatusLower = (msg.workStatus ?? "").trim().toLowerCase();
              const deliveryBadgeLabel = isTaskDelivery
                ? deliveryStatusLower === "blocked" || deliveryStatusLower === "needs you"
                  ? zhEn(isZh, "需你确认", "Needs You")
                  : deliveryStatusLower === "failed"
                    ? zhEn(isZh, "执行失败", "Failed")
                    : deliveryStatusLower === "stopped" || deliveryStatusLower === "cancelled"
                      ? zhEn(isZh, "已停止", "Stopped")
                      : zhEn(isZh, "任务交付", "Delivered")
                : null;
              const canInspectDelivery = Boolean(
                msg.workThreadId && (onInspectWorkCard || onOpenThread),
              );

              return (
                <Fragment key={msg.id}>
                  {timeDivider}
                  <div
                    data-testid="bot-room-bot-message"
                    data-message-role="assistant"
                    data-bot-id={msg.authorBotId ?? undefined}
                    className={cn("group flex items-start gap-3", sameSpeakerAsPrev && "-mt-2.5")}
                  >
                    <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center">
                      {!sameSpeakerAsPrev ? (
                        <button
                          type="button"
                          aria-label={zhEn(
                            isZh,
                            `点名 ${msg.authorName}`,
                            `Target ${msg.authorName}`,
                          )}
                          onClick={() => {
                            if (msg.authorBotId) onSelectTargetBot(msg.authorBotId);
                          }}
                          className="cursor-pointer rounded-full outline-none transition-transform duration-150 hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <BotAvatar
                            botId={msg.authorBotId ?? "bot"}
                            appearance={bot?.appearance}
                            state="idle"
                            size={26}
                            interactive
                          />
                        </button>
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      {!sameSpeakerAsPrev || isTaskDelivery ? (
                        <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
                          {!sameSpeakerAsPrev ? (
                            <>
                              <span
                                className="font-medium"
                                style={{
                                  color: `color-mix(in srgb, ${accent} 78%, var(--foreground))`,
                                }}
                              >
                                {msg.authorName}
                              </span>
                              {isLead ? (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                  <CrownIcon className="size-2.5" aria-hidden />
                                  {zhEn(isZh, "组长", "Lead")}
                                </span>
                              ) : null}
                            </>
                          ) : null}
                          {deliveryBadgeLabel ? (
                            <span
                              className={cn(
                                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                                deliveryStatusLower === "blocked" ||
                                  deliveryStatusLower === "needs you"
                                  ? "bg-amber-500/14 text-amber-700 dark:text-amber-300"
                                  : deliveryStatusLower === "failed"
                                    ? "bg-destructive/14 text-destructive"
                                    : "bg-emerald-500/14 text-emerald-700 dark:text-emerald-300",
                              )}
                            >
                              {deliveryBadgeLabel}
                              {msg.workTitle ? ` · ${msg.workTitle}` : ""}
                            </span>
                          ) : null}
                          {canInspectDelivery ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (onInspectWorkCard) onInspectWorkCard(msg);
                                else if (msg.workThreadId && onOpenThread) {
                                  onOpenThread(msg.workThreadId);
                                }
                              }}
                              className="inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-muted/65 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              <span>{zhEn(isZh, "查看过程", "Inspect")}</span>
                              <ArrowUpRightIcon className="size-2.5" aria-hidden />
                            </button>
                          ) : null}
                          {handoffs.length > 0 ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                              <ArrowRightIcon className="size-3 opacity-65" aria-hidden />
                              {handoffs.map((target) => (
                                <button
                                  key={target.botId}
                                  type="button"
                                  onClick={() => onSelectTargetBot(target.botId)}
                                  className="cursor-pointer rounded-full bg-muted/75 px-1.5 py-0.5 text-[10.5px] font-medium text-foreground/85 transition-colors hover:bg-accent"
                                >
                                  @{target.name}
                                </button>
                              ))}
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="min-w-0 text-foreground">
                        <CollapsibleBotProse
                          text={msg.text}
                          cwd={msgCwd}
                          threadRef={msgThreadRef}
                          isZh={isZh}
                        />
                        {isTaskDelivery ? (
                          <DeliveryReceiptCard markdown={msg.text} threadRef={msgThreadRef} />
                        ) : null}
                      </div>

                      {/* Subtle hover action bar aligned to prose rail */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-0.5 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100">
                        <button
                          type="button"
                          data-testid={`bot-room-reply-btn-${msg.id}`}
                          onClick={() =>
                            onReplyMessage({
                              messageId: msg.id,
                              botId: msg.authorBotId,
                              authorName: msg.authorName,
                              snippet:
                                cleanTimelinePreviewText(msg.text, 120) ?? msg.text.slice(0, 120),
                            })
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <CornerUpLeftIcon className="size-3" aria-hidden />
                          <span>{zhEn(isZh, "回复", "Reply")}</span>
                        </button>
                        {msg.authorBotId ? (
                          <button
                            type="button"
                            onClick={() => onSelectTargetBot(msg.authorBotId!)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            <AtSignIcon className="size-3" aria-hidden />
                            <span>{zhEn(isZh, "点名追问", "Target")}</span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onPinDecision(msg)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <PinIcon className="size-3" aria-hidden />
                          <span>{zhEn(isZh, "固定决议", "Pin")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCrystallizeMessage(msg)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <SparklesIcon className="size-3" aria-hidden />
                          <span>{zhEn(isZh, "沉淀资产", "Crystallize")}</span>
                        </button>
                        <CopyMessageButton text={msg.text} isZh={isZh} />
                      </div>
                    </div>
                  </div>
                </Fragment>
              );
            })}

            {/* Live Multi-Bot Thinking Bubbles (GrokBot live presence inside transcript) */}
            {rt.active && thinkingBotIds.length === 0 ? (
              <div
                data-testid="bot-room-waking-indicator"
                className="flex items-center justify-center py-1"
              >
                <span className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/75 px-3 py-1 text-[11px] text-muted-foreground">
                  <span className="size-1.5 animate-pulse rounded-full bg-primary/80" aria-hidden />
                  <span>{zhEn(isZh, "正在唤醒群内 Bot…", "Waking Bots in room…")}</span>
                </span>
              </div>
            ) : null}

            {thinkingBotIds.map((botId) => {
              const bot = botById.get(botId);
              const member = room.members.find((m) => m.botId === botId);
              const name = bot?.agent.name ?? member?.name ?? botId;
              const accent = resolveMemberAccent(botId, bot);
              return (
                <div
                  key={`thinking:${botId}`}
                  data-testid="bot-room-thinking-bubble"
                  data-bot-id={botId}
                  className="flex items-start gap-3"
                >
                  <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center">
                    <BotAvatar
                      botId={botId}
                      appearance={bot?.appearance}
                      size={26}
                      state="thinking"
                      live
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col items-start">
                    <span
                      className="mb-1 text-xs font-medium"
                      style={{
                        color: `color-mix(in srgb, ${accent} 78%, var(--foreground))`,
                      }}
                    >
                      {name}
                    </span>
                    <div className="inline-flex items-center gap-2 py-0.5 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1" aria-hidden>
                        <span className="size-1.5 animate-pulse rounded-full bg-primary/80" />
                        <span
                          className="size-1.5 animate-pulse rounded-full bg-primary/55"
                          style={{ animationDelay: "160ms" }}
                        />
                        <span
                          className="size-1.5 animate-pulse rounded-full bg-primary/35"
                          style={{ animationDelay: "320ms" }}
                        />
                      </span>
                      <span>{thinkingPhaseText}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Queued Next Bots Strip */}
            {queuedBotIds.length > 0 ? (
              <div
                data-testid="bot-room-queued-strip"
                className="flex flex-wrap items-center justify-center gap-2 py-1 text-[11px] text-muted-foreground"
              >
                <span>{zhEn(isZh, "接下来：", "Next:")}</span>
                {queuedBotIds.map((botId) => {
                  const bot = botById.get(botId);
                  const member = room.members.find((m) => m.botId === botId);
                  const name = bot?.agent.name ?? member?.name ?? botId;
                  return (
                    <span
                      key={`queued:${botId}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/75 px-2.5 py-0.5 text-foreground/85"
                    >
                      <BotAvatar
                        botId={botId}
                        appearance={bot?.appearance}
                        size={16}
                        state="working"
                      />
                      <span>{name}</span>
                    </span>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
