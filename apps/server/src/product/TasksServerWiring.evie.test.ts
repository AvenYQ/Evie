// Adapted from Up.computer (MIT).
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthStandardClientScopes,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  EventId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  type ThreadId,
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
  TaskAgentsRpcGroup,
  TasksRpcGroup,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as McpServer from "effect/ai/McpServer";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SqlClient from "effect/sql/SqlClient";

import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as BackgroundNotices from "../background/BackgroundNotices.ts";
import { ServerConfig } from "../config.ts";
import {
  mergeRpcContributionGroups,
  productFeatureLayer,
  productMcpToolsLayer,
  rpcContributionHandlersLayer,
  rpcContributionScopes,
  ServerProduct,
} from "../extensionApi.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ACTIVE_TASK_TOOL_SPECS, BotToolkit, TASK_TOOL_SPECS } from "@t3tools/tasks-server/feature";
import { PUBLIC_SERVER_PRODUCT } from "./publicProduct.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex-evie-tasks-wiring");
const workerModel: ModelSelection = { instanceId, model: "evie-worker" };
const projectId = ProjectId.make("project:evie-tasks-wiring");
const rpcScopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];

type TasksAndAgentsRpc = Rpc.AddMiddleware<
  RpcGroup.Rpcs<typeof TasksRpcGroup> | RpcGroup.Rpcs<typeof TaskAgentsRpcGroup>,
  typeof RpcScopeAuthorization
>;

interface StartedTurn {
  readonly threadId: ThreadId;
  readonly text: string;
}

/**
 * A scripted provider: every turn answers with a `task_agent_result` block and
 * completes, which is what a worker's run expects from its harness.
 */
