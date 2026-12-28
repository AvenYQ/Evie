import { useEffect, useRef, useSyncExternalStore } from "react";
import { useLocation } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DraftId } from "../composerDraftStore";
import { useComposerDraftStore } from "../composerDraftStore";
import type { EnvironmentMachineKind, ScopedProjectRef } from "@t3tools/contracts/environment";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  derivePhysicalProjectKey,
  getProjectOrderKey,
  selectProjectGroupingSettings,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { useMessages } from "gt-react";

import {
  filterSidebarV2VisibleThreads,
  orderItemsByPreferredIds,
  resolveSidebarFolderDot,
  resolveThreadLastVisitedAt,
} from "../components/Sidebar.logic";
import { useClientSettings } from "../hooks/useSettings";
import { sortLogicalProjectsByRanks, useProjectSortRanks } from "../hooks/useSidebarProjectGroups";
import { filterPublicProjects, useSidebarProjectClaims } from "../product/sidebarProjectClaims";
import { isSidebarThreadClaimed } from "../product/sidebarThreadClaims";
import {
  buildPhysicalToLogicalProjectKeyMap,
  buildSidebarProjectSnapshots,
  getSidebarProjectSettingsKey,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import type { Project } from "../types";
import { useProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import {
  useEnvironmentIdentities,
  useEnvironmentMachines,
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../state/environments";
import { legacyProjectCwdPreferenceKey, useUiStateStore } from "../uiStateStore";

export type SidebarDeviceConnectionStatus = "online" | "connecting" | "offline" | "outdated";

export interface SidebarSplitDevice {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machine: EnvironmentMachineKind;
  readonly primary: boolean;
  readonly status: SidebarDeviceConnectionStatus;
}

export interface SidebarDeviceSplitModel {
  readonly isSplit: boolean;
  readonly primaryDevice: SidebarSplitDevice | null;
  readonly remoteDevices: ReadonlyArray<SidebarSplitDevice>;
  readonly allDevices: ReadonlyArray<SidebarSplitDevice>;
}

function resolveConnectionStatus(
  presentation: Pick<EnvironmentPresentation, "connection"> | undefined,
  connectedSet: ReadonlySet<EnvironmentId>,
  environmentId: EnvironmentId,
): SidebarDeviceConnectionStatus {
  if (presentation) {
    switch (presentation.connection.phase) {
      case "connected":
        return "online";
      case "connecting":
      case "reconnecting":
        return "connecting";
      case "unsupported":
        return "outdated";
      default:
        return "offline";
    }
  }
  return connectedSet.has(environmentId) ? "online" : "offline";
}

/**
 * Resolves known devices in stable display order (local primary device always first, then peers in
 * catalog order so devices never jump around when connection state or activity changes).
 */
export function resolveSidebarDeviceSplit(input: {
  readonly environments: ReadonlyArray<
    Pick<EnvironmentPresentation, "environmentId" | "label" | "connection">
  >;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly connectedEnvironmentIds?: ReadonlyArray<EnvironmentId>;
  readonly machineById: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  readonly projects: ReadonlyArray<{ readonly environmentId: EnvironmentId }>;
  readonly threads: ReadonlyArray<{ readonly environmentId: EnvironmentId }>;
}): SidebarDeviceSplitModel {
  const connectedSet = new Set(input.connectedEnvironmentIds ?? []);
  const presentationById = new Map(
    input.environments.map((env) => [env.environmentId, env] as const),
  );

  // Collect ordered unique environment IDs: primary first, then catalog order, then cached orphans.
  const orderedIds: EnvironmentId[] = [];
  const seen = new Set<EnvironmentId>();
  const addId = (environmentId: EnvironmentId) => {
    if (seen.has(environmentId)) return;
    seen.add(environmentId);
    orderedIds.push(environmentId);
  };

  if (input.primaryEnvironmentId !== null) {
    addId(input.primaryEnvironmentId);
  }
  for (const env of input.environments) addId(env.environmentId);
  for (const project of input.projects) addId(project.environmentId);
  for (const thread of input.threads) addId(thread.environmentId);

  const effectivePrimaryId = input.primaryEnvironmentId ?? orderedIds[0] ?? null;

  const toDevice = (environmentId: EnvironmentId): SidebarSplitDevice => {
    const presentation = presentationById.get(environmentId);
    return {
      environmentId,
      label: presentation?.label ?? String(environmentId),
      machine: input.machineById.get(environmentId) ?? "server",
      primary: environmentId === effectivePrimaryId,
      status: resolveConnectionStatus(presentation, connectedSet, environmentId),
    };
  };

  const primaryDevice = effectivePrimaryId !== null ? toDevice(effectivePrimaryId) : null;
  const remoteDevices = orderedIds
    .filter((id) => id !== effectivePrimaryId)
    .map((id) => toDevice(id));
  const allDevices = primaryDevice ? [primaryDevice, ...remoteDevices] : remoteDevices;

  return {
    isSplit: remoteDevices.length > 0,
    primaryDevice,
    remoteDevices,
    allDevices,
  };
}

/**
 * Builds strictly per-device project snapshots (`sidebarProjectGroupingMode: "separate"`),
 * so repositories with the same name on two machines never merge into a single `mixed` folder.
 */
export function useDeviceSeparatedProjectGroups(): readonly SidebarProjectSnapshot[] {
  const allProjects = useProjects();
  const serverConfigs = useServerConfigs();
  const projectClaims = useSidebarProjectClaims();
  const projects = filterPublicProjects(allProjects, projectClaims, serverConfigs);
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const sortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const ranks = useProjectSortRanks(sortOrder, "visible");
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const environments = useEnvironmentIdentities();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const resolve = useMessages();

  const orderedProjects = orderItemsByPreferredIds({
    items: projects,
    preferredIds: projectOrder,
    getId: getProjectOrderKey,
    getPreferenceIds: (project) => [
      getProjectOrderKey(project),
      legacyProjectCwdPreferenceKey(project.workspaceRoot),
    ],
  });
  const labels = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const unsortedGroups = buildSidebarProjectSnapshots(
    {
      projects: sortOrder === "manual" ? orderedProjects : projects,
      groupScratchProjects: false,
      settings: {
        ...groupingSettings,
        sidebarProjectGroupingMode: "separate",
        sidebarProjectGroupingOverrides: {},
      },
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) => labels.get(environmentId) ?? null,
    },
    resolve,
  );
  return sortLogicalProjectsByRanks(unsortedGroups, ranks);
}

/**
 * Maps a device-separated sidebar project folder (`sidebarProjectGroupingMode: "separate"`) back
 * to the logical project key used by `useSettingsProjectGroups()` so opening Project settings from
 * the sidebar never lands on "Unavailable project", and scopes multi-device clicks to that machine.
 */
export function resolveDeviceProjectSettingsTarget(input: {
  readonly group: SidebarProjectSnapshot;
  readonly settings: ProjectGroupingSettings;
  readonly projects: ReadonlyArray<Project>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly projectRef?: ScopedProjectRef | undefined;
  readonly scopeToMachine: boolean;
}): {
  readonly projectKey: string;
  readonly machine: EnvironmentId | undefined;
} {
  const member =
    input.group.memberProjects.find(
      (candidate) =>
        candidate.environmentId === input.projectRef?.environmentId &&
        candidate.id === input.projectRef.projectId,
    ) ??
    input.group.memberProjects.find(
      (candidate) => candidate.environmentId === input.projectRef?.environmentId,
    ) ??
    input.group.memberProjects[0] ??
    input.group;
  const logicalKeyByPhysicalKey = buildPhysicalToLogicalProjectKeyMap({
    projects: input.projects,
    settings: input.settings,
    primaryEnvironmentId: input.primaryEnvironmentId,
  });
  const projectKey =
    logicalKeyByPhysicalKey.get(derivePhysicalProjectKey(member)) ??
    getSidebarProjectSettingsKey(input.group, input.settings, input.projects, input.projectRef);
  return {
    projectKey,
    machine: input.scopeToMachine ? member.environmentId : undefined,
  };
}

export function useSidebarDeviceSplit(): SidebarDeviceSplitModel {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const machineById = useEnvironmentMachines();
  const projects = useProjects();
  const threads = useQuietThreadShells();
  return resolveSidebarDeviceSplit({
    environments,
    primaryEnvironmentId,
    machineById,
    projects,
    threads,
  });
}

const SIDEBAR_ACTIVE_DEVICE_STORAGE_KEY = "evie:sidebar-active-device:v1";

let selectedSidebarDeviceId: EnvironmentId | null | undefined;
const selectedDeviceListeners = new Set<() => void>();

function readStoredSidebarDeviceId(): EnvironmentId | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_ACTIVE_DEVICE_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? (raw.trim() as EnvironmentId) : null;
  } catch {
    return null;
  }
}

