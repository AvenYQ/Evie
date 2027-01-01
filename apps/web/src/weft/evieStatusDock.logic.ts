import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2PlanStep } from "@t3tools/contracts/orchestrationV2";
import type { BotAvatarState } from "@t3tools/tasks-web/avatar";
import * as DateTime from "effect/DateTime";
import { findLatestTaskList } from "../session-logic";
import type { DotMatrixPattern } from "./dotMatrixSignal.logic";
import type { SmartCapsuleBrief } from "./evieSmartCapsule.logic";
import type { SessionPhase } from "../types";

export type EvieDockKind =
  | "approval"
  | "input"
  | "blocked"
  | "preparing"
  | "thinking"
  | "working"
  | "waiting-subagents"
  | "writing"
  | "assist"
  | "done";

export interface DockRunningSubagent {
  readonly id: string;
  readonly title: string;
}

export interface DockTaskStep {
  readonly id: string;
  readonly text: string;
  readonly status: OrchestrationV2PlanStep["status"];
}

export interface DockRunMeta {
  readonly activeRunId: RunId | null;
  readonly activeRunStartedAtMs: number | null;
  /** True once any tool/execution item has begun in the active run (keeps macro state steady on "working"). */
  readonly activeRunHasWork: boolean;
  /** True while the active run is streaming visible assistant reply text. */
  readonly activeRunIsWriting: boolean;
  readonly latestRunFailed: boolean;
  readonly latestRunId: RunId | null;
  readonly latestRunCompletedAtMs: number | null;
  readonly latestUserMessageId: string | null;
  readonly latestAssistantMessageId: string | null;
  readonly latestRunChangedFiles: ReadonlyArray<string>;
  readonly runningSubagents: ReadonlyArray<DockRunningSubagent>;
  readonly activeTasks: ReadonlyArray<DockTaskStep>;
}

export interface ResolvedEvieDockState {
  readonly kind: EvieDockKind;
  readonly avatarState: BotAvatarState;
  readonly pattern: DotMatrixPattern;
  /** Coarse 3-stage progress indicator while active: 1 = thinking/preparing, 2 = working/subagents, 3 = writing. */
  readonly progressStage: 1 | 2 | 3 | null;
  readonly detail: string | null;
  readonly count: number;
  readonly subagents: ReadonlyArray<DockRunningSubagent>;
  readonly tasks: ReadonlyArray<DockTaskStep>;
  readonly completedTaskCount: number;
  readonly startedAtMs: number | null;
  readonly isActive: boolean;
  readonly smartBrief: SmartCapsuleBrief | null;
}

export const EVIE_DOCK_DONE_HOLD_MS = 4_200;

const LIVE_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);
const LIVE_ITEM_STATUSES = new Set(["pending", "running", "waiting"]);
const NON_WORK_ITEM_TYPES = new Set([
  "user_message",
  "reasoning",
  "assistant_message",
  "approval_request",
  "user_input_request",
  "notification",
]);

function trimSummary(raw: string | null | undefined, maxLen = 36): string | null {
  if (!raw) return null;
  const firstLine = raw.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!firstLine) return null;
  return firstLine.length > maxLen ? `${firstLine.slice(0, maxLen - 1)}…` : firstLine;
}

