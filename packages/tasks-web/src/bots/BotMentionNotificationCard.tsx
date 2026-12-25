import { Fragment, useEffect, useState } from "react";
import { useParams } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { TaskId, type Bot } from "@t3tools/tasks-contracts/v1";
import { useGT, useLocale } from "gt-react";
import { ArrowLeftRightIcon, BotIcon } from "lucide-react";

import type { ExperimentalWebNotificationCardProps } from "../../../../apps/web/src/product/WebFeature.ts";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { readTasksWebAccess, readTasksWebClient } from "../environmentApi.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import { openBotConversation, type BotConversationDirection } from "./botConversationStore.ts";
import { useBots } from "./botData.tsx";
import {
  BotTimelineExchangeCard,
  type BotTimelineExchangeStatus,
  type BotTimelineParticipant,
} from "./BotTimelineExchangeCard.tsx";

interface ResolvedTaskAgentInfo {
  readonly agentId: string | null;
  readonly threadId: ThreadId | null;
}

const resolvedTaskAgentCache = new Map<string, ResolvedTaskAgentInfo>();
const inFlightTaskAgentLookups = new Map<string, Promise<ResolvedTaskAgentInfo>>();
const MAX_TASK_AGENT_CACHE = 256;

function writeTaskAgentCache(key: string, info: ResolvedTaskAgentInfo) {
  if (resolvedTaskAgentCache.size >= MAX_TASK_AGENT_CACHE && !resolvedTaskAgentCache.has(key)) {
    const oldest = resolvedTaskAgentCache.keys().next().value;
    if (oldest !== undefined) resolvedTaskAgentCache.delete(oldest);
  }
  resolvedTaskAgentCache.set(key, info);
}

function extractAgentNameFromDetail(detail: string | undefined): string | null {
  if (!detail) return null;
  const match = /\bby agent "([^"]+)"/.exec(detail);
  return match?.[1]?.trim() || null;
}

const PEER_NAME_DELIMITER_RE = /^[:：\s·—-]/;

function matchIncomingBotByPeerName(
  bots: ReadonlyArray<Bot>,
  hostBot: Bot | null,
  peerName: string | undefined,
): Bot | null {
  const trimmed = peerName?.trim();
  if (!trimmed) return null;
  let bestMatch: Bot | null = null;
  for (const candidate of bots) {
    if (hostBot !== null && candidate.agent.id === hostBot.agent.id) continue;
    const name = candidate.agent.name.trim();
    if (!name) continue;
    if (trimmed === name) return candidate;
    if (
      trimmed.startsWith(name) &&
      PEER_NAME_DELIMITER_RE.test(trimmed.slice(name.length)) &&
      (bestMatch === null || name.length > bestMatch.agent.name.length)
    ) {
      bestMatch = candidate;
    }
  }
  return bestMatch;
}

function resolveTaskAgentInfoOnce(
  environmentId: EnvironmentId,
  taskId: string,
  childThreadId: ThreadId | undefined,
  cacheKey: string,
): Promise<ResolvedTaskAgentInfo> {
  const existing = inFlightTaskAgentLookups.get(cacheKey);
  if (existing !== undefined) return existing;

  const access = readTasksWebAccess(environmentId);
  const client = readTasksWebClient(environmentId);
  const promise = (async (): Promise<ResolvedTaskAgentInfo> => {
    try {
      if (access.canReadAgents) {
        const res = await client.agents
          .searchRuns({ taskId: TaskId.make(taskId), limit: 10 })
          .catch(() => ({ runs: [] }));
        const matchedRun =
          (childThreadId !== undefined
            ? res.runs.find((run) => run.threadId === childThreadId)
            : undefined) ?? res.runs[0];
        if (matchedRun !== undefined) {
          const info: ResolvedTaskAgentInfo = {
            agentId: matchedRun.agentId,
            threadId: matchedRun.threadId,
          };
          writeTaskAgentCache(cacheKey, info);
          return info;
        }
      }
      if (access.canReadTasks) {
        const task = await client.tasks.get({ id: TaskId.make(taskId) }).catch(() => null);
        const botTag = task?.tags.find((tag) => tag.startsWith("bot:"));
        if (botTag !== undefined) {
          const info: ResolvedTaskAgentInfo = {
            agentId: botTag.slice(4),
            threadId: childThreadId ?? null,
          };
          writeTaskAgentCache(cacheKey, info);
          return info;
        }
      }
      const empty: ResolvedTaskAgentInfo = { agentId: null, threadId: childThreadId ?? null };
      writeTaskAgentCache(cacheKey, empty);
      return empty;
    } finally {
      inFlightTaskAgentLookups.delete(cacheKey);
    }
  })();

  inFlightTaskAgentLookups.set(cacheKey, promise);
  return promise;
}

