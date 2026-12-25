// Adapted from Up.computer (MIT).
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { CommandId, EventId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import type * as Migrator from "effect/sql/Migrator";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import { OrchestratorV2 } from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import { registerThreadProjectMoveGate } from "./ThreadProjectMoveGate.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex-thread-project-move-test");
const modelSelection = { instanceId, model: "test-model" } as const;
const sourceProjectId = ProjectId.make("project:thread-project-move-source");
const targetProjectId = ProjectId.make("project:thread-project-move-target");
const archivedProjectId = ProjectId.make("project:thread-project-move-archived");
const threadId = ThreadId.make("thread:thread-project-move");

type DatabaseLayer = Layer.Layer<
  SqlClient.SqlClient,
  Migrator.MigrationError | PlatformError.PlatformError | SqlError.SqlError
>;

// A queued run only needs the adapter's capabilities; nothing here reaches a provider.
const adapter = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("Runs here never reach a provider"),
} as ProviderAdapter.ProviderAdapter["Service"];

const makeTestLayer = (database: DatabaseLayer) => {
  const runtime = ProviderReplayHarness.layerWithRegistry(
    { name: "thread-project-move-test", runtimePolicyOverride: { cwd: "/tmp" } },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: database, runEffectWorker: false },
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

const projectCreated = (input: {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
}) => ({
  sequence: 1,
  eventId: EventId.make(`event:${input.projectId}`),
  aggregateKind: "project" as const,
  aggregateId: input.projectId,
  occurredAt: "2026-11-28T00:00:00.000Z",
  commandId: null,
  causationEventId: null,
  correlationId: null,
  metadata: {},
  type: "project.created" as const,
  payload: {
    projectId: input.projectId,
    title: input.title,
    workspaceRoot: input.workspaceRoot,
    defaultModelSelection: modelSelection,
    scripts: [],
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
  },
});

const seedProject = (input: {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly archivedAt?: string;
}) =>
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    yield* projects.apply(projectCreated(input));
    if (input.archivedAt !== undefined) {
      yield* projects.apply({
        sequence: 2,
        eventId: EventId.make(`event:${input.projectId}:archived`),
        aggregateKind: "project",
        aggregateId: input.projectId,
        occurredAt: input.archivedAt,
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.meta-updated",
        payload: {
          projectId: input.projectId,
          archivedAt: input.archivedAt,
          updatedAt: input.archivedAt,
        },
      });
    }
  });

const seedProjects = Effect.gen(function* () {
  yield* seedProject({
    projectId: sourceProjectId,
    title: "Source",
    workspaceRoot: "/tmp/thread-project-move-source",
  });
  yield* seedProject({
    projectId: targetProjectId,
    title: "Target",
    workspaceRoot: "/tmp/thread-project-move-target",
  });
  yield* seedProject({
    projectId: archivedProjectId,
    title: "Archived",
    workspaceRoot: "/tmp/thread-project-move-archived",
    archivedAt: "2026-11-28T00:00:00.000Z",
  });
});

const createThread = (input: {
  readonly threadId: ThreadId;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
}) =>
  Effect.flatMap(ThreadManagementService.ThreadManagementService, (threads) =>
    threads.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`command:create:${input.threadId}`),
      threadId: input.threadId,
      projectId: sourceProjectId,
      title: "Moved chat",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: input.branch ?? null,
      worktreePath: input.worktreePath ?? null,
    }),
  );

const move = (input: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title?: string;
  readonly commandId: string;
}) =>
  Effect.flatMap(ThreadManagementService.ThreadManagementService, (threads) =>
    threads.dispatch({
      type: "thread.project.move",
      commandId: CommandId.make(input.commandId),
      threadId: input.threadId,
      projectId: input.projectId,
      ...(input.title === undefined ? {} : { title: input.title }),
    }),
  );

/** The refusal a person sees: the dispatch error's cause, as the server records it. */
const refusalOf = <A, E extends { readonly _tag: string }, R>(refusal: Effect.Effect<A, E, R>) =>
  refusal.pipe(
    Effect.flip,
    Effect.map((error) => {
      const dispatch = error as { readonly message?: string; readonly cause?: unknown };
      return typeof dispatch.cause === "string" ? dispatch.cause : String(dispatch.message);
    }),
  );

