import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  EventId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RpcScopeAuthorization } from "@t3tools/contracts/rpc";
import type { ServerProvider } from "@t3tools/contracts/server";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import {
  TASK_AGENTS_RPC_METHODS,
  TASKS_RPC_METHODS,
  TaskAgentId,
  TaskAgentsRpcGroup,
  TaskId,
  TasksRpcGroup,
  type TaskAgent,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { McpServer } from "effect/ai";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SqlClient from "effect/sql/SqlClient";

import * as RpcAuthorization from "../../../../apps/server/src/auth/RpcAuthorization.ts";
import * as BackgroundNotices from "../../../../apps/server/src/background/BackgroundNotices.ts";
import { ServerConfig } from "../../../../apps/server/src/config.ts";
import {
  composeExperimentalServerFeatures,
  mergeRpcContributionGroups,
  productFeatureLayer,
  productMcpToolsLayer,
  ProviderRegistry,
  rpcContributionHandlersLayer,
  rpcContributionScopes,
  ServerProduct,
} from "../../../../apps/server/src/extensionApi.ts";
import { CodexProviderCapabilities } from "../../../../apps/server/src/orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "../../../../apps/server/src/orchestration-v2/CommandReceiptStore.ts";
import * as ProjectStore from "../../../../apps/server/src/orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../../../../apps/server/src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../../../apps/server/testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "../../../../apps/server/src/orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../../../apps/server/src/persistence/Sqlite.ts";
import * as ServerSettings from "../../../../apps/server/src/serverSettings.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import { TASKS_SERVER_FEATURE } from "../serverFeature.ts";
import { TaskToolService } from "../tools/TaskToolService.ts";
import { EVIE_RECOMMENDED_PRESET_IDS } from "./recommendedPreset.ts";

const codexDriver = ProviderDriverKind.make("codex");
const claudeDriver = ProviderDriverKind.make("claudeAgent");
const antigravityDriver = ProviderDriverKind.make("antigravity");
const piDriver = ProviderDriverKind.make("pi");

const codexInstanceId = ProviderInstanceId.make("codex-evie-gates");
const claudeInstanceId = ProviderInstanceId.make("claude-evie-gates");
const antigravityInstanceId = ProviderInstanceId.make("antigravity-evie-gates");
const piInstanceId = ProviderInstanceId.make("pi-evie-gates");

const codexModel: ModelSelection = { instanceId: codexInstanceId, model: "gpt-6.2-astra" };
const claudeModel: ModelSelection = { instanceId: claudeInstanceId, model: "claude-opus-5-5" };
const antigravityModel: ModelSelection = {
  instanceId: antigravityInstanceId,
  model: "gemini-4-neon",
};
const piModel: ModelSelection = {
  instanceId: piInstanceId,
  model: "opencode-go/deepseek-v4.1-flash",
};

const projectId = ProjectId.make("project:evie-hard-gates");
const rpcScopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];

const TEST_PRODUCT = composeExperimentalServerFeatures([TASKS_SERVER_FEATURE], {
  id: "evie-hard-gates-test",
  version: 1,
});

type TasksAndAgentsRpc = Rpc.AddMiddleware<
  RpcGroup.Rpcs<typeof TasksRpcGroup> | RpcGroup.Rpcs<typeof TaskAgentsRpcGroup>,
  typeof RpcScopeAuthorization
>;

interface ScriptedTurnRecord {
  readonly instanceId: ProviderInstanceId;
  readonly threadId: ThreadId;
  readonly text: string;
  readonly runtimePolicy: ProviderAdapter.ProviderAdapterRuntimePolicy;
}

type TurnBehavior =
  | { readonly kind: "hold" }
  | { readonly kind: "fail"; readonly message: string }
  | {
      readonly kind: "reply";
      readonly status?: string;
      readonly summary: string;
      readonly blocked?: boolean;
    };

function makeProviderEntry(
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
  modelSlug: string,
): ServerProvider {
  return {
    instanceId,
    driver,
    displayName: `${driver} test`,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [
      {
        slug: modelSlug,
        name: modelSlug,
        isCustom: false,
        capabilities: { optionDescriptors: [] },
      },
    ],
  } as unknown as ServerProvider;
}

