import { useSyncExternalStore } from "react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";

/**
 * Projects claimed as Bot-private workspaces: they stay real projects for chat cwd, file
 * explorer, git diffs, and tasks, while remaining hidden from the left sidebar Projects list
 * and general project pickers so the sidebar stays clean.
 */

const BOT_PRIVATE_WORKSPACES_STORAGE_KEY = "evie.botPrivateWorkspaces.v1";

const pendingRoots = new Map<string, ReadonlySet<string>>();
const rememberedByEnv = new Map<string, ReadonlyArray<string>>();
const listeners = new Set<() => void>();

export interface SidebarProjectClaimsSnapshot {
  readonly projectKeys: ReadonlySet<string>;
  readonly workspaceRootKeys: ReadonlySet<string>;
}

let snapshot: SidebarProjectClaimsSnapshot = {
  projectKeys: new Set(),
  workspaceRootKeys: new Set(),
};

function normalizePathForMatch(value: string): string {
  const slashes = value.trim().replaceAll("\\", "/").replace(/\/+$/g, "");
  return slashes.length === 0 ? "/" : slashes;
}

function scopedProjectClaimKey(environmentId: string, projectId: string): string {
  return `${environmentId}:${projectId}`;
}

function scopedWorkspaceRootClaimKey(environmentId: string, workspaceRoot: string): string {
  return `${environmentId}\u0000${normalizePathForMatch(workspaceRoot)}`;
}

