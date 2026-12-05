import { useCallback, useEffect, useMemo, useState } from "react";
import * as DateTime from "effect/DateTime";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { sameTaskStatus, type Bot, type TaskAgentRun } from "@t3tools/tasks-contracts/v1";
import { useQuietThreadProjection } from "../../../../apps/web/src/state/entities.ts";
import { readTasksWebAccess, readTasksWebClient } from "../environmentApi.ts";
import { useBots } from "./botData.tsx";
import {
  isTaskCompletedStatus,
  mergeBotWorkbenchTasks,
  splitTaskTagsAndBots,
  type WorkbenchTaskItem,
} from "./botWorkbenchHelpers.ts";

export type BotCollaborationKind = "delegated_task" | "direct_message" | "mention" | "subagent";

export type BotCollaborationStatus = "live" | "waiting" | "queued" | "done" | "failed";

export type BotCollaborationDirection = "outgoing" | "incoming";

export interface BotCollaborationItem {
  readonly key: string;
  readonly kind: BotCollaborationKind;
  readonly direction: BotCollaborationDirection;
  readonly status: BotCollaborationStatus;
  readonly peerBot: Bot | null;
  readonly peerName: string;
  readonly title: string;
  readonly sentPreview: string | null;
  readonly replyPreview: string | null;
  readonly targetThreadId: ThreadId | null;
  readonly peerChatThreadId: ThreadId | null;
  readonly exchangeCount: number;
  readonly updatedAt: string;
}

export interface BotCollaborationPeerSummary {
  readonly key: string;
  readonly peerBot: Bot | null;
  readonly peerName: string;
  readonly active: boolean;
}

