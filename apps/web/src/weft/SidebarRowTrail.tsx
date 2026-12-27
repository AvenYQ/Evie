import type { ReactNode } from "react";

import { cn } from "../lib/utils";

/**
 * Single 24×24 trailing slot shared by every sidebar row (`right-1` = 12px from sidebar edge).
 * Shows only `rest` at rest and cross-fades to `action` on hover/focus so overlap is impossible.
 */
export function SidebarRowTrail(props: {
  readonly rest?: ReactNode;
  readonly action?: ReactNode;
  /** Optional secondary hover-only action immediately left of the primary 24×24 slot (e.g. Bots New group). */
  readonly secondaryAction?: ReactNode;
  readonly groupName: "device-header" | "project-folder" | "sidebar-section";
  readonly className?: string;
}) {
  const { rest, action, secondaryAction, groupName, className } = props;
  if (!rest && !action && !secondaryAction) return null;

  const hoverShowClass =
    groupName === "device-header"
      ? "group-hover/device-header:opacity-100 group-has-[:focus-visible]/device-header:opacity-100"
      : groupName === "project-folder"
        ? "group-hover/project-folder:opacity-100 group-has-[:focus-visible]/project-folder:opacity-100"
        : "group-hover/sidebar-section:opacity-100 group-has-[:focus-visible]/sidebar-section:opacity-100";

  const hoverInteractiveClass =
    groupName === "device-header"
      ? "group-hover/device-header:pointer-events-auto group-has-[:focus-visible]/device-header:pointer-events-auto"
      : groupName === "project-folder"
        ? "group-hover/project-folder:pointer-events-auto group-has-[:focus-visible]/project-folder:pointer-events-auto"
        : "group-hover/sidebar-section:pointer-events-auto group-has-[:focus-visible]/sidebar-section:pointer-events-auto";

  const hoverHideClass =
    groupName === "device-header"
      ? "group-hover/device-header:opacity-0 group-has-[:focus-visible]/device-header:opacity-0"
      : groupName === "project-folder"
        ? "group-hover/project-folder:opacity-0 group-has-[:focus-visible]/project-folder:opacity-0"
        : "group-hover/sidebar-section:opacity-0 group-has-[:focus-visible]/sidebar-section:opacity-0";

  return (
    <div
      data-sidebar-row-trail=""
      className={cn(
        "pointer-events-none absolute inset-y-0 right-1 flex items-center gap-0.5",
        className,
      )}
    >
      {secondaryAction ? (
        <span
          data-sidebar-trail-secondary=""
          className={cn(
            "pointer-events-none flex h-6 min-w-6 shrink-0 items-center justify-center opacity-0 transition-opacity duration-120 ease-out motion-reduce:transition-none pointer-coarse:pointer-events-auto pointer-coarse:opacity-100",
            hoverShowClass,
            hoverInteractiveClass,
          )}
        >
          {secondaryAction}
        </span>
      ) : null}
      <span className="relative flex size-6 shrink-0 items-center justify-center">
        {rest ? (
          <span
            data-sidebar-trail-rest=""
            className={cn(
              "pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-120 ease-out motion-reduce:transition-none",
              action && hoverHideClass,
              action && "pointer-coarse:opacity-0",
            )}
          >
            {rest}
          </span>
        ) : null}
        {action ? (
          <span
            data-sidebar-trail-action=""
            className={cn(
              "pointer-events-auto absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-120 ease-out motion-reduce:transition-none pointer-coarse:opacity-100 has-[[data-popup-open]]:opacity-100",
              hoverShowClass,
            )}
          >
            {action}
          </span>
        ) : null}
      </span>
    </div>
  );
}
