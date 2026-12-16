import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  MessageSquareIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";

import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import { filterPublicProjects, useSidebarProjectClaims } from "../product/sidebarProjectClaims";
import { useClaimedSidebarThreadKeys } from "../product/sidebarThreadClaims";
import {
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
} from "../state/entities";
import { useUiStateStore } from "../uiStateStore";
import { useWeftMessages, type WeftMessages } from "./i18n";
import { useSidebarDeviceSplit, type SidebarDeviceConnectionStatus } from "./sidebarDeviceSplit";
import {
  buildWorkspaceOverviewSnapshot,
  type OverviewFilterMode,
  type OverviewProjectCard,
  type OverviewThreadItem,
  type OverviewThreadUrgency,
} from "./workspaceOverview.logic";

const MAX_THREADS_PER_CARD = 4;

const CONNECTION_DOT_CLASS: Readonly<Record<SidebarDeviceConnectionStatus, string>> = {
  online: "bg-success/80",
  connecting: "bg-info/80 animate-pulse",
  outdated: "bg-warning/85",
  offline: "bg-muted-foreground/45",
};

function urgencyLabel(urgency: OverviewThreadUrgency, t: WeftMessages): string {
  switch (urgency) {
    case "approval":
      return t.overviewStatusApproval;
    case "input":
      return t.overviewStatusInput;
    case "request":
      return t.overviewStatusRequest;
    case "failed":
      return t.overviewStatusFailed;
    case "working":
      return t.overviewStatusWorking;
    case "unread":
      return t.overviewStatusUnread;
    case "idle":
      return t.overviewStatusIdle;
  }
}

function urgencyDotClass(urgency: OverviewThreadUrgency): string {
  switch (urgency) {
    case "approval":
    case "input":
    case "request":
      return "bg-warning ring-2 ring-warning/25";
    case "failed":
      return "bg-error";
    case "working":
      return "bg-info animate-pulse";
    case "unread":
      return "bg-success";
    case "idle":
      return "bg-muted-foreground/35";
  }
}

