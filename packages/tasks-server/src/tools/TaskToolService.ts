import {
  AgentCreateInput,
  AgentDeleteInput,
  AgentGetInput,
  AgentRunGetInput,
  AgentRunMessageInput,
  AgentRunSearchInput,
  AgentRunStopInput,
  AgentRunTranscriptInput,
  AgentSearchInput,
  AgentUpdateInput,
  ApplyRecommendedPresetInput,
  BotCreateInput,
  BotUpdateInput,
  InstructionsGetInput,
  InstructionsHistoryInput,
  InstructionsRevertInput,
  InstructionsUpdateInput,
  INSTRUCTIONS_FIELDS,
  TASK_PROMPT_FIELDS,
  TaskAppendEventInput,
  TaskArchiveInput,
  TaskDeleteInput,
  TaskEventId,
  TaskGetInput,
  TaskId,
  TaskAgentId,
  TaskAgentRunId,
  TaskReorderInput,
  TaskSearchInput,
  TASK_CREATE_BATCH_LIMIT,
  TaskToolContextInput,
  TaskToolCreateBatchInput,
  TaskToolCreateInput,
  TaskToolCreateItem,
  TaskUpdateInput,
  type Task,
  type TaskActor,
  type TaskAgent,
  type TaskAgentRun,
  type TaskAudience,
  type Bot,
  type BotWriteInput,
  type InstructionsField,
  type TaskPromptSettingsChange,
  personTaskStatusError,
  taskKindAudienceError,
} from "@t3tools/tasks-contracts/v1";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { CommandId, MessageId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import { CUSTOM_INSTRUCTIONS_MAX_CHARS } from "@t3tools/contracts/settings";

import {
  isReadOnlyThread,
  ProjectStoreV2,
  ProviderRegistry,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import type { TaskToolInvocationContext } from "./TaskToolTypes.ts";

import { validateEscalationAgentConfig } from "../agents/escalationGate.ts";
import { readOnlyWriteToolRefusal, validateReadOnlyAgentConfig } from "../agents/readOnlyGate.ts";
import { applyRecommendedPreset } from "../agents/recommendedPreset.ts";
import { agentRunModes, broaderRunMode, type RunModes } from "../agents/runModes.ts";
import {
  BLOCKED_STATUS,
  evaluateReviewRejection,
  REVIEW_REJECTION_BLOCK_LIMIT,
  validateAgentReleaseStatuses,
  validateWorkerStatusTransition,
  isTerminalTaskStatus,
} from "../agents/statusGates.ts";
import {
  agentWorks,
  nextAgentArchivedAt,
  noMatchingAgentReason,
  releasedRunId,
  startsForTask,
  TaskAgentService,
} from "../agents/TaskAgentService.ts";
import { TaskSourceWake, type WakeTaskBlockedInput } from "../agents/TaskSourceWake.ts";
import { BotService } from "../bots/BotService.ts";
import { BotWorkspaceService } from "../bots/BotWorkspaceService.ts";
import { projectAgentQueues } from "../context/AgentQueues.ts";
import {
  compactTaskToolContext,
  TaskToolContextResolver,
} from "../context/TaskToolContextResolver.ts";
import { TaskRepository, type PersistTaskInput } from "../persistence/TaskRepository.ts";
import {
  composeTaskPromptSettings,
  TaskPromptSettingsStore,
  type TaskPromptChangeOrigin,
} from "../persistence/TaskPromptSettingsStore.ts";
import {
  PROMPT_GUIDANCE_EDITING,
  PROMPT_GUIDANCE_SCHEDULING,
  TASK_TOOL_SPECS,
  TASK_TRIGGER_RULES,
} from "./TaskToolDefinitions.ts";
import {
  changedAgentFields,
  changedTaskFields,
  shortAgentReply,
  shortTaskReply,
} from "./TaskToolReplies.ts";
import { TaskToolService, type TaskToolServiceShape } from "./TaskToolServiceTag.ts";
import { setTasksArchived } from "../taskArchive.ts";

export { TaskToolService } from "./TaskToolServiceTag.ts";
export type { TaskToolServiceShape } from "./TaskToolServiceTag.ts";

const decoders = {
  task_context: Schema.decodeUnknownEffect(TaskToolContextInput),
  task_get: Schema.decodeUnknownEffect(TaskGetInput),
  task_search: Schema.decodeUnknownEffect(TaskSearchInput),
  task_create: Schema.decodeUnknownEffect(TaskToolCreateInput),
  task_create_batch: Schema.decodeUnknownEffect(TaskToolCreateBatchInput),
  task_create_item: Schema.decodeUnknownEffect(TaskToolCreateItem),
  task_update: Schema.decodeUnknownEffect(TaskUpdateInput),
  task_reorder: Schema.decodeUnknownEffect(TaskReorderInput),
  task_delete: Schema.decodeUnknownEffect(TaskDeleteInput),
  task_event_append: Schema.decodeUnknownEffect(TaskAppendEventInput),
  task_archive: Schema.decodeUnknownEffect(TaskArchiveInput),
  task_unarchive: Schema.decodeUnknownEffect(TaskArchiveInput),
  agent_get: Schema.decodeUnknownEffect(AgentGetInput),
  agent_search: Schema.decodeUnknownEffect(AgentSearchInput),
  agent_create: Schema.decodeUnknownEffect(AgentCreateInput),
  agent_update: Schema.decodeUnknownEffect(AgentUpdateInput),
  agent_delete: Schema.decodeUnknownEffect(AgentDeleteInput),
  bot_create: Schema.decodeUnknownEffect(BotCreateInput),
  bot_update: Schema.decodeUnknownEffect(BotUpdateInput),
  agent_preset_apply: Schema.decodeUnknownEffect(ApplyRecommendedPresetInput),
  agent_run_get: Schema.decodeUnknownEffect(AgentRunGetInput),
  agent_run_search: Schema.decodeUnknownEffect(AgentRunSearchInput),
  agent_run_transcript: Schema.decodeUnknownEffect(AgentRunTranscriptInput),
  agent_run_stop: Schema.decodeUnknownEffect(AgentRunStopInput),
  agent_run_message: Schema.decodeUnknownEffect(AgentRunMessageInput),
  instructions_get: Schema.decodeUnknownEffect(InstructionsGetInput),
  instructions_update: Schema.decodeUnknownEffect(InstructionsUpdateInput),
  instructions_history: Schema.decodeUnknownEffect(InstructionsHistoryInput),
  instructions_revert: Schema.decodeUnknownEffect(InstructionsRevertInput),
} as const;

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/**
 * A dry run looks like success to a model, which then tells the person the
 * task exists. Say plainly that nothing was saved, and why.
 */
function withDryRunNotice(
  result: { readonly isError: boolean; readonly text: string },
  context: TaskToolInvocationContext,
): { readonly isError: boolean; readonly text: string } {
  if (result.isError) return result;
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.text);
  } catch {
    return result;
  }
  if (typeof parsed !== "object" || parsed === null || !("dryRun" in parsed)) return result;
  const notice =
    context.interactionMode === "plan"
      ? "Plan mode: nothing was saved. Switch the chat out of Plan mode to create or change tasks."
      : "Nothing was saved: this caller can only read tasks. Ask in an Evie chat to make changes.";
  return { ...result, text: json({ notice, ...parsed }) };
}

const TRANSCRIPT_ENTRY_MAX_CHARS = 4_000;

function truncateText(text: string, limit: number): string {
  return text.length > limit
    ? `${text.slice(0, limit)}… [truncated ${text.length - limit} chars]`
    : text;
}

type TranscriptEntry =
  | {
      readonly type: "message";
      readonly role: string;
      readonly text: string;
      readonly createdAt: string;
    }
  | {
      readonly type: "activity";
      readonly kind: string;
      readonly summary: string;
      readonly createdAt: string;
    };

/** The v2 thread records a transcript reads. */
type TranscriptThread = Pick<OrchestrationV2ThreadProjection, "messages" | "turnItems" | "runs">;

function buildAgentRunTranscript(
  run: TaskAgentRun,
  thread: TranscriptThread,
  input: AgentRunTranscriptInput,
) {
  const iso = (value: DateTime.DateTime) => DateTime.formatIso(DateTime.toUtc(value));
  const entries: TranscriptEntry[] = [
    ...thread.messages.map((message) => ({
      type: "message" as const,
      role: message.role,
      text: message.text,
      createdAt: iso(message.createdAt),
    })),
    // Tool calls, approvals and other turn items stand in for V1 activities.
    ...(input.includeActivities === false
      ? []
      : thread.turnItems
          .filter((item) => item.type !== "user_message" && item.type !== "assistant_message")
          .map((item) => ({
            type: "activity" as const,
            kind: item.type,
            summary: item.title ?? item.type,
            createdAt: iso(item.startedAt ?? item.updatedAt),
          }))),
  ].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  // Walk newest first so the character budget keeps the most recent entries.
  let budget = input.maxChars ?? 20_000;
  const kept: TranscriptEntry[] = [];
  for (const entry of entries.slice(-(input.tail ?? 40)).toReversed()) {
    if (budget <= 0) break;
    const limit = Math.min(TRANSCRIPT_ENTRY_MAX_CHARS, budget);
    const truncated =
      entry.type === "message"
        ? { ...entry, text: truncateText(entry.text, limit) }
        : { ...entry, summary: truncateText(entry.summary, limit) };
    budget -= truncated.type === "message" ? truncated.text.length : truncated.summary.length;
    kept.unshift(truncated);
  }
  return {
    run,
    failureReason: thread.runs.some((v2Run) => v2Run.status === "failed")
      ? (thread.turnItems
          .flatMap((item) =>
            item.type === "error" && item.status === "failed" && item.parentItemId === null
              ? [item.failure.message]
              : [],
          )
          .at(-1) ?? "A run on this thread failed; see the transcript entries.")
      : null,
    olderEntriesOmitted: kept.length < entries.length,
    entries: kept,
  };
}

const INSTRUCTION_FIELD_USE: Record<InstructionsField, string> = {
  allChats:
    "Settings → Instructions → All chats (the core customInstructions setting). Part of the prompt of every chat and every task-agent run, in every harness.",
  taskCreation: "Returned by task_context; guidance for task_create.",
  agentCreation: "Returned by task_context; guidance for agent_create and agent_update.",
  automationCreation: "Returned by task_context; guidance for automation_create.",
  taskExecution: "Part of the prompt of every task-agent run.",
};

const PROJECT_FIELD_NOTE =
  "This project's text is added after the global text, under a heading, for tasks in this project.";

const ALL_CHATS_IS_GLOBAL =
  "allChats is global: every chat gets it, and a project has no allChats text. Leave out projectId to read or edit it.";

