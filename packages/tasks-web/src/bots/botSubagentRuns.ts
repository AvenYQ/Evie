import { useCallback, useEffect, useRef, useState } from "react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotSubagentRunSummary, TaskAgentRun } from "@t3tools/tasks-contracts/v1";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { stripDuplicateBotPrefix } from "./botSubagentActivity.ts";

const EMPTY_SUBAGENT_RUNS: ReadonlyArray<BotSubagentRunSummary> = [];
const MAX_BOT_SUBAGENT_RUNS_CACHE = 48;

const botSubagentRunsCache = new Map<string, ReadonlyArray<BotSubagentRunSummary>>();

function writeBotSubagentRunsCache(key: string, runs: ReadonlyArray<BotSubagentRunSummary>) {
  if (botSubagentRunsCache.size >= MAX_BOT_SUBAGENT_RUNS_CACHE && !botSubagentRunsCache.has(key)) {
    const oldest = botSubagentRunsCache.keys().next().value;
    if (oldest !== undefined) botSubagentRunsCache.delete(oldest);
  }
  botSubagentRunsCache.set(key, runs);
}

export function resetBotSubagentRunsCacheForTests(): void {
  botSubagentRunsCache.clear();
}

export function isBotSubagentRunActive(status: string): boolean {
  return status === "running" || status.startsWith("finalizing:");
}

export function sortBotSubagentRuns(
  runs: ReadonlyArray<BotSubagentRunSummary>,
): ReadonlyArray<BotSubagentRunSummary> {
  return [...runs].sort((a, b) => {
    const aActive = isBotSubagentRunActive(a.status) ? 1 : 0;
    const bActive = isBotSubagentRunActive(b.status) ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    const aTime = a.completedAt ?? a.startedAt;
    const bTime = b.completedAt ?? b.startedAt;
    const timeCmp = bTime.localeCompare(aTime);
    if (timeCmp !== 0) return timeCmp;
    const startCmp = b.startedAt.localeCompare(a.startedAt);
    if (startCmp !== 0) return startCmp;
    return b.childThreadId.localeCompare(a.childThreadId);
  });
}

/**
 * Selects which cross-thread subagent runs appear in the Bot main chat timeline footer:
 * - While any cross-thread subagent is actively running, show all active runs.
 * - Otherwise, only show up to 3 recent runs on an empty main chat so settled runs stay
 *   quiet on non-empty chats (they remain accessible in the right-side Cockpit).
 */
export function visibleFooterBotSubagentRuns(
  runs: ReadonlyArray<BotSubagentRunSummary>,
  isEmptyMainChat: boolean,
): ReadonlyArray<BotSubagentRunSummary> {
  if (runs.length === 0) return EMPTY_SUBAGENT_RUNS;
  const sorted = sortBotSubagentRuns(runs);
  const active = sorted.filter((run) => isBotSubagentRunActive(run.status));
  if (active.length > 0) return active;
  return isEmptyMainChat ? sorted.slice(0, 3) : EMPTY_SUBAGENT_RUNS;
}

/** Resolves a concise task title for a cross-thread subagent run without repeating the Bot's name. */
export function resolveBotSubagentRunTitle(
  run: Pick<BotSubagentRunSummary, "taskTitle" | "promptPreview">,
  botName: string,
  fallbackLabel: string,
): string {
  const rawTitle = run.taskTitle?.trim();
  if (rawTitle) {
    const stripped = stripDuplicateBotPrefix(rawTitle, botName);
    if (stripped.length > 0) return stripped;
  }
  const rawPrompt = run.promptPreview?.replace(/\s+/gu, " ").trim();
  if (rawPrompt) {
    const stripped = stripDuplicateBotPrefix(rawPrompt, botName);
    if (stripped.length > 0) return stripped;
  }
  return fallbackLabel;
}

export type UnifiedBotBackgroundRun =
  | {
      readonly kind: "task_run";
      readonly key: string;
      readonly threadId: ThreadId;
      readonly active: boolean;
      readonly sortTimestamp: string;
      readonly startedAt: string;
      readonly run: TaskAgentRun;
    }
  | {
      readonly kind: "subagent_run";
      readonly key: string;
      readonly threadId: ThreadId;
      readonly active: boolean;
      readonly sortTimestamp: string;
      readonly startedAt: string;
      readonly run: BotSubagentRunSummary;
    };

/**
 * Combines background `task_agent_runs` and cross-thread `bot_subagent_threads` into a single
 * chronological list with active runs pinned first.
 */