/** Pure selector for `useThreadStructureValue` — returns only calm macro run, stage, and artifact metadata. */
export function selectDockRunMeta(structure: ThreadStructure | null): DockRunMeta {
  if (structure === null) {
    return {
      activeRunId: null,
      activeRunStartedAtMs: null,
      activeRunHasWork: false,
      activeRunIsWriting: false,
      latestRunFailed: false,
      latestRunId: null,
      latestRunCompletedAtMs: null,
      latestUserMessageId: null,
      latestAssistantMessageId: null,
      latestRunChangedFiles: [],
      runningSubagents: [],
      activeTasks: [],
    };
  }
  let activeRun: ThreadStructure["runs"][number] | null = null;
  let latestNonRolledBack: ThreadStructure["runs"][number] | null = null;
  for (let index = structure.runs.length - 1; index >= 0; index -= 1) {
    const run = structure.runs[index]!;
    if (latestNonRolledBack === null && run.status !== "rolled_back") {
      latestNonRolledBack = run;
    }
    if (activeRun === null && LIVE_RUN_STATUSES.has(run.status)) {
      activeRun = run;
    }
    if (activeRun !== null && latestNonRolledBack !== null) break;
  }

  const runningSubagents: DockRunningSubagent[] = [];
  let activeRunHasWork = false;
  let activeRunIsWriting = false;
  let latestAssistantMessageId: string | null = null;
  let latestUserMessageId: string | null = null;
  const changedFiles: string[] = [];
  const activeRunId = activeRun?.id ?? null;
  const latestRunId = latestNonRolledBack?.id ?? null;

  for (let index = structure.turnItems.length - 1; index >= 0; index -= 1) {
    const item = structure.turnItems[index]!;
    if (item.type === "subagent" && LIVE_ITEM_STATUSES.has(item.status)) {
      const label =
        "title" in item && typeof item.title === "string" ? trimSummary(item.title, 36) : null;
      if (label) runningSubagents.push({ id: item.id, title: label });
    }
    if (activeRunId !== null && item.runId === activeRunId) {
      if (item.type === "assistant_message" && LIVE_ITEM_STATUSES.has(item.status)) {
        activeRunIsWriting = true;
      } else if (!NON_WORK_ITEM_TYPES.has(item.type)) {
        activeRunHasWork = true;
      }
    }
    if (
      latestAssistantMessageId === null &&
      item.type === "assistant_message" &&
      !LIVE_ITEM_STATUSES.has(item.status)
    ) {
      latestAssistantMessageId = item.id;
    }
    if (latestUserMessageId === null && item.type === "user_message") {
      latestUserMessageId = item.id;
    }
    if (
      latestRunId !== null &&
      item.runId === latestRunId &&
      item.type === "file_change" &&
      "fileName" in item &&
      typeof item.fileName === "string"
    ) {
      changedFiles.push(item.fileName);
    }
  }

  const latestPlan = Array.isArray(structure.plans) ? findLatestTaskList(structure) : null;
  const planReporterId = latestPlan ? (latestPlan.reportedByRunId ?? latestPlan.runId) : null;
  // Bind task checklist strictly to the active run so a finished 4/4 list from a previous turn
  // never flashes when a new turn begins thinking.
  const activeTasks: ReadonlyArray<DockTaskStep> =
    latestPlan &&
    latestPlan.steps.length > 0 &&
    activeRunId !== null &&
    planReporterId === activeRunId
      ? latestPlan.steps.map((step) => ({
          id: step.id,
          text: step.text,
          status: step.status,
        }))
      : [];

  const rawStart = activeRun?.startedAt ?? activeRun?.requestedAt ?? null;
  const rawCompleted = latestNonRolledBack?.completedAt ?? null;
  return {
    activeRunId,
    activeRunStartedAtMs: rawStart !== null ? DateTime.toEpochMillis(rawStart) : null,
    activeRunHasWork,
    activeRunIsWriting,
    latestRunFailed: activeRun === null && latestNonRolledBack?.status === "failed",
    latestRunId,
    latestRunCompletedAtMs: rawCompleted !== null ? DateTime.toEpochMillis(rawCompleted) : null,
    latestUserMessageId,
    latestAssistantMessageId,
    latestRunChangedFiles: changedFiles.reverse(),
    runningSubagents: runningSubagents.reverse(),
    activeTasks,
  };
}

