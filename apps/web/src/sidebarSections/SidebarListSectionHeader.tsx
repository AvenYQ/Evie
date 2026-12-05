/**
 * Direct `<li>` section header inside the thread `<ul>`; omits `data-sidebar-row` and
 * `data-sidebar-parent` so weft capsules never target it while list motion still slides it.
 */
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";

export interface SidebarListSectionHeaderProps {
  readonly label: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  /** Trailing icon actions (e.g. filter + add project, or new chat), kept outside the toggle button. */
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly testId?: string;
  readonly toggleTestId?: string;
}

export function SidebarListSectionHeader({
  label,
  expanded,
  onToggle,
  actions,
  className,
  testId,
  toggleTestId,
}: SidebarListSectionHeaderProps) {
  const isChatsSection = testId === "sidebar-chats-header";
  return (
    <li
      data-thread-selection-safe=""
      data-testid={testId}
      data-weft-section={testId ?? label}
      className={cn(
        "group/sidebar-section relative mx-0.5 flex h-7 list-none items-center gap-1",
        isChatsSection &&
          "not-first:mt-2.5 not-first:h-auto not-first:border-t not-first:border-sidebar-border/45 not-first:pt-2",
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        data-testid={toggleTestId}
        onClick={onToggle}
        className="group/sidebar-section-toggle flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-sm font-semibold text-sidebar-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <span data-sidebar-section-label="" className="min-w-0 truncate">
          {label}
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 opacity-0 transition-[transform,opacity] group-hover/sidebar-section:opacity-75 group-focus-visible/sidebar-section-toggle:opacity-75 pointer-coarse:opacity-75",
            !expanded && "-rotate-90",
          )}
        />
      </button>
      {actions ? (
        <div className="flex shrink-0 items-center gap-0.5 pe-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/sidebar-section:opacity-100 pointer-coarse:opacity-100">
          {actions}
        </div>
      ) : null}
    </li>
  );
}
