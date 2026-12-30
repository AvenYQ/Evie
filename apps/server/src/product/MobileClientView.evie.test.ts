import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { CommandId, EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { loadSubscriberShellSnapshot } from "../orchestration-v2/ShellStream.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import {
  botRoomMirrorThreadId,
  filterOlderSettledListingForClient,
  filterShellSnapshotForClient,
  filterShellStreamItemForClient,
  isOfficialMobileAppClient,
  listExcludedActiveThreadIdsForClient,
  listExcludedSettledCountsForClient,
  markMobileMirrorProjectId,
  shellEventLogIdForClient,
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
        yield* seedProject(
          botProjectId,
          "材料把关 · 小企鹅",
          "/tmp/.evie/bot-workspaces/小企鹅",
          2,
        );
        yield* seedProject(mirrorProjectId, "Bot 群聊", "/tmp/.evie/bot-workspaces/_bot-rooms", 3);

        const codeThreadId = ThreadId.make("thread:code-1");
        const botChatThreadId = ThreadId.make("thread:bot-penguin-1on1");
        const hiddenRoomTurnId = ThreadId.make("bot-room-turn:turn-1");
        const hiddenSettledWorkerId = ThreadId.make("thread:worker-settled-1");
        const mirrorThreadId = botRoomMirrorThreadId("room-design-1");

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
          title: "材料把关 · 小企鹅",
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
              isMobile,
            );
          });

        const mobileSnapshot = yield* loadFor(true);
        const mobileThreadIds = mobileSnapshot.threads.map((t) => t.id);
        const mobileProjectIds = mobileSnapshot.projects.map((p) => p.id);
        expect(mobileProjectIds).toContain(codeProjectId);
        expect(mobileProjectIds).toContain(botProjectId);
        expect(mobileProjectIds).toContain(mirrorProjectId);
        expect(mobileThreadIds).toContain(codeThreadId);
        expect(mobileThreadIds).toContain(botChatThreadId);
        expect(mobileThreadIds).toContain(mirrorThreadId);
        expect(mobileThreadIds).not.toContain(hiddenRoomTurnId);
        expect(mobileThreadIds).not.toContain(hiddenSettledWorkerId);
        // Mirror thread exposed to mobile should not carry sidebarHidden: true.
        expect(
          mobileSnapshot.threads.find((t) => t.id === mirrorThreadId)?.sidebarHidden,
        ).toBeUndefined();

        const desktopSnapshot = yield* loadFor(false);
        const desktopThreadIds = desktopSnapshot.threads.map((t) => t.id);
        const desktopProjectIds = desktopSnapshot.projects.map((p) => p.id);
        expect(desktopProjectIds).toContain(codeProjectId);
        expect(desktopProjectIds).toContain(botProjectId);
        expect(desktopProjectIds).not.toContain(mirrorProjectId);
        expect(desktopThreadIds).toContain(codeThreadId);
        expect(desktopThreadIds).toContain(botChatThreadId);
        expect(desktopThreadIds).not.toContain(mirrorThreadId);

        // Live shell stream item filtering mirrors snapshot visibility.
        const hiddenShell = (yield* threads.getThreadShell(hiddenRoomTurnId))!;
        const mirrorShell = (yield* threads.getThreadShell(mirrorThreadId))!;
        expect(
          filterShellStreamItemForClient(
            {
              kind: "thread.updated",
              sequence: 100,
              location: "active",
              thread: hiddenShell,
            },
            true,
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
            true,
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
            false,
          ),
        ).toBeNull();

        // Older settled listing excludes settled sidebarHidden background threads on mobile.
        const settledExcluded = yield* listExcludedSettledCountsForClient(sql, true);
        expect(settledExcluded.threadIds.has(hiddenSettledWorkerId)).toBe(true);
        const filteredListing = filterOlderSettledListingForClient(
          {
            threadIds: [hiddenSettledWorkerId],
            counts: [{ projectId: botProjectId, count: 1 }],
          },
          settledExcluded.threadIds,
          settledExcluded.countsByProject,
        );
        expect(filteredListing.threadIds).toEqual([]);
        expect(filteredListing.counts).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(makeTestLayer())),
  );
});
