import type { AuthClientMetadata } from "@t3tools/contracts/auth";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type {
  OrchestrationV2Command,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { EVIE_PRODUCT_NAME } from "@t3tools/shared/evieIdentity";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";

import type {
  OrchestratorCommandRejectedError,
  OrchestratorV2DispatchResult,
} from "../orchestration-v2/Orchestrator.ts";

export const BOT_ROOM_MIRROR_THREAD_PREFIX = "bot-room-mirror:";
export const BOT_ROOM_MIRROR_WORKSPACE_DIR_NAME = "_bot-rooms";
export const MOBILE_SHELL_VIEW_VERSION = "evie-mobile-v1";

const MOBILE_SHELL_EVENT_LOG_SUFFIX = `:${MOBILE_SHELL_VIEW_VERSION}`;
const MOBILE_SHELL_VIEW_MISMATCH_ID = "__evie_mobile_shell_view_mismatch__";

const registeredMirrorProjectIds = new Set<string>();

function normalizeWorkspaceRoot(value: string): string {
  const slashes = value.trim().replaceAll("\\", "/").replace(/\/+$/g, "");
  return slashes.length === 0 ? "/" : slashes;
}

export function botRoomMirrorThreadId(roomId: string): ThreadId {
  return `${BOT_ROOM_MIRROR_THREAD_PREFIX}${roomId}` as ThreadId;
}

export function parseBotRoomIdFromMirrorThreadId(threadId: string): string | null {
  if (!threadId.startsWith(BOT_ROOM_MIRROR_THREAD_PREFIX)) return null;
  const roomId = threadId.slice(BOT_ROOM_MIRROR_THREAD_PREFIX.length).trim();
  return roomId.length > 0 ? roomId : null;
}

export function isMobileMirrorThreadId(threadId: string): boolean {
  return parseBotRoomIdFromMirrorThreadId(threadId) !== null;
}

export function isMobileMirrorProjectPath(workspaceRoot: string): boolean {
  const normalized = normalizeWorkspaceRoot(workspaceRoot);
  return (
    normalized.endsWith(`/bot-workspaces/${BOT_ROOM_MIRROR_WORKSPACE_DIR_NAME}`) ||
    normalized === `bot-workspaces/${BOT_ROOM_MIRROR_WORKSPACE_DIR_NAME}`
  );
}

export function markMobileMirrorProjectId(projectId: ProjectId): void {
  registeredMirrorProjectIds.add(projectId);
}

export function registerMobileMirrorProjectId(projectId: ProjectId) {
  return Effect.acquireRelease(
    Effect.sync(() => {
      registeredMirrorProjectIds.add(projectId);
    }),
    () =>
      Effect.sync(() => {
        registeredMirrorProjectIds.delete(projectId);
      }),
  );
}

export function isMobileMirrorProject(project: {
  readonly id: string;
  readonly workspaceRoot: string;
}): boolean {
  return (
    registeredMirrorProjectIds.has(project.id) || isMobileMirrorProjectPath(project.workspaceRoot)
  );
}

export interface MobileClientIdentityInput {
  readonly session?: {
    readonly subject?: string | undefined;
    readonly client?: AuthClientMetadata | undefined;
  };
  readonly surface?: string | undefined;
  readonly userAgent?: string | undefined;
}

/**
 * Distinguishes native official T3 Code mobile/tablet apps from Evie Desktop and Evie Web
 * (including Evie Web opened in iOS/Android mobile browsers).
 */
export function isOfficialMobileAppClient(input: MobileClientIdentityInput): boolean {
  if (input.surface === "mobile") return true;
  if (input.surface === "desktop" || input.surface === "web") return false;
  if (input.session?.subject === "desktop-bootstrap") return false;

  const client = input.session?.client;
  const label = client?.label?.trim() ?? "";
  if (label.length > 0 && label.toLowerCase().startsWith(EVIE_PRODUCT_NAME.toLowerCase())) {
    return false;
  }
  if (client?.browser !== undefined) {
    return false;
  }
  if (client?.deviceType === "mobile" || client?.deviceType === "tablet") {
    return true;
  }
  if (
    label.toLowerCase().startsWith("t3 code") &&
    (client?.os === "iOS" || client?.os === "Android")
  ) {
    return true;
  }
  if (
    label.length === 0 &&
    (client === undefined || client.deviceType === "unknown") &&
    typeof input.userAgent === "string" &&
    /t3\s*code/i.test(input.userAgent) &&
    !/electron|safari|chrome|firefox|mozilla/i.test(input.userAgent)
  ) {
    return true;
  }
  return false;
}

export function shouldIncludeThreadForClient(
  thread: { readonly id: string; readonly sidebarHidden?: boolean | undefined },
  isMobile: boolean,
): boolean {
  if (isMobileMirrorThreadId(thread.id)) {
    return isMobile;
  }
  if (thread.sidebarHidden === true) {
    return !isMobile;
  }
  return true;
}

export function shouldIncludeProjectForClient(
  project: { readonly id: string; readonly workspaceRoot: string },
  isMobile: boolean,
): boolean {
  if (!isMobile && isMobileMirrorProject(project)) {
    return false;
  }
  return true;
}

export function shellEventLogIdForClient(rawEventLogId: string, isMobile: boolean): string {
  return isMobile ? `${rawEventLogId}${MOBILE_SHELL_EVENT_LOG_SUFFIX}` : rawEventLogId;
}

export function unwrapClientShellEventLogId(
  clientEventLogId: string | undefined,
  isMobile: boolean,
): string | undefined {
  if (!isMobile) return clientEventLogId;
  if (clientEventLogId === undefined) return undefined;
  if (!clientEventLogId.endsWith(MOBILE_SHELL_EVENT_LOG_SUFFIX)) {
    // Forces one clean full snapshot so pre-filter mobile caches drop hidden background threads.
    return MOBILE_SHELL_VIEW_MISMATCH_ID;
  }
  return clientEventLogId.slice(0, -MOBILE_SHELL_EVENT_LOG_SUFFIX.length);
}

/**
 * Queries active thread IDs that must be excluded from this client's shell snapshot so both
 * thread rows and `olderSettled` counts stay exact without modifying upstream SQL indexes.
 */
export const listExcludedActiveThreadIdsForClient = Effect.fn(
  "MobileClientView.listExcludedActiveThreadIdsForClient",
)(function* (sql: SqlClient.SqlClient, isMobile: boolean) {
  const rows = yield* (
    isMobile
      ? sql<{ readonly thread_id: string }>`
          SELECT thread_id
          FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL
            AND archived_at IS NULL
            AND json_extract(payload_json, '$.sidebarHidden') = 1
            AND thread_id NOT LIKE ${`${BOT_ROOM_MIRROR_THREAD_PREFIX}%`}
        `
      : sql<{ readonly thread_id: string }>`
          SELECT thread_id
          FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL
            AND archived_at IS NULL
            AND thread_id LIKE ${`${BOT_ROOM_MIRROR_THREAD_PREFIX}%`}
        `
  ).pipe(
    NodeSqliteClient.readOnly,
    Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly thread_id: string }>),
  );
  return new Set(rows.map((row) => row.thread_id as ThreadId));
});