/** Above this, allChats or taskExecution noticeably grows every prompt they are part of. */
const EVERY_PROMPT_LARGE_CHARS = 2_000;
const CHANGE_EXCERPT_MAX_CHARS = 600;

/** The edited span between the common prefix and suffix, enough for a one-line report. */
function describeInstructionsChange(field: InstructionsField, previous: string, next: string) {
  let prefix = 0;
  while (prefix < previous.length && prefix < next.length && previous[prefix] === next[prefix])
    prefix += 1;
  let suffix = 0;
  while (
    suffix < previous.length - prefix &&
    suffix < next.length - prefix &&
    previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  )
    suffix += 1;
  const removed = previous.slice(prefix, previous.length - suffix);
  const added = next.slice(prefix, next.length - suffix);
  return {
    field,
    previousLength: previous.length,
    newLength: next.length,
    removed: truncateText(removed, CHANGE_EXCERPT_MAX_CHARS),
    added: truncateText(added, CHANGE_EXCERPT_MAX_CHARS),
    ...((field === "taskExecution" || field === "allChats") &&
    next.length > EVERY_PROMPT_LARGE_CHARS
      ? {
          warning: `${field} is now ${next.length} characters and is part of ${field === "allChats" ? "every chat's and every task-agent run's" : "every task-agent run's"} prompt. Tell the user it is getting large.`,
        }
      : {}),
  };
}

function instructionsChangeView(change: TaskPromptSettingsChange) {
  return {
    changeId: change.id,
    ...(change.projectId === null ? {} : { projectId: change.projectId }),
    revision: change.revision,
    field: change.field,
    previousText: change.previousText,
    newText: change.newText,
    reason: change.reason,
    source:
      change.source === "settings-page"
        ? "settings page"
        : change.source === "mcp"
          ? "MCP client"
          : change.source,
    threadId: change.threadId,
    runId: change.runId,
    revertsChangeId: change.revertsChangeId,
    createdAt: change.createdAt,
  };
}

function dryRun(context: TaskToolInvocationContext): boolean {
  // The host resolves the active interaction mode and supplies its effective
  // safety policy. Missing policy fails closed for older or unknown callers.
  return context.mutationPolicy !== "allow";
}

/**
 * Why the caller may not start or continue a run in these modes, or null: the calling thread's
 * run must be live, and the run it starts may not have a broader runtime or interaction mode
 * than the caller's own (`resolveRuntimeMode`). People acting in the app are not limited.
 */
function runStartRefusal(
  context: TaskToolInvocationContext,
  target: RunModes,
  action: string,
): string | null {
  const byPerson = "A person can do this in the Tasks view.";
  const ceiling = callerRunModes(context);
  if (ceiling === null) {
    return `${action} needs an active run in the calling thread. ${byPerson}`;
  }
  switch (broaderRunMode(target, ceiling)) {
    case "runtimeMode":
      return `${action} would need more permissions (${target.runtimeMode}) than this chat has (${ceiling.runtimeMode}). ${byPerson}`;
    case "interactionMode":
      return `${action} would run in a broader mode (${target.interactionMode}) than this chat's (${ceiling.interactionMode}). ${byPerson}`;
    case null:
      return null;
  }
}

/** The modes of the caller's live run: the most a run it starts may use. Null when not live. */
function callerRunModes(context: TaskToolInvocationContext): RunModes | null {
  if (context.live !== true || context.runtimeMode === undefined) return null;
  return {
    runtimeMode: context.runtimeMode,
    interactionMode: context.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
  };
}

/** Who a tool call acts as in task history: the calling task-agent run, else the calling thread. */
function toolActor(context: TaskToolInvocationContext, callerRun: TaskAgentRun | null): TaskActor {
  if (callerRun !== null) return { type: "agent-run", agentRunId: callerRun.id };
  return context.threadId ? { type: "thread", threadId: context.threadId } : { type: "server" };
}

/** A task task_create stores: the item's fields in the resolved project, from the calling thread. */
function newTask(
  item: TaskToolCreateItem,
  input: {
    readonly id: TaskId;
    readonly projectId: PersistTaskInput["projectId"];
    readonly timestamp: string;
    readonly context: TaskToolInvocationContext;
  },
): PersistTaskInput {
  const threadId = input.context.threadId ?? null;
  return {
    id: input.id,
    projectId: input.projectId,
    title: item.title,
    description: item.description,
    output: item.output ?? null,
    status: item.status,
    priority: item.priority ?? null,
    createdBy: item.createdBy ?? "agent",
    assigneeAgentRunId: item.assigneeAgentRunId ?? null,
    originThreadId: threadId,
    // The calling thread is the chat its runs report back to. A thread id the
    // caller passes may be copied from history, as in a fork of the chat that
    // created earlier tasks, and would send the reports there. null opts out.
    sourceThreadId: item.sourceThreadId === null ? null : (threadId ?? item.sourceThreadId ?? null),
    sourceRunId: item.sourceRunId ?? null,
    metadata: item.metadata ?? null,
    tags: item.tags ?? [],
    notBefore: item.notBefore ?? null,
    createdAt: input.timestamp,
    updatedAt: input.timestamp,
    archivedAt: null,
    audience: item.audience,
    ...(item.kind !== undefined ? { kind: item.kind } : {}),
  };
}

/**
 * task_create refuses a task without an audience before decoding, with this
 * instead of a schema error: the agent must decide whose task it is.
 */
const AUDIENCE_REQUIRED =
  'audience is required: person when the user does the task themselves (they asked for it as theirs: "for me", "my task", "I\'ll do it", "remind me"), agent when an agent does it. A routine is always person.';

const lacksAudience = (raw: unknown) =>
  typeof raw === "object" && raw !== null && (raw as { audience?: unknown }).audience === undefined;

/** Where task_create's tasks show, so a caller sees at once whose task it made. */
const SHOWN_IN: Record<TaskAudience, string> = {
  person:
    "Person task: shown in the user's planner (Me), not in the agents' table. No agent starts on it by status.",
  agent:
    "Agent task: shown in the agents' table (Workers), not in the user's planner. Agents start on it by their triggers.",
};

/** The top-level task_create arguments that go with a tasks list. */
const TASK_CREATE_BATCH_KEYS = new Set(["tasks", "projectId", "workspaceRoot"]);

function patchTask(existing: Task, update: TaskUpdateInput, updatedAt: string): Task {
  return {
    ...existing,
    ...(update.projectId !== undefined ? { projectId: update.projectId } : {}),
    ...(update.audience !== undefined ? { audience: update.audience } : {}),
    ...(update.kind !== undefined ? { kind: update.kind } : {}),
    ...(update.title !== undefined ? { title: update.title } : {}),
    ...(update.description !== undefined ? { description: update.description } : {}),
    ...(update.output !== undefined ? { output: update.output } : {}),
    ...(update.status !== undefined ? { status: update.status } : {}),
    ...(update.priority !== undefined ? { priority: update.priority } : {}),
    ...(update.assigneeAgentRunId !== undefined
      ? { assigneeAgentRunId: update.assigneeAgentRunId }
      : {}),
    ...(update.sourceThreadId !== undefined ? { sourceThreadId: update.sourceThreadId } : {}),
    ...(update.sourceRunId !== undefined ? { sourceRunId: update.sourceRunId } : {}),
    ...(update.metadata !== undefined ? { metadata: update.metadata } : {}),
    ...(update.tags !== undefined ? { tags: update.tags } : {}),
    ...(update.notBefore !== undefined ? { notBefore: update.notBefore } : {}),
    updatedAt,
  };
}

export type AgentCreateModelDecision =
  | { readonly ok: true; readonly modelSelection: ModelSelection }
  | { readonly ok: false; readonly reason: "missing-explicit-selection" | "unresolved-selection" };

function resolveAgentCreateModelDecision(
  input: AgentCreateInput,
  resolvedModel: ModelSelection | undefined,
): AgentCreateModelDecision {
  const explicitModelSelection = input.modelSelection ?? input.config?.modelSelection;
  if (explicitModelSelection) return { ok: true, modelSelection: explicitModelSelection };
  if (input.modelAlias === undefined) return { ok: false, reason: "missing-explicit-selection" };
  return resolvedModel
    ? { ok: true, modelSelection: resolvedModel }
    : { ok: false, reason: "unresolved-selection" };
}

/** Undefined when the given modelAlias did not resolve: keeping the old model would hide that. */
function resolveAgentUpdateModelSelection(
  input: AgentUpdateInput,
  existing: ModelSelection,
  resolvedModel: ModelSelection | undefined,
): ModelSelection | undefined {
  const explicit = input.modelSelection ?? input.config?.modelSelection;
  if (explicit) return explicit;
  return input.modelAlias !== undefined ? resolvedModel : existing;
}

const WRITE_TASK_TOOL_NAMES = new Set(
  TASK_TOOL_SPECS.filter((spec) => spec.mutation === "write").map((spec) => spec.name),
);

function hasAgentConfigPatch(input: AgentCreateInput | AgentUpdateInput) {
  return (
    input.config !== undefined ||
    input.modelSelection !== undefined ||
    input.modelAlias !== undefined ||
    input.role !== undefined ||
    input.runtimeMode !== undefined ||
    input.interactionMode !== undefined ||
    input.readOnly !== undefined ||
    input.releaseStatuses !== undefined ||
    input.maxEscalationsPerTask !== undefined ||
    input.tools !== undefined ||
    input.skills !== undefined ||
    input.instructions !== undefined
  );
}

function buildAgentConfig(input: {
  readonly name: string;
  readonly existing?: TaskAgent["config"];
  readonly modelSelection: TaskAgent["config"]["modelSelection"];
  readonly patch: AgentCreateInput | AgentUpdateInput;
}): TaskAgent["config"] {
  const base = input.patch.config ?? input.existing;
  const runtimeMode = input.patch.runtimeMode ?? base?.runtimeMode;
  const interactionMode = input.patch.interactionMode ?? base?.interactionMode;
  const readOnly = input.patch.readOnly ?? base?.readOnly;
  const releaseStatuses = input.patch.releaseStatuses ?? base?.releaseStatuses;
  const maxEscalationsPerTask = input.patch.maxEscalationsPerTask ?? base?.maxEscalationsPerTask;
  const tools = input.patch.tools ?? base?.tools;
  const skills = input.patch.skills ?? base?.skills;
  return {
    role: input.patch.role ?? base?.role ?? input.name,
    modelSelection: input.modelSelection,
    instructions:
      input.patch.instructions ??
      base?.instructions ??
      `Run tasks assigned to the "${input.name}" agent. Update task status and append an outcome note.`,
    ...(runtimeMode !== undefined ? { runtimeMode } : {}),
    ...(interactionMode !== undefined ? { interactionMode } : {}),
    ...(readOnly !== undefined ? { readOnly } : {}),
    ...(releaseStatuses !== undefined ? { releaseStatuses } : {}),
    ...(maxEscalationsPerTask !== undefined ? { maxEscalationsPerTask } : {}),
    ...(tools !== undefined ? { tools } : {}),
    ...(skills !== undefined ? { skills } : {}),
  };
}