function readRememberedStorage(): Record<string, string[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BOT_PRIVATE_WORKSPACES_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [envId, value] of Object.entries(parsed)) {
      if (Array.isArray(value)) {
        out[envId] = value.filter(
          (item): item is string => typeof item === "string" && item !== "",
        );
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeRememberedStorage() {
  if (typeof window === "undefined") return;
  try {
    const payload: Record<string, string[]> = {};
    for (const [envId, ids] of rememberedByEnv) {
      if (ids.length > 0) payload[envId] = [...ids];
    }
    window.localStorage.setItem(BOT_PRIVATE_WORKSPACES_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function hydrateRemembered() {
  const stored = readRememberedStorage();
  for (const [envId, ids] of Object.entries(stored)) {
    rememberedByEnv.set(envId, ids);
  }
}

function rebuildSnapshot() {
  const nextProjects = new Set<string>();
  for (const [envId, ids] of rememberedByEnv) {
    for (const id of ids) nextProjects.add(scopedProjectClaimKey(envId, id));
  }
  const nextRoots = new Set<string>();
  for (const keys of pendingRoots.values()) {
    for (const key of keys) nextRoots.add(key);
  }
  if (
    nextProjects.size === snapshot.projectKeys.size &&
    nextRoots.size === snapshot.workspaceRootKeys.size &&
    [...nextProjects].every((key) => snapshot.projectKeys.has(key)) &&
    [...nextRoots].every((key) => snapshot.workspaceRootKeys.has(key))
  ) {
    return;
  }
  snapshot = { projectKeys: nextProjects, workspaceRootKeys: nextRoots };
  for (const listener of listeners) listener();
}

hydrateRemembered();
rebuildSnapshot();

/**
 * Temporarily claims a local folder path while `bots.createWorkspace` is in flight so a
 * websocket `project.created` event arriving before the RPC response never flashes in the sidebar.
 */
export function claimPendingBotWorkspacePath(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): () => void {
  const token = `pending:${environmentId}:${Date.now()}:${Math.random()}`;
  const keys = new Set([scopedWorkspaceRootClaimKey(environmentId, workspaceRoot)]);
  pendingRoots.set(token, keys);
  rebuildSnapshot();
  return () => {
    if (pendingRoots.get(token) !== keys) return;
    pendingRoots.delete(token);
    rebuildSnapshot();
  };
}

/** Persists a newly created private Bot workspace immediately on the client. */
export function rememberBotPrivateWorkspace(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): void {
  const current = rememberedByEnv.get(environmentId) ?? [];
  if (current.includes(projectId)) return;
  rememberedByEnv.set(environmentId, [...current, projectId]);
  writeRememberedStorage();
  rebuildSnapshot();
}

/** Replaces an environment's remembered private Bot workspace IDs with the authoritative server set. */
export function syncBotPrivateWorkspaces(
  environmentId: EnvironmentId,
  projectIds: ReadonlyArray<string>,
): void {
  const unique = [...new Set(projectIds.filter((id) => id.length > 0))];
  const current = rememberedByEnv.get(environmentId) ?? [];
  if (current.length === unique.length && current.every((id, index) => id === unique[index])) {
    return;
  }
  if (unique.length === 0) {
    rememberedByEnv.delete(environmentId);
  } else {
    rememberedByEnv.set(environmentId, unique);
  }
  writeRememberedStorage();
  rebuildSnapshot();
}

/**
 * Pure path-based detector for one-click managed Bot workspaces (`<evieHome>/bot-workspaces/<slug>`).
 * Works synchronously on cold start before RPCs finish, preventing any sidebar flicker.
 */
export function isBotPrivateWorkspacePath(
  workspaceRoot: string,
  scratchWorkspaceRoot?: string | null,
): boolean {
  const normalizedRoot = normalizePathForMatch(workspaceRoot);
  if (scratchWorkspaceRoot) {
    const normalizedScratch = normalizePathForMatch(scratchWorkspaceRoot);
    const lastSlash = normalizedScratch.lastIndexOf("/");
    if (lastSlash > 0) {
      const evieHome = normalizedScratch.slice(0, lastSlash);
      const managedPrefix = `${evieHome}/bot-workspaces/`;
      if (
        normalizedRoot.startsWith(managedPrefix) &&
        normalizedRoot.length > managedPrefix.length
      ) {
        return true;
      }
    }
  }
  return /(?:^|\/)\.evie\/bot-workspaces\/[^/]+/.test(normalizedRoot);
}

/** Whether a project is a Bot-private workspace that should stay hidden from the left sidebar. */
export function isPrivateBotWorkspaceProject(
  project: {
    readonly environmentId: string;
    readonly id: string;
    readonly workspaceRoot: string;
  },
  claimsSnapshot: SidebarProjectClaimsSnapshot,
  scratchWorkspaceRoot?: string | null,
): boolean {
  if (claimsSnapshot.projectKeys.has(scopedProjectClaimKey(project.environmentId, project.id))) {
    return true;
  }
  if (
    claimsSnapshot.workspaceRootKeys.has(
      scopedWorkspaceRootClaimKey(project.environmentId, project.workspaceRoot),
    )
  ) {
    return true;
  }
  return isBotPrivateWorkspacePath(project.workspaceRoot, scratchWorkspaceRoot);
}

/** Excludes Bot-private workspaces from sidebar, command palette, and default-thread project lists. */
export function filterPublicProjects<
  TProject extends {
    readonly environmentId: EnvironmentId;
    readonly id: string;
    readonly workspaceRoot: string;
  },
>(
  projects: ReadonlyArray<TProject>,
  claimsSnapshot: SidebarProjectClaimsSnapshot,
  serverConfigs: ReadonlyMap<EnvironmentId, { readonly scratchWorkspaceRoot?: string | undefined }>,
): TProject[] {
  return projects.filter(
    (project) =>
      !isPrivateBotWorkspaceProject(
        project,
        claimsSnapshot,
        serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot,
      ),
  );
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSidebarProjectClaimsSnapshot(): SidebarProjectClaimsSnapshot {
  return snapshot;
}

export function useSidebarProjectClaims(): SidebarProjectClaimsSnapshot {
  return useSyncExternalStore(
    subscribe,
    getSidebarProjectClaimsSnapshot,
    getSidebarProjectClaimsSnapshot,
  );
}

export function resetSidebarProjectClaimsForTests(): void {
  pendingRoots.clear();
  rememberedByEnv.clear();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(BOT_PRIVATE_WORKSPACES_STORAGE_KEY);
    } catch {
      // Ignore storage errors in tests.
    }
  }
  snapshot = { projectKeys: new Set(), workspaceRootKeys: new Set() };
  for (const listener of listeners) listener();
}
