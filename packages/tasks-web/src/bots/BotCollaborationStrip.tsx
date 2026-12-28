import { useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { ArrowUpRightIcon, ChevronRightIcon, CornerDownRightIcon } from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotSubagentRunSummary } from "@t3tools/tasks-contracts/v1";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { useClientSettings } from "../../../../apps/web/src/hooks/useSettings.ts";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import type { ExperimentalWebThreadAccessoryProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import {
  useQuietThreadProjection,
  useQuietThreadShell,
} from "../../../../apps/web/src/state/entities.ts";
import { useEnvironmentThread } from "../../../../apps/web/src/state/threads.ts";
import { formatDayAwareTimestamp } from "../../../../apps/web/src/timestampFormat.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import { BotChatStageHeader } from "./BotChatStageHeader.tsx";
import { useBotCollaborations, type BotCollaborationItem } from "./botCollaborations.ts";
import { BotConversationOverlay } from "./BotConversationOverlay.tsx";
import {
  closeBotConversation,
  openBotConversation,
  useActiveBotConversation,
} from "./botConversationStore.ts";
import { useBots } from "./botData.tsx";
import {
  deriveBotSubagentLiveActivity,
  EMPTY_BOT_SUBAGENT_ACTIVITY,
  type BotSubagentLiveActivity,
} from "./botSubagentActivity.ts";
import {
  isBotSubagentRunActive,
  resolveBotSubagentRunTitle,
  useBotSubagentRuns,
  visibleFooterBotSubagentRuns,
} from "./botSubagentRuns.ts";
import {
  BotTimelineExchangeCard,
  cleanTimelinePreviewText,
  type BotTimelineExchangeStatus,
} from "./BotTimelineExchangeCard.tsx";

function collaborationStatusToCardStatus(
  status: BotCollaborationItem["status"],
): BotTimelineExchangeStatus {
  switch (status) {
    case "live":
      return "live";
    case "waiting":
      return "waiting";
    case "queued":
      return "queued";
    case "failed":
      return "failed";
    case "done":
      return "replied";
  }
}

/**
 * Pure presentational list of chronological Bot-to-Bot timeline cards (used inside the timeline
 * footer / empty state for unmatched incoming tasks and by browser tests).
 * Never renders a pinned banner above the chat timeline.
 */
export function BotCollaborationStripView({
  currentBot,
  items,
  isEmptyMainChat,
  timestampFormat = "24-hour",
  onOpenItem,
}: {
  readonly currentBot?: Bot | null | undefined;
  readonly items: ReadonlyArray<BotCollaborationItem>;
  readonly isEmptyMainChat: boolean;
  readonly timestampFormat?: TimestampFormat | undefined;
  readonly onOpenItem: (item: BotCollaborationItem) => void;
}) {
  const gt = useGT();
  const incomingItems = items.filter((item) => item.direction === "incoming");
  const activeOrBlockedIncoming = incomingItems.filter(
    (item) =>
      item.status === "live" ||
      item.status === "waiting" ||
      item.status === "queued" ||
      (item.status === "failed" && Boolean(item.pendingTaskBrief)),
  );
  const visibleItems =
    activeOrBlockedIncoming.length > 0
      ? activeOrBlockedIncoming
      : isEmptyMainChat
        ? incomingItems.slice(0, 3)
        : [];
  if (visibleItems.length === 0) return null;

  const responder = {
    bot: currentBot ?? null,
    name: currentBot?.agent.name ?? gt`Bot`,
  };

  return (
    <div data-testid="bot-collaboration-timeline-fallback" className="flex flex-col gap-1.5 py-1">
      {visibleItems.map((item) => {
        const canOpen = item.targetThreadId !== null || Boolean(item.pendingTaskBrief);
        const initiator = {
          bot: item.peerBot,
          name: item.peerName,
        };
        const topic =
          item.title && item.title !== item.peerName
            ? item.title
            : (item.sentPreview ?? item.title);
        const reply = item.pendingTaskBrief?.blockedReason
          ? item.pendingTaskBrief.blockedReason.includes(
              "task's project is not one of its projects",
            )
            ? gt`Not started: this task's project isn't in the bot's allowed projects.`
            : gt`Not started: ${{ reason: item.pendingTaskBrief.blockedReason }}`
          : item.replyPreview;

        return (
          <BotTimelineExchangeCard
            key={item.key}
            testId="bot-collaboration-open-live"
            initiator={initiator}
            responder={responder}
            status={collaborationStatusToCardStatus(item.status)}
            topicPreview={topic}
            replyPreview={reply}
            exchangeCount={item.exchangeCount}
            timestampIso={item.updatedAt || null}
            timestampFormat={timestampFormat}
            canOpen={canOpen}
            tooltipTitle={item.title}
            onOpen={canOpen ? () => onOpenItem(item) : undefined}
          />
        );
      })}
    </div>
  );
}

export interface BotSubagentLiveCardProps {
  readonly currentBot: Bot;
  readonly run: BotSubagentRunSummary;
  readonly liveActivity?: BotSubagentLiveActivity | undefined;
  readonly attention?: "approval" | "input" | null | undefined;
  readonly timestampFormat?: TimestampFormat | undefined;
  readonly onOpenChildThread: (childThreadId: ThreadId) => void;
  readonly onOpenOriginThread?: ((originThreadId: ThreadId) => void) | undefined;
}

function BotSubagentLiveCardView({
  currentBot,
  run,
  liveActivity = EMPTY_BOT_SUBAGENT_ACTIVITY,
  attention = null,
  timestampFormat = "24-hour",
  onOpenChildThread,
  onOpenOriginThread,
}: BotSubagentLiveCardProps) {
  const gt = useGT();
  const m = useMessages();

  const isRunning = isBotSubagentRunActive(run.status);
  const isWaiting = isRunning && attention !== null;
  const isFailed = !isRunning && run.status === "failed";
  const isStopped = !isRunning && (run.status === "interrupted" || run.status === "cancelled");

  const statusLabel = isWaiting
    ? attention === "approval"
      ? gt`Needs approval`
      : gt`Needs input`
    : isRunning
      ? gt`In progress`
      : isFailed
        ? gt`Failed`
        : isStopped
          ? gt`Stopped`
          : gt`Completed`;

  const taskTitle = resolveBotSubagentRunTitle(run, currentBot.agent.name, gt`Cross-thread task`);
  const cleanTitle = cleanTimelinePreviewText(taskTitle, 130) ?? taskTitle;
  const originLabel = run.originTitle?.trim()
    ? gt`From ${{ name: run.originTitle.trim() }}`
    : gt`From another chat`;
  const showProjectTag =
    Boolean(run.projectTitle?.trim()) && run.projectTitle!.trim() !== run.originTitle?.trim();

  const cleanAction = cleanTimelinePreviewText(liveActivity.currentAction, 110);
  const cleanPrompt = cleanTimelinePreviewText(run.promptPreview, 130);
  const cleanResult = cleanTimelinePreviewText(
    run.resultPreview ?? (isRunning ? liveActivity.latestAssistantText : null),
    130,
  );
  const secondaryLine = isRunning
    ? cleanAction
      ? liveActivity.stepCount > 0
        ? gt`${{ action: cleanAction }} · ${{ count: liveActivity.stepCount }} steps`
        : cleanAction
      : liveActivity.stepCount > 0
        ? gt`Working · ${{ count: liveActivity.stepCount }} steps`
        : cleanPrompt && cleanPrompt !== cleanTitle
          ? cleanPrompt
          : null
    : cleanResult
      ? gt`Reply: ${{ text: cleanResult }}`
      : null;

  const timestampIso = run.completedAt ?? run.startedAt;
  const formattedTime = timestampIso
    ? formatDayAwareTimestamp(timestampIso, timestampFormat, undefined, undefined, m)
    : null;
  const canOpenOrigin = !run.originDeleted && onOpenOriginThread !== undefined;

  return (
    <div
      data-testid="bot-subagent-live-card"
      data-subagent-status={run.status}
      className="my-1 flex justify-center"
    >
      <div
        className={cn(
          "group flex w-full items-stretch overflow-hidden rounded-xl border transition-colors",
          isFailed
            ? "border-destructive/30 bg-destructive/[0.04] hover:border-destructive/45"
            : isWaiting
              ? "border-amber-500/35 bg-amber-500/[0.04] hover:border-amber-500/50"
              : isRunning
                ? "border-primary/25 bg-card/75 hover:border-primary/40"
                : "border-border/55 bg-card/55 hover:border-border",
        )}
      >
        <button
          type="button"
          data-testid="bot-subagent-open-child"
          aria-label={gt`Inspect execution in side panel`}
          onClick={() => onOpenChildThread(run.childThreadId)}
          className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 px-3.5 py-2.5 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <BotAvatar
                botId={currentBot.agent.id}
                appearance={currentBot.appearance}
                size={17}
                state={isWaiting ? "waiting" : isRunning ? "working" : "idle"}
                live={isRunning}
              />
              <CornerDownRightIcon
                aria-hidden
                className="size-3 shrink-0 text-muted-foreground/70"
              />
              <span className="truncate font-medium text-foreground/90">{originLabel}</span>
              {showProjectTag ? (
                <span className="hidden shrink-0 truncate rounded-full bg-muted/75 px-1.5 py-0.25 text-[10px] text-muted-foreground sm:inline-block sm:max-w-32">
                  {run.projectTitle}
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
              <span
                className={cn(
                  "inline-flex items-center gap-1 font-medium",
                  isWaiting
                    ? "text-amber-600 dark:text-amber-400"
                    : isRunning
                      ? "text-primary"
                      : isFailed
                        ? "text-destructive"
                        : "text-muted-foreground",
                )}
              >
                {isRunning ? (
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 rounded-full",
                      isWaiting ? "bg-amber-500" : "animate-pulse bg-primary",
                    )}
                  />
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
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 text-muted-foreground/55 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-foreground/75"
              />
            </div>
          </div>

          <div className="truncate text-xs leading-snug text-foreground/85">{cleanTitle}</div>

          {secondaryLine ? (
            <div className="truncate text-[11.5px] leading-snug text-muted-foreground">
              {secondaryLine}
            </div>
          ) : null}
        </button>

        {canOpenOrigin ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-testid="bot-subagent-open-origin"
                  aria-label={gt`Open origin chat`}
                  onClick={() => onOpenOriginThread(run.originThreadId)}
                  className="flex shrink-0 cursor-pointer items-center gap-1 border-s border-border/45 px-2.5 text-[11px] font-medium text-muted-foreground outline-none transition-colors hover:bg-accent/55 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="hidden sm:inline">{gt`Origin chat`}</span>
                  <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0" />
                </button>
              }
            />
            <TooltipPopup side="top">{gt`Open origin chat`}</TooltipPopup>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}

function BotSubagentLiveCardConnected({
  environmentId,
  currentBot,
  run,
  timestampFormat,
  onOpenChildThread,
  onOpenOriginThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly currentBot: Bot;
  readonly run: BotSubagentRunSummary;
  readonly timestampFormat: TimestampFormat;
  readonly onOpenChildThread: (childThreadId: ThreadId) => void;
  readonly onOpenOriginThread: (originThreadId: ThreadId) => void;
}) {
  const gt = useGT();
  const isRunning = isBotSubagentRunActive(run.status);
  const childThreadState = useEnvironmentThread(
    isRunning ? environmentId : null,
    isRunning ? run.childThreadId : null,
  );
  const childProjection = isRunning ? Option.getOrNull(childThreadState.data) : null;
  const childShell = useQuietThreadShell(
    isRunning ? scopeThreadRef(environmentId, run.childThreadId) : null,
  );
  const liveActivity = useMemo(
    () =>
      childProjection !== null
        ? deriveBotSubagentLiveActivity(childProjection, gt)
        : EMPTY_BOT_SUBAGENT_ACTIVITY,
    [childProjection, gt],
  );
  const attention = childShell?.hasPendingApprovals
    ? "approval"
    : childShell?.hasPendingUserInput
      ? "input"
      : null;

  return (
    <BotSubagentLiveCardView
      currentBot={currentBot}
      run={run}
      liveActivity={liveActivity}
      attention={attention}
      timestampFormat={timestampFormat}
      onOpenChildThread={onOpenChildThread}
      onOpenOriginThread={onOpenOriginThread}
    />
  );
}

/**
 * Pure presentational list of cross-thread `@Bot` / `bot_delegate` live task cards rendered in
 * the Bot main chat timeline footer (and directly testable in browser tests).
 */
export function BotSubagentLiveStripView({
  currentBot,
  runs,
  isEmptyMainChat,
  timestampFormat = "24-hour",
  onOpenChildThread,
  onOpenOriginThread,
}: {
  readonly currentBot: Bot;
  readonly runs: ReadonlyArray<BotSubagentRunSummary>;
  readonly isEmptyMainChat: boolean;
  readonly timestampFormat?: TimestampFormat | undefined;
  readonly onOpenChildThread: (childThreadId: ThreadId) => void;
  readonly onOpenOriginThread?: ((originThreadId: ThreadId) => void) | undefined;
}) {
  const visibleRuns = useMemo(
    () => visibleFooterBotSubagentRuns(runs, isEmptyMainChat),
    [isEmptyMainChat, runs],
  );
  if (visibleRuns.length === 0) return null;

  return (
    <div data-testid="bot-subagent-timeline-footer" className="flex flex-col gap-1.5 py-1">
      {visibleRuns.map((run) => (
        <BotSubagentLiveCardView
          key={run.childThreadId}
          currentBot={currentBot}
          run={run}
          timestampFormat={timestampFormat}
          onOpenChildThread={onOpenChildThread}
          onOpenOriginThread={onOpenOriginThread}
        />
      ))}
    </div>
  );
}

/**
 * Mounted in `ChatView` via `TASKS_WEB_FEATURE.chatSubheader`.
 * On Bot chats, renders the integrated Muse-style Bot avatar & status stage directly above
 * the timeline (or hosts the in-place `BotConversationOverlay` when inspecting a peer dialogue).
 * On ordinary threads, renders nothing.
 */
export function BotCollaborationStrip({
  environmentId,
  threadId,
}: ExperimentalWebThreadAccessoryProps) {
  const activeConversation = useActiveBotConversation(environmentId, threadId);
  if (activeConversation !== null) {
    return (
      <BotConversationOverlay conversation={activeConversation} onClose={closeBotConversation} />
    );
  }
  return <BotChatStageHeader environmentId={environmentId} threadId={threadId} />;
}

/**
 * In-timeline footer fallback mounted via `TASKS_WEB_FEATURE.timelineFooter`.
 * Renders active/unstarted incoming tasks not yet persisted as timeline notifications.
 */
export function BotTimelineLiveFooter({
  environmentId,
  threadId,
}: ExperimentalWebThreadAccessoryProps) {
  const { bots, loaded, enabled } = useBots(environmentId);
  const bot = useMemo(
    () =>
      enabled && loaded
        ? (bots.find((candidate) => candidate.threadId === threadId) ?? null)
        : null,
    [bots, enabled, loaded, threadId],
  );
  if (bot === null) return null;
  return <BotTimelineLiveFooterConnected environmentId={environmentId} bot={bot} bots={bots} />;
}

function BotTimelineLiveFooterConnected({
  environmentId,
  bot,
  bots,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const openThread = useRightPanelStore((state) => state.openThread);
  const activeConversation = useActiveBotConversation(environmentId, bot.threadId);
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId),
    [environmentId, bot.threadId],
  );
  const thread = useQuietThreadProjection(threadRef);
  const turnItems = thread?.projection.turnItems ?? [];
  const isEmptyChat = turnItems.length === 0;
  const hasActiveSubagent = (bot.activeSubagentThreadIds?.length ?? 0) > 0;
  const hasLiveAssignedRun =
    (bot.activeTaskRunThreadIds?.length ?? 0) > 0 ||
    (bot.latestTaskRun !== null &&
      bot.latestTaskRun !== undefined &&
      bot.latestTaskRun.completedAt === null);
  const hasNotStartedTask = bot.notStartedTask !== null && bot.notStartedTask !== undefined;

  // Skip the 4-RPC snapshot on idle non-empty chats unless there is an active or blocked task.
  const shouldFetch =
    activeConversation === null && (isEmptyChat || hasLiveAssignedRun || hasNotStartedTask);
  const { items, isEmptyMainChat } = useBotCollaborations(environmentId, bot, {
    bots,
    enabled: shouldFetch,
  });

  const shouldFetchSubagents =
    activeConversation === null && (isEmptyChat || hasActiveSubagent || hasLiveAssignedRun);
  const { runs: subagentRuns } = useBotSubagentRuns(environmentId, bot, {
    enabled: shouldFetchSubagents,
  });
  const visibleSubagentRuns = useMemo(
    () => visibleFooterBotSubagentRuns(subagentRuns, isEmptyChat),
    [isEmptyChat, subagentRuns],
  );

  // Deduplicate incoming delegated tasks that are already persisted on this Bot's timeline
  // via `task_agent_run` incoming notifications.
  const unmatchedItems = useMemo(() => {
    if (items.length === 0) return items;
    const timelineIncomingThreads = new Set<ThreadId>();
    const timelineIncomingTaskIds = new Set<string>();
    for (const item of turnItems) {
      if (item.type !== "notification" || item.source.kind !== "task_agent_run") continue;
      if (item.source.direction !== "incoming") continue;
      if (item.source.childThreadId) timelineIncomingThreads.add(item.source.childThreadId);
      for (const task of item.source.tasks) {
        timelineIncomingTaskIds.add(task.id);
      }
    }
    return items.filter((item) => {
      if (item.direction !== "incoming") return false;
      // Direct messages are already rendered on the timeline as `peer-exchange` cards.
      if (item.kind === "direct_message") return false;
      if (item.targetThreadId !== null && timelineIncomingThreads.has(item.targetThreadId)) {
        return false;
      }
      if (
        item.pendingTaskBrief?.taskId &&
        timelineIncomingTaskIds.has(item.pendingTaskBrief.taskId)
      ) {
        return false;
      }
      return true;
    });
  }, [items, turnItems]);

  if (unmatchedItems.length === 0 && visibleSubagentRuns.length === 0) return null;

  return (
    <>
      {visibleSubagentRuns.length > 0 ? (
        <div data-testid="bot-subagent-timeline-footer" className="flex flex-col gap-1.5 py-1">
          {visibleSubagentRuns.map((run) => (
            <BotSubagentLiveCardConnected
              key={run.childThreadId}
              environmentId={environmentId}
              currentBot={bot}
              run={run}
              timestampFormat={timestampFormat}
              onOpenChildThread={(childThreadId) => openThread(threadRef, childThreadId)}
              onOpenOriginThread={(originThreadId) => {
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: { environmentId, threadId: originThreadId },
                });
              }}
            />
          ))}
        </div>
      ) : null}

      {unmatchedItems.length > 0 ? (
        <BotCollaborationStripView
          currentBot={bot}
          items={unmatchedItems}
          isEmptyMainChat={isEmptyMainChat}
          timestampFormat={timestampFormat}
          onOpenItem={(item) => {
            if (item.targetThreadId === null && !item.pendingTaskBrief) return;
            openBotConversation({
              environmentId,
              hostThreadId: bot.threadId,
              targetThreadId: item.targetThreadId,
              currentBot: bot,
              peerBot: item.peerBot,
              peerName: item.peerName,
              direction: item.direction,
              pendingTaskBrief: item.pendingTaskBrief,
              allowedOriginThreadIds: item.allowedOriginThreadIds,
            });
          }}
        />
      ) : null}
    </>
  );
}
