import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  sameTaskStatus,
  type Bot,
  type Task,
  type TaskAgentRun,
} from "@t3tools/tasks-contracts/v1";

export type WorkbenchTaskFilter = "open" | "all" | "done";
export type WorkbenchFileCategory = "all" | "docs" | "data" | "code";

export interface WorkbenchTaskItem {
  readonly id: Task["id"];
  readonly title: string;
  readonly description: string;
  readonly output: string | null;
  readonly status: string;
  readonly tags: ReadonlyArray<string>;
  readonly audience: Task["audience"];
  readonly sourceThreadId?: ThreadId | null | undefined;
  readonly rootThreadId?: ThreadId | null | undefined;
  readonly sourceRoomId?: string | null | undefined;
  readonly sourceRoomTitle?: string | null | undefined;
  readonly updatedAt: string;
  readonly latestRun?: TaskAgentRun | undefined;
}

const TERMINAL_TASK_STATUSES = new Set(["done", "cancelled"]);

export function isTaskCompletedStatus(status: string): boolean {
  return TERMINAL_TASK_STATUSES.has(status.trim().toLowerCase());
}

/**
 * Merges thread-originated tasks and bot-tagged tasks without duplicates,
 * attaching each task's most recent agent run if available.
 */
export function mergeBotWorkbenchTasks(input: {
  readonly threadTasks: ReadonlyArray<{
    readonly id: Task["id"];
    readonly title: string;
    readonly description?: string | undefined;
    readonly output?: string | null | undefined;
    readonly status: string;
    readonly tags: ReadonlyArray<string>;
    readonly audience: Task["audience"];
    readonly sourceThreadId?: ThreadId | null | undefined;
    readonly rootThreadId?: ThreadId | null | undefined;
    readonly updatedAt: string;
  }>;
  readonly taggedTasks: ReadonlyArray<Task>;
  readonly runs: ReadonlyArray<TaskAgentRun>;
}): ReadonlyArray<WorkbenchTaskItem> {
  const latestRunByTaskId = new Map<string, TaskAgentRun>();
  for (const run of input.runs) {
    const existing = latestRunByTaskId.get(run.taskId);
    if (!existing || run.startedAt > existing.startedAt) {
      latestRunByTaskId.set(run.taskId, run);
    }
  }

  const byId = new Map<string, WorkbenchTaskItem>();
  for (const task of input.taggedTasks) {
    byId.set(task.id, {
      id: task.id,
      title: task.title,
      description: task.description,
      output: task.output,
      status: task.status,
      tags: task.tags,
      audience: task.audience,
      sourceThreadId: task.sourceThreadId,
      rootThreadId: task.rootThreadId,
      sourceRoomId: (() => {
        const meta = task.metadata as Record<string, unknown> | null | undefined;
        const rawId = meta?.sourceRoomId;
        return typeof rawId === "string" && rawId.trim().length > 0 ? rawId.trim() : null;
      })(),
      sourceRoomTitle: (() => {
        const meta = task.metadata as Record<string, unknown> | null | undefined;
        const rawTitle = meta?.sourceRoomTitle;
        return typeof rawTitle === "string" && rawTitle.trim().length > 0 ? rawTitle.trim() : null;
      })(),
      updatedAt: task.updatedAt,
      latestRun: latestRunByTaskId.get(task.id),
    });
  }
  for (const task of input.threadTasks) {
    const prev = byId.get(task.id);
    byId.set(task.id, {
      id: task.id,
      title: task.title,
      description: task.description ?? prev?.description ?? "",
      output: task.output ?? prev?.output ?? null,
      status: task.status,
      tags: task.tags,
      audience: task.audience,
      sourceThreadId: task.sourceThreadId ?? prev?.sourceThreadId ?? null,
      rootThreadId: task.rootThreadId ?? prev?.rootThreadId ?? null,
      sourceRoomTitle: prev?.sourceRoomTitle ?? null,
      updatedAt: task.updatedAt,
      latestRun: latestRunByTaskId.get(task.id),
    });
  }

  return [...byId.values()].sort((a, b) => {
    const aDone = isTaskCompletedStatus(a.status) ? 1 : 0;
    const bDone = isTaskCompletedStatus(b.status) ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function filterBotWorkbenchTasks(
  tasks: ReadonlyArray<WorkbenchTaskItem>,
  filter: WorkbenchTaskFilter,
): ReadonlyArray<WorkbenchTaskItem> {
  if (filter === "all") return tasks;
  if (filter === "done") return tasks.filter((task) => isTaskCompletedStatus(task.status));
  return tasks.filter((task) => !isTaskCompletedStatus(task.status));
}

export interface TaskBotAssignee {
  readonly agentId: string;
  readonly bot: Bot | null;
}

function parseBotTagAgentId(tag: string): string | null {
  if (!tag.startsWith("bot:")) return null;
  const rest = tag.slice(4).trim();
  return rest.length > 0 ? rest : null;
}

/**
 * Separates internal `bot:<agentId>` routing tags from normal `#tags` and resolves each assigned
 * Bot against the environment's Bot catalog so UI displays real Bot names instead of raw UUID tags.
 */
export function splitTaskTagsAndBots(
  tags: ReadonlyArray<string>,
  botsByAgentId: ReadonlyMap<string, Bot>,
  latestRunAgentId?: string | null,
): {
  readonly assignedBots: ReadonlyArray<TaskBotAssignee>;
  readonly plainTags: ReadonlyArray<string>;
} {
  const assignedBots: TaskBotAssignee[] = [];
  const seenAgentIds = new Set<string>();
  const plainTags: string[] = [];

  const pushBot = (rawAgentId: string) => {
    const matched =
      botsByAgentId.get(rawAgentId) ??
      (rawAgentId.startsWith("bot:") ? undefined : botsByAgentId.get(`bot:${rawAgentId}`));
    const canonicalId = matched?.agent.id ?? rawAgentId;
    if (seenAgentIds.has(canonicalId)) return;
    seenAgentIds.add(canonicalId);
    assignedBots.push({ agentId: canonicalId, bot: matched ?? null });
  };

  for (const tag of tags) {
    const agentId = parseBotTagAgentId(tag);
    if (agentId !== null) {
      pushBot(agentId);
      continue;
    }
    plainTags.push(tag);
  }

  if (latestRunAgentId) {
    pushBot(latestRunAgentId);
  }

  return { assignedBots, plainTags };
}

export function nextToggledTaskStatus(currentStatus: string): "Done" | "To Do" {
  return sameTaskStatus(currentStatus, "Done") ? "To Do" : "Done";
}

const DOC_EXTENSIONS = new Set([".md", ".mdx", ".txt", ".pdf", ".doc", ".docx", ".rtf"]);
const DATA_EXTENSIONS = new Set([
  ".csv",
  ".tsv",
  ".xlsx",
  ".xls",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".sql",
]);
const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".swift",
  ".c",
  ".cpp",
  ".h",
  ".css",
  ".scss",
  ".html",
  ".sh",
]);

export function matchesFileCategory(path: string, category: WorkbenchFileCategory): boolean {
  if (category === "all") return true;
  const dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  const ext = path.slice(dot).toLowerCase();
  if (category === "docs") return DOC_EXTENSIONS.has(ext);
  if (category === "data") return DATA_EXTENSIONS.has(ext);
  return CODE_EXTENSIONS.has(ext);
}

export function splitFilePath(relativePath: string): {
  readonly name: string;
  readonly dir: string;
} {
  const slash = relativePath.lastIndexOf("/");
  if (slash < 0) return { name: relativePath, dir: "" };
  return {
    name: relativePath.slice(slash + 1),
    dir: relativePath.slice(0, slash),
  };
}
