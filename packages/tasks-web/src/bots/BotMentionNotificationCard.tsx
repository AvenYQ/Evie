import { useEffect, useState } from "react";
import { useParams } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { TaskId, type Bot } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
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
import { openBotConversation } from "./botConversationStore.ts";
import { useBots } from "./botData.tsx";

const resolvedTaskAgentCache = new Map<string, string | null>();
const inFlightTaskAgentLookups = new Map<string, Promise<string | null>>();
const MAX_TASK_AGENT_CACHE = 256;

function writeTaskAgentCache(key: string, agentId: string | null) {
  if (resolvedTaskAgentCache.size >= MAX_TASK_AGENT_CACHE && !resolvedTaskAgentCache.has(key)) {
    const oldest = resolvedTaskAgentCache.keys().next().value;
    if (oldest !== undefined) resolvedTaskAgentCache.delete(oldest);
  }
  resolvedTaskAgentCache.set(key, agentId);
}

function extractAgentNameFromDetail(detail: string | undefined): string | null {
  if (!detail) return null;
  const match = /\bby agent "([^"]+)"/.exec(detail);
  return match?.[1]?.trim() || null;
}

function resolveTaskAgentIdOnce(
  environmentId: EnvironmentId,
  taskId: string,
  childThreadId: ThreadId | undefined,
  cacheKey: string,
): Promise<string | null> {
  const existing = inFlightTaskAgentLookups.get(cacheKey);
  if (existing !== undefined) return existing;

  const access = readTasksWebAccess(environmentId);
  const client = readTasksWebClient(environmentId);
  const promise = (async (): Promise<string | null> => {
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
          writeTaskAgentCache(cacheKey, matchedRun.agentId);
          return matchedRun.agentId;
        }
      }
      if (access.canReadTasks) {
        const task = await client.tasks.get({ id: TaskId.make(taskId) }).catch(() => null);
        const botTag = task?.tags.find((tag) => tag.startsWith("bot:"));
        if (botTag !== undefined) {
          const agentId = botTag.slice(4);
          writeTaskAgentCache(cacheKey, agentId);
          return agentId;
        }
      }
      writeTaskAgentCache(cacheKey, null);
      return null;
    } finally {
      inFlightTaskAgentLookups.delete(cacheKey);
    }
  })();

  inFlightTaskAgentLookups.set(cacheKey, promise);
  return promise;
}

function useResolvedTaskAgentId(
  environmentId: EnvironmentId,
  taskId: string | undefined,
  childThreadId: ThreadId | undefined,
  skip: boolean,
): string | null {
  const cacheKey = taskId ? `${environmentId}:${taskId}:${childThreadId ?? ""}` : null;
  const cached = !skip && cacheKey !== null ? resolvedTaskAgentCache.get(cacheKey) : undefined;
  const [resolved, setResolved] = useState<{
    readonly key: string | null;
    readonly agentId: string | null;
  }>(() => ({ key: cacheKey, agentId: cached ?? null }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves historical task_agent_run notifications to their executing Bot agent id once per task
  useEffect(() => {
    if (skip || !taskId || cacheKey === null) return;
    if (resolvedTaskAgentCache.has(cacheKey)) return;
    const access = readTasksWebAccess(environmentId);
    if (!access.canReadAgents && !access.canReadTasks) return;

    let active = true;
    void resolveTaskAgentIdOnce(environmentId, taskId, childThreadId, cacheKey).then((agentId) => {
      if (!active) return;
      setResolved({ key: cacheKey, agentId });
    });
    return () => {
      active = false;
    };
  }, [cacheKey, childThreadId, environmentId, skip, taskId]);

  if (skip || cacheKey === null) return null;
  if (resolved.key === cacheKey && resolved.agentId !== null) return resolved.agentId;
  return cached ?? null;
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
}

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
 * Quiet GrokBot-style inline whisper in the chat timeline for Bot-to-Bot exchanges
 * (e.g. "已发消息给 [avatar 历局·徐光启]"); click to open the full conversation on demand.
 */
export function BotMentionNotificationCard(
  props: ExperimentalWebNotificationCardProps & {
    readonly botsOverride?: ReadonlyArray<Bot> | undefined;
  },
) {
  const gt = useGT();
  const params = useParams({ strict: false }) as { readonly threadId?: string };
  const { notification } = props;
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
  ) => {
    if (hostBot !== null) {
      openBotConversation({
        environmentId: props.environmentId,
        hostThreadId: hostBot.threadId,
        targetThreadId,
        currentBot: hostBot,
        peerBot,
        peerName,
      });
      return;
    }
    props.onOpenThread(targetThreadId);
  };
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
          onClick={() => openPeerConversation(source.botThreadId, peerBot, peerName)}
          className={cn(
            "inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring",
            failed
              ? "text-destructive/85 hover:text-destructive"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {source.step === "sent" ? (
            <>
              <span className="shrink-0">{gt`Messaged`}</span>
              <PeerChip bot={peerBot} name={peerName} />
            </>
          ) : needsAttention ? (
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
  ) => void;
}) {
  const gt = useGT();
  const failed = notification.outcome === "failed";
  const primaryTask = source.tasks[0];
  const detailAgentName = extractAgentNameFromDetail(notification.detail);
  const syncMatchedBot =
    bots.find(
      (candidate) =>
        (source.childThreadId !== undefined &&
          (candidate.threadId === source.childThreadId ||
            candidate.latestTaskRun?.threadId === source.childThreadId ||
            candidate.activeTaskRunThreadIds?.includes(source.childThreadId))) ||
        (detailAgentName !== null && candidate.agent.name === detailAgentName) ||
        (candidate.agent.name.length > 0 && notification.summary.includes(candidate.agent.name)),
    ) ?? null;
  const resolvedAgentId = useResolvedTaskAgentId(
    environmentId,
    primaryTask?.id,
    source.childThreadId,
    syncMatchedBot !== null,
  );
  const matchedBot =
    syncMatchedBot ??
    (resolvedAgentId !== null
      ? (bots.find((candidate) => candidate.agent.id === resolvedAgentId) ?? null)
      : null);
  const label =
    matchedBot !== null
      ? matchedBot.agent.name
      : detailAgentName !== null
        ? detailAgentName
        : source.tasks.length === 1 && primaryTask
          ? primaryTask.title
          : notification.summary;
  const canOpen = source.childThreadId !== undefined;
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
        if (source.childThreadId) onOpenPeerConversation(source.childThreadId, matchedBot, label);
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
