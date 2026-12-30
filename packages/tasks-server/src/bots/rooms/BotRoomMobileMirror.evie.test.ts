import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId, type ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { defaultBotAppearance, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as BackgroundNotices from "../../../../../apps/server/src/background/BackgroundNotices.ts";
import { ServerConfig } from "../../../../../apps/server/src/config.ts";
import {
  attachmentRelativePath,
  botRoomMirrorThreadId,
  createAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  runExperimentalFeatureMigrations,
} from "../../../../../apps/server/src/extensionApi.ts";
import { CodexProviderCapabilities } from "../../../../../apps/server/src/orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "../../../../../apps/server/src/orchestration-v2/CommandReceiptStore.ts";
import * as ProjectStore from "../../../../../apps/server/src/orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../../../../../apps/server/src/orchestration-v2/ProviderAdapterRegistry.ts";
import { loadSubscriberShellSnapshot } from "../../../../../apps/server/src/orchestration-v2/ShellStream.ts";
import * as ThreadLaunchService from "../../../../../apps/server/src/orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../../../../apps/server/src/orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../../../../../apps/server/src/orchestration-v2/ThreadMessageIntake.ts";
import * as OrchestrationEventStore from "../../../../../apps/server/src/persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../../../../../apps/server/src/persistence/Sqlite.ts";
import { ProjectService } from "../../../../../apps/server/src/project/ProjectService.ts";
import {
  MOBILE_BOTS_PROJECT_ID,
  filterShellSnapshotForClient,
  listExcludedActiveThreadIdsForClient,
  loadMobileViewProjection,
} from "../../../../../apps/server/src/product/MobileClientView.ts";
import { DocumentText } from "../../../../../apps/server/src/provider/DocumentText.ts";
import { ProviderRegistry } from "../../../../../apps/server/src/provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../../../apps/server/src/serverSettings.ts";
import * as ProviderReplayHarness from "../../../../../apps/server/testkit/ProviderReplayHarness.ts";
import { TaskAgentServiceLive } from "../../agents/TaskAgentService.ts";
import { TaskSourceWakeLive } from "../../agents/TaskSourceWake.ts";
import * as BotService from "../BotService.ts";
import { BotWorkspaceServiceLive } from "../BotWorkspaceService.ts";
import {
  AllChatsInstructionsLive,
  TASK_MIGRATION_CONTRIBUTION,
  TaskPromptSettingsStoreLive,
  TaskRepositoryLive,
} from "../../persistence/index.ts";
import {
  BotRoomMobileMirror,
  BotRoomMobileMirrorLive,
  BotRoomMobileMirrorWiringLive,
} from "./BotRoomMobileMirror.ts";
import { BotRoomService, BotRoomServiceLive } from "./BotRoomService.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex-bot-room-mirror-test");
const modelSelection: ModelSelection = { instanceId, model: "evie-room-test" };

function makeScriptedAdapter(
  replyText: string,
  options?: {
    readonly gate?: Deferred.Deferred<void>;
    readonly onTurnStarted?: Deferred.Deferred<void>;
  },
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
              const at = yield* DateTime.now;
              const id = ProviderTurnId.make(`provider-turn:${input.attemptId}`);
              yield* Queue.offer(events, providerTurn(input, id, "running", at));
              if (options?.onTurnStarted) {
                yield* Deferred.succeed(options.onTurnStarted, undefined);
              }
              if (options?.gate) {
                yield* Deferred.await(options.gate);
              }
              const doneAt = yield* DateTime.now;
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
                  createdAt: doneAt,
                  updatedAt: doneAt,
                },
              });
              yield* Queue.offer(events, providerTurn(input, id, "completed", doneAt));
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

const makeProviderRegistryLayer = () =>
  Layer.succeed(ProviderRegistry, {
    getProviders: Effect.succeed([
      {
        instanceId,
        driver,
        label: "Codex Test",
        enabled: true,
        status: "ready",
        auth: { status: "authenticated" },
        models: [
          {
            slug: modelSelection.model,
            name: "Evie Room Test",
            isCustom: false,
            capabilities: null,
          },
        ],
      } as unknown as ServerProvider,
    ]),
    refresh: () => Effect.succeed([]),
    streamChanges: Stream.empty,
  } as unknown as ProviderRegistry["Service"]);

