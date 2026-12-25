import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  BotWorkspaceCreateInput,
  type BotWorkspaceResult,
  TaskError,
} from "@t3tools/tasks-contracts/v1";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import {
  makeOptionalFeatureProjectReader,
  makeOptionalFeatureProjects,
} from "../../../../apps/server/src/extensionApi.ts";

export const BOT_WORKSPACES_FOLDER = "bot-workspaces";

const decodeCreateInput = Schema.decodeUnknownEffect(BotWorkspaceCreateInput);

/**
 * Turns a bot display name into a readable, filesystem-safe directory name.
 * Keeps CJK and Unicode letters so users inspecting `~/.evie/bot-workspaces` recognize each bot.
 */
export function sanitizeBotWorkspaceSlug(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\0-\x1f/\\:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 48)
    .replace(/^[.-]+|[.-]+$/g, "");
  return cleaned.length > 0 ? cleaned : "bot-workspace";
}

export interface BotWorkspaceServiceShape {
  /**
   * Creates `<evieHome>/bot-workspaces/<slug>` or binds `workspaceRoot`. Newly created folders
   * are marked private (hidden from the left sidebar); pre-existing sidebar projects stay public.
   */
  readonly createWorkspace: (
    input: BotWorkspaceCreateInput,
  ) => Effect.Effect<BotWorkspaceResult, TaskError>;
  /**
   * Atomically creates or binds the workspace under the service semaphore and reports whether
   * `bot_private_workspaces` was newly inserted by this call, eliminating lock-external TOCTOU.
   */
  readonly provisionWorkspace: (
    input: BotWorkspaceCreateInput,
  ) => Effect.Effect<
    { readonly workspace: BotWorkspaceResult; readonly newlyRecordedPrivate: boolean },
    TaskError
  >;
  /**
   * Resolves a project's workspace metadata and current private-workspace visibility across either
   * `ProjectStoreV2` or `ProjectService` via `makeOptionalFeatureProjectReader`.
   */
  readonly getWorkspace: (
    projectId: ProjectId,
  ) => Effect.Effect<Option.Option<BotWorkspaceResult>, TaskError>;
  /**
   * Removes a `bot_private_workspaces` record created during a composite operation whose follow-up
   * persistence failed, preventing orphaned private-workspace rows.
   */
  readonly rollbackPrivateWorkspace: (projectId: ProjectId) => Effect.Effect<void, TaskError>;
  /** All project IDs registered as Bot-private workspaces. */
  readonly listPrivateWorkspaceIds: Effect.Effect<ReadonlyArray<ProjectId>, TaskError>;
}

export class BotWorkspaceService extends Context.Service<
  BotWorkspaceService,
  BotWorkspaceServiceShape
>()("@t3tools/tasks-server/bots/BotWorkspaceService") {}

