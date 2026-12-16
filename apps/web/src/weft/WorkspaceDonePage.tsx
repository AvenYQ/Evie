import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRightIcon, CheckCircle2Icon, RotateCcwIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { filterSidebarV2VisibleThreads } from "../components/Sidebar.logic";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useThreadActions } from "../hooks/useThreadActions";
import { cn } from "../lib/utils";
import { useClaimedSidebarThreadKeys } from "../product/sidebarThreadClaims";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "../state/entities";
import { useWeftMessages } from "./i18n";
import { useSidebarDeviceSplit } from "./sidebarDeviceSplit";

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

export default function WorkspaceDonePage() {
  const t = useWeftMessages();
  const navigate = useNavigate();
  const deviceSplit = useSidebarDeviceSplit();
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const claimedThreadKeys = useClaimedSidebarThreadKeys();
  const { unsettleThread } = useThreadActions();

  const [query, setQuery] = useState("");
  const [deviceFilter, setDeviceFilter] = useState<EnvironmentId | "all">("all");

  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const normalizedQuery = query.trim().toLowerCase();

  const settledThreads = filterSidebarV2VisibleThreads(threads, null, delegatedUnderParent)
    .filter((thread) => {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      if (claimedThreadKeys.has(key)) return false;
      if (thread.settledOverride !== "settled") return false;
      if (deviceFilter !== "all" && thread.environmentId !== deviceFilter) return false;
      if (normalizedQuery.length > 0) {
        const projectName =
          projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.title ?? "";
        const haystack = `${thread.title} ${projectName}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return false;
      }
      return true;
    })
    .toSorted((left, right) => {
      const leftMs = Date.parse(left.updatedAt ?? left.createdAt) || 0;
      const rightMs = Date.parse(right.updatedAt ?? right.createdAt) || 0;
      return rightMs - leftMs;
    });

  const activeDevices =
    deviceFilter === "all"
      ? deviceSplit.allDevices
      : deviceSplit.allDevices.filter((device) => device.environmentId === deviceFilter);

  const sections = activeDevices
    .map((device) => ({
      device,
      threads: settledThreads.filter((thread) => thread.environmentId === device.environmentId),
    }))
    .filter((section) => section.threads.length > 0);

  const openThread = (ref: ScopedThreadRef) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  };

  return (
    <SidebarInset className="flex min-h-0 flex-1 flex-col">
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <CheckCircle2Icon className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="truncate text-sm font-medium text-foreground">{t.doneTitle}</h1>
          {settledThreads.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              {t.doneCount(settledThreads.length)}
            </span>
          ) : null}
        </div>
      </WorkspacePageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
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

            {deviceSplit.allDevices.length > 1 ? (
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDeviceFilter("all")}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-1 text-xs transition-colors",
                    deviceFilter === "all"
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
                    onClick={() => setDeviceFilter(device.environmentId)}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs transition-colors",
                      deviceFilter === device.environmentId
                        ? "bg-secondary font-medium text-foreground"
                        : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                    )}
                  >
                    <EnvironmentMachineIcon kind={device.machine} className="size-3 opacity-80" />
                    <span>{device.label}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {sections.length === 0 ? (
            <div
              data-testid="done-empty-state"
              className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 px-6 py-14 text-center"
            >
              <CheckCircle2Icon className="mb-3 size-6 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">{t.doneEmptyTitle}</p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">{t.doneEmptyDesc}</p>
            </div>
          ) : (
            sections.map((section) => (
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
                    const dateText = formatShortDate(thread.updatedAt ?? thread.createdAt);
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
            ))
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
