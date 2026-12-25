import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { PendingBackgroundWorkTask } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  DEFAULT_TASK_PROMPT_SETTINGS,
  EMPTY_TASK_PROMPT_SETTINGS,
  TaskAgentId,
  TaskAgentRunId,
  TaskId,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import {
  ProjectStoreV2,
  runExperimentalFeatureMigrations,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { ServerActivation } from "../../../../apps/server/src/serverActivation.ts";
import { TASK_MIGRATION_CONTRIBUTION } from "../persistence/migrations/index.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import { TaskRepositoryLive } from "../persistence/TaskRepositoryLive.ts";
import { TaskPromptSettingsStore } from "../persistence/TaskPromptSettingsStore.ts";
import {
  MAX_BACKGROUND_HOLD_MS,
  taskAgentRunMessageId,
  TaskAgentService,
  TaskAgentServiceLive,
} from "./TaskAgentService.ts";

const projectId = ProjectId.make("project-bg-hold");
const agentId = TaskAgentId.make("bot:octo-bg-hold");
const taskId = TaskId.make("task-bg-hold-1");
const agentRunId = TaskAgentRunId.make("task-agent-run-bg-hold-1");
const runThreadId = ThreadId.make("task-agent-thread-bg-hold-1");
const v2RunId = RunId.make("v2-run-turn-1");
const modelSelection = {
  instanceId: ProviderInstanceId.make("antigravity"),
  model: "gemini-4-carbon",
};
const t0Iso = "2026-12-21T03:00:00.000Z";
const t0Ms = Date.parse(t0Iso);
const turn1EndedIso = "2026-12-21T03:00:10.000Z";

function makeBackgroundHoldHarness(initialPendingTasks: ReadonlyArray<PendingBackgroundWorkTask>) {
  const shellState: {
    pendingBackgroundTasks: ReadonlyArray<PendingBackgroundWorkTask>;
  } = {
    pendingBackgroundTasks: initialPendingTasks,
  };

  const v2State = {
    turn1CompletedAt: DateTime.makeUnsafe(turn1EndedIso),
    messages: [
      {
        id: "msg-assistant-turn-1",
        role: "assistant" as const,
        runId: v2RunId,
        text: "Running `./weft/verify.sh` and waiting for completion...",
        streaming: false,
        updatedAt: DateTime.makeUnsafe(turn1EndedIso),
      },
    ],
  };

  const threadsLayer = Layer.mock(ThreadManagementService)({
    streamDomainEvents: Stream.never,
    dispatch: () => Effect.succeed({} as never),
    interruptThread: () => Effect.succeed({} as never),
    getThreadRecords: (threadId, include) =>
      Effect.succeed({
        thread: {
          id: threadId,
          projectId,
          deletedAt: null,
        },
        runs: include.includes("runs")
          ? [
              {
                id: v2RunId,
                threadId,
                ordinal: 1,
                userMessageId: taskAgentRunMessageId(agentRunId),
                status: "completed",
                requestedAt: DateTime.makeUnsafe(t0Iso),
                completedAt: v2State.turn1CompletedAt,
              },
            ]
          : [],
        messages: include.includes("messages") ? v2State.messages : [],
      } as never),
    getThreadShell: (threadId) =>
      Effect.succeed({
        id: threadId,
        projectId,
        pendingBackgroundTasks: shellState.pendingBackgroundTasks,
        blockedOnThreadWait: false,
        lastError: null,
      } as unknown as OrchestrationV2ThreadShell),
  });

  const promptSettingsLayer = Layer.mock(TaskPromptSettingsStore)({
    get: Effect.succeed(DEFAULT_TASK_PROMPT_SETTINGS),
    getProject: () => Effect.succeed({ settings: EMPTY_TASK_PROMPT_SETTINGS, revision: 0 }),
  });

  const projectsLayer = Layer.mock(ProjectStoreV2)({
    getShell: () => Effect.succeedNone,
  });

  const sqliteLayer = NodeSqliteClient.layer({ filename: ":memory:" });
  const repoLayer = TaskRepositoryLive.pipe(
    Layer.provideMerge(
      Layer.effectDiscard(runExperimentalFeatureMigrations([TASK_MIGRATION_CONTRIBUTION])),
    ),
    Layer.provideMerge(sqliteLayer),
  );

  const testLayer = Layer.mergeAll(
    TaskAgentServiceLive.pipe(
      Layer.provide(
        Layer.mergeAll(
          repoLayer,
          promptSettingsLayer,
          threadsLayer,
          projectsLayer,
          NodeCrypto.layer,
          Layer.succeed(ServerActivation, Effect.never),
        ),
      ),
    ),
    repoLayer,
  );

  const seedActiveRun = Effect.gen(function* () {
    yield* TestClock.setTime(t0Ms);
    const repository = yield* TaskRepository;
    const service = yield* TaskAgentService;

    yield* repository.upsertAgent({
      id: agentId,
      projectId,
      name: "八爪码农·小章鱼",
      enabled: true,
      startStatuses: ["Never"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: "主力开发",
        instructions: "Run weft/verify.sh before finishing.",
        modelSelection,
      },
      createdAt: t0Iso,
      updatedAt: t0Iso,
      archivedAt: null,
    });

    yield* repository.upsert({
      id: taskId,
      projectId,
      title: "Run full verify gate",
      description: "Execute weft/verify.sh",
      output: null,
      status: "In Progress",
      priority: null,
      createdBy: "user",
      assigneeAgentRunId: agentRunId,
      sourceThreadId: null,
      sourceRunId: null,
      metadata: null,
      tags: [`bot:${agentId}`],
      createdAt: t0Iso,
      updatedAt: t0Iso,
      archivedAt: null,
      audience: "agent",
      kind: "task",
    });

    yield* repository.createAgentRun({
      id: agentRunId,
      taskId,
      agentId,
      threadId: runThreadId,
      modelSelection,
      status: "running",
      startedAt: t0Iso,
      completedAt: null,
      triggerRunId: null,
      continuesRunId: null,
    });

    return { repository, service };
  });

  return { shellState, testLayer, seedActiveRun };
}

describe("TaskAgentService background work grace hold & hard ceiling", () => {
  it.effect(
    "holds no_result failure across awaited command and background subagent work, grants a fresh 2-minute post-background grace window, and fails once that grace expires",
    () => {
      const { shellState, testLayer, seedActiveRun } = makeBackgroundHoldHarness([
        {
          taskId: "bg-cmd",
          kind: "command",
          awaited: true,
          description: "./weft/verify.sh",
        },
      ]);

      return Effect.gen(function* () {
        const { repository, service } = yield* seedActiveRun;

        // 1. Advance 3 minutes (> 2 min timeout) while awaited background command is active:
        //    reconcile MUST keep the run `running` instead of killing it as `failed (no_result)`.
        yield* TestClock.adjust("3 minutes");
        yield* service.recover;
        const whileCommandRunning = Option.getOrThrow(
          yield* repository.getAgentRunById({ id: agentRunId }),
        );
        assert.strictEqual(whileCommandRunning.status, "running");
        assert.isNull(whileCommandRunning.completedAt);

        // 2. Command finishes while a real background `subagent` is still running (intrinsically
        //    holds completion without `awaited: true`): reconcile still keeps the run `running`.
        shellState.pendingBackgroundTasks = [
          {
            taskId: "bg-subagent-1",
            kind: "subagent",
            childThreadId: ThreadId.make("subagent-child-thread-1"),
            description: "Browser verification subagent",
          },
        ];
        yield* TestClock.adjust("2 minutes");
        yield* service.recover;
        const whileSubagentRunning = Option.getOrThrow(
          yield* repository.getAgentRunById({ id: agentRunId }),
        );
        assert.strictEqual(whileSubagentRunning.status, "running");
        assert.isNull(whileSubagentRunning.completedAt);

        // 3. All background work clears at t0 + 5m: immediate reconcile (+2s) and +90s stay within
        //    the fresh 2-minute post-background grace window so the wakeup turn is not raced.
        shellState.pendingBackgroundTasks = [];
        yield* TestClock.adjust("2 seconds");
        yield* service.recover;
        const immediatelyAfterClear = Option.getOrThrow(
          yield* repository.getAgentRunById({ id: agentRunId }),
        );
        assert.strictEqual(immediatelyAfterClear.status, "running");

        yield* TestClock.adjust("90 seconds");
        yield* service.recover;
        const withinFreshGrace = Option.getOrThrow(
          yield* repository.getAgentRunById({ id: agentRunId }),
        );
        assert.strictEqual(withinFreshGrace.status, "running");

        // 4. Advance past the fresh 2-minute grace window (+35s -> 127s since last background hold)
        //    with still no wakeup turn or result -> cleanly transitions to `failed` (`no_result`).
        yield* TestClock.adjust("35 seconds");
        yield* service.recover;
        const afterGraceExpired = Option.getOrThrow(
          yield* repository.getAgentRunById({ id: agentRunId }),
        );
        assert.strictEqual(afterGraceExpired.status, "failed");
        assert.isNotNull(afterGraceExpired.completedAt);

        const failedTask = Option.getOrThrow(yield* repository.getById({ id: taskId }));
        assert.include(
          failedTask.output ?? "",
          "finished its turn but didn't update the task or report a result",
        );
      }).pipe(Effect.provide(testLayer));
    },
  );

  it.effect(
    "caps background hold at MAX_BACKGROUND_HOLD_MS (6 hours from endedAt) so a stuck background task cannot wedge the Bot queue forever",
    () => {
      assert.strictEqual(MAX_BACKGROUND_HOLD_MS, 6 * 60 * 60 * 1_000);
      const { testLayer, seedActiveRun } = makeBackgroundHoldHarness([
        {
          taskId: "bg-stuck-monitor",
          kind: "monitor",
          awaited: true,
          description: "stuck pr check watcher",
        },
      ]);

      return Effect.gen(function* () {
        const { repository, service } = yield* seedActiveRun;

        // Turn 1 ended at t0 + 10s. Advance to endedAt + 5h 59m (t0 + 5h 59m 10s): still within 6h cap.
        yield* TestClock.adjust("10 seconds");
        yield* TestClock.adjust("359 minutes");
        yield* service.recover;
        const beforeCeiling = Option.getOrThrow(
          yield* repository.getAgentRunById({ id: agentRunId }),
        );
        assert.strictEqual(beforeCeiling.status, "running");
        assert.isNull(beforeCeiling.completedAt);

        // Advance past endedAt + 6h (+61s -> endedAt + 6h 0m 1s) while pendingBackgroundTasks is STILL stuck:
        // reconcile MUST stop holding immediately (without granting an extra 2m grace) and fail as `no_result`.
        yield* TestClock.adjust("61 seconds");
        yield* service.recover;
        const afterCeiling = Option.getOrThrow(
          yield* repository.getAgentRunById({ id: agentRunId }),
        );
        assert.strictEqual(afterCeiling.status, "failed");
        assert.isNotNull(afterCeiling.completedAt);

        const releasedTask = Option.getOrThrow(yield* repository.getById({ id: taskId }));
        assert.isNull(releasedTask.assigneeAgentRunId);
        assert.include(
          releasedTask.output ?? "",
          "finished its turn but didn't update the task or report a result",
        );
      }).pipe(Effect.provide(testLayer));
    },
  );
});