const makeTestLayer = (
  homeDir: string,
  replyText: string,
  adapterOptions?: {
    readonly gate?: Deferred.Deferred<void>;
    readonly onTurnStarted?: Deferred.Deferred<void>;
  },
) => {
  const database = SqlitePersistence.layerMemory;
  const runtime = ProviderReplayHarness.layerWithRegistry(
    { name: "bot-room-mobile-mirror-test", runtimePolicyOverride: { cwd: homeDir } },
    ProviderAdapterRegistry.layerSingle(makeScriptedAdapter(replyText, adapterOptions)),
    { databaseLayer: database },
  );
  const migrations = Layer.effectDiscard(
    runExperimentalFeatureMigrations([TASK_MIGRATION_CONTRIBUTION]),
  );
  const projectServiceLayer = Layer.effect(
    ProjectService,
    Effect.gen(function* () {
      const store = yield* ProjectStore.ProjectStoreV2;
      let nextSeq = 100;
      return {
        bootstrap: (input: {
          readonly projectId: ProjectId;
          readonly title: string;
          readonly workspaceRoot: string;
        }) =>
          Effect.gen(function* () {
            const existing = (yield* store.listShells()).find(
              (p) => p.workspaceRoot === input.workspaceRoot,
            );
            if (existing) {
              return { project: existing, created: false };
            }
            const now = DateTime.formatIso(yield* DateTime.now);
            nextSeq += 1;
            yield* store.apply({
              sequence: nextSeq,
              eventId: EventId.make(`event:proj:${input.projectId}:${nextSeq}`),
              aggregateKind: "project",
              aggregateId: input.projectId,
              occurredAt: now,
              commandId: null,
              causationEventId: null,
              correlationId: null,
              metadata: {},
              type: "project.created",
              payload: {
                projectId: input.projectId,
                title: input.title,
                workspaceRoot: input.workspaceRoot,
                defaultModelSelection: null,
                scripts: [],
                createdAt: now,
                updatedAt: now,
              },
            });
            const created = (yield* store.listShells()).find((p) => p.id === input.projectId)!;
            return { project: created, created: true };
          }),
      } as unknown as ProjectService["Service"];
    }),
  );

  const core = Layer.mergeAll(
    ThreadManagementService.layer,
    projectServiceLayer.pipe(Layer.provideMerge(ProjectStore.layer)),
    OrchestrationEventStore.layer,
    BackgroundNotices.layer,
    makeProviderRegistryLayer(),
    Layer.succeed(DocumentText, {
      extractText: () => Effect.succeed(""),
    } as unknown as DocumentText["Service"]),
    Layer.succeed(ThreadLaunchService.ThreadLaunchService, {} as never),
    Layer.succeed(ServerConfig, {
      baseDir: homeDir,
      attachmentsDir: `${homeDir}/attachments`,
    } as never),
  ).pipe(
    Layer.provideMerge(CommandReceiptStore.layer),
    Layer.provideMerge(runtime),
    Layer.provideMerge(migrations),
    Layer.provideMerge(database),
    Layer.provideMerge(
      ServerSettings.layerTest({ providerInstances: { [instanceId]: { driver } } }).pipe(
        Layer.orDie,
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

  const taskAgents = TaskAgentServiceLive.pipe(
    Layer.provideMerge(
      Layer.mergeAll(TaskRepositoryLive, TaskPromptSettingsStoreLive, TaskSourceWakeLive),
    ),
    Layer.provide(AllChatsInstructionsLive),
  );
  const botsLayer = Layer.mergeAll(BotService.layer, BotWorkspaceServiceLive).pipe(
    Layer.provideMerge(taskAgents),
  );
  const roomsAndMirror = BotRoomMobileMirrorWiringLive.pipe(
    Layer.provideMerge(BotRoomMobileMirrorLive),
    Layer.provideMerge(BotRoomServiceLive),
    Layer.provideMerge(botsLayer),
  );

  return roomsAndMirror.pipe(Layer.provideMerge(core));
};

describe("BotRoomMobileMirror end-to-end", () => {
  it.effect(
    "backfills Bot Rooms into mobile-only mirror threads, routes mobile message.dispatch & Bot replies bidirectionally, and isolates background turns",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const tempHome = yield* fs.makeTempDirectoryScoped({
            prefix: "evie-bot-room-mirror-",
          });

          yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const projects = yield* ProjectStore.ProjectStoreV2;
            const threads = yield* ThreadManagementService.ThreadManagementService;
            const events = yield* OrchestrationEventStore.OrchestrationEventStore;
            const bots = yield* BotService.BotService;
            const rooms = yield* BotRoomService;
            const mirror = yield* BotRoomMobileMirror;

            const botProjectId = ProjectId.make("project:bot-penguin-private");
            const botWorkspaceRoot = path.join(tempHome, "bot-workspaces", "小企鹅");
            yield* fs.makeDirectory(botWorkspaceRoot, { recursive: true });
            yield* projects.apply({
              sequence: 1,
              eventId: EventId.make("event:proj:bot-penguin"),
              aggregateKind: "project",
              aggregateId: botProjectId,
              occurredAt: "2026-12-30T00:00:00.000Z",
              commandId: null,
              causationEventId: null,
              correlationId: null,
              metadata: {},
              type: "project.created",
              payload: {
                projectId: botProjectId,
                title: "材料把关 · 小企鹅",
                workspaceRoot: botWorkspaceRoot,
                defaultModelSelection: modelSelection,
                scripts: [],
                createdAt: "2026-12-30T00:00:00.000Z",
                updatedAt: "2026-12-30T00:00:00.000Z",
              },
            });

            const penguin = yield* bots.save({
              id: TaskAgentId.make("bot:penguin"),
              projectId: botProjectId,
              allowedProjectIds: [botProjectId],
              name: "材料把关 · 小企鹅",
              config: {
                role: "Reviewer",
                instructions: "负责材料结构把关。",
                modelSelection,
                runtimeMode: "full-access",
              },
              appearance: defaultBotAppearance("penguin"),
              memoryMode: "evie",
            });

            const roomDetail = yield* rooms.create({
              title: "材料评审群",
              description: "同步审稿与改稿意见",
              memberBotIds: [penguin.agent.id],
            });
            const roomId = roomDetail.room.id;
            const mirrorThreadId = botRoomMirrorThreadId(roomId);

            // Seed one historical message and one hidden message before backfill.
            yield* sql`
              INSERT INTO bot_room_messages (
                id, room_id, seq, kind, author_bot_id, author_name, author_slug,
                text, metadata_json, hidden_reason, created_at
              ) VALUES
                ('rmsg-hist-1', ${roomId}, 1, 'human', NULL, 'Owner', NULL, '先看下第一版目录', '{}', NULL, '2026-12-30T01:00:00.000Z'),
                ('rmsg-hist-2', ${roomId}, 2, 'bot', ${penguin.agent.id}, '材料把关 · 小企鹅', 'penguin', '历史意见：标题可以更聚焦。', '{}', NULL, '2026-12-30T01:00:05.000Z'),
                ('rmsg-hidden-3', ${roomId}, 3, 'system', NULL, 'Room', NULL, '内部隐藏提示不应镜像', '{}', 'internal', '2026-12-30T01:00:06.000Z')
            `;

            // Backfill twice to verify strict idempotency.
            yield* mirror.syncAll;
            yield* mirror.syncAll;

            const backfilled = yield* threads.getThreadSnapshot(mirrorThreadId);
            expect(backfilled.projection.thread.title).toBe("材料评审群");
            expect(backfilled.projection.thread.sidebarHidden).toBe(true);
            const backfilledTexts = backfilled.projection.visibleTurnItems.map((row) =>
              "text" in row.item ? row.item.text : "",
            );
            expect(backfilledTexts[0]).toContain("材料把关 · 小企鹅");
            expect(backfilledTexts).toContain("先看下第一版目录");
            expect(backfilledTexts).toContain(
              "**材料把关 · 小企鹅**\n\n历史意见：标题可以更聚焦。",
            );
            expect(backfilledTexts.some((t) => t.includes("内部隐藏提示"))).toBe(false);
            expect(backfilled.projection.messages.length).toBe(3); // roster + 2 visible historical messages

            // Mobile sends a message into the Bot Room mirror thread via standard OrchestrationV2 command.
            const sendCmdId = CommandId.make("cmd:mobile-room-send-1");
            const firstSend = yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "message.dispatch",
                commandId: sendCmdId,
                createdBy: "user",
                creationSource: "mobile",
                threadId: mirrorThreadId,
                messageId: MessageId.make("msg:mobile-1"),
                text: "@小企鹅 帮我看下第二页逻辑",
                attachments: [],
                dispatchMode: { type: "start_immediately" },
              },
              { managesProviders: true },
            );
            expect(firstSend.sequence).toBeGreaterThan(0);

            // Retrying the exact same commandId replays idempotently without duplicating the message.
            const retrySend = yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "message.dispatch",
                commandId: sendCmdId,
                createdBy: "user",
                creationSource: "mobile",
                threadId: mirrorThreadId,
                messageId: MessageId.make("msg:mobile-1"),
                text: "@小企鹅 帮我看下第二页逻辑",
                attachments: [],
                dispatchMode: { type: "start_immediately" },
              },
              { managesProviders: true },
            );
            expect(retrySend.replayed).toBe(true);

            // Wait for the real Bot Room turn to finish and sync mirror.
            yield* rooms.waitForIdle(roomId);
            yield* mirror.syncRoom(roomId);

            // Verify Bot Room source-of-truth recorded exactly 1 human message + Bot's real reply.
            const afterRoom = (yield* rooms.get({ roomId }))!;
            const humanMsgs = afterRoom.messages.filter(
              (m) => m.kind === "human" && m.text === "@小企鹅 帮我看下第二页逻辑",
            );
            expect(humanMsgs.length).toBe(1);
            expect(
              afterRoom.messages.some(
                (m) => m.kind === "bot" && m.text.includes("收到，第二页结论已核对。"),
              ),
            ).toBe(true);

            // Verify mirror thread now contains both the mobile message and the Bot's real reply,
            // plus a completed run so mobile's green unread dot activates.
            const afterSnap = yield* threads.getThreadSnapshot(mirrorThreadId);
            const afterTexts = afterSnap.projection.visibleTurnItems.map((row) =>
              "text" in row.item ? row.item.text : "",
            );
            expect(afterTexts).toContain("@小企鹅 帮我看下第二页逻辑");
            expect(afterTexts).toContain("**材料把关 · 小企鹅**\n\n收到，第二页结论已核对。");
            const shell = (yield* threads.getThreadShell(mirrorThreadId))!;
            expect(shell.latestRunCompletedAt).not.toBeNull();
            expect(shell.status).toBe("completed");

            // Verify Mobile vs Desktop shell visibility:
            // Mobile sees Bot 1:1 + Bot 群聊 mirror, and ZERO hidden room-turn background threads.
            const loadFor = (isMobile: boolean) =>
              Effect.gen(function* () {
                const view = yield* loadMobileViewProjection(sql, isMobile);
                const loaded = yield* loadSubscriberShellSnapshot({
                  sql,
                  listShellIndex: threads.listActiveShellIndex(),
                  listExcludedThreadIds: listExcludedActiveThreadIdsForClient(sql, isMobile),
                  readThreads: (threadIds) =>
                    threads.readShellSnapshot({
                      location: "active",
                      ...(threadIds === undefined ? {} : { threadIds }),
                    }),
                  listProjects: projects.listShells(),
                  latestSequence: events.latestApplicationSequence,
                  options: { omitIdleSubagents: true, omitOlderSettled: true },
                });
                return filterShellSnapshotForClient(
                  { ...loaded.snapshot, eventLogId: events.eventLogId },
                  view,
                );
              });

            const mobileSnap = yield* loadFor(true);
            const mobileIds = mobileSnap.threads.map((t) => t.id);
            expect(mobileIds).toContain(penguin.threadId);
            expect(mobileIds).toContain(mirrorThreadId);
            expect(mobileIds.some((id) => id.startsWith("bot-room-turn:"))).toBe(false);
            expect(mobileSnap.threads.find((t) => t.id === penguin.threadId)?.projectId).toBe(
              MOBILE_BOTS_PROJECT_ID,
            );
            expect(mobileSnap.projects.some((p) => p.id === MOBILE_BOTS_PROJECT_ID)).toBe(true);
            expect(mobileSnap.projects.some((p) => p.id === botProjectId)).toBe(false);
            expect(mobileSnap.projects.some((p) => p.title === "Bot 群聊")).toBe(true);

            const desktopSnap = yield* loadFor(false);
            expect(desktopSnap.threads.map((t) => t.id)).not.toContain(mirrorThreadId);
            expect(desktopSnap.projects.some((p) => p.title === "Bot 群聊")).toBe(false);

            // Pass-through UI commands (pin & visit) succeed natively on mobile mirror thread.
            yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "thread.pin",
                commandId: CommandId.make("cmd:mobile-pin"),
                threadId: mirrorThreadId,
              },
              { managesProviders: true },
            );
            expect((yield* threads.getThreadShell(mirrorThreadId))?.pinnedAt).not.toBeNull();

            // Mobile rename updates the Bot Room title cleanly.
            yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "thread.metadata.update",
                commandId: CommandId.make("cmd:mobile-rename"),
                threadId: mirrorThreadId,
                title: "材料终审群",
              },
              { managesProviders: true },
            );
            expect((yield* rooms.get({ roomId }))?.room.title).toBe("材料终审群");
            expect((yield* threads.getThreadShell(mirrorThreadId))?.title).toBe("材料终审群");

            // Destructive / incompatible commands are cleanly rejected with user-facing errors.
            const deleteResult = yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "thread.delete",
                commandId: CommandId.make("cmd:mobile-delete"),
                threadId: mirrorThreadId,
              },
              { managesProviders: true },
            ).pipe(Effect.result);
            expect(deleteResult._tag).toBe("Failure");

            // Removing the Bot Room archives the mirror thread.
            yield* rooms.remove(roomId);
            yield* mirror.syncRoom(roomId);
            expect((yield* threads.getThreadShell(mirrorThreadId))?.archivedAt).not.toBeNull();
          }).pipe(Effect.provide(makeTestLayer(tempHome, "收到，第二页结论已核对。")));
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "forwards mobile image attachments into the Bot Room, mirrors desktop turns automatically via PubSub, and handles run.interrupt",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const tempHome = yield* fs.makeTempDirectoryScoped({
            prefix: "evie-bot-room-mirror-live-",
          });
          const gate = yield* Deferred.make<void>();
          const turnStarted = yield* Deferred.make<void>();

          yield* Effect.gen(function* () {
            const projects = yield* ProjectStore.ProjectStoreV2;
            const threads = yield* ThreadManagementService.ThreadManagementService;
            const bots = yield* BotService.BotService;
            const rooms = yield* BotRoomService;
            const mirror = yield* BotRoomMobileMirror;

            const botProjectId = ProjectId.make("project:bot-panda-private");
            const botWorkspaceRoot = path.join(tempHome, "bot-workspaces", "小熊猫");
            yield* fs.makeDirectory(botWorkspaceRoot, { recursive: true });
            yield* projects.apply({
              sequence: 1,
              eventId: EventId.make("event:proj:bot-panda"),
              aggregateKind: "project",
              aggregateId: botProjectId,
              occurredAt: "2026-12-30T00:00:00.000Z",
              commandId: null,
              causationEventId: null,
              correlationId: null,
              metadata: {},
              type: "project.created",
              payload: {
                projectId: botProjectId,
                title: "材料主笔 · 小熊猫",
                workspaceRoot: botWorkspaceRoot,
                defaultModelSelection: modelSelection,
                scripts: [],
                createdAt: "2026-12-30T00:00:00.000Z",
                updatedAt: "2026-12-30T00:00:00.000Z",
              },
            });

            const panda = yield* bots.save({
              id: TaskAgentId.make("bot:panda"),
              projectId: botProjectId,
              allowedProjectIds: [botProjectId],
              name: "材料主笔 · 小熊猫",
              config: {
                role: "Writer",
                instructions: "负责材料主笔撰写。",
                modelSelection,
                runtimeMode: "full-access",
              },
              appearance: defaultBotAppearance("panda"),
              memoryMode: "evie",
            });

            const roomDetail = yield* rooms.create({
              title: "写作群",
              memberBotIds: [panda.agent.id],
            });
            const roomId = roomDetail.room.id;
            const mirrorThreadId = botRoomMirrorThreadId(roomId);
            yield* mirror.syncAll;

            // Prepare a pending mobile PNG upload on disk.
            const attachmentsDir = path.join(tempHome, "attachments");
            yield* fs.makeDirectory(attachmentsDir, { recursive: true });
            const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
            const pendingId = createAttachmentId(PENDING_ATTACHMENT_THREAD_SEGMENT, ".png")!;
            const pendingAttachment: ChatImageAttachment = {
              type: "image",
              id: ChatAttachmentId.make(pendingId),
              name: "slide.png",
              mimeType: "image/png",
              sizeBytes: pngBytes.byteLength,
            };
            const rel = attachmentRelativePath(pendingAttachment)!;
            yield* fs.writeFile(path.join(attachmentsDir, rel), pngBytes);

            // Mobile sends message with image attachment -> starts gated Bot turn.
            yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "message.dispatch",
                commandId: CommandId.make("cmd:mobile-img-send"),
                createdBy: "user",
                creationSource: "mobile",
                threadId: mirrorThreadId,
                messageId: MessageId.make("msg:mobile-img"),
                text: "@小熊猫 看下这张截图",
                attachments: [pendingAttachment],
                dispatchMode: { type: "start_immediately" },
              },
              { managesProviders: true },
            );

            // Wait until the Bot turn is actively running, verify mirror shell reflects running status.
            yield* Deferred.await(turnStarted);
            const runningSnap = yield* threads.getThreadSnapshot(mirrorThreadId);
            const userMsg = runningSnap.projection.messages.find((m) =>
              m.text.includes("看下这张截图"),
            );
            expect(userMsg?.attachments.length).toBe(1);
            expect(userMsg?.attachments[0]?.name).toBe("slide.png");
            expect((yield* threads.getThreadShell(mirrorThreadId))?.status).toBe("running");

            // Mobile taps Stop (run.interrupt) -> stops active room and marks mirror run interrupted.
            yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "run.interrupt",
                commandId: CommandId.make("cmd:mobile-stop"),
                threadId: mirrorThreadId,
              },
              { managesProviders: true },
            );
            yield* rooms.waitForIdle(roomId);
            const stoppedShell = (yield* threads.getThreadShell(mirrorThreadId))!;
            expect(stoppedShell.status).toBe("interrupted");

            // Unblock adapter gate and send a message from Desktop (BotRoomService.sendMessage directly),
            // then verify the background PubSub subscriber mirrors both human + bot reply automatically.
            yield* Deferred.succeed(gate, undefined);
            yield* rooms.sendMessage({ roomId, text: "@小熊猫 桌面发来补充意见" });
            yield* rooms.waitForIdle(roomId);

            const synced = yield* Effect.yieldNow.pipe(
              Effect.andThen(threads.getThreadSnapshot(mirrorThreadId)),
              Effect.filterOrFail(
                (snap) =>
                  snap.projection.visibleTurnItems.some(
                    (row) => "text" in row.item && row.item.text.includes("桌面补充已收到。"),
                  ),
                () => new Error("waiting for PubSub mirror sync"),
              ),
              Effect.retry(Schedule.recurs(200)),
            );
            const finalTexts = synced.projection.visibleTurnItems.map((row) =>
              "text" in row.item ? row.item.text : "",
            );
            expect(finalTexts).toContain("@小熊猫 桌面发来补充意见");
            expect(finalTexts).toContain("**材料主笔 · 小熊猫**\n\n桌面补充已收到。");
          }).pipe(
            Effect.provide(
              makeTestLayer(tempHome, "桌面补充已收到。", {
                gate,
                onTurnStarted: turnStarted,
              }),
            ),
          );
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );
});
