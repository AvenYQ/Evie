import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";

import { TaskToolService } from "../tools/TaskToolService.ts";
import {
  BOT_WORKSPACES_FOLDER,
  BotWorkspaceService,
  sanitizeBotWorkspaceSlug,
} from "./BotWorkspaceService.ts";
import { createTempBotDir, makeBotWorkspaceHarness } from "./BotWorkspaceService.testkit.ts";

describe("sanitizeBotWorkspaceSlug", () => {
  it("keeps readable Chinese & Latin names while blocking traversal and unsafe chars", () => {
    expect(sanitizeBotWorkspaceSlug("VAVE 降本专家")).toBe("VAVE-降本专家");
    expect(sanitizeBotWorkspaceSlug("Bot 创建师")).toBe("Bot-创建师");
    expect(sanitizeBotWorkspaceSlug("../../etc/passwd")).toBe("etc-passwd");
    expect(sanitizeBotWorkspaceSlug("  ...///  ")).toBe("bot-workspace");
  });
});

it.effect(
  "creates isolated private workspaces under <home>/bot-workspaces without collisions",
  () => {
    const { home, layer } = makeBotWorkspaceHarness();
    return Effect.gen(function* () {
      const service = yield* BotWorkspaceService;
      const first = yield* service.createWorkspace({ name: "VAVE 降本专家" });
      const second = yield* service.createWorkspace({ name: "VAVE 降本专家" });

      assert.strictEqual(first.privateWorkspace, true);
      assert.strictEqual(second.privateWorkspace, true);
      assert.notStrictEqual(first.projectId, second.projectId);
      assert.strictEqual(
        first.workspaceRoot,
        NodePath.join(home, BOT_WORKSPACES_FOLDER, "VAVE-降本专家"),
      );
      assert.strictEqual(
        second.workspaceRoot,
        NodePath.join(home, BOT_WORKSPACES_FOLDER, "VAVE-降本专家-2"),
      );
      assert.ok(NodeFS.statSync(first.workspaceRoot).isDirectory());
      assert.ok(NodeFS.statSync(second.workspaceRoot).isDirectory());

      const privateIds = yield* service.listPrivateWorkspaceIds;
      assert.deepStrictEqual(privateIds, [first.projectId, second.projectId]);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "marks newly picked local folders private while keeping pre-existing sidebar projects public",
  () => {
    const existingDir = createTempBotDir("evie-public-project-");
    const customBotDir = createTempBotDir("evie-custom-bot-dir-");

    const existingProjectId = ProjectId.make("proj-existing-sidebar");
    const { layer } = makeBotWorkspaceHarness({
      seedProjects: [
        {
          id: existingProjectId,
          title: "汽车开关工程",
          workspaceRoot: NodePath.resolve(existingDir),
        },
      ],
    });

    return Effect.gen(function* () {
      const service = yield* BotWorkspaceService;

      // Binding an already-registered sidebar project keeps it public (never hides user's project).
      const boundExisting = yield* service.createWorkspace({
        name: "汽车开关工程",
        workspaceRoot: existingDir,
      });
      assert.strictEqual(boundExisting.projectId, existingProjectId);
      assert.strictEqual(boundExisting.privateWorkspace, false);

      // Binding a fresh local folder keeps it private to Bots (sidebar stays clean).
      const boundNew = yield* service.createWorkspace({
        name: "个人阅读笔记",
        workspaceRoot: customBotDir,
      });
      assert.strictEqual(boundNew.privateWorkspace, true);
      assert.strictEqual(boundNew.workspaceRoot, NodePath.resolve(customBotDir));

      const privateIds = yield* service.listPrivateWorkspaceIds;
      assert.deepStrictEqual(privateIds, [boundNew.projectId]);
    }).pipe(Effect.provide(layer));
  },
);

describe("RFP-01: unified read-only project lookup prevents split-brain across server layers", () => {
  it.effect(
    "resolves workspace metadata in a ProjectService-only harness without ProjectStoreV2",
    () => {
      const publicDir = createTempBotDir("evie-rfp01-public-");
      const publicId = ProjectId.make("proj-rfp01-service-only");
      const { layer } = makeBotWorkspaceHarness({
        mode: "project-service",
        seedProjects: [{ id: publicId, title: "Public Service Project", workspaceRoot: publicDir }],
      });

      return Effect.gen(function* () {
        const service = yield* BotWorkspaceService;
        const created = yield* service.createWorkspace({ name: "Service Layer Bot" });

        const privateLookup = yield* service.getWorkspace(created.projectId);
        assert.isTrue(Option.isSome(privateLookup));
        assert.deepStrictEqual(privateLookup.value, created);

        const publicLookup = yield* service.getWorkspace(publicId);
        assert.isTrue(Option.isSome(publicLookup));
        assert.strictEqual(publicLookup.value.privateWorkspace, false);
        assert.strictEqual(publicLookup.value.title, "Public Service Project");

        const missingLookup = yield* service.getWorkspace(ProjectId.make("proj-unknown"));
        assert.isTrue(Option.isNone(missingLookup));
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "resolves workspace metadata in a ProjectStoreV2-only harness without ProjectService or ServerConfig",
    () => {
      const storeDir = createTempBotDir("evie-rfp01-store-");
      const storeId = ProjectId.make("proj-rfp01-store-only");
      const { layer } = makeBotWorkspaceHarness({
        mode: "project-store",
        seedProjects: [{ id: storeId, title: "Store Only Project", workspaceRoot: storeDir }],
      });

      return Effect.gen(function* () {
        const service = yield* BotWorkspaceService;
        const lookup = yield* service.getWorkspace(storeId);
        assert.isTrue(Option.isSome(lookup));
        assert.deepStrictEqual(lookup.value, {
          projectId: storeId,
          title: "Store Only Project",
          workspaceRoot: storeDir,
          privateWorkspace: false,
        });

        const unknown = yield* service.getWorkspace(ProjectId.make("proj-missing-store"));
        assert.isTrue(Option.isNone(unknown));
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "fails with a sanitized TaskError when neither ProjectStoreV2 nor ProjectService is available",
    () => {
      const { layer } = makeBotWorkspaceHarness({ mode: "none" });
      return Effect.gen(function* () {
        const service = yield* BotWorkspaceService;
        const error = yield* service.getWorkspace(ProjectId.make("proj-any")).pipe(Effect.flip);
        assert.strictEqual(error._tag, "TaskError");
        assert.include(error.message, "unavailable");
      }).pipe(Effect.provide(layer));
    },
  );
});

describe("RFP-03: composite bot tool writes leave zero dirty private workspaces on refusal or save failure", () => {
  it.effect(
    "does not write bot_private_workspaces when bot_create is refused by runtime mode ceiling or gates",
    () => {
      const { toolLayer, defaultModelSelection } = makeBotWorkspaceHarness({ mode: "both" });
      return Effect.gen(function* () {
        const tools = yield* TaskToolService;
        const workspaces = yield* BotWorkspaceService;

        // Caller run has narrower permissions ("approval-required") than requested ("full-access").
        const refusedByMode = yield* tools.call({
          name: "bot_create",
          args: {
            name: "Blocked Mode Bot",
            instructions: "Help.",
            createPrivateWorkspace: true,
            modelSelection: defaultModelSelection,
            runtimeMode: "full-access",
          },
          context: {
            source: "provider",
            mutationPolicy: "allow",
            live: true,
            threadId: ThreadId.make("thread-caller"),
            runtimeMode: "approval-required",
            interactionMode: "default",
          },
        });
        assert.strictEqual(refusedByMode.isError, true);
        assert.include(refusedByMode.text, "Creating a bot");
        assert.deepStrictEqual(yield* workspaces.listPrivateWorkspaceIds, []);
      }).pipe(Effect.provide(toolLayer));
    },
  );

  it.effect(
    "rolls back newly recorded bot_private_workspaces when bots.save fails during bot_create or bot_update",
    () => {
      const existingProjectId = ProjectId.make("proj-existing-bot");
      const seededBot: Bot = {
        agent: {
          id: TaskAgentId.make("bot:existing"),
          projectId: existingProjectId,
          name: "Existing Bot",
          enabled: true,
          startStatuses: ["To Do"],
          startTags: ["bot:bot:existing"],
          startRunStatuses: [],
          config: {
            role: "Helper",
            instructions: "Help.",
            modelSelection: {
              instanceId: "codex" as never,
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
          },
          createdAt: "2026-12-05T00:00:00.000Z",
          updatedAt: "2026-12-05T00:00:00.000Z",
          archivedAt: null,
        },
        threadId: ThreadId.make("bot-chat:bot:existing"),
        projectId: existingProjectId,
        allowedProjectIds: [existingProjectId],
        appearance: { shape: "circle", color: "coral", accessory: "none" },
        memoryMode: "evie",
        chatHasTasks: false,
        activeTaskRunThreadIds: [],
      };

      const { toolLayer, defaultModelSelection } = makeBotWorkspaceHarness({
        mode: "both",
        failBotSave: true,
        seedBots: [seededBot],
      });

      const liveFullAccessContext = {
        source: "provider" as const,
        mutationPolicy: "allow" as const,
        live: true,
        threadId: ThreadId.make("thread-orchestrator"),
        runtimeMode: "full-access" as const,
        interactionMode: "default" as const,
      };

      return Effect.gen(function* () {
        const tools = yield* TaskToolService;
        const workspaces = yield* BotWorkspaceService;

        const failedCreate = yield* tools.call({
          name: "bot_create",
          args: {
            name: "Rollback Create Bot",
            instructions: "Help.",
            createPrivateWorkspace: true,
            modelSelection: defaultModelSelection,
            runtimeMode: "full-access",
          },
          context: liveFullAccessContext,
        });
        assert.strictEqual(failedCreate.isError, true);
        assert.include(failedCreate.text, "Simulated bot persistence failure");
        assert.deepStrictEqual(yield* workspaces.listPrivateWorkspaceIds, []);

        const failedUpdate = yield* tools.call({
          name: "bot_update",
          args: {
            id: "bot:existing",
            createPrivateWorkspace: true,
          },
          context: liveFullAccessContext,
        });
        assert.strictEqual(failedUpdate.isError, true);
        assert.deepStrictEqual(yield* workspaces.listPrivateWorkspaceIds, []);
      }).pipe(Effect.provide(toolLayer));
    },
  );

  it.effect(
    "S-01: preserves private workspace registration when an existing or concurrent Bot already references the project",
    () => {
      const sharedCustomDir = createTempBotDir("evie-s01-shared-custom-");
      const { toolLayer, defaultModelSelection } = makeBotWorkspaceHarness({
        mode: "both",
        failBotSave: (input) => input.name === "Concurrent Failing Bot B",
      });

      const liveFullAccessContext = {
        source: "provider" as const,
        mutationPolicy: "allow" as const,
        live: true,
        threadId: ThreadId.make("thread-orchestrator"),
        runtimeMode: "full-access" as const,
        interactionMode: "default" as const,
      };

      return Effect.gen(function* () {
        const tools = yield* TaskToolService;
        const workspaces = yield* BotWorkspaceService;

        // Bot A binds a fresh custom directory and persists into `bots`.
        const savedA = yield* tools.call({
          name: "bot_create",
          args: {
            name: "Concurrent Saved Bot A",
            instructions: "Help A.",
            workspaceRoot: sharedCustomDir,
            createPrivateWorkspace: true,
            modelSelection: defaultModelSelection,
            runtimeMode: "full-access",
          },
          context: liveFullAccessContext,
        });
        assert.strictEqual(savedA.isError, false, savedA.text);
        const privateAfterA = yield* workspaces.listPrivateWorkspaceIds;
        assert.strictEqual(privateAfterA.length, 1);
        const sharedProjectId = privateAfterA[0]!;

        // Bot B binds the same custom directory and fails at bots.save; lock-scoped newlyRecordedPrivate is false.
        const failedB = yield* tools.call({
          name: "bot_create",
          args: {
            name: "Concurrent Failing Bot B",
            instructions: "Help B.",
            workspaceRoot: sharedCustomDir,
            createPrivateWorkspace: true,
            modelSelection: defaultModelSelection,
            runtimeMode: "full-access",
          },
          context: liveFullAccessContext,
        });
        assert.strictEqual(failedB.isError, true);
        assert.include(failedB.text, "Simulated bot persistence failure");
        assert.deepStrictEqual(yield* workspaces.listPrivateWorkspaceIds, [sharedProjectId]);

        // Even if an interleaved concurrent fiber directly calls rollbackPrivateWorkspace after Bot A committed,
        // the SQL NOT EXISTS (SELECT 1 FROM bots WHERE project_id = ...) guard refuses to delete Bot A's row.
        yield* workspaces.rollbackPrivateWorkspace(sharedProjectId);
        assert.deepStrictEqual(yield* workspaces.listPrivateWorkspaceIds, [sharedProjectId]);
      }).pipe(Effect.provide(toolLayer));
    },
  );
});
