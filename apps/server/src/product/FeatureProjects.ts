// Adapted from Up.computer (MIT).
import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import { ServerConfig } from "../config.ts";
import { ProjectStoreV2, type ProjectStoreV2Error } from "../orchestration-v2/ProjectStore.ts";
import { ProjectService, type ProjectOperationError } from "../project/ProjectService.ts";

export interface FeatureProjectSummary {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
}

export type FeatureProjectLookupError = ProjectOperationError | ProjectStoreV2Error;

export interface FeatureProjectReader {
  readonly findProjectById: (
    projectId: ProjectId,
  ) => Effect.Effect<Option.Option<FeatureProjectSummary>, FeatureProjectLookupError>;
}

const buildFindProjectById = (
  storeOpt: Option.Option<ProjectStoreV2["Service"]>,
  serviceOpt: Option.Option<ProjectService["Service"]>,
): FeatureProjectReader["findProjectById"] | null => {
  const store = Option.getOrUndefined(storeOpt);
  const service = Option.getOrUndefined(serviceOpt);
  const canReadStore =
    store !== undefined &&
    (typeof store.getShell === "function" || typeof store.get === "function");
  const canReadService =
    service !== undefined &&
    (typeof service.getShell === "function" || typeof service.getById === "function");

  if (!canReadStore && !canReadService) {
    return null;
  }

  return Effect.fn("FeatureProjects.findProjectById")(function* (projectId: ProjectId) {
    if (canReadStore && store !== undefined) {
      if (typeof store.getShell === "function") {
        const shell = yield* store.getShell(projectId);
        if (Option.isSome(shell)) {
          return Option.some({
            id: shell.value.id,
            title: shell.value.title,
            workspaceRoot: shell.value.workspaceRoot,
          });
        }
      } else if (typeof store.get === "function") {
        const row = yield* store.get(projectId);
        if (Option.isSome(row)) {
          return Option.some({
            id: row.value.projectId,
            title: row.value.title,
            workspaceRoot: row.value.workspaceRoot,
          });
        }
      }
    }
    if (canReadService && service !== undefined) {
      if (typeof service.getShell === "function") {
        const shell = yield* service.getShell(projectId);
        if (Option.isSome(shell)) {
          return Option.some({
            id: shell.value.id,
            title: shell.value.title,
            workspaceRoot: shell.value.workspaceRoot,
          });
        }
      } else if (typeof service.getById === "function") {
        const project = yield* service.getById(projectId);
        if (Option.isSome(project)) {
          return Option.some({
            id: project.value.id,
            title: project.value.title,
            workspaceRoot: project.value.workspaceRoot,
          });
        }
      }
    }
    return Option.none<FeatureProjectSummary>();
  });
};

/**
 * Unified read-only project lookup port across `ProjectStoreV2` and `ProjectService` so product
 * features never split-brain when mounted in lightweight harnesses that provide only one layer.
 */
export const makeOptionalFeatureProjectReader = Effect.gen(function* () {
  const storeOpt = yield* Effect.serviceOption(ProjectStoreV2);
  const serviceOpt = yield* Effect.serviceOption(ProjectService);
  const findProjectById = buildFindProjectById(storeOpt, serviceOpt);
  return findProjectById === null
    ? Option.none<FeatureProjectReader>()
    : Option.some<FeatureProjectReader>({ findProjectById });
});

/**
 * Project access for product features that keep a project of their own, such
 * as the tasks Inbox. Build it once inside a feature layer, where core
 * services are in context; the returned functions need nothing else.
 */
