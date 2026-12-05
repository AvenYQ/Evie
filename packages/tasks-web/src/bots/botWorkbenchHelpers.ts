import { sameTaskStatus, type Task, type TaskAgentRun } from "@t3tools/tasks-contracts/v1";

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

export function visibleTaskTags(tags: ReadonlyArray<string>, botAgentId: string): string[] {
  const ownTag = `bot:${botAgentId}`;
  return tags.filter((tag) => tag !== ownTag);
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