function useResolvedTaskAgentInfo(
  environmentId: EnvironmentId,
  taskId: string | undefined,
  childThreadId: ThreadId | undefined,
  skip: boolean,
): ResolvedTaskAgentInfo {
  const cacheKey = taskId ? `${environmentId}:${taskId}:${childThreadId ?? ""}` : null;
  const cached = !skip && cacheKey !== null ? resolvedTaskAgentCache.get(cacheKey) : undefined;
  const [resolved, setResolved] = useState<{
    readonly key: string | null;
    readonly info: ResolvedTaskAgentInfo;
  }>(() => ({
    key: cacheKey,
    info: cached ?? { agentId: null, threadId: childThreadId ?? null },
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves historical task_agent_run notifications to their executing Bot agent id and run thread once per task
  useEffect(() => {
    if (skip || !taskId || cacheKey === null) return;
    if (resolvedTaskAgentCache.has(cacheKey)) return;
    const access = readTasksWebAccess(environmentId);
    if (!access.canReadAgents && !access.canReadTasks) return;

    let active = true;
    void resolveTaskAgentInfoOnce(environmentId, taskId, childThreadId, cacheKey).then((info) => {
      if (!active) return;
      setResolved({ key: cacheKey, info });
    });
    return () => {
      active = false;
    };
  }, [cacheKey, childThreadId, environmentId, skip, taskId]);

  if (skip || cacheKey === null) {
    return { agentId: null, threadId: childThreadId ?? null };
  }
  if (resolved.key === cacheKey) return resolved.info;
  return cached ?? { agentId: null, threadId: childThreadId ?? null };
}

interface BotMentionNotificationSource {
  readonly kind: "bot_mention";
  readonly step: "sent" | "request" | "reply";
  readonly agentId: string;
  readonly name: string;
  readonly botThreadId: ThreadId;
}

interface TaskAgentRunNotificationSource {
  readonly kind: "task_agent_run";
  readonly tasks: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly status?: string | undefined;
  }>;
  readonly childThreadId?: ThreadId | undefined;
  readonly step?: "sent" | "reply" | undefined;
  readonly agentId?: string | undefined;
  readonly agentName?: string | undefined;
  readonly direction?: "outgoing" | "incoming" | undefined;
  readonly peerAgentId?: string | undefined;
  readonly peerName?: string | undefined;
  readonly peerThreadId?: ThreadId | undefined;
}

type NotificationItem = Extract<OrchestrationV2TurnItem, { type: "notification" }>;

function isBotMentionSource(source: unknown): source is BotMentionNotificationSource {
  return (
    typeof source === "object" &&
    source !== null &&
    "kind" in source &&
    (source as { readonly kind?: unknown }).kind === "bot_mention"
  );
}

function isTaskAgentRunSource(source: unknown): source is TaskAgentRunNotificationSource {
  return (
    typeof source === "object" &&
    source !== null &&
    "kind" in source &&
    (source as { readonly kind?: unknown }).kind === "task_agent_run"
  );
}

function isRunActiveOnBot(bot: Bot | null, runThreadId: ThreadId | null): boolean {
  if (bot === null || runThreadId === null) return false;
  if (bot.activeTaskRunThreadIds?.includes(runThreadId)) return true;
  return (
    bot.latestTaskRun !== null &&
    bot.latestTaskRun !== undefined &&
    bot.latestTaskRun.threadId === runThreadId &&
    bot.latestTaskRun.completedAt === null
  );
}

interface SentPeerEntry {
  readonly key: string;
  readonly bot: Bot | null;
  readonly name: string;
  readonly targetThreadId: ThreadId | null;
  readonly tooltip: string | undefined;
  readonly detail: string | undefined;
  readonly direction: BotConversationDirection;
}

function extractSentPeerEntry(
  notification: NotificationItem,
  bots: ReadonlyArray<Bot>,
): SentPeerEntry | null {
  const rawSource: unknown = notification.source;
  if (isBotMentionSource(rawSource) && rawSource.step === "sent") {
    const peerBot =
      bots.find(
        (candidate) =>
          candidate.agent.id === rawSource.agentId || candidate.threadId === rawSource.botThreadId,
      ) ?? null;
    return {
      key: `${notification.id}:${rawSource.botThreadId}`,
      bot: peerBot,
      name: peerBot?.agent.name ?? rawSource.name,
      targetThreadId: rawSource.botThreadId,
      tooltip: undefined,
      detail: notification.detail,
      direction: "outgoing",
    };
  }
  if (
    isTaskAgentRunSource(rawSource) &&
    rawSource.step === "sent" &&
    rawSource.direction !== "incoming"
  ) {
    const peerBot =
      bots.find(
        (candidate) =>
          (rawSource.agentId !== undefined && candidate.agent.id === rawSource.agentId) ||
          (rawSource.childThreadId !== undefined &&
            (candidate.threadId === rawSource.childThreadId ||
              candidate.latestTaskRun?.threadId === rawSource.childThreadId ||
              candidate.activeTaskRunThreadIds?.includes(rawSource.childThreadId))) ||
          (rawSource.agentName !== undefined && candidate.agent.name === rawSource.agentName),
      ) ?? null;
    const primaryTask = rawSource.tasks[0];
    const name =
      peerBot?.agent.name ?? rawSource.agentName ?? primaryTask?.title ?? notification.summary;
    return {
      key: `${notification.id}:${rawSource.childThreadId ?? rawSource.agentId ?? name}`,
      bot: peerBot,
      name,
      targetThreadId: rawSource.childThreadId ?? peerBot?.threadId ?? null,
      tooltip: primaryTask?.title,
      detail: notification.detail ?? primaryTask?.title,
      direction: "outgoing",
    };
  }
  return null;
}

function PeerChip({ bot, name }: { readonly bot: Bot | null; readonly name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground/85">
      {bot ? (
        <BotAvatar botId={bot.agent.id} appearance={bot.appearance} size={15} />
      ) : (
        <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * Multi-peer compact card when a Bot dispatches messages/tasks to 2+ peer Bots in parallel.
 */
function BotMultiSentCard({
  hostBot,
  entries,
  onOpenPeerConversation,
}: {
  readonly hostBot: Bot | null;
  readonly entries: ReadonlyArray<SentPeerEntry>;
  readonly onOpenPeerConversation: (
    targetThreadId: ThreadId,
    peerBot: Bot | null,
    peerName: string,
    direction: BotConversationDirection,
  ) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const deduped: SentPeerEntry[] = [];
  const seenKeys = new Set<string>();
  for (const entry of entries) {
    const dedupeKey = entry.targetThreadId ?? entry.bot?.agent.id ?? entry.name;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    deduped.push(entry);
  }
  if (deduped.length === 0) return null;

  const listParts = (() => {
    const placeholders = deduped.map((_, index) => String(index));
    try {
      return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).formatToParts(
        placeholders,
      );
    } catch {
      return placeholders.flatMap((value, index) => [
        ...(index > 0 ? [{ type: "literal" as const, value: ", " }] : []),
        { type: "element" as const, value },
      ]);
    }
  })();

  return (
    <div
      data-v2-item-type="notification"
      data-testid="bot-collaboration-whisper"
      className="my-1 flex justify-center"
    >
      <div className="flex w-full flex-wrap items-center gap-x-1.5 gap-y-1 rounded-xl border border-border/55 bg-card/55 px-3.5 py-2 text-xs text-muted-foreground">
        {hostBot ? (
          <>
            <PeerChip bot={hostBot} name={hostBot.agent.name} />
            <ArrowLeftRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/70" />
          </>
        ) : null}
        <span className="shrink-0">{gt`Messaged`}</span>
        {listParts.map((part, partIndex) => {
          if (part.type !== "element") {
            const trimmed = part.value.trim();
            const nextElementPart = listParts
              .slice(partIndex + 1)
              .find((candidate) => candidate.type === "element");
            const nextKey = nextElementPart ? deduped[Number(nextElementPart.value)]?.key : "end";
            return (
              <span
                key={`sep:${nextKey}:${trimmed || part.value}`}
                className="shrink-0 px-0.5 text-muted-foreground/75"
              >
                {trimmed || part.value}
              </span>
            );
          }
          const entry = deduped[Number(part.value)]!;
          const canOpen = entry.targetThreadId !== null;
          const button = (
            <button
              type="button"
              disabled={!canOpen}
              aria-label={gt`Open ${{ name: entry.name }}'s chat`}
              onClick={() => {
                if (entry.targetThreadId) {
                  onOpenPeerConversation(entry.targetThreadId, entry.bot, entry.name, "outgoing");
                }
              }}
              className={cn(
                "inline-flex max-w-full items-center gap-1 rounded-full border border-border/50 bg-background/70 px-2 py-0.5 text-xs text-foreground/90 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                canOpen
                  ? "cursor-pointer hover:border-border hover:bg-accent/65 hover:text-foreground"
                  : "cursor-default",
              )}
            >
              <PeerChip bot={entry.bot} name={entry.name} />
            </button>
          );
          return (
            <Fragment key={entry.key}>
              {entry.tooltip ? (
                <Tooltip>
                  <TooltipTrigger render={button} />
                  <TooltipPopup side="top" className="max-w-72">
                    {entry.tooltip}
                  </TooltipPopup>
                </Tooltip>
              ) : (
                button
              )}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Unified chronological timeline card for Bot-to-Bot notifications (`bot_mention` & `task_agent_run`,
 * both outgoing and incoming, including merged `[sent, reply]` pairs).
 */
export function BotMentionNotificationCard(
  props: ExperimentalWebNotificationCardProps & {
    readonly botsOverride?: ReadonlyArray<Bot> | undefined;
    readonly hostBotOverride?: Bot | null | undefined;
  },
) {
  const gt = useGT();
  const params = useParams({ strict: false }) as { readonly threadId?: string };
  const { notification, groupedNotifications, createdAt, timestampFormat } = props;
  const { bots: liveBots } = useBots(props.environmentId);
  const bots = props.botsOverride ?? liveBots;
  const hostBot =
    props.hostBotOverride !== undefined
      ? props.hostBotOverride
      : params.threadId !== undefined
        ? (bots.find((candidate) => candidate.threadId === params.threadId) ?? null)
        : null;

  const openPeerConversation = (
    targetThreadId: ThreadId,
    peerBot: Bot | null,
    peerName: string,
    direction: BotConversationDirection,
  ) => {
    if (hostBot !== null) {
      openBotConversation({
        environmentId: props.environmentId,
        hostThreadId: hostBot.threadId,
        targetThreadId,
        currentBot: hostBot,
        peerBot,
        peerName,
        direction,
      });
      return;
    }
    props.onOpenThread(targetThreadId);
  };

  const candidateGroup =
    groupedNotifications && groupedNotifications.length > 0 ? groupedNotifications : [notification];

  // Multi-peer parallel dispatch (e.g. "Messaged A and B"): render compact multi-peer card.
  const sentEntries = candidateGroup
    .map((item) => extractSentPeerEntry(item, bots))
    .filter((entry): entry is SentPeerEntry => entry !== null);
  const distinctSentKeys = new Set(
    sentEntries.map((entry) => entry.targetThreadId ?? entry.bot?.agent.id ?? entry.name),
  );
  if (
    candidateGroup.length > 1 &&
    sentEntries.length === candidateGroup.length &&
    distinctSentKeys.size > 1
  ) {
    return (
      <BotMultiSentCard
        hostBot={hostBot}
        entries={sentEntries}
        onOpenPeerConversation={openPeerConversation}
      />
    );
  }

  // Merged `[sent, reply]` pair for the same task run: pick the reply item as primary while
  // keeping the sent item's topic brief so the user sees BOTH what was asked and what was answered.
  const sentItem = candidateGroup.find((item) => {
    const src: unknown = item.source;
    return (isTaskAgentRunSource(src) || isBotMentionSource(src)) && src.step === "sent";
  });
  const replyItem = candidateGroup.find((item) => {
    const src: unknown = item.source;
    return (
      (isTaskAgentRunSource(src) && (src.step === "reply" || src.step === undefined)) ||
      (isBotMentionSource(src) && src.step === "reply")
    );
  });
  const primaryNotification = replyItem ?? candidateGroup.at(-1) ?? notification;
  const rawSource: unknown = primaryNotification.source;

  if (isBotMentionSource(rawSource)) {
    const source = rawSource;
    const peerBot =
      bots.find(
        (candidate) =>
          candidate.agent.id === source.agentId || candidate.threadId === source.botThreadId,
      ) ?? null;
    const peerName = peerBot?.agent.name ?? source.name;
    const status: BotTimelineExchangeStatus =
      source.step === "request"
        ? "waiting"
        : source.step === "sent"
          ? "live"
          : primaryNotification.outcome === "failed"
            ? "failed"
            : primaryNotification.outcome === "cancelled"
              ? "cancelled"
              : "replied";

    const initiator: BotTimelineParticipant = hostBot
      ? { bot: hostBot, name: hostBot.agent.name }
      : { bot: null, name: gt`Current chat` };
    const responder: BotTimelineParticipant = { bot: peerBot, name: peerName };
    const topicPreview =
      sentItem?.detail ?? (source.step === "sent" ? primaryNotification.detail : undefined);
    const replyPreview = source.step === "reply" ? primaryNotification.detail : undefined;

    return (
      <div data-v2-item-type="notification">
        <BotTimelineExchangeCard
          testId="bot-collaboration-whisper"
          initiator={initiator}
          responder={responder}
          status={status}
          topicPreview={topicPreview}
          replyPreview={replyPreview}
          timestampIso={createdAt}
          timestampFormat={timestampFormat}
          canOpen
          onOpen={() => openPeerConversation(source.botThreadId, peerBot, peerName, "outgoing")}
        />
      </div>
    );
  }

  if (isTaskAgentRunSource(rawSource)) {
    return (
      <TaskAgentRunExchangeCard
        environmentId={props.environmentId}
        hostBot={hostBot}
        source={rawSource}
        notification={primaryNotification}
        sentNotification={sentItem}
        createdAt={createdAt}
        timestampFormat={timestampFormat}
        bots={bots}
        onOpenPeerConversation={openPeerConversation}
      />
    );
  }

  return null;
}

function TaskAgentRunExchangeCard({
  environmentId,
  hostBot,
  source,
  notification,
  sentNotification,
  createdAt,
  timestampFormat,
  bots,
  onOpenPeerConversation,
}: {
  readonly environmentId: EnvironmentId;
  readonly hostBot: Bot | null;
  readonly source: TaskAgentRunNotificationSource;
  readonly notification: NotificationItem;
  readonly sentNotification?: NotificationItem | undefined;
  readonly createdAt: string;
  readonly timestampFormat: ExperimentalWebNotificationCardProps["timestampFormat"];
  readonly bots: ReadonlyArray<Bot>;
  readonly onOpenPeerConversation: (
    targetThreadId: ThreadId,
    peerBot: Bot | null,
    peerName: string,
    direction: BotConversationDirection,
  ) => void;
}) {
  const gt = useGT();
  const isIncoming = source.direction === "incoming";
  const primaryTask = source.tasks[0];
  const detailAgentName = extractAgentNameFromDetail(notification.detail);

  // Incoming: peer is the DISPATCHING Bot (`peerAgentId` / `peerThreadId` / `peerName`), never self.
  // Outgoing: peer is the EXECUTING Bot (`agentId` / `childThreadId` / `agentName`).
  const syncMatchedBot = isIncoming
    ? (bots.find(
        (candidate) =>
          (source.peerAgentId !== undefined && candidate.agent.id === source.peerAgentId) ||
          (source.peerThreadId !== undefined && candidate.threadId === source.peerThreadId),
      ) ?? matchIncomingBotByPeerName(bots, hostBot, source.peerName))
    : (bots.find(
        (candidate) =>
          (source.agentId !== undefined && candidate.agent.id === source.agentId) ||
          (source.childThreadId !== undefined &&
            (candidate.threadId === source.childThreadId ||
              candidate.latestTaskRun?.threadId === source.childThreadId ||
              candidate.activeTaskRunThreadIds?.includes(source.childThreadId))) ||
          (source.agentName !== undefined && candidate.agent.name === source.agentName) ||
          (detailAgentName !== null && candidate.agent.name === detailAgentName) ||
          (candidate.agent.name.length > 0 && notification.summary.includes(candidate.agent.name)),
      ) ?? null);

  const needsLookup =
    !isIncoming && (syncMatchedBot === null || source.childThreadId === undefined);
  const resolvedInfo = useResolvedTaskAgentInfo(
    environmentId,
    primaryTask?.id,
    source.childThreadId,
    !needsLookup,
  );
  const rawPeerBot =
    syncMatchedBot ??
    (!isIncoming && resolvedInfo.agentId !== null
      ? (bots.find((candidate) => candidate.agent.id === resolvedInfo.agentId) ?? null)
      : null);
  const peerBot =
    rawPeerBot !== null && hostBot !== null && rawPeerBot.agent.id === hostBot.agent.id
      ? null
      : rawPeerBot;

  const targetThreadId = source.childThreadId ?? resolvedInfo.threadId;
  const peerLabel = isIncoming
    ? (peerBot?.agent.name ?? source.peerName ?? gt`Background task`)
    : (peerBot?.agent.name ??
      source.agentName ??
      detailAgentName ??
      (source.tasks.length === 1 && primaryTask ? primaryTask.title : notification.summary));

  const initiator: BotTimelineParticipant = isIncoming
    ? { bot: peerBot, name: peerLabel }
    : hostBot
      ? { bot: hostBot, name: hostBot.agent.name }
      : { bot: null, name: gt`Current chat` };
  const responder: BotTimelineParticipant = isIncoming
    ? hostBot
      ? { bot: hostBot, name: hostBot.agent.name }
      : { bot: null, name: source.agentName ?? gt`Bot` }
    : { bot: peerBot, name: peerLabel };

  const executingBot = isIncoming ? hostBot : peerBot;
  const isSentOnly = source.step === "sent";
  const isRunningNow = isSentOnly && isRunActiveOnBot(executingBot, targetThreadId);

  const status: BotTimelineExchangeStatus = isSentOnly
    ? isRunningNow
      ? "live"
      : notification.outcome === "failed"
        ? "failed"
        : "replied"
    : notification.outcome === "failed"
      ? "failed"
      : notification.outcome === "cancelled"
        ? "cancelled"
        : "replied";

  const topicPreview =
    primaryTask?.title ||
    sentNotification?.detail ||
    (isSentOnly ? notification.detail : undefined);
  const replyPreview = !isSentOnly ? notification.detail : undefined;
  const canOpen = targetThreadId !== null;
  const taskTooltip = primaryTask
    ? source.tasks.length > 1
      ? source.tasks.map((task) => task.title).join(" / ")
      : primaryTask.title
    : undefined;

  return (
    <div data-v2-item-type="notification">
      <BotTimelineExchangeCard
        testId={isSentOnly ? "bot-collaboration-whisper" : "bot-task-handoff-whisper"}
        initiator={initiator}
        responder={responder}
        status={status}
        topicPreview={topicPreview}
        replyPreview={replyPreview}
        timestampIso={createdAt}
        timestampFormat={timestampFormat}
        canOpen={canOpen}
        tooltipTitle={taskTooltip}
        onOpen={
          canOpen
            ? () =>
                onOpenPeerConversation(
                  targetThreadId,
                  peerBot,
                  peerLabel,
                  isIncoming ? "incoming" : "outgoing",
                )
            : undefined
        }
      />
    </div>
  );
}
