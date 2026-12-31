import type { AuthClientMetadata } from "@t3tools/contracts/auth";
import { ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type {
  OrchestrationV2Command,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts/orchestrationV2";
import { EVIE_HOME_DIRECTORY_NAME, EVIE_PRODUCT_NAME } from "@t3tools/shared/evieIdentity";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";

import type {
  OrchestratorCommandRejectedError,
  OrchestratorV2DispatchResult,
} from "../orchestration-v2/Orchestrator.ts";

export const BOT_ROOM_MIRROR_THREAD_PREFIX = "bot-room-mirror:";
export const BOT_ROOM_MIRROR_WORKSPACE_DIR_NAME = "_bot-rooms";
export const BOT_CHAT_THREAD_PREFIX = "bot-chat:";
export const MOBILE_BOTS_PROJECT_ID = ProjectId.make("evie-mobile:bots");
export const MOBILE_SHELL_VIEW_VERSION = "evie-mobile-v5";

const MOBILE_SHELL_EVENT_LOG_SUFFIX = `:${MOBILE_SHELL_VIEW_VERSION}`;
const MOBILE_SHELL_VIEW_MISMATCH_ID = "__evie_mobile_shell_view_mismatch__";
const MOBILE_BOTS_WORKSPACE_ROOT = "/.evie/mobile-bots";
const MOBILE_BOTS_FALLBACK_ISO = "2026-01-01T00:00:00.000Z";
const MOBILE_BOTS_SORT_OFFSET_MS = 50 * 365 * 24 * 60 * 60 * 1000;
const MOBILE_BOT_ROOMS_SORT_OFFSET_MS = 40 * 365 * 24 * 60 * 60 * 1000;
const MOBILE_BOTS_FALLBACK_SORT_ISO = "2076-01-01T00:00:00.000Z";
const MOBILE_BOT_ROOMS_FALLBACK_SORT_ISO = "2066-01-01T00:00:00.000Z";

function shiftIsoTimestamp(iso: string | undefined, offsetMs: number, fallbackIso: string): string {
  const parsed = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(parsed)) return fallbackIso;
  return DateTime.formatIso(DateTime.makeUnsafe(parsed + offsetMs));
}

function boostMobileBotSortTimestamp(
  thread: Pick<
    OrchestrationV2ThreadShell,
    "latestUserAuthoredMessageAt" | "latestUserMessageAt" | "updatedAt" | "createdAt"
  >,
  offsetMs: number,
): DateTime.Utc {
  const anchor =
    thread.latestUserAuthoredMessageAt ??
    thread.latestUserMessageAt ??
    thread.updatedAt ??
    thread.createdAt;
  return DateTime.makeUnsafe(DateTime.toEpochMillis(anchor) + offsetMs);
}

function isThreadSettledForMobile(
  thread: Pick<OrchestrationV2ThreadShell, "settledOverride" | "settledAt">,
): boolean {
  if (thread.settledOverride === "settled") return true;
  if (thread.settledOverride === "active") return false;
  return thread.settledAt != null;
}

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

export function isPrivateBotWorkspacePath(workspaceRoot: string): boolean {
  const normalized = normalizeWorkspaceRoot(workspaceRoot);
  if (isMobileMirrorProjectPath(normalized)) return false;
  return /(?:^|\/)bot-workspaces\/[^/]+$/.test(normalized);
}

export function isScratchWorkspacePath(
  workspaceRoot: string,
  scratchWorkspaceRoot?: string,
): boolean {
  const normalized = normalizeWorkspaceRoot(workspaceRoot);
  if (scratchWorkspaceRoot !== undefined && scratchWorkspaceRoot.trim().length > 0) {
    if (normalized === normalizeWorkspaceRoot(scratchWorkspaceRoot)) return true;
  }
  return normalized.endsWith(`/${EVIE_HOME_DIRECTORY_NAME}/scratch`);
}

export function isMobileBotsProjectId(projectId: string): boolean {
  return projectId === MOBILE_BOTS_PROJECT_ID;
}

export function isMobileMirrorProjectId(projectId: string): boolean {
  return registeredMirrorProjectIds.has(projectId);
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

export interface MobileViewProjection {
  readonly isMobile: boolean;
  readonly hasBotsTable: boolean;
  readonly environmentLabel?: string | undefined;
  readonly scratchWorkspaceRoot?: string | undefined;
  readonly botChatThreadIds: ReadonlySet<string>;
  readonly privateBotProjectIds: ReadonlySet<string>;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

export const DESKTOP_VIEW_PROJECTION: MobileViewProjection = {
  isMobile: false,
  hasBotsTable: false,
  botChatThreadIds: EMPTY_SET,
  privateBotProjectIds: EMPTY_SET,
};

function toMobileViewProjection(
  viewOrMobile: boolean | MobileViewProjection,
): MobileViewProjection {
  return typeof viewOrMobile === "boolean"
    ? viewOrMobile
      ? { ...DESKTOP_VIEW_PROJECTION, isMobile: true }
      : DESKTOP_VIEW_PROJECTION
    : viewOrMobile;
}

export function isBotChatThreadId(
  threadId: string,
  botChatThreadIdsOrView: ReadonlySet<string> | MobileViewProjection = EMPTY_SET,
): boolean {
  if (botChatThreadIdsOrView instanceof Set) {
    return threadId.startsWith(BOT_CHAT_THREAD_PREFIX) || botChatThreadIdsOrView.has(threadId);
  }
  const view = botChatThreadIdsOrView as MobileViewProjection;
  if (view.hasBotsTable) {
    return view.botChatThreadIds.has(threadId);
  }
  return threadId.startsWith(BOT_CHAT_THREAD_PREFIX) || view.botChatThreadIds.has(threadId);
}

export function isOrphanedBotChatThreadId(threadId: string, view: MobileViewProjection): boolean {
  return (
    view.hasBotsTable &&
    threadId.startsWith(BOT_CHAT_THREAD_PREFIX) &&
    !view.botChatThreadIds.has(threadId)
  );
}

export function isAlwaysActiveMobileThreadId(
  threadId: string,
  botChatThreadIdsOrView: ReadonlySet<string> | MobileViewProjection = EMPTY_SET,
): boolean {
  return isBotChatThreadId(threadId, botChatThreadIdsOrView) || isMobileMirrorThreadId(threadId);
}

const loadLiveBotRegistry = Effect.fn("MobileClientView.loadLiveBotRegistry")(function* (
  sql: SqlClient.SqlClient,
) {
  const tables = yield* sql<{ readonly name: string }>`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table'
      AND name IN ('bots', 'task_agents')
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly name: string }>),
  );
  const tableNames = new Set(tables.map((row) => row.name));
  if (!tableNames.has("bots")) {
    return {
      hasBotsTable: false,
      liveBotThreadIds: new Set<string>(),
    };
  }
  const botRows = yield* (
    tableNames.has("task_agents")
      ? sql<{ readonly thread_id: string }>`
          SELECT b.thread_id
          FROM bots b
          INNER JOIN task_agents a ON a.id = b.agent_id
          WHERE a.archived_at IS NULL
        `
      : sql<{ readonly thread_id: string }>`
          SELECT thread_id FROM bots
        `
  ).pipe(
    NodeSqliteClient.readOnly,
    Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly thread_id: string }>),
  );
  return {
    hasBotsTable: true,
    liveBotThreadIds: new Set(botRows.map((row) => row.thread_id)),
  };
});

export interface LoadMobileViewProjectionOptions {
  readonly environmentLabel?: string | undefined;
  readonly scratchWorkspaceRoot?: string | undefined;
}

/**
 * Loads live (non-deleted, non-archived) Bot 1:1 thread IDs and private Bot workspace IDs for
 * mobile consolidation so only active Bots group cleanly under `Bots`, while deleted Bots'
 * leftover `bot-chat:*` threads stay hidden.
 */
export const loadMobileViewProjection = Effect.fn("MobileClientView.loadMobileViewProjection")(
  function* (
    sql: SqlClient.SqlClient,
    isMobile: boolean,
    optionsOrLabel?: string | LoadMobileViewProjectionOptions,
  ): Effect.fn.Return<MobileViewProjection> {
    if (!isMobile) return DESKTOP_VIEW_PROJECTION;
    const environmentLabel =
      typeof optionsOrLabel === "string" ? optionsOrLabel : optionsOrLabel?.environmentLabel;
    const scratchWorkspaceRoot =
      typeof optionsOrLabel === "string" ? undefined : optionsOrLabel?.scratchWorkspaceRoot;
    const { hasBotsTable, liveBotThreadIds } = yield* loadLiveBotRegistry(sql);
    const privateRows = yield* sql<{ readonly project_id: string }>`
      SELECT project_id FROM bot_private_workspaces
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly project_id: string }>),
    );
    return {
      isMobile: true,
      hasBotsTable,
      ...(environmentLabel ? { environmentLabel } : {}),
      ...(scratchWorkspaceRoot ? { scratchWorkspaceRoot } : {}),
      botChatThreadIds: liveBotThreadIds,
      privateBotProjectIds: new Set(privateRows.map((row) => row.project_id)),
    };
  },
);

