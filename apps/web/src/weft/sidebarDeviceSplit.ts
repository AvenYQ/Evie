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