function formatCompactAge(timestampMs: number, nowMs: number, isZh: boolean): string {
  if (!(timestampMs > 0)) return "";
  const deltaSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (deltaSec < 60) return isZh ? "刚刚" : "just now";
  const mins = Math.floor(deltaSec / 60);
  if (mins < 60) return isZh ? `${mins} 分钟前` : `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return isZh ? `${hours} 小时前` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return isZh ? `${days} 天前` : `${days}d`;
}

function formatWorkingDuration(startedAt: string | null, nowMs: number): string | null {
  if (!startedAt) return null;
  const startedMs = Date.parse(startedAt);
  if (Number.isNaN(startedMs)) return null;
  const deltaSec = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  if (deltaSec < 60) return "<1m";
  const mins = Math.floor(deltaSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

function OverviewProjectCardView(props: {
  readonly card: OverviewProjectCard;
  readonly nowMs: number;
  readonly isZh: boolean;
  readonly onOpenThread: (item: OverviewThreadItem) => void;
  readonly onNewThread: (card: OverviewProjectCard) => void;
}) {
  const t = useWeftMessages();
  const [expanded, setExpanded] = useState(false);
  const { card, nowMs, isZh } = props;
  const visibleThreads = expanded ? card.threads : card.threads.slice(0, MAX_THREADS_PER_CARD);
  const hiddenCount = Math.max(0, card.threads.length - MAX_THREADS_PER_CARD);

  return (
    <article
      data-testid={`overview-project-card-${card.key}`}
      className="flex flex-col overflow-hidden rounded-xl border border-border/75 bg-card/55 transition-colors hover:border-border"
    >
      <div className="flex items-center gap-2.5 border-b border-border/45 px-4 py-3">
        <span className="flex size-5 shrink-0 items-center justify-center">
          {card.project.isScratch ? (
            <MessageSquareIcon className="size-3.5 text-muted-foreground" aria-hidden />
          ) : (
            <ProjectFavicon project={card.project} />
          )}
        </span>
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {card.project.isScratch ? t.overviewScratchProject : card.project.title}
        </h3>
        <div className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground">
          {card.counts.attention > 0 ? (
            <span className="inline-flex items-center gap-1 text-warning">
              <span aria-hidden className="size-1.5 rounded-full bg-warning" />
              {card.counts.attention}
            </span>
          ) : null}
          {card.counts.working > 0 ? (
            <span className="inline-flex items-center gap-1 text-info">
              <span aria-hidden className="size-1.5 rounded-full bg-info" />
              {card.counts.working}
            </span>
          ) : null}
          {card.counts.unread > 0 ? (
            <span className="inline-flex items-center gap-1 text-success">
              <span aria-hidden className="size-1.5 rounded-full bg-success" />
              {card.counts.unread}
            </span>
          ) : null}
          {card.counts.totalActive === 0 && card.totalOpenThreadCount > 0 ? (
            <span className="text-2xs text-muted-foreground/75">
              {t.overviewThreadCount(card.totalOpenThreadCount)}
            </span>
          ) : null}
          <button
            type="button"
            aria-label={`${t.overviewNewThread}: ${card.project.title}`}
            onClick={() => props.onNewThread(card)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <PlusIcon className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      {visibleThreads.length > 0 ? (
        <ul className="divide-y divide-border/35">
          {visibleThreads.map((item) => {
            const workingDur =
              item.urgency === "working"
                ? formatWorkingDuration(item.workingStartedAt, nowMs)
                : null;
            const trailingMeta =
              item.urgency === "working"
                ? workingDur
                  ? `${t.overviewStatusWorking} · ${workingDur}`
                  : t.overviewStatusWorking
                : item.urgency === "idle"
                  ? formatCompactAge(item.sortTimestampMs, nowMs, isZh)
                  : urgencyLabel(item.urgency, t);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => props.onOpenThread(item)}
                  className="group/row flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-accent/45 focus-visible:bg-accent/45 focus-visible:outline-none"
                >
                  <span
                    aria-hidden
                    className={cn("size-1.5 shrink-0 rounded-full", urgencyDotClass(item.urgency))}
                  />
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-sm",
                      item.urgency === "idle"
                        ? "text-muted-foreground"
                        : "font-medium text-foreground",
                    )}
                  >
                    {item.thread.title}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {trailingMeta}
                  </span>
                  <ArrowUpRightIcon
                    aria-hidden
                    className="size-3.5 shrink-0 text-muted-foreground/60 opacity-0 transition-opacity group-hover/row:opacity-100"
                  />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="px-4 py-3 text-xs text-muted-foreground/75">
          {t.overviewNoActiveInProject}
        </div>
      )}

      {hiddenCount > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="flex items-center justify-center gap-1 border-t border-border/40 py-2 text-xs text-muted-foreground transition-colors hover:bg-accent/35 hover:text-foreground cursor-pointer"
        >
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
          />
          {expanded ? t.overviewShowLess : t.overviewShowMore(hiddenCount)}
        </button>
      ) : null}
    </article>
  );
}

export default function WorkspaceOverviewPage() {
  const t = useWeftMessages();
  const isZh = t.overviewTitle === "进行中总览";
  const navigate = useNavigate();
  const { handleNewThread } = useHandleNewThread();
  const nowIso = useNowMinute();
  const parsedNowMs = Date.parse(nowIso);
  const nowMs = Number.isNaN(parsedNowMs) ? 0 : parsedNowMs;

  const [filter, setFilter] = useState<OverviewFilterMode>("active");
  const [deviceFilter, setDeviceFilter] = useState<EnvironmentId | "all">("all");

  const deviceSplit = useSidebarDeviceSplit();
  const allProjects = useProjects();
  const serverConfigs = useServerConfigs();
  const projectClaims = useSidebarProjectClaims();
  const projects = filterPublicProjects(allProjects, projectClaims, serverConfigs);
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const claimedThreadKeys = useClaimedSidebarThreadKeys();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);

  const effectiveDeviceFilter =
    deviceFilter === "all" ||
    deviceSplit.allDevices.some((device) => device.environmentId === deviceFilter)
      ? deviceFilter
      : "all";

  const snapshot = buildWorkspaceOverviewSnapshot({
    devices: deviceSplit.allDevices,
    projects,
    threads,
    delegatedUnderParent,
    claimedThreadKeys,
    localLastVisitedAtById,
    filter,
    deviceFilter: effectiveDeviceFilter,
    nowIso,
  });

  const openThread = (item: OverviewThreadItem) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: {
        environmentId: item.thread.environmentId,
        threadId: item.thread.id,
      },
    });
  };

  const startThreadInCard = (card: OverviewProjectCard) => {
    void handleNewThread(scopeProjectRef(card.project.environmentId, card.project.id));
  };

  const summaryParts: Array<{
    readonly key: string;
    readonly label: string;
    readonly dot?: string;
  }> = [];
  if (snapshot.counts.attention > 0) {
    summaryParts.push({
      key: "attention",
      label: t.overviewSummaryAttention(snapshot.counts.attention),
      dot: "bg-warning",
    });
  }
  if (snapshot.counts.working > 0) {
    summaryParts.push({
      key: "working",
      label: t.overviewSummaryWorking(snapshot.counts.working),
      dot: "bg-info",
    });
  }
  if (snapshot.counts.unread > 0) {
    summaryParts.push({
      key: "unread",
      label: t.overviewSummaryUnread(snapshot.counts.unread),
      dot: "bg-success",
    });
  }

  const showEmpty =
    (filter === "active" && snapshot.deviceSections.length === 0) ||
    (filter === "attention" && snapshot.attentionItems.length === 0);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none isolate">
      <div
        data-testid="workspace-overview-page"
        className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
      >
        <WorkspacePageHeader
          electron={isElectron}
          className="justify-between gap-3 border-b border-border/60"
        >
          <div className="flex min-w-0 items-center gap-3 [-webkit-app-region:no-drag]">
            <h1 className="truncate text-sm font-medium text-foreground">{t.overviewTitle}</h1>
            <div className="hidden items-center gap-2.5 text-xs text-muted-foreground sm:flex">
              {summaryParts.length > 0 ? (
                summaryParts.map((part) => (
                  <span key={part.key} className="inline-flex items-center gap-1.5 tabular-nums">
                    {part.dot ? (
                      <span aria-hidden className={cn("size-1.5 rounded-full", part.dot)} />
                    ) : null}
                    {part.label}
                  </span>
                ))
              ) : (
                <span className="text-muted-foreground/75">{t.overviewSummaryQuiet}</span>
              )}
            </div>
          </div>

          <div
            role="tablist"
            aria-label={t.overviewTitle}
            className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted/60 p-0.5 [-webkit-app-region:no-drag]"
          >
            {(
              [
                ["active", t.overviewFilterActive],
                ["attention", t.overviewFilterAttention],
                ["all-projects", t.overviewFilterAllProjects],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={filter === mode}
                data-testid={`overview-filter-${mode}`}
                onClick={() => setFilter(mode)}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 text-xs transition-colors",
                  filter === mode
                    ? "bg-background font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </WorkspacePageHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 scrollbar-gutter-both sm:px-8">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-7">
            {deviceSplit.allDevices.length > 1 ? (
              <div
                data-testid="overview-device-filter-bar"
                className="flex flex-wrap items-center gap-1.5"
              >
                <button
                  type="button"
                  onClick={() => setDeviceFilter("all")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                    effectiveDeviceFilter === "all"
                      ? "border-foreground/20 bg-accent font-medium text-foreground"
                      : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                  )}
                >
                  {t.overviewAllDevices}
                </button>
                {deviceSplit.allDevices.map((device) => (
                  <button
                    key={device.environmentId}
                    type="button"
                    data-testid={`overview-device-pill-${device.environmentId}`}
                    onClick={() => setDeviceFilter(device.environmentId)}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                      effectiveDeviceFilter === device.environmentId
                        ? "border-foreground/20 bg-accent font-medium text-foreground"
                        : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                    )}
                  >
                    <EnvironmentMachineIcon kind={device.machine} className="size-3.5 opacity-75" />
                    <span>{device.label}</span>
                    <span
                      aria-hidden
                      className={cn("size-1.5 rounded-full", CONNECTION_DOT_CLASS[device.status])}
                    />
                  </button>
                ))}
              </div>
            ) : null}

            {filter !== "all-projects" && snapshot.attentionItems.length > 0 ? (
              <section
                data-testid="overview-attention-section"
                aria-label={t.overviewNeedsAttention}
                className="flex flex-col gap-2.5"
              >
                <div className="flex items-center gap-2 px-0.5">
                  <span aria-hidden className="size-2 rounded-full bg-warning" />
                  <h2 className="text-xs font-medium tracking-wide text-muted-foreground">
                    {t.overviewNeedsAttention}
                  </h2>
                  <span className="text-xs tabular-nums text-muted-foreground/70">
                    {snapshot.attentionItems.length}
                  </span>
                </div>
                <ul className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/80 bg-card/65">
                  {snapshot.attentionItems.map((item) => (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={() => openThread(item)}
                        className="group/attn flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/45 focus-visible:bg-accent/45 focus-visible:outline-none"
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "size-2 shrink-0 rounded-full",
                            urgencyDotClass(item.urgency),
                          )}
                        />
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {item.thread.title}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            <span>
                              {item.project
                                ? item.project.isScratch
                                  ? t.overviewScratchProject
                                  : item.project.title
                                : t.overviewScratchProject}
                            </span>
                            {deviceSplit.isSplit ? (
                              <>
                                <span aria-hidden className="opacity-45">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <EnvironmentMachineIcon
                                    kind={item.device.machine}
                                    className="size-3 opacity-70"
                                  />
                                  {item.device.label}
                                </span>
                              </>
                            ) : null}
                            <span aria-hidden className="opacity-45">
                              ·
                            </span>
                            <span>{formatCompactAge(item.sortTimestampMs, nowMs, isZh)}</span>
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-medium text-muted-foreground">
                          {urgencyLabel(item.urgency, t)}
                        </span>
                        <ArrowUpRightIcon
                          aria-hidden
                          className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform group-hover/attn:translate-x-0.5 group-hover/attn:-translate-y-0.5"
                        />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {showEmpty ? (
              <div
                data-testid="overview-empty-state"
                className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/75 px-6 py-16 text-center"
              >
                <div className="flex size-10 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
                  {filter === "attention" ? (
                    <CheckCircle2Icon className="size-5" aria-hidden />
                  ) : (
                    <ActivityIcon className="size-5" aria-hidden />
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium text-foreground">
                    {filter === "attention" ? t.overviewNoAttentionTitle : t.overviewAllQuietTitle}
                  </p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    {filter === "attention" ? t.overviewNoAttentionDesc : t.overviewAllQuietDesc}
                  </p>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setFilter("all-projects")}>
                    {t.overviewViewAllProjects}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void navigate({ to: "/$", params: { _splat: "todos" } })}
                  >
                    {t.overviewOpenTodos}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-7">
                {snapshot.deviceSections.map((section) => {
                  const statusLabel =
                    section.device.status === "offline"
                      ? t.deviceOffline
                      : section.device.status === "connecting"
                        ? t.deviceConnecting
                        : section.device.status === "outdated"
                          ? t.deviceOutdated
                          : null;
                  return (
                    <section
                      key={section.device.environmentId}
                      data-testid={`overview-device-section-${section.device.environmentId}`}
                      className="flex flex-col gap-3"
                    >
                      <div className="flex items-center gap-2 px-0.5">
                        <EnvironmentMachineIcon
                          kind={section.device.machine}
                          className="size-3.5 text-muted-foreground"
                        />
                        <h2 className="text-xs font-medium text-muted-foreground">
                          {section.device.label}
                        </h2>
                        <span
                          aria-hidden
                          className={cn(
                            "size-1.5 rounded-full",
                            CONNECTION_DOT_CLASS[section.device.status],
                          )}
                        />
                        {statusLabel ? (
                          <span className="text-2xs text-muted-foreground/75">{statusLabel}</span>
                        ) : null}
                        {section.device.primary && deviceSplit.isSplit ? (
                          <span className="text-2xs text-muted-foreground/65">
                            {t.primaryDeviceBadge}
                          </span>
                        ) : null}
                      </div>

                      {section.projectCards.length > 0 ? (
                        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
                          {section.projectCards.map((card) => (
                            <OverviewProjectCardView
                              key={card.key}
                              card={card}
                              nowMs={nowMs}
                              isZh={isZh}
                              onOpenThread={openThread}
                              onNewThread={startThreadInCard}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="px-1 text-xs text-muted-foreground/75">
                          {t.noProjectsOnDevice}
                        </p>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
