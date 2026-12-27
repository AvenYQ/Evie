import { useCallback, useEffect, useMemo, useState } from "react";
import * as DateTime from "effect/DateTime";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { sameTaskStatus, type Bot, type TaskAgentRun } from "@t3tools/tasks-contracts/v1";
import { mSource, msg, useMessages } from "gt-react";
import type { MessageResolver } from "../../../../apps/web/src/i18n/messages.ts";
import { useQuietThreadProjection } from "../../../../apps/web/src/state/entities.ts";
import { readTasksWebAccess, readTasksWebClient } from "../environmentApi.ts";
import { useBots } from "./botData.tsx";
import type { PendingBotTaskBrief } from "./botConversationStore.ts";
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
  readonly pendingTaskBrief?: PendingBotTaskBrief | null | undefined;
  readonly allowedOriginThreadIds?: ReadonlyArray<ThreadId> | null | undefined;
  readonly exchangeCount: number;
  readonly updatedAt: string;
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
  if (lower === "needs you" || lower === "waiting") return "waiting";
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
  if (lower === "needs review") return "waiting";
  if (sameTaskStatus(status, "In Progress")) return "live";
  return "queued";
}

/**
 * Resolves a genuine start-refusal reason for an unstarted delegated task.
 * Only an active `notStartedTask` recorded against `task.id` counts as a refusal; ordinary
 * `task.output` notes on `Queued` / `To Do` tasks must never mark the card as `failed`.
 */
export function resolveUnstartedBlockedReason(
  task: Pick<WorkbenchTaskItem, "id" | "latestRun">,
  assigneeBot: Pick<Bot, "notStartedTask"> | null | undefined,
): string | null {
  if ((task.latestRun?.threadId ?? null) !== null) return null;
  if (assigneeBot?.notStartedTask?.taskId !== task.id) return null;
  return assigneeBot.notStartedTask.reason.trim() || null;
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
  pendingTaskBrief?: PendingBotTaskBrief | null | undefined;
  allowedOriginThreadIds?: ReadonlyArray<ThreadId> | null | undefined;
  exchangeCount: number;
  updatedAt: string;
}

function mergeUniqueThreadIds(
  ...lists: ReadonlyArray<ReadonlyArray<ThreadId> | null | undefined>
): ReadonlyArray<ThreadId> | undefined {
  const seen = new Set<ThreadId>();
  const merged: ThreadId[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const id of list) {
      if (!seen.has(id)) {
        seen.add(id);
        merged.push(id);
      }
    }
  }
  return merged.length > 0 ? merged : undefined;
}

/**
 * Pure aggregator uniting every inter-bot conversation channel for a Bot chat:
 * delegated Bot task runs, direct `t3_thread_send`/`t3_thread_read`, `@Bot` mentions,
 * incoming messages from peer Bots, and app-owned subagents.
 */