const asWorkspaceError = (cause: unknown) =>
  cause instanceof TaskError
    ? cause
    : Schema.isSchemaError(cause)
      ? new TaskError({ message: "Workspace name or folder path isn't valid.", cause })
      : new TaskError({ message: "Evie couldn't create or bind the bot workspace.", cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const featureProjectsOpt = yield* makeOptionalFeatureProjects;
  const projectReaderOpt = yield* makeOptionalFeatureProjectReader;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* SecureRandom.SecureRandom;
  const lock = yield* Semaphore.make(1);

  const isInsideRoot = (workspacesRoot: string, candidate: string) => {
    const rel = path.relative(workspacesRoot, path.resolve(candidate));
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  };

  const pickFreshManagedDir = Effect.fn("BotWorkspaceService.pickFreshManagedDir")(function* (
    workspacesRoot: string,
    name: string,
  ) {
    yield* fileSystem.makeDirectory(workspacesRoot, { recursive: true });
    const baseSlug = sanitizeBotWorkspaceSlug(name);
    for (let attempt = 1; attempt <= 20; attempt++) {
      const slug = attempt === 1 ? baseSlug : `${baseSlug}-${attempt}`;
      const candidate = path.resolve(workspacesRoot, slug);
      if (!isInsideRoot(workspacesRoot, candidate)) continue;
      const exists = yield* fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false));
      if (!exists) return candidate;
    }
    const suffix = (yield* crypto.uuidV4()).slice(0, 8);
    return path.resolve(workspacesRoot, `${baseSlug}-${suffix}`);
  });

  const isRecordedPrivate = Effect.fn("BotWorkspaceService.isRecordedPrivate")(function* (
    projectId: ProjectId,
  ) {
    const rows = yield* sql<{ readonly projectId: string }>`
      SELECT project_id AS "projectId" FROM bot_private_workspaces WHERE project_id = ${projectId}
    `;
    return rows.length > 0;
  });

  const recordPrivate = Effect.fn("BotWorkspaceService.recordPrivate")(function* (
    projectId: ProjectId,
    workspaceRoot: string,
  ) {
    const createdAt = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      INSERT OR IGNORE INTO bot_private_workspaces (project_id, workspace_root, created_at)
      VALUES (${projectId}, ${workspaceRoot}, ${createdAt})
    `;
  });

  const provisionWorkspace: BotWorkspaceServiceShape["provisionWorkspace"] = Effect.fn(
    "BotWorkspaceService.provisionWorkspace",
  )(
    function* (raw) {
      if (Option.isNone(featureProjectsOpt)) {
        return yield* new TaskError({
          message: "Bot workspace creation is unavailable in this server environment.",
        });
      }
      const projects = featureProjectsOpt.value;
      const workspacesRoot = path.resolve(projects.homeDir, BOT_WORKSPACES_FOLDER);
      const input = yield* decodeCreateInput(raw);
      const targetRoot =
        input.workspaceRoot !== undefined
          ? path.resolve(input.workspaceRoot)
          : yield* pickFreshManagedDir(workspacesRoot, input.name);
      const { project, created } = yield* projects.ensureProjectForWorkspaceRootWithStatus({
        title: input.name,
        workspaceRoot: targetRoot,
      });
      const alreadyPrivate = yield* isRecordedPrivate(project.id);
      const shouldBePrivate =
        created || alreadyPrivate || isInsideRoot(workspacesRoot, project.workspaceRoot);
      const newlyRecordedPrivate = !alreadyPrivate && shouldBePrivate;
      if (shouldBePrivate) {
        yield* recordPrivate(project.id, project.workspaceRoot);
      }
      return {
        workspace: {
          projectId: project.id,
          title: project.title,
          workspaceRoot: project.workspaceRoot,
          privateWorkspace: shouldBePrivate,
        } satisfies BotWorkspaceResult,
        newlyRecordedPrivate,
      };
    },
    lock.withPermits(1),
    Effect.mapError(asWorkspaceError),
  );

  const createWorkspace: BotWorkspaceServiceShape["createWorkspace"] = (raw) =>
    provisionWorkspace(raw).pipe(Effect.map((result) => result.workspace));

  const getWorkspace: BotWorkspaceServiceShape["getWorkspace"] = Effect.fn(
    "BotWorkspaceService.getWorkspace",
  )(function* (projectId) {
    if (Option.isNone(projectReaderOpt)) {
      return yield* new TaskError({
        message: "Bot workspace lookup is unavailable in this server environment.",
      });
    }
    const project = yield* projectReaderOpt.value.findProjectById(projectId);
    if (Option.isNone(project)) {
      return Option.none<BotWorkspaceResult>();
    }
    const privateWorkspace = yield* isRecordedPrivate(project.value.id);
    return Option.some({
      projectId: project.value.id,
      title: project.value.title,
      workspaceRoot: project.value.workspaceRoot,
      privateWorkspace,
    } satisfies BotWorkspaceResult);
  }, Effect.mapError(asWorkspaceError));

  const rollbackPrivateWorkspace: BotWorkspaceServiceShape["rollbackPrivateWorkspace"] = Effect.fn(
    "BotWorkspaceService.rollbackPrivateWorkspace",
  )(
    function* (projectId) {
      yield* sql`
        DELETE FROM bot_private_workspaces
        WHERE project_id = ${projectId}
          AND NOT EXISTS (SELECT 1 FROM bots WHERE project_id = ${projectId})
      `;
    },
    lock.withPermits(1),
    Effect.mapError(asWorkspaceError),
  );

  const listPrivateWorkspaceIds: BotWorkspaceServiceShape["listPrivateWorkspaceIds"] = sql<{
    readonly projectId: string;
  }>`SELECT project_id AS "projectId" FROM bot_private_workspaces ORDER BY created_at ASC`.pipe(
    Effect.map((rows) => rows.map((row) => ProjectId.make(row.projectId))),
    Effect.mapError(asWorkspaceError),
  );

  return {
    createWorkspace,
    provisionWorkspace,
    getWorkspace,
    rollbackPrivateWorkspace,
    listPrivateWorkspaceIds,
  } satisfies BotWorkspaceServiceShape;
});

export const BotWorkspaceServiceLive = Layer.effect(BotWorkspaceService, make);
