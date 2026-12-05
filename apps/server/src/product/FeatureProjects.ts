// Adapted from Up.computer (MIT).
import { CommandId, ProjectId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import { ServerConfig } from "../config.ts";
import { ProjectService } from "../project/ProjectService.ts";

/**
 * Project access for product features that keep a project of their own, such
 * as the tasks Inbox. Build it once inside a feature layer, where core
 * services are in context; the returned functions need nothing else.
 */
export const makeFeatureProjects = Effect.gen(function* () {
  const projects = yield* ProjectService;
  const config = yield* ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const crypto = yield* SecureRandom.SecureRandom;
  return {
    /** The T3 home: the server's base data directory. */
    homeDir: config.baseDir,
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
  const config = yield* Effect.serviceOption(ServerConfig);
  const fileSystem = yield* FileSystem.FileSystem;
  const crypto = yield* SecureRandom.SecureRandom;
  if (Option.isNone(projects) || Option.isNone(config)) {
    return Option.none<FeatureProjects>();
  }
  const projectService = projects.value;
  const serverConfig = config.value;
  return Option.some<FeatureProjects>({
    homeDir: serverConfig.baseDir,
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
