import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ContextMenuSource } from "@t3tools/contracts";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const FOLDER_DOT_CLASS_NAME = {
  attention: "bg-warning",
  working: "bg-info",
} as const;

const FOLDER_DOT_LABEL = {
  attention: msg({ context: "project folder status, read after its name" })`, needs you`,
  working: msg({ context: "project folder status, read after its name" })`, working`,
} as const;

/** The folder's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

/**
 * A project folder inside a device group. Collapsed folders stay visually calm with zero
 * non-actionable total counts and zero leaked threads: only actionable states ("needs you" in
 * amber, "working" in blue) bubble a single subtle trailing dot.
 */
export const SidebarProjectFolderHeader = memo(function SidebarProjectFolderHeader(props: {
  group: SidebarProjectSnapshot;
  collapsed: boolean;
  /** True while the currently open route thread belongs to this folder. */
  containsActiveThread?: boolean;
  /** True when the owning device is currently offline. */
  dimmed?: boolean;
  /** Allow creating a new thread from hover action (disabled for offline devices). */
  allowNewThread?: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  /** Shown beside the name while the sidebar lists projects from several computers. */
  computerName: string | null;
  onToggle: (group: SidebarProjectSnapshot) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { group, collapsed, hiddenThreads, dimmed = false, allowNewThread = true } = props;
  const rowId = sidebarFolderRowId(group.projectKey);
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const rawDot =
    collapsed && hiddenThreads.length > 0
      ? resolveSidebarFolderDot(
          hiddenThreads.map((thread) => ({
            ...thread,
            lastVisitedAt: resolveThreadLastVisitedAt(
              thread.lastVisitedAt,
              localLastVisitedAtById[
                scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
              ],
            ),
          })),
        )
      : null;
  const dot: "attention" | "working" | null =
    rawDot === "attention" || rawDot === "failed"
      ? "attention"
      : rawDot === "working"
        ? "working"
        : null;

  return (
    <li
      data-testid="sidebar-project-folder"
      data-folder-offline={dimmed ? "true" : undefined}
      className="group/project-folder relative list-none"
    >
      <button
        type="button"
        data-sidebar-row={rowId}
        data-computer-name={props.computerName ?? undefined}
        data-project-folder={group.projectKey}
        data-contains-active-thread={props.containsActiveThread ? "true" : undefined}
        aria-expanded={!collapsed}
        onClick={() => props.onToggle(group)}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onContextMenu(
            group,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70",
          dimmed && "opacity-70",
        )}
      >
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none",
            collapsed && "-rotate-90",
          )}
        />
        <span
          data-project-name=""
          className={cn(
            "min-w-0 flex-1 truncate text-sm",
            dimmed ? "text-sidebar-muted-foreground" : "text-sidebar-foreground",
          )}
          dir={textDirection(group.displayName)}
        >
          {group.displayName}
        </span>
        {dot ? (
          <span
            data-folder-status-dot={dot}
            className={cn(
              "size-1.5 shrink-0 rounded-full group-hover/project-folder:invisible group-has-[[data-sidebar-action-for]:focus]/project-folder:invisible",
              FOLDER_DOT_CLASS_NAME[dot],
            )}
          >
            <span className="sr-only">{m(FOLDER_DOT_LABEL[dot])}</span>
          </span>
        ) : null}
      </button>
      {allowNewThread ? (
        <span className="absolute inset-y-0 right-1.5 flex items-center opacity-0 focus-within:opacity-100 group-hover/project-folder:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`New thread in ${{ project: group.displayName }}`}
                onClick={() => props.onNewThread(group)}
              />
            }
            label={
              <>
                <T>
                  New thread in <Var>{group.displayName}</Var>
                </T>
              </>
            }
          >
            <PlusIcon aria-hidden />
          </SharedTooltipTrigger>
        </span>
      ) : null}
    </li>
  );
});
