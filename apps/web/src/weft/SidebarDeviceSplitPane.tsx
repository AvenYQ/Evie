import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ChevronDownIcon, PlusIcon } from "lucide-react";

import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { SidebarHeaderIconButton } from "../components/sidebar/SidebarThreadHeader";
import { cn } from "../lib/utils";
import { useUiStateStore } from "../uiStateStore";
import { useWeftMessages } from "./i18n";
import { SidebarRowTrail } from "./SidebarRowTrail";
import type { SidebarSplitDevice } from "./sidebarDeviceSplit";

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
            className="min-w-0 truncate text-sm font-semibold text-sidebar-foreground"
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
          className={cn(
            "min-w-0 truncate text-sm font-semibold",
            isOffline ? "text-sidebar-muted-foreground" : "text-sidebar-foreground",
          )}
        >
          {device.label}
        </span>
        {statusHint ? (
          <span
            data-device-status-hint=""
            className="shrink-0 text-xs font-normal text-sidebar-muted-foreground"
          >
            {statusHint}
          </span>
        ) : null}
        <ChevronDownIcon
          aria-hidden
          strokeWidth={2}
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-[transform,opacity] duration-150 ease-out motion-reduce:transition-none",
            expanded
              ? "opacity-0 group-hover/device-header:opacity-75 group-focus-within/device-header:opacity-75 pointer-coarse:opacity-65"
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