function makeWorkerAdapter(
  started: Ref.Ref<ReadonlyArray<StartedTurn>>,
): ProviderAdapter.ProviderAdapter["Service"] {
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
          input: ProviderAdapter.ProviderAdapterTurnInput,
          id: ProviderTurnId,
          status: "running" | "completed",
          at: DateTime.Utc,
        ): ProviderAdapter.ProviderAdapterEvent => ({
          type: "provider_turn.updated",
          driver,
          providerTurn: {
            id,
            providerThreadId: input.providerThread.id,
            nodeId: input.rootNodeId,
            runAttemptId: input.attemptId,
            nativeTurnRef: { driver, nativeId: `native:${id}`, strength: "strong" },
            ordinal: input.providerTurnOrdinal,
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
          startTurn: (input) =>
            Effect.gen(function* () {
              yield* Ref.update(started, (turns) => [
                ...turns,
                { threadId: input.threadId, text: input.message.text },
              ]);
              const at = yield* DateTime.now;
              const id = ProviderTurnId.make(`provider-turn:${input.attemptId}`);
              yield* Queue.offer(events, providerTurn(input, id, "running", at));
              yield* Queue.offer(events, {
                type: "message.updated",
                driver,
                message: {
                  id: `message:${input.runId}:reply` as never,
                  threadId: input.threadId,
                  runId: input.runId,
                  nodeId: null,
                  role: "assistant",
                  text: `Done.\n\n~~~task_agent_result\n${JSON.stringify({
                    status: "Needs Review",
                    summary: "Wired the task through its worker.",
                    blocked: false,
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
              yield* Queue.offer(events, providerTurn(input, id, "completed", at));
              yield* Queue.offer(events, {
                type: "turn.terminal",
                driver,
                providerThreadId: input.providerThread.id,
                providerTurnId: id,
                runOrdinal: input.runOrdinal,
                status: "completed",
                failure: null,
                threadDisposition: "reusable",
              });
            }),
          steerTurn: () => Effect.void,
          interruptTurn: () => Effect.void,
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused readThreadSnapshot"),
          rollbackThread: () => Effect.die("unused rollbackThread"),
          forkThread: () => Effect.die("unused forkThread"),
        };
      }),
  };
}

/**
 * What the CLI boots for a product: the runtime with a scripted provider, the
 * tasks feature composed through it, and the product's RPC handlers built
 * beside the feature layer as `ws.ts` builds them.
 */
function makeStack(input: {
  readonly dbPath: string;
  readonly cwd: string;
  readonly started: Ref.Ref<ReadonlyArray<StartedTurn>>;
  readonly sessionId: string;
}) {
  const database = SqlitePersistence.layerFromPath(input.dbPath).pipe(
    Layer.provide(NodeServices.layer),
  );
  const runtime = ProviderReplayHarness.layerWithRegistry(
    { name: "evie-tasks-wiring", runtimePolicyOverride: { cwd: input.cwd } },
    ProviderAdapterRegistry.layerSingle(makeWorkerAdapter(input.started)),
    { databaseLayer: database },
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
    // The worker's model selection names this instance, so the catalog has to offer it.
    Layer.provideMerge(
      Layer.mock(ProviderRegistry)({
        getProviders: Effect.succeed([{ instanceId, driver } as ServerProvider]),
      }),
    ),
    Layer.provideMerge(
      ServerSettings.layerTest({ providerInstances: { [instanceId]: { driver } } }).pipe(
        Layer.orDie,
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  // The contributions helper erases the services its handlers need; here is where they come from.
  const rpcHandlers = rpcContributionHandlersLayer(PUBLIC_SERVER_PRODUCT.rpc, {
    currentSessionId: AuthSessionId.make(input.sessionId),
  }) as Layer.Layer<Rpc.ToHandler<TasksAndAgentsRpc>>;
  const product = Layer.mergeAll(
    productMcpToolsLayer.pipe(Layer.provideMerge(McpServer.McpServer.layer)),
    rpcHandlers,
  ).pipe(
    // The feature's own services back both the MCP tools and the RPC handlers.
    Layer.provideMerge(productFeatureLayer),
    Layer.provideMerge(core),
    Layer.provide(Layer.succeed(ServerProduct, PUBLIC_SERVER_PRODUCT)),
  );
  return product;
}

/** The product's RPC client: the contributions it registered, behind their scopes. */
const makeRpcClient = (scopes: ReadonlyArray<AuthEnvironmentScope> = rpcScopes) =>
  Effect.gen(function* () {
    const merged = mergeRpcContributionGroups(
      RpcGroup.make(),
      PUBLIC_SERVER_PRODUCT.rpc,
    ) as unknown as RpcGroup.RpcGroup<TasksAndAgentsRpc>;
    return yield* RpcTest.makeClient(merged).pipe(
      Effect.provide(
        RpcAuthorization.layer(scopes, undefined, rpcContributionScopes(PUBLIC_SERVER_PRODUCT.rpc)),
      ),
    );
  });

/**
 * The async work settles in the effect worker a moment after the RPC returns. Retry the
 * read instead of sleeping: each attempt is a database read, so it yields on its own.
 */
const eventually = <A, E, R>(label: string, read: Effect.Effect<Option.Option<A>, E, R>) =>
  read.pipe(
    Effect.filterOrFail(Option.isSome, () => label),
    Effect.map((value) => value.value),
    Effect.retry(Schedule.recurs(4_000)),
  );

const migrations = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly version: number; readonly namespace: string }>`
    SELECT namespace, version FROM feature_migration_history ORDER BY version ASC
  `;
});

const seedProject = (workspaceRoot: string) =>
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    yield* projects.apply({
      sequence: 1,
      eventId: EventId.make("event:evie-tasks-wiring-project"),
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
        title: "Evie tasks wiring",
        workspaceRoot,
        defaultModelSelection: workerModel,
        scripts: [],
        createdAt: "2026-11-28T00:00:00.000Z",
        updatedAt: "2026-11-28T00:00:00.000Z",
      },
    });
  });

describe("Evie tasks server wiring", () => {
  it("enforces RFP-02 dual-surface Bot MCP tool registration boundary between BotToolkit and TASK_TOOL_SPECS", () => {
    // Lifecycle provisioning tools run from external orchestrator/builder chats where caller() is not yet the target bot.
    const ORCHESTRATOR_ONLY_BOT_TOOLS = ["bot_create", "bot_update"] as const;
    // Self-service tools bound to the calling bot's own thread (permanent chat, task run, or subagent) via McpInvocationContext.
    const BOT_CHAT_ONLY_SELF_TOOLS = [
      "bot_assign",
      "bot_forget",
      "bot_history_search",
      "bot_memory",
      "bot_memory_search",
      "bot_propose_memory",
      "bot_remember",
    ] as const;
    // Cross-project Bot subagent delegation & quick consultation callable from any active project thread via BotToolkit.
    const BOT_DELEGATION_TOOLKIT_TOOLS = ["bot_consult", "bot_delegate"] as const;
    // Any new dual-surface Bot capability (usable both from orchestrator chats and standalone BotMcpToolsLive sessions)
    // MUST be wired in BOTH TASK_TOOL_SPECS and BotToolkit and listed here.
    const SHARED_DUAL_SURFACE_BOT_TOOLS: ReadonlyArray<string> = [];

    const taskSpecBotTools = TASK_TOOL_SPECS.map((spec) => spec.name)
      .filter((name) => name.startsWith("bot_"))
      .sort();
    const activeTaskBotTools = ACTIVE_TASK_TOOL_SPECS.map((spec) => spec.name)
      .filter((name) => name.startsWith("bot_"))
      .sort();
    const botToolkitTools = Object.keys(BotToolkit.tools).sort();

    expect(activeTaskBotTools).toEqual(taskSpecBotTools);
    expect(taskSpecBotTools).toEqual(
      [...ORCHESTRATOR_ONLY_BOT_TOOLS, ...SHARED_DUAL_SURFACE_BOT_TOOLS].sort(),
    );
    expect(botToolkitTools).toEqual(
      [
        ...BOT_CHAT_ONLY_SELF_TOOLS,
        ...BOT_DELEGATION_TOOLKIT_TOOLS,
        ...SHARED_DUAL_SURFACE_BOT_TOOLS,
      ].sort(),
    );
  });

  it.live(
    "applies all 53 evie.tasks migrations once, serves task RPCs, and keeps both across a restart",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "evie-tasks-wiring-" });
        const dbPath = path.join(home, "statev2.sqlite");
        const cwd = path.join(home, "workspace");
        yield* fs.makeDirectory(cwd, { recursive: true });
        const started = yield* Ref.make<ReadonlyArray<StartedTurn>>([]);

        const firstRun = Effect.gen(function* () {
          const applied = yield* migrations;
          expect(applied).toHaveLength(53);
          expect(applied.map((row) => row.namespace)).toEqual(
            Array.from({ length: 53 }, () => "evie.tasks"),
          );
          expect(applied.map((row) => row.version)).toEqual(
            Array.from({ length: 53 }, (_unused, index) => index + 1),
          );

          const mcp = yield* McpServer.McpServer;
          const toolNames = mcp.tools.map(({ tool }) => tool.name);
          expect(toolNames).toContain("task_create");
          expect(toolNames).toContain("task_search");
          expect(toolNames).toContain("task_update");
          expect(toolNames).toContain("agent_create");
          expect(toolNames).toContain("agent_preset_apply");
          // Batch 3 registers the bots: every tool from both BotToolkit and active bot TASK_TOOL_SPECS is mounted.
          expect(toolNames).toContain("bot_create");
          expect(toolNames).toContain("bot_update");
          for (const botToolName of Object.keys(BotToolkit.tools)) {
            expect(toolNames).toContain(botToolName);
          }
          expect(toolNames).not.toContain("automation_create");
          expect(toolNames).not.toContain("task_schedule_add");
          expect(toolNames).not.toContain("instruction_updates_get");

          yield* seedProject(cwd);
          const rpc = yield* makeRpcClient();
          expect(
            yield* rpc[TASKS_RPC_METHODS.updatePromptSettings]({
              allChats: "Global instructions",
              taskCreation: "Task instructions",
            }).pipe(Effect.flip),
          ).toMatchObject({
            _tag: "EnvironmentAuthorizationError",
            requiredPermission: AuthSettingsWriteScope,
          });
          const settings = yield* ServerSettings.ServerSettingsService;
          expect((yield* settings.getSettings).customInstructions).toBe("");
          expect((yield* rpc[TASKS_RPC_METHODS.getPromptSettings]({})).taskCreation).not.toBe(
            "Task instructions",
          );
          expect(
            yield* rpc[TASKS_RPC_METHODS.updatePromptSettings]({
              taskCreation: "Task instructions",
              base: { allChats: "" },
            }),
          ).toMatchObject({ taskCreation: "Task instructions", conflicts: [] });
          const owner = yield* makeRpcClient(AuthStandardClientScopes);
          expect(
            yield* owner[TASKS_RPC_METHODS.updatePromptSettings]({
              allChats: "Global instructions",
            }),
          ).toMatchObject({ allChats: "Global instructions", conflicts: [] });
          expect(
            yield* rpc[TASKS_RPC_METHODS.updatePromptSettings]({ allChats: "" }).pipe(Effect.flip),
          ).toMatchObject({ requiredPermission: AuthSettingsWriteScope });
          expect((yield* settings.getSettings).customInstructions).toBe("Global instructions");
          const created = yield* rpc[TASKS_RPC_METHODS.create]({
            projectId,
            title: "Created over RPC",
            description: "The client can queue work.",
            status: "To Do",
            audience: "person",
          });
          const listed = yield* rpc[TASKS_RPC_METHODS.search]({ projectId });
          const stored = listed.tasks.find((task) => task.id === created.id);
          expect(stored?.title).toBe("Created over RPC");
          return created.id;
        });

        const taskId = yield* firstRun.pipe(
          Effect.scoped,
          Effect.provide(makeStack({ dbPath, cwd, started, sessionId: "evie-tasks-wiring" })),
        );

        // The same database in a new process: nothing applies twice and the task survives.
        const restarted = Effect.gen(function* () {
          expect(yield* migrations).toHaveLength(53);
          const rpc = yield* makeRpcClient();
          const task = yield* rpc[TASKS_RPC_METHODS.get]({ id: taskId });
          expect(task?.title).toBe("Created over RPC");
        });

        yield* restarted.pipe(
          Effect.scoped,
          Effect.provide(
            makeStack({ dbPath, cwd, started, sessionId: "evie-tasks-wiring-restart" }),
          ),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("runs a task through its worker in a hidden thread and writes the result back", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "evie-tasks-run-" });
      const dbPath = path.join(home, "statev2.sqlite");
      const cwd = path.join(home, "workspace");
      yield* fs.makeDirectory(cwd, { recursive: true });
      const started = yield* Ref.make<ReadonlyArray<StartedTurn>>([]);

      yield* Effect.gen(function* () {
        yield* seedProject(cwd);
        const rpc = yield* makeRpcClient();
        const worker = yield* rpc[TASK_AGENTS_RPC_METHODS.upsert]({
          name: "Evie worker",
          projectId,
          enabled: true,
          startStatuses: ["To Do"],
          startTags: [],
          startRunStatuses: [],
          config: {
            role: "Developer",
            modelSelection: workerModel,
            runtimeMode: "full-access",
            instructions: "Finish the task and report with task_agent_result.",
          },
        });
        const task = yield* rpc[TASKS_RPC_METHODS.create]({
          projectId,
          title: "Run through a worker",
          description: "The worker replies with a result block.",
          status: "To Do",
          audience: "agent",
        });

        const run = yield* eventually(
          "the worker's run",
          rpc[TASK_AGENTS_RPC_METHODS.searchRuns]({ taskId: task.id, limit: 5 }).pipe(
            Effect.map(({ runs }) =>
              Option.fromNullishOr(runs.find((candidate) => candidate.agentId === worker.id)),
            ),
          ),
        );

        const finished = yield* eventually(
          "the task result writeback",
          rpc[TASKS_RPC_METHODS.get]({ id: task.id }).pipe(
            Effect.map((current) =>
              current !== null &&
              current.status === "Needs Review" &&
              current.assigneeAgentRunId === null &&
              current.output !== null
                ? Option.some(current)
                : Option.none(),
            ),
          ),
        );
        expect(finished.output).toContain("Wired the task through its worker.");

        // Its own thread is hidden from every list, and the scripted provider ran in it.
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const shell = yield* threads.getThreadShell(run.threadId);
        expect(shell?.sidebarHidden).toBe(true);
        expect((yield* Ref.get(started)).map((turn) => turn.threadId)).toContain(run.threadId);
      }).pipe(
        Effect.scoped,
        Effect.provide(makeStack({ dbPath, cwd, started, sessionId: "evie-tasks-run" })),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