export function getSelectedSidebarDeviceId(): EnvironmentId | null {
  if (selectedSidebarDeviceId === undefined) {
    selectedSidebarDeviceId = readStoredSidebarDeviceId();
  }
  return selectedSidebarDeviceId;
}

export function setSelectedSidebarDeviceId(environmentId: EnvironmentId | null): void {
  const normalized = environmentId ?? null;
  if (getSelectedSidebarDeviceId() === normalized) return;
  selectedSidebarDeviceId = normalized;
  if (typeof window !== "undefined") {
    try {
      if (normalized === null) {
        window.localStorage.removeItem(SIDEBAR_ACTIVE_DEVICE_STORAGE_KEY);
      } else {
        window.localStorage.setItem(SIDEBAR_ACTIVE_DEVICE_STORAGE_KEY, String(normalized));
      }
    } catch {}
  }
  for (const listener of selectedDeviceListeners) {
    listener();
  }
}

export function resetSelectedSidebarDeviceIdForTests(): void {
  selectedSidebarDeviceId = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(SIDEBAR_ACTIVE_DEVICE_STORAGE_KEY);
    } catch {}
  }
  resetDeviceLastRoutesForTests();
  for (const listener of selectedDeviceListeners) {
    listener();
  }
}

export interface SavedDeviceRoute {
  readonly pathname: string;
  readonly searchStr: string;
}

