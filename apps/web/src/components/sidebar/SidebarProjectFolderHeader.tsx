import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { ChevronDownIcon, FolderIcon, PlusIcon } from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { memo, useState } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { SidebarRowTrail } from "../../weft/SidebarRowTrail";
import { ProjectFavicon } from "../ProjectFavicon";
import { hasDefaultProjectIcon } from "../settings/ProjectSettingsPanel.logic";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const PROJECT_DRAG_TYPE = "application/x-t3-project-folder";

const FOLDER_DOT_CLASS_NAME = {
  attention: "bg-warning",
  working: "bg-info",
} as const;

const FOLDER_DOT_LABEL = {
  attention: msg({ context: "project folder status, read after its name" })`, needs you`,
  working: msg({ context: "project folder status, read after its name" })`, working`,
} as const;

function folderSection(group: SidebarProjectSnapshot) {
  return group.archived ? "archived" : group.pinned ? "pinned" : "open";
}

/** The folder's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

/**
 * Raycast-inspired project folder row: shows a unified outline folder icon at rest,
 * reveals the directional chevron on hover/focus, and shows a quiet inline thread count
 * only while collapsed with hidden threads.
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
  onDragProject?: ((key: string | null) => void) | undefined;
  draggedProject?: SidebarProjectSnapshot | undefined;
  onDropProject?: ((group: SidebarProjectSnapshot) => void) | undefined;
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
  const [dragOver, setDragOver] = useState(false);
  const canDrop =
    props.onDragProject &&
    props.draggedProject &&
    props.draggedProject !== group &&
    folderSection(props.draggedProject) === folderSection(group);
  if (dragOver && !canDrop) setDragOver(false);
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
  const hasCustomIcon =
    !hasDefaultProjectIcon(group) ||
    group.memberProjects.some((member) => !hasDefaultProjectIcon(member));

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
        draggable={!!props.onDragProject}
        onDragStart={(event) => {
          event.dataTransfer.setData(PROJECT_DRAG_TYPE, "");
          event.dataTransfer.effectAllowed = "move";
          props.onDragProject?.(group.projectKey);
        }}
        onDragEnd={() => props.onDragProject?.(null)}
        onDragOver={(event) => {
          if (!canDrop || !event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDragOver(true);
        }}
        onDragLeave={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            event.currentTarget.contains(event.relatedTarget)
          )
            return;
          setDragOver(false);
        }}
        onDrop={(event) => {
          if (!canDrop || !event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return;
          event.preventDefault();
          setDragOver(false);
          props.onDropProject?.(group);
        }}
        data-thread-move-over={dragOver ? "" : undefined}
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
          "flex h-8 w-full cursor-pointer [&[draggable=true]]:cursor-grab items-center gap-1.5 rounded-(--control-radius) ps-2 pe-9 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70",
          dimmed && "opacity-70",
        )}
      >
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          {hasCustomIcon ? (
            <span
              data-project-custom-icon=""
              className="inline-flex size-4 shrink-0 items-center justify-center transition-[opacity,transform] duration-150 ease-out group-hover/project-folder:scale-90 group-hover/project-folder:opacity-0 group-has-[:focus-visible]/project-folder:scale-90 group-has-[:focus-visible]/project-folder:opacity-0 motion-reduce:transition-none"
            >
              <ProjectFavicon
                project={group}
                fallbackProjects={group.memberProjects}
                className="size-4 shrink-0"
              />
            </span>
          ) : (
            <FolderIcon
              aria-hidden
              strokeWidth={1.65}
              className="size-4 shrink-0 text-sidebar-muted-foreground transition-[opacity,transform] duration-150 ease-out group-hover/project-folder:scale-90 group-hover/project-folder:opacity-0 group-has-[:focus-visible]/project-folder:scale-90 group-has-[:focus-visible]/project-folder:opacity-0 motion-reduce:transition-none"
            />
          )}
          <ChevronDownIcon
            aria-hidden
            strokeWidth={2}
            className={cn(
              "absolute size-3.5 shrink-0 scale-90 text-sidebar-muted-foreground opacity-0 transition-[opacity,transform] duration-150 ease-out group-hover/project-folder:scale-100 group-hover/project-folder:opacity-100 group-has-[:focus-visible]/project-folder:scale-100 group-has-[:focus-visible]/project-folder:opacity-100 motion-reduce:transition-none",
              collapsed && "-rotate-90",
            )}
          />
        </span>
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span
            data-project-name=""
            className={cn(
              "min-w-0 truncate text-sm",
              dimmed ? "text-sidebar-muted-foreground" : "text-sidebar-foreground",
            )}
            dir={textDirection(group.displayName)}
          >
            {group.displayName}
          </span>
          {collapsed && hiddenThreads.length > 0 ? (
            <span
              data-folder-count=""
              className="shrink-0 text-xs font-normal tabular-nums text-sidebar-muted-foreground/75"
            >
              {hiddenThreads.length}
            </span>
          ) : null}
        </span>
        {dot ? <span className="sr-only">{m(FOLDER_DOT_LABEL[dot])}</span> : null}
      </button>
      <SidebarRowTrail
        groupName="project-folder"
        rest={
          dot ? (
            <span
              aria-hidden
              data-folder-status-dot={dot}
              className={cn("size-1.5 shrink-0 rounded-full", FOLDER_DOT_CLASS_NAME[dot])}
            />
          ) : null
        }
        action={
          allowNewThread ? (
            <SharedTooltipTrigger
              render={
                <Button
                  data-sidebar-action-for={rowId}
                  size="icon-xs"
                  variant="ghost-muted"
                  className="size-6"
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
              <PlusIcon aria-hidden className="size-3.5" strokeWidth={1.75} />
            </SharedTooltipTrigger>
          ) : null
        }
      />
    </li>
  );
});