function sanitizeThreadForMobile(
  thread: OrchestrationV2ThreadShell,
  isMobile: boolean,
): OrchestrationV2ThreadShell {
  if (!isMobile || thread.sidebarHidden !== true) return thread;
  const { sidebarHidden: _, ...rest } = thread;
  return rest;
}

export function filterProjectsForClient(
  projects: ReadonlyArray<OrchestrationProjectShell>,
  isMobile: boolean,
): ReadonlyArray<OrchestrationProjectShell> {
  return projects.filter((project) => shouldIncludeProjectForClient(project, isMobile));
}

export function filterThreadsForClient(
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  isMobile: boolean,
): ReadonlyArray<OrchestrationV2ThreadShell> {
  return threads
    .filter((thread) => shouldIncludeThreadForClient(thread, isMobile))
    .map((thread) => sanitizeThreadForMobile(thread, isMobile));
}

export function filterShellSnapshotForClient(
  snapshot: OrchestrationV2ShellSnapshot,
  isMobile: boolean,
): OrchestrationV2ShellSnapshot {
  return {
    ...snapshot,
    ...(snapshot.eventLogId === undefined
      ? {}
      : { eventLogId: shellEventLogIdForClient(snapshot.eventLogId, isMobile) }),
    projects: filterProjectsForClient(snapshot.projects, isMobile),
    threads: filterThreadsForClient(snapshot.threads, isMobile),
    archivedThreads: filterThreadsForClient(snapshot.archivedThreads, isMobile),
  };
}

export function filterShellStreamItemForClient<T extends OrchestrationV2ShellStreamItem>(
  item: T,
  isMobile: boolean,
): T | null {
  switch (item.kind) {
    case "snapshot":
      return {
        ...item,
        snapshot: filterShellSnapshotForClient(item.snapshot, isMobile),
      };
    case "project.updated":
      return shouldIncludeProjectForClient(item.project, isMobile) ? item : null;
    case "project.removed":
      return !isMobile && registeredMirrorProjectIds.has(item.projectId) ? null : item;
    case "thread.updated":
      return shouldIncludeThreadForClient(item.thread, isMobile)
        ? ({ ...item, thread: sanitizeThreadForMobile(item.thread, isMobile) } as T)
        : null;
    case "thread.removed":
      return !isMobile && isMobileMirrorThreadId(item.threadId) ? null : item;
    default:
      return item;
  }
}

export function filterOlderSettledListingForClient<
  TCount extends { readonly projectId: ProjectId; readonly count: number },
