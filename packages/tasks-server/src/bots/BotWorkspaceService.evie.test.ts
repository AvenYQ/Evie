import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, describe, expect } from "vite-plus/test";

import { ServerConfig } from "../../../../apps/server/src/config.ts";
import { runExperimentalFeatureMigrations } from "../../../../apps/server/src/extensionApi.ts";
import { ProjectService } from "../../../../apps/server/src/project/ProjectService.ts";
import { TASK_MIGRATION_CONTRIBUTION } from "../persistence/migrations/index.ts";
import {
  BOT_WORKSPACES_FOLDER,
  BotWorkspaceService,
  BotWorkspaceServiceLive,
  sanitizeBotWorkspaceSlug,
} from "./BotWorkspaceService.ts";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});

interface FakeProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
}

function makeHarness(seedProjects: ReadonlyArray<FakeProject> = []) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-bot-workspaces-"));
  directories.push(home);
  const projects: FakeProject[] = [...seedProjects];

  const core = Layer.mergeAll(
    Layer.succeed(ServerConfig, { baseDir: home } as never),
    Layer.succeed(ProjectService, {
      bootstrap: (input: { projectId: ProjectId; title: string; workspaceRoot: string }) =>
        Effect.sync(() => {
          const existing = projects.find(
            (project) => project.workspaceRoot === input.workspaceRoot,
          );
          if (existing) return { project: existing, created: false };
          const project: FakeProject = {
            id: input.projectId,
            title: input.title,
            workspaceRoot: input.workspaceRoot,
          };
          projects.push(project);
          return { project, created: true };
        }),
    } as never),
  );

  const database = Layer.effectDiscard(
    runExperimentalFeatureMigrations([TASK_MIGRATION_CONTRIBUTION]),
  ).pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })));

  const layer = BotWorkspaceServiceLive.pipe(
    Layer.provideMerge(Layer.mergeAll(database, core, NodeServices.layer, NodeCrypto.layer)),
  );

  return { home, projects, layer };
}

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
    const { home, layer } = makeHarness();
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
    const existingDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-public-project-"));
    const customBotDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-custom-bot-dir-"));
    directories.push(existingDir, customBotDir);

    const existingProjectId = ProjectId.make("proj-existing-sidebar");
    const { layer } = makeHarness([
      {
        id: existingProjectId,
        title: "汽车开关工程",
        workspaceRoot: NodePath.resolve(existingDir),
      },
    ]);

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
