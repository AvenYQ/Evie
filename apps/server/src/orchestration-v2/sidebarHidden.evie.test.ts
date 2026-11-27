// Adapted from Up.computer (MIT).
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex-sidebar-hidden-test");
const modelSelection = { instanceId, model: "test-model" } as const;
const projectId = ProjectId.make("project:sidebar-hidden-test");

const makeTestLayer = () => {
  const database = SqlitePersistence.layerMemory;
  const runtime = ProviderReplayHarness.layerWithRegistry(
    { name: "sidebar-hidden-test", runtimePolicyOverride: { cwd: "/tmp" } },
    // Nothing starts a provider turn here, so the registry only has to exist.
    Layer.succeed(
      ProviderAdapterRegistry.ProviderAdapterRegistryV2,
      ProviderAdapterRegistry.ProviderAdapterRegistryV2.of({
        get: () => Effect.die("unused adapter lookup"),
        list: () => Effect.succeed([]),
      }),
    ),
    { databaseLayer: database },
  );
  return Layer.mergeAll(ThreadManagementService.layer, ProjectStore.layer).pipe(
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

const seedProject = Effect.gen(function* () {
  yield* (yield* ProjectStore.ProjectStoreV2).apply({
    sequence: 1,
    eventId: EventId.make("event:sidebar-hidden-project"),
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
      title: "Sidebar hidden",
      workspaceRoot: "/tmp",
      defaultModelSelection: modelSelection,
      scripts: [],
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    },
  });
});

describe("thread.create sidebarHidden", () => {
  it.effect(
    "leaves a person's thread unmarked and records a hidden run thread in both projections",
    () =>
      Effect.gen(function* () {
        yield* seedProject;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const visibleThreadId = ThreadId.make("thread:visible-chat");
        const hiddenThreadId = ThreadId.make("thread:worker-run");

        yield* threads.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("command:create-visible"),
          threadId: visibleThreadId,
          projectId,
          title: "Visible chat",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        });
        yield* threads.dispatch({
          type: "thread.create",
          createdBy: "agent",
          creationSource: "server",
          commandId: CommandId.make("command:create-hidden"),
          threadId: hiddenThreadId,
          projectId,
          title: "Worker run",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          sidebarHidden: true,
        });

        // Absent on a person's thread, so every existing client keeps its behavior.
        const visible = yield* threads.getThreadRecords(visibleThreadId, []);
        expect(visible.thread.sidebarHidden).toBeUndefined();
        expect((yield* threads.getThreadShell(visibleThreadId))?.sidebarHidden).toBeUndefined();

        // Carried into the thread row and the shell every list reads.
        const hidden = yield* threads.getThreadRecords(hiddenThreadId, []);
        expect(hidden.thread.sidebarHidden).toBe(true);
        expect((yield* threads.getThreadShell(hiddenThreadId))?.sidebarHidden).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(makeTestLayer())),
  );
});
