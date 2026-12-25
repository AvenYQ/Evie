import {
  TASK_AGENTS_RPC_METHODS,
  TASK_AGENTS_RPC_NAMESPACE,
  TASKS_RPC_METHODS,
  TASKS_RPC_NAMESPACE,
  TaskAgentId,
  TaskAgentsRpcGroup,
  TaskError,
  TaskEventId,
  TaskId,
  TasksRpcGroup,
  personTaskStatusError,
  taskKindAudienceError,
} from "@t3tools/tasks-contracts/v1";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { requiredScopesForServerSettingsPatch } from "@t3tools/contracts/settings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";

import {
  defineNamespacedRpcContribution,
  ProviderRegistry,
} from "../../../../apps/server/src/extensionApi.ts";
import { validateEscalationAgentConfig } from "../agents/escalationGate.ts";
import { validateReadOnlyAgentConfig } from "../agents/readOnlyGate.ts";
import { applyRecommendedPreset } from "../agents/recommendedPreset.ts";
import {
  BLOCKED_STATUS,
  evaluateReviewRejection,
  REVIEW_REJECTION_BLOCK_LIMIT,
  validateAgentReleaseStatuses,
} from "../agents/statusGates.ts";
import {
  nextAgentArchivedAt,
  releasedRunId,
  TaskAgentService,
} from "../agents/TaskAgentService.ts";
import { TaskSourceWake } from "../agents/TaskSourceWake.ts";
import { BotService } from "../bots/BotService.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import { TaskPromptSettingsStore } from "../persistence/TaskPromptSettingsStore.ts";
import { setTasksArchived } from "../taskArchive.ts";

const OWNER_ID = "evie.tasks" as const;
const now = Effect.map(DateTime.now, DateTime.formatIso);

function taskError(message: string, cause?: unknown) {
  return new TaskError({ message, ...(cause === undefined ? {} : { cause }) });
}

const read = AuthOrchestrationReadScope;
const operate = AuthOrchestrationOperateScope;

function asTaskRpc<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return effect.pipe(
    Effect.mapError((cause) =>
      cause instanceof TaskError
        ? cause
        : taskError("Evie couldn't save this change to your tasks. Try again.", cause),
    ),
  );
}