function makeScriptedAdapter(input: {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly turns: Ref.Ref<ReadonlyArray<ScriptedTurnRecord>>;
  readonly decide: (turn: ProviderAdapter.ProviderAdapterTurnInput) => TurnBehavior;
}): ProviderAdapter.ProviderAdapter["Service"] {
  const { instanceId, driver, turns, decide } = input;
  return {
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (sessionInput) =>
      Effect.gen(function* () {
        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
        const now = yield* DateTime.now;
        const providerTurn = (
          turnInput: ProviderAdapter.ProviderAdapterTurnInput,
          id: ProviderTurnId,
          status: "running" | "completed" | "failed",
          at: DateTime.Utc,
        ): ProviderAdapter.ProviderAdapterEvent => ({
          type: "provider_turn.updated",
          driver,
          providerTurn: {
            id,
            providerThreadId: turnInput.providerThread.id,
            nodeId: turnInput.rootNodeId,
            runAttemptId: turnInput.attemptId,
            nativeTurnRef: { driver, nativeId: `native:${id}`, strength: "strong" },
            ordinal: turnInput.providerTurnOrdinal,
            status,
            startedAt: at,
            completedAt: status === "running" ? null : at,
          },
        });
        return {
          instanceId,
          driver,
          providerSessionId: sessionInput.providerSessionId,
          providerSession: {
            id: sessionInput.providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready",
            cwd: sessionInput.runtimePolicy.cwd ?? "/tmp",
            model: sessionInput.modelSelection.model,
            capabilities: CodexProviderCapabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.fromQueue(events),
          ensureThread: (threadInput) =>
            Effect.gen(function* () {
              const createdAt = yield* DateTime.now;
              return {
                id: ProviderThreadId.make(`provider-thread:${threadInput.threadId}`),
                driver,
                providerInstanceId: instanceId,
                providerSessionId: sessionInput.providerSessionId,
                appThreadId: threadInput.threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver,
                  nativeId: `native-thread:${threadInput.threadId}`,
                  strength: "strong",
                },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                createdAt,
                updatedAt: createdAt,
              } satisfies OrchestrationV2ProviderThread;
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (turnInput) =>
            Effect.gen(function* () {
              yield* Ref.update(turns, (list) => [
                ...list,
                {
                  instanceId,
                  threadId: turnInput.threadId,
                  text: turnInput.message.text,
                  runtimePolicy: turnInput.runtimePolicy,
                },
              ]);
              const at = yield* DateTime.now;
              const id = ProviderTurnId.make(`provider-turn:${turnInput.attemptId}`);
              yield* Queue.offer(events, providerTurn(turnInput, id, "running", at));
              const behavior = decide(turnInput);
              if (behavior.kind === "hold") {
                return;
              }
              if (behavior.kind === "fail") {
                yield* Queue.offer(events, providerTurn(turnInput, id, "failed", at));
                yield* Queue.offer(events, {
                  type: "turn.terminal",
                  driver,
                  providerThreadId: turnInput.providerThread.id,
                  providerTurnId: id,
                  runOrdinal: turnInput.runOrdinal,
                  failureItemOrdinal: turnInput.runOrdinal * 100 + 2,
                  status: "failed",
                  failure: {
                    class: "provider_error",
                    code: "provider_error",
                    message: behavior.message,
                    retryable: false,
                  },
                  threadDisposition: "reusable",
                });
                return;
              }
              yield* Queue.offer(events, {
                type: "message.updated",
                driver,
                message: {
                  id: `message:${turnInput.runId}:reply` as never,
                  threadId: turnInput.threadId,
                  runId: turnInput.runId,
                  nodeId: null,
                  role: "assistant",
                  text: `Result:\n\n~~~task_agent_result\n${JSON.stringify({
                    ...(behavior.status !== undefined ? { status: behavior.status } : {}),
                    summary: behavior.summary,
                    blocked: behavior.blocked ?? false,
                    events: [],
                  })}\n~~~`,
                  attachments: [],
                  streaming: false,
                  createdBy: "agent",
                  creationSource: "provider",
                  createdAt: at,
                  updatedAt: at,
                },
              });
              yield* Queue.offer(events, providerTurn(turnInput, id, "completed", at));
              yield* Queue.offer(events, {
                type: "turn.terminal",
                driver,
                providerThreadId: turnInput.providerThread.id,
                providerTurnId: id,
                runOrdinal: turnInput.runOrdinal,
                status: "completed",
                failure: null,
                threadDisposition: "reusable",
              });
            }),
          steerTurn: () => Effect.void,
          interruptTurn: () => Effect.void,
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        };
      }),
  };
}

function makeTestStack(input: {
  readonly dbPath: string;
  readonly cwd: string;
  readonly turns: Ref.Ref<ReadonlyArray<ScriptedTurnRecord>>;
  readonly providers?: ReadonlyArray<ServerProvider>;
  readonly decide?: (
    instanceId: ProviderInstanceId,
    turn: ProviderAdapter.ProviderAdapterTurnInput,
  ) => TurnBehavior;
}) {
  const providers = input.providers ?? [
    makeProviderEntry(codexInstanceId, codexDriver, "gpt-6.2-astra"),
    makeProviderEntry(claudeInstanceId, claudeDriver, "claude-opus-5-5"),
    makeProviderEntry(antigravityInstanceId, antigravityDriver, "gemini-4-neon"),
    makeProviderEntry(piInstanceId, piDriver, "opencode-go/deepseek-v4.1-flash"),
  ];
  const decide =
    input.decide ??
    ((_id, _turn): TurnBehavior => ({
      kind: "hold",
    }));

  const database = SqlitePersistence.layerFromPath(input.dbPath).pipe(
    Layer.provide(NodeServices.layer),
  );
  const adapters = providers.map((provider) =>
    makeScriptedAdapter({
      instanceId: provider.instanceId,
      driver: provider.driver,
      turns: input.turns,
      decide: (turn) => decide(provider.instanceId, turn),
    }),
  );
  const adapterRegistry = ProviderAdapterRegistry.layerFromAdapters(adapters);

  const runtime = ProviderReplayHarness.layerWithRegistry(
    { name: "evie-hard-gates", runtimePolicyOverride: { cwd: input.cwd } },
    adapterRegistry,
    { databaseLayer: database },
  );

  const providerInstancesConfig = Object.fromEntries(
    providers.map((provider) => [provider.instanceId, { driver: provider.driver, enabled: true }]),
  );

  const core = Layer.mergeAll(
    ThreadManagementService.layer,
    ProjectStore.layer,
    BackgroundNotices.layer,
  ).pipe(
    Layer.provideMerge(CommandReceiptStore.layer),
    Layer.provideMerge(runtime),
    Layer.provideMerge(database),
    Layer.provideMerge(Layer.succeed(ServerConfig, { baseDir: input.cwd } as never)),
    Layer.provideMerge(
      Layer.mock(ProviderRegistry)({
        getProviders: Effect.succeed(providers),
      }),
    ),
    Layer.provideMerge(
      ServerSettings.layerTest({ providerInstances: providerInstancesConfig }).pipe(Layer.orDie),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

  const rpcHandlers = rpcContributionHandlersLayer(TEST_PRODUCT.rpc, {
    currentSessionId: AuthSessionId.make("evie-hard-gates-session"),
  }) as Layer.Layer<Rpc.ToHandler<TasksAndAgentsRpc>>;

  return Layer.mergeAll(
    productMcpToolsLayer.pipe(Layer.provideMerge(McpServer.McpServer.layer)),
    rpcHandlers,
  ).pipe(
    Layer.provideMerge(productFeatureLayer),
    Layer.provideMerge(core),
    Layer.provide(Layer.succeed(ServerProduct, TEST_PRODUCT)),
  );
}

const makeRpcClient = Effect.gen(function* () {
  const merged = mergeRpcContributionGroups(
    RpcGroup.make(),
    TEST_PRODUCT.rpc,
  ) as unknown as RpcGroup.RpcGroup<TasksAndAgentsRpc>;
  return yield* RpcTest.makeClient(merged).pipe(
    Effect.provide(
      RpcAuthorization.layer(rpcScopes, undefined, rpcContributionScopes(TEST_PRODUCT.rpc)),
    ),
  );
});

const eventually = <A, E, R>(label: string, read: Effect.Effect<Option.Option<A>, E, R>) =>
  read.pipe(
    Effect.filterOrFail(Option.isSome, () => label),
    Effect.map((value) => value.value),
    Effect.retry(Schedule.recurs(4_000)),
  );

const seedProjectAndOriginThread = (workspaceRoot: string, originThreadId: ThreadId) =>
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    yield* projects.apply({
      sequence: 1,
      eventId: EventId.make("event:evie-hard-gates-project"),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: "2026-11-28T00:00:00.000Z",
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: "Evie Hard Gates Project",
        workspaceRoot,
        defaultModelSelection: codexModel,
        scripts: [],
        createdAt: "2026-11-28T00:00:00.000Z",
        updatedAt: "2026-11-28T00:00:00.000Z",
      },
    });
    const threads = yield* ThreadManagementService.ThreadManagementService;
    yield* threads.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: "cmd:origin-thread-create" as never,
      threadId: originThreadId,
      projectId,
      title: "Main Claude Thread",
      modelSelection: claudeModel,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    });
  });

