import {
  sameTaskStatus,
  TASK_STATUS_CHANGED_EVENT,
  TaskEventId,
  TaskStatusChangedPayload,
  type TaskAgentRunId,
  type TaskId,
} from "@t3tools/tasks-contracts/v1";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import type { TaskChangedInput } from "./TaskAgentService.ts";
import type { WakeTaskBlockedInput } from "./TaskSourceWake.ts";
import {
  parseTaskAgentResultMarkdown,
  type ParsedTaskAgentResultEvent,
} from "./TaskAgentResultParser.ts";
import {
  BLOCKED_STATUS,
  evaluateReviewRejection,
  REVIEW_REJECTION_BLOCK_LIMIT,
  validateWorkerStatusTransition,
} from "./statusGates.ts";

function eventKind(value: string | null): string {
  const normalized = value
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized ? `task.agent-result.${normalized}` : "task.agent-result.note";
}

const decodeStatusChange = Schema.decodeUnknownOption(TaskStatusChangedPayload);

/** Whether the run itself changed the task status, e.g. with task_update. */
const runChangedTaskStatus = (
  repository: TaskRepositoryShape,
  taskId: TaskId,
  runId: TaskAgentRunId,
) =>
  repository.events({ taskId, kinds: [TASK_STATUS_CHANGED_EVENT], limit: 200 }).pipe(
    Effect.map(({ events }) =>
      events.some((event) => {
        const change = decodeStatusChange(event.payload);
        return (
          Option.isSome(change) &&
          change.value.actor.type === "agent-run" &&
          change.value.actor.agentRunId === runId
        );
      }),
    ),
  );

/** The fields read from a v1 or v2 conversation message. */
interface AssistantMessageLike {
  readonly role: string;
  readonly text: string;
  readonly streaming: boolean;
}

export function latestFinalizedAssistantMessage<M extends AssistantMessageLike>(
  messages: ReadonlyArray<M>,
): M | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      message !== undefined &&
      message.role === "assistant" &&
      !message.streaming &&
      message.text.trim()
    )
      return message;
  }
  return undefined;
}

/**
 * Finalizes the thread's active run from a task_agent_result block. Returns
 * whether the markdown contained a valid result for that run; finalization itself is
 * claimed once, so concurrent callers cannot double-finalize.
 */