const STATUS_PRIORITY: Readonly<Record<BotCollaborationStatus, number>> = {
  live: 5,
  waiting: 4,
  queued: 3,
  failed: 2,
  done: 1,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isoOf(value: string | DateTime.Utc | null | undefined): string {
  if (!value) return "";
  return typeof value === "string" ? value : DateTime.formatIso(value);
}

function trimSnippet(value: string | null | undefined, max = 180): string | null {
  if (!value) return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  if (normalized.length === 0) return null;
  return normalized.length > max ? `${normalized.slice(0, max - 1)}…` : normalized;
}

function extractToolArgs(input: unknown): Record<string, unknown> | null {
  if (!isRecord(input)) return null;
  return isRecord(input.args) ? input.args : input;
}

function taskStatusToCollaborationStatus(
  status: string,
  latestRun: TaskAgentRun | undefined,
): BotCollaborationStatus {
  if (latestRun && latestRun.completedAt === null) return "live";
  const lower = status.trim().toLowerCase();
  if (lower === "needs you" || lower === "needs review" || lower === "waiting") return "waiting";
  if (
    lower === "failed" ||
    lower === "blocked" ||
    latestRun?.status === "failed" ||
    latestRun?.status === "blocked" ||
    latestRun?.status === "interrupted"
  ) {
    return "failed";
  }
  if (isTaskCompletedStatus(status) || latestRun?.status === "completed") return "done";
  if (sameTaskStatus(status, "In Progress")) return "live";
  return "queued";
}

function subagentStatusToCollaborationStatus(status: string): BotCollaborationStatus {
  switch (status) {
    case "running":
    case "pending":
      return "live";
    case "waiting":
      return "waiting";
    case "failed":
    case "interrupted":
    case "cancelled":
      return "failed";
    default:
      return "done";
  }
}

interface MutableEntry {
  key: string;
  kind: BotCollaborationKind;
  direction: BotCollaborationDirection;
  status: BotCollaborationStatus;
  peerBot: Bot | null;
  peerName: string;
  title: string;
  sentPreview: string | null;
  replyPreview: string | null;
  targetThreadId: ThreadId | null;
  peerChatThreadId: ThreadId | null;
  exchangeCount: number;
  updatedAt: string;
}

/**
 * Pure aggregator uniting every inter-bot conversation channel for a Bot chat:
 * delegated Bot task runs, direct `t3_thread_send`/`t3_thread_read`, `@Bot` mentions,
 * incoming messages from peer Bots, and app-owned subagents.
 */
export function buildBotCollaborations(input: {
  readonly currentBot: Bot;
  readonly bots: ReadonlyArray<Bot>;
  readonly tasks: ReadonlyArray<WorkbenchTaskItem>;
  readonly runs: ReadonlyArray<TaskAgentRun>;
  readonly projection: Pick<ThreadStructure, "turnItems" | "subagents"> | null;
}): ReadonlyArray<BotCollaborationItem> {
  const botsByAgentId = new Map<string, Bot>();
  const botsByThreadId = new Map<string, Bot>();
  for (const entry of input.bots) {
    botsByAgentId.set(entry.agent.id, entry);
    botsByThreadId.set(entry.threadId, entry);
  }
  botsByAgentId.set(input.currentBot.agent.id, input.currentBot);
  botsByThreadId.set(input.currentBot.threadId, input.currentBot);

  const runThreadToBot = new Map<string, Bot>();
  for (const run of input.runs) {
    const matched = botsByAgentId.get(run.agentId);
    if (matched) runThreadToBot.set(run.threadId, matched);
  }

  const byKey = new Map<string, MutableEntry>();

  const upsert = (candidate: Omit<MutableEntry, "exchangeCount">) => {
    const prev = byKey.get(candidate.key);
    if (!prev) {
      byKey.set(candidate.key, { ...candidate, exchangeCount: 1 });
      return;
    }
    const newer = candidate.updatedAt >= prev.updatedAt;
    prev.exchangeCount += 1;
    if (STATUS_PRIORITY[candidate.status] > STATUS_PRIORITY[prev.status]) {
      prev.status = candidate.status;
    } else if (newer && prev.status !== "live" && candidate.status !== "queued") {
      prev.status = candidate.status;
    }
    if (candidate.peerBot && !prev.peerBot) {
      prev.peerBot = candidate.peerBot;
      prev.peerName = candidate.peerBot.agent.name;
    }
    if (candidate.targetThreadId && !prev.targetThreadId) {
      prev.targetThreadId = candidate.targetThreadId;
    }
    if (candidate.peerChatThreadId && !prev.peerChatThreadId) {
      prev.peerChatThreadId = candidate.peerChatThreadId;
    }
    if (newer) {
      prev.updatedAt = candidate.updatedAt;
      if (candidate.title) prev.title = candidate.title;
      if (candidate.sentPreview) prev.sentPreview = candidate.sentPreview;
      if (candidate.replyPreview) prev.replyPreview = candidate.replyPreview;
    } else {
      prev.sentPreview ??= candidate.sentPreview;
      prev.replyPreview ??= candidate.replyPreview;
    }
  };

  // 1. Delegated tasks & live runs: BOTH outgoing (delegated to another Bot) AND incoming
  //    (assigned to this Bot from another Bot or thread, so receiver Bots never look blank!).
  for (const task of input.tasks) {
    const { assignedBots } = splitTaskTagsAndBots(
      task.tags,
      botsByAgentId,
      task.latestRun?.agentId,
    );
    const externalAssignees = assignedBots.filter(
      (entry) => entry.agentId !== input.currentBot.agent.id,
    );
    const status = taskStatusToCollaborationStatus(task.status, task.latestRun);
    const updatedAt = task.latestRun?.completedAt ?? task.latestRun?.startedAt ?? task.updatedAt;

    if (externalAssignees.length > 0) {
      const primary = externalAssignees[0]!;
      const peerBot = primary.bot;
      const targetThreadId = task.latestRun?.threadId ?? peerBot?.threadId ?? null;
      const key = task.latestRun ? `thread:${task.latestRun.threadId}` : `task:${task.id}`;
      upsert({
        key,
        kind: "delegated_task",
        direction: "outgoing",
        status,
        peerBot,
        peerName: peerBot?.agent.name ?? "Bot",
        title: task.title,
        sentPreview: trimSnippet(task.description),
        replyPreview: trimSnippet(task.output),
        targetThreadId,
        peerChatThreadId: peerBot?.threadId ?? null,
        updatedAt,
      });
      continue;
    }

    // Incoming delegation: another Bot or chat dispatched this task to `currentBot`
    // (or a live standalone run with no source thread so the receiver Bot never looks empty).
    const originThreadId = task.sourceThreadId ?? null;
    const isAssignedToCurrentBot =
      assignedBots.some((entry) => entry.agentId === input.currentBot.agent.id) ||
      task.latestRun?.agentId === input.currentBot.agent.id;
    const fromAnotherOrigin =
      originThreadId !== null && originThreadId !== input.currentBot.threadId;
    const isLiveStandaloneRun =
      originThreadId === null &&
      task.latestRun !== undefined &&
      task.latestRun.completedAt === null;
    if (isAssignedToCurrentBot && (fromAnotherOrigin || isLiveStandaloneRun)) {
      const originBot =
        originThreadId !== null ? (botsByThreadId.get(originThreadId) ?? null) : null;
      const targetThreadId =
        task.latestRun?.threadId ?? originBot?.threadId ?? originThreadId ?? null;
      const key = task.latestRun ? `thread:${task.latestRun.threadId}` : `task:${task.id}`;
      upsert({
        key,
        kind: "delegated_task",
        direction: "incoming",
        status,
        peerBot: originBot,
        peerName: originBot?.agent.name ?? input.currentBot.agent.name,
        title: task.title,
        sentPreview: trimSnippet(task.description),
        replyPreview: trimSnippet(task.output),
        targetThreadId,
        peerChatThreadId: originBot?.threadId ?? originThreadId,
        updatedAt,
      });
    }
  }

  // 2. Active/recent projection items (bot_mention, t3_thread_send/read, incoming peer messages)
  if (input.projection) {
    const mentionReplySeen = new Set<string>();
    for (const item of input.projection.turnItems) {
      if (item.type === "notification" && item.source.kind === "bot_mention") {
        if (item.source.step === "reply") {
          mentionReplySeen.add(item.source.botThreadId);
        }
      }
    }

    for (const item of input.projection.turnItems) {
      if (item.type === "notification" && item.source.kind === "bot_mention") {
        const source = item.source;
        if (source.botThreadId === input.currentBot.threadId) continue;
        const peerBot =
          botsByAgentId.get(source.agentId) ?? botsByThreadId.get(source.botThreadId) ?? null;
        const updatedAt = isoOf(item.updatedAt ?? item.startedAt ?? item.completedAt);
        const status: BotCollaborationStatus =
          source.step === "request"
            ? "waiting"
            : source.step === "reply"
              ? item.outcome === "failed"
                ? "failed"
                : "done"
              : mentionReplySeen.has(source.botThreadId)
                ? "done"
                : "live";
        upsert({
          key: `thread:${source.botThreadId}`,
          kind: "mention",
          direction: "outgoing",
          status,
          peerBot,
          peerName: peerBot?.agent.name ?? source.name,
          title: item.summary,
          sentPreview: source.step === "sent" ? trimSnippet(item.detail) : null,
          replyPreview: source.step !== "sent" ? trimSnippet(item.detail) : null,
          targetThreadId: source.botThreadId,
          peerChatThreadId: peerBot?.threadId ?? source.botThreadId,
          updatedAt,
        });
        continue;
      }

      if (item.type === "dynamic_tool") {
        const toolId = resolveT3McpToolId(item.toolName);
        if (
          toolId !== "t3_thread_send" &&
          toolId !== "t3_thread_send_attachments" &&
          toolId !== "t3_thread_read"
        ) {
          continue;
        }
        const args = extractToolArgs(item.input);
        const rawThreadId = typeof args?.threadId === "string" ? args.threadId.trim() : "";
        if (!rawThreadId || rawThreadId === input.currentBot.threadId) continue;
        const targetThreadId = ThreadId.make(rawThreadId);
        const peerBot =
          botsByThreadId.get(targetThreadId) ?? runThreadToBot.get(targetThreadId) ?? null;
        if (peerBot === null) continue;
        const messageText =
          typeof args?.message === "string"
            ? args.message
            : typeof args?.text === "string"
              ? args.text
              : null;
        const status: BotCollaborationStatus =
          item.status === "running" || item.status === "pending" || item.status === "waiting"
            ? "live"
            : item.status === "failed"
              ? "failed"
              : "done";
        upsert({
          key: `thread:${targetThreadId}`,
          kind: "direct_message",
          direction: "outgoing",
          status,
          peerBot,
          peerName: peerBot.agent.name,
          title: peerBot.agent.config.role || peerBot.agent.name,
          sentPreview: trimSnippet(messageText),
          replyPreview: null,
          targetThreadId,
          peerChatThreadId: peerBot.threadId,
          updatedAt: isoOf(item.updatedAt ?? item.startedAt ?? item.completedAt),
        });
        continue;
      }

      if (item.type === "user_message" && item.senderThreadId !== undefined) {
        const senderThreadId = item.senderThreadId;
        if (senderThreadId === input.currentBot.threadId) continue;
        const peerBot =
          botsByThreadId.get(senderThreadId) ?? runThreadToBot.get(senderThreadId) ?? null;
        if (peerBot === null) continue;
        upsert({
          key: `thread:${senderThreadId}`,
          kind: "direct_message",
          direction: "incoming",
          status: "done",
          peerBot,
          peerName: peerBot.agent.name,
          title: peerBot.agent.config.role || peerBot.agent.name,
          sentPreview: null,
          replyPreview: trimSnippet(item.text),
          targetThreadId: senderThreadId,
          peerChatThreadId: peerBot.threadId,
          updatedAt: isoOf(item.updatedAt ?? item.startedAt ?? item.completedAt),
        });
      }
    }

    // 3. Delegated subagent conversations with an inspectable child thread
    for (const subagent of input.projection.subagents) {
      if (subagent.childThreadId === null) continue;
      const peerBot = botsByThreadId.get(subagent.childThreadId) ?? null;
      upsert({
        key: `thread:${subagent.childThreadId}`,
        kind: "subagent",
        direction: "outgoing",
        status: subagentStatusToCollaborationStatus(subagent.status),
        peerBot,
        peerName: peerBot?.agent.name ?? (subagent.title?.trim() || "Subagent"),
        title: subagent.title?.trim() || "Subagent",
        sentPreview: trimSnippet(subagent.prompt),
        replyPreview: trimSnippet(subagent.result ?? subagent.progress),
        targetThreadId: subagent.childThreadId,
        peerChatThreadId: peerBot?.threadId ?? null,
        updatedAt: isoOf(subagent.completedAt ?? subagent.updatedAt ?? subagent.startedAt),
      });
    }
  }

  return [...byKey.values()].sort((a, b) => {
    const aLive = a.status === "live" || a.status === "waiting" ? 1 : 0;
    const bLive = b.status === "live" || b.status === "waiting" ? 1 : 0;
    if (aLive !== bLive) return bLive - aLive;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

/** Extracts unique peer Bots for the compact overlapping avatar stack in the chat header. */
export function summarizeCollaborationPeers(
  items: ReadonlyArray<BotCollaborationItem>,
): ReadonlyArray<BotCollaborationPeerSummary> {
  const byPeer = new Map<string, BotCollaborationPeerSummary>();
  for (const item of items) {
    const key = item.peerBot?.agent.id ?? `name:${item.peerName}`;
    const active = item.status === "live" || item.status === "waiting";
    const existing = byPeer.get(key);
    if (!existing) {
      byPeer.set(key, { key, peerBot: item.peerBot, peerName: item.peerName, active });
    } else if (active && !existing.active) {
      byPeer.set(key, { ...existing, active: true });
    }
  }
  return [...byPeer.values()];
}

/** Shared live snapshot of a Bot's tasks + all related runs (including delegated peer Bot runs). */
export function useBotTasksSnapshot(environmentId: EnvironmentId, bot: Bot) {
  const canReadTasks = readTasksWebAccess(environmentId).canReadTasks;
  const client = readTasksWebClient(environmentId);
  const [tasks, setTasks] = useState<ReadonlyArray<WorkbenchTaskItem>>([]);
  const [runs, setRuns] = useState<ReadonlyArray<TaskAgentRun>>([]);
  const [loading, setLoading] = useState(canReadTasks);

  const fetchSnapshot = useCallback(async () => {
    if (!canReadTasks)
      return {
        runs: [] as ReadonlyArray<TaskAgentRun>,
        tasks: [] as ReadonlyArray<WorkbenchTaskItem>,
      };
    const [threadRes, taggedRes, ownRunsRes, recentRunsRes] = await Promise.all([
      client.tasks.threadTasks({ threadId: bot.threadId, limit: 50 }).catch(() => ({ tasks: [] })),
      client.tasks
        .search({ tags: [`bot:${bot.agent.id}`], archive: "active", limit: 50 })
        .catch(() => ({ tasks: [] })),
      client.agents.searchRuns({ agentId: bot.agent.id, limit: 15 }).catch(() => ({ runs: [] })),
      client.agents.searchRuns({ limit: 50 }).catch(() => ({ runs: [] })),
    ]);
    const taskIds = new Set<string>([
      ...threadRes.tasks.map((task) => task.id),
      ...taggedRes.tasks.map((task) => task.id),
    ]);
    const mergedRunsById = new Map<string, TaskAgentRun>();
    for (const run of ownRunsRes.runs) {
      mergedRunsById.set(run.id, run);
    }
    for (const run of recentRunsRes.runs) {
      if (taskIds.has(run.taskId) && !mergedRunsById.has(run.id)) {
        mergedRunsById.set(run.id, run);
      }
    }
    const relatedRuns = [...mergedRunsById.values()].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
    return {
      runs: relatedRuns,
      tasks: mergeBotWorkbenchTasks({
        threadTasks: threadRes.tasks,
        taggedTasks: taggedRes.tasks,
        runs: relatedRuns,
      }),
    };
  }, [canReadTasks, client, bot.agent.id, bot.threadId]);

  const reload = useCallback(async () => {
    const next = await fetchSnapshot();
    setRuns(next.runs);
    setTasks(next.tasks);
    setLoading(false);
  }, [fetchSnapshot]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads tasks/runs and subscribes to live task changes for this bot
  useEffect(() => {
    if (!canReadTasks) return;
    let active = true;
    const sync = () => {
      void fetchSnapshot().then((next) => {
        if (!active) return;
        setRuns(next.runs);
        setTasks(next.tasks);
        setLoading(false);
      });
    };
    sync();
    const unsubscribe = client.tasks.subscribe((event) => {
      if (!active) return;
      if (event.kind === "changed" && (event.listChanged || event.runsChanged)) {
        sync();
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [canReadTasks, client, fetchSnapshot]);

  return { tasks, runs, loading: canReadTasks && loading, reload };
}

/** Reactive inter-bot collaboration list for a Bot's chat header or cockpit. */
export function useBotCollaborations(
  environmentId: EnvironmentId,
  bot: Bot,
  provided?: {
    readonly bots?: ReadonlyArray<Bot>;
    readonly tasks?: ReadonlyArray<WorkbenchTaskItem>;
    readonly runs?: ReadonlyArray<TaskAgentRun>;
  },
): {
  readonly items: ReadonlyArray<BotCollaborationItem>;
  readonly peers: ReadonlyArray<BotCollaborationPeerSummary>;
  readonly activeCount: number;
  readonly isEmptyMainChat: boolean;
} {
  const { bots: liveBots } = useBots(environmentId);
  const needsTasks = provided?.tasks === undefined || provided?.runs === undefined;
  const fallbackSnapshot = useBotTasksSnapshot(environmentId, bot);
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId),
    [environmentId, bot.threadId],
  );
  const thread = useQuietThreadProjection(threadRef);

  const bots = provided?.bots ?? liveBots;
  const tasks = needsTasks ? fallbackSnapshot.tasks : provided.tasks!;
  const runs = needsTasks ? fallbackSnapshot.runs : provided.runs!;

  const items = useMemo(
    () =>
      buildBotCollaborations({
        currentBot: bot,
        bots,
        tasks,
        runs,
        projection: thread?.projection ?? null,
      }),
    [bot, bots, tasks, runs, thread],
  );
  const peers = useMemo(() => summarizeCollaborationPeers(items), [items]);
  const activeCount = useMemo(
    () => items.filter((item) => item.status === "live" || item.status === "waiting").length,
    [items],
  );

  return {
    items,
    peers,
    activeCount,
    isEmptyMainChat: (thread?.projection.turnItems.length ?? 0) === 0,
  };
}