const SIDEBAR_DEVICE_LAST_ROUTE_STORAGE_KEY = "evie:sidebar-device-last-route:v1";

let deviceLastRouteMap: Record<string, SavedDeviceRoute> | null = null;

function readStoredDeviceLastRoutes(): Record<string, SavedDeviceRoute> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SIDEBAR_DEVICE_LAST_ROUTE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, SavedDeviceRoute> = {};
    for (const [envId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        value &&
        typeof value === "object" &&
        typeof (value as { pathname?: unknown }).pathname === "string" &&
        typeof (value as { searchStr?: unknown }).searchStr === "string"
      ) {
        out[envId] = {
          pathname: (value as { pathname: string }).pathname,
          searchStr: (value as { searchStr: string }).searchStr,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function ensureDeviceLastRouteMap(): Record<string, SavedDeviceRoute> {
  if (deviceLastRouteMap === null) {
    deviceLastRouteMap = readStoredDeviceLastRoutes();
  }
  return deviceLastRouteMap;
}

export function recordDeviceLastRoute(environmentId: EnvironmentId, route: SavedDeviceRoute): void {
  const map = ensureDeviceLastRouteMap();
  const key = String(environmentId);
  const existing = map[key];
  if (existing && existing.pathname === route.pathname && existing.searchStr === route.searchStr) {
    return;
  }
  map[key] = route;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SIDEBAR_DEVICE_LAST_ROUTE_STORAGE_KEY, JSON.stringify(map));
    } catch {}
  }
}

export function getDeviceLastRoute(environmentId: EnvironmentId): SavedDeviceRoute | null {
  return ensureDeviceLastRouteMap()[String(environmentId)] ?? null;
}

export function resetDeviceLastRoutesForTests(): void {
  deviceLastRouteMap = {};
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(SIDEBAR_DEVICE_LAST_ROUTE_STORAGE_KEY);
    } catch {}
  }
}

const GLOBAL_CROSS_DEVICE_PREFIXES = new Set([
  "overview",
  "todos",
  "done",
  "settings",
  "usage",
  "pull-requests",
  "issues",
  "wrapped",
  "workflows",
  "connect",
  "pair",
  "welcome",
  "guest",
  "approve-agent",
  "connect-agent",
  "new",
]);

const NON_ENVIRONMENT_FIRST_SEGMENTS = new Set([
  ...GLOBAL_CROSS_DEVICE_PREFIXES,
  "draft",
  "bots",
  "rooms",
  "projects",
  "linked",
  "threads",
]);

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function isGlobalCrossDevicePathname(pathname: string): boolean {
  const trimmed = pathname.replace(/^\/+|\/+$/g, "");
  if (trimmed.length === 0) return true;
  const first = trimmed.split("/")[0] ?? "";
  return GLOBAL_CROSS_DEVICE_PREFIXES.has(first);
}

export function extractDraftIdFromPathname(pathname: string): DraftId | null {
  const segments = pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (segments.length === 2 && segments[0] === "draft" && segments[1]) {
    return safeDecodeSegment(segments[1]) as DraftId;
  }
  return null;
}

