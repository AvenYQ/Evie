import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  CommandId,
  EnvironmentId,
  EventId,
  IsoDateTime,
  MessageId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  ComposerContextId,
  type OrchestrationMessageContext,
} from "@t3tools/contracts/composerContext";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import type { ProjectTrackedFolder } from "@t3tools/contracts/project";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RpcScopeAuthorization } from "@t3tools/contracts/rpc";
import type { ServerProvider } from "@t3tools/contracts/server";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import {
  BOTS_RPC_METHODS,
  BotsRpcGroup,
  TaskAgentId,
  TaskAgentRunId,
  TaskEventId,
  TaskId,
  TaskTag,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";

import * as RpcAuthorization from "../../../../apps/server/src/auth/RpcAuthorization.ts";
import * as BackgroundNotices from "../../../../apps/server/src/background/BackgroundNotices.ts";
import { ServerConfig } from "../../../../apps/server/src/config.ts";
import {
  composeExperimentalServerFeatures,
  McpInvocationContext,
  mergeRpcContributionGroups,
  productFeatureLayer,
  productMcpToolsLayer,
  rpcContributionHandlersLayer,
  rpcContributionScopes,
  ServerProduct,
  TurnContextRefusal,
} from "../../../../apps/server/src/extensionApi.ts";
import * as McpToolExposure from "../../../../apps/server/src/mcp/McpToolExposure.ts";
import { CodexProviderCapabilities } from "../../../../apps/server/src/orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "../../../../apps/server/src/orchestration-v2/CommandReceiptStore.ts";
import * as DelegatedTaskQuestionReactor from "../../../../apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts";
import * as ProjectStore from "../../../../apps/server/src/orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../../../../apps/server/src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../../../../apps/server/src/orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../../../apps/server/src/persistence/Sqlite.ts";
import { ProjectService } from "../../../../apps/server/src/project/ProjectService.ts";
import { ProviderRegistry } from "../../../../apps/server/src/provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../../apps/server/src/serverSettings.ts";
import * as ProviderReplayHarness from "../../../../apps/server/testkit/ProviderReplayHarness.ts";
import type * as ProviderAdapter from "../../../provider-core/src/server/ProviderAdapter.ts";
import { ACP_SESSION_MODE_OPTION_ID } from "../../../provider-acp/src/server/sessionConfig.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import { TASKS_SERVER_FEATURE } from "../serverFeature.ts";
import { BotService } from "./BotService.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex-bot-subagents");
const botModel: ModelSelection = {
  instanceId,
  model: "gpt-5.4-bot",
  options: [{ id: ACP_SESSION_MODE_OPTION_ID, value: "bypassPermissions" }],
};
const parentModel: ModelSelection = { instanceId, model: "gpt-5.4-main" };
const botHomeProject = ProjectId.make("project:bot-private-home");
const externalProject = ProjectId.make("project:external-app");
const timestamp = "2026-12-21T04:00:00.000Z";
const HOLD = "[HOLD_SUBAGENT_TURN]";

const TASKS_PRODUCT = composeExperimentalServerFeatures([TASKS_SERVER_FEATURE]);
const rpcScopes: ReadonlyArray<AuthEnvironmentScope> = [
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
];

type BotsRpc = Rpc.AddMiddleware<RpcGroup.Rpcs<typeof BotsRpcGroup>, typeof RpcScopeAuthorization>;

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "bot-subagents-test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "bot-subagents-test", version: "1" },
  },
  getClientCapabilities: Effect.succeed({}),
});

interface RecordedTurn {
  readonly threadId: ThreadId;
  readonly runId: string;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly context: OrchestrationMessageContext | undefined;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: string | undefined;
}

interface HeldTurn {
  readonly input: ProviderAdapter.ProviderAdapterTurnInput;
  readonly providerTurnId: ProviderTurnId;
  readonly events: Queue.Queue<ProviderAdapter.ProviderAdapterEvent>;
}

function makeScriptedAdapter(
  started: Ref.Ref<ReadonlyArray<RecordedTurn>>,
  heldByThread: Map<ThreadId, HeldTurn>,
): ProviderAdapter.ProviderAdapter["Service"] {
  const providerTurn = (
    input: ProviderAdapter.ProviderAdapterTurnInput,
    id: ProviderTurnId,
    status: "running" | "completed" | "interrupted",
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
    getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (sessionInput) =>
      Effect.gen(function* () {
        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
        const now = yield* DateTime.now;
        const heldByTurnId = new Map<ProviderTurnId, HeldTurn>();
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
              const msg = input.message as OrchestrationV2ConversationMessage;
              yield* Ref.update(started, (all) => [
                ...all,
                {
                  threadId: input.threadId,
                  runId: input.runId,
                  text: msg.text,
                  attachments: msg.attachments,
                  context: msg.context,
                  modelSelection: input.modelSelection,
                  runtimeMode: input.runtimePolicy.runtimeMode,
                },
              ]);
              const at = yield* DateTime.now;
              const turnId = ProviderTurnId.make(`provider-turn:${input.attemptId}`);
              yield* Queue.offer(events, providerTurn(input, turnId, "running", at));
              if (msg.text.includes(HOLD)) {
                const entry: HeldTurn = { input, providerTurnId: turnId, events };
                heldByTurnId.set(turnId, entry);
                heldByThread.set(input.threadId, entry);
                return;
              }
              yield* completeTurn(
                entryFor(input, turnId, events),
                `Bot completed: ${input.threadId}`,
              );
            }),
          steerTurn: () => Effect.void,
          interruptTurn: ({ providerTurnId }) =>
            Effect.gen(function* () {
              const held = heldByTurnId.get(providerTurnId);
              if (!held) return;
              heldByTurnId.delete(providerTurnId);
              heldByThread.delete(held.input.threadId);
              const at = yield* DateTime.now;
              yield* Queue.offer(
                held.events,
                providerTurn(held.input, providerTurnId, "interrupted", at),
              );
              yield* Queue.offer(held.events, {
                type: "turn.terminal",
                driver,
                providerThreadId: held.input.providerThread.id,
                providerTurnId,
                runOrdinal: held.input.runOrdinal,
                status: "interrupted",
                failure: null,
                threadDisposition: "reusable",
              });
            }),
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused readThreadSnapshot"),
          rollbackThread: () => Effect.die("unused rollbackThread"),
          forkThread: () => Effect.die("unused forkThread"),
        };
      }),
  };
}

const entryFor = (
  input: ProviderAdapter.ProviderAdapterTurnInput,
  providerTurnId: ProviderTurnId,
  events: Queue.Queue<ProviderAdapter.ProviderAdapterEvent>,
): HeldTurn => ({ input, providerTurnId, events });

const completeTurn = (held: HeldTurn, replyText: string) =>
  Effect.gen(function* () {
    const at = yield* DateTime.now;
    const { input, providerTurnId, events } = held;
    yield* Queue.offer(events, {
      type: "message.updated",
      driver,
      message: {
        id: MessageId.make(`message:${input.runId}:reply`),
        threadId: input.threadId,
        runId: input.runId,
        nodeId: null,
        role: "assistant",
        text: replyText,
        attachments: [],
        streaming: false,
        createdBy: "agent",
        creationSource: "provider",
        createdAt: at,
        updatedAt: at,
      },
    });
    yield* Queue.offer(events, {
      type: "provider_turn.updated",
      driver,
      providerTurn: {
        id: providerTurnId,
        providerThreadId: input.providerThread.id,
        nodeId: input.rootNodeId,
        runAttemptId: input.attemptId,
        nativeTurnRef: { driver, nativeId: `native:${providerTurnId}`, strength: "strong" },
        ordinal: input.providerTurnOrdinal,
        status: "completed",
        startedAt: at,
        completedAt: at,
      },
    });
    yield* Queue.offer(events, {
      type: "turn.terminal",
      driver,
      providerThreadId: input.providerThread.id,
      providerTurnId,
      runOrdinal: input.runOrdinal,
      status: "completed",
      failure: null,
      threadDisposition: "reusable",
    });
  });

function makeTestLayer(
  started: Ref.Ref<ReadonlyArray<RecordedTurn>>,
  heldByThread: Map<ThreadId, HeldTurn>,
) {
  const db = SqlitePersistence.layerMemory;
  const runtime = ProviderReplayHarness.layerWithRegistry(
    { name: "evie-bot-subagents", runtimePolicyOverride: { cwd: "/tmp" } },
    ProviderAdapterRegistry.layerSingle(makeScriptedAdapter(started, heldByThread)),
    {
      databaseLayer: db,
      settings: { providerInstances: { [instanceId]: { driver } } },
    },
  );
  const core = Layer.mergeAll(
    ThreadManagementService.layer,
    ProjectStore.layer,
    BackgroundNotices.layer,
  ).pipe(
    Layer.provideMerge(CommandReceiptStore.layer),
    Layer.provideMerge(runtime),
    Layer.provideMerge(db),
    Layer.provideMerge(
      Layer.mock(ProviderRegistry)({
        getProviders: Effect.succeed([
          {
            instanceId,
            driver,
            supportedRuntimeModes: [
              "approval-required",
              "auto-accept-edits",
              "auto",
              "full-access",
            ],
            models: [
              {
                id: "gpt-5.4-bot",
                capabilities: {
                  optionDescriptors: [{ id: ACP_SESSION_MODE_OPTION_ID, role: "mode" }],
                },
              },
            ],
          } as unknown as ServerProvider,
        ]),
      }),
    ),
    Layer.provideMerge(Layer.mock(ProjectService)({})),
    Layer.provideMerge(Layer.succeed(ServerConfig, { baseDir: "/tmp" } as never)),
    Layer.provideMerge(
      ServerSettings.layerTest({ providerInstances: { [instanceId]: { driver } } }).pipe(
        Layer.orDie,
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const rpcHandlers = rpcContributionHandlersLayer(TASKS_PRODUCT.rpc, {
    currentSessionId: AuthSessionId.make("session:bot-subagents"),
  }) as Layer.Layer<Rpc.ToHandler<BotsRpc>>;

  const composed = Layer.mergeAll(
    productMcpToolsLayer.pipe(Layer.provideMerge(McpServer.McpServer.layer)),
    rpcHandlers,
  ).pipe(
    Layer.provideMerge(productFeatureLayer),
    Layer.provideMerge(core),
    Layer.provide(Layer.succeed(ServerProduct, TASKS_PRODUCT)),
  );

  return composed as Layer.Layer<
    | Layer.Success<typeof composed>
    | BotService
    | TaskRepository
    | ThreadManagementService.ThreadManagementService
    | ProjectStore.ProjectStoreV2
    | SqlClient.SqlClient
    | McpServer.McpServer,
    Layer.Error<typeof composed>,
    Layer.Services<typeof composed>
  >;
}

const makeBotsRpcClient = Effect.gen(function* () {
  const merged = mergeRpcContributionGroups(
    RpcGroup.make(),
    TASKS_PRODUCT.rpc,
  ) as unknown as RpcGroup.RpcGroup<BotsRpc>;
  return yield* RpcTest.makeClient(merged).pipe(
    Effect.provide(
      RpcAuthorization.layer(rpcScopes, undefined, rpcContributionScopes(TASKS_PRODUCT.rpc)),
    ),
  );
});

const withMcpThread = <A, E, R>(threadId: ThreadId, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provideService(McpInvocationContext, {
      environmentId: EnvironmentId.make("environment:bot-subagents"),
      requestNamespace: "session:bot-subagents",
      thread: {
        threadId,
        providerSessionId: "session:bot-subagents",
        providerInstanceId: instanceId,
      },
      client: undefined,
      capabilities: new Set(["orchestration" as const]),
      issuedAt: 0,
    }),
    Effect.provideService(McpSchema.McpServerClient, mcpClient),
  );

const callMcpTool = (threadId: ThreadId, name: string, args: Record<string, unknown>) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const result = yield* withMcpThread(threadId, server.callTool({ name, arguments: args }));
    return {
      isError: result.isError === true,
      text: result.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
    };
  });

const eventually = <A, E, R>(label: string, check: Effect.Effect<Option.Option<A>, E, R>) =>
  Effect.gen(function* () {
    for (let i = 0; i < 400; i += 1) {
      const found = yield* check;
      if (Option.isSome(found)) return found.value;
      yield* Effect.sleep("15 millis");
    }
    return yield* Effect.die(`Timed out waiting for ${label}`);
  });

const seedProjects = (trackedFolders: ReadonlyArray<ProjectTrackedFolder>) =>
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    const createdAt = IsoDateTime.make(timestamp);
    yield* projects.apply({
      sequence: 1,
      eventId: EventId.make("event:project:bot-home"),
      aggregateKind: "project",
      aggregateId: botHomeProject,
      occurredAt: createdAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId: botHomeProject,
        title: "Octopus Home",
        workspaceRoot: "/tmp/evie-bot-home",
        defaultModelSelection: botModel,
        scripts: [],
        trackedFolders: [...trackedFolders],
        createdAt,
        updatedAt: createdAt,
      },
    });
    yield* projects.apply({
      sequence: 2,
      eventId: EventId.make("event:project:external"),
      aggregateKind: "project",
      aggregateId: externalProject,
      occurredAt: createdAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId: externalProject,
        title: "External App",
        workspaceRoot: "/tmp/evie-external-app",
        defaultModelSelection: parentModel,
        scripts: [],
        trackedFolders: [],
        createdAt,
        updatedAt: createdAt,
      },
    });
  });

