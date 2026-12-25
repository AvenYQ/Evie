import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { TaskAgentId, TaskError, type Bot, type BotWriteInput } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach } from "vite-plus/test";

import { ServerConfig } from "../../../../apps/server/src/config.ts";
import {
  ProjectStoreV2,
  runExperimentalFeatureMigrations,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { ProjectService } from "../../../../apps/server/src/project/ProjectService.ts";
import { TaskAgentService } from "../agents/TaskAgentService.ts";
import { TaskToolContextResolver } from "../context/TaskToolContextResolver.ts";
import { TASK_MIGRATION_CONTRIBUTION } from "../persistence/migrations/index.ts";
import { TaskPromptSettingsStore } from "../persistence/TaskPromptSettingsStore.ts";
import { TaskRepositoryLive } from "../persistence/TaskRepositoryLive.ts";
import { TaskToolServiceLive } from "../tools/TaskToolService.ts";
import { BotService } from "./BotService.ts";
import { BotWorkspaceServiceLive } from "./BotWorkspaceService.ts";

const managedDirectories: string[] = [];

afterEach(() => {
  for (const directory of managedDirectories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});

export interface FakeBotProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
}

export type BotProjectWiringMode = "project-service" | "project-store" | "both" | "none";

export function createTempBotDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  managedDirectories.push(dir);
  return dir;
}

const toShell = (project: FakeBotProject): OrchestrationProjectShell =>
  ({
    id: project.id,
    title: project.title,
    hasCustomTitle: true,
    workspaceRoot: project.workspaceRoot,
    repositoryIdentity: null,
    defaultModelSelection: null,
    defaultThreadEnvMode: null,
    autoPull: false,
    faviconPath: null,
    projectIcon: null,
    scripts: [],
    trackedFolders: [],
    pinnedAt: null,
    archivedAt: null,
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
  }) as OrchestrationProjectShell;

