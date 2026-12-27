import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScheduledTask, ScheduledTaskSchedule } from "@t3tools/contracts/scheduledTask";
import { t3ToolResultIndicatesFailure } from "@t3tools/client-runtime/t3ToolSummary";
import { useGT } from "gt-react";
import { CalendarClockIcon, ChevronDownIcon, ChevronRightIcon, PlayIcon } from "lucide-react";
import { use, useState } from "react";

import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { TimelineRowCtx, type TimelineWorkEntry } from "../components/chat/timelineRowContext";
import { TimelineRowTimestamp } from "../components/chat/TimelineRowParts";
import { scheduleLabel } from "../components/settings/scheduledTasksSettings.logic";
import { cn } from "../lib/utils";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";

export interface ParsedEvieRoutineTool {
  readonly action: "created" | "updated";
  readonly scheduledTaskId: string | null;
  readonly title: string;
  readonly prompt: string | null;
  readonly enabled: boolean;
  readonly schedule: ScheduledTaskSchedule | null;
  readonly nextRunAt: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScheduleToolName(toolName: string): boolean {
  const normalized = toolName.trim().toLowerCase();
  return (
    normalized === "schedule_task" ||
    normalized.endsWith(":schedule_task") ||
    normalized.endsWith("__schedule_task") ||
    normalized.endsWith("/schedule_task")
  );
}

function tryParseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function extractOutputRecord(output: unknown): Record<string, unknown> | null {
  const parsed = tryParseJson(output);
  if (isRecord(parsed)) {
    if (typeof parsed.scheduledTaskId === "string" || typeof parsed.title === "string") {
      return parsed;
    }
    if (Array.isArray(parsed.content)) {
      for (const block of parsed.content) {
        if (isRecord(block) && typeof block.text === "string") {
          const inner = tryParseJson(block.text);
          if (isRecord(inner)) return inner;
        }
      }
    }
    if (isRecord(parsed.result)) return parsed.result;
  }
  return null;
}

function parseScheduleCandidate(value: unknown): ScheduledTaskSchedule | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;
  if (
    value.type === "interval" ||
    value.type === "fixed_time" ||
    value.type === "once" ||
    value.type === "webhook"
  ) {
    return value as unknown as ScheduledTaskSchedule;
  }
  return null;
}

/**
 * Extracts structured routine metadata from a completed `schedule_task` dynamic tool call
 * so the chat timeline can show an interactive inline Routine card.
 */
export function parseEvieRoutineToolEntry(entry: TimelineWorkEntry): ParsedEvieRoutineTool | null {
  const payload = entry.structuredPayload;
  if (payload?.type !== "dynamic_tool") return null;
  if (typeof payload.toolName !== "string" || !isScheduleToolName(payload.toolName)) return null;
  if (
    entry.toolLifecycleStatus === "inProgress" ||
    entry.toolLifecycleStatus === "failed" ||
    entry.toolLifecycleStatus === "declined" ||
    entry.toolLifecycleStatus === "stopped"
  ) {
    return null;
  }
  if (t3ToolResultIndicatesFailure(payload.output)) return null;

  const input = isRecord(payload.input) ? payload.input : null;
  const output = extractOutputRecord(payload.output);
  const scheduledTaskId =
    (typeof output?.scheduledTaskId === "string" && output.scheduledTaskId.trim()) ||
    (typeof input?.scheduledTaskId === "string" && input.scheduledTaskId.trim()) ||
    null;

  const rawTitle =
    (typeof output?.title === "string" && output.title.trim()) ||
    (typeof input?.title === "string" && input.title.trim()) ||
    "";
  const rawPrompt =
    (typeof output?.prompt === "string" && output.prompt.trim()) ||
    (typeof input?.prompt === "string" && input.prompt.trim()) ||
    null;
  const title = rawTitle || (rawPrompt ? rawPrompt.slice(0, 64) : "");
  if (!scheduledTaskId && !title) return null;

  const schedule =
    parseScheduleCandidate(output?.schedule) ?? parseScheduleCandidate(input?.schedule);
  const enabled =
    typeof output?.enabled === "boolean"
      ? output.enabled
      : typeof input?.enabled === "boolean"
        ? input.enabled
        : true;
  const nextRunAt =
    typeof output?.nextRunAt === "string" && output.nextRunAt.trim().length > 0
      ? output.nextRunAt
      : null;
  const action =
    typeof input?.scheduledTaskId === "string" && input.scheduledTaskId.trim().length > 0
      ? "updated"
      : "created";

  return {
    action,
    scheduledTaskId,
    title: title || scheduledTaskId || "",
    prompt: rawPrompt,
    enabled,
    schedule,
    nextRunAt,
  };
}