export function shouldRefreshMobileViewForStreamItems(
  items: ReadonlyArray<OrchestrationV2ShellStreamItem>,
  view: MobileViewProjection,
): boolean {
  if (!view.isMobile || !view.hasBotsTable) return false;
  return items.some(
    (item) =>
      item.kind === "thread.updated" &&
      item.thread.id.startsWith(BOT_CHAT_THREAD_PREFIX) &&
      !view.botChatThreadIds.has(item.thread.id),
  );
}

export function makeMobileBotsProjectShell(options: {
  readonly environmentLabel?: string | undefined;
  readonly createdAt?: string | undefined;
  readonly updatedAt?: string | undefined;
}): OrchestrationProjectShell {
  const label = options.environmentLabel?.trim();
  const title = label && label.length > 0 ? `Bots · ${label}` : "Bots";
  const createdAt = options.createdAt ?? MOBILE_BOTS_FALLBACK_ISO;
  const updatedAt = options.updatedAt ?? MOBILE_BOTS_FALLBACK_SORT_ISO;
  return {
    id: MOBILE_BOTS_PROJECT_ID,
    title,
    hasCustomTitle: true,
    workspaceRoot: MOBILE_BOTS_WORKSPACE_ROOT,
    repositoryIdentity: null,
    defaultModelSelection: null,
    defaultThreadEnvMode: null,
    autoPull: false,
    faviconPath: null,
    projectIcon: { kind: "emoji", emoji: "🤖" },
    scripts: [],
    trackedFolders: [],
    pinnedAt: createdAt,
    archivedAt: null,
    createdAt,
    updatedAt,
  } as OrchestrationProjectShell;
}