export function makeBotWorkspaceHarness(options?: {
  readonly seedProjects?: ReadonlyArray<FakeBotProject>;
  readonly mode?: BotProjectWiringMode;
  readonly failBotSave?: boolean | ((input: BotWriteInput) => boolean);
  readonly seedBots?: ReadonlyArray<Bot>;
}) {
  const home = createTempBotDir("evie-bot-workspaces-");
  const mode = options?.mode ?? "project-service";
  const projects: FakeBotProject[] = [...(options?.seedProjects ?? [])];
  const savedBots: Bot[] = [...(options?.seedBots ?? [])];

  const findById = (projectId: ProjectId) =>
    Effect.sync(() => {
      const found = projects.find((project) => project.id === projectId);
      return found ? Option.some(toShell(found)) : Option.none<OrchestrationProjectShell>();
    });

  const projectServiceLayer = Layer.mergeAll(
    Layer.succeed(ServerConfig, { baseDir: home } as never),
    Layer.succeed(ProjectService, {
      bootstrap: (input: { projectId: ProjectId; title: string; workspaceRoot: string }) =>
        Effect.sync(() => {
          const existing = projects.find(
            (project) => project.workspaceRoot === input.workspaceRoot,
          );
          if (existing) return { project: existing, created: false };
          const project: FakeBotProject = {
            id: input.projectId,
            title: input.title,
            workspaceRoot: input.workspaceRoot,
          };
          projects.push(project);
          return { project, created: true };
        }),
      getShell: findById,
      getById: findById,
    } as never),
  );

  const projectStoreLayer = Layer.succeed(ProjectStoreV2, {
    getShell: findById,
    listShells: () => Effect.sync(() => projects.map(toShell)),
  } as never);

  const core =
    mode === "project-service"
      ? projectServiceLayer
      : mode === "project-store"
        ? projectStoreLayer
        : mode === "both"
          ? Layer.mergeAll(projectServiceLayer, projectStoreLayer)
          : Layer.empty;

  const database = Layer.effectDiscard(
    runExperimentalFeatureMigrations([TASK_MIGRATION_CONTRIBUTION]),
  ).pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })));

  const baseEnv = Layer.mergeAll(database, core, NodeServices.layer, NodeCrypto.layer);
  const layer = BotWorkspaceServiceLive.pipe(Layer.provideMerge(baseEnv));

  const defaultModelSelection = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
  };

  const toolSupport = Layer.mergeAll(
    TaskRepositoryLive,
    BotWorkspaceServiceLive,
    projectStoreLayer,
    Layer.succeed(TaskPromptSettingsStore, {} as never),
    Layer.succeed(TaskAgentService, {
      scheduleAgentChanged: () => Effect.void,
    } as never),
    Layer.succeed(TaskToolContextResolver, {
      resolve: () =>
        Effect.succeed({
          resolvedProject: undefined,
          resolvedModel: { modelSelection: defaultModelSelection },
          warnings: [],
        }),
    } as never),
    Layer.succeed(ThreadManagementService, {
      getThreadShell: (threadId: ThreadId) =>
        Effect.succeed({
          id: threadId,
          runtimeMode: "full-access",
          interactionMode: "default",
        }),
    } as never),
    Layer.effect(
      BotService,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const persistBotRow = Effect.fnUntraced(function* (bot: Bot) {
          yield* sql`
            INSERT OR REPLACE INTO task_agents (
              id, project_id, name, enabled, start_statuses_json, start_tags_json, config_json, created_at, updated_at
            ) VALUES (
              ${bot.agent.id},
              ${bot.projectId},
              ${bot.agent.name},
              1,
              ${JSON.stringify(bot.agent.startStatuses)},
              ${JSON.stringify(bot.agent.startTags)},
              ${JSON.stringify(bot.agent.config)},
              ${bot.agent.createdAt},
              ${bot.agent.updatedAt}
            )
          `;
          yield* sql`
            INSERT OR REPLACE INTO bots (
              agent_id, thread_id, project_id, allowed_projects_json, adopted
            ) VALUES (
              ${bot.agent.id},
              ${bot.threadId},
              ${bot.projectId},
              ${JSON.stringify(bot.allowedProjectIds)},
              0
            )
          `;
        });

        for (const seeded of savedBots) {
          yield* persistBotRow(seeded);
        }

        const shouldFailSave = (input: BotWriteInput): boolean =>
          typeof options?.failBotSave === "function"
            ? options.failBotSave(input)
            : options?.failBotSave === true;

        return {
          list: Effect.sync(() => savedBots),
          removal: (id: TaskAgentId) =>
            Effect.sync(() => {
              const found = savedBots.find((entry) => entry.agent.id === id);
              return found ? { name: found.agent.name, memories: 0 } : null;
            }),
          save: (input: BotWriteInput) =>
            shouldFailSave(input)
              ? Effect.fail(new TaskError({ message: "Simulated bot persistence failure." }))
              : Effect.gen(function* () {
                  const bot: Bot = {
                    agent: {
                      id: input.id,
                      projectId: input.projectId,
                      name: input.name,
                      enabled: true,
                      startStatuses: ["To Do"],
                      startTags: [`bot:${input.id}`],
                      startRunStatuses: [],
                      config: input.config,
                      createdAt: "2026-12-05T00:00:00.000Z",
                      updatedAt: "2026-12-05T00:00:00.000Z",
                      archivedAt: null,
                    },
                    threadId: ThreadId.make(`bot-chat:${input.id}`),
                    projectId: input.projectId,
                    allowedProjectIds: input.allowedProjectIds ?? [input.projectId],
                    appearance: input.appearance ?? {
                      shape: "circle",
                      color: "coral",
                      accessory: "none",
                    },
                    memoryMode: input.memoryMode ?? "evie",
                    chatHasTasks: false,
                    activeTaskRunThreadIds: [],
                  };
                  yield* persistBotRow(bot);
                  const idx = savedBots.findIndex((entry) => entry.agent.id === input.id);
                  if (idx >= 0) savedBots[idx] = bot;
                  else savedBots.push(bot);
                  return bot;
                }),
        } as never;
      }),
    ),
  ).pipe(Layer.provideMerge(baseEnv));

  const toolLayer = TaskToolServiceLive.pipe(Layer.provideMerge(toolSupport));

  return { home, projects, savedBots, layer, toolLayer, defaultModelSelection };
}
