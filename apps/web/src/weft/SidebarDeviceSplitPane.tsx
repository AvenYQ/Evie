import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { useLocation, useRouter } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon, ChevronsUpDownIcon, PlusIcon } from "lucide-react";

import { useComposerDraftStore } from "../composerDraftStore";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { SidebarHeaderIconButton } from "../components/sidebar/SidebarThreadHeader";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useScratchProject } from "../hooks/useScratchProject";
import { useIsScratchProjectGroup } from "../sidebarProjects/sidebarProjectIcons";
import { cn } from "../lib/utils";
import { useQuietThreadShells } from "../state/entities";
import { useUiStateStore } from "../uiStateStore";
import { useWeftMessages } from "./i18n";
import { SidebarRowTrail } from "./SidebarRowTrail";
import {
  getDeviceLastRoute,
  isGlobalCrossDevicePathname,
  isSavedDeviceRouteStillValid,
  recordDeviceLastRoute,
  resolveEnvironmentIdFromLocation,
  useActiveSidebarDevice,
  useDeviceSeparatedProjectGroups,
  type SidebarSplitDevice,
} from "./sidebarDeviceSplit";

type DeviceActivityDot = "attention" | "working" | null;

const DEVICE_ACTIVITY_DOT_CLASS = {
  attention: "bg-warning",
  working: "bg-info",
} as const;

function useDeviceActivityDot(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  enabled: boolean,
): DeviceActivityDot {
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  if (!enabled || threads.length === 0) return null;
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

/** Equal-peer sticky device header (multi-device) or in-place "Projects" header (single-device). */
export function SidebarDeviceGroupHeader(props: {
  readonly mode: "single" | "multi";
  readonly device: SidebarSplitDevice | null;
  readonly isFirst: boolean;
  readonly expanded: boolean;
  readonly onToggle?: () => void;
  /** Single-device header action: opens the Add project flow. */
  readonly onAddProject?: () => void;
  /** Multi-device header action: starts a new conversation scoped to this device. */
  readonly onNewChat?: () => void;
  readonly hiddenThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly testId?: string;
}) {
  const t = useWeftMessages();
  const { mode, device, isFirst, expanded, onToggle, onAddProject, onNewChat, hiddenThreads } =
    props;
  const isOffline = device?.status === "offline";
  const statusHint =
    mode === "multi" && device
      ? device.status === "offline"
        ? t.deviceOffline
        : device.status === "connecting"
          ? t.deviceConnecting
          : device.status === "outdated"
            ? t.deviceOutdated
            : device.primary
              ? t.primaryDeviceBadge
              : null
      : null;

  const activityDot = useDeviceActivityDot(hiddenThreads, mode === "multi" && !expanded);

  if (mode === "single") {
    return (
      <li
        data-testid={props.testId ?? "sidebar-projects-group-header"}
        data-sidebar-device-header="single"
        data-thread-selection-safe=""
        className="group/device-header sticky top-0 z-10 flex list-none items-center"
      >
        <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-lg ps-2 pe-9 text-left">
          <span
            data-sidebar-section-label=""
            className="min-w-0 truncate text-xs font-medium text-sidebar-muted-foreground"
          >
            {t.sidebarSingleProjectsHeading}
          </span>
        </div>
        <SidebarRowTrail
          groupName="device-header"
          action={
            onAddProject ? (
              <SidebarHeaderIconButton
                data-testid="sidebar-projects-add-button"
                label={t.sidebarAddProject}
                className="size-6"
                onClick={onAddProject}
              >
                <PlusIcon aria-hidden className="size-3.5" strokeWidth={1.75} />
              </SidebarHeaderIconButton>
            ) : null
          }
        />
      </li>
    );
  }

  if (!device) return null;

  return (
    <li
      data-testid={props.testId ?? `sidebar-device-header-${device.environmentId}`}
      data-sidebar-device-header="multi"
      data-device-id={device.environmentId}
      data-device-first={isFirst ? "true" : undefined}
      data-device-offline={isOffline ? "true" : undefined}
      data-thread-selection-safe=""
      className={cn(
        "group/device-header sticky top-0 z-10 flex list-none items-center",
        !isFirst && "mt-3",
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        data-testid={`sidebar-device-toggle-${device.environmentId}`}
        onClick={onToggle}
        className={cn(
          "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg ps-2 pe-9 text-left outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          isOffline && "opacity-45",
        )}
      >
        <span
          data-sidebar-section-label=""
          className="shrink-0 truncate text-xs font-medium text-sidebar-muted-foreground"
        >
          {t.sidebarSingleProjectsHeading}
        </span>
        <span
          data-device-status-hint=""
          className="min-w-0 truncate text-2xs font-normal text-sidebar-muted-foreground/75"
        >
          {statusHint ? `${device.label} · ${statusHint}` : device.label}
        </span>
        <ChevronDownIcon
          aria-hidden
          strokeWidth={2}
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-[transform,opacity] duration-150 ease-out motion-reduce:transition-none",
            expanded
              ? "opacity-0 group-hover/device-header:opacity-75 group-has-[:focus-visible]/device-header:opacity-75 pointer-coarse:opacity-65"
              : "-rotate-90 opacity-55 group-hover/device-header:opacity-85",
          )}
        />
      </button>
      <SidebarRowTrail
        groupName="device-header"
        rest={
          activityDot ? (
            <span
              data-testid={`sidebar-device-dot-${device.environmentId}`}
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                DEVICE_ACTIVITY_DOT_CLASS[activityDot],
              )}
            />
          ) : null
        }
        action={
          !isOffline && onNewChat ? (
            <SidebarHeaderIconButton
              data-testid={`sidebar-device-new-chat-${device.environmentId}`}
              label={t.sidebarNewChatOnDevice(device.label)}
              className="size-6"
              onClick={onNewChat}
            >
              <PlusIcon aria-hidden className="size-3.5" strokeWidth={1.75} />
            </SidebarHeaderIconButton>
          ) : null
        }
      />
    </li>
  );
}