describe("Evie Bot-backed subagents (@Bot phase 1 backend)", () => {
  it.live(
    "user-direct bots.delegate runs cross-project with Bot identity, trackedFolders, attachments/context, capped modes, no main-agent wake, and supports cancellation",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;
          const rpc = yield* makeBotsRpcClient;

          yield* seedProjects([
            { name: "Architecture KB", path: "/tmp/evie-kb/architecture" },
            { name: "Team Conventions", path: "knowledge/conventions" },
          ]);

          const octopus = yield* bots.save({
            id: TaskAgentId.make("bot:octopus"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "八爪码农·小章鱼",
            config: {
              role: "Lead Engineer",
              modelSelection: botModel,
              runtimeMode: "full-access",
              interactionMode: "default",
              instructions: "OCTOPUS-SOUL: build clean minimal code.",
            },
          });
          yield* bots.remember(
            {
              agentId: octopus.agent.id,
              id: "repo-rule",
              projectId: null,
              text: "Always run foreground tests before handoff.",
              source: "user",
            },
            "user",
          );

          // Non-subagent threads in another project still trigger bot_project_changed / bot_project_unavailable.
          const refusal = yield* bots
            .context({
              threadId: octopus.threadId,
              projectId: externalProject,
              messageId: MessageId.make("msg-wrong-project"),
              text: "Hello",
              createdBy: "user",
            })
            .pipe(Effect.flip);
          assert.isTrue(refusal instanceof TurnContextRefusal);
          if (refusal instanceof TurnContextRefusal) {
            assert.equal(refusal.code, "bot_project_changed");
          }

          // Create an idle thread in externalProject with narrower runtimeMode & interactionMode.
          const originThreadId = ThreadId.make("thread:external-feature");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-external-thread"),
            threadId: originThreadId,
            projectId: externalProject,
            title: "Feature Checkout",
            modelSelection: parentModel,
            runtimeMode: "approval-required",
            interactionMode: "plan",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });

          const attachment: ChatAttachment = {
            type: "image",
            id: "att-ui-bug",
            name: "bug.png",
            mimeType: "image/png",
            sizeBytes: 1024,
          };
          const messageContext: OrchestrationMessageContext = {
            version: 1,
            records: [
              {
                version: 1,
                contextId: ComposerContextId.make("ctx-annot-1"),
                label: "Visual annotation on Header",
                kind: "preview-annotation",
                annotationId: "annot-1",
                pageUrl: "http://localhost:5173",
                pageTitle: "App Header",
                comment: "Button padding is misaligned by 4px.",
                targetSummary: "header > button.primary",
                styleChanges: [],
              },
            ],
          };

          const inlineRef = formatComposerContextReference({
            kind: "preview-annotation",
            contextId: ComposerContextId.make("ctx-annot-1"),
            label: "Visual annotation on Header",
          });
          const delegated = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: octopus.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:direct-1"),
            text: `${inlineRef} Check the screenshot and header padding.`,
            attachments: [attachment],
            context: messageContext,
          });
          // Idempotent retry with the same messageId returns the exact same subagent.
          const retried = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: octopus.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:direct-1"),
            text: `${inlineRef} Check the screenshot and header padding.`,
            attachments: [attachment],
            context: messageContext,
          });
          assert.equal(retried.childThreadId, delegated.childThreadId);
          assert.equal(retried.taskId, delegated.taskId);

          // Modes are capped to the parent thread's narrower permissions ("approval-required" & "plan").
          assert.equal(delegated.runtimeMode, "approval-required");
          assert.equal(delegated.interactionMode, "plan");
          assert.equal(delegated.projectId, externalProject);
          assert.equal(delegated.triggerKind, "user_direct");

          // Verify bot_subagent_threads row and BotService.forThread recognition.
          const recognized = yield* bots.forThread(delegated.childThreadId);
          assert.equal(recognized?.agent.id, octopus.agent.id);
          const [subagentRow] = yield* sql<{
            readonly childThreadId: string;
            readonly agentId: string;
            readonly originThreadId: string;
            readonly projectId: string;
            readonly triggerKind: string;
          }>`SELECT child_thread_id AS "childThreadId", agent_id AS "agentId",
            origin_thread_id AS "originThreadId", project_id AS "projectId",
            trigger_kind AS "triggerKind"
            FROM bot_subagent_threads WHERE child_thread_id = ${delegated.childThreadId}`;
          assert.deepInclude(subagentRow, {
            childThreadId: delegated.childThreadId,
            agentId: octopus.agent.id,
            originThreadId,
            projectId: externalProject,
            triggerKind: "user_direct",
          });

          // Wait for the subagent turn to execute and settle.
          const childTurn = yield* eventually(
            "direct subagent turn start",
            Ref.get(started).pipe(
              Effect.map((turns) =>
                Option.fromUndefinedOr(
                  turns.find((turn) => turn.threadId === delegated.childThreadId),
                ),
              ),
            ),
          );
          // Agent-own session mode option was stripped because effective runtimeMode < full-access.
          assert.deepStrictEqual(childTurn.modelSelection.options ?? [], []);
          assert.equal(childTurn.attachments.length, 1);
          assert.equal(childTurn.attachments[0]?.id, "att-ui-bug");
          const childMessages = (yield* threads.getThreadRecords(delegated.childThreadId, [
            "messages",
          ])).messages;
          assert.equal(childMessages[0]?.context?.records.length, 1);
          assert.equal(childMessages[0]?.attachments.length, 1);
          assert.include(childTurn.text, "Button padding is misaligned by 4px.");

          // Full <evie_bot> identity, memory snapshot, private workspace, and trackedFolders are injected!
          assert.include(childTurn.text, "<evie_bot>");
          assert.include(childTurn.text, `Bot identity: ${octopus.agent.id}`);
          assert.include(childTurn.text, "OCTOPUS-SOUL: build clean minimal code.");
          assert.include(childTurn.text, "Always run foreground tests before handoff.");
          assert.include(childTurn.text, "Subagent mode: active (user_direct)");
          assert.include(
            childTurn.text,
            "Active project workspace: project:external-app (/tmp/evie-external-app)",
          );
          assert.include(
            childTurn.text,
            "Bot private workspace (read-only reference): /tmp/evie-bot-home",
          );
          assert.include(childTurn.text, "- Architecture KB: /tmp/evie-kb/architecture");
          assert.include(
            childTurn.text,
            "- Team Conventions: /tmp/evie-bot-home/knowledge/conventions",
          );
          assert.include(childTurn.text, "bot_propose_memory");

          // Wait for parent subagent card to settle with result and bot metadata, WITHOUT waking parent main agent!
          const settledParent = yield* eventually(
            "parent subagent result card settled",
            threads.getThreadRecords(originThreadId, ["runs", "subagents", "turnItems"]).pipe(
              Effect.map((records) => {
                const sub = records.subagents.find((s) => s.id === delegated.taskId);
                return sub?.status === "completed" && sub.result !== null
                  ? Option.some(records)
                  : Option.none();
              }),
            ),
          );
          // Main agent never started a run!
          assert.deepStrictEqual(settledParent.runs, []);
          const parentSubagent = settledParent.subagents.find((s) => s.id === delegated.taskId);
          assert.deepStrictEqual(parentSubagent?.bot, {
            agentId: octopus.agent.id,
            name: "八爪码农·小章鱼",
          });
          assert.include(parentSubagent?.result ?? "", "Bot completed");
          const parentTurnItem = settledParent.turnItems.find(
            (item) => item.type === "subagent" && item.subagentId === delegated.taskId,
          );
          assert.equal(parentTurnItem?.type, "subagent");
          if (parentTurnItem?.type === "subagent") {
            assert.deepStrictEqual(parentTurnItem.bot, {
              agentId: octopus.agent.id,
              name: "八爪码农·小章鱼",
            });
          }

          // Wait for bot_subagent_threads row to mark completed, then verify seamless bidirectional continuity:
          // 1) Main chat's next turn automatically receives `<evie_bot_updates>` with the Bot's settled reply.
          yield* eventually(
            "bot_subagent_threads marked completed",
            sql<{ readonly status: string }>`
              SELECT status FROM bot_subagent_threads WHERE child_thread_id = ${delegated.childThreadId}
            `.pipe(
              Effect.map((list) =>
                list[0]?.status === "completed" ? Option.some(true) : Option.none(),
              ),
            ),
          );
          const originFollowupCtx = yield* bots.context({
            threadId: originThreadId,
            projectId: externalProject,
            messageId: MessageId.make("msg:origin-followup"),
            text: "就按小章鱼刚才说的改",
            createdBy: "user",
            interactionMode: "default",
          });
          assert.include(originFollowupCtx.text, "<evie_bot_updates>");
          assert.notInclude(originFollowupCtx.text, "<evie_bot>");
          assert.include(originFollowupCtx.text, "八爪码农·小章鱼");
          assert.include(originFollowupCtx.text, "Bot completed");

          // 2) Re-summoning the same Bot in the same origin chat carries its prior turn continuity
          //    and concise human-first reporting baseline automatically.
          const heldDelegated = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: octopus.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:direct-cancel"),
            text: `Long running inspection ${HOLD}`,
          });
          const heldTurn = yield* eventually(
            "held direct subagent turn start",
            Ref.get(started).pipe(
              Effect.map((turns) =>
                Option.fromUndefinedOr(
                  turns.find((turn) => turn.threadId === heldDelegated.childThreadId),
                ),
              ),
            ),
          );
          assert.include(
            heldTurn.text,
            "Prior turns you already completed in this same conversation",
          );
          assert.include(heldTurn.text, "Bot completed");
          assert.include(heldTurn.text, "Communication style: lead with your concise conclusion");
          const cancelled = yield* rpc[BOTS_RPC_METHODS.cancelDelegate]({
            childThreadId: heldDelegated.childThreadId,
            reason: "User stopped direct bot run",
          });
          assert.isTrue(cancelled.cancelled);
          const cancelledParent = yield* eventually(
            "cancelled subagent card settled",
            threads.getThreadRecords(originThreadId, ["subagents"]).pipe(
              Effect.map((records) => {
                const sub = records.subagents.find((s) => s.id === heldDelegated.taskId);
                return sub && ["interrupted", "cancelled"].includes(sub.status)
                  ? Option.some(sub)
                  : Option.none();
              }),
            ),
          );
          assert.include(["interrupted", "cancelled"], cancelledParent.status);
        }).pipe(Effect.provide(makeTestLayer(started, heldByThread)));
      });
    },
  );

  it.live(
    "bot_delegate supports exact name & id matching, mode='wait' result return, and mode='async' parent wake",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const threads = yield* ThreadManagementService.ThreadManagementService;

          yield* seedProjects([{ name: "QA Checklist", path: "/tmp/evie-kb/qa" }]);
          const owl = yield* bots.save({
            id: TaskAgentId.make("bot:owl"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "鹰眼挑刺·猫头鹰",
            config: {
              role: "QA Reviewer",
              modelSelection: botModel,
              runtimeMode: "full-access",
              interactionMode: "default",
              instructions: "OWL-SOUL: inspect edge cases sharply.",
            },
          });

          const mainThreadId = ThreadId.make("thread:main-orchestrator");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-main-thread"),
            threadId: mainThreadId,
            projectId: externalProject,
            title: "Main Coding Session",
            modelSelection: parentModel,
            runtimeMode: "auto",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });

          // Calling bot_delegate when parent has no active run is refused cleanly by MCP turn ownership guard.
          const inactiveCall = yield* callMcpTool(mainThreadId, "bot_delegate", {
            agentId: "鹰眼挑刺·猫头鹰",
            task: "Review before run",
          });
          assert.isTrue(inactiveCall.isError);
          assert.include(inactiveCall.text, "active thread run");

          // Start an active main agent turn (held open while it calls MCP tools).
          yield* threads.sendToThread({
            projectId: externalProject,
            threadId: mainThreadId,
            commandId: CommandId.make("cmd:main-turn-1"),
            messageId: MessageId.make("msg:main-turn-1"),
            text: `Coordinate with @鹰眼挑刺·猫头鹰 ${HOLD}`,
            attachments: [],
            mode: "auto",
            createdBy: "user",
            creationSource: "web",
          });
          yield* eventually(
            "main turn held",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(mainThreadId))),
          );

          // 1) mode: "wait" matching by exact Bot display name.
          const waitCall = yield* callMcpTool(mainThreadId, "bot_delegate", {
            agentId: "鹰眼挑刺·猫头鹰",
            task: "Verify boundary conditions in auth.ts",
            mode: "wait",
            title: "Auth QA review",
          });
          assert.isFalse(waitCall.isError, waitCall.text);
          const waitPayload = JSON.parse(waitCall.text) as {
            readonly taskId: string;
            readonly childThreadId: ThreadId;
            readonly agentId: string;
            readonly botName: string;
            readonly triggerKind: string;
            readonly runtimeMode: string;
            readonly workState: string;
            readonly status: string;
            readonly summary: string | null;
            readonly waitTimedOut: boolean;
          };
          assert.equal(waitPayload.agentId, owl.agent.id);
          assert.equal(waitPayload.botName, "鹰眼挑刺·猫头鹰");
          assert.equal(waitPayload.triggerKind, "agent_delegate");
          assert.equal(waitPayload.runtimeMode, "auto");
          assert.equal(waitPayload.workState, "result_available");
          assert.equal(waitPayload.status, "completed");
          assert.equal(waitPayload.waitTimedOut, false);
          assert.include(waitPayload.summary ?? "", "Bot completed");

          const waitChildTurn = (yield* Ref.get(started)).find(
            (t) => t.threadId === waitPayload.childThreadId,
          );
          assert.isDefined(waitChildTurn);
          assert.include(waitChildTurn!.text, "OWL-SOUL: inspect edge cases sharply.");
          assert.include(waitChildTurn!.text, "- QA Checklist: /tmp/evie-kb/qa");

          // 2) mode: "async" defaults to pause_for_user (`completionWake: "never"`): finishes with full
          //    result on the parent subagent card WITHOUT auto-waking the parent main chat!
          const pausedCall = yield* callMcpTool(mainThreadId, "bot_delegate", {
            agentId: owl.agent.id,
            task: `Run paused review sweep ${HOLD}`,
            mode: "async",
          });
          assert.isFalse(pausedCall.isError, pausedCall.text);
          const pausedPayload = JSON.parse(pausedCall.text) as {
            readonly taskId: string;
            readonly childThreadId: ThreadId;
            readonly workState: string;
            readonly completionPolicy: string;
            readonly next?: string;
          };
          assert.equal(pausedPayload.workState, "working");
          assert.equal(pausedPayload.completionPolicy, "pause_for_user");
          assert.include(pausedPayload.next ?? "", "pause for the user");

          const pausedHeld = yield* eventually(
            "paused async child turn held",
            Effect.sync(() =>
              Option.fromUndefinedOr(heldByThread.get(pausedPayload.childThreadId)),
            ),
          );

          // 3) Explicit completionPolicy: "auto_wake" still wakes the parent turn after completion!
          const autoWakeCall = yield* callMcpTool(mainThreadId, "bot_delegate", {
            agentId: owl.agent.id,
            task: `Run auto-wake regression sweep ${HOLD}`,
            mode: "async",
            completionPolicy: "auto_wake",
          });
          assert.isFalse(autoWakeCall.isError, autoWakeCall.text);
          const autoWakePayload = JSON.parse(autoWakeCall.text) as {
            readonly taskId: string;
            readonly childThreadId: ThreadId;
            readonly workState: string;
            readonly completionPolicy: string;
          };
          assert.equal(autoWakePayload.workState, "working");
          assert.equal(autoWakePayload.completionPolicy, "auto_wake");

          const autoWakeHeld = yield* eventually(
            "auto-wake child turn held",
            Effect.sync(() =>
              Option.fromUndefinedOr(heldByThread.get(autoWakePayload.childThreadId)),
            ),
          );

          // Finish the parent's initial turn first.
          const mainHeld = heldByThread.get(mainThreadId)!;
          heldByThread.delete(mainThreadId);
          yield* completeTurn(mainHeld, "Waiting for Owl's review.");

          // Complete the default pause_for_user bot first -> parent receives full report on the
          // subagent projection (`completionWake: "never"`), but does NOT auto-wake!
          heldByThread.delete(pausedPayload.childThreadId);
          yield* completeTurn(pausedHeld, "Paused QA report: P0-1 fix title hierarchy.");

          const pausedSubagent = yield* eventually(
            "paused bot subagent completed with full result",
            threads.getThreadRecords(mainThreadId, ["subagents"]).pipe(
              Effect.map((records) => {
                const matched = records.subagents.find((s) => s.id === pausedPayload.taskId);
                return matched?.status === "completed" && matched.result !== null
                  ? Option.some(matched)
                  : Option.none();
              }),
            ),
          );
          assert.equal(pausedSubagent.completionWake, undefined);
          assert.equal(pausedSubagent.completionWakeSuppressed, true);
          assert.equal(pausedSubagent.completionDelivery?.state, "disposed");
          assert.include(
            pausedSubagent.result ?? "",
            "Paused QA report: P0-1 fix title hierarchy.",
          );

          // Give the orchestrator a brief tick and verify the parent was NOT woken by the paused run.
          yield* Effect.sleep("120 millis");
          const turnsBeforeAutoWake = (yield* Ref.get(started)).filter(
            (t) => t.threadId === mainThreadId,
          );
          assert.equal(turnsBeforeAutoWake.length, 1);

          // Now complete the explicit auto_wake bot -> parent wakes with ONLY the auto_wake report!
          heldByThread.delete(autoWakePayload.childThreadId);
          yield* completeTurn(autoWakeHeld, "Async QA sweep PASS: 0 regressions.");

          const wakeTurn = yield* eventually(
            "parent woken by auto_wake bot_delegate completion",
            Ref.get(started).pipe(
              Effect.map((turns) => {
                const mainTurns = turns.filter((t) => t.threadId === mainThreadId);
                return mainTurns.length >= 2 ? Option.some(mainTurns[1]!) : Option.none();
              }),
            ),
          );
          assert.include(wakeTurn.text, "Async QA sweep PASS: 0 regressions.");
          assert.notInclude(wakeTurn.text, "Paused QA report: P0-1 fix title hierarchy.");
        }).pipe(Effect.provide(makeTestLayer(started, heldByThread)));
      });
    },
  );

  it.live(
    "bot_propose_memory queues reviewable proposals from cross-project subagents while bot_remember refuses direct writes and memoryMode='agent' hides memory tools",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const mcpServer = yield* McpServer.McpServer;
          const rpc = yield* makeBotsRpcClient;

          yield* seedProjects([]);
          const bot = yield* bots.save({
            id: TaskAgentId.make("bot:learner"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "小章鱼",
            config: {
              role: "Engineer",
              modelSelection: botModel,
              instructions: "Learn reusable patterns via proposals.",
            },
          });
          yield* bots.remember(
            {
              agentId: bot.agent.id,
              id: "existing-fact",
              projectId: null,
              text: "Existing user preference",
              source: "user",
            },
            "user",
          );

          const originThreadId = ThreadId.make("thread:external-proposal");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-proposal-origin"),
            threadId: originThreadId,
            projectId: externalProject,
            title: "External Repo",
            modelSelection: parentModel,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });

          const sub = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:sub-propose"),
            text: `Work and propose memory ${HOLD}`,
          });
          yield* eventually(
            "subagent turn held",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(sub.childThreadId))),
          );

          // Cross-project subagent CAN read bot_memory.
          const readMem = yield* callMcpTool(sub.childThreadId, "bot_memory", {});
          assert.isFalse(readMem.isError, readMem.text);
          assert.include(readMem.text, "Existing user preference");

          // Cross-project subagent CANNOT directly write or forget memories.
          const directRemember = yield* callMcpTool(sub.childThreadId, "bot_remember", {
            id: "sneaky-write",
            text: "Should be blocked",
          });
          assert.isTrue(directRemember.isError);
          assert.include(directRemember.text, "bot_propose_memory");

          const directForget = yield* callMcpTool(sub.childThreadId, "bot_forget", {
            id: "existing-fact",
          });
          assert.isTrue(directForget.isError);
          assert.equal((yield* bots.memory(bot.agent.id)).length, 1);

          // Subagent proposes a memory; retrying the same id updates the single proposal cleanly.
          const firstPropose = yield* callMcpTool(sub.childThreadId, "bot_propose_memory", {
            id: "prefer-effect-vitest",
            text: "Draft v1",
          });
          assert.isFalse(firstPropose.isError, firstPropose.text);

          const updatedPropose = yield* callMcpTool(sub.childThreadId, "bot_propose_memory", {
            id: "prefer-effect-vitest",
            text: "Run @effect/vitest synchronously in foreground.",
          });
          assert.isFalse(updatedPropose.isError, updatedPropose.text);

          const pendingProposals = yield* rpc[BOTS_RPC_METHODS.proposals]({
            agentId: bot.agent.id,
          });
          assert.equal(pendingProposals.length, 1);
          assert.equal(pendingProposals[0]?.targetId, "prefer-effect-vitest");
          assert.equal(pendingProposals[0]?.projectId, null);
          assert.equal(pendingProposals[0]?.source, `subagent:${sub.childThreadId}`);
          assert.equal(
            pendingProposals[0]?.text,
            "Run @effect/vitest synchronously in foreground.",
          );
          // Still out of active memory before approval!
          assert.isFalse(
            (yield* bots.memory(bot.agent.id)).some((m) => m.id === "prefer-effect-vitest"),
          );

          // User approves proposal -> promoted into active global memory with owner "user"!
          const accepted = yield* rpc[BOTS_RPC_METHODS.acceptProposal]({
            agentId: bot.agent.id,
            id: pendingProposals[0]!.id,
          });
          assert.equal(accepted.id, "prefer-effect-vitest");
          assert.equal(accepted.owner, "user");
          assert.equal(
            (yield* rpc[BOTS_RPC_METHODS.proposals]({ agentId: bot.agent.id })).length,
            0,
          );

          // Background task run calling `bot_propose_memory` tags `source` as `task-run:<agentRunId>` (never `subagent:`).
          const repository = yield* TaskRepository;
          const bgTaskId = TaskId.make("task:bg-memory-proposal");
          const bgRunId = TaskAgentRunId.make("task-agent-run-bg-proposal-1");
          const bgRunThreadId = ThreadId.make("task-agent-thread-bg-proposal-1");
          yield* repository.upsert({
            id: bgTaskId,
            projectId: botHomeProject,
            title: "Background audit task",
            description: "",
            output: null,
            status: "In Progress",
            priority: null,
            createdBy: "user",
            assigneeAgentRunId: bgRunId,
            sourceThreadId: null,
            sourceRunId: null,
            metadata: null,
            tags: [TaskTag.make(`bot:${bot.agent.id}`)],
            createdAt: timestamp,
            updatedAt: timestamp,
            audience: "agent",
            kind: "task",
          });
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-bg-proposal-thread"),
            threadId: bgRunThreadId,
            projectId: botHomeProject,
            title: "Task Agent Run",
            modelSelection: botModel,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "agent",
            creationSource: "web",
          });
          yield* threads.sendToThread({
            projectId: botHomeProject,
            threadId: bgRunThreadId,
            commandId: CommandId.make("cmd:start-bg-proposal-run"),
            messageId: MessageId.make("msg:start-bg-proposal-run"),
            text: `Background task ${HOLD}`,
            attachments: [],
            modelSelection: botModel,
            mode: "auto",
            createdBy: "agent",
            creationSource: "web",
          });
          const bgHeld = yield* eventually(
            "background task run held",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(bgRunThreadId))),
          );
          yield* repository.createAgentRun({
            id: bgRunId,
            taskId: bgTaskId,
            agentId: bot.agent.id,
            threadId: bgRunThreadId,
            modelSelection: botModel,
            status: "running",
            startedAt: IsoDateTime.make(timestamp),
            completedAt: null,
            triggerRunId: null,
            continuesRunId: null,
          });
          const bgProposed = yield* callMcpTool(bgRunThreadId, "bot_propose_memory", {
            id: "bg-task-rule",
            text: "Verify formatting before finishing task runs.",
          });
          assert.isFalse(bgProposed.isError, bgProposed.text);
          const bgProposals = yield* rpc[BOTS_RPC_METHODS.proposals]({
            agentId: bot.agent.id,
          });
          assert.equal(bgProposals.length, 1);
          assert.equal(bgProposals[0]?.source, `task-run:${bgRunId}`);
          yield* rpc[BOTS_RPC_METHODS.rejectProposal]({
            agentId: bot.agent.id,
            id: bgProposals[0]!.id,
          });
          heldByThread.delete(bgRunThreadId);
          yield* completeTurn(bgHeld, "Background run finished.");

          // Switch bot to memoryMode: "agent" -> bot_propose_memory is hidden from search & refused on call!
          yield* bots.save({
            id: bot.agent.id,
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "小章鱼",
            memoryMode: "agent",
            config: {
              role: "Engineer",
              modelSelection: botModel,
              instructions: "Learn reusable patterns via proposals.",
            },
          });

          const exposure = McpToolExposure.make(
            () =>
              mcpServer.tools.map(({ tool }) => ({
                name: tool.name,
                description: tool.description ?? "",
                inputSchema: {},
              })),
            () => Effect.void,
          );
          const searched = yield* withMcpThread(
            sub.childThreadId,
            exposure.search("session:bot-subagents", "bot_propose_memory bot_memory bot_delegate"),
          );
          const searchedNames = searched.tools.map((item) => item.name);
          assert.notInclude(searchedNames, "bot_propose_memory");
          assert.notInclude(searchedNames, "bot_memory");
          assert.notInclude(searchedNames, "bot_remember");
          assert.notInclude(searchedNames, "bot_forget");
          assert.include(searchedNames, "bot_delegate");

          const refusedAgentModeCall = yield* callMcpTool(sub.childThreadId, "bot_propose_memory", {
            id: "x",
            text: "y",
          }).pipe(Effect.flip);
          assert.include(refusedAgentModeCall.message, "bot_propose_memory");
        }).pipe(Effect.provide(makeTestLayer(started, heldByThread)));
      });
    },
  );

  it.live(
    "BotService.list reflects cross-project subagent working -> done -> seen transitions and preserves Phase 1 openTaskCount & notStartedTask",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const repository = yield* TaskRepository;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;
          const rpc = yield* makeBotsRpcClient;

          yield* seedProjects([]);
          const bot = yield* bots.save({
            id: TaskAgentId.make("bot:status-octopus"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "状态章鱼",
            config: {
              role: "Engineer",
              modelSelection: botModel,
              runtimeMode: "full-access",
              instructions: "Track status cleanly.",
            },
          });

          // Seed Phase 1 queued task + refused unstarted task (in externalProject so background TaskAgentService
          // refuses to start a task_agent_run for it) to ensure zero regression.
          const queuedTaskId = TaskId.make("task:queued-1");
          const refusedTaskId = TaskId.make("task:refused-1");
          yield* repository.upsert({
            id: queuedTaskId,
            projectId: botHomeProject,
            title: "Queued frontend task",
            description: "",
            output: null,
            status: "Queued",
            priority: null,
            createdBy: "user",
            assigneeAgentRunId: null,
            sourceThreadId: null,
            sourceRunId: null,
            metadata: null,
            tags: [TaskTag.make(`bot:${bot.agent.id}`)],
            createdAt: timestamp,
            updatedAt: timestamp,
            audience: "agent",
            kind: "task",
          });
          yield* repository.upsert({
            id: refusedTaskId,
            projectId: externalProject,
            title: "Blocked by project task",
            description: "",
            output: null,
            status: "To Do",
            priority: null,
            createdBy: "user",
            assigneeAgentRunId: null,
            sourceThreadId: null,
            sourceRunId: null,
            metadata: null,
            tags: [TaskTag.make(`bot:${bot.agent.id}`)],
            createdAt: timestamp,
            updatedAt: timestamp,
            audience: "agent",
            kind: "task",
          });
          const afterTriggerIso = "2026-12-29T00:00:00.000Z";
          const currentRefused = Option.getOrThrow(
            yield* repository.getById({ id: refusedTaskId }),
          );
          yield* repository.appendEvent({
            id: TaskEventId.make("event:not-started-1"),
            taskId: refusedTaskId,
            kind: "task.agent-not-started",
            payload: {
              agentId: bot.agent.id,
              agentName: bot.agent.name,
              reason: "This task's project is not the bot's working project.",
            },
            createdAt: IsoDateTime.make(
              Date.parse(currentRefused.triggerChangedAt) >= Date.parse(afterTriggerIso)
                ? new Date(Date.parse(currentRefused.triggerChangedAt) + 1000).toISOString()
                : afterTriggerIso,
            ),
          });

          const [beforeSubagent] = yield* bots.list;
          assert.equal(beforeSubagent?.openTaskCount, 2);
          assert.equal(beforeSubagent?.notStartedTask?.taskId, refusedTaskId);
          assert.isUndefined(beforeSubagent?.latestTaskRun);

          const originThreadId = ThreadId.make("thread:external-status");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-status-origin"),
            threadId: originThreadId,
            projectId: externalProject,
            title: "External Status Session",
            modelSelection: parentModel,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });

          // Subscribe to repository.changes to verify agentsChanged fires when subagent starts.
          const notified = yield* Deferred.make<boolean>();
          yield* repository.changes.pipe(
            Stream.filter((change) => change.kind === "changed" && change.agentsChanged === true),
            Stream.take(1),
            Stream.runForEach(() => Deferred.succeed(notified, true)),
            Effect.forkScoped,
          );

          const delegated = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:status-sub-1"),
            text: `Cross-project active work ${HOLD}`,
          });
          assert.isTrue(yield* Deferred.await(notified).pipe(Effect.timeout("5 seconds")));

          const held = yield* eventually(
            "status subagent held",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(delegated.childThreadId))),
          );

          // 1) While running: list reports running latestTaskRun + activeTaskRunThreadIds + activeSubagentThreadIds,
          // while keeping Phase 1 openTaskCount & notStartedTask intact!
          const [whileWorking] = yield* bots.list;
          assert.equal(whileWorking?.latestTaskRun?.threadId, delegated.childThreadId);
          assert.equal(whileWorking?.latestTaskRun?.status, "running");
          assert.equal(whileWorking?.latestTaskRun?.completedAt, null);
          assert.include(whileWorking?.activeTaskRunThreadIds ?? [], delegated.childThreadId);
          assert.deepStrictEqual(whileWorking?.activeSubagentThreadIds, [delegated.childThreadId]);
          assert.equal(whileWorking?.openTaskCount, 2);
          assert.equal(whileWorking?.notStartedTask?.taskId, refusedTaskId);

          // 2) Finish the subagent -> list transitions to completed (`done` green dot) with non-null completedAt!
          heldByThread.delete(delegated.childThreadId);
          yield* completeTurn(held, "Finished cross-project work!");

          const completedBot = yield* eventually(
            "BotService.list reflects completed subagent run",
            bots.list.pipe(
              Effect.map(([b]) =>
                b?.latestTaskRun?.status === "completed" && b.latestTaskRun.completedAt != null
                  ? Option.some(b)
                  : Option.none(),
              ),
            ),
          );
          assert.equal(completedBot.latestTaskRun?.threadId, delegated.childThreadId);
          assert.isUndefined(completedBot.activeSubagentThreadIds);
          assert.deepStrictEqual(completedBot.activeTaskRunThreadIds, []);

          // 3) Visiting the origin thread with its real `origin.updatedAt` (no artificial +5000ms padding)
          // marks the subagent seen and clears the unread completion green dot!
          const originAfterDone = yield* eventually(
            "origin thread projects completed subagent",
            threads
              .getThreadRecords(originThreadId, ["subagents"])
              .pipe(
                Effect.map((records) =>
                  records.subagents.some(
                    (entry) =>
                      entry.childThreadId === delegated.childThreadId &&
                      entry.status === "completed",
                  )
                    ? Option.some(records)
                    : Option.none(),
                ),
              ),
          );
          const visitIso = DateTime.formatIso(originAfterDone.thread.updatedAt);
          assert.isAtMost(
            Date.parse(completedBot.latestTaskRun!.completedAt!),
            Date.parse(visitIso),
          );
          yield* threads.dispatch({
            type: "thread.visit",
            commandId: CommandId.make("cmd:visit-origin-after-done"),
            threadId: originThreadId,
            visitedAt: IsoDateTime.make(visitIso),
            opened: true,
          });

          const afterVisit = yield* eventually(
            "BotService.list clears seen subagent completion",
            bots.list.pipe(
              Effect.map(([b]) =>
                b?.latestTaskRun === undefined ? Option.some(b!) : Option.none(),
              ),
            ),
          );
          assert.isUndefined(afterVisit.latestTaskRun);
          assert.equal(afterVisit.openTaskCount, 2);
          assert.equal(afterVisit.notStartedTask?.taskId, refusedTaskId);

          // 4) Explicitly simulate delayed BotService event consumption (wall-clock `now` is well after `origin.updatedAt`
          // and `thread.visit` has already been recorded at `origin.updatedAt` before BotService consumes the terminal event).
          const delayedDelegated = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:status-sub-delayed"),
            text: `Delayed consumption probe ${HOLD}`,
          });
          const delayedHeld = yield* eventually(
            "delayed subagent held",
            Effect.sync(() =>
              Option.fromUndefinedOr(heldByThread.get(delayedDelegated.childThreadId)),
            ),
          );
          // Temporarily rename the tracked row so the immediate stream event skips it, letting wall-clock advance past `origin.updatedAt`.
          const stashedId = `stashed:${delayedDelegated.childThreadId}`;
          yield* sql`UPDATE bot_subagent_threads
            SET child_thread_id = ${stashedId}
            WHERE child_thread_id = ${delayedDelegated.childThreadId}`;

          heldByThread.delete(delayedDelegated.childThreadId);
          yield* completeTurn(delayedHeld, "Settled before BotService processed it!");

          // Wait until parent subagent item settles and advance wall-clock well past `origin.updatedAt`.
          const settledParentSubagent = yield* eventually(
            "parent subagent item settled",
            threads.getThreadRecords(originThreadId, ["subagents"]).pipe(
              Effect.map((records) => {
                const item = records.subagents.find(
                  (s) =>
                    s.childThreadId === delayedDelegated.childThreadId && s.status === "completed",
                );
                return item !== undefined ? Option.some({ records, item }) : Option.none();
              }),
            ),
          );
          const realOriginUpdatedIso = DateTime.formatIso(
            settledParentSubagent.records.thread.updatedAt,
          );
          // Web client immediately reports `thread.visit` with the real `origin.updatedAt` while BotService is lagging behind!
          yield* threads.dispatch({
            type: "thread.visit",
            commandId: CommandId.make("cmd:visit-origin-before-delayed-botservice"),
            threadId: originThreadId,
            visitedAt: IsoDateTime.make(realOriginUpdatedIso),
            opened: true,
          });
          yield* Effect.sleep("40 millis");
          assert.isAbove(Date.now(), Date.parse(realOriginUpdatedIso));

          // Restore the row id and trigger delayed terminal consumption (via idempotent completion-delivery dispose -> `subagent.updated`).
          yield* sql`UPDATE bot_subagent_threads
            SET child_thread_id = ${delayedDelegated.childThreadId}
            WHERE child_thread_id = ${stashedId}`;
          yield* threads.dispatch({
            type: "delegated_task.completion-delivery.dispose",
            commandId: CommandId.make("cmd:reemit-subagent-terminal"),
            parentThreadId: originThreadId,
            taskId: settledParentSubagent.item.id,
          });

          // Verify `completed_at` used the event's authoritative `completedAt` (<= `origin.updatedAt`), NOT the delayed wall-clock `now`,
          // and `seen_at` cleared the unread green dot immediately!
          const syncedRow = yield* eventually(
            "delayed terminal event synced with authoritative timestamp and seen_at",
            sql<{
              readonly status: string;
              readonly completedAt: string | null;
              readonly seenAt: string | null;
            }>`
              SELECT status, completed_at AS "completedAt", seen_at AS "seenAt"
              FROM bot_subagent_threads
              WHERE child_thread_id = ${delayedDelegated.childThreadId}`.pipe(
              Effect.map((rows) =>
                rows[0]?.status === "completed" && rows[0].completedAt !== null
                  ? Option.some(rows[0])
                  : Option.none(),
              ),
            ),
          );
          assert.isAtMost(Date.parse(syncedRow.completedAt!), Date.parse(realOriginUpdatedIso));
          assert.equal(syncedRow.seenAt, realOriginUpdatedIso);
          const [afterDelayedSync] = yield* bots.list;
          assert.isUndefined(afterDelayedSync?.latestTaskRun);
        }).pipe(Effect.scoped, Effect.provide(makeTestLayer(started, heldByThread)));
      });
    },
  );

  it.live(
    "user-direct subagent questions never wake main agent via DelegatedTaskQuestionReactor, permanent chat rejects bot_propose_memory, and bots.remove cleans up bot_subagent_threads",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        const baseLayer = makeTestLayer(started, heldByThread);
        const withReactor = DelegatedTaskQuestionReactor.layer.pipe(Layer.provideMerge(baseLayer));
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const reactor = yield* DelegatedTaskQuestionReactor.DelegatedTaskQuestionReactor;
          const sql = yield* SqlClient.SqlClient;
          const rpc = yield* makeBotsRpcClient;

          yield* reactor.start();
          yield* seedProjects([]);

          const bot = yield* bots.save({
            id: TaskAgentId.make("bot:cleanup-and-question"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "问号小章鱼",
            config: {
              role: "Engineer",
              modelSelection: botModel,
              instructions: "Ask user directly without waking main agent.",
            },
          });

          // Calling bot_propose_memory from the bot's permanent chat instructs it to use bot_remember directly.
          yield* threads.sendToThread({
            projectId: botHomeProject,
            threadId: bot.threadId,
            commandId: CommandId.make("cmd:perm-chat-hold"),
            messageId: MessageId.make("msg:perm-chat-hold"),
            text: `Permanent chat ${HOLD}`,
            attachments: [],
            mode: "auto",
            createdBy: "user",
            creationSource: "web",
          });
          const permHeld = yield* eventually(
            "permanent chat held",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(bot.threadId))),
          );
          const permPropose = yield* callMcpTool(bot.threadId, "bot_propose_memory", {
            id: "direct-chat-fact",
            text: "Use bot_remember in permanent chat.",
          });
          assert.isTrue(permPropose.isError);
          assert.include(permPropose.text, "bot_remember");
          heldByThread.delete(bot.threadId);
          yield* completeTurn(permHeld, "Done in permanent chat.");

          // Launch a user-direct subagent and emit a pending user_input runtime request on its child thread.
          const originThreadId = ThreadId.make("thread:question-origin");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-question-origin"),
            threadId: originThreadId,
            projectId: externalProject,
            title: "Question Origin",
            modelSelection: parentModel,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });
          const sub = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:question-sub"),
            text: `Ask user a question ${HOLD}`,
          });
          const subHeld = yield* eventually(
            "question subagent held",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(sub.childThreadId))),
          );
          const at = yield* DateTime.now;
          yield* Queue.offer(subHeld.events, {
            type: "runtime_request.updated",
            driver,
            threadId: sub.childThreadId,
            runtimeRequest: {
              id: RuntimeRequestId.make("req:user-input-1"),
              nodeId: subHeld.input.rootNodeId,
              providerTurnId: subHeld.providerTurnId,
              nativeRequestRef: { driver, nativeId: "native:req:1", strength: "strong" },
              kind: "user_input",
              status: "pending",
              responseCapability: {
                type: "live",
                providerSessionId: ProviderSessionId.make(
                  `provider-session:provider-instance:${instanceId}:shared`,
                ),
              },
              createdAt: at,
              resolvedAt: null,
            },
          });
          yield* eventually(
            "child runtime request recorded",
            threads
              .getThreadRecords(sub.childThreadId, ["runtimeRequests"])
              .pipe(
                Effect.map((r) =>
                  r.runtimeRequests.length > 0 ? Option.some(true) : Option.none(),
                ),
              ),
          );
          // Give reactor stream a brief tick and verify parent originThread STILL has zero runs!
          yield* Effect.sleep("60 millis");
          const parentRecords = yield* threads.getThreadRecords(originThreadId, ["runs"]);
          assert.deepStrictEqual(parentRecords.runs, []);

          // Stop subagent and remove bot -> bot_subagent_threads rows for this bot are cleaned up.
          heldByThread.delete(sub.childThreadId);
          yield* completeTurn(subHeld, "Settled before delete.");
          yield* rpc[BOTS_RPC_METHODS.remove]({ agentId: bot.agent.id });
          const remainingRows = yield* sql<{ readonly count: number }>`
            SELECT COUNT(*) AS count FROM bot_subagent_threads WHERE agent_id = ${bot.agent.id}`;
          assert.equal(remainingRows[0]?.count, 0);
        }).pipe(Effect.scoped, Effect.provide(withReactor));
      });
    },
  );

  it.live(
    "visiting a Bot's permanent chat thread_id marks its completed subagent runs as seen and clears latestTaskRun without touching running or newer subagents",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const repository = yield* TaskRepository;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;
          const rpc = yield* makeBotsRpcClient;

          yield* seedProjects([]);
          const bot = yield* bots.save({
            id: TaskAgentId.make("bot:permanent-visit-seen"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "已读消点猫头鹰",
            config: {
              role: "QA",
              modelSelection: botModel,
              runtimeMode: "full-access",
              instructions: "Verify permanent chat visit clears subagent green dot.",
            },
          });

          const originThreadId = ThreadId.make("thread:origin-never-revisited");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-origin-never-revisited"),
            threadId: originThreadId,
            projectId: externalProject,
            title: "External Origin Session",
            modelSelection: parentModel,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });

          const delegatedDone = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:perm-visit-sub-done"),
            text: `Finish subagent work ${HOLD}`,
          });
          const heldDone = yield* eventually(
            "perm-visit subagent held",
            Effect.sync(() =>
              Option.fromUndefinedOr(heldByThread.get(delegatedDone.childThreadId)),
            ),
          );
          heldByThread.delete(delegatedDone.childThreadId);
          yield* completeTurn(heldDone, "Subagent finished!");

          const settledBot = yield* eventually(
            "BotService.list shows completed subagent before permanent chat visit",
            bots.list.pipe(
              Effect.map(([b]) =>
                b?.latestTaskRun?.threadId === delegatedDone.childThreadId &&
                b.latestTaskRun.status === "completed" &&
                b.latestTaskRun.completedAt != null
                  ? Option.some(b)
                  : Option.none(),
              ),
            ),
          );
          const completedIso = settledBot.latestTaskRun!.completedAt!;

          // Also launch a second still-running subagent after a brief pause to ensure visiting at `completedIso`
          // only marks completed runs with `completed_at <= visitedAt` as seen.
          const delegatedRunning = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:perm-visit-sub-running"),
            text: `Keep working ${HOLD}`,
          });
          yield* eventually(
            "second running subagent held",
            Effect.sync(() =>
              Option.fromUndefinedOr(heldByThread.get(delegatedRunning.childThreadId)),
            ),
          );

          const agentsChangedNotified = yield* Deferred.make<boolean>();
          yield* repository.changes.pipe(
            Stream.filter((change) => change.kind === "changed" && change.agentsChanged === true),
            Stream.take(1),
            Stream.runForEach(() => Deferred.succeed(agentsChangedNotified, true)),
            Effect.forkScoped,
          );
          yield* Effect.yieldNow;

          // Dispatch `thread.visit` on the Bot's OWN permanent `bot.threadId` (neither originThreadId nor childThreadId)!
          yield* threads.dispatch({
            type: "thread.visit",
            commandId: CommandId.make("cmd:visit-bot-permanent-chat"),
            threadId: bot.threadId,
            visitedAt: IsoDateTime.make(completedIso),
            opened: true,
          });

          assert.isTrue(
            yield* Deferred.await(agentsChangedNotified).pipe(Effect.timeout("5 seconds")),
          );

          const subagentRows = yield* eventually(
            "completed subagent row marked seen_at via bot.threadId visit",
            sql<{
              readonly childThreadId: string;
              readonly status: string;
              readonly seenAt: string | null;
            }>`
              SELECT child_thread_id AS "childThreadId", status, seen_at AS "seenAt"
              FROM bot_subagent_threads
              WHERE agent_id = ${bot.agent.id}`.pipe(
              Effect.map((rows) => {
                const doneRow = rows.find((r) => r.childThreadId === delegatedDone.childThreadId);
                return doneRow?.seenAt === completedIso ? Option.some(rows) : Option.none();
              }),
            ),
          );
          const runningRow = subagentRows.find(
            (r) => r.childThreadId === delegatedRunning.childThreadId,
          );
          assert.isNull(runningRow?.seenAt ?? null);

          // Once the running subagent is finished and visited on `bot.threadId` too, `latestTaskRun` clears completely!
          const heldRunning = heldByThread.get(delegatedRunning.childThreadId)!;
          heldByThread.delete(delegatedRunning.childThreadId);
          yield* completeTurn(heldRunning, "Second subagent finished!");

          const secondDoneBot = yield* eventually(
            "second subagent completed",
            bots.list.pipe(
              Effect.map(([b]) =>
                b?.latestTaskRun?.threadId === delegatedRunning.childThreadId &&
                b.latestTaskRun.status === "completed" &&
                b.latestTaskRun.completedAt != null
                  ? Option.some(b)
                  : Option.none(),
              ),
            ),
          );
          yield* threads.dispatch({
            type: "thread.visit",
            commandId: CommandId.make("cmd:visit-bot-permanent-chat-2"),
            threadId: bot.threadId,
            visitedAt: IsoDateTime.make(secondDoneBot.latestTaskRun!.completedAt!),
            opened: true,
          });

          const clearedBot = yield* eventually(
            "BotService.list clears latestTaskRun after permanent chat visit",
            bots.list.pipe(
              Effect.map(([b]) =>
                b?.latestTaskRun === undefined ? Option.some(b!) : Option.none(),
              ),
            ),
          );
          assert.isUndefined(clearedBot.latestTaskRun);
        }).pipe(Effect.scoped, Effect.provide(makeTestLayer(started, heldByThread)));
      });
    },
  );

  it.live(
    "injects pending memory proposals and recent cross-project subagent ledger into the Bot's permanent chat, and resolves matching proposals when saved via bot_remember",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const rpc = yield* makeBotsRpcClient;

          yield* seedProjects([]);
          const bot = yield* bots.save({
            id: TaskAgentId.make("bot:permanent-context-sync"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "材料把关·小企鹅",
            config: {
              role: "材料审核官",
              modelSelection: botModel,
              runtimeMode: "full-access",
              instructions: "严把 PPT 术语与数据红线。",
            },
          });

          // Baseline permanent-chat context with no proposals & no subagent runs stays clean.
          const baselineCtx = yield* bots.context({
            threadId: bot.threadId,
            projectId: botHomeProject,
            messageId: MessageId.make("msg:perm-baseline"),
            text: "你好",
            createdBy: "user",
            interactionMode: "default",
          });
          assert.isDefined(baselineCtx);
          assert.notInclude(baselineCtx!.text, "Pending memory proposals");
          assert.notInclude(baselineCtx!.text, "Recent cross-project subagent runs");

          const originThreadId = ThreadId.make("thread:ppt-annual-review");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-origin-ppt-annual"),
            threadId: originThreadId,
            projectId: externalProject,
            title: "检查开关年度规划 PPT",
            modelSelection: parentModel,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });

          const sub = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId,
            messageId: MessageId.make("msg:delegate-term-gate"),
            text: `固化术语规则并复验 PPT ${HOLD}`,
          });
          const subHeld = yield* eventually(
            "subagent turn held",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(sub.childThreadId))),
          );

          const proposeResult = yield* callMcpTool(sub.childThreadId, "bot_propose_memory", {
            id: "term-kaimo-not-famo",
            text: "禁用「发模」，统一改为「开模」；禁用「手板」，统一改为「手工样件」。",
          });
          assert.isFalse(proposeResult.isError, proposeResult.text);

          heldByThread.delete(sub.childThreadId);
          yield* completeTurn(subHeld, "9 份 PPT 复验全部 PASS，两条术语提案已提交。");

          yield* eventually(
            "subagent status settled in bot_subagent_threads",
            bots.list.pipe(
              Effect.map(([b]) =>
                b?.latestTaskRun?.threadId === sub.childThreadId &&
                b.latestTaskRun.status === "completed"
                  ? Option.some(true)
                  : Option.none(),
              ),
            ),
          );

          // Permanent chat context now sees BOTH the pending proposal AND the recent cross-project run!
          // Wait for the parent thread's subagent projection to finish recording the result preview.
          const permCtx = yield* eventually(
            "permanent chat context reflects settled cross-project subagent result",
            bots
              .context({
                threadId: bot.threadId,
                projectId: botHomeProject,
                messageId: MessageId.make("msg:perm-ask-terms"),
                text: "刚刚在另一条对话让你记住两条术语，你这边收到了吗？",
                createdBy: "user",
                interactionMode: "default",
              })
              .pipe(
                Effect.map((ctx) =>
                  ctx !== undefined && ctx.text.includes("9 份 PPT 复验全部 PASS")
                    ? Option.some(ctx)
                    : Option.none(),
                ),
              ),
          );
          assert.isDefined(permCtx);
          assert.include(permCtx.text, "Pending memory proposals");
          assert.include(permCtx.text, "term-kaimo-not-famo");
          assert.include(permCtx.text, "禁用「发模」，统一改为「开模」");
          assert.include(permCtx.text, "Recent cross-project subagent runs");
          assert.include(permCtx.text, sub.childThreadId);
          assert.include(permCtx.text, originThreadId);
          assert.include(permCtx.text, "检查开关年度规划 PPT");
          assert.include(permCtx.text, "9 份 PPT 复验全部 PASS");

          // Subagent context itself should NOT receive the permanent-chat-only ledgers.
          const subCtx = yield* bots.context({
            threadId: sub.childThreadId,
            projectId: externalProject,
            messageId: MessageId.make("msg:sub-followup"),
            text: "继续复核",
            createdBy: "user",
            interactionMode: "default",
          });
          assert.isDefined(subCtx);
          assert.notInclude(subCtx!.text, "Pending memory proposals");
          assert.notInclude(subCtx!.text, "Recent cross-project subagent runs");

          // When the user confirms in permanent chat and the Bot saves via bot_remember with the same targetId,
          // the active memory is saved AND the matching pending proposal is resolved cleanly!
          const saved = yield* bots.remember(
            {
              agentId: bot.agent.id,
              id: "term-kaimo-not-famo",
              projectId: null,
              text: "禁用「发模」，统一改为「开模」；禁用「手板」，统一改为「手工样件」。",
              source: `chat:${bot.threadId}`,
            },
            "bot",
          );
          assert.isNotNull(saved);
          assert.equal((yield* bots.proposals(bot.agent.id)).length, 0);

          const postSaveCtx = yield* bots.context({
            threadId: bot.threadId,
            projectId: botHomeProject,
            messageId: MessageId.make("msg:perm-after-save"),
            text: "确认一下",
            createdBy: "user",
            interactionMode: "default",
          });
          assert.isDefined(postSaveCtx);
          assert.notInclude(postSaveCtx!.text, "Pending memory proposals");
          assert.include(postSaveCtx!.text, "term-kaimo-not-famo");
          assert.include(postSaveCtx!.text, "Recent cross-project subagent runs");

          // Even in agent memoryMode, permanent chat still receives the recent subagent ledger
          // while omitting Evie memory proposals.
          yield* bots.save({
            id: bot.agent.id,
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: bot.agent.name,
            memoryMode: "agent",
            config: bot.agent.config,
          });
          const agentModeCtx = yield* bots.context({
            threadId: bot.threadId,
            projectId: botHomeProject,
            messageId: MessageId.make("msg:perm-agent-mode"),
            text: "刚才去了哪个项目",
            createdBy: "user",
            interactionMode: "default",
          });
          assert.isDefined(agentModeCtx);
          assert.notInclude(agentModeCtx!.text, "Pending memory proposals");
          assert.include(agentModeCtx!.text, "Recent cross-project subagent runs");
          assert.include(agentModeCtx!.text, "检查开关年度规划 PPT");
        }).pipe(Effect.scoped, Effect.provide(makeTestLayer(started, heldByThread)));
      });
    },
  );

  it.live(
    "bots.listSubagents lists running and recent cross-thread subagents with origin metadata and prioritizes active runs",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const rpc = yield* makeBotsRpcClient;

          yield* seedProjects([]);

          const bot = yield* bots.save({
            id: TaskAgentId.make("bot:pm-list-subagents"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "项目经理·小鲸鱼",
            memoryMode: "evie",
            config: {
              role: "项目统筹",
              instructions: "负责跨项目任务统筹与复核。",
              modelSelection: botModel,
              runtimeMode: "full-access",
            },
          });

          const emptyBefore = yield* rpc[BOTS_RPC_METHODS.listSubagents]({
            agentId: bot.agent.id,
          });
          assert.deepStrictEqual(emptyBefore.runs, []);

          const originOne = ThreadId.make("thread:origin-v9-switches");
          const originTwo = ThreadId.make("thread:origin-manual-check");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-origin-one"),
            threadId: originOne,
            projectId: externalProject,
            title: "智界V9低压开关竞品调研",
            modelSelection: parentModel,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-origin-two"),
            threadId: originTwo,
            projectId: externalProject,
            title: "车主手册复核计划",
            modelSelection: parentModel,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });

          // Launch first cross-thread subagent (held running).
          const subRunning = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId: originOne,
            messageId: MessageId.make("msg:delegate-running"),
            text: `你来处理这个事情，确认各个车型是否需要车主手册复核 ${HOLD}`,
          });
          const runningHeld = yield* eventually(
            "first subagent held running",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(subRunning.childThreadId))),
          );

          const whileRunning = yield* rpc[BOTS_RPC_METHODS.listSubagents]({
            agentId: bot.agent.id,
          });
          assert.equal(whileRunning.runs.length, 1);
          assert.equal(whileRunning.runs[0]?.childThreadId, subRunning.childThreadId);
          assert.equal(whileRunning.runs[0]?.originThreadId, originOne);
          assert.equal(whileRunning.runs[0]?.status, "running");
          assert.isNull(whileRunning.runs[0]?.completedAt);
          assert.equal(whileRunning.runs[0]?.originTitle, "智界V9低压开关竞品调研");
          assert.equal(whileRunning.runs[0]?.projectTitle, "External App");
          assert.include(whileRunning.runs[0]?.taskTitle ?? "", "确认各个车型是否需要车主手册复核");
          assert.include(
            whileRunning.runs[0]?.promptPreview ?? "",
            "你来处理这个事情，确认各个车型是否需要车主手册复核",
          );
          assert.isUndefined(whileRunning.runs[0]?.originDeleted);

          // Launch a second subagent from originTwo and complete it while subRunning is still active.
          const subCompleted = yield* rpc[BOTS_RPC_METHODS.delegate]({
            agentId: bot.agent.id,
            originThreadId: originTwo,
            messageId: MessageId.make("msg:delegate-completed"),
            text: `先整理一份极氪009手册清单 ${HOLD}`,
          });
          const completedHeld = yield* eventually(
            "second subagent held running",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(subCompleted.childThreadId))),
          );
          heldByThread.delete(subCompleted.childThreadId);
          yield* completeTurn(completedHeld, "极氪009与问界M9手册复核清单已整理完毕。");

          const both = yield* eventually(
            "second subagent settled as completed with result preview",
            rpc[BOTS_RPC_METHODS.listSubagents]({ agentId: bot.agent.id }).pipe(
              Effect.map((result) => {
                const settled = result.runs.find(
                  (entry) => entry.childThreadId === subCompleted.childThreadId,
                );
                return settled?.status === "completed" &&
                  settled.completedAt !== null &&
                  settled.resultPreview !== null
                  ? Option.some(result)
                  : Option.none();
              }),
            ),
          );

          // Active running subagent ALWAYS sorts ahead of newer completed subagent, even with limit=1.
          assert.equal(both.runs.length, 2);
          assert.equal(both.runs[0]?.childThreadId, subRunning.childThreadId);
          assert.equal(both.runs[0]?.status, "running");
          assert.equal(both.runs[1]?.childThreadId, subCompleted.childThreadId);
          assert.equal(both.runs[1]?.status, "completed");
          assert.equal(both.runs[1]?.originTitle, "车主手册复核计划");
          assert.include(
            both.runs[1]?.resultPreview ?? "",
            "极氪009与问界M9手册复核清单已整理完毕",
          );

          const limited = yield* rpc[BOTS_RPC_METHODS.listSubagents]({
            agentId: bot.agent.id,
            limit: 1,
          });
          assert.equal(limited.runs.length, 1);
          assert.equal(limited.runs[0]?.childThreadId, subRunning.childThreadId);

          // Deleting originTwo cascades deletion to its delegated child thread -> cleanly omitted.
          yield* threads.dispatch({
            type: "thread.delete",
            commandId: CommandId.make("cmd:delete-origin-two"),
            threadId: originTwo,
          });
          const afterOriginDelete = yield* rpc[BOTS_RPC_METHODS.listSubagents]({
            agentId: bot.agent.id,
          });
          assert.equal(afterOriginDelete.runs.length, 1);
          assert.equal(afterOriginDelete.runs[0]?.childThreadId, subRunning.childThreadId);

          // Finish the first running subagent, then simulate an orphaned origin reference -> originDeleted=true.
          heldByThread.delete(subRunning.childThreadId);
          yield* completeTurn(runningHeld, "已完成复核方案。");
          yield* eventually(
            "first subagent settled",
            rpc[BOTS_RPC_METHODS.listSubagents]({ agentId: bot.agent.id }).pipe(
              Effect.map((result) =>
                result.runs.find((entry) => entry.childThreadId === subRunning.childThreadId)
                  ?.status === "completed"
                  ? Option.some(true)
                  : Option.none(),
              ),
            ),
          );
          const sql = yield* SqlClient.SqlClient;
          yield* sql`UPDATE bot_subagent_threads
            SET origin_thread_id = ${"thread:missing-origin"}
            WHERE child_thread_id = ${subRunning.childThreadId}`;
          const withMissingOrigin = yield* rpc[BOTS_RPC_METHODS.listSubagents]({
            agentId: bot.agent.id,
          });
          assert.equal(withMissingOrigin.runs.length, 1);
          assert.isTrue(withMissingOrigin.runs[0]?.originDeleted);
          assert.isNull(withMissingOrigin.runs[0]?.originTitle);

          // Deleting the child thread directly filters it out cleanly.
          yield* threads.dispatch({
            type: "thread.delete",
            commandId: CommandId.make("cmd:delete-child-one"),
            threadId: subRunning.childThreadId,
          });
          const afterChildDelete = yield* rpc[BOTS_RPC_METHODS.listSubagents]({
            agentId: bot.agent.id,
          });
          assert.deepStrictEqual(afterChildDelete.runs, []);
        }).pipe(Effect.scoped, Effect.provide(makeTestLayer(started, heldByThread)));
      });
    },
  );
});