export const makeTaskAgentResultConsumer =
  (deps: {
    readonly repository: TaskRepositoryShape;
    readonly scheduleTaskChanged: (input: TaskChangedInput) => Effect.Effect<void>;
    readonly wakeTaskBlocked?: (input: WakeTaskBlockedInput) => Effect.Effect<boolean>;
  }) =>
  (input: { readonly threadId: ThreadId; readonly markdown: string; readonly createdAt: string }) =>
    Effect.gen(function* () {
      const { repository } = deps;
      const result = parseTaskAgentResultMarkdown(input.markdown);
      if (!result) return false;
      const active = yield* repository.findActiveAgentRunByThreadId({ threadId: input.threadId });
      if (Option.isNone(active)) return true;
      const run = active.value;
      // A continuation shares its thread; the run it continues reported this result.
      if (Date.parse(input.createdAt) < Date.parse(run.startedAt)) return false;
      const finalizingStatus = "finalizing:result";
      const claimed = yield* repository.claimAgentRunFinalization({
        id: run.id,
        finalizingStatus,
      });
      if (!claimed) return true;
      const taskOption = yield* repository.getById({ id: run.taskId });
      if (Option.isNone(taskOption)) {
        yield* repository.finalizeAgentRun({
          id: run.id,
          finalizingStatus,
          status: "failed",
          completedAt: input.createdAt,
          taskId: run.taskId,
          releaseAssignment: true,
          events: [],
        });
        return true;
      }
      const task = taskOption.value;
      const reportedStatus = result.status ?? (result.blocked ? "blocked" : null);
      // The result block reports; it never overwrites a status the run set
      // itself during the run, and a respelling of the current status is no change.
      const requestedStatus =
        reportedStatus === null ||
        sameTaskStatus(reportedStatus, task.status) ||
        (yield* runChangedTaskStatus(repository, task.id, run.id))
          ? null
          : reportedStatus;

      const agent = Option.getOrNull(yield* repository.getAgentById({ id: run.agentId }));
      const workflowVersion = yield* repository.workflowVersion();

      // Gate 1: enforce worker status ceiling and 2-rejection auto-block on result blocks too.
      const statusRefusal =
        requestedStatus === null
          ? null
          : validateWorkerStatusTransition({
              task,
              nextStatus: requestedStatus,
              callerRun: run,
              agent,
              workflowVersion,
            });
      const rejection =
        requestedStatus !== null && statusRefusal === null
          ? evaluateReviewRejection({
              beforeStatus: task.status,
              nextStatus: requestedStatus,
              currentRejections: task.reviewRejections,
              ...(agent?.config.releaseStatuses !== undefined
                ? { extraReviewStatuses: agent.config.releaseStatuses }
                : {}),
            })
          : null;
      const targetStatus =
        statusRefusal !== null
          ? BLOCKED_STATUS
          : rejection !== null
            ? rejection.effectiveStatus
            : requestedStatus;
      const autoBlockedByGate = statusRefusal !== null || rejection?.autoBlocked === true;
      const baseSummary =
        result.summary ??
        (reportedStatus
          ? `Task agent reported status "${reportedStatus}".`
          : "Task agent completed.");
      const gateNote =
        statusRefusal !== null
          ? `Status transition refused: ${statusRefusal}`
          : rejection?.autoBlocked === true
            ? `Task was rejected from review ${rejection.reviewRejections} times (limit ${REVIEW_REJECTION_BLOCK_LIMIT}) and automatically moved to ${BLOCKED_STATUS}.`
            : null;
      const summary = gateNote === null ? baseSummary : `${baseSummary}\n\n${gateNote}`;
      const gateEvents =
        statusRefusal !== null
          ? [
              {
                id: TaskEventId.make(`${run.id}:task-status-gate-refused`),
                taskId: task.id,
                kind: "task.status-gate-refused",
                payload: {
                  agentId: run.agentId,
                  agentRunId: run.id,
                  requestedStatus,
                  effectiveStatus: targetStatus,
                  reason: statusRefusal,
                },
                createdAt: input.createdAt,
              },
            ]
          : rejection?.rejected === true
            ? [
                {
                  id: TaskEventId.make(
                    `${run.id}:task-review-rejected:${rejection.reviewRejections}`,
                  ),
                  taskId: task.id,
                  kind: rejection.autoBlocked
                    ? "task.review-rejection-blocked"
                    : "task.review-rejected",
                  payload: {
                    from: task.status,
                    requestedStatus: rejection.requestedStatus,
                    effectiveStatus: rejection.effectiveStatus,
                    count: rejection.reviewRejections,
                    limit: REVIEW_REJECTION_BLOCK_LIMIT,
                    actor: { type: "agent-run", agentRunId: run.id },
                  },
                  createdAt: input.createdAt,
                },
              ]
            : [];

      const events = [
        {
          id: TaskEventId.make(`${run.id}:task-agent-result`),
          taskId: task.id,
          kind: "task.agent-result",
          payload: {
            source: "task_agent_result",
            agentId: run.agentId,
            agentRunId: run.id,
            threadId: input.threadId,
            status: targetStatus ?? reportedStatus,
            blocked: result.blocked || autoBlockedByGate,
            summary,
          },
          createdAt: input.createdAt,
        },
        ...gateEvents,
        ...result.events.map((agentEvent: ParsedTaskAgentResultEvent, index) => ({
          id: TaskEventId.make(`${run.id}:task-agent-result:${index}`),
          taskId: task.id,
          kind: eventKind(agentEvent.kind),
          payload: {
            source: "task_agent_result",
            agentRunId: run.id,
            threadId: input.threadId,
            message: agentEvent.message,
            payload: agentEvent.payload,
          },
          createdAt: input.createdAt,
        })),
      ];
      const statusChanged = targetStatus !== null && targetStatus !== task.status;
      const finalized = yield* repository.finalizeAgentRun({
        id: run.id,
        finalizingStatus,
        status: result.blocked || autoBlockedByGate ? "blocked" : "completed",
        completedAt: input.createdAt,
        taskId: task.id,
        ...(targetStatus !== null ? { taskStatus: targetStatus } : {}),
        ...(rejection?.rejected === true ? { reviewRejections: rejection.reviewRejections } : {}),
        taskOutput: summary,
        releaseAssignment: true,
        events,
      });
      if (
        finalized &&
        autoBlockedByGate &&
        deps.wakeTaskBlocked !== undefined &&
        gateNote !== null
      ) {
        yield* deps.wakeTaskBlocked({
          task: {
            id: task.id,
            title: task.title,
            status: targetStatus ?? BLOCKED_STATUS,
            rootThreadId: task.rootThreadId,
            sourceThreadId: task.sourceThreadId,
          },
          summary:
            rejection?.autoBlocked === true
              ? `Task "${task.title}" blocked after ${rejection.reviewRejections} review rejections`
              : `Task "${task.title}" blocked by status transition gate`,
          reason: gateNote,
          commandKey:
            rejection?.autoBlocked === true
              ? `review-blocked:${task.id}:${rejection.reviewRejections}`
              : `status-gate:${run.id}`,
          senderThreadId: input.threadId,
        });
      }
      // A blocked run can start agents waiting on run statuses even when the
      // task status stays the same.
      if (finalized && (statusChanged || result.blocked || autoBlockedByGate)) {
        const updated = yield* repository.getById({ id: task.id });
        if (Option.isSome(updated)) {
          yield* deps.scheduleTaskChanged({
            task: updated.value,
            reason: statusChanged ? "updated" : "run-finished",
          });
        }
      }
      return true;
    });
