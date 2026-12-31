import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { CommandId, EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import type * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import type * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import { loadSubscriberShellSnapshot } from "../orchestration-v2/ShellStream.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import {
  MOBILE_BOTS_PROJECT_ID,
  botRoomMirrorThreadId,
  filterOlderSettledListingForClient,
  filterShellSnapshotForClient,
  filterShellStreamItemForClient,
  isOfficialMobileAppClient,
  listAlwaysActiveThreadIdsForClient,
  listExcludedActiveThreadIdsForClient,
  listExcludedSettledCountsForClient,
  loadMobileViewProjection,
  markMobileMirrorProjectId,
  remapThreadProjectionForClient,
  remapThreadStreamItemForClient,
  shellEventLogIdForClient,
  shouldRefreshMobileViewForStreamItems,
  unwrapClientShellEventLogId,
} from "./MobileClientView.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex-mobile-view-test");
const modelSelection = { instanceId, model: "test-model" } as const;

const makeTestLayer = () => {
  const database = SqlitePersistence.layerMemory;
  const runtime = ProviderReplayHarness.layerWithRegistry(
    { name: "mobile-client-view-test", runtimePolicyOverride: { cwd: "/tmp" } },
    ProviderAdapterRegistry.layerFromAdapters([]),
    { databaseLayer: database },
  );
  return Layer.mergeAll(
    ThreadManagementService.layer,
    ProjectStore.layer,
    OrchestrationEventStore.layer,
  ).pipe(
    Layer.provideMerge(CommandReceiptStore.layer),
    Layer.provideMerge(runtime),
    Layer.provideMerge(database),
    Layer.provideMerge(
      ServerSettings.layerTest({ providerInstances: { [instanceId]: { driver } } }).pipe(
        Layer.orDie,
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
};

describe("MobileClientView", () => {
  it("exposes EventSinkV2 on RuntimeLayer.layerProduction so productFeatureLayer mirrors work in live servers", () => {
    // Compile-time regression guard: if layerProduction ever drops EventSinkV2, this fails typecheck.
    type ProductionServices = Layer.Success<typeof RuntimeLayer.layerProduction>;
    const hasEventSink: EventSink.EventSinkV2 extends ProductionServices ? true : never = true;
    expect(hasEventSink).toBe(true);
  });

  it("distinguishes official mobile/tablet apps from Evie Desktop and mobile browsers", () => {
    // Official T3 Code Nitro / RN mobile apps (even with telemetry disabled / no surface param).
    expect(
      isOfficialMobileAppClient({
        session: {
          subject: "one-time-token",
          client: { label: "T3 Code Nitro", deviceType: "mobile", os: "iOS" },
        },
      }),
    ).toBe(true);
    expect(
      isOfficialMobileAppClient({
        session: {
          subject: "cloud-connect",
          client: { label: "T3 Code Mobile", deviceType: "tablet", os: "iOS" },
        },
      }),
    ).toBe(true);
    expect(isOfficialMobileAppClient({ surface: "mobile" })).toBe(true);

    // Evie Desktop and Evie Web (including Evie Web opened in iPhone Safari).
    expect(
      isOfficialMobileAppClient({
        session: {
          subject: "desktop-bootstrap",
          client: { label: "Evie Desktop", deviceType: "desktop", os: "macOS" },
        },
      }),
    ).toBe(false);
    expect(
      isOfficialMobileAppClient({
        session: {
          subject: "one-time-token",
          client: {
            label: "Evie Web",
            deviceType: "mobile",
            os: "iOS",
            browser: "Safari",
          },
        },
      }),
    ).toBe(false);
    expect(
      isOfficialMobileAppClient({
        session: {
          subject: "one-time-token",
          client: { deviceType: "mobile", os: "iOS", browser: "Safari" },
        },
      }),
    ).toBe(false);
  });

  it("versions mobile shell eventLogId so stale pre-filter caches force one clean refresh", () => {
    const raw = "log-abc-123";
    const mobileLogId = shellEventLogIdForClient(raw, true);
    expect(mobileLogId).not.toBe(raw);
    expect(shellEventLogIdForClient(raw, false)).toBe(raw);

    // Unversioned pre-filter mobile cursor must NOT match raw eventLogId.
    expect(unwrapClientShellEventLogId(raw, true)).not.toBe(raw);
    // Versioned mobile cursor unwraps cleanly back to raw eventLogId for normal incremental resumes.
    expect(unwrapClientShellEventLogId(mobileLogId, true)).toBe(raw);
    // Desktop cursors pass through untouched.
    expect(unwrapClientShellEventLogId(raw, false)).toBe(raw);
  });

  it.effect(
    "filters sidebarHidden background runs on mobile while keeping Bot 1:1 and Bot Room mirrors, and hides mirrors on desktop",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const projects = yield* ProjectStore.ProjectStoreV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const events = yield* OrchestrationEventStore.OrchestrationEventStore;

        const codeProjectId = ProjectId.make("project:evie-dev");
        const emptyProjectId = ProjectId.make("project:3d-printing");
        const scratchProjectId = ProjectId.make("project:scratch");
        const botProjectId = ProjectId.make("project:bot-penguin");
        const mirrorProjectId = ProjectId.make("project:bot-rooms-mirror");
        markMobileMirrorProjectId(mirrorProjectId);

        const seedProject = (id: ProjectId, title: string, workspaceRoot: string, seq: number) =>
          projects.apply({
            sequence: seq,
            eventId: EventId.make(`event:proj:${id}`),
            aggregateKind: "project",
            aggregateId: id,
            occurredAt: "2026-12-30T00:00:00.000Z",
            commandId: null,
            causationEventId: null,
            correlationId: null,
            metadata: {},
            type: "project.created",
            payload: {
              projectId: id,
              title,
              workspaceRoot,
              defaultModelSelection: modelSelection,
              scripts: [],
              createdAt: "2026-12-30T00:00:00.000Z",
              updatedAt: "2026-12-30T00:00:00.000Z",
            },
          });

        yield* seedProject(codeProjectId, "Evie 开发", "/tmp/evie", 1);
        yield* seedProject(emptyProjectId, "3D 打印", "/tmp/3d-printing", 2);
        yield* seedProject(scratchProjectId, "No project", "/tmp/.evie/scratch", 3);
        yield* seedProject(
          botProjectId,
          "材料把关 · 小企鹅",
          "/tmp/.evie/bot-workspaces/小企鹅",
          4,
        );
        yield* seedProject(mirrorProjectId, "Bot 群聊", "/tmp/.evie/bot-workspaces/_bot-rooms", 5);

        const codeThreadId = ThreadId.make("thread:code-1");
        const botChatThreadId = ThreadId.make("bot-chat:bot:penguin");
        const settledBotChatThreadId = ThreadId.make("bot-chat:bot:coder");
        const scratchBotChatThreadId = ThreadId.make("bot-chat:bot:hr");
        const deletedBotChatThreadId = ThreadId.make("bot-chat:bot:deleted-legacy");
        const archivedBotChatThreadId = ThreadId.make("bot-chat:bot:archived-legacy");
        const settledDelegatedInBotWorkspaceId = ThreadId.make(
          "mcp:launch:settled-delegated-in-bot-workspace",
        );
        const hiddenRoomTurnId = ThreadId.make("bot-room-turn:turn-1");
        const hiddenSettledWorkerId = ThreadId.make("thread:worker-settled-1");
        const mirrorThreadId = botRoomMirrorThreadId("room-design-1");

        // Seed live vs archived Bot registry tables mirroring production tasks-server schema.
        yield* sql`CREATE TABLE IF NOT EXISTS task_agents (id TEXT PRIMARY KEY, archived_at TEXT)`;
        yield* sql`CREATE TABLE IF NOT EXISTS bots (agent_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL UNIQUE)`;
        yield* sql`INSERT INTO task_agents (id, archived_at) VALUES
          ('bot:penguin', NULL),
          ('bot:coder', NULL),
          ('bot:hr', NULL),
          ('bot:archived-legacy', '2026-12-18T00:00:00.000Z')`;
        yield* sql`INSERT INTO bots (agent_id, thread_id) VALUES
          ('bot:penguin', ${botChatThreadId}),
          ('bot:coder', ${settledBotChatThreadId}),
          ('bot:hr', ${scratchBotChatThreadId}),
          ('bot:archived-legacy', ${archivedBotChatThreadId})`;

        const createThread = (input: {
          readonly id: ThreadId;
          readonly projectId: ProjectId;
          readonly title: string;
          readonly sidebarHidden?: boolean;
        }) =>
          threads.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`cmd:create:${input.id}`),
            threadId: input.id,
            projectId: input.projectId,
            title: input.title,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            ...(input.sidebarHidden ? { sidebarHidden: true } : {}),
          });

        yield* createThread({ id: codeThreadId, projectId: codeProjectId, title: "实现手机适配" });
        yield* createThread({
          id: botChatThreadId,
          projectId: botProjectId,
          title: "毒舌审稿",
        });
        yield* createThread({
          id: settledBotChatThreadId,
          projectId: botProjectId,
          title: "苦力码农",
        });
        yield* threads.dispatch({
          type: "thread.settle",
          commandId: CommandId.make("cmd:settle:bot-coder"),
          threadId: settledBotChatThreadId,
        });
        // Create 26 newer settled normal threads so an unprotected settled Bot would be trimmed by omitOlderSettled.
        for (let i = 0; i < 26; i += 1) {
          const id = ThreadId.make(`thread:settled-normal-${i}`);
          yield* createThread({ id, projectId: codeProjectId, title: `历史会话 ${i}` });
          yield* threads.dispatch({
            type: "thread.settle",
            commandId: CommandId.make(`cmd:settle:normal-${i}`),
            threadId: id,
          });
        }
        yield* createThread({
          id: scratchBotChatThreadId,
          projectId: scratchProjectId,
          title: "HR",
        });
        // Deleted Bot (removed from `bots` table) and archived Bot (`task_agents.archived_at` set)
        // still have historical `bot-chat:*` rows in threads, and must stay completely hidden on mobile.
        yield* createThread({
          id: deletedBotChatThreadId,
          projectId: scratchProjectId,
          title: "已删除的旧幕僚",
        });
        yield* threads.dispatch({
          type: "thread.settle",
          commandId: CommandId.make("cmd:settle:deleted-bot"),
          threadId: deletedBotChatThreadId,
        });
        yield* createThread({
          id: archivedBotChatThreadId,
          projectId: botProjectId,
          title: "已归档的旧助手",
        });
        yield* threads.dispatch({
          type: "thread.settle",
          commandId: CommandId.make("cmd:settle:archived-bot"),
          threadId: archivedBotChatThreadId,
        });
        // A settled non-hidden delegated thread inside a private Bot workspace must NOT drag
        // the hidden private Bot workspace back into mobile's project folder list.
        yield* createThread({
          id: settledDelegatedInBotWorkspaceId,
          projectId: botProjectId,
          title: "Read cuvii-typography.md from Mac mini",
        });
        yield* threads.dispatch({
          type: "thread.settle",
          commandId: CommandId.make("cmd:settle:delegated-in-bot-workspace"),
          threadId: settledDelegatedInBotWorkspaceId,
        });
        yield* createThread({
          id: hiddenRoomTurnId,
          projectId: botProjectId,
          title: "群聊 · 小企鹅",
          sidebarHidden: true,
        });
        yield* createThread({
          id: hiddenSettledWorkerId,
          projectId: botProjectId,
          title: "后台跑批任务",
          sidebarHidden: true,
        });
        yield* threads.dispatch({
          type: "thread.settle",
          commandId: CommandId.make("cmd:settle:worker"),
          threadId: hiddenSettledWorkerId,
        });
        yield* createThread({
          id: mirrorThreadId,
          projectId: mirrorProjectId,
          title: "产品评审群",
          sidebarHidden: true,
        });

        const loadFor = (isMobile: boolean) =>
          Effect.gen(function* () {
            const view = yield* loadMobileViewProjection(sql, isMobile, {
              environmentLabel: "Mac mini",
              scratchWorkspaceRoot: "/tmp/.evie/scratch",
            });
            const loaded = yield* loadSubscriberShellSnapshot({
              sql,
              listShellIndex: threads.listActiveShellIndex(),
              listExcludedThreadIds: listExcludedActiveThreadIdsForClient(sql, isMobile),
              listKeepActiveThreadIds: listAlwaysActiveThreadIdsForClient(sql, isMobile),
              readThreads: (threadIds) =>
                threads.readShellSnapshot({
                  location: "active",
                  ...(threadIds === undefined ? {} : { threadIds }),
                }),
              listProjects: projects.listShells(),
              latestSequence: events.latestApplicationSequence,
              options: { omitIdleSubagents: true, omitOlderSettled: true },
            });
            return {
              view,
              snapshot: filterShellSnapshotForClient(
                { ...loaded.snapshot, eventLogId: events.eventLogId },
                view,
              ),
            };
          });

        const { view: mobileView, snapshot: mobileSnapshot } = yield* loadFor(true);
        const mobileThreadIds = mobileSnapshot.threads.map((t) => t.id);
        const mobileProjectIds = mobileSnapshot.projects.map((p) => p.id);
        expect(mobileProjectIds).toContain(codeProjectId);
        expect(mobileProjectIds).toContain(emptyProjectId);
        expect(mobileProjectIds).toContain(scratchProjectId);
        expect(mobileProjectIds).toContain(MOBILE_BOTS_PROJECT_ID);
        expect(mobileProjectIds).toContain(mirrorProjectId);
        // Private bot workspace project (stale title) is hidden on mobile once its Bot chat is consolidated.
        expect(mobileProjectIds).not.toContain(botProjectId);

        // User-created empty projects stay visible on mobile (pinnedAt set), while "No project" stays unpinned so empty scratch hides.
        expect(
          mobileSnapshot.projects.find((p) => p.id === emptyProjectId)?.pinnedAt,
        ).not.toBeNull();
        expect(mobileSnapshot.projects.find((p) => p.id === scratchProjectId)?.pinnedAt).toBeNull();

        const mobileBotsProject = mobileSnapshot.projects.find(
          (p) => p.id === MOBILE_BOTS_PROJECT_ID,
        );
        expect(mobileBotsProject?.title).toBe("Bots · Mac mini");
        expect(mobileBotsProject?.projectIcon).toEqual({ kind: "emoji", emoji: "🤖" });
        expect(mobileBotsProject?.pinnedAt).not.toBeNull();
        const mobileMirrorProject = mobileSnapshot.projects.find((p) => p.id === mirrorProjectId);
        expect(mobileMirrorProject?.title).toBe("Bot 群聊 · Mac mini");
        expect(mobileMirrorProject?.projectIcon).toEqual({ kind: "emoji", emoji: "💬" });
        expect(mobileMirrorProject?.pinnedAt).not.toBeNull();

        // Mobile folder sort order puts Bots first, Bot Rooms second, and regular projects below,
        // while leaving each thread's real updatedAt / display activity timestamp untouched.
        const mobileBotChat = mobileSnapshot.threads.find((t) => t.id === botChatThreadId)!;
        const mobileMirrorThread = mobileSnapshot.threads.find((t) => t.id === mirrorThreadId)!;
        const mobileCodeThread = mobileSnapshot.threads.find((t) => t.id === codeThreadId)!;
        expect(mobileBotChat.latestUserAuthoredMessageAt).not.toBeNull();
        expect(mobileMirrorThread.latestUserAuthoredMessageAt).not.toBeNull();
        const botSortMs = DateTime.toEpochMillis(mobileBotChat.latestUserAuthoredMessageAt!);
        const mirrorSortMs = DateTime.toEpochMillis(
          mobileMirrorThread.latestUserAuthoredMessageAt!,
        );
        const codeSortMs = DateTime.toEpochMillis(
          mobileCodeThread.latestUserAuthoredMessageAt ?? mobileCodeThread.updatedAt,
        );
        expect(botSortMs).toBeGreaterThan(mirrorSortMs);
        expect(mirrorSortMs).toBeGreaterThan(codeSortMs);
        // Real updatedAt stays in the current year so row relative time labels remain accurate.
        expect(
          Math.abs(
            DateTime.toEpochMillis(mobileBotChat.updatedAt) -
              DateTime.toEpochMillis(mobileCodeThread.updatedAt),
          ),
        ).toBeLessThan(60_000);

        expect(mobileThreadIds).toContain(codeThreadId);
        expect(mobileThreadIds).toContain(botChatThreadId);
        expect(mobileThreadIds).toContain(settledBotChatThreadId);
        expect(mobileThreadIds).toContain(scratchBotChatThreadId);
        expect(mobileThreadIds).toContain(mirrorThreadId);
        expect(mobileThreadIds).not.toContain(deletedBotChatThreadId);
        expect(mobileThreadIds).not.toContain(archivedBotChatThreadId);
        expect(mobileThreadIds).not.toContain(hiddenRoomTurnId);
        expect(mobileThreadIds).not.toContain(hiddenSettledWorkerId);

        // Live stream refresh triggers only when an unknown bot-chat thread arrives while connected.
        const freshBotShell = {
          ...(yield* threads.getThreadShell(botChatThreadId))!,
          id: ThreadId.make("bot-chat:bot:brand-new"),
        };
        expect(
          shouldRefreshMobileViewForStreamItems(
            [{ kind: "thread.updated", sequence: 100, location: "active", thread: freshBotShell }],
            mobileView,
          ),
        ).toBe(true);
        expect(
          shouldRefreshMobileViewForStreamItems(
            [
              {
                kind: "thread.updated",
                sequence: 101,
                location: "active",
                thread: (yield* threads.getThreadShell(codeThreadId))!,
              },
            ],
            mobileView,
          ),
        ).toBe(false);

        // Auto-settled Bot 1:1 chats stay active in MOBILE_BOTS_PROJECT_ID instead of vanishing into "Settled" / olderSettled.
        const mobileSettledBot = mobileSnapshot.threads.find(
          (t) => t.id === settledBotChatThreadId,
        );
        expect(mobileSettledBot?.projectId).toBe(MOBILE_BOTS_PROJECT_ID);
        expect(mobileSettledBot?.settledOverride).toBeNull();
        expect(mobileSettledBot?.settledAt).toBeNull();

        // Both private-workspace Bot and scratch-workspace Bot consolidate into MOBILE_BOTS_PROJECT_ID,
        // leaving "No project" with 0 active threads so the mobile home list hides the empty folder.
        expect(mobileSnapshot.threads.find((t) => t.id === botChatThreadId)?.projectId).toBe(
          MOBILE_BOTS_PROJECT_ID,
        );
        expect(mobileSnapshot.threads.find((t) => t.id === scratchBotChatThreadId)?.projectId).toBe(
          MOBILE_BOTS_PROJECT_ID,
        );
        expect(mobileSnapshot.threads.filter((t) => t.projectId === scratchProjectId)).toEqual([]);
        // Mirror thread exposed to mobile should not carry sidebarHidden: true.
        expect(
          mobileSnapshot.threads.find((t) => t.id === mirrorThreadId)?.sidebarHidden,
        ).toBeUndefined();

        const { view: desktopView, snapshot: desktopSnapshot } = yield* loadFor(false);
        const desktopThreadIds = desktopSnapshot.threads.map((t) => t.id);
        const desktopProjectIds = desktopSnapshot.projects.map((p) => p.id);
        expect(desktopProjectIds).toContain(codeProjectId);
        expect(desktopProjectIds).toContain(emptyProjectId);
        expect(desktopProjectIds).toContain(botProjectId);
        expect(desktopProjectIds).not.toContain(MOBILE_BOTS_PROJECT_ID);
        expect(desktopProjectIds).not.toContain(mirrorProjectId);
        // Desktop project pin state stays untouched.
        expect(desktopSnapshot.projects.find((p) => p.id === emptyProjectId)?.pinnedAt).toBeNull();
        expect(desktopThreadIds).toContain(codeThreadId);
        expect(desktopThreadIds).toContain(botChatThreadId);
        expect(desktopThreadIds).toContain(scratchBotChatThreadId);
        expect(desktopThreadIds).not.toContain(mirrorThreadId);
        expect(desktopSnapshot.threads.find((t) => t.id === botChatThreadId)?.projectId).toBe(
          botProjectId,
        );
        expect(
          desktopSnapshot.threads.find((t) => t.id === scratchBotChatThreadId)?.projectId,
        ).toBe(scratchProjectId);

        // Thread projection and stream item remapping keep single-thread views aligned with shell projectId & active state.
        const rawSettledBotSnapshot = yield* threads.getThreadSnapshot(settledBotChatThreadId);
        const remappedSettledBotProjection = remapThreadProjectionForClient(
          rawSettledBotSnapshot.projection,
          mobileView,
        );
        expect(remappedSettledBotProjection.thread.projectId).toBe(MOBILE_BOTS_PROJECT_ID);
        expect(remappedSettledBotProjection.thread.settledOverride).toBeNull();
        expect(remappedSettledBotProjection.thread.settledAt).toBeNull();
        expect(
          remapThreadProjectionForClient(rawSettledBotSnapshot.projection, desktopView).thread
            .settledOverride,
        ).toBe("settled");

        const rawBotSnapshot = yield* threads.getThreadSnapshot(botChatThreadId);
        expect(
          remapThreadProjectionForClient(rawBotSnapshot.projection, mobileView).thread.projectId,
        ).toBe(MOBILE_BOTS_PROJECT_ID);
        expect(
          remapThreadProjectionForClient(rawBotSnapshot.projection, desktopView).thread.projectId,
        ).toBe(botProjectId);
        const remappedStreamSnapshot = remapThreadStreamItemForClient(
          {
            kind: "snapshot",
            snapshotSequence: rawBotSnapshot.snapshotSequence,
            projection: rawBotSnapshot.projection,
          },
          mobileView,
        );
        expect(
          remappedStreamSnapshot.kind === "snapshot"
            ? remappedStreamSnapshot.projection.thread.projectId
            : null,
        ).toBe(MOBILE_BOTS_PROJECT_ID);

        // Live shell stream item filtering mirrors snapshot visibility and consolidation.
        const hiddenShell = (yield* threads.getThreadShell(hiddenRoomTurnId))!;
        const botChatShell = (yield* threads.getThreadShell(botChatThreadId))!;
        const mirrorShell = (yield* threads.getThreadShell(mirrorThreadId))!;
        const botProjectShell = (yield* projects.listShells()).find((p) => p.id === botProjectId)!;
        const emptyProjectShell = (yield* projects.listShells()).find(
          (p) => p.id === emptyProjectId,
        )!;
        const liveEmptyProjectItem = filterShellStreamItemForClient(
          {
            kind: "project.updated",
            sequence: 98,
            project: emptyProjectShell,
          },
          mobileView,
        );
        expect(
          liveEmptyProjectItem?.kind === "project.updated"
            ? liveEmptyProjectItem.project.pinnedAt
            : null,
        ).not.toBeNull();
        expect(
          filterShellStreamItemForClient(
            {
              kind: "project.updated",
              sequence: 99,
              project: botProjectShell,
            },
            mobileView,
          ),
        ).toBeNull();
        const remappedBotThreadItem = filterShellStreamItemForClient(
          {
            kind: "thread.updated",
            sequence: 100,
            location: "active",
            thread: botChatShell,
          },
          mobileView,
        );
        expect(
          remappedBotThreadItem?.kind === "thread.updated"
            ? remappedBotThreadItem.thread.projectId
            : null,
        ).toBe(MOBILE_BOTS_PROJECT_ID);
        expect(
          filterShellStreamItemForClient(
            {
              kind: "thread.updated",
              sequence: 100,
              location: "active",
              thread: hiddenShell,
            },
            mobileView,
          ),
        ).toBeNull();
        expect(
          filterShellStreamItemForClient(
            {
              kind: "thread.updated",
              sequence: 101,
              location: "active",
              thread: mirrorShell,
            },
            mobileView,
          ),
        ).not.toBeNull();
        expect(
          filterShellStreamItemForClient(
            {
              kind: "thread.updated",
              sequence: 101,
              location: "active",
              thread: mirrorShell,
            },
            desktopView,
          ),
        ).toBeNull();

        // Older settled listing excludes settled sidebarHidden background threads AND always-active Bots on mobile.
        const settledExcluded = yield* listExcludedSettledCountsForClient(sql, true);
        expect(settledExcluded.threadIds.has(hiddenSettledWorkerId)).toBe(true);
        expect(settledExcluded.threadIds.has(settledBotChatThreadId)).toBe(true);
        const filteredListing = filterOlderSettledListingForClient(
          {
            threadIds: [hiddenSettledWorkerId, settledBotChatThreadId],
            counts: [{ projectId: botProjectId, count: 2 }],
          },
          settledExcluded.threadIds,
          settledExcluded.countsByProject,
        );
        expect(filteredListing.threadIds).toEqual([]);
        expect(filteredListing.counts).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(makeTestLayer())),
  );
});