function decorateMobileMirrorProject(
  project: OrchestrationProjectShell,
  environmentLabel?: string,
): OrchestrationProjectShell {
  const label = environmentLabel?.trim();
  const title = label && label.length > 0 ? `Bot 群聊 · ${label}` : "Bot 群聊";
  return {
    ...project,
    title,
    hasCustomTitle: true,
    projectIcon: { kind: "emoji", emoji: "💬" },
    pinnedAt: project.pinnedAt ?? project.createdAt,
    updatedAt: shiftIsoTimestamp(
      project.updatedAt ?? project.createdAt,
      MOBILE_BOT_ROOMS_SORT_OFFSET_MS,
      MOBILE_BOT_ROOMS_FALLBACK_SORT_ISO,
    ),
  };
}

/**
 * Keeps every user-created non-archived project (except built-in Scratch / "No project" and
 * private Bot workspaces) visible in the official mobile app's project-folder list even when
 * it currently has 0 active threads.
 */
function decorateProjectForMobile(
  project: OrchestrationProjectShell,
  view: MobileViewProjection,
): OrchestrationProjectShell {
  if (!view.isMobile) return project;
  if (isMobileMirrorProject(project)) {
    return decorateMobileMirrorProject(project, view.environmentLabel);
  }
  if (
    project.archivedAt == null &&
    project.pinnedAt == null &&
    !isScratchWorkspacePath(project.workspaceRoot, view.scratchWorkspaceRoot) &&
    !isHiddenMobilePrivateBotProject(project, view)
  ) {
    return {
      ...project,
      pinnedAt: project.createdAt,
    };
  }
  return project;
}

