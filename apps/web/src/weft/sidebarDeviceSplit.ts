import { useSyncExternalStore } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import {
  getProjectOrderKey,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { useMessages } from "gt-react";

import { orderItemsByPreferredIds } from "../components/Sidebar.logic";
import { useClientSettings } from "../hooks/useSettings";
import { sortLogicalProjectsByRanks, useProjectSortRanks } from "../hooks/useSidebarProjectGroups";
import { filterPublicProjects, useSidebarProjectClaims } from "../product/sidebarProjectClaims";
import {
  buildSidebarProjectSnapshots,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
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
  for (const listener of selectedDeviceListeners) {
    listener();
  }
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
