import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { resolveOlderSettledScopes } from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  RotateCcwIcon,
  SearchIcon,
} from "lucide-react";
import { useState } from "react";

import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { filterSidebarV2VisibleThreads } from "../components/Sidebar.logic";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useThreadActions } from "../hooks/useThreadActions";
import { cn } from "../lib/utils";
import {
  isSidebarThreadClaimed,
  useClaimedSidebarThreadKeys,
} from "../product/sidebarThreadClaims";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "../state/entities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { useWeftMessages } from "./i18n";
import { useSidebarDeviceSplit } from "./sidebarDeviceSplit";
import {
  resolveDoneThreadTimestamp,
  resolveOverviewProvider,
  sortDoneThreads,
} from "./workspaceOverview.logic";

const DONE_PAGE_SIZE = 50;

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(new Date(ms));
  } catch {
    return "";
  }
}

export function DoneArchiveView(props: {
  readonly variant: "standalone" | "embedded";
  readonly externalDeviceFilter?: EnvironmentId | "all";
  readonly externalProjectFilterKey?: string | null;
  readonly externalProviderFilter?: string | null;
}) {
  const { variant } = props;
  const t = useWeftMessages();
  const navigate = useNavigate();
  const deviceSplit = useSidebarDeviceSplit();
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const claimedThreadKeys = useClaimedSidebarThreadKeys();
  const { unsettleThread } = useThreadActions();

  const [query, setQuery] = useState("");
  const [localDeviceFilter, setLocalDeviceFilter] = useState<EnvironmentId | "all">("all");
  const [visibleTail, setVisibleTail] = useState<{
    readonly scope: string;
    readonly count: number;
  }>({ scope: "all|", count: DONE_PAGE_SIZE });

  const requestedDeviceFilter =
    variant === "embedded" ? (props.externalDeviceFilter ?? "all") : localDeviceFilter;
  const effectiveDeviceFilter =
    requestedDeviceFilter === "all" ||
    deviceSplit.allDevices.some((device) => device.environmentId === requestedDeviceFilter)
      ? requestedDeviceFilter
      : "all";
  const projectFilterKey = variant === "embedded" ? (props.externalProjectFilterKey ?? null) : null;
  const providerFilter = variant === "embedded" ? (props.externalProviderFilter ?? null) : null;
  const tailScopeKey = `${effectiveDeviceFilter}|${projectFilterKey ?? ""}`;
  const visibleLimit = visibleTail.scope === tailScopeKey ? visibleTail.count : DONE_PAGE_SIZE;

  const activeDevices =
    effectiveDeviceFilter === "all"
      ? deviceSplit.allDevices
      : deviceSplit.allDevices.filter((device) => device.environmentId === effectiveDeviceFilter);

  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const normalizedQuery = query.trim().toLowerCase();

  const visibleThreads = filterSidebarV2VisibleThreads(threads, null, delegatedUnderParent);

  const olderSettledShelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({
      environmentIds: activeDevices.map((device) => device.environmentId),
      scopedProjectKeys: projectFilterKey !== null ? new Set([projectFilterKey]) : null,
    }),
    expanded: true,
    visibleCount: visibleLimit,
  });

  const sortedSettledInScope = sortDoneThreads(
    visibleThreads.filter((thread) => {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      if (isSidebarThreadClaimed(claimedThreadKeys, thread.environmentId, key)) return false;
      if (thread.settledOverride !== "settled") return false;
      if (effectiveDeviceFilter !== "all" && thread.environmentId !== effectiveDeviceFilter) {
        return false;
      }
      if (
        projectFilterKey !== null &&
        `${thread.environmentId}:${thread.projectId}` !== projectFilterKey
      ) {
        return false;
      }
      if (providerFilter !== null && resolveOverviewProvider(thread).id !== providerFilter) {
        return false;
      }
      return true;
    }),
  );

  const listedSettled = sortedSettledInScope.filter((thread) => olderSettledShelf.isListed(thread));
  const olderSettledFailed = useOlderSettledShelfGrowth(olderSettledShelf, listedSettled);
  const unloadedSettledCount = olderSettledShelf.unloadedCount(visibleThreads);

  const renderedThreads =
    normalizedQuery.length > 0
      ? sortedSettledInScope.filter((thread) => {
          const projectName =
            projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.title ?? "";
          const haystack = `${thread.title} ${projectName}`.toLowerCase();
          return haystack.includes(normalizedQuery);
        })
      : listedSettled.slice(0, visibleLimit);

  const totalSettledCount =
    normalizedQuery.length > 0 || providerFilter !== null
      ? renderedThreads.length
      : sortedSettledInScope.length + unloadedSettledCount;
  const remainingCount =
    normalizedQuery.length > 0
      ? unloadedSettledCount
      : providerFilter !== null
        ? Math.max(0, listedSettled.length - renderedThreads.length) + unloadedSettledCount
        : Math.max(0, totalSettledCount - renderedThreads.length);

  const sections = activeDevices
    .map((device) => ({
      device,
      threads: renderedThreads.filter((thread) => thread.environmentId === device.environmentId),
    }))
    .filter((section) => section.threads.length > 0);

  const handleLoadMore = () => {
    if (olderSettledShelf.loading) return;
    olderSettledShelf.retry();
    if (!olderSettledFailed) {
      setVisibleTail({
        scope: tailScopeKey,
        count: visibleLimit + DONE_PAGE_SIZE,
      });
    }
  };

  const openThread = (ref: ScopedThreadRef) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  };

  const body = (
    <div
      data-testid="done-archive-content"
      className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-6 py-6">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-8 min-w-48 flex-1 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs text-muted-foreground focus-within:border-ring">
            <SearchIcon className="size-3.5 shrink-0" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t.doneSearchPlaceholder}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </label>

          {variant === "standalone" && deviceSplit.allDevices.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setLocalDeviceFilter("all")}
                className={cn(
                  "cursor-pointer rounded-lg px-2.5 py-1 text-xs transition-colors",
                  effectiveDeviceFilter === "all"
                    ? "bg-secondary font-medium text-foreground"
                    : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                )}
              >
                {t.overviewAllDevices}
              </button>
              {deviceSplit.allDevices.map((device) => (
                <button
                  key={device.environmentId}
                  type="button"
                  onClick={() => setLocalDeviceFilter(device.environmentId)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs transition-colors",
                    effectiveDeviceFilter === device.environmentId
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                  )}
                >
                  <EnvironmentMachineIcon kind={device.machine} className="size-3 opacity-80" />
                  <span>{device.label}</span>
                </button>
              ))}
            </div>
          ) : variant === "embedded" && totalSettledCount > 0 ? (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {t.doneCount(totalSettledCount)}
            </span>
          ) : null}
        </div>

        {sections.length === 0 && !olderSettledShelf.loading ? (
          <div
            data-testid="done-empty-state"
            className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 px-6 py-14 text-center"
          >
            <CheckCircle2Icon className="mb-3 size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">{t.doneEmptyTitle}</p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">{t.doneEmptyDesc}</p>
          </div>
        ) : (
          <>
            {sections.map((section) => (
              <section
                key={section.device.environmentId}
                data-testid={`done-device-section-${section.device.environmentId}`}
                className="flex flex-col gap-2"
              >
                {deviceSplit.allDevices.length > 1 ? (
                  <div className="flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
                    <EnvironmentMachineIcon
                      kind={section.device.machine}
                      className="size-3.5 opacity-80"
                    />
                    <span className="text-foreground">{section.device.label}</span>
                    {section.device.primary ? <span>{t.primaryDeviceBadge}</span> : null}
                    <span className="ml-auto tabular-nums">{section.threads.length}</span>
                  </div>
                ) : null}

                <div className="overflow-hidden rounded-xl border border-border bg-card">
                  {section.threads.map((thread) => {
                    const ref = scopeThreadRef(thread.environmentId, thread.id);
                    const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
                    const dateText = formatShortDate(resolveDoneThreadTimestamp(thread));
                    return (
                      <div
                        key={scopedThreadKey(ref)}
                        className="group flex items-center gap-2 border-b border-border/60 px-3.5 py-2.5 last:border-b-0 hover:bg-secondary/40"
                      >
                        <button
                          type="button"
                          onClick={() => openThread(ref)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left outline-none"
                        >
                          <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                            {thread.title}
                          </span>
                          {project ? (
                            <span className="shrink-0 truncate text-xs text-muted-foreground">
                              {project.isScratch ? t.sidebarChatsLabel : project.title}
                            </span>
                          ) : null}
                          {dateText ? (
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground/80">
                              {dateText}
                            </span>
                          ) : null}
                          <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                        </button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => void unsettleThread(ref)}
                          aria-label={t.doneRestoreAction}
                        >
                          <RotateCcwIcon aria-hidden />
                          <span>{t.doneRestoreAction}</span>
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}

            {olderSettledShelf.loading || remainingCount > 0 || olderSettledFailed ? (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="done-load-more"
                  disabled={olderSettledShelf.loading}
                  onClick={handleLoadMore}
                >
                  <ChevronDownIcon className="size-3.5" aria-hidden />
                  <span>
                    {olderSettledShelf.loading
                      ? t.doneLoadingMore
                      : olderSettledFailed
                        ? t.doneLoadFailedRetry
                        : t.doneLoadMore(remainingCount)}
                  </span>
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );

  if (variant === "embedded") {
    return body;
  }

  return (
    <SidebarInset className="flex min-h-0 flex-1 flex-col">
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <CheckCircle2Icon className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="truncate text-sm font-medium text-foreground">{t.doneTitle}</h1>
          {totalSettledCount > 0 ? (
            <span className="text-xs text-muted-foreground">{t.doneCount(totalSettledCount)}</span>
          ) : null}
        </div>
      </WorkspacePageHeader>

      {body}
    </SidebarInset>
  );
}

export default function WorkspaceDonePage() {
  return <DoneArchiveView variant="standalone" />;
}
