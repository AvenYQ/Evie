import { useNowMinute } from "../hooks/useNowMinute";
import { useClaimedSidebarThreadKeys } from "../product/sidebarThreadClaims";
import { useDelegatedUnderParent, useQuietThreadShells } from "../state/entities";
import { useUiStateStore } from "../uiStateStore";
import { useOpenEvieTodoCount } from "./evieTodoStore";
import { computeOverviewNavCounts } from "./workspaceOverview.logic";

export function OverviewNavAccessory() {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const claimedThreadKeys = useClaimedSidebarThreadKeys();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const nowIso = useNowMinute();
  const counts = computeOverviewNavCounts({
    threads,
    delegatedUnderParent,
    claimedThreadKeys,
    localLastVisitedAtById,
    nowIso,
  });

  const activeTotal = counts.attention + counts.working;
  if (activeTotal === 0) return null;

  if (counts.attention > 0) {
    return (
      <span
        data-testid="sidebar-nav-overview-count"
        className="inline-flex items-center gap-1.5 text-xs font-normal text-sidebar-muted-foreground"
      >
        <span aria-hidden className="size-1.5 rounded-full bg-warning" />
        <span>{activeTotal}</span>
      </span>
    );
  }

  return (
    <span
      data-testid="sidebar-nav-overview-count"
      className="inline-flex items-center gap-1.5 text-xs font-normal text-sidebar-muted-foreground"
    >
      <span aria-hidden className="size-1.5 rounded-full bg-info" />
      <span>{counts.working}</span>
    </span>
  );
}

export function TodosNavAccessory() {
  const openCount = useOpenEvieTodoCount();
  if (openCount === 0) return null;
  return (
    <span
      data-testid="sidebar-nav-todos-count"
      className="text-xs font-normal text-sidebar-muted-foreground"
    >
      {openCount}
    </span>
  );
}