const make = Effect.gen(function* () {
  const repository = yield* TaskRepository;
  const promptSettings = yield* TaskPromptSettingsStore;
  const resolver = yield* TaskToolContextResolver;
  const taskAgents = yield* TaskAgentService;
  const projects = yield* ProjectStoreV2;
  const threads = yield* ThreadManagementService;
  const bots = yield* BotService;
  const crypto = yield* SecureRandom.SecureRandom;
  const sourceWake = yield* Effect.serviceOption(TaskSourceWake);
  const providerRegistry = yield* Effect.serviceOption(ProviderRegistry);
  const botWorkspaces = yield* Effect.serviceOption(BotWorkspaceService);
  const now = Effect.map(DateTime.now, DateTime.formatIso);
  const randomId = (prefix: string) =>
    crypto.uuidV4().pipe(Effect.map((uuid) => `${prefix}-${uuid}`));
  const notABot = (id: TaskAgentId) =>
    repository
      .getAgentById({ id })
      .pipe(
        Effect.map((agent) =>
          Option.isSome(agent)
            ? `${agent.value.name} is a worker, not a bot. Use agent_update for it.`
            : `Bot '${id}' was not found.`,
        ),
      );
  /**
   * Same rule as `instructionsWriteAccess`: unattended task-agent runs read untrusted content
   * and cannot create or edit bots unless explicitly opted in.
   */
  const botWriteAccess = Effect.fn("TaskToolService.botWriteAccess")(function* (
    name: string,
    context: TaskToolInvocationContext,
  ) {
    const run = context.threadId
      ? yield* repository.findLatestAgentRunByThreadId({ threadId: context.threadId })
      : Option.none<TaskAgentRun>();
    if (Option.isNone(run)) return null;
    const agent = yield* repository.getAgentById({ id: run.value.agentId });
    if (Option.isSome(agent) && (agent.value.config.tools ?? []).includes(name)) return null;
    return `Task-agent run '${run.value.id}' cannot create or edit bots: a run may be acting on untrusted content. This also applies after the run ended. Put the suggested change in your task output instead. A person can allow this agent by adding '${name}' to its tools. This guards against accidental or injected writes; it is not a security boundary.`;
  });
  const botEditRefusal = Effect.fn("TaskToolService.botEditRefusal")(function* (
    context: TaskToolInvocationContext,
    existingBot: Bot,
    existingConfig: TaskAgent["config"],
    nextConfig: TaskAgent["config"],
  ) {
    // Check existing config, requested config, and the live chat's current modes (a mode
    // picked in the bot chat's composer can exceed the saved config).
    const botChat = yield* threads
      .getThreadShell(existingBot.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    return (
      runStartRefusal(context, agentRunModes(existingConfig), "Changing a bot") ??
      runStartRefusal(context, agentRunModes(nextConfig), "Changing a bot") ??
      runStartRefusal(
        context,
        botChat ?? { runtimeMode: "full-access", interactionMode: "default" },
        "Changing a bot",
      )
    );
  });

  const wakeBlocked = (input: WakeTaskBlockedInput): Effect.Effect<boolean> => {
    if (Option.isSome(sourceWake)) {
      return sourceWake.value.wakeTaskBlocked(input);
    }
    const targetThreadId = input.task.rootThreadId ?? input.task.sourceThreadId;
    if (targetThreadId === null) return Effect.succeed(false);
    return threads
      .dispatch({
        type: "message.dispatch",
        createdBy: "agent",
        creationSource: "server",
        commandId: CommandId.make(`task-gate-wake:${input.commandKey}`),
        threadId: targetThreadId,
        messageId: MessageId.make(`message:task-gate-wake:${input.commandKey}`),
        ...(input.senderThreadId != null ? { senderThreadId: input.senderThreadId } : {}),
        text: [
          `Task "${input.task.title}" (${input.task.id}) is now ${input.task.status}:`,
          input.reason,
          "Read the task with task_get to inspect its history and decide the next step.",
        ].join("\n"),
        attachments: [],
        notification: {
          source: {
            kind: "task_agent_run",
            tasks: [{ id: input.task.id, title: input.task.title, status: input.task.status }],
          },
          outcome: "updated",
          summary: input.summary.slice(0, 120),
        },
        dispatchMode: { type: "queue_after_active" },
      })
      .pipe(
        Effect.as(true),
        Effect.catchCause(() => Effect.succeed(false)),
      );
  };

  const validateAgentGates = Effect.fn("TaskToolService.validateAgentGates")(function* (
    candidate: TaskAgent,
  ) {
    const releaseError = validateAgentReleaseStatuses(candidate.config.releaseStatuses);
    if (releaseError !== null) return releaseError;
    if (candidate.config.readOnly === true) {
      const providers = Option.isSome(providerRegistry)
        ? yield* providerRegistry.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
        : undefined;
      const readOnlyError = validateReadOnlyAgentConfig({
        config: candidate.config,
        providers,
      });
      if (readOnlyError !== null) return readOnlyError;
    }
    const existingAgents = yield* repository.listAllAgents();
    return validateEscalationAgentConfig({ candidate, existingAgents });
  });
  /**
   * Bots are agents underneath, so their configs pass the same batch 2 gates. The escalation
   * gate is left out on purpose: a bot carries only its own `bot:<id>` tag and never escalates,
   * so neither side of an escalation handoff can be a bot.
   */
  const validateBotGates = Effect.fn("TaskToolService.validateBotGates")(function* (
    config: TaskAgent["config"],
  ) {
    const releaseError = validateAgentReleaseStatuses(config.releaseStatuses);
    if (releaseError !== null) return releaseError;
    if (config.readOnly !== true) return null;
    const providers = Option.isSome(providerRegistry)
      ? yield* providerRegistry.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    return validateReadOnlyAgentConfig({ config, providers });
  });
  /**
   * A run thread writes instructions only when its latest run's agent lists the tool: runs read
   * untrusted content, so an injected "add to the instructions" must not rewrite everyone's rules.
   * Chats and the loopback bridge may write. This guards against accidents, not a boundary.
   */
  const instructionsWriteAccess = Effect.fn("TaskToolService.instructionsWriteAccess")(function* (
    name: string,
    context: TaskToolInvocationContext,
  ) {
    const run = context.threadId
      ? yield* repository.findLatestAgentRunByThreadId({ threadId: context.threadId })
      : Option.none<TaskAgentRun>();
    const origin: TaskPromptChangeOrigin = {
      source: context.threadId ? "thread" : context.source === "mcp" ? "mcp" : "unknown",
      threadId: context.threadId ?? null,
      runId: Option.isSome(run) ? run.value.id : null,
    };
    if (Option.isNone(run)) return { origin, refusal: null };
    const agent = yield* repository.getAgentById({ id: run.value.agentId });
    const allowed = Option.isSome(agent) && (agent.value.config.tools ?? []).includes(name);
    return {
      origin,
      refusal: allowed
        ? null
        : `Task-agent run '${run.value.id}' cannot change the shared task instructions: they apply to every agent, and a run may be acting on untrusted content. This also applies after the run ended. Put the suggested change in your task output instead. A person can allow this agent by adding '${name}' to its tools. This guards against accidental or injected writes; it is not a security boundary.`,
    };
  });

  /**
   * The project an instructions tool targets: null for the global texts. A
   * deleted project's texts are kept but cannot be read or edited here.
   */
  const instructionsProject = (projectId: string | undefined) =>
    projectId === undefined
      ? Effect.succeed({ project: null, error: null })
      : projects.getShell(ProjectId.make(projectId)).pipe(
          Effect.orElseSucceed(() => Option.none()),
          Effect.map((project) =>
            Option.isSome(project)
              ? { project: { id: project.value.id, title: project.value.title }, error: null }
              : {
                  project: null,
                  error: `Project '${projectId}' was not found. Use task_context with include ["projects"] to list projects.`,
                },
          ),
        );

  /**
   * Archived tasks an agent may not unarchive, with the reason: unarchiving would start an enabled
   * agent this caller may not start (see `runStartRefusal`). Checked as if notBefore had passed,
   * since a postponed task starts its agents later without asking again.
   */
  const unarchiveRefusals = Effect.fn("TaskToolService.unarchiveRefusals")(function* (
    ids: ReadonlyArray<TaskId>,
    context: TaskToolInvocationContext,
  ) {
    const refusals = new Map<TaskId, string>();
    const agents = (yield* repository.listAllAgents()).filter(agentWorks);
    if (agents.length === 0) return refusals;
    for (const id of new Set(ids)) {
      const task = Option.getOrNull(yield* repository.getById({ id }));
      if (task === null || task.archivedAt === null) continue;
      for (const agent of agents) {
        if (!startsForTask(agent, { ...task, archivedAt: null }, Number.POSITIVE_INFINITY))
          continue;
        const refusal = runStartRefusal(
          context,
          agentRunModes(agent.config),
          `Unarchiving it starts agent '${agent.name}' (${agent.id}), which`,
        );
        if (refusal !== null) {
          refusals.set(id, refusal);
          break;
        }
      }
    }
    return refusals;
  });

  /**
   * task_create with a list: every item is checked before anything is written, then all are
   * stored in one transaction in list order, so each lands above the one before it (a queue
   * runs from the bottom, in list order). Agents start per task after the commit.
   */
  // Gate 1 for task_create: a worker thread (even after its run ended) gets the same status
  // ceiling when an existing id rewrites a task, and may not create one already terminal.
  const workerCreateRefusal = Effect.fn("TaskToolService.workerCreateRefusal")(function* (
    tasks: ReadonlyArray<{ readonly id: TaskId; readonly status: string }>,
    context: TaskToolInvocationContext,
  ) {
    if (context.threadId === undefined) return null;
    const run = Option.getOrNull(
      yield* repository.findLatestAgentRunByThreadId({ threadId: context.threadId }),
    );
    if (run === null) return null;
    for (const task of tasks) {
      const existing = yield* repository.getById({ id: task.id });
      if (Option.isSome(existing)) {
        const refusal = validateWorkerStatusTransition({
          task: existing.value,
          nextStatus: task.status,
          callerRun: run,
          agent: Option.getOrNull(yield* repository.getAgentById({ id: run.agentId })),
          workflowVersion: yield* repository.workflowVersion(),
        });
        if (refusal !== null) return `${refusal} No task was changed.`;
        continue;
      }
      if (isTerminalTaskStatus(task.status))
        return `Worker run '${run.id}' cannot create task '${task.id}' in terminal status "${task.status}". Only the user or main thread can mark a task Done or Cancelled. No task was created.`;
    }
    return null;
  });

  const resolveBotDispatchTarget = Effect.fn("TaskToolService.resolveBotDispatchTarget")(
    function* (input: {
      readonly tags: ReadonlyArray<string>;
      readonly metadata: unknown;
      readonly resolvedProjectId: ProjectId;
      readonly explicitProject: boolean;
      readonly context: TaskToolInvocationContext;
      readonly botsList: ReadonlyArray<Bot>;
      readonly privateWorkspaceIds: ReadonlySet<ProjectId>;
    }) {
      const explicitBotId =
        typeof input.metadata === "object" &&
        input.metadata !== null &&
        "botId" in input.metadata &&
        typeof (input.metadata as { readonly botId?: unknown }).botId === "string"
          ? (input.metadata as { readonly botId: string }).botId
          : null;
      const matchedBots = input.botsList.filter(
        (bot) =>
          input.tags.includes(`bot:${bot.agent.id}`) &&
          (explicitBotId === null || explicitBotId === bot.agent.id),
      );
      if (matchedBots.length !== 1) {
        return { projectId: input.resolvedProjectId, metadata: input.metadata };
      }
      const targetBot = matchedBots[0]!;
      if (targetBot.allowedProjectIds.includes(input.resolvedProjectId)) {
        return { projectId: input.resolvedProjectId, metadata: input.metadata };
      }
      const targetIsPrivate = input.privateWorkspaceIds.has(targetBot.projectId);
      const resolvedIsPrivate = input.privateWorkspaceIds.has(input.resolvedProjectId);
      if (targetIsPrivate && !resolvedIsPrivate) {
        return { projectId: input.resolvedProjectId, metadata: input.metadata };
      }
      const callerBot =
        input.context.threadId !== undefined
          ? yield* bots.forThread(input.context.threadId).pipe(Effect.orElseSucceed(() => null))
          : null;
      const isSelfExplicitOutside =
        input.explicitProject &&
        callerBot !== null &&
        callerBot.agent.id === targetBot.agent.id &&
        !targetIsPrivate;
      if (isSelfExplicitOutside) {
        return { projectId: input.resolvedProjectId, metadata: input.metadata };
      }
      const metadata =
        !resolvedIsPrivate && input.resolvedProjectId !== targetBot.projectId
          ? typeof input.metadata === "object" &&
            input.metadata !== null &&
            !Array.isArray(input.metadata)
            ? { ...input.metadata, requestedProjectId: input.resolvedProjectId }
            : { requestedProjectId: input.resolvedProjectId }
          : input.metadata;
      return { projectId: targetBot.projectId, metadata };
    },
  );

  const loadBotRoutingState = Effect.fn("TaskToolService.loadBotRoutingState")(function* (
    items: ReadonlyArray<{ readonly tags?: ReadonlyArray<string> | undefined }>,
  ) {
    const hasBotTag = items.some((item) => (item.tags ?? []).some((tag) => tag.startsWith("bot:")));
    if (!hasBotTag) {
      return {
        botsList: [] as ReadonlyArray<Bot>,
        privateWorkspaceIds: new Set<ProjectId>() as ReadonlySet<ProjectId>,
      };
    }
    const botsList = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const privateIds = Option.isSome(botWorkspaces)
      ? yield* botWorkspaces.value.listPrivateWorkspaceIds.pipe(
          Effect.orElseSucceed(() => [] as ReadonlyArray<ProjectId>),
        )
      : [];
    return {
      botsList,
      privateWorkspaceIds: new Set<ProjectId>(privateIds) as ReadonlySet<ProjectId>,
    };
  });

  const createTasks = Effect.fn("TaskToolService.createTasks")(function* (
    args: Record<string, unknown>,
    context: TaskToolInvocationContext,
  ) {
    const input = yield* decoders.task_create_batch(args);
    const misplaced = Object.keys(args).filter((key) => !TASK_CREATE_BATCH_KEYS.has(key));
    if (misplaced.length > 0)
      return {
        isError: true,
        text: `With tasks, every task's fields go inside its item. Move ${misplaced.join(", ")} into the items. No task was created.`,
      };
    if (input.tasks.length === 0 || input.tasks.length > TASK_CREATE_BATCH_LIMIT)
      return {
        isError: true,
        text: `tasks takes 1 to ${TASK_CREATE_BATCH_LIMIT} tasks; got ${input.tasks.length}. No task was created.`,
      };
    const items: TaskToolCreateItem[] = [];
    for (const [index, raw] of input.tasks.entries()) {
      const title =
        typeof raw === "object" && raw !== null && "title" in raw ? raw.title : undefined;
      const named = `tasks[${index}]${typeof title === "string" ? ` (${JSON.stringify(title)})` : ""}`;
      if (lacksAudience(raw))
        return {
          isError: true,
          text: `${named} is invalid: ${AUDIENCE_REQUIRED}\nNo task was created.`,
        };
      const item = yield* Effect.result(decoders.task_create_item(raw));
      if (Result.isFailure(item))
        return {
          isError: true,
          text: `${named} is invalid: ${item.failure.message}\nNo task was created.`,
        };
      const invalid =
        taskKindAudienceError(item.success.kind ?? "task", item.success.audience) ??
        personTaskStatusError(item.success.audience, item.success.status);
      if (invalid !== null)
        return {
          isError: true,
          text: `${named} is invalid: ${invalid}\nNo task was created.`,
        };
      items.push(item.success);
    }
    const ids = items.flatMap((item) => (item.id === undefined ? [] : [item.id]));
    const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
    if (repeated !== undefined)
      return {
        isError: true,
        text: `Task id '${repeated}' appears more than once in tasks. No task was created.`,
      };
    const resolution = yield* resolver.resolve({
      args: {
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
      },
      invocationContext: context,
    });
    if (!resolution.resolvedProject)
      return {
        isError: true,
        text: json({
          error:
            "Couldn't tell which project this belongs to, so no task was created. Name the project, or start from a chat inside it.",
          resolution,
        }),
      };
    const projectId = resolution.resolvedProject.project.id;
    const explicitProject = input.projectId !== undefined || input.workspaceRoot !== undefined;
    const { botsList, privateWorkspaceIds } = yield* loadBotRoutingState(items);
    const timestamp = yield* now;
    const tasks: PersistTaskInput[] = [];
    for (const item of items) {
      const routed = yield* resolveBotDispatchTarget({
        tags: item.tags ?? [],
        metadata: item.metadata ?? null,
        resolvedProjectId: projectId,
        explicitProject,
        context,
        botsList,
        privateWorkspaceIds,
      });
      tasks.push(
        newTask(
          { ...item, metadata: routed.metadata },
          {
            id: item.id ?? TaskId.make(yield* randomId("task")),
            projectId: routed.projectId,
            timestamp,
            context,
          },
        ),
      );
    }
    if (dryRun(context))
      return {
        isError: false,
        text: json({ dryRun: true, tasks, resolution: compactTaskToolContext(resolution) }),
      };
    const createRefusal = yield* workerCreateRefusal(tasks, context);
    if (createRefusal !== null) return { isError: true, text: createRefusal };
    const callerRun = context.threadId
      ? Option.getOrNull(
          yield* repository.findActiveAgentRunByThreadId({ threadId: context.threadId }),
        )
      : null;
    const actor = toolActor(context, callerRun);
    const saved = yield* repository.withChangeTransaction(
      Effect.forEach(tasks, (task) => repository.upsert({ ...task, actor })),
    );
    for (const task of saved) yield* taskAgents.scheduleTaskChanged({ task, reason: "created" });
    // The caller wrote the descriptions; echoing them back would only cost tokens.
    const audiences = [...new Set(saved.map(({ audience }) => audience))];
    return {
      isError: false,
      text: json({
        shownIn: Object.fromEntries(audiences.map((audience) => [audience, SHOWN_IN[audience]])),
        tasks: saved.map(({ id, rank, title, status, audience, tags, notBefore }) => ({
          id,
          rank,
          title,
          status,
          audience,
          tags,
          notBefore,
        })),
      }),
    };
  });

  const call: TaskToolServiceShape["call"] = Effect.fn("TaskToolService.call")(
    function* ({ name, args: rawArgs, context }) {
      // Gate 2: read-only worker threads are refused every write MCP tool at the server boundary.
      if (WRITE_TASK_TOOL_NAMES.has(name) && context.threadId !== undefined) {
        const flagged = yield* isReadOnlyThread(context.threadId);
        const latestRun = Option.getOrNull(
          yield* repository.findLatestAgentRunByThreadId({ threadId: context.threadId }),
        );
        const latestAgent =
          latestRun !== null
            ? Option.getOrNull(yield* repository.getAgentById({ id: latestRun.agentId }))
            : null;
        if (flagged || latestAgent?.config.readOnly === true) {
          return {
            isError: true,
            text: readOnlyWriteToolRefusal(name, latestRun?.id),
          };
        }
      }
      const isDryRun = dryRun(context);
      // Not a field of any input: it only picks the reply's shape.
      const { verbose, ...args } = rawArgs;
      const full = verbose === true;
      switch (name) {
        case "task_context": {
          const input = yield* decoders.task_context(args);
          const include = input.include ?? [];
          const resolution = yield* resolver.resolve({ args: input, invocationContext: context });
          // The task's target project, which may differ from the chat's.
          const project = resolution.resolvedProject?.project;
          const guidance = composeTaskPromptSettings(
            yield* promptSettings.get,
            project === undefined
              ? null
              : {
                  title: project.title,
                  settings: (yield* promptSettings.getProject(project.id)).settings,
                },
          );
          return {
            isError: false,
            text: json({
              ...compactTaskToolContext(resolution, include),
              ...(project === undefined ? {} : yield* projectAgentQueues(repository, project.id)),
              // Creating tasks is the common case; the other texts come on request.
              promptGuidance: {
                taskCreation: guidance.taskCreation,
                ...(include.includes("agentCreation")
                  ? { agentCreation: guidance.agentCreation, taskExecution: guidance.taskExecution }
                  : {}),
                ...(include.includes("automationCreation")
                  ? { automationCreation: guidance.automationCreation }
                  : {}),
              },
              promptGuidanceEditing: PROMPT_GUIDANCE_EDITING,
              promptGuidanceScheduling: PROMPT_GUIDANCE_SCHEDULING,
              triggerRules: TASK_TRIGGER_RULES,
            }),
          };
        }
        case "task_get": {
          const input = yield* decoders.task_get(args);
          const task = yield* repository.getById(input);
          return Option.isSome(task)
            ? { isError: false, text: json({ task: task.value }) }
            : { isError: true, text: `Task '${input.id}' was not found.` };
        }
        case "task_search": {
          const input = yield* decoders.task_search(args);
          // Agents look for their own queue: person tasks only when asked for.
          // Routines are person tasks, so asking for them searches every audience.
          const audience =
            input.audience ?? (input.kind === undefined || input.kind === "task" ? "agent" : "all");
          return {
            isError: false,
            text: json({ tasks: yield* repository.search({ ...input, audience }) }),
          };
        }
        case "task_create": {
          if (args.tasks !== undefined) return yield* createTasks(args, context);
          if (lacksAudience(args))
            return { isError: true, text: `${AUDIENCE_REQUIRED} No task was created.` };
          const input = yield* decoders.task_create(args);
          const invalid =
            taskKindAudienceError(input.kind ?? "task", input.audience) ??
            personTaskStatusError(input.audience, input.status);
          if (invalid !== null) return { isError: true, text: `${invalid} No task was created.` };
          const resolution = yield* resolver.resolve({
            args: {
              ...(input.projectId ? { projectId: input.projectId } : {}),
              ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
            },
            invocationContext: context,
          });
          if (!resolution.resolvedProject)
            return {
              isError: true,
              text: json({
                error:
                  "Couldn't tell which project this belongs to. Name the project, or start from a chat inside it.",
                resolution,
              }),
            };
          const explicitProject =
            input.projectId !== undefined || input.workspaceRoot !== undefined;
          const { botsList, privateWorkspaceIds } = yield* loadBotRoutingState([input]);
          const routed = yield* resolveBotDispatchTarget({
            tags: input.tags ?? [],
            metadata: input.metadata ?? null,
            resolvedProjectId: resolution.resolvedProject.project.id,
            explicitProject,
            context,
            botsList,
            privateWorkspaceIds,
          });
          const task = newTask(
            { ...input, metadata: routed.metadata },
            {
              id: input.id ?? TaskId.make(yield* randomId("task")),
              projectId: routed.projectId,
              timestamp: yield* now,
              context,
            },
          );
          if (isDryRun)
            return {
              isError: false,
              text: json({
                dryRun: true,
                ...(full ? { task } : shortTaskReply(task)),
                resolution: compactTaskToolContext(resolution),
              }),
            };
          const createRefusal = yield* workerCreateRefusal([task], context);
          if (createRefusal !== null) return { isError: true, text: createRefusal };
          // An existing id updates that task; a status change is the caller's.
          const callerRun = context.threadId
            ? Option.getOrNull(
                yield* repository.findActiveAgentRunByThreadId({ threadId: context.threadId }),
              )
            : null;
          const saved = yield* repository.upsert({ ...task, actor: toolActor(context, callerRun) });
          yield* taskAgents.scheduleTaskChanged({ task: saved, reason: "created" });
          const waiting = noMatchingAgentReason(
            yield* repository.listAllAgents(),
            saved,
            Date.parse(yield* now),
          );
          return {
            isError: false,
            text: json({
              audience: saved.audience,
              shownIn: SHOWN_IN[saved.audience],
              ...(waiting === null ? {} : { warning: waiting }),
              ...(full ? { task: saved } : shortTaskReply(saved)),
            }),
          };
        }
        case "task_update": {
          const input = yield* decoders.task_update(args);
          if (isDryRun) {
            const existing = yield* repository.getById({ id: input.id });
            if (Option.isNone(existing))
              return { isError: true, text: `Task '${input.id}' was not found.` };
            const task = patchTask(existing.value, input, yield* now);
            return {
              isError: false,
              text: json({
                dryRun: true,
                ...(full
                  ? { task }
                  : shortTaskReply(task, changedTaskFields(existing.value, task))),
              }),
            };
          }
          const before = yield* repository.getById({ id: input.id });
          if (Option.isNone(before))
            return { isError: true, text: `Task '${input.id}' was not found.` };
          // A status set with the update must suit the audience it ends with;
          // a task handed to a person without one reopens (see upsert).
          const invalid =
            taskKindAudienceError(
              input.kind ?? before.value.kind,
              input.audience ?? before.value.audience,
            ) ??
            (input.status !== undefined
              ? personTaskStatusError(input.audience ?? before.value.audience, input.status)
              : null);
          if (invalid !== null)
            return { isError: true, text: `${invalid} The task was not changed.` };
          // A chat acting on a stale report (a failed run it wants to retry) must not
          // relabel a task that a newer run, such as a person's Continue, already works on.
          if (input.status !== undefined && input.status !== before.value.status) {
            const active = yield* repository.listActiveAgentRunsForTask({ id: input.id });
            const run = active[0];
            if (run !== undefined && !active.some((each) => each.threadId === context.threadId))
              return {
                isError: true,
                text: `Task '${input.id}' is being worked on by run ${run.id}, started ${run.startedAt}, so its status was not changed. Read it again with task_get; message the run with agent_run_message, or stop it with task_cancel first.`,
              };
          }
          const callerRun = context.threadId
            ? Option.getOrNull(
                yield* repository.findActiveAgentRunByThreadId({ threadId: context.threadId }),
              )
            : null;
          const callerAgent =
            callerRun !== null
              ? Option.getOrNull(yield* repository.getAgentById({ id: callerRun.agentId }))
              : null;
          // Gate 1 (worker status ceiling): workers cannot mark tasks Done / Cancelled or exceed releaseStatuses.
          // A worker thread stays a worker after its run ends: releasing the task ends the run while the
          // provider turn can still call tools, so the gate keys on the thread's latest run, not an active one.
          const gateRun =
            callerRun ??
            (context.threadId
              ? Option.getOrNull(
                  yield* repository.findLatestAgentRunByThreadId({ threadId: context.threadId }),
                )
              : null);
          if (gateRun !== null && input.status !== undefined) {
            const gateAgent =
              gateRun === callerRun
                ? callerAgent
                : Option.getOrNull(yield* repository.getAgentById({ id: gateRun.agentId }));
            const workflowVersion = yield* repository.workflowVersion();
            const statusRefusal = validateWorkerStatusTransition({
              task: before.value,
              nextStatus: input.status,
              callerRun: gateRun,
              agent: gateAgent,
              workflowVersion,
            });
            if (statusRefusal !== null) {
              return { isError: true, text: statusRefusal };
            }
          }
          // Gate 1 (2-rejection circuit breaker): 2nd rejection from review auto-blocks and wakes source chat.
          const rejection =
            input.status !== undefined
              ? evaluateReviewRejection({
                  beforeStatus: before.value.status,
                  nextStatus: input.status,
                  currentRejections: before.value.reviewRejections,
                  ...(callerAgent?.config.releaseStatuses !== undefined
                    ? { extraReviewStatuses: callerAgent.config.releaseStatuses }
                    : {}),
                })
              : null;
          const autoBlockedReason =
            rejection?.autoBlocked === true
              ? `Task was rejected from review ${rejection.reviewRejections} times (limit ${REVIEW_REJECTION_BLOCK_LIMIT}) and automatically moved to ${BLOCKED_STATUS}.`
              : null;
          // A run a person's message continued was told only the earlier runs'
          // ids of its thread; claiming with one of them claims for itself.
          const requestedRun =
            callerRun !== null &&
            input.assigneeAgentRunId != null &&
            input.assigneeAgentRunId !== callerRun.id
              ? Option.getOrNull(
                  yield* repository.getAgentRunById({
                    id: TaskAgentRunId.make(input.assigneeAgentRunId),
                  }),
                )
              : null;
          const claimedUpdate =
            callerRun !== null && requestedRun?.threadId === callerRun.threadId
              ? { ...input, assigneeAgentRunId: callerRun.id }
              : input;
          const nextOutput =
            autoBlockedReason !== null
              ? (() => {
                  const base = (claimedUpdate.output ?? before.value.output)?.trim() ?? "";
                  return base.includes(autoBlockedReason)
                    ? base
                    : base
                      ? `${base}\n\n${autoBlockedReason}`
                      : autoBlockedReason;
                })()
              : undefined;
          const update =
            rejection?.autoBlocked === true
              ? {
                  ...claimedUpdate,
                  status: rejection.effectiveStatus,
                  assigneeAgentRunId: null,
                  ...(nextOutput !== undefined ? { output: nextOutput } : {}),
                }
              : claimedUpdate;
          const actor = toolActor(context, callerRun);
          const task = yield* repository.update({
            ...update,
            ...(rejection?.rejected === true
              ? { reviewRejections: rejection.reviewRejections }
              : {}),
            actor,
          });
          if (rejection?.rejected === true) {
            yield* repository.appendEvent({
              id: TaskEventId.make(yield* randomId("task-event")),
              taskId: task.id,
              kind: rejection.autoBlocked
                ? "task.review-rejection-blocked"
                : "task.review-rejected",
              payload: {
                from: before.value.status,
                requestedStatus: rejection.requestedStatus,
                effectiveStatus: rejection.effectiveStatus,
                count: rejection.reviewRejections,
                limit: REVIEW_REJECTION_BLOCK_LIMIT,
                actor,
              },
              createdAt: yield* now,
            });
            if (rejection.autoBlocked && autoBlockedReason !== null) {
              yield* wakeBlocked({
                task,
                summary: `Task "${task.title}" blocked after ${rejection.reviewRejections} review rejections`,
                reason: autoBlockedReason,
                commandKey: `review-blocked:${task.id}:${rejection.reviewRejections}`,
                senderThreadId: context.threadId ?? null,
              });
            }
          }
          yield* taskAgents.scheduleTaskChanged({
            task,
            reason: "updated",
            releasedRunId: releasedRunId({
              before: before.value,
              after: task,
              requestedAssignee: update.assigneeAgentRunId,
              callerRun,
            }),
          });
          return {
            isError: false,
            text: json(
              full
                ? {
                    task,
                    ...(rejection?.autoBlocked === true
                      ? { autoBlocked: true, reviewRejections: rejection.reviewRejections }
                      : {}),
                  }
                : {
                    ...shortTaskReply(task, changedTaskFields(before.value, task)),
                    ...(rejection?.autoBlocked === true
                      ? { autoBlocked: true, reviewRejections: rejection.reviewRejections }
                      : {}),
                  },
            ),
          };
        }
        case "task_reorder": {
          const input = yield* decoders.task_reorder(args);
          const existing = yield* repository.getById({ id: input.id });
          if (Option.isNone(existing))
            return { isError: true, text: `Task '${input.id}' was not found.` };
          if (isDryRun)
            return {
              isError: false,
              text: json({
                dryRun: true,
                task: full ? existing.value : shortTaskReply(existing.value, []).task,
                reorder: input,
              }),
            };
          const reordered = yield* repository.reorder(input);
          return {
            isError: false,
            text: json(
              full
                ? { task: reordered }
                : shortTaskReply(reordered, changedTaskFields(existing.value, reordered)),
            ),
          };
        }
        case "task_delete": {
          const input = yield* decoders.task_delete(args);
          const existing = yield* repository.getById(input);
          if (Option.isNone(existing))
            return { isError: true, text: `Task '${input.id}' was not found.` };
          if (isDryRun)
            return {
              isError: false,
              text: json({ dryRun: true, deleted: true, task: existing.value }),
            };
          yield* repository.deleteTask(input);
          yield* taskAgents.scheduleTaskChanged({ task: existing.value, reason: "deleted" });
          return { isError: false, text: json({ deleted: true, id: input.id }) };
        }
        case "task_event_append": {
          const input = yield* decoders.task_event_append(args);
          if (Option.isNone(yield* repository.getById({ id: input.taskId })))
            return { isError: true, text: `Task '${input.taskId}' was not found.` };
          const event = {
            id: input.id ?? TaskEventId.make(yield* randomId("task-event")),
            taskId: input.taskId,
            kind: input.kind,
            payload: input.payload ?? null,
            createdAt: yield* now,
          };
          return isDryRun
            ? { isError: false, text: json({ dryRun: true, event }) }
            : { isError: false, text: json({ event: yield* repository.appendEvent(event) }) };
        }
        case "task_archive":
        case "task_unarchive": {
          const input = yield* name === "task_archive"
            ? decoders.task_archive(args)
            : decoders.task_unarchive(args);
          const archived = name === "task_archive";
          if (isDryRun) {
            const refusals = archived
              ? new Map<TaskId, string>()
              : yield* unarchiveRefusals(input.ids, context);
            const results = [];
            for (const id of input.ids) {
              const refusal = refusals.get(id);
              if (refusal !== undefined) {
                results.push({ id, outcome: "refused", reason: refusal });
                continue;
              }
              const task = Option.getOrNull(yield* repository.getById({ id }));
              results.push({
                id,
                outcome:
                  task === null
                    ? "not-found"
                    : (task.archivedAt !== null) === archived
                      ? archived
                        ? "already-archived"
                        : "not-archived"
                      : archived
                        ? "archived"
                        : "unarchived",
              });
            }
            return { isError: false, text: json({ dryRun: true, results }) };
          }
          const callerRun = context.threadId
            ? Option.getOrNull(
                yield* repository.findActiveAgentRunByThreadId({ threadId: context.threadId }),
              )
            : null;
          const changed = yield* setTasksArchived(
            { repository, agents: taskAgents },
            {
              ids: input.ids,
              archived,
              reason: input.reason,
              actor: toolActor(context, callerRun),
              ...(archived
                ? {}
                : {
                    startCeiling: callerRunModes(context),
                    refusals: (ids: ReadonlyArray<TaskId>) => unarchiveRefusals(ids, context),
                  }),
            },
          );
          return { isError: false, text: json(changed) };
        }
        case "agent_get": {
          const input = yield* decoders.agent_get(args);
          const agent = yield* repository.getAgentById({ id: input.id });
          if (Option.isNone(agent))
            return { isError: true, text: `Agent '${input.id}' was not found.` };
          if (agent.value.archivedAt !== null && input.includeArchived !== true)
            return {
              isError: true,
              text: `Agent '${input.id}' is archived. Pass includeArchived: true to read it.`,
            };
          return { isError: false, text: json({ agent: agent.value }) };
        }
        case "agent_search": {
          return {
            isError: false,
            text: json({
              agents: yield* repository.searchAgents(yield* decoders.agent_search(args)),
            }),
          };
        }
        case "agent_create": {
          const input = yield* decoders.agent_create(args);
          const explicitProject = Object.prototype.hasOwnProperty.call(input, "projectId");
          const explicitModelSelection = input.modelSelection ?? input.config?.modelSelection;
          const resolution = yield* resolver.resolve({
            args: {
              ...(input.projectId ? { projectId: input.projectId } : {}),
              ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
              ...(explicitModelSelection ? { modelSelection: explicitModelSelection } : {}),
              ...(input.modelAlias ? { modelAlias: input.modelAlias } : {}),
            },
            invocationContext: context,
          });
          const modelDecision = resolveAgentCreateModelDecision(
            input,
            resolution.resolvedModel?.modelSelection,
          );
          if (!modelDecision.ok) {
            return {
              isError: true,
              text: json({
                error:
                  modelDecision.reason === "missing-explicit-selection"
                    ? "Agent creation requires an explicit model decision. Pass modelSelection, config.modelSelection, or modelAlias (use modelAlias: 'project' to intentionally select the project default)."
                    : "Unable to resolve the explicit agent model selection or alias.",
                resolution,
              }),
            };
          }
          const projectId = explicitProject
            ? (input.projectId ?? null)
            : resolution.resolvedProject?.project.id;
          if (projectId === undefined) {
            return {
              isError: true,
              text: json({
                error:
                  "Couldn't tell which project this agent belongs to. Name the project, or start from a chat inside it.",
                resolution,
              }),
            };
          }
          const model = modelDecision.modelSelection;
          const timestamp = yield* now;
          const agent: TaskAgent = {
            id: input.id ?? TaskAgentId.make(yield* randomId("task-agent")),
            projectId,
            name: input.name,
            enabled: input.enabled ?? true,
            startStatuses: input.startStatuses ?? [],
            startTags: input.startTags ?? [],
            startRunStatuses: input.startRunStatuses ?? [],
            config: buildAgentConfig({ name: input.name, modelSelection: model, patch: input }),
            createdAt: timestamp,
            updatedAt: timestamp,
            archivedAt: null,
          };
          const gateError = yield* validateAgentGates(agent);
          if (gateError !== null) return { isError: true, text: gateError };
          if (isDryRun)
            return {
              isError: false,
              text: json({
                dryRun: true,
                ...(full ? { agent } : shortAgentReply(agent)),
                resolution: compactTaskToolContext(resolution),
              }),
            };
          // An enabled agent starts runs on every matching task right away.
          const createRefusal = agent.enabled
            ? runStartRefusal(context, agentRunModes(agent.config), "Creating an enabled agent")
            : null;
          if (createRefusal !== null) return { isError: true, text: createRefusal };
          const saved = yield* repository.upsertAgent(agent);
          yield* taskAgents.scheduleAgentChanged({ agent: saved, reason: "upserted" });
          return {
            isError: false,
            text: json({
              ...(full ? { agent: saved } : shortAgentReply(saved)),
              resolution: compactTaskToolContext(resolution),
            }),
          };
        }
        case "agent_update": {
          const input = yield* decoders.agent_update(args);
          const existing = yield* repository.getAgentById({ id: input.id });
          if (Option.isNone(existing))
            return { isError: true, text: `Agent '${input.id}' was not found.` };
          const existingBot = (yield* bots.list).find(
            (item) => item.agent.id === existing.value.id,
          );
          if (existingBot !== undefined) {
            const writeRefusal = yield* botWriteAccess("agent_update", context);
            if (writeRefusal !== null) return { isError: true, text: writeRefusal };
          }
          const { startTags } = existing.value;
          if (
            input.archived === true &&
            (existingBot !== undefined ||
              (startTags.length === 1 && startTags[0] === `bot:${input.id}`))
          )
            return {
              isError: true,
              text: `Agent '${input.id}' belongs to a bot and can't be archived. Remove the bot in the app instead.`,
            };
          const explicitProject = Object.prototype.hasOwnProperty.call(input, "projectId");
          const needsResolution =
            input.workspaceRoot !== undefined ||
            input.modelSelection !== undefined ||
            input.modelAlias !== undefined ||
            (explicitProject && input.projectId !== null);
          const resolution = needsResolution
            ? yield* resolver.resolve({
                args: {
                  ...(input.projectId ? { projectId: input.projectId } : {}),
                  ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
                  ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
                  ...(input.modelAlias ? { modelAlias: input.modelAlias } : {}),
                },
                invocationContext: context,
              })
            : null;
          const projectId = explicitProject
            ? (input.projectId ?? null)
            : input.workspaceRoot
              ? resolution?.resolvedProject?.project.id
              : existing.value.projectId;
          if (projectId === undefined)
            return {
              isError: true,
              text: json({
                error:
                  "Couldn't tell which project this agent belongs to. Name the project, or start from a chat inside it.",
                resolution,
              }),
            };
          const name = input.name ?? existing.value.name;
          const model = resolveAgentUpdateModelSelection(
            input,
            existing.value.config.modelSelection,
            resolution?.resolvedModel?.modelSelection,
          );
          if (model === undefined)
            return {
              isError: true,
              text: json({
                error: "Unable to resolve the explicit agent model selection or alias.",
                resolution,
              }),
            };
          const timestamp = yield* now;
          const agent: TaskAgent = {
            ...existing.value,
            projectId,
            name,
            ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
            ...(input.startStatuses !== undefined ? { startStatuses: input.startStatuses } : {}),
            ...(input.startTags !== undefined ? { startTags: input.startTags } : {}),
            ...(input.startRunStatuses !== undefined
              ? { startRunStatuses: input.startRunStatuses }
              : {}),
            ...(hasAgentConfigPatch(input)
              ? {
                  config: buildAgentConfig({
                    name,
                    existing: existing.value.config,
                    modelSelection: model,
                    patch: input,
                  }),
                }
              : {}),
            updatedAt: timestamp,
            archivedAt: nextAgentArchivedAt(existing.value.archivedAt, input.archived, timestamp),
          };
          const gateError = yield* validateAgentGates(agent);
          if (gateError !== null) return { isError: true, text: gateError };
          if (isDryRun)
            return {
              isError: false,
              text: json({
                dryRun: true,
                ...(full
                  ? { agent }
                  : shortAgentReply(agent, changedAgentFields(existing.value, agent))),
                resolution: resolution && compactTaskToolContext(resolution),
              }),
            };
          // Any edit of an enabled, unarchived agent lets it run again on its matching
          // tasks (see runsAgain); disabling or archiving it starts nothing. A bot's permanent
          // chat stays callable regardless of enabled, so bots always enforce the mode ceiling.
          const updateRefusal =
            existingBot !== undefined
              ? yield* botEditRefusal(context, existingBot, existing.value.config, agent.config)
              : agentWorks(agent)
                ? runStartRefusal(context, agentRunModes(agent.config), "Changing an enabled agent")
                : null;
          if (updateRefusal !== null) return { isError: true, text: updateRefusal };
          const saved = yield* repository.upsertAgent(agent);
          yield* taskAgents.scheduleAgentChanged({ agent: saved, reason: "upserted" });
          if (saved.name !== existing.value.name) yield* bots.nameChat(saved.id);
          return {
            isError: false,
            text: json({
              ...(full
                ? { agent: saved }
                : shortAgentReply(saved, changedAgentFields(existing.value, saved))),
              resolution: resolution && compactTaskToolContext(resolution),
            }),
          };
        }
        case "agent_delete": {
          const input = yield* decoders.agent_delete(args);
          const existing = yield* repository.getAgentById(input);
          if (Option.isNone(existing))
            return { isError: true, text: `Agent '${input.id}' was not found.` };
          // Deleting a bot's agent would silently take its memory too; the person decides.
          const bot = yield* bots.removal(existing.value.id);
          if (bot !== null)
            return {
              isError: true,
              text: `${bot.name} is a bot. Deleting it also deletes its ${bot.memories} ${bot.memories === 1 ? "memory" : "memories"}, and its chat becomes a normal chat. Ask the user to remove it in the bot's settings if they want that.`,
            };
          if (isDryRun)
            return {
              isError: false,
              text: json({ dryRun: true, deleted: true, agent: existing.value }),
            };
          yield* repository.deleteAgent(input);
          yield* taskAgents.scheduleAgentChanged({ agent: existing.value, reason: "deleted" });
          return { isError: false, text: json({ deleted: true, id: input.id }) };
        }
        case "bot_create": {
          const input = yield* decoders.bot_create(args);
          const writeRefusal = yield* botWriteAccess("bot_create", context);
          if (writeRefusal !== null) return { isError: true, text: writeRefusal };
          if (input.id !== undefined && (yield* bots.removal(input.id)) !== null)
            return {
              isError: true,
              text: `Bot '${input.id}' already exists. Use bot_update to change it, or create a new bot.`,
            };
          const resolution = yield* resolver.resolve({
            args: {
              ...(input.projectId ? { projectId: input.projectId } : {}),
              ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
              ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
              ...(input.modelAlias ? { modelAlias: input.modelAlias } : {}),
            },
            invocationContext: context,
          });
          const modelDecision = resolveAgentCreateModelDecision(
            input,
            resolution.resolvedModel?.modelSelection,
          );
          if (!modelDecision.ok)
            return {
              isError: true,
              text: json({
                error:
                  modelDecision.reason === "missing-explicit-selection"
                    ? "Bot creation requires an explicit model decision. Pass modelSelection or modelAlias (use modelAlias: 'project' to intentionally select the project default)."
                    : "Unable to resolve the explicit bot model selection or alias.",
                resolution,
              }),
            };
          const config = buildAgentConfig({
            name: input.name,
            modelSelection: modelDecision.modelSelection,
            patch: input,
          });
          const gateError = yield* validateBotGates(config);
          if (gateError !== null) return { isError: true, text: gateError };
          const needsManagedPrivateWorkspace =
            input.createPrivateWorkspace === true && input.projectId === undefined;
          let projectId = needsManagedPrivateWorkspace
            ? undefined
            : (input.projectId ?? resolution.resolvedProject?.project.id);
          if (needsManagedPrivateWorkspace && Option.isNone(botWorkspaces))
            return {
              isError: true,
              text: json({
                error: "Private bot workspace creation is not available on this server.",
              }),
            };
          if (!needsManagedPrivateWorkspace && projectId === undefined)
            return {
              isError: true,
              text: json({
                error:
                  "Couldn't tell which project this bot works in. Name the project, set createPrivateWorkspace: true, or start from a chat inside it.",
                resolution,
              }),
            };
          if (isDryRun) {
            const previewProjectId = projectId ?? ProjectId.make("dry-run:private-workspace");
            const bot: BotWriteInput = {
              id: input.id ?? TaskAgentId.make(`bot:${yield* crypto.uuidV4()}`),
              projectId: previewProjectId,
              allowedProjectIds: [previewProjectId],
              name: input.name,
              config,
              ...(input.appearance !== undefined ? { appearance: input.appearance } : {}),
              ...(input.memoryMode !== undefined ? { memoryMode: input.memoryMode } : {}),
            };
            return { isError: false, text: json({ dryRun: true, bot }) };
          }
          // The bot's own tag starts it on tasks right away, as an enabled agent's would.
          const refusal = runStartRefusal(context, agentRunModes(config), "Creating a bot");
          if (refusal !== null) return { isError: true, text: refusal };
          let rollbackWorkspaceId: ProjectId | null = null;
          if (needsManagedPrivateWorkspace && Option.isSome(botWorkspaces)) {
            const provisioned = yield* botWorkspaces.value.provisionWorkspace({
              name: input.name,
              ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
            });
            projectId = provisioned.workspace.projectId;
            if (provisioned.newlyRecordedPrivate) {
              rollbackWorkspaceId = provisioned.workspace.projectId;
            }
          }
          if (projectId === undefined)
            return {
              isError: true,
              text: json({
                error:
                  "Couldn't tell which project this bot works in. Name the project, set createPrivateWorkspace: true, or start from a chat inside it.",
                resolution,
              }),
            };
          const bot: BotWriteInput = {
            id: input.id ?? TaskAgentId.make(`bot:${yield* crypto.uuidV4()}`),
            projectId,
            allowedProjectIds: [projectId],
            name: input.name,
            config,
            ...(input.appearance !== undefined ? { appearance: input.appearance } : {}),
            ...(input.memoryMode !== undefined ? { memoryMode: input.memoryMode } : {}),
          };
          const saved = yield* bots.save(bot).pipe(
            Effect.onError(() =>
              rollbackWorkspaceId !== null && Option.isSome(botWorkspaces)
                ? botWorkspaces.value.rollbackPrivateWorkspace(rollbackWorkspaceId).pipe(
                    Effect.tapCause((cause) =>
                      Effect.logWarning(
                        "Failed to roll back private bot workspace after bot_create save failure",
                        { projectId: rollbackWorkspaceId, cause },
                      ),
                    ),
                    Effect.ignore,
                  )
                : Effect.void,
            ),
          );
          return { isError: false, text: json({ bot: saved }) };
        }
        case "bot_update": {
          const input = yield* decoders.bot_update(args);
          const writeRefusal = yield* botWriteAccess("bot_update", context);
          if (writeRefusal !== null) return { isError: true, text: writeRefusal };
          const existing = (yield* bots.list).find((item) => item.agent.id === input.id);
          if (existing === undefined) return { isError: true, text: yield* notABot(input.id) };
          const resolution =
            input.workspaceRoot !== undefined ||
            input.modelSelection !== undefined ||
            input.modelAlias !== undefined
              ? yield* resolver.resolve({
                  args: {
                    ...(input.projectId ? { projectId: input.projectId } : {}),
                    ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
                    ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
                    ...(input.modelAlias ? { modelAlias: input.modelAlias } : {}),
                  },
                  invocationContext: context,
                })
              : null;
          const needsManagedPrivateWorkspace =
            input.createPrivateWorkspace === true && input.projectId === undefined;
          let projectId = needsManagedPrivateWorkspace
            ? undefined
            : (input.projectId ??
              (input.workspaceRoot ? resolution?.resolvedProject?.project.id : existing.projectId));
          if (needsManagedPrivateWorkspace && Option.isNone(botWorkspaces))
            return {
              isError: true,
              text: json({
                error: "Private bot workspace creation is not available on this server.",
              }),
            };
          if (!needsManagedPrivateWorkspace && projectId === undefined)
            return {
              isError: true,
              text: json({
                error:
                  "Couldn't tell which project this bot works in. Name the project, or start from a chat inside it.",
                resolution,
              }),
            };
          const model = resolveAgentUpdateModelSelection(
            input,
            existing.agent.config.modelSelection,
            resolution?.resolvedModel?.modelSelection,
          );
          if (model === undefined)
            return {
              isError: true,
              text: json({
                error: "Unable to resolve the explicit bot model selection or alias.",
                resolution,
              }),
            };
          const name = input.name ?? existing.agent.name;
          const config = hasAgentConfigPatch(input)
            ? buildAgentConfig({
                name,
                existing: existing.agent.config,
                modelSelection: model,
                patch: input,
              })
            : existing.agent.config;
          const gateError = yield* validateBotGates(config);
          if (gateError !== null) return { isError: true, text: gateError };
          if (isDryRun) {
            const previewProjectId = projectId ?? ProjectId.make("dry-run:private-workspace");
            const bot: BotWriteInput = {
              id: existing.agent.id,
              projectId: previewProjectId,
              allowedProjectIds: [previewProjectId],
              name,
              config,
              ...(input.appearance !== undefined ? { appearance: input.appearance } : {}),
              ...(input.memoryMode !== undefined ? { memoryMode: input.memoryMode } : {}),
            };
            return { isError: false, text: json({ dryRun: true, bot }) };
          }
          const refusal = yield* botEditRefusal(context, existing, existing.agent.config, config);
          if (refusal !== null) return { isError: true, text: refusal };
          let rollbackWorkspaceId: ProjectId | null = null;
          if (needsManagedPrivateWorkspace && Option.isSome(botWorkspaces)) {
            const provisioned = yield* botWorkspaces.value.provisionWorkspace({
              name,
              ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
            });
            projectId = provisioned.workspace.projectId;
            if (provisioned.newlyRecordedPrivate) {
              rollbackWorkspaceId = provisioned.workspace.projectId;
            }
          }
          if (projectId === undefined)
            return {
              isError: true,
              text: json({
                error:
                  "Couldn't tell which project this bot works in. Name the project, or start from a chat inside it.",
                resolution,
              }),
            };
          const bot: BotWriteInput = {
            id: existing.agent.id,
            projectId,
            allowedProjectIds: [projectId],
            name,
            config,
            ...(input.appearance !== undefined ? { appearance: input.appearance } : {}),
            ...(input.memoryMode !== undefined ? { memoryMode: input.memoryMode } : {}),
          };
          const saved = yield* bots.save(bot).pipe(
            Effect.onError(() =>
              rollbackWorkspaceId !== null && Option.isSome(botWorkspaces)
                ? botWorkspaces.value.rollbackPrivateWorkspace(rollbackWorkspaceId).pipe(
                    Effect.tapCause((cause) =>
                      Effect.logWarning(
                        "Failed to roll back private bot workspace after bot_update save failure",
                        { projectId: rollbackWorkspaceId, cause },
                      ),
                    ),
                    Effect.ignore,
                  )
                : Effect.void,
            ),
          );
          return { isError: false, text: json({ bot: saved }) };
        }
        case "agent_preset_apply": {
          const input = yield* decoders.agent_preset_apply(args);
          const providers = Option.isSome(providerRegistry)
            ? yield* providerRegistry.value.getProviders
            : [];
          const effectiveDryRun = isDryRun || input.dryRun === true;
          const result = yield* applyRecommendedPreset({
            repository,
            providers,
            projectId: input.projectId ?? null,
            dryRun: effectiveDryRun,
            onUpserted: (agent) => taskAgents.scheduleAgentChanged({ agent, reason: "upserted" }),
          });
          return {
            isError: false,
            text: json(result),
          };
        }
        case "agent_run_get": {
          const input = yield* decoders.agent_run_get(args);
          const run = yield* repository.getAgentRunById(input);
          return Option.isSome(run)
            ? { isError: false, text: json({ run: run.value }) }
            : { isError: true, text: `Agent run '${input.id}' was not found.` };
        }
        case "agent_run_search": {
          return {
            isError: false,
            text: json({
              runs: yield* repository.searchAgentRuns(yield* decoders.agent_run_search(args)),
            }),
          };
        }
        case "agent_run_transcript": {
          const input = yield* decoders.agent_run_transcript(args);
          if ((input.runId === undefined) === (input.threadId === undefined))
            return { isError: true, text: "Pass exactly one of runId or threadId." };
          const run = input.runId
            ? yield* repository.getAgentRunById({ id: input.runId })
            : input.threadId
              ? yield* repository.findLatestAgentRunByThreadId({ threadId: input.threadId })
              : Option.none<TaskAgentRun>();
          if (Option.isNone(run))
            return {
              isError: true,
              text:
                input.runId !== undefined
                  ? `Agent run '${input.runId}' was not found.`
                  : `Thread '${input.threadId}' does not belong to a task-agent run.`,
            };
          const thread = yield* threads
            .getThreadRecords(run.value.threadId, ["messages", "turnItems", "runs"])
            .pipe(Effect.option);
          return Option.isSome(thread)
            ? {
                isError: false,
                text: json(buildAgentRunTranscript(run.value, thread.value, input)),
              }
            : {
                isError: true,
                text: json({
                  error: `Thread '${run.value.threadId}' was not found.`,
                  run: run.value,
                }),
              };
        }
        case "agent_run_stop": {
          const input = yield* decoders.agent_run_stop(args);
          const existing = yield* repository.getAgentRunById(input);
          if (Option.isNone(existing))
            return { isError: true, text: `Agent run '${input.id}' was not found.` };
          if (existing.value.completedAt !== null)
            return {
              isError: true,
              text: json({ error: "The run has already ended.", run: existing.value }),
            };
          if (isDryRun)
            return { isError: false, text: json({ dryRun: true, run: existing.value }) };
          const run = yield* taskAgents.stopRun(input);
          return { isError: false, text: json({ run: Option.getOrNull(run) }) };
        }
        case "agent_run_message": {
          const input = yield* decoders.agent_run_message(args);
          if (isDryRun) {
            const existing = yield* repository.getAgentRunById({ id: input.runId });
            return Option.isSome(existing)
              ? {
                  isError: false,
                  text: json({ dryRun: true, run: existing.value, text: input.text }),
                }
              : { isError: true, text: `Agent run '${input.runId}' was not found.` };
          }
          const target = yield* repository.getAgentRunById({ id: input.runId });
          if (Option.isNone(target))
            return { isError: true, text: `Agent run '${input.runId}' was not found.` };
          // The message runs in the run's thread, in that thread's modes.
          const targetThread = yield* threads
            .getThreadShell(target.value.threadId)
            .pipe(Effect.orElseSucceed(() => null));
          const messageRefusal = runStartRefusal(
            context,
            // A missing thread is refused by messageRun; until then, fail closed.
            targetThread ?? { runtimeMode: "full-access", interactionMode: "default" },
            "Messaging an agent run",
          );
          if (messageRefusal !== null) return { isError: true, text: messageRefusal };
          const result = yield* taskAgents.messageRun({ id: input.runId, text: input.text });
          return result.ok
            ? {
                isError: false,
                text: json({
                  run: result.run,
                  continued: result.continued,
                  ...(result.continued ? { continuesRunId: input.runId } : {}),
                }),
              }
            : {
                isError: true,
                text: json({
                  error: result.error,
                  ...(result.activeRunId !== undefined ? { activeRunId: result.activeRunId } : {}),
                }),
              };
        }
        case "instructions_get": {
          const input = yield* decoders.instructions_get(args);
          const { project, error } = yield* instructionsProject(input.projectId);
          if (error !== null) return { isError: true, text: error };
          const state = yield* promptSettings.getState;
          if (project !== null) {
            const projectState = yield* promptSettings.getProject(project.id);
            return {
              isError: false,
              text: json({
                project,
                revision: projectState.revision,
                fields: Object.fromEntries(
                  TASK_PROMPT_FIELDS.map((field) => {
                    const text = projectState.settings[field];
                    return [
                      field,
                      {
                        text,
                        length: text.length,
                        use: `${INSTRUCTION_FIELD_USE[field]} ${PROJECT_FIELD_NOTE}`,
                      },
                    ];
                  }),
                ),
                global: {
                  note: "The global texts these are added to, for context. Edit them without projectId.",
                  revision: state.revision,
                  fields: state.settings,
                },
                triggerRules: {
                  editable: false,
                  note: "Server behavior, listed for reference. Not part of the instructions and cannot be edited.",
                  rules: TASK_TRIGGER_RULES,
                },
              }),
            };
          }
          return {
            isError: false,
            text: json({
              revision: state.revision,
              fields: Object.fromEntries(
                INSTRUCTIONS_FIELDS.map((field) => {
                  const text = field === "allChats" ? state.allChats : state.settings[field];
                  return [field, { text, length: text.length, use: INSTRUCTION_FIELD_USE[field] }];
                }),
              ),
              triggerRules: {
                editable: false,
                note: "Server behavior, listed for reference. Not part of the instructions and cannot be edited.",
                rules: TASK_TRIGGER_RULES,
              },
            }),
          };
        }
        case "instructions_update": {
          const input = yield* decoders.instructions_update(args);
          const access = yield* instructionsWriteAccess(name, context);
          if (access.refusal !== null) return { isError: true, text: access.refusal };
          if (input.projectId !== undefined && input.field === "allChats")
            return { isError: true, text: ALL_CHATS_IS_GLOBAL };
          const { project, error } = yield* instructionsProject(input.projectId);
          if (error !== null) return { isError: true, text: error };
          if (
            input.field === "allChats" &&
            input.text.trim().length > CUSTOM_INSTRUCTIONS_MAX_CHARS
          )
            return {
              isError: true,
              text: `allChats is limited to ${CUSTOM_INSTRUCTIONS_MAX_CHARS} characters. Shorten the text.`,
            };
          const result = yield* promptSettings.updateField({
            ...input,
            projectId: project?.id ?? null,
            origin: access.origin,
            dryRun: isDryRun,
          });
          if (!result.ok)
            return {
              isError: true,
              text: json({
                error: `The instructions changed since revision ${input.expectedRevision}. Call instructions_get again, redo your edit on the current text, and retry with the new revision.`,
                currentRevision: result.currentRevision,
              }),
            };
          return {
            isError: false,
            text: json({
              ...(isDryRun ? { dryRun: true } : {}),
              ...(project === null ? {} : { project }),
              revision: result.state.revision,
              ...(result.change === null
                ? { changed: false, note: "The text is already identical; nothing was recorded." }
                : {
                    changed: true,
                    ...(isDryRun ? {} : { changeId: result.change.id }),
                    summary: describeInstructionsChange(
                      input.field,
                      result.change.previousText,
                      result.change.newText,
                    ),
                  }),
            }),
          };
        }
        case "instructions_history": {
          const input = yield* decoders.instructions_history(args);
          if (input.projectId !== undefined && input.field === "allChats")
            return { isError: true, text: ALL_CHATS_IS_GLOBAL };
          const { project, error } = yield* instructionsProject(input.projectId);
          if (error !== null) return { isError: true, text: error };
          const changes = yield* promptSettings.history({
            projectId: project?.id ?? null,
            field: input.field,
            limit: input.limit ?? 20,
          });
          return { isError: false, text: json({ changes: changes.map(instructionsChangeView) }) };
        }
        case "instructions_revert": {
          const input = yield* decoders.instructions_revert(args);
          const access = yield* instructionsWriteAccess(name, context);
          if (access.refusal !== null) return { isError: true, text: access.refusal };
          const { project, error } = yield* instructionsProject(input.projectId);
          if (error !== null) return { isError: true, text: error };
          const result = yield* promptSettings.revert({
            projectId: project?.id ?? null,
            changeId: input.changeId,
            reason: input.reason ?? null,
            origin: access.origin,
            dryRun: isDryRun,
          });
          if (!result.ok)
            return result.reason === "not-found"
              ? {
                  isError: true,
                  text: `Instructions change '${input.changeId}' was not found in ${project === null ? "the global instructions" : `project '${project.id}'`}. Use instructions_history with the same projectId to find change ids.`,
                }
              : {
                  isError: true,
                  text: json({
                    error: `${result.reverted.field} changed after this change, so reverting it would also undo the later changes below. Revert those first, newest first, or edit the field with instructions_update.`,
                    laterChanges: result.laterChanges.map(
                      ({ id, revision, reason, createdAt }) => ({
                        changeId: id,
                        revision,
                        reason,
                        createdAt,
                      }),
                    ),
                  }),
                };
          return {
            isError: false,
            text: json({
              ...(isDryRun ? { dryRun: true } : {}),
              revertedChangeId: result.reverted.id,
              revision: result.state.revision,
              ...(result.change === null
                ? {
                    changed: false,
                    note: "The field already has the text from before this change; nothing was recorded.",
                  }
                : {
                    changed: true,
                    ...(isDryRun ? {} : { changeId: result.change.id }),
                    summary: describeInstructionsChange(
                      result.change.field,
                      result.change.previousText,
                      result.change.newText,
                    ),
                  }),
            }),
          };
        }
        default:
          return { isError: true, text: `Unknown task tool: ${name}` };
      }
    },
    (effect, { name, context }) =>
      effect.pipe(
        Effect.map((result) => (dryRun(context) ? withDryRunNotice(result, context) : result)),
        Effect.catch((cause) =>
          Effect.succeed({
            isError: true,
            // The person reads the first line; the agent also gets the exact reason.
            text: `Couldn't run ${name}, so nothing was changed.${
              cause instanceof Error && cause.message.trim().length > 0
                ? `\n\nDetails: ${cause.message}`
                : ""
            }`,
          }),
        ),
      ),
  );

  return { call } satisfies TaskToolServiceShape;
});

export const TaskToolServiceLive = Layer.effect(TaskToolService, make);
