import {
  LEGACY_TASK_WORKFLOW_VERSION,
  sameTaskStatus,
  type Task,
  type TaskAgent,
  type TaskAgentRun,
  type TaskWorkflowVersion,
} from "@t3tools/tasks-contracts/v1";

/** Number of review rejections before Evie automatically moves a task to Blocked and wakes the source thread. */
export const REVIEW_REJECTION_BLOCK_LIMIT = 2 as const;

export const BLOCKED_STATUS = "Blocked" as const;

/** Terminal statuses that only the user or main thread may set; workers are always refused. */
export const TERMINAL_TASK_STATUSES = ["Done", "Cancelled", "Completed", "Closed"] as const;

/** Statuses representing review/verification handoff before final user acceptance. */
export const REVIEW_TASK_STATUSES = ["To Verify", "Needs Review", "In Review"] as const;

/** Statuses representing active/re-queued work when a task is sent back from review. */
export const WORK_TASK_STATUSES = ["To Do", "In Progress"] as const;

/** Default non-terminal statuses a worker may transition a task into when releaseStatuses is unset. */
export const DEFAULT_WORKER_ALLOWED_STATUSES = [
  "Idea",
  "Queued",
  "Backlog",
  "To Design",
  "To Do",
  "In Progress",
  "In Review",
  "Needs Review",
  "To Verify",
  "Needs You",
  "Needs Input",
  "Blocked",
  "Failed",
] as const;

export function isTerminalTaskStatus(status: string): boolean {
  return TERMINAL_TASK_STATUSES.some((terminal) => sameTaskStatus(status, terminal));
}

export function isReviewTaskStatus(
  status: string,
  extraReviewStatuses?: ReadonlyArray<string>,
): boolean {
  if (REVIEW_TASK_STATUSES.some((review) => sameTaskStatus(status, review))) {
    return true;
  }
  if (extraReviewStatuses === undefined) return false;
  return extraReviewStatuses.some(
    (candidate) =>
      !isTerminalTaskStatus(candidate) &&
      !isWorkTaskStatus(candidate) &&
      !sameTaskStatus(candidate, BLOCKED_STATUS) &&
      !sameTaskStatus(candidate, "Failed") &&
      !sameTaskStatus(candidate, "Needs You") &&
      !sameTaskStatus(candidate, "Needs Input") &&
      sameTaskStatus(status, candidate),
  );
}

export function isWorkTaskStatus(status: string): boolean {
  return WORK_TASK_STATUSES.some((work) => sameTaskStatus(status, work));
}

export function preferredReviewStatus(workflowVersion: TaskWorkflowVersion): string {
  return workflowVersion === LEGACY_TASK_WORKFLOW_VERSION ? "Needs Review" : "To Verify";
}

/** Rejects configuring terminal statuses in an agent's `releaseStatuses`. */
export function validateAgentReleaseStatuses(
  releaseStatuses: ReadonlyArray<string> | undefined,
): string | null {
  if (releaseStatuses === undefined) return null;
  const terminal = releaseStatuses.find((status) => isTerminalTaskStatus(status));
  if (terminal === undefined) return null;
  return `Worker releaseStatuses cannot include terminal status "${terminal}". Workers may only advance tasks up to review/verification (e.g. "To Verify" / "Needs Review") or report "Blocked" / "Failed".`;
}

/**
 * Enforces Gate 1 (worker status ceiling): a task-agent run cannot move a task into
 * terminal statuses (`Done`, `Cancelled`, etc.) or outside its allowed release statuses.
 */
export function validateWorkerStatusTransition(input: {
  readonly task: Pick<Task, "id" | "status">;
  readonly nextStatus: string;
  readonly callerRun: Pick<TaskAgentRun, "id">;
  readonly agent: Pick<TaskAgent, "name" | "config"> | null;
  readonly workflowVersion: TaskWorkflowVersion;
}): string | null {
  const { task, nextStatus, callerRun, agent, workflowVersion } = input;
  if (sameTaskStatus(task.status, nextStatus)) return null;

  const reviewHint = preferredReviewStatus(workflowVersion);
  const configuredRelease = agent?.config.releaseStatuses;
  const allowedConfigured =
    configuredRelease !== undefined && configuredRelease.length > 0
      ? configuredRelease.filter((status) => !isTerminalTaskStatus(status))
      : null;

  if (isTerminalTaskStatus(nextStatus)) {
    const suggested = allowedConfigured?.[0] ?? reviewHint;
    return `Worker run '${callerRun.id}' cannot set task '${task.id}' to terminal status "${nextStatus}". Only the user or main thread can mark a task Done or Cancelled. Set status to "${suggested}" (or "Blocked" / "Failed") with assigneeAgentRunId: null instead.`;
  }

  if (allowedConfigured !== null) {
    const allowed = [...allowedConfigured, ...WORK_TASK_STATUSES, BLOCKED_STATUS, "Failed"];
    if (!allowed.some((candidate) => sameTaskStatus(candidate, nextStatus))) {
      const releaseList = allowedConfigured.join(", ");
      return `Worker run '${callerRun.id}' cannot set task '${task.id}' to status "${nextStatus}". Allowed release statuses for this worker are: ${releaseList} (plus "Blocked" / "Failed"). Update the task to one of those statuses with assigneeAgentRunId: null instead.`;
    }
    return null;
  }

  if (!DEFAULT_WORKER_ALLOWED_STATUSES.some((candidate) => sameTaskStatus(candidate, nextStatus))) {
    return `Worker run '${callerRun.id}' cannot set task '${task.id}' to unknown/terminal status "${nextStatus}". Advance the task to "${reviewHint}" (or "Blocked" / "Failed") with assigneeAgentRunId: null instead.`;
  }

  return null;
}

export interface ReviewRejectionEvaluation {
  readonly rejected: boolean;
  readonly autoBlocked: boolean;
  readonly reviewRejections: number;
  readonly effectiveStatus: string;
  readonly requestedStatus: string;
}

/**
 * Enforces Gate 1 (2-rejection circuit breaker): moving a task back from a review/verification
 * status into a work status increments `reviewRejections`. Once it reaches 2, the task is
 * automatically moved to `Blocked` so the originating thread can intervene.
 */
export function evaluateReviewRejection(input: {
  readonly beforeStatus: string;
  readonly nextStatus: string;
  readonly currentRejections: number;
  readonly extraReviewStatuses?: ReadonlyArray<string>;
}): ReviewRejectionEvaluation {
  const { beforeStatus, nextStatus, currentRejections, extraReviewStatuses } = input;
  if (
    sameTaskStatus(beforeStatus, nextStatus) ||
    !isReviewTaskStatus(beforeStatus, extraReviewStatuses) ||
    !isWorkTaskStatus(nextStatus)
  ) {
    return {
      rejected: false,
      autoBlocked: false,
      reviewRejections: currentRejections,
      effectiveStatus: nextStatus,
      requestedStatus: nextStatus,
    };
  }
  const reviewRejections = currentRejections + 1;
  const autoBlocked = reviewRejections >= REVIEW_REJECTION_BLOCK_LIMIT;
  return {
    rejected: true,
    autoBlocked,
    reviewRejections,
    effectiveStatus: autoBlocked ? BLOCKED_STATUS : nextStatus,
    requestedStatus: nextStatus,
  };
}