export function mergeBotBackgroundRuns(
  taskRuns: ReadonlyArray<TaskAgentRun>,
  subagentRuns: ReadonlyArray<BotSubagentRunSummary>,
): ReadonlyArray<UnifiedBotBackgroundRun> {
  const byThreadId = new Map<string, UnifiedBotBackgroundRun>();
  for (const run of taskRuns) {
    byThreadId.set(run.threadId, {
      kind: "task_run",
      key: `task-run:${run.id}`,
      threadId: run.threadId,
      active: run.completedAt === null,
      sortTimestamp: run.completedAt ?? run.startedAt,
      startedAt: run.startedAt,
      run,
    });
  }
  for (const run of subagentRuns) {
    byThreadId.set(run.childThreadId, {
      kind: "subagent_run",
      key: `subagent-run:${run.childThreadId}`,
      threadId: run.childThreadId,
      active: isBotSubagentRunActive(run.status),
      sortTimestamp: run.completedAt ?? run.startedAt,
      startedAt: run.startedAt,
      run,
    });
  }
  return [...byThreadId.values()].sort((a, b) => {
    const aActive = a.active ? 1 : 0;
    const bActive = b.active ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    const timeCmp = b.sortTimestamp.localeCompare(a.sortTimestamp);
    if (timeCmp !== 0) return timeCmp;
    return b.startedAt.localeCompare(a.startedAt);
  });
}

/**
 * Loads cross-thread `@Bot` / `bot_delegate` subagent runs for a Bot and keeps them in sync
 * with live Bot state change events. Degrades cleanly to `[]` on older servers.
 */
export function useBotSubagentRuns(
  environmentId: EnvironmentId,
  bot: Bot,
  options?: { readonly enabled?: boolean; readonly limit?: number },
): {
  readonly runs: ReadonlyArray<BotSubagentRunSummary>;
  readonly loading: boolean;
  readonly reload: () => Promise<void>;
} {
  const enabled = options?.enabled ?? true;
  const limit = options?.limit ?? 20;
  const access = useTasksWebAccess(environmentId);
  const canRead = enabled && access.canReadAgents;
  const canSubscribeTasks = enabled && access.canReadTasks;
  const client = readTasksWebClient(environmentId);
  const cacheKey = `${environmentId}:${bot.agent.id}:${String(limit)}`;
  const cached = enabled ? botSubagentRunsCache.get(cacheKey) : undefined;
  const [state, setState] = useState<{
    readonly key: string;
    readonly runs: ReadonlyArray<BotSubagentRunSummary>;
    readonly loaded: boolean;
  }>(() => ({
    key: cacheKey,
    runs: cached ?? EMPTY_SUBAGENT_RUNS,
    loaded: cached !== undefined,
  }));

  const botSignalKey = [
    (bot.activeSubagentThreadIds ?? []).join(","),
    bot.latestTaskRun?.threadId ?? "",
    bot.latestTaskRun?.status ?? "",
    bot.latestTaskRun?.completedAt ?? "",
  ].join("|");

  const fetchRuns = useCallback(async (): Promise<ReadonlyArray<BotSubagentRunSummary>> => {
    if (!canRead) return EMPTY_SUBAGENT_RUNS;
    const listSubagents = client.bots?.listSubagents;
    if (typeof listSubagents !== "function") return EMPTY_SUBAGENT_RUNS;
    try {
      const result = await listSubagents({ agentId: bot.agent.id, limit });
      const runs = sortBotSubagentRuns(result?.runs ?? EMPTY_SUBAGENT_RUNS);
      writeBotSubagentRunsCache(cacheKey, runs);
      return runs;
    } catch {
      return botSubagentRunsCache.get(cacheKey) ?? EMPTY_SUBAGENT_RUNS;
    }
  }, [bot.agent.id, cacheKey, canRead, client, limit]);

  const reload = useCallback(async () => {
    const next = await fetchRuns();
    setState({ key: cacheKey, runs: next, loaded: true });
  }, [cacheKey, fetchRuns]);

  const lastSignalRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches cross-thread subagent runs and subscribes to live bot state updates
  useEffect(() => {
    if (!canRead) return;
    let active = true;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      void fetchRuns().then((next) => {
        if (!active) return;
        setState({ key: cacheKey, runs: next, loaded: true });
      });
    };
    const signalChanged = lastSignalRef.current !== botSignalKey;
    lastSignalRef.current = botSignalKey;
    if (signalChanged || !botSubagentRunsCache.has(cacheKey)) {
      sync();
    }
    const unsubscribe = canSubscribeTasks
      ? client.tasks.subscribe((event) => {
          if (!active) return;
          if (event.kind === "sync" || (event.kind === "changed" && event.agentsChanged)) {
            if (debounceTimer !== null) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
              debounceTimer = null;
              if (active) sync();
            }, 150);
          }
        })
      : () => {};
    return () => {
      active = false;
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [botSignalKey, cacheKey, canRead, canSubscribeTasks, client, fetchRuns]);

  const runs = state.key === cacheKey ? state.runs : (cached ?? EMPTY_SUBAGENT_RUNS);
  const loaded = state.key === cacheKey ? state.loaded : cached !== undefined;
  return {
    runs,
    loading: canRead && !loaded,
    reload,
  };
}
