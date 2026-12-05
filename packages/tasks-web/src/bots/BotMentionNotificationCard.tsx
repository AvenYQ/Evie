import { Fragment, useEffect, useState } from "react";
import { useParams } from "@tanstack/react-router";
import type { EnvironmentId, OrchestrationV2TurnItem, ThreadId } from "@t3tools/contracts";
import { TaskId, type Bot } from "@t3tools/tasks-contracts/v1";
import { useGT, useLocale } from "gt-react";
import { BotIcon } from "lucide-react";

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

interface SentPeerEntry {
  readonly key: string;
  readonly bot: Bot | null;
  readonly name: string;
  readonly targetThreadId: ThreadId | null;
  readonly tooltip: string | undefined;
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
    };
  }
  if (isTaskAgentRunSource(rawSource) && rawSource.step === "sent") {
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
 * Grok-style single right-aligned inline whisper row for outgoing messages to one or more Bots:
 * e.g. "已发消息给 [avatar 历局·徐光启]" or "已发消息给 [avatar 吕秀才] 和 [avatar 燕小二]".
 */
function BotSentWhisperRow({
  entries,
  onOpenPeerConversation,
}: {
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
  // Deduplicate identical consecutive targets while preserving order.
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
      className="flex justify-end py-0.5"
    >
      <div className="inline-flex max-w-full flex-wrap items-center justify-end gap-x-1 gap-y-0.5 text-xs text-muted-foreground/85">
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
                "inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-xs text-foreground/85 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                canOpen
                  ? "cursor-pointer hover:bg-accent/55 hover:text-foreground"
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
 * Quiet GrokBot-style inline whisper in the chat timeline for Bot-to-Bot exchanges
 * (e.g. "已发消息给 [avatar 历局·徐光启]"); click to open the clean Bot-to-Bot chat record on demand.
 */
export function BotMentionNotificationCard(
  props: ExperimentalWebNotificationCardProps & {
    readonly botsOverride?: ReadonlyArray<Bot> | undefined;
  },
) {
  const gt = useGT();
  const params = useParams({ strict: false }) as { readonly threadId?: string };
  const { notification, groupedNotifications } = props;
  const { bots: liveBots } = useBots(props.environmentId);
  const bots = props.botsOverride ?? liveBots;
  const hostBot =
    params.threadId !== undefined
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

  // Handle grouped or single outgoing "sent" whispers ("已发消息给 [Bot A] 和 [Bot B]").
  const candidateGroup =
    groupedNotifications && groupedNotifications.length > 0 ? groupedNotifications : [notification];
  const sentEntries = candidateGroup
    .map((item) => extractSentPeerEntry(item, bots))
    .filter((entry): entry is SentPeerEntry => entry !== null);
  if (sentEntries.length === candidateGroup.length && sentEntries.length > 0) {
    return (
      <BotSentWhisperRow entries={sentEntries} onOpenPeerConversation={openPeerConversation} />
    );
  }

  const rawSource: unknown = notification.source;

  if (isBotMentionSource(rawSource)) {
    const source = rawSource;
    const peerBot =
      bots.find(
        (candidate) =>
          candidate.agent.id === source.agentId || candidate.threadId === source.botThreadId,
      ) ?? null;
    const peerName = peerBot?.agent.name ?? source.name;
    const failed = source.step === "reply" && notification.outcome === "failed";
    const needsAttention = source.step === "request";

    return (
      <div
        data-v2-item-type="notification"
        data-testid="bot-collaboration-whisper"
        className="flex justify-center py-0.5"
      >
        <button
          type="button"
          aria-label={gt`Open ${{ name: peerName }}'s chat`}
          onClick={() => openPeerConversation(source.botThreadId, peerBot, peerName, "outgoing")}
          className={cn(
            "inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring",
            failed
              ? "text-destructive/85 hover:text-destructive"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {needsAttention ? (
            <>
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
              <PeerChip bot={peerBot} name={peerName} />
              <span className="shrink-0">{gt`needs input`}</span>
            </>
          ) : failed ? (
            <>
              <PeerChip bot={peerBot} name={peerName} />
              <span className="shrink-0">{gt`blocked`}</span>
            </>
          ) : (
            <>
              <PeerChip bot={peerBot} name={peerName} />
              <span className="shrink-0">{gt`replied`}</span>
            </>
          )}
        </button>
      </div>
    );
  }

  if (isTaskAgentRunSource(rawSource)) {
    return (
      <TaskAgentRunWhisper
        environmentId={props.environmentId}
        source={rawSource}
        notification={notification}
        bots={bots}
        onOpenPeerConversation={openPeerConversation}
      />
    );
  }

  return null;
}

function TaskAgentRunWhisper({
  environmentId,
  source,
  notification,
  bots,
  onOpenPeerConversation,
}: {
  readonly environmentId: EnvironmentId;
  readonly source: TaskAgentRunNotificationSource;
  readonly notification: ExperimentalWebNotificationCardProps["notification"];
  readonly bots: ReadonlyArray<Bot>;
  readonly onOpenPeerConversation: (
    targetThreadId: ThreadId,
    peerBot: Bot | null,
    peerName: string,
    direction: BotConversationDirection,
  ) => void;
}) {
  const gt = useGT();
  const failed = notification.outcome === "failed";
  const primaryTask = source.tasks[0];
  const detailAgentName = extractAgentNameFromDetail(notification.detail);
  const syncMatchedBot =
    bots.find(
      (candidate) =>
        (source.agentId !== undefined && candidate.agent.id === source.agentId) ||
        (source.childThreadId !== undefined &&
          (candidate.threadId === source.childThreadId ||
            candidate.latestTaskRun?.threadId === source.childThreadId ||
            candidate.activeTaskRunThreadIds?.includes(source.childThreadId))) ||
        (source.agentName !== undefined && candidate.agent.name === source.agentName) ||
        (detailAgentName !== null && candidate.agent.name === detailAgentName) ||
        (candidate.agent.name.length > 0 && notification.summary.includes(candidate.agent.name)),
    ) ?? null;
  const needsLookup = syncMatchedBot === null || source.childThreadId === undefined;
  const resolvedInfo = useResolvedTaskAgentInfo(
    environmentId,
    primaryTask?.id,
    source.childThreadId,
    !needsLookup,
  );
  const matchedBot =
    syncMatchedBot ??
    (resolvedInfo.agentId !== null
      ? (bots.find((candidate) => candidate.agent.id === resolvedInfo.agentId) ?? null)
      : null);
  const targetThreadId = source.childThreadId ?? resolvedInfo.threadId;
  const label =
    matchedBot !== null
      ? matchedBot.agent.name
      : (source.agentName ??
        detailAgentName ??
        (source.tasks.length === 1 && primaryTask ? primaryTask.title : notification.summary));
  const canOpen = targetThreadId !== null;
  const taskTooltip =
    matchedBot !== null && primaryTask
      ? source.tasks.length > 1
        ? source.tasks.map((task) => task.title).join(" / ")
        : primaryTask.title
      : undefined;

  const button = (
    <button
      type="button"
      disabled={!canOpen}
      data-task-title={taskTooltip}
      aria-label={
        matchedBot !== null
          ? gt`Open ${{ name: matchedBot.agent.name }}'s chat`
          : gt`View bot conversation`
      }
      onClick={() => {
        if (targetThreadId) {
          onOpenPeerConversation(targetThreadId, matchedBot, label, "outgoing");
        }
      }}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        canOpen ? "cursor-pointer hover:bg-foreground/[0.05]" : "cursor-default",
        failed
          ? "text-destructive/85 hover:text-destructive"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <PeerChip bot={matchedBot} name={label} />
      <span className="shrink-0">{failed ? gt`blocked` : gt`replied`}</span>
    </button>
  );

  return (
    <div
      data-v2-item-type="notification"
      data-testid="bot-task-handoff-whisper"
      className="flex justify-center py-0.5"
    >
      {taskTooltip ? (
        <Tooltip>
          <TooltipTrigger render={button} />
          <TooltipPopup side="top" className="max-w-72">
            {taskTooltip}
          </TooltipPopup>
        </Tooltip>
      ) : (
        button
      )}
    </div>
  );
}