export const TASKS_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "tasks-rpc-v1",
  ownerId: OWNER_ID,
  version: 1,
  namespace: TASKS_RPC_NAMESPACE,
  group: TasksRpcGroup,
  requiredScopes: {
    [TASKS_RPC_METHODS.create]: operate,
    [TASKS_RPC_METHODS.search]: read,
    [TASKS_RPC_METHODS.page]: read,
    [TASKS_RPC_METHODS.statusCounts]: read,
    [TASKS_RPC_METHODS.items]: read,
    [TASKS_RPC_METHODS.runCounts]: read,
    [TASKS_RPC_METHODS.threadRunCounts]: read,
    // A read receipt: whoever can see the counts can mark them seen.
    [TASKS_RPC_METHODS.markThreadsSeen]: read,
    [TASKS_RPC_METHODS.threadTasks]: read,
    [TASKS_RPC_METHODS.subscribe]: read,
    [TASKS_RPC_METHODS.get]: read,
    [TASKS_RPC_METHODS.update]: operate,
    [TASKS_RPC_METHODS.reorder]: operate,
    [TASKS_RPC_METHODS.reorderMany]: operate,
    [TASKS_RPC_METHODS.delete]: operate,
    [TASKS_RPC_METHODS.addTag]: operate,
    [TASKS_RPC_METHODS.removeTag]: operate,
    [TASKS_RPC_METHODS.appendEvent]: operate,
    [TASKS_RPC_METHODS.events]: read,
    [TASKS_RPC_METHODS.archive]: operate,
    [TASKS_RPC_METHODS.unarchive]: operate,
    [TASKS_RPC_METHODS.getPromptSettings]: read,
    [TASKS_RPC_METHODS.updatePromptSettings]: {
      scope: operate,
      additionalScopes: (payload) =>
        typeof payload === "object" &&
        payload !== null &&
        "allChats" in payload &&
        typeof payload.allChats === "string"
          ? requiredScopesForServerSettingsPatch({ customInstructions: payload.allChats })
          : [],
    },
    [TASKS_RPC_METHODS.scheduleRange]: read,
    [TASKS_RPC_METHODS.scheduleForTask]: read,
    [TASKS_RPC_METHODS.scheduleProgress]: read,
    [TASKS_RPC_METHODS.scheduleAdd]: operate,
    [TASKS_RPC_METHODS.scheduleUpdate]: operate,
    [TASKS_RPC_METHODS.scheduleMove]: operate,
    [TASKS_RPC_METHODS.scheduleCopy]: operate,
    [TASKS_RPC_METHODS.scheduleDelete]: operate,
    [TASKS_RPC_METHODS.scheduleMoveOpen]: operate,
    [TASKS_RPC_METHODS.getScheduleSettings]: read,
    [TASKS_RPC_METHODS.updateScheduleSettings]: operate,
    [TASKS_RPC_METHODS.getListSettings]: read,
    [TASKS_RPC_METHODS.updateListSettings]: operate,
    [TASKS_RPC_METHODS.getInstructionUpdates]: read,
    [TASKS_RPC_METHODS.updateInstructionUpdates]: operate,
  },
  handlers: () =>
    TasksRpcGroup.toLayer(
      TasksRpcGroup.of({
        [TASKS_RPC_METHODS.create]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const agents = yield* TaskAgentService;
              const crypto = yield* SecureRandom.SecureRandom;
              const invalid =
                taskKindAudienceError(input.kind ?? "task", input.audience ?? "agent") ??
                personTaskStatusError(input.audience ?? "agent", input.status);
              if (invalid !== null) return yield* taskError(invalid);
              if (input.projectId === undefined) {
                return yield* taskError("Project is required to create a task.");
              }
              const projectId = input.projectId;
              const timestamp = yield* now;
              const id = input.id ?? TaskId.make(`task-${yield* crypto.uuidV4()}`);
              const upsert = repository.upsert({
                id,
                projectId,
                title: input.title,
                description: input.description,
                output: input.output ?? null,
                status: input.status,
                priority: input.priority ?? null,
                createdBy: input.createdBy ?? "user",
                assigneeAgentRunId: input.assigneeAgentRunId ?? null,
                sourceThreadId: input.sourceThreadId ?? null,
                sourceRunId: input.sourceRunId ?? null,
                metadata: input.metadata ?? null,
                tags: input.tags ?? [],
                notBefore: input.notBefore ?? null,
                createdAt: timestamp,
                updatedAt: timestamp,
                archivedAt: null,
                ...(input.audience !== undefined ? { audience: input.audience } : {}),
                ...(input.kind !== undefined ? { kind: input.kind } : {}),
                // An existing id updates that task; a status change is the person's.
                actor: { type: "person" },
              });
              // A placed task appears once, at its place: one transaction, one change.
              const task =
                input.beforeTaskId === undefined && input.afterTaskId === undefined
                  ? yield* upsert
                  : yield* repository.withChangeTransaction(
                      upsert.pipe(
                        Effect.andThen(
                          repository.reorder({
                            id,
                            ...(input.beforeTaskId !== undefined
                              ? { beforeTaskId: input.beforeTaskId }
                              : {}),
                            ...(input.afterTaskId !== undefined
                              ? { afterTaskId: input.afterTaskId }
                              : {}),
                          }),
                        ),
                      ),
                    );
              yield* agents.scheduleTaskChanged({ task, reason: "created" });
              return task;
            }),
          ),
        [TASKS_RPC_METHODS.search]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              return { tasks: yield* repository.search(input) };
            }),
          ),
        [TASKS_RPC_METHODS.page]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* (yield* TaskRepository).page(input);
            }),
          ),
        [TASKS_RPC_METHODS.statusCounts]: (input) =>
          asTaskRpc(Effect.flatMap(TaskRepository, (repository) => repository.statusCounts(input))),
        [TASKS_RPC_METHODS.runCounts]: () =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* (yield* TaskRepository).runCounts();
            }),
          ),
        [TASKS_RPC_METHODS.threadRunCounts]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* (yield* TaskRepository).threadRunCounts(input);
            }),
          ),
        [TASKS_RPC_METHODS.markThreadsSeen]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              yield* (yield* TaskRepository).markThreadsSeen({ ...input, seenAt: yield* now });
              return {};
            }),
          ),
        [TASKS_RPC_METHODS.threadTasks]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* (yield* TaskRepository).threadTasks(input);
            }),
          ),
        [TASKS_RPC_METHODS.items]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* (yield* TaskRepository).items(input);
            }),
          ),
        [TASKS_RPC_METHODS.subscribe]: () =>
          Stream.unwrap(
            asTaskRpc(
              Effect.gen(function* () {
                return (yield* TaskRepository).changes;
              }),
            ),
          ),
        [TASKS_RPC_METHODS.get]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return Option.getOrNull(yield* (yield* TaskRepository).getById(input));
            }),
          ),
        [TASKS_RPC_METHODS.update]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const agents = yield* TaskAgentService;
              const sourceWake = yield* Effect.serviceOption(TaskSourceWake);
              const crypto = yield* SecureRandom.SecureRandom;
              const before = yield* repository.getById({ id: input.id });
              if (Option.isSome(before)) {
                const invalid =
                  taskKindAudienceError(
                    input.kind ?? before.value.kind,
                    input.audience ?? before.value.audience,
                  ) ??
                  (input.status !== undefined
                    ? personTaskStatusError(input.audience ?? before.value.audience, input.status)
                    : null);
                if (invalid !== null) return yield* taskError(invalid);
              }
              const rejection =
                Option.isSome(before) && input.status !== undefined
                  ? evaluateReviewRejection({
                      beforeStatus: before.value.status,
                      nextStatus: input.status,
                      currentRejections: before.value.reviewRejections,
                    })
                  : null;
              const autoBlockedReason =
                rejection?.autoBlocked === true
                  ? `Task was rejected from review ${rejection.reviewRejections} times (limit ${REVIEW_REJECTION_BLOCK_LIMIT}) and automatically moved to ${BLOCKED_STATUS}.`
                  : null;
              const nextOutput =
                autoBlockedReason !== null && Option.isSome(before)
                  ? (() => {
                      const base = (input.output ?? before.value.output)?.trim() ?? "";
                      return base.includes(autoBlockedReason)
                        ? base
                        : base
                          ? `${base}\n\n${autoBlockedReason}`
                          : autoBlockedReason;
                    })()
                  : undefined;
              const task = yield* repository.update({
                ...input,
                ...(rejection?.autoBlocked === true
                  ? {
                      status: rejection.effectiveStatus,
                      assigneeAgentRunId: null,
                      ...(nextOutput !== undefined ? { output: nextOutput } : {}),
                    }
                  : {}),
                ...(rejection?.rejected === true
                  ? { reviewRejections: rejection.reviewRejections }
                  : {}),
                actor: { type: "person" },
              });
              if (rejection?.rejected === true && Option.isSome(before)) {
                yield* repository.appendEvent({
                  id: TaskEventId.make(`task-event-${yield* crypto.uuidV4()}`),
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
                    actor: { type: "person" },
                  },
                  createdAt: yield* now,
                });
                if (
                  rejection.autoBlocked &&
                  autoBlockedReason !== null &&
                  Option.isSome(sourceWake)
                ) {
                  yield* sourceWake.value.wakeTaskBlocked({
                    task,
                    summary: `Task "${task.title}" blocked after ${rejection.reviewRejections} review rejections`,
                    reason: autoBlockedReason,
                    commandKey: `review-blocked:${task.id}:${rejection.reviewRejections}`,
                  });
                }
              }
              yield* agents.scheduleTaskChanged({
                task,
                reason: "updated",
                releasedRunId: Option.isSome(before)
                  ? releasedRunId({
                      before: before.value,
                      after: task,
                      requestedAssignee:
                        rejection?.autoBlocked === true ? null : input.assigneeAgentRunId,
                      callerRun: null,
                    })
                  : null,
              });
              return task;
            }),
          ),
        [TASKS_RPC_METHODS.reorder]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* (yield* TaskRepository).reorder(input);
            }),
          ),
        [TASKS_RPC_METHODS.reorderMany]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return { tasks: yield* (yield* TaskRepository).reorderMany(input) };
            }),
          ),
        [TASKS_RPC_METHODS.delete]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const agents = yield* TaskAgentService;
              const existing = yield* repository.getById(input);
              yield* repository.deleteTask(input);
              if (Option.isSome(existing)) {
                yield* agents.scheduleTaskChanged({ task: existing.value, reason: "deleted" });
              }
            }),
          ),
        [TASKS_RPC_METHODS.addTag]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const agents = yield* TaskAgentService;
              const task = yield* repository.addTag({ ...input, updatedAt: yield* now });
              yield* agents.scheduleTaskChanged({ task, reason: "tag-added" });
              return task;
            }),
          ),
        [TASKS_RPC_METHODS.removeTag]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const agents = yield* TaskAgentService;
              const task = yield* repository.removeTag({ ...input, updatedAt: yield* now });
              yield* agents.scheduleTaskChanged({ task, reason: "tag-removed" });
              return task;
            }),
          ),
        [TASKS_RPC_METHODS.appendEvent]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const crypto = yield* SecureRandom.SecureRandom;
              if (Option.isNone(yield* repository.getById({ id: input.taskId })))
                return yield* taskError(`Task '${input.taskId}' was not found.`);
              return yield* repository.appendEvent({
                id: input.id ?? TaskEventId.make(`task-event-${yield* crypto.uuidV4()}`),
                taskId: input.taskId,
                kind: input.kind,
                payload: input.payload ?? null,
                createdAt: yield* now,
              });
            }),
          ),
        [TASKS_RPC_METHODS.events]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* (yield* TaskRepository).events(input);
            }),
          ),
        [TASKS_RPC_METHODS.archive]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* setTasksArchived(
                { repository: yield* TaskRepository, agents: yield* TaskAgentService },
                { ...input, archived: true, actor: { type: "person" } },
              );
            }),
          ),
        [TASKS_RPC_METHODS.unarchive]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              return yield* setTasksArchived(
                { repository: yield* TaskRepository, agents: yield* TaskAgentService },
                { ...input, archived: false, actor: { type: "person" } },
              );
            }),
          ),
        [TASKS_RPC_METHODS.getPromptSettings]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const store = yield* TaskPromptSettingsStore;
              return input.projectId === undefined
                ? yield* store.get
                : (yield* store.getProject(input.projectId)).settings;
            }),
          ),
        [TASKS_RPC_METHODS.updatePromptSettings]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              if (input.projectId !== undefined && input.allChats !== undefined)
                return yield* taskError(
                  "All chats is global; a project has no All chats instructions.",
                );
              return yield* (yield* TaskPromptSettingsStore).update(input);
            }),
          ),
        // Schedule and instruction-update RPCs are deferred to batch 4; kept in TasksRpcGroup
        // contract so schema compatibility is preserved without wiring their services yet.
        [TASKS_RPC_METHODS.scheduleRange]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.scheduleForTask]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.scheduleProgress]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.scheduleAdd]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.scheduleUpdate]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.scheduleMove]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.scheduleCopy]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.scheduleDelete]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.scheduleMoveOpen]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.getScheduleSettings]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.updateScheduleSettings]: () =>
          Effect.fail(taskError("Task scheduling is not enabled in this build.")),
        [TASKS_RPC_METHODS.getListSettings]: () =>
          asTaskRpc(Effect.flatMap(TaskRepository, (repository) => repository.listSettings())),
        [TASKS_RPC_METHODS.updateListSettings]: (input) =>
          asTaskRpc(
            Effect.flatMap(TaskRepository, (repository) => repository.updateListSettings(input)),
          ),
        [TASKS_RPC_METHODS.getInstructionUpdates]: () =>
          Effect.fail(taskError("Instruction updates are not enabled in this build.")),
        [TASKS_RPC_METHODS.updateInstructionUpdates]: () =>
          Effect.fail(taskError("Instruction updates are not enabled in this build.")),
      }),
    ),
});