export function resolveEvieDockState(input: {
  readonly phase: SessionPhase;
  readonly isPreparingWorktree: boolean;
  readonly pendingApprovalCount: number;
  readonly childApprovalCount: number;
  readonly pendingUserInputCount: number;
  readonly runMeta: DockRunMeta;
  readonly recentlyDone: { readonly elapsedMs: number | null } | null;
  readonly smartBrief?: SmartCapsuleBrief | null;
  /** False on historical idle threads so post-run pills stay quiet until a live process runs. */
  readonly armed?: boolean;
}): ResolvedEvieDockState | null {
  const allowPostRun = input.armed !== false;
  const tasks = input.runMeta.activeTasks;
  const completedTaskCount = tasks.filter((step) => step.status === "completed").length;

  const totalApprovals = input.pendingApprovalCount + input.childApprovalCount;
  if (totalApprovals > 0) {
    return {
      kind: "approval",
      avatarState: "waiting",
      pattern: "stop",
      progressStage: null,
      detail: null,
      count: totalApprovals,
      subagents: input.runMeta.runningSubagents,
      tasks,
      completedTaskCount,
      startedAtMs: null,
      isActive: false,
      smartBrief: null,
    };
  }

  if (input.pendingUserInputCount > 0) {
    return {
      kind: "input",
      avatarState: "waiting",
      pattern: "wait",
      progressStage: null,
      detail: null,
      count: input.pendingUserInputCount,
      subagents: input.runMeta.runningSubagents,
      tasks,
      completedTaskCount,
      startedAtMs: null,
      isActive: false,
      smartBrief: null,
    };
  }

  if (allowPostRun && input.runMeta.latestRunFailed) {
    return {
      kind: "blocked",
      avatarState: "blocked",
      pattern: "fail",
      progressStage: null,
      detail: null,
      count: 0,
      subagents: [],
      tasks: [],
      completedTaskCount: 0,
      startedAtMs: null,
      isActive: false,
      smartBrief: input.smartBrief ?? null,
    };
  }

  if (input.isPreparingWorktree) {
    return {
      kind: "preparing",
      avatarState: "thinking",
      pattern: "work",
      progressStage: 1,
      detail: null,
      count: 0,
      subagents: [],
      tasks,
      completedTaskCount,
      startedAtMs: null,
      isActive: true,
      smartBrief: null,
    };
  }

  const isRunning = input.phase === "running" || input.runMeta.activeRunId !== null;
  if (isRunning) {
    const startedAtMs = input.runMeta.activeRunStartedAtMs;
    const subagents = input.runMeta.runningSubagents;

    if (input.runMeta.activeRunIsWriting) {
      return {
        kind: "writing",
        avatarState: "working",
        pattern: "work",
        progressStage: 3,
        detail: null,
        count: subagents.length,
        subagents,
        tasks,
        completedTaskCount,
        startedAtMs,
        isActive: true,
        smartBrief: null,
      };
    }

    if (subagents.length > 0) {
      return {
        kind: "waiting-subagents",
        avatarState: "waiting",
        pattern: "wait",
        progressStage: 2,
        detail: null,
        count: subagents.length,
        subagents,
        tasks,
        completedTaskCount,
        startedAtMs,
        isActive: true,
        smartBrief: null,
      };
    }

    if (input.runMeta.activeRunHasWork) {
      return {
        kind: "working",
        avatarState: "working",
        pattern: "work",
        progressStage: 2,
        detail: null,
        count: 0,
        subagents: [],
        tasks,
        completedTaskCount,
        startedAtMs,
        isActive: true,
        smartBrief: null,
      };
    }

    return {
      kind: "thinking",
      avatarState: "thinking",
      pattern: "think",
      progressStage: 1,
      detail: null,
      count: 0,
      subagents: [],
      tasks,
      completedTaskCount,
      startedAtMs,
      isActive: true,
      smartBrief: null,
    };
  }

  if (!allowPostRun) {
    return null;
  }

  if (input.smartBrief && input.smartBrief.actions.length > 0) {
    return {
      kind: "assist",
      avatarState: input.recentlyDone !== null ? "done" : "idle",
      pattern: "done",
      progressStage: null,
      detail:
        input.recentlyDone?.elapsedMs != null
          ? formatDockElapsed(input.recentlyDone.elapsedMs)
          : null,
      count: input.smartBrief.actions.length,
      subagents: [],
      tasks: [],
      completedTaskCount: 0,
      startedAtMs: null,
      isActive: false,
      smartBrief: input.smartBrief,
    };
  }

  if (input.recentlyDone !== null) {
    return {
      kind: "done",
      avatarState: "done",
      pattern: "done",
      progressStage: null,
      detail:
        input.recentlyDone?.elapsedMs != null
          ? formatDockElapsed(input.recentlyDone.elapsedMs)
          : null,
      count: 0,
      subagents: [],
      tasks: [],
      completedTaskCount: 0,
      startedAtMs: null,
      isActive: false,
      smartBrief: null,
    };
  }

  return null;
}

export function formatDockElapsed(elapsedMs: number): string | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 1_000) return null;
  const totalSeconds = Math.floor(elapsedMs / 1_000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}