>(
  listed: {
    readonly threadIds: ReadonlyArray<ThreadId>;
    readonly counts: ReadonlyArray<TCount>;
  },
  excludedThreadIds: ReadonlySet<ThreadId>,
  excludedCountByProject: ReadonlyMap<ProjectId, number>,
): {
  readonly threadIds: ReadonlyArray<ThreadId>;
  readonly counts: ReadonlyArray<TCount>;
} {
  if (excludedThreadIds.size === 0 && excludedCountByProject.size === 0) {
    return listed;
  }
  const threadIds = listed.threadIds.filter((threadId) => !excludedThreadIds.has(threadId));
  const counts = listed.counts
    .map((entry) => {
      const hidden = excludedCountByProject.get(entry.projectId) ?? 0;
      const next = Math.max(0, entry.count - hidden);
      return next === entry.count ? entry : { ...entry, count: next };
    })
    .filter((entry) => entry.count > 0);
  return { threadIds, counts };
}

export const listExcludedSettledCountsForClient = Effect.fn(
  "MobileClientView.listExcludedSettledCountsForClient",
)(function* (sql: SqlClient.SqlClient, isMobile: boolean) {
  const rows = yield* (
    isMobile
      ? sql<{ readonly thread_id: string; readonly project_id: string }>`
          SELECT thread_id, project_id
          FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL
            AND archived_at IS NULL
            AND json_extract(payload_json, '$.sidebarHidden') = 1
            AND thread_id NOT LIKE ${`${BOT_ROOM_MIRROR_THREAD_PREFIX}%`}
            AND (
              json_extract(payload_json, '$.settledOverride') = 'settled'
              OR (
                json_extract(payload_json, '$.settledOverride') IS NULL
                AND json_extract(payload_json, '$.settledAt') IS NOT NULL
              )
            )
        `
      : sql<{ readonly thread_id: string; readonly project_id: string }>`
          SELECT thread_id, project_id
          FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL
            AND archived_at IS NULL
            AND thread_id LIKE ${`${BOT_ROOM_MIRROR_THREAD_PREFIX}%`}
            AND (
              json_extract(payload_json, '$.settledOverride') = 'settled'
              OR (
                json_extract(payload_json, '$.settledOverride') IS NULL
                AND json_extract(payload_json, '$.settledAt') IS NOT NULL
              )
            )
        `
  ).pipe(
    NodeSqliteClient.readOnly,
    Effect.orElseSucceed(
      () => [] as ReadonlyArray<{ readonly thread_id: string; readonly project_id: string }>,
    ),
  );
  const threadIds = new Set<ThreadId>();
  const countsByProject = new Map<ProjectId, number>();
  for (const row of rows) {
    threadIds.add(row.thread_id as ThreadId);
    const projectId = row.project_id as ProjectId;
    countsByProject.set(projectId, (countsByProject.get(projectId) ?? 0) + 1);
  }
  return { threadIds, countsByProject };
});

export class MobileClientViewContext extends Context.Service<
  MobileClientViewContext,
  { readonly isOfficialMobileApp: boolean }
>()("t3/product/MobileClientView/MobileClientViewContext") {}

export const isCurrentClientOfficialMobileApp = Effect.serviceOption(MobileClientViewContext).pipe(
  Effect.map((opt) => (Option.isSome(opt) ? opt.value.isOfficialMobileApp : false)),
);

export function filterSearchThreadsResultForClient<
  TMatch extends { readonly threadId: ThreadId },
  TResult extends {
    readonly matches: ReadonlyArray<TMatch>;
    readonly threads?: ReadonlyArray<OrchestrationV2ThreadShell>;
  },
>(result: TResult, excludedThreadIds: ReadonlySet<ThreadId>, isMobile: boolean): TResult {
  const matches =
    excludedThreadIds.size === 0
      ? result.matches
      : result.matches.filter((match) => !excludedThreadIds.has(match.threadId));
  return {
    ...result,
    matches,
    ...(result.threads === undefined
      ? {}
      : { threads: filterThreadsForClient(result.threads, isMobile) }),
  };
}

export type ThreadCommandInterceptor = (
  command: OrchestrationV2Command,
) => Effect.Effect<Option.Option<OrchestratorV2DispatchResult>, OrchestratorCommandRejectedError>;

const commandInterceptors = new Set<ThreadCommandInterceptor>();

export function registerThreadCommandInterceptor(interceptor: ThreadCommandInterceptor) {
  return Effect.acquireRelease(
    Effect.sync(() => {
      commandInterceptors.add(interceptor);
    }),
    () =>
      Effect.sync(() => {
        commandInterceptors.delete(interceptor);
      }),
  );
}

export const interceptRegisteredThreadCommand = Effect.fn(
  "MobileClientView.interceptRegisteredThreadCommand",
)(function* (
  command: OrchestrationV2Command,
): Effect.fn.Return<Option.Option<OrchestratorV2DispatchResult>, OrchestratorCommandRejectedError> {
  for (const interceptor of commandInterceptors) {
    const handled = yield* interceptor(command);
    if (Option.isSome(handled)) {
      return handled;
    }
  }
  return Option.none();
});