const TASK_AGENTS_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "task-agents-rpc-v1",
  ownerId: OWNER_ID,
  version: 1,
  namespace: TASK_AGENTS_RPC_NAMESPACE,
  group: TaskAgentsRpcGroup,
  requiredScopes: {
    [TASK_AGENTS_RPC_METHODS.upsert]: operate,
    [TASK_AGENTS_RPC_METHODS.search]: read,
    [TASK_AGENTS_RPC_METHODS.delete]: operate,
    [TASK_AGENTS_RPC_METHODS.searchRuns]: read,
    [TASK_AGENTS_RPC_METHODS.applyRecommendedPreset]: operate,
  },
  handlers: () =>
    TaskAgentsRpcGroup.toLayer(
      TaskAgentsRpcGroup.of({
        [TASK_AGENTS_RPC_METHODS.upsert]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const taskAgents = yield* TaskAgentService;
              const providerRegistry = yield* Effect.serviceOption(ProviderRegistry);
              const crypto = yield* SecureRandom.SecureRandom;
              const timestamp = yield* now;
              const id = input.id ?? TaskAgentId.make(`task-agent-${yield* crypto.uuidV4()}`);
              const existing = yield* repository.getAgentById({ id });
              const candidate = {
                id,
                projectId: input.projectId ?? null,
                name: input.name,
                enabled: input.enabled ?? true,
                startStatuses: input.startStatuses ?? [],
                startTags: input.startTags ?? [],
                startRunStatuses: input.startRunStatuses ?? [],
                config: input.config,
                createdAt: Option.isSome(existing) ? existing.value.createdAt : timestamp,
                updatedAt: timestamp,
                archivedAt: nextAgentArchivedAt(
                  Option.isSome(existing) ? existing.value.archivedAt : null,
                  input.archived,
                  timestamp,
                ),
              };
              const providers = Option.isSome(providerRegistry)
                ? yield* providerRegistry.value.getProviders.pipe(
                    Effect.orElseSucceed(() => undefined),
                  )
                : undefined;
              const gateError =
                validateAgentReleaseStatuses(candidate.config.releaseStatuses) ??
                validateReadOnlyAgentConfig({ config: candidate.config, providers }) ??
                validateEscalationAgentConfig({
                  candidate,
                  existingAgents: yield* repository.listAllAgents(),
                });
              if (gateError !== null) return yield* taskError(gateError);
              const agent = yield* repository.upsertAgent(candidate);
              yield* taskAgents.scheduleAgentChanged({ agent, reason: "upserted" });
              // A bot's permanent chat carries its name.
              if (Option.isSome(existing) && existing.value.name !== agent.name)
                yield* (yield* BotService).nameChat(agent.id);
              return agent;
            }),
          ),
        [TASK_AGENTS_RPC_METHODS.search]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              return { agents: yield* repository.searchAgents(input) };
            }),
          ),
        [TASK_AGENTS_RPC_METHODS.delete]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const taskAgents = yield* TaskAgentService;
              const existing = yield* repository.getAgentById(input);
              yield* repository.deleteAgent(input);
              if (Option.isSome(existing)) {
                yield* taskAgents.scheduleAgentChanged({
                  agent: existing.value,
                  reason: "deleted",
                });
              }
            }),
          ),
        [TASK_AGENTS_RPC_METHODS.searchRuns]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              return { runs: yield* repository.searchAgentRuns(input) };
            }),
          ),
        [TASK_AGENTS_RPC_METHODS.applyRecommendedPreset]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const taskAgents = yield* TaskAgentService;
              const providerRegistry = yield* ProviderRegistry;
              const providers = yield* providerRegistry.getProviders;
              return yield* applyRecommendedPreset({
                repository,
                providers,
                projectId: input.projectId ?? null,
                dryRun: input.dryRun === true,
                onUpserted: (agent) =>
                  taskAgents.scheduleAgentChanged({ agent, reason: "upserted" }),
              });
            }),
          ),
      }),
    ),
});

export const TASK_RPC_CONTRIBUTIONS = [
  TASKS_RPC_CONTRIBUTION,
  TASK_AGENTS_RPC_CONTRIBUTION,
] as const;