export function isEvieRoutineToolEntry(entry: TimelineWorkEntry): boolean {
  return parseEvieRoutineToolEntry(entry) !== null;
}

export function EvieRoutineToolCard({ workEntry }: { readonly workEntry: TimelineWorkEntry }) {
  const parsed = parseEvieRoutineToolEntry(workEntry);
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);

  const environmentId = ctx.activeThreadEnvironmentId;
  const scheduledQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const canManageSchedules = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const toggleSchedule = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const runScheduleNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    reportFailure: false,
  });

  if (!parsed) return null;

  const liveTask: ScheduledTask | undefined =
    parsed.scheduledTaskId !== null
      ? scheduledQuery.data?.tasks.find((task) => task.id === parsed.scheduledTaskId)
      : undefined;
  const timeZone = scheduledQuery.data?.timeZone;
  const title = liveTask?.title ?? (parsed.title || gt`Routine`);
  const enabled = liveTask?.enabled ?? parsed.enabled;
  const prompt = liveTask?.prompt ?? parsed.prompt;
  const effectiveSchedule = liveTask?.schedule ?? parsed.schedule;
  const effectiveNextRunAt = liveTask ? liveTask.nextRunAt : parsed.nextRunAt;
  const cadenceText = effectiveSchedule
    ? scheduleLabel(effectiveSchedule, ctx.timestampFormat, timeZone, effectiveNextRunAt)
    : null;
  const removed =
    parsed.scheduledTaskId !== null && scheduledQuery.data !== undefined && liveTask === undefined;

  return (
    <div
      data-testid="evie-routine-tool-card"
      data-routine-action={parsed.action}
      data-routine-id={parsed.scheduledTaskId ?? undefined}
      className="my-1.5 rounded-xl border border-border/65 bg-card/55 px-3.5 py-2.5 text-xs transition-colors hover:border-border/90"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <CalendarClockIcon aria-hidden className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-2xs font-medium text-muted-foreground">
                {parsed.action === "updated" ? gt`Updated routine` : gt`Created routine`}
              </span>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-1.5 py-0.25 text-3xs font-medium",
                  removed
                    ? "bg-muted text-muted-foreground"
                    : enabled
                      ? "bg-success/12 text-success"
                      : "bg-muted text-muted-foreground",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 rounded-full",
                    removed
                      ? "bg-muted-foreground/50"
                      : enabled
                        ? "bg-success"
                        : "bg-muted-foreground/50",
                  )}
                />
                {removed ? gt`Removed` : enabled ? gt`Active` : gt`Paused`}
              </span>
            </div>
            <p className="truncate text-sm font-medium text-foreground">{title}</p>
            {cadenceText ? (
              <p className="truncate text-2xs text-muted-foreground">{cadenceText}</p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <TimelineRowTimestamp
            createdAt={workEntry.createdAt}
            timestampFormat={ctx.timestampFormat}
          />
          {liveTask ? (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      data-testid="evie-routine-card-run-now"
                      aria-label={gt`Run now`}
                      disabled={!canManageSchedules}
                      onClick={() => {
                        void runScheduleNow({
                          environmentId,
                          input: { id: liveTask.id },
                        }).then(() => {
                          toastManager.add({
                            type: "info",
                            title: gt`Started routine: ${{ title: liveTask.title }}`,
                          });
                        });
                      }}
                    >
                      <PlayIcon className="size-3 text-muted-foreground" />
                    </Button>
                  }
                />
                <TooltipPopup side="top">{gt`Run now`}</TooltipPopup>
              </Tooltip>
              <Switch
                checked={liveTask.enabled}
                disabled={!canManageSchedules}
                aria-label={gt`Toggle ${{ title: liveTask.title }}`}
                onCheckedChange={(checked) => {
                  void toggleSchedule({
                    environmentId,
                    input: { id: liveTask.id, enabled: checked },
                  });
                }}
              />
            </>
          ) : null}
        </div>
      </div>

      {prompt ? (
        <div className="mt-1.5 pl-8.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-1 text-2xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {expanded ? (
              <ChevronDownIcon aria-hidden className="size-3" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-3" />
            )}
            <span>{expanded ? gt`Hide instructions` : gt`View instructions`}</span>
          </button>
          {expanded ? (
            <p className="mt-1.5 whitespace-pre-wrap break-words rounded-lg bg-muted/45 px-2.5 py-2 text-xs leading-relaxed text-foreground/85">
              {prompt}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
