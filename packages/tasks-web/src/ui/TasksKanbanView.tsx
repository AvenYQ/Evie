import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ArrowLeftIcon, ArrowRightIcon, LayersIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { evieWorkspaceTasksRpc } from "../rpc/evieTasksRpc.ts";
import type { ScopedTaskRow } from "../state/index.ts";

const KANBAN_COLUMNS = [
  { id: "To Do", zh: "待办 (To Do)", en: "To Do" },
  { id: "In Progress", zh: "进行中 (In Progress)", en: "In Progress" },
  { id: "Review", zh: "待评审 (Review)", en: "Review" },
  { id: "Done", zh: "已完成 (Done)", en: "Done" },
] as const;

type KanbanColumnId = (typeof KANBAN_COLUMNS)[number]["id"];

export function mapTaskStatusToKanbanColumn(status: string): KanbanColumnId {
  const lower = status.trim().toLowerCase();
  if (lower === "done" || lower === "completed" || lower === "closed") return "Done";
  if (lower === "review" || lower === "in review" || lower === "waiting") return "Review";
  if (lower === "in progress" || lower === "doing" || lower === "running") return "In Progress";
  return "To Do";
}

export function TasksBoardModeSwitch(props: {
  readonly mode: "list" | "kanban";
  readonly onChange: (mode: "list" | "kanban") => void;
}) {
  const isZh = useIsZhLocale();
  return (
    <div className="inline-flex items-center rounded-md border border-border/70 bg-muted/40 p-0.5 text-xs">
      <button
        type="button"
        data-testid="tasks-view-mode-list"
        onClick={() => props.onChange("list")}
        className={`cursor-pointer rounded px-2 py-0.5 ${props.mode === "list" ? "bg-background font-medium text-foreground shadow-2xs" : "text-muted-foreground"}`}
      >
        {zhEn(isZh, "列表", "List")}
      </button>
      <button
        type="button"
        data-testid="tasks-view-mode-kanban"
        onClick={() => props.onChange("kanban")}
        className={`cursor-pointer rounded px-2 py-0.5 ${props.mode === "kanban" ? "bg-background font-medium text-foreground shadow-2xs" : "text-muted-foreground"}`}
      >
        {zhEn(isZh, "看板", "Kanban")}
      </button>
    </div>
  );
}

export function TasksKanbanView(props: {
  readonly tasks: ReadonlyArray<ScopedTaskRow>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly activeProjectId: ProjectId | null;
  readonly onSelectTask: (task: ScopedTaskRow) => void;
  readonly onMoveTaskStatus: (task: ScopedTaskRow, nextStatus: string) => void;
  readonly onOpenThread?: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onGathered?: () => void;
}) {
  const isZh = useIsZhLocale();
  const [gathering, setGathering] = useState(false);

  const grouped = new Map<KanbanColumnId, ScopedTaskRow[]>(
    KANBAN_COLUMNS.map((col) => [col.id, []]),
  );
  for (const task of props.tasks) {
    const col = mapTaskStatusToKanbanColumn(task.status);
    grouped.get(col)!.push(task);
  }

  const handleGather = async () => {
    if (!props.primaryEnvironmentId) return;
    setGathering(true);
    try {
      const res = await evieWorkspaceTasksRpc.gatherActiveThreads(props.primaryEnvironmentId, {
        ...(props.activeProjectId ? { projectId: props.activeProjectId } : {}),
        limit: 20,
      });
      toastManager.add({
        type: "success",
        title: zhEn(
          isZh,
          `已收拢 ${res.createdCount} 条活跃线程到看板（跳过 ${res.skippedCount} 条已关联）`,
          `Gathered ${res.createdCount} active thread(s) (${res.skippedCount} already tracked)`,
        ),
      });
      props.onGathered?.();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "收拢线程失败", "Gather failed"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setGathering(false);
    }
  };

  return (
    <div data-testid="evie-tasks-kanban-view" className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {zhEn(
            isZh,
            "看板直接映射当前 Tasks 状态，可前后流转并收拢未跟踪的活跃线程。",
            "Kanban view over existing Tasks: move cards forward/back or gather untracked threads.",
          )}
        </span>
        {props.primaryEnvironmentId ? (
          <Button
            size="xs"
            variant="outline"
            data-testid="tasks-kanban-gather-btn"
            disabled={gathering}
            onClick={() => void handleGather()}
          >
            <LayersIcon className="mr-1 size-3.5" aria-hidden />
            {gathering
              ? zhEn(isZh, "收拢中…", "Gathering…")
              : zhEn(isZh, "收拢活跃线程 (Gather)", "Gather Threads")}
          </Button>
        ) : null}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-x-auto md:grid-cols-4">
        {KANBAN_COLUMNS.map((col, colIndex) => {
          const items = grouped.get(col.id) ?? [];
          const prevCol = colIndex > 0 ? KANBAN_COLUMNS[colIndex - 1] : null;
          const nextCol =
            colIndex < KANBAN_COLUMNS.length - 1 ? KANBAN_COLUMNS[colIndex + 1] : null;

          return (
            <section
              key={col.id}
              data-testid={`kanban-col-${col.id}`}
              className="flex min-h-64 flex-col rounded-xl border border-border/70 bg-muted/25 p-2.5"
            >
              <header className="mb-2 flex items-center justify-between px-1">
                <h3 className="text-xs font-semibold text-foreground">
                  {zhEn(isZh, col.zh, col.en)}
                </h3>
                <span className="rounded-full bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {items.length}
                </span>
              </header>

              <div className="flex flex-1 flex-col gap-2 overflow-y-auto">
                {items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/60 p-3 text-center text-[11px] text-muted-foreground">
                    {zhEn(isZh, "暂无任务", "Empty")}
                  </p>
                ) : (
                  items.map((task) => (
                    <article
                      key={`${task.environmentId}:${task.id}`}
                      className="flex flex-col gap-1.5 rounded-lg border border-border/75 bg-card p-2.5 text-xs shadow-2xs"
                    >
                      <button
                        type="button"
                        onClick={() => props.onSelectTask(task)}
                        className="cursor-pointer text-left font-medium text-foreground hover:underline"
                      >
                        {task.title}
                      </button>
                      {task.projectName ? (
                        <span className="text-[10.5px] text-muted-foreground">
                          {task.projectName}
                        </span>
                      ) : null}
                      {task.tags.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {task.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      <div className="flex items-center justify-between gap-1 pt-1">
                        {prevCol ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label={`Move to ${prevCol.id}`}
                            onClick={() => props.onMoveTaskStatus(task, prevCol.id)}
                          >
                            <ArrowLeftIcon className="size-3" aria-hidden />
                          </Button>
                        ) : (
                          <span />
                        )}
                        {task.sourceThreadId && props.onOpenThread ? (
                          <button
                            type="button"
                            onClick={() =>
                              props.onOpenThread?.(task.environmentId, task.sourceThreadId!)
                            }
                            className="cursor-pointer text-[10.5px] text-muted-foreground underline hover:text-foreground"
                          >
                            {zhEn(isZh, "对话", "Chat")}
                          </button>
                        ) : null}
                        {nextCol ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label={`Move to ${nextCol.id}`}
                            onClick={() => props.onMoveTaskStatus(task, nextCol.id)}
                          >
                            <ArrowRightIcon className="size-3" aria-hidden />
                          </Button>
                        ) : (
                          <span />
                        )}
                      </div>
                    </article>
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