function resolveDeviceThreadsDot(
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

/**
 * Single-row footer machine switcher (Option C): renders only when multiple machines exist,
 * opens an upward Raycast-style menu, and surfaces a subtle dot when another machine has live work.
 */
export function SidebarDeviceSwitcher({
  tooltipSide = "top",
}: {
  readonly tooltipSide?: "top" | "right";
}) {
  const t = useWeftMessages();
  const router = useRouter();
  const location = useLocation({
    select: (loc) => ({
      pathname: loc.pathname,
      searchStr: loc.searchStr,
      search: loc.search as Record<string, unknown>,
    }),
  });
  const { split, activeDevice, selectDevice } = useActiveSidebarDevice();
  const allThreads = useQuietThreadShells();
  const deviceProjectGroups = useDeviceSeparatedProjectGroups();
  const isScratchGroup = useIsScratchProjectGroup();
  const { scratchWorkspaceRootFor, startScratchThread } = useScratchProject();
  const openProjectDraft = useNewThreadHandler();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);

  if (!split.isSplit || !activeDevice) return null;

  const openCleanDraftOnDevice = (targetDevice: SidebarSplitDevice): boolean => {
    if (targetDevice.status === "offline") return false;
    const envId = targetDevice.environmentId;
    if (scratchWorkspaceRootFor(envId) !== null) {
      void startScratchThread(envId);
      return true;
    }
    const firstProjectGroup = deviceProjectGroups.find(
      (group) =>
        group.environmentId === envId &&
        !isScratchGroup(group) &&
        group.memberProjects.some((member) => member.archivedAt == null),
    );
    const targetMember = firstProjectGroup?.memberProjects.find(
      (member) => member.archivedAt == null,
    );
    if (targetMember) {
      void openProjectDraft(scopeProjectRef(targetMember.environmentId, targetMember.id));
      return true;
    }
    return false;
  };

  const handleSelectDevice = (targetDevice: SidebarSplitDevice) => {
    const targetEnvId = targetDevice.environmentId;
    selectDevice(targetEnvId);
    if (targetEnvId === activeDevice.environmentId) return;

    // Rule 1a: Global cross-device views stay intact when switching sidebar machine.
    if (isGlobalCrossDevicePathname(location.pathname)) return;

    const draftStore = useComposerDraftStore.getState();
    const knownEnvIds = new Set(split.allDevices.map((device) => String(device.environmentId)));
    const currentRouteEnvId = resolveEnvironmentIdFromLocation({
      pathname: location.pathname,
      search: location.search,
      knownEnvironmentIds: knownEnvIds,
      resolveDraftEnvironment: (draftId) =>
        draftStore.getDraftSession(draftId)?.environmentId ?? null,
    });

    // Save the departing machine's current route before jumping.
    if (currentRouteEnvId !== null && knownEnvIds.has(String(currentRouteEnvId))) {
      recordDeviceLastRoute(currentRouteEnvId, {
        pathname: location.pathname,
        searchStr: location.searchStr,
      });
    }

    // Rule 1b: Restore target machine's last visited view if still valid, else open a fresh draft on target machine.
    const savedRoute = getDeviceLastRoute(targetEnvId);
    const targetThreadIds = new Set(
      allThreads
        .filter((thread) => thread.environmentId === targetEnvId)
        .map((thread) => String(thread.id)),
    );
    if (
      savedRoute !== null &&
      isSavedDeviceRouteStillValid({
        route: savedRoute,
        environmentId: targetEnvId,
        threadIds: targetThreadIds,
        hasDraft: (draftId) => draftStore.getDraftSession(draftId) !== null,
      })
    ) {
      if (
        savedRoute.pathname !== location.pathname ||
        savedRoute.searchStr !== location.searchStr
      ) {
        void router.navigate({ href: `${savedRoute.pathname}${savedRoute.searchStr}` });
      }
      return;
    }

    openCleanDraftOnDevice(targetDevice);
  };

  const dotByDevice = new Map<string, DeviceActivityDot>();
  let otherDeviceDot: DeviceActivityDot = null;
  for (const device of split.allDevices) {
    const deviceThreads = allThreads.filter(
      (thread) =>
        thread.environmentId === device.environmentId && thread.settledOverride !== "settled",
    );
    const dot = resolveDeviceThreadsDot(deviceThreads, localLastVisitedAtById);
    dotByDevice.set(String(device.environmentId), dot);
    if (device.environmentId !== activeDevice.environmentId && dot !== null) {
      if (dot === "attention" || otherDeviceDot === null) {
        otherDeviceDot = dot;
      }
    }
  }

  return (
    <Menu>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <button
                type="button"
                data-testid="sidebar-footer-device-switcher"
                aria-label={activeDevice.label}
                className="[-webkit-app-region:no-drag] inline-flex h-8 min-w-0 max-w-28 shrink cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-sidebar-foreground/85 outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-sidebar-row-hover data-popup-open:text-sidebar-foreground"
              />
            }
          />
        }
        label={activeDevice.label}
        side={tooltipSide}
      >
        <EnvironmentMachineIcon
          kind={activeDevice.machine}
          className="size-3.5 shrink-0 text-sidebar-muted-foreground"
        />
        <span className="min-w-0 truncate">{activeDevice.label}</span>
        {otherDeviceDot ? (
          <span
            aria-hidden
            data-testid="sidebar-footer-other-device-dot"
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              DEVICE_ACTIVITY_DOT_CLASS[otherDeviceDot],
            )}
          />
        ) : null}
        <ChevronsUpDownIcon
          aria-hidden
          className="size-3 shrink-0 text-sidebar-muted-foreground/80"
          strokeWidth={2}
        />
      </SharedTooltipTrigger>
      <MenuPopup side="top" align="start" sideOffset={8} className="min-w-48">
        {split.allDevices.map((device) => {
          const selected = device.environmentId === activeDevice.environmentId;
          const isOffline = device.status === "offline";
          const dot = dotByDevice.get(String(device.environmentId)) ?? null;
          const statusText =
            device.status === "offline"
              ? t.deviceOffline
              : device.status === "connecting"
                ? t.deviceConnecting
                : device.status === "outdated"
                  ? t.deviceOutdated
                  : device.primary
                    ? t.primaryDeviceBadge
                    : null;
          return (
            <MenuItem
              key={device.environmentId}
              data-testid={`sidebar-device-option-${device.environmentId}`}
              onClick={() => handleSelectDevice(device)}
            >
              <span
                className={cn("flex min-w-0 flex-1 items-center gap-2", isOffline && "opacity-60")}
              >
                <EnvironmentMachineIcon
                  kind={device.machine}
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate font-medium">{device.label}</span>
                {statusText ? (
                  <span className="shrink-0 text-2xs text-muted-foreground">{statusText}</span>
                ) : null}
                {dot ? (
                  <span
                    aria-hidden
                    className={cn("size-1.5 shrink-0 rounded-full", DEVICE_ACTIVITY_DOT_CLASS[dot])}
                  />
                ) : null}
                {selected ? (
                  <CheckIcon aria-hidden className="size-3.5 shrink-0 text-foreground" />
                ) : null}
              </span>
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}