export const makeFeatureProjects = Effect.gen(function* () {
  const projects = yield* ProjectService;
  const storeOpt = yield* Effect.serviceOption(ProjectStoreV2);
  const config = yield* ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const crypto = yield* SecureRandom.SecureRandom;
  const findProjectById =
    buildFindProjectById(storeOpt, Option.some(projects)) ??
    Effect.fn("FeatureProjects.findProjectById")(() =>
      Effect.succeed(Option.none<FeatureProjectSummary>()),
    );
  return {
    /** The T3 home: the server's base data directory. */
    homeDir: config.baseDir,
    findProjectById,
    /**
     * The active project rooted at `workspaceRoot`, or a new one with this
     * title. The folder is created when missing.
     */
    ensureProjectForWorkspaceRoot: Effect.fn("FeatureProjects.ensureProjectForWorkspaceRoot")(
      function* (input: { readonly title: string; readonly workspaceRoot: string }) {
        yield* fileSystem.makeDirectory(input.workspaceRoot, { recursive: true });
        const { project } = yield* projects.bootstrap({
          commandId: CommandId.make(yield* crypto.uuidV4()),
          projectId: ProjectId.make(yield* crypto.uuidV4()),
          title: input.title,
          workspaceRoot: input.workspaceRoot,
        });
        return project;
      },
    ),
    /**
     * Same as `ensureProjectForWorkspaceRoot`, also returning whether a new project was created
     * so callers (such as Bot private workspaces) avoid hiding pre-existing sidebar projects.
     */
    ensureProjectForWorkspaceRootWithStatus: Effect.fn(
      "FeatureProjects.ensureProjectForWorkspaceRootWithStatus",
    )(function* (input: { readonly title: string; readonly workspaceRoot: string }) {
      yield* fileSystem.makeDirectory(input.workspaceRoot, { recursive: true });
      return yield* projects.bootstrap({
        commandId: CommandId.make(yield* crypto.uuidV4()),
        projectId: ProjectId.make(yield* crypto.uuidV4()),
        title: input.title,
        workspaceRoot: input.workspaceRoot,
      });
    }),
    /** Points a project at `workspaceRoot`, creating the folder; its id, threads and tasks stay. */
    moveProject: Effect.fn("FeatureProjects.moveProject")(function* (input: {
      readonly projectId: ProjectId;
      readonly workspaceRoot: string;
    }) {
      yield* fileSystem.makeDirectory(input.workspaceRoot, { recursive: true });
      return yield* projects.update({
        commandId: CommandId.make(yield* crypto.uuidV4()),
        projectId: input.projectId,
        workspaceRoot: input.workspaceRoot,
      });
    }),
  };
});

export type FeatureProjects = Effect.Success<typeof makeFeatureProjects>;

/**
 * Optional variant for features whose layers also mount in minimal unit harnesses that omit
 * `ProjectService` or `ServerConfig`. On the live server both are always present.
 */
export const makeOptionalFeatureProjects = Effect.gen(function* () {
  const projects = yield* Effect.serviceOption(ProjectService);
  const storeOpt = yield* Effect.serviceOption(ProjectStoreV2);
  const config = yield* Effect.serviceOption(ServerConfig);
  const fileSystem = yield* FileSystem.FileSystem;
  const crypto = yield* SecureRandom.SecureRandom;
  if (Option.isNone(projects) || Option.isNone(config)) {
    return Option.none<FeatureProjects>();
  }
  const projectService = projects.value;
  const serverConfig = config.value;
  const findProjectById =
    buildFindProjectById(storeOpt, Option.some(projectService)) ??
    Effect.fn("FeatureProjects.findProjectById")(() =>
      Effect.succeed(Option.none<FeatureProjectSummary>()),
    );
  return Option.some<FeatureProjects>({
    homeDir: serverConfig.baseDir,
    findProjectById,
    ensureProjectForWorkspaceRoot: Effect.fn("FeatureProjects.ensureProjectForWorkspaceRoot")(
      function* (input: { readonly title: string; readonly workspaceRoot: string }) {
        yield* fileSystem.makeDirectory(input.workspaceRoot, { recursive: true });
        const { project } = yield* projectService.bootstrap({
          commandId: CommandId.make(yield* crypto.uuidV4()),
          projectId: ProjectId.make(yield* crypto.uuidV4()),
          title: input.title,
          workspaceRoot: input.workspaceRoot,
        });
        return project;
      },
    ),
    ensureProjectForWorkspaceRootWithStatus: Effect.fn(
      "FeatureProjects.ensureProjectForWorkspaceRootWithStatus",
    )(function* (input: { readonly title: string; readonly workspaceRoot: string }) {
      yield* fileSystem.makeDirectory(input.workspaceRoot, { recursive: true });
      return yield* projectService.bootstrap({
        commandId: CommandId.make(yield* crypto.uuidV4()),
        projectId: ProjectId.make(yield* crypto.uuidV4()),
        title: input.title,
        workspaceRoot: input.workspaceRoot,
      });
    }),
    moveProject: Effect.fn("FeatureProjects.moveProject")(function* (input: {
      readonly projectId: ProjectId;
      readonly workspaceRoot: string;
    }) {
      yield* fileSystem.makeDirectory(input.workspaceRoot, { recursive: true });
      return yield* projectService.update({
        commandId: CommandId.make(yield* crypto.uuidV4()),
        projectId: input.projectId,
        workspaceRoot: input.workspaceRoot,
      });
    }),
  });
});
