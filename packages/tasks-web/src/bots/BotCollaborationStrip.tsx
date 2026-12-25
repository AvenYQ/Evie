import { useMemo } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import type { ExperimentalWebThreadAccessoryProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { useQuietThreadProjection } from "../../../../apps/web/src/state/entities.ts";
import { useBotCollaborations, type BotCollaborationItem } from "./botCollaborations.ts";
import { BotConversationOverlay } from "./BotConversationOverlay.tsx";
import {
  closeBotConversation,
  openBotConversation,
  useActiveBotConversation,
} from "./botConversationStore.ts";
import { useBots } from "./botData.tsx";
import {
  BotTimelineExchangeCard,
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
    <div
      data-testid="bot-collaboration-timeline-fallback"
      className="flex flex-col gap-1.5 py-1"
    >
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
        const reply =
          item.pendingTaskBrief?.blockedReason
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

/**
 * Mounted in `ChatView` via `TASKS_WEB_FEATURE.chatSubheader`.
 * Only hosts the in-place `BotConversationOverlay` when open — NEVER renders a pinned top strip
 * above the scrollable timeline.
 */
export function BotCollaborationStrip({
  environmentId,
  threadId,
}: ExperimentalWebThreadAccessoryProps) {
  const activeConversation = useActiveBotConversation(environmentId, threadId);
  if (activeConversation === null) return null;
  return (
    <BotConversationOverlay conversation={activeConversation} onClose={closeBotConversation} />
  );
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
  const activeConversation = useActiveBotConversation(environmentId, bot.threadId);
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId),
    [environmentId, bot.threadId],
  );
  const thread = useQuietThreadProjection(threadRef);
  const turnItems = thread?.projection.turnItems ?? [];
  const isEmptyChat = turnItems.length === 0;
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

  if (unmatchedItems.length === 0) return null;

  return (
    <BotCollaborationStripView
      currentBot={bot}
      items={unmatchedItems}
      isEmptyMainChat={isEmptyMainChat}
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
  );
}