export function resolveEnvironmentIdFromLocation(input: {
  readonly pathname: string;
  readonly search: Record<string, unknown>;
  readonly knownEnvironmentIds?: ReadonlySet<string>;
  readonly resolveDraftEnvironment?: (draftId: DraftId) => EnvironmentId | null;
}): EnvironmentId | null {
  const segments = input.pathname
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) return null;

  const first = segments[0]!;
  if (first === "rooms" || first === "bots") {
    const rawEnv = input.search.environment;
    if (typeof rawEnv === "string" && rawEnv.trim().length > 0) {
      return rawEnv.trim() as EnvironmentId;
    }
    return null;
  }

  if (first === "draft" && segments.length === 2) {
    const draftId = safeDecodeSegment(segments[1]!) as DraftId;
    return input.resolveDraftEnvironment?.(draftId) ?? null;
  }

  if (first === "linked" && segments.length >= 4) {
    const linkedEnvId = safeDecodeSegment(segments[2]!);
    if (!input.knownEnvironmentIds || input.knownEnvironmentIds.has(linkedEnvId)) {
      return linkedEnvId as EnvironmentId;
    }
    return safeDecodeSegment(segments[1]!) as EnvironmentId;
  }

  if (first === "threads" && segments.length >= 3) {
    return safeDecodeSegment(segments[1]!) as EnvironmentId;
  }

  if (segments.length === 2 && !NON_ENVIRONMENT_FIRST_SEGMENTS.has(first)) {
    return safeDecodeSegment(first) as EnvironmentId;
  }

  return null;
}

export function isSavedDeviceRouteStillValid(input: {
  readonly route: SavedDeviceRoute;
  readonly environmentId: EnvironmentId;
  readonly threadIds: ReadonlySet<string>;
  readonly hasDraft: (draftId: DraftId) => boolean;
}): boolean {
  const segments = input.route.pathname
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) return false;
  const first = segments[0]!;

  if (first === "rooms" || first === "bots") {
    const searchEnv = new URLSearchParams(input.route.searchStr).get("environment");
    return searchEnv === null || searchEnv === String(input.environmentId);
  }

  if (first === "draft" && segments.length === 2) {
    const draftId = safeDecodeSegment(segments[1]!) as DraftId;
    return input.hasDraft(draftId);
  }

  if (first === "linked" && segments.length >= 4) {
    return (
      safeDecodeSegment(segments[2]!) === String(input.environmentId) ||
      safeDecodeSegment(segments[1]!) === String(input.environmentId)
    );
  }

  if (first === "threads" && segments.length >= 3) {
    const envSeg = safeDecodeSegment(segments[1]!);
    const threadSeg = safeDecodeSegment(segments[2]!);
    return (
      envSeg === String(input.environmentId) &&
      (threadSeg.startsWith("bot-chat:") || input.threadIds.has(threadSeg))
    );
  }

  if (segments.length === 2 && !NON_ENVIRONMENT_FIRST_SEGMENTS.has(first)) {
    const envSeg = safeDecodeSegment(first);
    const threadSeg = safeDecodeSegment(segments[1]!);
    return (
      envSeg === String(input.environmentId) &&
      (threadSeg.startsWith("bot-chat:") || input.threadIds.has(threadSeg))
    );
  }

  return false;
}

/**
 * Bidirectional route->sidebar alignment (Rule 2) + per-machine last-route memory (Rule 1):
 * - Whenever the active URL changes to a route owned by a known machine, aligns the sidebar's
 *   active machine to that route and records it as that machine's last-opened view.
 * - Fires ONLY on route changes (never when only `selectedSidebarDeviceId` changes), avoiding loops.
 */
export function useSyncSidebarDeviceWithRoute(): void {
  const split = useSidebarDeviceSplit();
  const location = useLocation({
    select: (loc) => ({
      pathname: loc.pathname,
      searchStr: loc.searchStr,
      search: loc.search as Record<string, unknown>,
    }),
  });
  const draftId = extractDraftIdFromPathname(location.pathname);
  const draftEnvId = useComposerDraftStore((store) =>
    draftId ? (store.getDraftSession(draftId)?.environmentId ?? null) : null,
  );
  const knownEnvIdsKey = split.allDevices.map((d) => String(d.environmentId)).join("\n");
  const lastSyncedKeyRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aligns sidebar machine selection and per-machine route memory on explicit navigation transitions
  useEffect(() => {
    const syncKey = `${location.pathname}${location.searchStr}|${draftEnvId ?? ""}`;
    if (lastSyncedKeyRef.current === syncKey) return;

    const knownEnvIds = new Set(knownEnvIdsKey ? knownEnvIdsKey.split("\n") : []);
    const routeEnvId = resolveEnvironmentIdFromLocation({
      pathname: location.pathname,
      search: location.search,
      knownEnvironmentIds: knownEnvIds,
      resolveDraftEnvironment: () => draftEnvId,
    });

    if (routeEnvId === null) {
      lastSyncedKeyRef.current = syncKey;
      return;
    }
    if (!knownEnvIds.has(String(routeEnvId))) return;

    lastSyncedKeyRef.current = syncKey;
    recordDeviceLastRoute(routeEnvId, {
      pathname: location.pathname,
      searchStr: location.searchStr,
    });
    setSelectedSidebarDeviceId(routeEnvId);
  }, [draftEnvId, knownEnvIdsKey, location.pathname, location.search, location.searchStr]);
}