export function shouldIncludeThreadForClient(
  thread: { readonly id: string; readonly sidebarHidden?: boolean | undefined },
  viewOrMobile: boolean | MobileViewProjection,
): boolean {
  const view = toMobileViewProjection(viewOrMobile);
  if (isMobileMirrorThreadId(thread.id)) {
    return view.isMobile;
  }
  if (view.isMobile && isOrphanedBotChatThreadId(thread.id, view)) {
    return false;
  }
  if (thread.sidebarHidden === true) {
    return !view.isMobile;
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
  const excluded = new Set(rows.map((row) => row.thread_id as ThreadId));
  if (isMobile) {
    const { hasBotsTable, liveBotThreadIds } = yield* loadLiveBotRegistry(sql);
    if (hasBotsTable) {
      const botPrefixedRows = yield* sql<{ readonly thread_id: string }>`
        SELECT thread_id
        FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL
          AND archived_at IS NULL
          AND thread_id LIKE ${`${BOT_CHAT_THREAD_PREFIX}%`}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly thread_id: string }>),
      );
      for (const row of botPrefixedRows) {
        if (!liveBotThreadIds.has(row.thread_id)) {
          excluded.add(row.thread_id as ThreadId);
        }
      }
    }
  }
  return excluded;
});

/**
 * Lists live (non-deleted, non-archived) Bot 1:1 and Bot Room mirror thread IDs that must stay
 * out of mobile's `olderSettled` trimming so every live Bot and Room remains visible even after
 * 7+ idle days, without resurrecting deleted Bots' orphaned `bot-chat:*` threads.
 */
export const listAlwaysActiveThreadIdsForClient = Effect.fn(
  "MobileClientView.listAlwaysActiveThreadIdsForClient",
)(function* (sql: SqlClient.SqlClient, isMobile: boolean) {
  if (!isMobile) return new Set<ThreadId>();
  const { hasBotsTable, liveBotThreadIds } = yield* loadLiveBotRegistry(sql);
  const mirrorRows = yield* sql<{ readonly thread_id: string }>`
    SELECT thread_id
    FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL
      AND archived_at IS NULL
      AND thread_id LIKE ${`${BOT_ROOM_MIRROR_THREAD_PREFIX}%`}
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly thread_id: string }>),
  );
  const ids = new Set<ThreadId>();
  for (const row of mirrorRows) ids.add(row.thread_id as ThreadId);

  if (hasBotsTable) {
    if (liveBotThreadIds.size > 0) {
      const activeBotRows = yield* sql<{ readonly thread_id: string }>`
        SELECT b.thread_id
        FROM bots b
        INNER JOIN orchestration_v2_projection_threads t ON t.thread_id = b.thread_id
        WHERE t.deleted_at IS NULL
          AND t.archived_at IS NULL
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly thread_id: string }>),
      );
      for (const row of activeBotRows) {
        if (liveBotThreadIds.has(row.thread_id)) {
          ids.add(row.thread_id as ThreadId);
        }
      }
    }
    return ids;
  }

  const fallbackPrefixRows = yield* sql<{ readonly thread_id: string }>`
    SELECT thread_id
    FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL
      AND archived_at IS NULL
      AND thread_id LIKE ${`${BOT_CHAT_THREAD_PREFIX}%`}
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly thread_id: string }>),
  );
  for (const row of fallbackPrefixRows) ids.add(row.thread_id as ThreadId);
  return ids;
});

function transformThreadShellForClient(
  thread: OrchestrationV2ThreadShell,
  view: MobileViewProjection,
): OrchestrationV2ThreadShell {
  if (!view.isMobile) return thread;
  const isBotChat = isBotChatThreadId(thread.id, view);
  const isMirror = isMobileMirrorThreadId(thread.id);
  const isAlwaysActive = isBotChat || isMirror;
  const needsStripHidden = thread.sidebarHidden === true;
  if (!isAlwaysActive && !needsStripHidden) return thread;
  const { sidebarHidden: _, ...rest } = thread;
  if (!isAlwaysActive) return rest;
  return {
    ...rest,
    ...(isBotChat ? { projectId: MOBILE_BOTS_PROJECT_ID } : {}),
    settledOverride: null,
    settledAt: null,
    latestUserAuthoredMessageAt: boostMobileBotSortTimestamp(
      thread,
      isBotChat ? MOBILE_BOTS_SORT_OFFSET_MS : MOBILE_BOT_ROOMS_SORT_OFFSET_MS,
    ),
  };
}