describe("thread.project.move", () => {
  it.effect(
    "moves an idle chat and its sidebar row into another project, clearing the old one's links",
    () =>
      Effect.gen(function* () {
        yield* seedProjects;
        yield* createThread({ threadId, branch: "feature/moved" });
        const threads = yield* ThreadManagementService.ThreadManagementService;

        yield* threads.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("command:link-pull-request"),
          threadId,
          linkedPullRequest: {
            projectId: sourceProjectId,
            repository: "aven/evie",
            number: 7,
            url: "https://github.com/aven/evie/pull/7",
          },
        });
        const before = yield* threads.getThreadRecords(threadId, []);
        expect(before.thread.branch).toBe("feature/moved");
        expect(before.thread.linkedPullRequest?.number).toBe(7);

        yield* move({
          threadId,
          projectId: targetProjectId,
          title: "Moved to target",
          commandId: "command:move",
        });

        // The payload, which every reader decodes.
        const after = yield* threads.getThreadRecords(threadId, []);
        expect(after.thread.id).toBe(threadId);
        expect(after.thread.createdAt).toStrictEqual(before.thread.createdAt);
        expect(after.thread.projectId).toBe(targetProjectId);
        expect(after.thread.branch).toBeNull();
        expect(after.thread.worktreePath).toBeNull();
        expect(after.thread.linkedPullRequest).toBeNull();
        expect(after.thread.pullRequests).toEqual([]);
        expect(after.thread.title).toBe("Moved to target");

        // The row, which the sidebar lists by project.
        const shell = yield* threads.getThreadShell(threadId);
        expect(shell?.projectId).toBe(targetProjectId);
        expect(shell?.title).toBe("Moved to target");

        // The sidebar's own list read, which groups the row under its project.
        const orchestrator = yield* OrchestratorV2;
        const snapshot = yield* orchestrator.getShellSnapshot();
        const row = snapshot.threads.find((candidate) => candidate.id === threadId);
        expect(row?.projectId).toBe(targetProjectId);
      }).pipe(Effect.scoped, Effect.provide(makeTestLayer(SqlitePersistence.layerMemory))),
  );

  it.effect("keeps the moved project after a restart", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-thread-project-move-",
      });
      const dbPath = path.join(directory, "state.sqlite");
      const database = () =>
        SqlitePersistence.layerFromPath(dbPath).pipe(
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        );

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* seedProjects;
          yield* createThread({ threadId });
          yield* move({
            threadId,
            projectId: targetProjectId,
            title: "Moved to target",
            commandId: "command:move",
          });
        }).pipe(Effect.provide(makeTestLayer(database()))),
      );

      // A fresh server over the same database, as after a restart.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const projection = yield* threads.getThreadRecords(threadId, []);
          expect(projection.thread.projectId).toBe(targetProjectId);
          expect(projection.thread.title).toBe("Moved to target");
          const shell = yield* threads.getThreadShell(threadId);
          expect(shell?.projectId).toBe(targetProjectId);
        }).pipe(Effect.provide(makeTestLayer(database()))),
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("refuses to move an archived chat", () =>
    Effect.gen(function* () {
      yield* seedProjects;
      yield* createThread({ threadId });
      const threads = yield* ThreadManagementService.ThreadManagementService;
      yield* threads.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("command:archive"),
        threadId,
      });

      expect(
        yield* refusalOf(
          move({ threadId, projectId: targetProjectId, commandId: "command:move-archived" }),
        ),
      ).toBe(`Thread ${threadId} is archived. Unarchive it before moving it to another project.`);
      const after = yield* threads.getThreadRecords(threadId, []);
      expect(after.thread.projectId).toBe(sourceProjectId);
    }).pipe(Effect.scoped, Effect.provide(makeTestLayer(SqlitePersistence.layerMemory))),
  );

  it.effect("refuses a project this environment does not have", () =>
    Effect.gen(function* () {
      yield* seedProjects;
      yield* createThread({ threadId });
      const missingProjectId = ProjectId.make("project:thread-project-move-missing");

      expect(
        yield* refusalOf(
          move({ threadId, projectId: missingProjectId, commandId: "command:move-missing" }),
        ),
      ).toBe(
        `Thread ${threadId} cannot move to project ${missingProjectId}: it does not exist in this environment.`,
      );
    }).pipe(Effect.scoped, Effect.provide(makeTestLayer(SqlitePersistence.layerMemory))),
  );

  it.effect("refuses an archived project", () =>
    Effect.gen(function* () {
      yield* seedProjects;
      yield* createThread({ threadId });

      expect(
        yield* refusalOf(
          move({
            threadId,
            projectId: archivedProjectId,
            commandId: "command:move-archived-project",
          }),
        ),
      ).toBe(
        `Thread ${threadId} cannot move to project ${archivedProjectId}: that project is archived. Unarchive it first.`,
      );
    }).pipe(Effect.scoped, Effect.provide(makeTestLayer(SqlitePersistence.layerMemory))),
  );

  it.effect("refuses while a run is still preparing", () =>
    Effect.gen(function* () {
      yield* seedProjects;
      yield* createThread({ threadId });
      const threads = yield* ThreadManagementService.ThreadManagementService;
      yield* threads.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:send"),
        threadId,
        messageId: MessageId.make("message:send"),
        text: "Hold the thread busy.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "defer_start" },
      });
      const busy = yield* threads.getThreadRecords(threadId, ["runs"]);
      expect(busy.runs.some((run) => run.status === "preparing")).toBe(true);

      expect(
        yield* refusalOf(
          move({ threadId, projectId: targetProjectId, commandId: "command:move-busy" }),
        ),
      ).toBe(
        `Thread ${threadId} is still running or has queued work. Wait for it to finish, then move it.`,
      );
      const after = yield* threads.getThreadRecords(threadId, []);
      expect(after.thread.projectId).toBe(sourceProjectId);
    }).pipe(Effect.scoped, Effect.provide(makeTestLayer(SqlitePersistence.layerMemory))),
  );

  it.effect("refuses a chat that works in its own worktree", () =>
    Effect.gen(function* () {
      yield* seedProjects;
      yield* createThread({ threadId, branch: "feature/worktree", worktreePath: "/tmp" });

      expect(
        yield* refusalOf(
          move({ threadId, projectId: targetProjectId, commandId: "command:move-worktree" }),
        ),
      ).toBe(
        `Thread ${threadId} works in its own worktree, and moving a worktree is not supported. Move it without one first.`,
      );
    }).pipe(Effect.scoped, Effect.provide(makeTestLayer(SqlitePersistence.layerMemory))),
  );

  it.effect("refuses when a registered gate keeps the chat in its project, and says why", () =>
    Effect.gen(function* () {
      yield* seedProjects;
      yield* createThread({ threadId });
      const gateReason = "A bot's chat stays in the bot's working project.";
      yield* registerThreadProjectMoveGate((input) =>
        Effect.succeed(input.threadId === threadId ? gateReason : null),
      );

      const refusal = yield* refusalOf(
        move({ threadId, projectId: targetProjectId, commandId: "command:move-gated" }),
      );
      expect(refusal).toBe(`Thread ${threadId} ${gateReason}`);
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const after = yield* threads.getThreadRecords(threadId, []);
      expect(after.thread.projectId).toBe(sourceProjectId);
    }).pipe(Effect.scoped, Effect.provide(makeTestLayer(SqlitePersistence.layerMemory))),
  );

  it.effect("lets a move to the same project rename the chat without touching its links", () =>
    Effect.gen(function* () {
      yield* seedProjects;
      yield* createThread({ threadId, branch: "feature/renamed" });

      yield* move({
        threadId,
        projectId: sourceProjectId,
        title: "Renamed",
        commandId: "command:rename",
      });

      const threads = yield* ThreadManagementService.ThreadManagementService;
      const after = yield* threads.getThreadRecords(threadId, []);
      expect(after.thread.projectId).toBe(sourceProjectId);
      expect(after.thread.title).toBe("Renamed");
      expect(after.thread.branch).toBe("feature/renamed");
    }).pipe(Effect.scoped, Effect.provide(makeTestLayer(SqlitePersistence.layerMemory))),
  );
});
