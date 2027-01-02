import type { Bot } from "@t3tools/tasks-contracts/v1";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react";
import { BotIcon } from "lucide-react";

import { formatDayAwareTimestamp } from "../../../../apps/web/src/timestampFormat.ts";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";

export type BotTimelineExchangeStatus =
  | "live"
  | "waiting"
  | "queued"
  | "replied"
  | "failed"
  | "cancelled";

export interface BotTimelineParticipant {
  readonly bot: Bot | null;
  readonly name: string;
}

const INTERNAL_TAG_RE =
  /<(?:evie_bot|bot_mention|thread_context|context)\b[^>]*>[\s\S]*?<\/(?:evie_bot|bot_mention|thread_context|context)>/gi;

const RESULT_FENCE_RE = /(?:~~~|```)task_agent_result[\s\S]*?(?:(?:~~~|```)|$)/g;

export function cleanTimelinePreviewText(
  raw: string | null | undefined,
  maxChars = 140,
): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(RESULT_FENCE_RE, "")
    .replace(INTERNAL_TAG_RE, "")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*#+\s*/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1).trimEnd()}…` : cleaned;
}

function ParticipantBadge({
  participant,
  working = false,
}: {
  readonly participant: BotTimelineParticipant;
  readonly working?: boolean;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground/90">
      {participant.bot ? (
        <BotAvatar
          botId={participant.bot.agent.id}
          appearance={participant.bot.appearance}
          size={17}
          state={working ? "working" : "idle"}
          live={working}
        />
      ) : (
        <span className="flex size-[17px] shrink-0 items-center justify-center rounded-full bg-muted/80 text-muted-foreground">
          <BotIcon aria-hidden className="size-3" />
        </span>
      )}
      <span className="max-w-36 truncate sm:max-w-44">{participant.name}</span>
    </span>
  );
}

/**
 * Unified chronological timeline card for ALL Bot-to-Bot communications (delegated tasks,
 * `@Bot` mentions, and collapsed direct `t3_thread_send` turns).
 *
 * Always renders Initiator on the left and Responder on the right to match the left-right
 * `BotConversationOverlay` (Option A).
 */
export function BotTimelineExchangeCard({
  initiator,
  responder,
  status,
  topicPreview,
  replyPreview,
  currentAction,
  stepCount = 0,
  exchangeCount = 1,
  timestampIso,
  timestampFormat = "24-hour",
  canOpen = true,
  tooltipTitle,
  testId = "bot-exchange-timeline-card",
  onOpen,
}: {
  readonly initiator: BotTimelineParticipant;
  readonly responder: BotTimelineParticipant;
  readonly status: BotTimelineExchangeStatus;
  readonly topicPreview?: string | null | undefined;
  readonly replyPreview?: string | null | undefined;
  readonly currentAction?: string | null | undefined;
  readonly stepCount?: number | undefined;
  readonly exchangeCount?: number | undefined;
  readonly timestampIso?: string | null | undefined;
  readonly timestampFormat?: TimestampFormat | undefined;
  readonly canOpen?: boolean | undefined;
  readonly tooltipTitle?: string | undefined;
  readonly testId?: string | undefined;
  readonly onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();

  const isLive = status === "live";
  const isWaiting = status === "waiting";
  const isQueued = status === "queued";
  const isFailed = status === "failed";
  const isCancelled = status === "cancelled";

  const statusLabel = isLive
    ? gt`In progress`
    : isWaiting
      ? gt`Needs input`
      : isQueued
        ? gt`Queued`
        : isFailed
          ? gt`Blocked`
          : isCancelled
            ? gt`Stopped`
            : gt`Replied`;

  const cleanTopic = cleanTimelinePreviewText(topicPreview, 130);
  const cleanReply = cleanTimelinePreviewText(replyPreview, 130);
  const cleanAction = cleanTimelinePreviewText(currentAction, 110);
  const formattedTime = timestampIso
    ? formatDayAwareTimestamp(timestampIso, timestampFormat, undefined, undefined, m)
    : null;

  const secondaryLine = isLive
    ? cleanAction
      ? stepCount > 0
        ? gt`${{ action: cleanAction }} · ${{ count: stepCount }} steps`
        : cleanAction
      : stepCount > 0
        ? gt`Working · ${{ count: stepCount }} steps`
        : null
    : cleanReply
      ? gt`Reply: ${{ text: cleanReply }}`
      : stepCount > 0
        ? gt`Completed in ${{ count: stepCount }} steps`
        : null;

  return (
    <div data-testid={testId} data-exchange-status={status} className="my-1 flex justify-center">
      <button
        type="button"
        disabled={!canOpen || !onOpen}
        data-task-title={tooltipTitle}
        aria-label={gt`Open conversation between ${{ left: initiator.name }} and ${{ right: responder.name }}`}
        onClick={() => {
          if (canOpen && onOpen) onOpen();
        }}
        className={cn(
          "group flex w-full flex-col gap-1 rounded-xl border px-3.5 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          isFailed
            ? "border-destructive/30 bg-destructive/[0.04] hover:border-destructive/45 hover:bg-destructive/[0.07]"
            : isLive
              ? "border-primary/25 bg-card/75 hover:border-primary/40 hover:bg-accent/45"
              : "border-border/55 bg-card/55 hover:border-border hover:bg-accent/40",
          canOpen && onOpen ? "cursor-pointer" : "cursor-default",
        )}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {status === "replied" ? (
              <>
                <ParticipantBadge participant={responder} />
                <span className="shrink-0 text-muted-foreground">{gt`replied to`}</span>
                <ParticipantBadge participant={initiator} />
              </>
            ) : (
              <>
                <ParticipantBadge participant={initiator} />
                <span className="shrink-0 text-muted-foreground">{gt`messaged`}</span>
                <ParticipantBadge participant={responder} working={isLive} />
              </>
            )}
            {exchangeCount > 1 ? (
              <span className="shrink-0 rounded-full bg-muted/80 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                {gt`${{ count: exchangeCount }} turns`}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
            <span
              className={cn(
                "inline-flex items-center gap-1 font-medium",
                isLive
                  ? "text-primary"
                  : isWaiting
                    ? "text-warning"
                    : isFailed
                      ? "text-destructive"
                      : "text-muted-foreground",
              )}
            >
              {isLive ? (
                <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-primary" />
              ) : isWaiting ? (
                <span aria-hidden className="size-1.5 rounded-full bg-warning" />
              ) : isFailed ? (
                <span aria-hidden className="size-1.5 rounded-full bg-destructive" />
              ) : null}
              <span>{statusLabel}</span>
            </span>
            {formattedTime ? (
              <>
                <span aria-hidden className="text-muted-foreground/45">
                  ·
                </span>
                <span className="tabular-nums text-muted-foreground/75">{formattedTime}</span>
              </>
            ) : null}
          </div>
        </div>

        {cleanTopic ? (
          <div className="truncate text-xs leading-snug text-foreground/85">{cleanTopic}</div>
        ) : null}

        {secondaryLine ? (
          <div className="truncate text-[11.5px] leading-snug text-muted-foreground">
            {secondaryLine}
          </div>
        ) : null}
      </button>
    </div>
  );
}