describe("Evie Bot-to-Bot cross-project task dispatch", () => {
  it.live(
    "starts private-workspace and cross-bot dispatched tasks without project-scope refusal and preserves target project context",
    () => {
      const heldByThread = new Map<ThreadId, HeldTurn>();
      return Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<RecordedTurn>>([]);
        yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const projects = yield* ProjectStore.ProjectStoreV2;
          const repository = yield* TaskRepository;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;

          yield* seedProjects([{ name: "evie", path: "/tmp/evie-external-app/evie" }]);
          const catPrivateProject = ProjectId.make("project:bot-private-cat");
          const nonPrivateBotProject = ProjectId.make("project:non-private-bot");
          const createdAt = IsoDateTime.make(timestamp);
          for (const [seq, id, title, root] of [
            [3, catPrivateProject, "交互美学·小猫咪", "/tmp/evie-bot-cat"],
            [4, nonPrivateBotProject, "Shared Repo Bot Project", "/tmp/evie-shared-repo"],
          ] as const) {
            yield* projects.apply({
              sequence: seq,
              eventId: EventId.make(`event:project:${id}`),
              aggregateKind: "project",
              aggregateId: id,
              occurredAt: createdAt,
              commandId: null,
              causationEventId: null,
              correlationId: null,
              metadata: {},
              type: "project.created",
              payload: {
                projectId: id,
                title,
                workspaceRoot: root,
                defaultModelSelection: botModel,
                scripts: [],
                trackedFolders: [],
                createdAt,
                updatedAt: createdAt,
              },
            });
          }
          // Record both whale (botHomeProject) and cat (catPrivateProject) as private Bot workspaces.
          yield* sql`
            INSERT OR IGNORE INTO bot_private_workspaces (project_id, workspace_root, created_at)
            VALUES
              (${botHomeProject}, ${"/tmp/evie-bot-home"}, ${timestamp}),
              (${catPrivateProject}, ${"/tmp/evie-bot-cat"}, ${timestamp})
          `;

          const whale = yield* bots.save({
            id: TaskAgentId.make("bot:whale"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "项目经理·小鲸鱼",
            config: {
              role: "PM",
              modelSelection: botModel,
              runtimeMode: "full-access",
              interactionMode: "default",
              instructions: "Coordinate work cleanly.",
            },
          });
          const cat = yield* bots.save({
            id: TaskAgentId.make("bot:cat"),
            projectId: catPrivateProject,
            allowedProjectIds: [catPrivateProject],
            name: "交互美学·小猫咪",
            config: {
              role: "Designer",
              modelSelection: botModel,
              runtimeMode: "full-access",
              interactionMode: "default",
              instructions: "Design crisp UIs.",
            },
          });
          const sharedBot = yield* bots.save({
            id: TaskAgentId.make("bot:shared-worker"),
            projectId: nonPrivateBotProject,
            allowedProjectIds: [nonPrivateBotProject],
            name: "Shared Bot",
            config: {
              role: "Shared Worker",
              modelSelection: botModel,
              runtimeMode: "full-access",
              interactionMode: "default",
              instructions: "Handle shared project tasks.",
            },
          });

          // Hold a live turn in cat's chat so MCP task_create writes are permitted.
          yield* threads.sendToThread({
            projectId: catPrivateProject,
            commandId: CommandId.make("cmd:cat-live"),
            threadId: cat.threadId,
            messageId: MessageId.make("msg:cat-live"),
            text: `Dispatch tasks to teammates ${HOLD}`,
            attachments: [],
            modelSelection: botModel,
            mode: "auto",
            createdBy: "user",
            creationSource: "web",
          });
          yield* eventually(
            "cat live turn held",
            Effect.sync(() => Option.fromUndefinedOr(heldByThread.get(cat.threadId))),
          );

          // 1. Cat dispatches a task filed under externalProject (e.g. T3 本地化) to private-workspace Whale.
          const externalDispatch = yield* callMcpTool(cat.threadId, "task_create", {
            projectId: externalProject,
            title: "Sidebar simplification spec",
            description: `Refine sidebar layout ${HOLD}`,
            status: "To Do",
            audience: "agent",
            tags: [`bot:${whale.agent.id}`],
          });
          assert.isFalse(externalDispatch.isError, externalDispatch.text);
          const externalTaskId = TaskId.make(JSON.parse(externalDispatch.text).task.id);
          const externalTask = Option.getOrThrow(yield* repository.getById({ id: externalTaskId }));
          assert.equal(externalTask.projectId, externalProject);

          const whaleRun1 = yield* eventually(
            "whale run started for externalProject task",
            repository
              .searchAgentRuns({ taskId: externalTaskId, limit: 1 })
              .pipe(Effect.map((runs) => Option.fromNullishOr(runs[0]))),
          );
          assert.equal(whaleRun1.agentId, whale.agent.id);
          const whaleTurn1 = yield* eventually(
            "whale turn started inside whale's working project with targetProject context",
            Ref.get(started).pipe(
              Effect.map((turns) =>
                Option.fromNullishOr(turns.find((turn) => turn.threadId === whaleRun1.threadId)),
              ),
            ),
          );
          assert.include(whaleTurn1.text, `Bot identity: ${whale.agent.id}`);
          assert.include(whaleTurn1.text, `targetProject: External App (${externalProject}`);
          const whaleThread1 = (yield* threads.getThreadRecords(whaleRun1.threadId, [])).thread;
          assert.equal(whaleThread1.projectId, botHomeProject);
          const notStarted1 = yield* repository.events({
            taskId: externalTaskId,
            kinds: ["task.agent-not-started"],
          });
          assert.deepStrictEqual(notStarted1.events, []);
          const memCheck = yield* callMcpTool(whaleRun1.threadId, "bot_memory", {});
          assert.isFalse(memCheck.isError, memCheck.text);

          // 2. Cat omits projectId (defaults to Cat's own private workspace) and tags Whale -> routes to Whale's workspace.
          const omittedDispatch = yield* callMcpTool(cat.threadId, "task_create", {
            title: "Follow-up from Cat workspace",
            description: `Check queue ${HOLD}`,
            status: "To Do",
            audience: "agent",
            tags: [`bot:${whale.agent.id}`],
          });
          assert.isFalse(omittedDispatch.isError, omittedDispatch.text);
          const omittedTaskId = TaskId.make(JSON.parse(omittedDispatch.text).task.id);
          const omittedTask = Option.getOrThrow(yield* repository.getById({ id: omittedTaskId }));
          assert.equal(omittedTask.projectId, botHomeProject);
          const whaleRun2 = yield* eventually(
            "whale run started for omitted-project dispatch",
            repository
              .searchAgentRuns({ taskId: omittedTaskId, limit: 1 })
              .pipe(Effect.map((runs) => Option.fromNullishOr(runs[0]))),
          );
          assert.equal(whaleRun2.agentId, whale.agent.id);

          // 3. Cat dispatches to a non-private Bot in another project -> auto-routes to target Bot's project with requestedProjectId preserved.
          const crossNonPrivate = yield* callMcpTool(cat.threadId, "task_create", {
            projectId: externalProject,
            title: "Shared repo check",
            description: `Verify repo ${HOLD}`,
            status: "To Do",
            audience: "agent",
            tags: [`bot:${sharedBot.agent.id}`],
          });
          assert.isFalse(crossNonPrivate.isError, crossNonPrivate.text);
          const crossTaskId = TaskId.make(JSON.parse(crossNonPrivate.text).task.id);
          const crossTask = Option.getOrThrow(yield* repository.getById({ id: crossTaskId }));
          assert.equal(crossTask.projectId, nonPrivateBotProject);
          assert.deepStrictEqual(crossTask.metadata, { requestedProjectId: externalProject });
          const sharedRun = yield* eventually(
            "shared non-private bot run started via cross-bot routing",
            repository
              .searchAgentRuns({ taskId: crossTaskId, limit: 1 })
              .pipe(Effect.map((runs) => Option.fromNullishOr(runs[0]))),
          );
          assert.equal(sharedRun.agentId, sharedBot.agent.id);
          const sharedTurn = yield* eventually(
            "shared bot turn carries requestedProject context",
            Ref.get(started).pipe(
              Effect.map((turns) =>
                Option.fromNullishOr(turns.find((turn) => turn.threadId === sharedRun.threadId)),
              ),
            ),
          );
          assert.include(sharedTurn.text, `targetProject: External App (${externalProject}`);
        }).pipe(Effect.scoped, Effect.provide(makeTestLayer(started, heldByThread)));
      });
    },
  );

  it.live(
    "shares global and project-scoped memories across bots and preserves them when the originating bot is removed",
    () =>
      Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<StartedTurn>>([]);
        const heldByThread = yield* Ref.make<Map<ThreadId, Deferred.Deferred<void>>>(new Map());

        return yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const projects = yield* ProjectStore.ProjectStoreV2;
          const projectA = ProjectId.make("project:mem-scope-alpha");
          const projectB = ProjectId.make("project:mem-scope-beta");
          const createdAt = IsoDateTime.make(timestamp);
          for (const [seq, id, title, root] of [
            [1, projectA, "Alpha Project", "/tmp/evie-mem-alpha"],
            [2, projectB, "Beta Project", "/tmp/evie-mem-beta"],
          ] as const) {
            yield* projects.apply({
              sequence: seq,
              eventId: EventId.make(`evt:proj:${id}`),
              aggregateKind: "project",
              aggregateId: id,
              occurredAt: createdAt,
              commandId: null,
              causationEventId: null,
              correlationId: null,
              metadata: {},
              type: "project.created",
              payload: {
                projectId: id,
                title,
                workspaceRoot: root,
                defaultModelSelection: botModel,
                scripts: [],
                trackedFolders: [],
                createdAt,
                updatedAt: createdAt,
              },
            });
          }

          const makeConfig = () => ({
            role: "Assistant",
            modelSelection: botModel,
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            instructions: "Be concise.",
          });

          const botA = yield* bots.save({
            id: TaskAgentId.make("bot:scope-alpha-1"),
            projectId: projectA,
            allowedProjectIds: [projectA],
            name: "小鲸鱼",
            config: makeConfig(),
          });
          const botA2 = yield* bots.save({
            id: TaskAgentId.make("bot:scope-alpha-2"),
            projectId: projectA,
            allowedProjectIds: [projectA],
            name: "小熊猫",
            config: makeConfig(),
          });
          const botB = yield* bots.save({
            id: TaskAgentId.make("bot:scope-beta-1"),
            projectId: projectB,
            allowedProjectIds: [projectB],
            name: "小柴犬",
            config: makeConfig(),
          });

          yield* bots.remember(
            {
              agentId: botA.agent.id,
              id: "user-style",
              projectId: null,
              text: "老大喜欢先给结论再展开细节",
              source: "workbench:manual",
              scope: "global",
            },
            "user",
          );
          yield* bots.remember(
            {
              agentId: botA.agent.id,
              id: "alpha-deadline",
              projectId: projectA,
              text: "Alpha 项目每周五封版",
              source: "workbench:manual",
              scope: "project",
            },
            "user",
          );
          yield* bots.remember(
            {
              agentId: botA.agent.id,
              id: "whale-private",
              projectId: null,
              text: "仅小鲸鱼内部偏好",
              source: "workbench:manual",
              scope: "bot",
            },
            "user",
          );

          const memA = yield* bots.memory(botA.agent.id);
          const memA2 = yield* bots.memory(botA2.agent.id);
          const memB = yield* bots.memory(botB.agent.id);
          assert.deepStrictEqual(memA.map((m) => m.id).toSorted(), [
            "alpha-deadline",
            "user-style",
            "whale-private",
          ]);
          assert.deepStrictEqual(memA2.map((m) => m.id).toSorted(), [
            "alpha-deadline",
            "user-style",
          ]);
          assert.deepStrictEqual(
            memB.map((m) => m.id),
            ["user-style"],
          );
          assert.equal(memB[0]?.scope, "global");

          const ctxB = yield* bots.context({
            threadId: botB.threadId,
            projectId: projectB,
            messageId: MessageId.make("msg:scope-check"),
            text: "帮我总结一下",
            createdBy: "user",
            interactionMode: "default",
          });
          assert.include(ctxB.text, '"scope":"global"');
          assert.include(ctxB.text, "老大喜欢先给结论再展开细节");

          // Editing a shared global memory from another bot updates it for all bots.
          yield* bots.remember(
            {
              agentId: botB.agent.id,
              id: "user-style",
              projectId: null,
              text: "老大喜欢三行结论加证据路径",
              source: "workbench:manual",
              scope: "global",
            },
            "user",
          );
          const memA2AfterEdit = yield* bots.memory(botA2.agent.id);
          assert.equal(
            memA2AfterEdit.find((m) => m.id === "user-style")?.text,
            "老大喜欢三行结论加证据路径",
          );

          // Deleting botA preserves shared global & project memories via heir transfer.
          yield* bots.remove(botA.agent.id);
          const memA2AfterDelete = yield* bots.memory(botA2.agent.id);
          const memBAfterDelete = yield* bots.memory(botB.agent.id);
          assert.deepStrictEqual(memA2AfterDelete.map((m) => m.id).toSorted(), [
            "alpha-deadline",
            "user-style",
          ]);
          assert.deepStrictEqual(
            memBAfterDelete.map((m) => m.id),
            ["user-style"],
          );
        }).pipe(Effect.scoped, Effect.provide(makeTestLayer(started, heldByThread)));
      }),
  );

  it.live(
    "round-trips Bloub avatarEngine + avatarExpression and preserves expression across partial updates",
    () =>
      Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<StartedTurn>>([]);
        const heldByThread = yield* Ref.make<Map<ThreadId, Deferred.Deferred<void>>>(new Map());
        return yield* Effect.gen(function* () {
          const bots = yield* BotService;
          const projects = yield* ProjectStore.ProjectStoreV2;
          const createdAt = IsoDateTime.make(timestamp);
          yield* projects.apply({
            sequence: 1,
            eventId: EventId.make("evt:proj:bloub-home"),
            aggregateKind: "project",
            aggregateId: botHomeProject,
            occurredAt: createdAt,
            commandId: null,
            causationEventId: null,
            correlationId: null,
            metadata: {},
            type: "project.created",
            payload: {
              projectId: botHomeProject,
              title: "Bot Home",
              workspaceRoot: "/tmp/evie-bloub-home",
              defaultModelSelection: botModel,
              scripts: [],
              trackedFolders: [],
              createdAt,
              updatedAt: createdAt,
            },
          });
          const saved = yield* bots.save({
            id: TaskAgentId.make("bot:bloub-matrix-exp"),
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "Matrix Reviewer",
            config: {
              instructions: "Focus on review.",
              modelSelection: botModel,
              role: "Reviewer",
            },
            appearance: {
              shape: "squircle",
              color: "blue",
              accessory: "none",
              avatarEngine: "bloub-matrix",
              avatarIcon: "squircle",
              avatarColor: "#4A86E8",
              avatarExpression: "focus",
            },
          });
          assert.equal(saved.appearance?.avatarEngine, "bloub-matrix");
          assert.equal(saved.appearance?.avatarIcon, "squircle");
          assert.equal(saved.appearance?.avatarExpression, "focus");

          // Older client partial update omitting avatarExpression keeps the stored expression.
          const updated = yield* bots.save({
            id: saved.agent.id,
            projectId: botHomeProject,
            allowedProjectIds: [botHomeProject],
            name: "Matrix Reviewer v2",
            config: {
              instructions: "Focus on review.",
              modelSelection: botModel,
              role: "Reviewer",
            },
            appearance: {
              shape: "squircle",
              color: "blue",
              accessory: "none",
            },
          });
          assert.equal(updated.appearance?.avatarEngine, "bloub-matrix");
          assert.equal(updated.appearance?.avatarExpression, "focus");
        }).pipe(Effect.scoped, Effect.provide(makeTestLayer(started, heldByThread)));
      }),
  );
});