export function buildBotCollaborations(
  input: {
    readonly currentBot: Bot;
    readonly bots: ReadonlyArray<Bot>;
    readonly tasks: ReadonlyArray<WorkbenchTaskItem>;
    readonly runs: ReadonlyArray<TaskAgentRun>;
    readonly projection: Pick<ThreadStructure, "turnItems" | "subagents"> | null;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<BotCollaborationItem> {
  const botsByAgentId = new Map<string, Bot>();
  const botsByThreadId = new Map<string, Bot>();
  for (const entry of input.bots) {
    botsByAgentId.set(entry.agent.id, entry);
    botsByThreadId.set(entry.threadId, entry);
  }
  botsByAgentId.set(input.currentBot.agent.id, input.currentBot);
  botsByThreadId.set(input.currentBot.threadId, input.currentBot);

  const runThreadToBot = new Map<string, Bot>();
  const runThreadsByAgentId = new Map<string, ThreadId[]>();
  const registerBotRunThread = (botEntry: Bot, runThreadId: ThreadId) => {
    runThreadToBot.set(runThreadId, botEntry);
    const existing = runThreadsByAgentId.get(botEntry.agent.id);
    if (existing) {
      if (!existing.includes(runThreadId)) existing.push(runThreadId);
    } else {
      runThreadsByAgentId.set(botEntry.agent.id, [runThreadId]);
    }
  };
  for (const botEntry of botsByAgentId.values()) {
    if (botEntry.latestTaskRun?.threadId) {
      registerBotRunThread(botEntry, botEntry.latestTaskRun.threadId);
    }
  }
  for (const run of input.runs) {
    const matched = botsByAgentId.get(run.agentId);
    if (matched) registerBotRunThread(matched, run.threadId);
  }

  const byKey = new Map<string, MutableEntry>();

  const upsert = (candidate: Omit<MutableEntry, "exchangeCount">) => {
    const prev = byKey.get(candidate.key);
    if (!prev) {
      const normalizedOrigins = mergeUniqueThreadIds(candidate.allowedOriginThreadIds);
      byKey.set(candidate.key, {
        ...candidate,
        ...(normalizedOrigins !== undefined ? { allowedOriginThreadIds: normalizedOrigins } : {}),
        exchangeCount: 1,
      });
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
    if (prev.targetThreadId !== null) {
      prev.pendingTaskBrief = null;
    } else if (candidate.pendingTaskBrief && (newer || !prev.pendingTaskBrief)) {
      prev.pendingTaskBrief = candidate.pendingTaskBrief;
    }
    if (candidate.allowedOriginThreadIds || prev.allowedOriginThreadIds) {
      prev.allowedOriginThreadIds = mergeUniqueThreadIds(
        prev.allowedOriginThreadIds,
        candidate.allowedOriginThreadIds,
      );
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
      // Never fall back to peerBot.threadId for an unstarted task: doing so opens the peer's
      // permanent main chat under swapped Bot avatars.
      const targetThreadId = task.latestRun?.threadId ?? null;
      const blockedReason = resolveUnstartedBlockedReason(task, peerBot);
      const pendingTaskBrief: PendingBotTaskBrief | null =
        targetThreadId === null
          ? {
              taskId: task.id,
              title: task.title,
              description: task.description.trim() || null,
              statusLabel: task.status,
              blockedReason,
              updatedAt,
            }
          : null;
      const key = task.latestRun ? `thread:${task.latestRun.threadId}` : `task:${task.id}`;
      upsert({
        key,
        kind: "delegated_task",
        direction: "outgoing",
        status: blockedReason ? "failed" : status,
        peerBot,
        peerName: peerBot?.agent.name ?? "Bot",
        title: task.title,
        sentPreview: trimSnippet(task.description),
        replyPreview: trimSnippet(task.output),
        targetThreadId,
        peerChatThreadId: peerBot?.threadId ?? null,
        pendingTaskBrief,
        updatedAt,
      });
      continue;
    }

    // Room-dispatched tasks stay strictly scoped to their Bot Room and never appear in a Bot's 1:1 main chat.
    if (task.sourceRoomId) continue;

    // Incoming delegation: another Bot or chat dispatched this task to `currentBot`,
    // OR a live background run executing on a separate run thread so 1:1 Bot work is never a black box.
    const originThreadId = task.sourceThreadId ?? null;
    const isAssignedToCurrentBot =
      assignedBots.some((entry) => entry.agentId === input.currentBot.agent.id) ||
      task.latestRun?.agentId === input.currentBot.agent.id;
    const fromAnotherOrigin =
      originThreadId !== null && originThreadId !== input.currentBot.threadId;
    const isLiveBackgroundRun =
      task.latestRun !== undefined &&
      task.latestRun.completedAt === null &&
      task.latestRun.threadId !== input.currentBot.threadId;
    if (isAssignedToCurrentBot && (fromAnotherOrigin || isLiveBackgroundRun)) {
      const directOriginBot =
        originThreadId !== null
          ? (botsByThreadId.get(originThreadId) ?? runThreadToBot.get(originThreadId) ?? null)
          : null;
      const rootThreadId = task.rootThreadId ?? null;
      const rootOriginBot =
        directOriginBot === null && rootThreadId !== null && rootThreadId !== originThreadId
          ? (botsByThreadId.get(rootThreadId) ?? runThreadToBot.get(rootThreadId) ?? null)
          : null;
      const candidateOrigin = directOriginBot ?? rootOriginBot;
      const originBot =
        candidateOrigin !== null && candidateOrigin.agent.id !== input.currentBot.agent.id
          ? candidateOrigin
          : null;
      // Never fall back to originBot.threadId or originThreadId for an unstarted task: doing so
      // opens the PM's permanent main chat with the user inside the receiver Bot's overlay!
      const targetThreadId = task.latestRun?.threadId ?? null;
      const blockedReason = resolveUnstartedBlockedReason(task, input.currentBot);
      const pendingTaskBrief: PendingBotTaskBrief | null =
        targetThreadId === null
          ? {
              taskId: task.id,
              title: task.title,
              description: task.description.trim() || null,
              statusLabel: task.status,
              blockedReason,
              updatedAt,
            }
          : null;
      const key = task.latestRun ? `thread:${task.latestRun.threadId}` : `task:${task.id}`;
      upsert({
        key,
        kind: "delegated_task",
        direction: "incoming",
        status: blockedReason ? "failed" : status,
        peerBot: originBot,
        peerName: originBot?.agent.name ?? task.sourceRoomTitle ?? resolve(msg("Background task")),
        title: task.title,
        sentPreview: trimSnippet(task.description),
        replyPreview: trimSnippet(task.output),
        targetThreadId,
        peerChatThreadId: originBot?.threadId ?? originThreadId,
        pendingTaskBrief,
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
        if (peerBot === null || peerBot.agent.id === input.currentBot.agent.id) continue;
        upsert({
          key: `incoming-direct:${peerBot.agent.id}`,
          kind: "direct_message",
          direction: "incoming",
          status: "done",
          peerBot,
          peerName: peerBot.agent.name,
          title: peerBot.agent.config.role || peerBot.agent.name,
          sentPreview: null,
          replyPreview: trimSnippet(item.text),
          targetThreadId: input.currentBot.threadId,
          peerChatThreadId: peerBot.threadId,
          allowedOriginThreadIds: mergeUniqueThreadIds(
            [peerBot.threadId, senderThreadId],
            runThreadsByAgentId.get(peerBot.agent.id),
          ),
          updatedAt: isoOf(item.updatedAt ?? item.startedAt ?? item.completedAt),
        });
      }
    }

    // 3. Delegated subagent conversations with an inspectable child thread
    for (const subagent of input.projection.subagents) {
      if (subagent.childThreadId === null) continue;
      const peerBot =
        (subagent.bot ? (botsByAgentId.get(subagent.bot.agentId) ?? null) : null) ??
        botsByThreadId.get(subagent.childThreadId) ??
        null;
      const fallbackSubagentTitle =
        subagent.title?.trim() || subagent.bot?.name || resolve(msg("Subagent"));
      upsert({
        key: `thread:${subagent.childThreadId}`,
        kind: "subagent",
        direction: "outgoing",
        status: subagentStatusToCollaborationStatus(subagent.status),
        peerBot,
        peerName: peerBot?.agent.name ?? subagent.bot?.name ?? fallbackSubagentTitle,
        title: fallbackSubagentTitle,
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

const EMPTY_TASKS: ReadonlyArray<WorkbenchTaskItem> = [];
const EMPTY_RUNS: ReadonlyArray<TaskAgentRun> = [];

interface CachedBotTasksSnapshot {
  readonly tasks: ReadonlyArray<WorkbenchTaskItem>;
  readonly runs: ReadonlyArray<TaskAgentRun>;
  readonly peerLookupRuns: ReadonlyArray<TaskAgentRun>;
}

const botTasksSnapshotCache = new Map<string, CachedBotTasksSnapshot>();
const MAX_BOT_TASKS_SNAPSHOT_CACHE = 48;

function writeBotTasksSnapshotCache(key: string, value: CachedBotTasksSnapshot) {
  if (
    botTasksSnapshotCache.size >= MAX_BOT_TASKS_SNAPSHOT_CACHE &&
    !botTasksSnapshotCache.has(key)
  ) {
    const oldest = botTasksSnapshotCache.keys().next().value;
    if (oldest !== undefined) botTasksSnapshotCache.delete(oldest);
  }
  botTasksSnapshotCache.set(key, value);
}

/** Loads tasks & related agent runs for a Bot and stays in sync with live task events. */
export function useBotTasksSnapshot(
  environmentId: EnvironmentId,
  bot: Bot,
  options?: { readonly enabled?: boolean },
): {
  readonly tasks: ReadonlyArray<WorkbenchTaskItem>;
  readonly runs: ReadonlyArray<TaskAgentRun>;
  readonly peerLookupRuns: ReadonlyArray<TaskAgentRun>;
  readonly loading: boolean;
  readonly reload: () => Promise<void>;
} {
  const enabled = options?.enabled ?? true;
  const canReadTasks = enabled && readTasksWebAccess(environmentId).canReadTasks;
  const client = readTasksWebClient(environmentId);
  const cacheKey = `${environmentId}:${bot.agent.id}:${bot.threadId}`;
  const cached = enabled ? botTasksSnapshotCache.get(cacheKey) : undefined;
  const [snapshotState, setSnapshotState] = useState<{
    readonly key: string;
    readonly tasks: ReadonlyArray<WorkbenchTaskItem>;
    readonly runs: ReadonlyArray<TaskAgentRun>;
    readonly peerLookupRuns: ReadonlyArray<TaskAgentRun>;
    readonly loaded: boolean;
  }>(() => ({
    key: cacheKey,
    tasks: cached?.tasks ?? EMPTY_TASKS,
    runs: cached?.runs ?? EMPTY_RUNS,
    peerLookupRuns: cached?.peerLookupRuns ?? EMPTY_RUNS,
    loaded: cached !== undefined,
  }));

  const fetchSnapshot = useCallback(async () => {
    if (!canReadTasks)
      return {
        runs: EMPTY_RUNS,
        peerLookupRuns: EMPTY_RUNS,
        tasks: EMPTY_TASKS,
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
    const lookupRunsById = new Map<string, TaskAgentRun>();
    for (const run of ownRunsRes.runs) {
      mergedRunsById.set(run.id, run);
      lookupRunsById.set(run.id, run);
    }
    for (const run of recentRunsRes.runs) {
      if (!lookupRunsById.has(run.id)) {
        lookupRunsById.set(run.id, run);
      }
      if (taskIds.has(run.taskId) && !mergedRunsById.has(run.id)) {
        mergedRunsById.set(run.id, run);
      }
    }
    const relatedRuns = [...mergedRunsById.values()].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
    const peerLookupRuns = [...lookupRunsById.values()].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
    const snapshot: CachedBotTasksSnapshot = {
      runs: relatedRuns,
      peerLookupRuns,
      tasks: mergeBotWorkbenchTasks({
        threadTasks: threadRes.tasks,
        taggedTasks: taggedRes.tasks,
        runs: relatedRuns,
      }),
    };
    writeBotTasksSnapshotCache(cacheKey, snapshot);
    return snapshot;
  }, [cacheKey, canReadTasks, client, bot.agent.id, bot.threadId]);

  const reload = useCallback(async () => {
    const next = await fetchSnapshot();
    setSnapshotState({
      key: cacheKey,
      tasks: next.tasks,
      runs: next.runs,
      peerLookupRuns: next.peerLookupRuns,
      loaded: true,
    });
  }, [cacheKey, fetchSnapshot]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads tasks/runs and subscribes to live task changes for this bot
  useEffect(() => {
    if (!canReadTasks) return;
    let active = true;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      void fetchSnapshot().then((next) => {
        if (!active) return;
        setSnapshotState({
          key: cacheKey,
          tasks: next.tasks,
          runs: next.runs,
          peerLookupRuns: next.peerLookupRuns,
          loaded: true,
        });
      });
    };
    sync();
    const unsubscribe = client.tasks.subscribe((event) => {
      if (!active) return;
      // Ignore read-receipt-only `markThreadsSeen` events (taskIds=[], listChanged=false).
      if (
        event.kind === "changed" &&
        (event.listChanged || (event.runsChanged && event.taskIds.length > 0))
      ) {
        if (debounceTimer !== null) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          if (active) sync();
        }, 250);
      }
    });
    return () => {
      active = false;
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [cacheKey, canReadTasks, client, fetchSnapshot]);

  const activeTasks =
    snapshotState.key === cacheKey ? snapshotState.tasks : (cached?.tasks ?? EMPTY_TASKS);
  const activeRuns =
    snapshotState.key === cacheKey ? snapshotState.runs : (cached?.runs ?? EMPTY_RUNS);
  const activePeerLookupRuns =
    snapshotState.key === cacheKey
      ? snapshotState.peerLookupRuns
      : (cached?.peerLookupRuns ?? EMPTY_RUNS);
  const loaded = snapshotState.key === cacheKey ? snapshotState.loaded : cached !== undefined;

  return {
    tasks: activeTasks,
    runs: activeRuns,
    peerLookupRuns: activePeerLookupRuns,
    loading: canReadTasks && !loaded,
    reload,
  };
}

/** Reactive inter-bot collaboration list for a Bot's chat header or cockpit. */
export function useBotCollaborations(
  environmentId: EnvironmentId,
  bot: Bot,
  provided?: {
    readonly bots?: ReadonlyArray<Bot>;
    readonly tasks?: ReadonlyArray<WorkbenchTaskItem>;
    readonly runs?: ReadonlyArray<TaskAgentRun>;
    readonly enabled?: boolean;
  },
): {
  readonly items: ReadonlyArray<BotCollaborationItem>;
  readonly activeCount: number;
  readonly isEmptyMainChat: boolean;
} {
  const enabled = provided?.enabled ?? true;
  const resolve = useMessages();
  const { bots: liveBots } = useBots(environmentId);
  const needsTasks = enabled && (provided?.tasks === undefined || provided?.runs === undefined);
  const fallbackSnapshot = useBotTasksSnapshot(environmentId, bot, { enabled: needsTasks });
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId),
    [environmentId, bot.threadId],
  );
  const thread = useQuietThreadProjection(threadRef);

  const bots = provided?.bots ?? liveBots;
  const tasks = needsTasks ? fallbackSnapshot.tasks : (provided?.tasks ?? EMPTY_TASKS);
  const runs = needsTasks ? fallbackSnapshot.peerLookupRuns : (provided?.runs ?? EMPTY_RUNS);

  const items = useMemo(
    () =>
      enabled
        ? buildBotCollaborations(
            {
              currentBot: bot,
              bots,
              tasks,
              runs,
              projection: thread?.projection ?? null,
            },
            resolve,
          )
        : [],
    [bot, bots, enabled, tasks, runs, thread, resolve],
  );
  const activeCount = useMemo(
    () => items.filter((item) => item.status === "live" || item.status === "waiting").length,
    [items],
  );

  return {
    items,
    activeCount,
    isEmptyMainChat: (thread?.projection.turnItems.length ?? 0) === 0,
  };
}
