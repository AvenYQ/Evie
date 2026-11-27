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
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";

import { defineNamespacedRpcContribution } from "../../../../apps/server/src/extensionApi.ts";
import {
  nextAgentArchivedAt,
  releasedRunId,
  TaskAgentService,
} from "../agents/TaskAgentService.ts";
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
    [TASKS_RPC_METHODS.updatePromptSettings]: operate,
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
              const task = yield* repository.update({ ...input, actor: { type: "person" } });
              yield* agents.scheduleTaskChanged({
                task,
                reason: "updated",
                releasedRunId: Option.isSome(before)
                  ? releasedRunId({
                      before: before.value,
                      after: task,
                      requestedAssignee: input.assigneeAgentRunId,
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
  },
  handlers: () =>
    TaskAgentsRpcGroup.toLayer(
      TaskAgentsRpcGroup.of({
        [TASK_AGENTS_RPC_METHODS.upsert]: (input) =>
          asTaskRpc(
            Effect.gen(function* () {
              const repository = yield* TaskRepository;
              const taskAgents = yield* TaskAgentService;
              const crypto = yield* SecureRandom.SecureRandom;
              const timestamp = yield* now;
              const id = input.id ?? TaskAgentId.make(`task-agent-${yield* crypto.uuidV4()}`);
              const existing = yield* repository.getAgentById({ id });
              const agent = yield* repository.upsertAgent({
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
              });
              yield* taskAgents.scheduleAgentChanged({ agent, reason: "upserted" });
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
      }),
    ),
});

export const TASK_RPC_CONTRIBUTIONS = [
  TASKS_RPC_CONTRIBUTION,
  TASK_AGENTS_RPC_CONTRIBUTION,
] as const;