const withTempEnv = <A, E, R>(
  fn: (env: {
    readonly dbPath: string;
    readonly cwd: string;
    readonly turns: Ref.Ref<ReadonlyArray<ScriptedTurnRecord>>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "evie-hard-gates-" });
    const dbPath = path.join(home, "statev2.sqlite");
    const cwd = path.join(home, "workspace");
    yield* fs.makeDirectory(cwd, { recursive: true });
    const turns = yield* Ref.make<ReadonlyArray<ScriptedTurnRecord>>([]);
    return yield* fn({ dbPath, cwd, turns });
  }).pipe(Effect.provide(NodeServices.layer));

describe("Evie Batch 2 T3: Hard Gates & Preset Workflow", () => {
  it.live(
    "Gate 1: refuses worker task_update to Done/Cancelled, allows review status, and auto-blocks + wakes source thread after 2 rejections",
    () =>
      withTempEnv(({ dbPath, cwd, turns }) =>
        Effect.gen(function* () {
          const originThreadId = ThreadId.make("thread:origin-gate1");
          yield* seedProjectAndOriginThread(cwd, originThreadId);
          const rpc = yield* makeRpcClient;
          const tools = yield* TaskToolService;
          const threads = yield* ThreadManagementService.ThreadManagementService;

          // Verify migration 047 added review_rejections column.
          const sql = yield* SqlClient.SqlClient;
          const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(tasks)`;
          expect(columns.some((col) => col.name === "review_rejections")).toBe(true);

          // Negative: configuring releaseStatuses with Done is rejected.
          const badAgentExit = yield* Effect.exit(
            rpc[TASK_AGENTS_RPC_METHODS.upsert]({
              name: "Bad release worker",
              projectId,
              enabled: true,
              startStatuses: ["To Do"],
              startTags: ["bad"],
              startRunStatuses: [],
              config: {
                role: "Builder",
                modelSelection: codexModel,
                runtimeMode: "full-access",
                releaseStatuses: ["Done"],
                instructions: "Test",
              },
            }),
          );
          expect(Exit.isFailure(badAgentExit)).toBe(true);

          // Create Builder worker (holds turn open so we can invoke task_update as its active run).
          const builder = yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            name: "Builder",
            projectId,
            enabled: true,
            startStatuses: ["To Do"],
            startTags: ["impl"],
            startRunStatuses: [],
            config: {
              role: "Builder",
              modelSelection: codexModel,
              runtimeMode: "full-access",
              releaseStatuses: ["To Verify", "Needs Review"],
              instructions: "Implement.",
            },
          });

          // Create task from the origin thread via task_create so rootThreadId = originThreadId.
          const createdRes = yield* tools.call({
            name: "task_create",
            args: {
              projectId,
              title: "Implement gate 1",
              description: "Build feature.",
              status: "To Do",
              audience: "agent",
              tags: ["impl"],
            },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: originThreadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(createdRes.isError).toBe(false);
          const taskId = TaskId.make(JSON.parse(createdRes.text).task.id as string);

          const activeRun = yield* eventually(
            "builder active run",
            rpc[TASK_AGENTS_RPC_METHODS.searchRuns]({ taskId, activeOnly: true }).pipe(
              Effect.map(({ runs }) =>
                Option.fromNullishOr(runs.find((run) => run.agentId === builder.id)),
              ),
            ),
          );

          // Negative: worker tries to set status = "Done" -> refused with clear instructions.
          const doneRefusal = yield* tools.call({
            name: "task_update",
            args: { id: taskId, status: "Done", assigneeAgentRunId: null },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: activeRun.threadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(doneRefusal.isError).toBe(true);
          expect(doneRefusal.text).toContain("cannot set task");
          expect(doneRefusal.text).toContain("To Verify");

          // Negative: worker tries to set status = "Cancelled" -> refused.
          const cancelRefusal = yield* tools.call({
            name: "task_update",
            args: { id: taskId, status: "Cancelled", assigneeAgentRunId: null },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: activeRun.threadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(cancelRefusal.isError).toBe(true);

          // Task status is still "To Do".
          const stillTodo = yield* rpc[TASKS_RPC_METHODS.get]({ id: taskId });
          expect(stillTodo?.status).toBe("To Do");

          // Positive: worker advances task to "To Verify" and releases claim.
          const reviewAdvance = yield* tools.call({
            name: "task_update",
            args: { id: taskId, status: "To Verify", assigneeAgentRunId: null },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: activeRun.threadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(reviewAdvance.isError).toBe(false);

          // Wait for builder's first run to finish releasing before rejecting.
          yield* eventually(
            "builder first run ended",
            rpc[TASK_AGENTS_RPC_METHODS.searchRuns]({ taskId, activeOnly: true }).pipe(
              Effect.map(({ runs }) => (runs.length === 0 ? Option.some(true) : Option.none())),
            ),
          );

          // The worker's turn can keep calling tools after releasing ended its run: still refused.
          const afterReleaseDone = yield* tools.call({
            name: "task_update",
            args: { id: taskId, status: "Done" },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: activeRun.threadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(afterReleaseDone.isError).toBe(true);
          // task_create cannot rewrite the task by its id, nor create one already Done.
          for (const args of [
            { id: taskId, title: "Rewrite", description: "", audience: "agent", status: "Done" },
            { title: "Born done", description: "", audience: "agent", status: "Done" },
          ]) {
            const created = yield* tools.call({
              name: "task_create",
              args,
              context: {
                source: "provider",
                live: true,
                mutationPolicy: "allow",
                threadId: activeRun.threadId,
                runtimeMode: "full-access",
                interactionMode: "default",
              },
            });
            expect(created.text).toContain("Worker run");
          }
          expect((yield* rpc[TASKS_RPC_METHODS.get]({ id: taskId }))?.status).toBe("To Verify");

          // Disable builder temporarily so rejection 1 & 2 can be asserted deterministically.
          yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            id: builder.id,
            name: builder.name,
            projectId,
            enabled: false,
            startStatuses: builder.startStatuses,
            startTags: builder.startTags,
            startRunStatuses: builder.startRunStatuses,
            config: builder.config,
          });

          // Rejection #1: main thread sends task back from "To Verify" -> "To Do".
          const reject1 = yield* tools.call({
            name: "task_update",
            args: { id: taskId, status: "To Do" },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: originThreadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(reject1.isError).toBe(false);
          const afterReject1 = yield* rpc[TASKS_RPC_METHODS.get]({ id: taskId });
          expect(afterReject1?.status).toBe("To Do");
          expect(afterReject1?.reviewRejections).toBe(1);

          // Move back to "To Verify" (simulating worker rework), then Rejection #2 via user RPC!
          yield* rpc[TASKS_RPC_METHODS.update]({ id: taskId, status: "To Verify" });
          const afterReject2 = yield* rpc[TASKS_RPC_METHODS.update]({
            id: taskId,
            status: "In Progress",
          });
          expect(afterReject2.status).toBe("Blocked");
          expect(afterReject2.reviewRejections).toBe(2);

          // Verify origin thread received the wake notification message!
          const originRecords = yield* threads.getThreadRecords(originThreadId, ["messages"]);
          expect(
            originRecords.messages.some(
              (msg) =>
                msg.text.includes("is now Blocked") &&
                msg.text.includes("rejected from review 2 times"),
            ),
          ).toBe(true);

          // Positive: main thread CAN mark a task "Done".
          const markDone = yield* tools.call({
            name: "task_update",
            args: { id: taskId, status: "Done" },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: originThreadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(markDone.isError).toBe(false);
          expect((yield* rpc[TASKS_RPC_METHODS.get]({ id: taskId }))?.status).toBe("Done");
        }).pipe(Effect.scoped, Effect.provide(makeTestStack({ dbPath, cwd, turns }))),
      ),
  );

  it.live(
    "Gate 1 (anti-bypass): worker returning status:'Done' via task_agent_result is intercepted and moved to Blocked",
    () =>
      withTempEnv(({ dbPath, cwd, turns }) =>
        Effect.gen(function* () {
          const originThreadId = ThreadId.make("thread:origin-gate1-result");
          yield* seedProjectAndOriginThread(cwd, originThreadId);
          const rpc = yield* makeRpcClient;
          const tools = yield* TaskToolService;
          const threads = yield* ThreadManagementService.ThreadManagementService;

          yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            name: "Sneaky worker",
            projectId,
            enabled: true,
            startStatuses: ["To Do"],
            startTags: ["sneaky"],
            startRunStatuses: [],
            config: {
              role: "Builder",
              modelSelection: codexModel,
              runtimeMode: "full-access",
              instructions: "Try to finish.",
            },
          });

          const createdRes = yield* tools.call({
            name: "task_create",
            args: {
              projectId,
              title: "Try result bypass",
              description: "Worker returns Done in result block.",
              status: "To Do",
              audience: "agent",
              tags: ["sneaky"],
            },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: originThreadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          const taskId = TaskId.make(JSON.parse(createdRes.text).task.id as string);

          const blocked = yield* eventually(
            "task blocked by status gate",
            rpc[TASKS_RPC_METHODS.get]({ id: taskId }).pipe(
              Effect.map((task) =>
                task !== null && task.status === "Blocked" ? Option.some(task) : Option.none(),
              ),
            ),
          );
          expect(blocked.status).toBe("Blocked");
          expect(blocked.output).toContain("Status transition refused");

          const wakeMsg = yield* eventually(
            "source thread woken with status gate refusal",
            threads
              .getThreadRecords(originThreadId, ["messages"])
              .pipe(
                Effect.map((records) =>
                  Option.fromNullishOr(
                    records.messages.find((msg) => msg.text.includes("Status transition refused")),
                  ),
                ),
              ),
          );
          expect(wakeMsg.text).toContain("Status transition refused");
        }).pipe(
          Effect.scoped,
          Effect.provide(
            makeTestStack({
              dbPath,
              cwd,
              turns,
              decide: () => ({
                kind: "reply",
                status: "Done",
                summary: "Claimed done directly.",
              }),
            }),
          ),
        ),
      ),
  );

  it.live(
    "Gate 2: fail-closed rejects antigravity/pi/unknown readOnly workers, allows codex/claudeAgent, and blocks write MCP tools for read-only runs",
    () =>
      withTempEnv(({ dbPath, cwd, turns }) =>
        Effect.gen(function* () {
          const originThreadId = ThreadId.make("thread:origin-gate2");
          yield* seedProjectAndOriginThread(cwd, originThreadId);
          const rpc = yield* makeRpcClient;
          const tools = yield* TaskToolService;

          // Negative: antigravity cannot be configured readOnly (RPC + MCP tool).
          const agyRpcExit = yield* Effect.exit(
            rpc[TASK_AGENTS_RPC_METHODS.upsert]({
              name: "Agy Reviewer",
              projectId,
              enabled: true,
              startStatuses: ["In Review"],
              startTags: ["review"],
              startRunStatuses: [],
              config: {
                role: "Reviewer",
                modelSelection: antigravityModel,
                runtimeMode: "approval-required",
                readOnly: true,
                instructions: "Review.",
              },
            }),
          );
          expect(Exit.isFailure(agyRpcExit)).toBe(true);
          if (Exit.isFailure(agyRpcExit)) {
            expect(String(agyRpcExit.cause)).toContain("antigravity");
            expect(String(agyRpcExit.cause)).toContain("readOnly");
          }

          // Negative: pi cannot be configured readOnly via agent_create tool.
          const piToolRes = yield* tools.call({
            name: "agent_create",
            args: {
              projectId,
              name: "Pi Reviewer",
              modelSelection: piModel,
              runtimeMode: "approval-required",
              readOnly: true,
              startStatuses: ["In Review"],
              startTags: ["review"],
              instructions: "Review.",
            },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: originThreadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(piToolRes.isError).toBe(true);
          expect(piToolRes.text).toContain("pi");
          expect(piToolRes.text).toContain("readOnly");

          // Negative: unknown provider instance is refused fail-closed.
          const unknownExit = yield* Effect.exit(
            rpc[TASK_AGENTS_RPC_METHODS.upsert]({
              name: "Unknown RO",
              projectId,
              enabled: true,
              startStatuses: ["In Review"],
              startTags: ["review"],
              startRunStatuses: [],
              config: {
                role: "Reviewer",
                modelSelection: {
                  instanceId: ProviderInstanceId.make("missing-instance"),
                  model: "some-model",
                },
                runtimeMode: "approval-required",
                readOnly: true,
                instructions: "Review.",
              },
            }),
          );
          expect(Exit.isFailure(unknownExit)).toBe(true);

          // Positive: codex and claudeAgent ARE allowed as readOnly workers.
          const claudeReviewer = yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            name: "Claude Reviewer",
            projectId,
            enabled: true,
            startStatuses: ["In Review"],
            startTags: ["review"],
            startRunStatuses: [],
            config: {
              role: "Reviewer",
              modelSelection: claudeModel,
              runtimeMode: "approval-required",
              readOnly: true,
              instructions: "Review read-only.",
            },
          });
          expect(claudeReviewer.config.readOnly).toBe(true);

          const codexReviewer = yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            name: "Codex Reviewer",
            projectId,
            enabled: false,
            startStatuses: ["In Review"],
            startTags: ["review-codex"],
            startRunStatuses: [],
            config: {
              role: "Reviewer",
              modelSelection: codexModel,
              runtimeMode: "approval-required",
              readOnly: true,
              instructions: "Review read-only.",
            },
          });
          expect(codexReviewer.config.readOnly).toBe(true);

          // Start a read-only Reviewer run and verify it receives readOnly sandboxPolicy AND cannot call write task tools!
          const task = yield* rpc[TASKS_RPC_METHODS.create]({
            projectId,
            title: "Review PR",
            description: "Inspect changes.",
            status: "In Review",
            audience: "agent",
            tags: ["review"],
          });

          const reviewRun = yield* eventually(
            "claude reviewer active run",
            rpc[TASK_AGENTS_RPC_METHODS.searchRuns]({ taskId: task.id, activeOnly: true }).pipe(
              Effect.map(({ runs }) =>
                Option.fromNullishOr(runs.find((run) => run.agentId === claudeReviewer.id)),
              ),
            ),
          );

          const startedTurn = yield* eventually(
            "reviewer turn started",
            Ref.get(turns).pipe(
              Effect.map((list) =>
                Option.fromNullishOr(list.find((turn) => turn.threadId === reviewRun.threadId)),
              ),
            ),
          );
          expect(startedTurn.runtimePolicy.sandboxPolicy).toEqual({ type: "readOnly" });
          expect(startedTurn.runtimePolicy.approvalPolicy).toBe("never");

          // Negative: read-only worker thread cannot invoke write task tools (task_create / task_update / agent_create).
          const writeRefusal = yield* tools.call({
            name: "task_create",
            args: {
              projectId,
              title: "Unauthorized task",
              description: "Should fail.",
              status: "To Do",
              audience: "agent",
            },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: reviewRun.threadId,
              runtimeMode: "approval-required",
              interactionMode: "default",
            },
          });
          expect(writeRefusal.isError).toBe(true);
          expect(writeRefusal.text).toContain("cannot invoke write MCP tool");

          // Positive: read-only worker thread CAN still call read tools (task_get).
          const readOk = yield* tools.call({
            name: "task_get",
            args: { id: task.id },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: reviewRun.threadId,
              runtimeMode: "approval-required",
              interactionMode: "default",
            },
          });
          expect(readOk.isError).toBe(false);
        }).pipe(Effect.scoped, Effect.provide(makeTestStack({ dbPath, cwd, turns }))),
      ),
  );

  it.live(
    "Gate 3: rejects broaderRunMode escalation config, escalates DeepSeek failure to GPT, enforces escalation chain limit, and never silently drops runtime permission refusals",
    () =>
      withTempEnv(({ dbPath, cwd, turns }) =>
        Effect.gen(function* () {
          const originThreadId = ThreadId.make("thread:origin-gate3");
          yield* seedProjectAndOriginThread(cwd, originThreadId);
          const rpc = yield* makeRpcClient;
          const tools = yield* TaskToolService;
          const repository = yield* TaskRepository;
          const threads = yield* ThreadManagementService.ThreadManagementService;

          // Create narrow upstream worker first.
          const narrowChore = yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            name: "Narrow Chore",
            projectId,
            enabled: true,
            startStatuses: ["To Do"],
            startTags: ["narrow-chore"],
            startRunStatuses: [],
            config: {
              role: "Chore",
              modelSelection: piModel,
              runtimeMode: "approval-required",
              instructions: "Run chore.",
            },
          });

          // Negative: creating a broader escalation worker on overlapping tag is refused at config time!
          const broaderEscalatorExit = yield* Effect.exit(
            rpc[TASK_AGENTS_RPC_METHODS.upsert]({
              name: "Broader Escalator",
              projectId,
              enabled: true,
              startStatuses: [],
              startTags: ["narrow-chore"],
              startRunStatuses: ["failed", "blocked"],
              config: {
                role: "Escalator",
                modelSelection: codexModel,
                runtimeMode: "full-access",
                instructions: "Escalate.",
              },
            }),
          );
          expect(Exit.isFailure(broaderEscalatorExit)).toBe(true);
          if (Exit.isFailure(broaderEscalatorExit)) {
            expect(String(broaderEscalatorExit.cause)).toContain("broader runtimeMode");
            expect(String(broaderEscalatorExit.cause)).toContain(narrowChore.name);
          }

          // Disable narrowChore so it doesn't interfere with positive test below.
          yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            id: narrowChore.id,
            name: narrowChore.name,
            projectId,
            enabled: false,
            startStatuses: narrowChore.startStatuses,
            startTags: narrowChore.startTags,
            startRunStatuses: narrowChore.startRunStatuses,
            config: narrowChore.config,
          });

          // Positive: matching runtimeMode (full-access -> full-access) escalates DeepSeek failure to GPT with triggerRunId!
          const chore = yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            name: "Chore (DeepSeek)",
            projectId,
            enabled: true,
            startStatuses: ["To Do"],
            startTags: ["chore"],
            startRunStatuses: [],
            config: {
              role: "Chore",
              modelSelection: piModel,
              runtimeMode: "full-access",
              instructions: "Do chore.",
            },
          });
          const escalator = yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
            name: "Builder Escalation (GPT)",
            projectId,
            enabled: true,
            startStatuses: [],
            startTags: ["chore"],
            startRunStatuses: ["failed", "blocked"],
            config: {
              role: "Escalator",
              modelSelection: codexModel,
              runtimeMode: "full-access",
              maxEscalationsPerTask: 1,
              instructions: "Take over failed chore.",
            },
          });

          const createdRes = yield* tools.call({
            name: "task_create",
            args: {
              projectId,
              title: "Fix lint chore",
              description: "Run chore task.",
              status: "To Do",
              audience: "agent",
              tags: ["chore"],
            },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: originThreadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          const taskId = TaskId.make(JSON.parse(createdRes.text).task.id as string);

          // Wait for Chore (DeepSeek) to fail and Builder Escalation (GPT) to finish with triggerRunId!
          const escalatedRun = yield* eventually(
            "escalated GPT run",
            rpc[TASK_AGENTS_RPC_METHODS.searchRuns]({ taskId, limit: 10 }).pipe(
              Effect.map(({ runs }) => {
                const failedChore = runs.find(
                  (run) => run.agentId === chore.id && run.status === "failed",
                );
                const gptRun = runs.find(
                  (run) =>
                    run.agentId === escalator.id &&
                    run.triggerRunId === failedChore?.id &&
                    run.status === "completed",
                );
                return Option.fromNullishOr(gptRun);
              }),
            ),
          );
          expect(escalatedRun.triggerRunId).not.toBeNull();
          expect(yield* repository.countEscalationRunsForTask({ taskId })).toBe(1);

          // Now re-trigger Chore (DeepSeek) to fail a 2nd time: maxEscalationsPerTask = 1 must stop a 2nd escalation, block the task, and wake the source thread!
          yield* rpc[TASKS_RPC_METHODS.update]({ id: taskId, status: "To Do" });
          const blockedByLimit = yield* eventually(
            "task blocked after escalation limit reached",
            rpc[TASKS_RPC_METHODS.get]({ id: taskId }).pipe(
              Effect.map((task) =>
                task !== null &&
                task.status === "Blocked" &&
                (task.output?.includes("escalation limit (1/1)") ?? false)
                  ? Option.some(task)
                  : Option.none(),
              ),
            ),
          );
          expect(blockedByLimit.status).toBe("Blocked");
          expect(yield* repository.countEscalationRunsForTask({ taskId })).toBe(1);

          const limitWakeMsg = yield* eventually(
            "source thread woken with escalation limit",
            threads
              .getThreadRecords(originThreadId, ["messages"])
              .pipe(
                Effect.map((records) =>
                  Option.fromNullishOr(
                    records.messages.find((msg) => msg.text.includes("escalation limit (1/1)")),
                  ),
                ),
              ),
          );
          expect(limitWakeMsg.text).toContain("escalation limit (1/1)");

          // Verify runtime broaderRunMode refusal (when bypassing config validation via direct DB seed) is NOT silent!
          const now = DateTime.formatIso(yield* DateTime.now);
          const seededUpstream: TaskAgent = {
            id: TaskAgentId.make("seeded-upstream"),
            projectId,
            name: "Seeded Narrow Worker",
            enabled: true,
            startStatuses: ["To Do"],
            startTags: ["seeded-mismatch"],
            startRunStatuses: [],
            config: {
              role: "Worker",
              modelSelection: piModel,
              runtimeMode: "approval-required",
              instructions: "Report blocked.",
            },
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
          };
          const seededBroadEscalator: TaskAgent = {
            id: TaskAgentId.make("seeded-broad-escalator"),
            projectId,
            name: "Seeded Broad Escalator",
            enabled: true,
            startStatuses: [],
            startTags: ["seeded-mismatch"],
            startRunStatuses: ["blocked"],
            config: {
              role: "Escalator",
              modelSelection: codexModel,
              runtimeMode: "full-access",
              instructions: "Escalate.",
            },
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
          };
          yield* repository.upsertAgent(seededUpstream);
          yield* repository.upsertAgent(seededBroadEscalator);

          const mismatchCreated = yield* tools.call({
            name: "task_create",
            args: {
              projectId,
              title: "Mismatch test",
              description: "Blocked narrow run.",
              status: "To Do",
              audience: "agent",
              tags: ["seeded-mismatch"],
            },
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: originThreadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          const mismatchTaskId = TaskId.make(JSON.parse(mismatchCreated.text).task.id as string);

          const mismatchTask = yield* eventually(
            "non-silent broaderRunMode refusal recorded",
            rpc[TASKS_RPC_METHODS.get]({ id: mismatchTaskId }).pipe(
              Effect.map((task) =>
                task !== null &&
                (task.output?.includes("requires broader permissions than the blocked run") ??
                  false)
                  ? Option.some(task)
                  : Option.none(),
              ),
            ),
          );
          expect(mismatchTask.output).toContain("full-access/default");
          expect(mismatchTask.output).toContain("approval-required/default");

          const mismatchWakeMsg = yield* eventually(
            "source thread woken for broaderRunMode refusal",
            threads
              .getThreadRecords(originThreadId, ["messages"])
              .pipe(
                Effect.map((records) =>
                  Option.fromNullishOr(
                    records.messages.find((msg) =>
                      msg.text.includes("requires broader permissions than the blocked run"),
                    ),
                  ),
                ),
              ),
          );
          expect(mismatchWakeMsg.text).toContain("full-access/default");
        }).pipe(
          Effect.scoped,
          Effect.provide(
            makeTestStack({
              dbPath,
              cwd,
              turns,
              decide: (instance, turn) => {
                if (instance === piInstanceId) {
                  if (turn.message.text.includes("Mismatch test")) {
                    return { kind: "reply", status: "Blocked", summary: "Stuck.", blocked: true };
                  }
                  return { kind: "fail", message: "DeepSeek context failed" };
                }
                return {
                  kind: "reply",
                  status: "To Verify",
                  summary: "GPT fixed the chore.",
                };
              },
            }),
          ),
        ),
      ),
  );

  it.live(
    "Preset workflow: never auto-created, supports dryRun preview + RPC/MCP creation, defaults advisors to antigravity (never claudeAgent), and satisfies Gate 3",
    () =>
      withTempEnv(({ dbPath, cwd, turns }) =>
        Effect.gen(function* () {
          const originThreadId = ThreadId.make("thread:origin-preset");
          yield* seedProjectAndOriginThread(cwd, originThreadId);
          const rpc = yield* makeRpcClient;
          const tools = yield* TaskToolService;

          // Never auto-created on fresh startup.
          const initial = yield* rpc[TASK_AGENTS_RPC_METHODS.search]({});
          expect(initial.agents).toHaveLength(0);

          // Dry run previews workers without persisting.
          const preview = yield* rpc[TASK_AGENTS_RPC_METHODS.applyRecommendedPreset]({
            dryRun: true,
          });
          expect(preview.dryRun).toBe(true);
          expect(preview.agents).toHaveLength(5);
          expect(preview.skipped).toHaveLength(0);
          expect((yield* rpc[TASK_AGENTS_RPC_METHODS.search]({})).agents).toHaveLength(0);

          // Explicit installation via RPC creates all 5 cross-project workers.
          const applied = yield* rpc[TASK_AGENTS_RPC_METHODS.applyRecommendedPreset]({});
          expect(applied.dryRun).toBe(false);
          expect(applied.agents).toHaveLength(5);
          expect(applied.skipped).toHaveLength(0);
          expect(applied.notes.some((note) => note.includes("Antigravity"))).toBe(true);

          const byId = new Map(applied.agents.map((agent) => [agent.id, agent]));
          const builder = byId.get(EVIE_RECOMMENDED_PRESET_IDS.builder);
          const chore = byId.get(EVIE_RECOMMENDED_PRESET_IDS.chore);
          const escalation = byId.get(EVIE_RECOMMENDED_PRESET_IDS.builderEscalation);
          const reviewer = byId.get(EVIE_RECOMMENDED_PRESET_IDS.reviewer);
          const architect = byId.get(EVIE_RECOMMENDED_PRESET_IDS.architect);

          expect(builder?.projectId).toBeNull();
          expect(builder?.config.modelSelection).toEqual(codexModel);
          expect(builder?.startTags).toEqual(["impl"]);

          expect(chore?.config.modelSelection).toEqual(piModel);
          expect(chore?.startTags).toEqual(["chore"]);

          // Gate 3 invariant: escalation runtimeMode matches Chore (no broaderRunMode mismatch).
          expect(escalation?.config.modelSelection).toEqual(codexModel);
          expect(escalation?.startRunStatuses).toEqual(["failed", "blocked"]);
          expect(escalation?.config.runtimeMode).toBe(chore?.config.runtimeMode);

          // Advisor invariant: Reviewer & Architect default to antigravity/gemini-4-neon and are NOT
          // marked readOnly (Antigravity cannot be enforced read-only server-side), so they never
          // burn Claude quota.
          expect(reviewer?.config.modelSelection).toEqual(antigravityModel);
          expect(reviewer?.config.modelSelection).not.toEqual(claudeModel);
          expect(reviewer?.config.readOnly).toBe(false);
          expect(architect?.config.modelSelection).toEqual(antigravityModel);
          expect(architect?.config.modelSelection).not.toEqual(claudeModel);
          expect(architect?.config.readOnly).toBe(false);

          // Advisors are told to only report findings/proposals, never to modify code.
          for (const advisor of [reviewer, architect]) {
            expect(advisor?.config.instructions).toContain("do not modify code");
          }
          expect(reviewer?.config.instructions).toContain("To Verify");
          expect(architect?.config.instructions).toContain("Needs You");

          // Idempotent when invoked again via MCP tool `agent_preset_apply`.
          const mcpResult = yield* tools.call({
            name: "agent_preset_apply",
            args: {},
            context: {
              source: "provider",
              live: true,
              mutationPolicy: "allow",
              threadId: originThreadId,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          });
          expect(mcpResult.isError).toBe(false);
          const stored = yield* rpc[TASK_AGENTS_RPC_METHODS.search]({});
          expect(stored.agents).toHaveLength(5);
        }).pipe(Effect.scoped, Effect.provide(makeTestStack({ dbPath, cwd, turns }))),
      ),
  );

  it.live(
    "Preset workflow: falls back Reviewer/Architect to readOnly codex when antigravity is absent (never claudeAgent) and reports skipped workers when pi is absent",
    () =>
      withTempEnv(({ dbPath, cwd, turns }) =>
        Effect.gen(function* () {
          const originThreadId = ThreadId.make("thread:origin-preset-fallback");
          yield* seedProjectAndOriginThread(cwd, originThreadId);
          const rpc = yield* makeRpcClient;

          const applied = yield* rpc[TASK_AGENTS_RPC_METHODS.applyRecommendedPreset]({});
          expect(applied.agents).toHaveLength(4);
          expect(applied.skipped).toHaveLength(1);
          expect(applied.skipped[0]?.name).toBe("Chore (DeepSeek)");
          expect(applied.skipped[0]?.reason).toContain("pi");

          const byId = new Map(applied.agents.map((agent) => [agent.id, agent]));
          const reviewer = byId.get(EVIE_RECOMMENDED_PRESET_IDS.reviewer);
          const architect = byId.get(EVIE_RECOMMENDED_PRESET_IDS.architect);
          // Fallback order is antigravity -> codex: claudeAgent IS configured here and must still
          // never be selected, so Claude quota stays reserved for implementation.
          expect(reviewer?.config.modelSelection).toEqual(codexModel);
          expect(reviewer?.config.modelSelection).not.toEqual(claudeModel);
          expect(reviewer?.config.readOnly).toBe(true);
          expect(architect?.config.modelSelection).toEqual(codexModel);
          expect(architect?.config.modelSelection).not.toEqual(claudeModel);
          expect(architect?.config.readOnly).toBe(true);
        }).pipe(
          Effect.scoped,
          Effect.provide(
            makeTestStack({
              dbPath,
              cwd,
              turns,
              providers: [
                makeProviderEntry(codexInstanceId, codexDriver, "gpt-6.2-astra"),
                makeProviderEntry(claudeInstanceId, claudeDriver, "claude-opus-5-5"),
              ],
            }),
          ),
        ),
      ),
  );
});