function isHiddenMobilePrivateBotProject(
  project: { readonly id: string; readonly workspaceRoot: string },
  view: MobileViewProjection,
): boolean {
  if (!view.isMobile || isMobileMirrorProject(project)) return false;
  return (
    view.privateBotProjectIds.has(project.id) || isPrivateBotWorkspacePath(project.workspaceRoot)
  );
}

export function filterProjectsForClient(
  projects: ReadonlyArray<OrchestrationProjectShell>,
  viewOrMobile: boolean | MobileViewProjection,
  options?: {
    readonly referencedProjectIds?: ReadonlySet<string>;
    readonly includeMobileBotsProject?: boolean;
  },
): ReadonlyArray<OrchestrationProjectShell> {
  const view = toMobileViewProjection(viewOrMobile);

  const filtered: OrchestrationProjectShell[] = [];
  for (const project of projects) {
    if (!shouldIncludeProjectForClient(project, view.isMobile)) continue;
    if (
      view.isMobile &&
      isHiddenMobilePrivateBotProject(project, view) &&
      !options?.referencedProjectIds?.has(project.id)
    ) {
      continue;
    }
    filtered.push(decorateProjectForMobile(project, view));
  }

  const shouldInjectBots =
    view.isMobile &&
    !filtered.some((p) => p.id === MOBILE_BOTS_PROJECT_ID) &&
    (options?.includeMobileBotsProject === true || view.botChatThreadIds.size > 0);
  if (shouldInjectBots) {
    filtered.push(
      makeMobileBotsProjectShell({
        environmentLabel: view.environmentLabel,
      }),
    );
  }
  return filtered;
}

export function filterThreadsForClient(
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  viewOrMobile: boolean | MobileViewProjection,
): ReadonlyArray<OrchestrationV2ThreadShell> {
  const view = toMobileViewProjection(viewOrMobile);
  return threads
    .filter((thread) => shouldIncludeThreadForClient(thread, view))
    .map((thread) => transformThreadShellForClient(thread, view));
}

export function filterShellSnapshotForClient(
  snapshot: OrchestrationV2ShellSnapshot,
  viewOrMobile: boolean | MobileViewProjection,
): OrchestrationV2ShellSnapshot {
  const view = toMobileViewProjection(viewOrMobile);
  const threads = filterThreadsForClient(snapshot.threads, view);
  const archivedThreads = filterThreadsForClient(snapshot.archivedThreads, view);
  const referencedProjectIds = new Set<string>();
  let hasBotChat = view.botChatThreadIds.size > 0;
  for (const thread of threads) {
    if (thread.archivedAt == null && !isThreadSettledForMobile(thread)) {
      referencedProjectIds.add(thread.projectId);
    }
    if (thread.projectId === MOBILE_BOTS_PROJECT_ID) hasBotChat = true;
  }
  for (const thread of archivedThreads) {
    if (thread.projectId === MOBILE_BOTS_PROJECT_ID) hasBotChat = true;
  }
  return {
    ...snapshot,
    ...(snapshot.eventLogId === undefined
      ? {}
      : { eventLogId: shellEventLogIdForClient(snapshot.eventLogId, view.isMobile) }),
    projects: filterProjectsForClient(snapshot.projects, view, {
      referencedProjectIds,
      includeMobileBotsProject: hasBotChat,
    }),
    threads,
    archivedThreads,
  };
}