function subscribeSelectedSidebarDevice(listener: () => void): () => void {
  selectedDeviceListeners.add(listener);
  return () => {
    selectedDeviceListeners.delete(listener);
  };
}

export function useSelectedSidebarDeviceId(): EnvironmentId | null {
  return useSyncExternalStore(
    subscribeSelectedSidebarDevice,
    getSelectedSidebarDeviceId,
    () => null,
  );
}

export function resolveActiveSidebarDevice(
  split: SidebarDeviceSplitModel,
  selectedId: EnvironmentId | null,
): SidebarSplitDevice | null {
  if (selectedId !== null) {
    const matched = split.allDevices.find((device) => device.environmentId === selectedId);
    if (matched) return matched;
  }
  return split.primaryDevice ?? split.allDevices[0] ?? null;
}

export type DeviceActivityDot = "attention" | "working" | null;

/**
 * Filters threads through the exact same visibility rules as `In Progress` and `Projects`
 * (excluding `sidebarHidden` background Bot worker runs, archived threads, delegated subagents,
 * Bot-claimed chats, settled threads, and snoozed threads) so machine dots never stay stuck on
 * invisible threads the user cannot see or clear.
 */
export function filterDeviceActivityDotThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly claimedThreadKeys: ReadonlySet<string>;
  readonly nowIso?: string;
}): ReadonlyArray<EnvironmentThreadShell> {
  const now = input.nowIso ?? new Date().toISOString();
  return filterSidebarV2VisibleThreads(input.threads, null, input.delegatedUnderParent).filter(
    (thread) => {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      if (isSidebarThreadClaimed(input.claimedThreadKeys, thread.environmentId, key)) return false;
      if (thread.settledOverride === "settled") return false;
      if (effectiveSnoozed(thread, { now })) return false;
      return true;
    },
  );
}

export function resolveDeviceThreadsActivityDot(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  localLastVisitedAtById: Readonly<Record<string, string>>,
): DeviceActivityDot {
  if (threads.length === 0) return null;
  const raw = resolveSidebarFolderDot(
    threads.map((thread) => ({
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      ),
    })),
  );
  if (raw === "attention" || raw === "failed") return "attention";
  if (raw === "working") return "working";
  return null;
}

export function resolveDeviceActivityDots(input: {
  readonly devices: ReadonlyArray<Pick<SidebarSplitDevice, "environmentId">>;
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly claimedThreadKeys: ReadonlySet<string>;
  readonly localLastVisitedAtById: Readonly<Record<string, string>>;
  readonly nowIso?: string;
}): {
  readonly dotByDevice: ReadonlyMap<string, DeviceActivityDot>;
  readonly otherDeviceDot: DeviceActivityDot;
} {
  const visibleThreads = filterDeviceActivityDotThreads({
    threads: input.threads,
    delegatedUnderParent: input.delegatedUnderParent,
    claimedThreadKeys: input.claimedThreadKeys,
    ...(input.nowIso === undefined ? {} : { nowIso: input.nowIso }),
  });

  const threadsByDevice = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of visibleThreads) {
    const envKey = String(thread.environmentId);
    const list = threadsByDevice.get(envKey);
    if (list) list.push(thread);
    else threadsByDevice.set(envKey, [thread]);
  }

  const dotByDevice = new Map<string, DeviceActivityDot>();
  let otherDeviceDot: DeviceActivityDot = null;
  for (const device of input.devices) {
    const envKey = String(device.environmentId);
    const dot = resolveDeviceThreadsActivityDot(
      threadsByDevice.get(envKey) ?? [],
      input.localLastVisitedAtById,
    );
    dotByDevice.set(envKey, dot);
    if (device.environmentId !== input.activeEnvironmentId && dot !== null) {
      if (dot === "attention" || otherDeviceDot === null) {
        otherDeviceDot = dot;
      }
    }
  }

  return { dotByDevice, otherDeviceDot };
}

export function useActiveSidebarDevice() {
  const split = useSidebarDeviceSplit();
  const selectedId = useSelectedSidebarDeviceId();
  const activeDevice = resolveActiveSidebarDevice(split, selectedId);
  return {
    split,
    activeDevice,
    activeEnvironmentId: activeDevice?.environmentId ?? null,
    selectDevice: setSelectedSidebarDeviceId,
  } as const;
}