export function filterShellStreamItemForClient<T extends OrchestrationV2ShellStreamItem>(
  item: T,
  viewOrMobile: boolean | MobileViewProjection,
): T | null {
  const view = toMobileViewProjection(viewOrMobile);
  switch (item.kind) {
    case "snapshot":
      return {
        ...item,
        snapshot: filterShellSnapshotForClient(item.snapshot, view),
      };
    case "project.updated":
      if (!shouldIncludeProjectForClient(item.project, view.isMobile)) return null;
      if (view.isMobile && isHiddenMobilePrivateBotProject(item.project, view)) return null;
      return view.isMobile
        ? ({
            ...item,
            project: decorateProjectForMobile(item.project, view),
          } as T)
        : item;
    case "project.removed":
      return !view.isMobile && registeredMirrorProjectIds.has(item.projectId) ? null : item;
    case "thread.updated":
      return shouldIncludeThreadForClient(item.thread, view)
        ? ({ ...item, thread: transformThreadShellForClient(item.thread, view) } as T)
        : null;
    case "thread.removed":
      return !view.isMobile && isMobileMirrorThreadId(item.threadId) ? null : item;
    default:
      return item;
  }
}

export function remapThreadProjectionForClient(
  projection: OrchestrationV2ThreadProjection,
  view: MobileViewProjection,
): OrchestrationV2ThreadProjection {
  if (!view.isMobile) return projection;
  const isBotChat = isBotChatThreadId(projection.thread.id, view);
  const isAlwaysActive = isBotChat || isMobileMirrorThreadId(projection.thread.id);
  if (!isAlwaysActive) {
    return projection;
  }
  return {
    ...projection,
    thread: {
      ...projection.thread,
      ...(isBotChat ? { projectId: MOBILE_BOTS_PROJECT_ID } : {}),
      settledOverride: null,
      settledAt: null,
    },
  };
}

export function remapThreadStreamItemForClient(
  item: OrchestrationV2ThreadStreamItem,
  view: MobileViewProjection,
): OrchestrationV2ThreadStreamItem {
  if (!view.isMobile) return item;
  if (item.kind === "snapshot") {
    return {
      ...item,
      projection: remapThreadProjectionForClient(item.projection, view),
    };
  }
  if (item.kind === "event") {
    const payload = item.event.payload;
    if (
      typeof payload === "object" &&
      payload !== null &&
      "projectId" in payload &&
      "id" in payload &&
      typeof payload.id === "string" &&
      isBotChatThreadId(payload.id, view)
    ) {
      return {
        ...item,
        event: {
          ...item.event,
          payload: {
            ...payload,
            projectId: MOBILE_BOTS_PROJECT_ID,
          },
        } as typeof item.event,
      };
    }
  }
  return item;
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
            AND (
              (
                json_extract(payload_json, '$.sidebarHidden') = 1
                AND thread_id NOT LIKE ${`${BOT_ROOM_MIRROR_THREAD_PREFIX}%`}
              )
              OR thread_id LIKE ${`${BOT_CHAT_THREAD_PREFIX}%`}
              OR thread_id LIKE ${`${BOT_ROOM_MIRROR_THREAD_PREFIX}%`}
            )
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
  const botSettledRows = isMobile
    ? yield* sql<{ readonly thread_id: string; readonly project_id: string }>`
        SELECT t.thread_id, t.project_id
        FROM bots b
        INNER JOIN orchestration_v2_projection_threads t ON t.thread_id = b.thread_id
        WHERE t.deleted_at IS NULL
          AND t.archived_at IS NULL
          AND (
            json_extract(t.payload_json, '$.settledOverride') = 'settled'
            OR (
              json_extract(t.payload_json, '$.settledOverride') IS NULL
              AND json_extract(t.payload_json, '$.settledAt') IS NOT NULL
            )
          )
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.orElseSucceed(
          () => [] as ReadonlyArray<{ readonly thread_id: string; readonly project_id: string }>,
        ),
      )
    : [];
  const threadIds = new Set<ThreadId>();
  const countsByProject = new Map<ProjectId, number>();
  for (const row of [...rows, ...botSettledRows]) {
    const threadId = row.thread_id as ThreadId;
    if (threadIds.has(threadId)) continue;
    threadIds.add(threadId);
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
>(
  result: TResult,
  excludedThreadIds: ReadonlySet<ThreadId>,
  viewOrMobile: boolean | MobileViewProjection,
): TResult {
  const matches =
    excludedThreadIds.size === 0
      ? result.matches
      : result.matches.filter((match) => !excludedThreadIds.has(match.threadId));
  return {
    ...result,
    matches,
    ...(result.threads === undefined
      ? {}
      : { threads: filterThreadsForClient(result.threads, viewOrMobile) }),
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
