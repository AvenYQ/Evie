import { useAtomValue } from "@effect/atom-react";
import { secondTick } from "@t3tools/client-runtime/clock";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { resolveOlderSettledScopes } from "@t3tools/client-runtime/state/thread-list";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useLocale } from "gt-react";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  Columns2Icon,
  FolderIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  PlusIcon,
  RotateCcwIcon,
  Rows3Icon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { filterSidebarV2VisibleThreads } from "../components/Sidebar.logic";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useNowMinute } from "../hooks/useNowMinute";
import { useThreadActions } from "../hooks/useThreadActions";
import { isEditableFocused } from "../lib/editableFocus";
import { cn } from "../lib/utils";
import { filterPublicProjects, useSidebarProjectClaims } from "../product/sidebarProjectClaims";
import {
  isSidebarThreadClaimed,
  useClaimedSidebarThreadKeys,
} from "../product/sidebarThreadClaims";
import {
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
  useThreadProjection,
} from "../state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { primaryServerSettingsAtom } from "../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useUiStateStore } from "../uiStateStore";
import {
  resolveDedicatedAssistModelSelectionForEnvironment,
  resolveEffectiveTranslationLocale,
  useEvieAssistConfig,
} from "./evieAssistConfig";
import { useWeftMessages } from "./i18n";
import { OverviewDoneStagePane, type DoneStageThreadEntry } from "./OverviewDoneStagePane";
import { OverviewInlinePanel } from "./OverviewInlinePanel";
import { OverviewPriorityPicker, OverviewProviderIcon } from "./OverviewPriorityGlyph";
import { OverviewStagePane, type OverviewStageViewMode } from "./OverviewStagePane";
import { OverviewStatusGlyph } from "./OverviewStatusGlyph";
import { OverviewTriageMemoryPopover } from "./OverviewTriageMemoryPopover";
import {
  resolveOverviewThreadPriority,
  type OverviewAiPriorityLevel,
  type OverviewPriorityLevel,
  type ResolvedThreadPriority,
} from "./overviewTriage.logic";
import {
  addOverviewTriageRule,
  clearManualThreadPriority,
  setManualThreadPriority,
  syncOverviewTriageWithServer,
  useOverviewTriageState,
} from "./overviewTriageStore";
import { computeAwayRecap, type AwayRecapSnapshot } from "./overviewAwayRecap.logic";
import { SnapShotsTipCard } from "./SnapShotsTipCard";
import { useSidebarDeviceSplit, type SidebarDeviceConnectionStatus } from "./sidebarDeviceSplit";
import { ensureThreadRecap, useThreadRecapStore } from "./threadRecapStore";
import { useOverviewAutoTriage } from "./useOverviewAutoTriage";
import {
  buildWorkspaceOverviewSnapshot,
  canRowQuickSettle,
  canStageSettle,
  extractProjectionLiveSummary,
  extractShellActivityLine,
  formatCompactAge,
  formatElapsedClock,
  groupDoneThreadsByTime,
  isAttentionUrgency,
  resolveDoneThreadTimestamp,
  resolveOverviewProvider,
  resolveOverviewSelectionKey,
  resolveSelectionAfterRemoval,
  sortDoneThreads,
  type DoneTimeGroupKey,
  type OverviewLayoutMode,
  type OverviewProjectCard,
  type OverviewProjectFilterOption,
  type OverviewProviderFilterOption,
  type OverviewQueueBucket,
  type OverviewSelectionState,
  type OverviewThreadItem,
} from "./workspaceOverview.logic";

const LAYOUT_STORAGE_KEY = "evie:overview-layout:v2";
const STAGE_MODE_STORAGE_KEY = "evie:overview-stage-mode:v1";
const MAX_THREADS_PER_PROJECT_CARD = 5;
const SNOOZE_DURATION_MS = 60 * 60 * 1000;
const DONE_PAGE_SIZE = 50;

const CONNECTION_DOT_CLASS: Readonly<Record<SidebarDeviceConnectionStatus, string>> = {
  online: "bg-success/80",
  connecting: "bg-info/80 animate-pulse",
  outdated: "bg-warning/85",
  offline: "bg-muted-foreground/45",
};

const noopSubscribe = () => () => {};

function readInitialLayoutMode(): OverviewLayoutMode {
  if (typeof window === "undefined") return "split";
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw === "split" || raw === "stream" || raw === "projects") return raw;
  } catch {
    // Ignore restricted storage environments.
  }
  return "split";
}

function writeLayoutMode(mode: OverviewLayoutMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, mode);
  } catch {
    // Ignore restricted storage environments.
  }
}

function readInitialStageMode(): OverviewStageViewMode {
  if (typeof window === "undefined") return "card";
  try {
    const raw = window.localStorage.getItem(STAGE_MODE_STORAGE_KEY);
    if (raw === "card" || raw === "chat") return raw;
  } catch {
    // Ignore restricted storage environments.
  }
  return "card";
}

function writeStageMode(mode: OverviewStageViewMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAGE_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore restricted storage environments.
  }
}

function useLiveSecondMs(active: boolean, fallbackMs: number): number {
  const tickMs = useSyncExternalStore(
    active ? secondTick.subscribe : noopSubscribe,
    active ? secondTick.getSnapshot : () => fallbackMs,
    () => fallbackMs,
  );
  return active ? tickMs : fallbackMs;
}

/**
 * Only subscribes to live projection details when the thread is either on the local primary device
 * (already kept alive by runningThreadKeepAliveAtom) or actively selected/expanded, preventing
 * unnecessary remote-environment traffic for unselected background rows.
 */
function useOverviewRowActivityLine(item: OverviewThreadItem, subscribeLive: boolean): string {
  const t = useWeftMessages();
  const ref = subscribeLive ? scopeThreadRef(item.thread.environmentId, item.thread.id) : null;
  const projectionState = useThreadProjection(ref);
  const live = extractProjectionLiveSummary(projectionState?.projection ?? null, item.urgency, t);
  if (live?.verb) return live.verb;
  return extractShellActivityLine(item.thread, item.urgency, t);
}

function OverviewRailRow(props: {
  readonly item: OverviewThreadItem;
  readonly priority: ResolvedThreadPriority;
  readonly scoring: boolean;
  readonly selected: boolean;
  readonly nowMs: number;
  readonly showDeviceName: boolean;
  readonly onSelect: (item: OverviewThreadItem) => void;
  readonly onStop: (item: OverviewThreadItem) => void;
  readonly onSettle: (item: OverviewThreadItem) => void;
  readonly onSelectPriority: (item: OverviewThreadItem, level: OverviewPriorityLevel) => void;
  readonly onResetPriority: (item: OverviewThreadItem) => void;
  readonly onRememberProjectLevel: (
    item: OverviewThreadItem,
    level: OverviewAiPriorityLevel,
  ) => void;
}) {
  const {
    item,
    priority,
    scoring,
    selected,
    nowMs,
    showDeviceName,
    onSelect,
    onStop,
    onSettle,
    onSelectPriority,
    onResetPriority,
    onRememberProjectLevel,
  } = props;
  const t = useWeftMessages();
  const canOperate = useEnvironmentScope(item.thread.environmentId, AuthOrchestrationOperateScope);
  const activityLine = useOverviewRowActivityLine(
    item,
    selected || (item.device.primary && item.urgency === "working"),
  );
  const subtitleLine = priority.headline || activityLine;

  const timeLabel =
    item.urgency === "working"
      ? formatElapsedClock(item.workingStartedAt, nowMs)
      : item.urgency === "unread" || item.urgency === "idle" || item.urgency === "failed"
        ? formatCompactAge(item.sortTimestampMs, nowMs, t)
        : null;

  const provider = resolveOverviewProvider(item.thread, t.overviewOtherProvider);
  const projectLabel = item.project
    ? item.project.isScratch
      ? t.overviewScratchProject
      : item.project.title
    : t.overviewScratchProject;
  const canRememberProject = item.project !== null && !item.project.isScratch;
  const subagentCount = item.thread.runningSubagentCount ?? 0;

  const hasQuickAction =
    canOperate && (item.urgency === "working" || canRowQuickSettle(item.urgency));

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`overview-rail-row-${item.key}`}
      data-weft-overview-row=""
      data-selected={selected ? "true" : "false"}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(item)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(item);
        }
      }}
      className={cn(
        "group/rail relative flex w-full cursor-pointer flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors outline-none",
        "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/60",
        selected ? "bg-foreground/[0.08]" : "hover:bg-foreground/[0.045]",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <OverviewStatusGlyph urgency={item.urgency} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm leading-snug",
            item.urgency === "idle" && !selected
              ? "font-normal text-foreground/85"
              : "font-medium text-foreground",
          )}
        >
          {item.thread.title}
        </span>
        <OverviewPriorityPicker
          priority={priority}
          variant="icon"
          projectTitle={canRememberProject ? projectLabel : null}
          scoring={scoring}
          testId={`overview-rail-priority-${item.key}`}
          onSelectLevel={(level) => onSelectPriority(item, level)}
          onResetAuto={() => onResetPriority(item)}
          onRememberProjectLevel={(level) => onRememberProjectLevel(item, level)}
        />
        {timeLabel ? (
          <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground/75">
            {timeLabel}
          </span>
        ) : null}
      </div>

      {subtitleLine ? (
        <div className="truncate pl-5 text-xs text-muted-foreground">{subtitleLine}</div>
      ) : null}

      <div className="flex min-w-0 items-center gap-1.5 pl-5 text-2xs text-muted-foreground/75">
        <OverviewProviderIcon
          providerId={provider.id}
          label={provider.label}
          className="scale-85 opacity-85"
        />
        <span className="truncate">{projectLabel}</span>
        {showDeviceName ? (
          <>
            <span aria-hidden className="opacity-40">
              ·
            </span>
            <span className="truncate">{item.device.label}</span>
          </>
        ) : null}
        {subagentCount > 0 ? (
          <>
            <span aria-hidden className="opacity-40">
              ·
            </span>
            <span className="shrink-0 tabular-nums">{t.overviewSubagentCount(subagentCount)}</span>
          </>
        ) : null}
      </div>

      {hasQuickAction ? (
        <button
          type="button"
          data-testid={`overview-rail-quick-${item.key}`}
          onClick={(event) => {
            event.stopPropagation();
            if (item.urgency === "working") onStop(item);
            else onSettle(item);
          }}
          className={cn(
            "pointer-events-none absolute right-2 bottom-1.5 cursor-pointer rounded-md border border-border/85 bg-card px-2 py-0.5 text-2xs font-medium text-foreground opacity-0 shadow-2xs transition-opacity",
            "group-hover/rail:pointer-events-auto group-hover/rail:opacity-100 group-focus-within/rail:pointer-events-auto group-focus-within/rail:opacity-100",
            item.urgency === "working"
              ? "hover:border-destructive/40 hover:text-destructive"
              : "hover:bg-muted",
          )}
        >
          {item.urgency === "working" ? t.overviewActionStop : t.overviewActionSettle}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Dream / Linear-inspired high-density 4-column single-row table entry for Focused Stream:
 * [Status + Provider Icon + Project] | [Bold Title + 1-line summary] | [4-bar Priority + Actions] | [Time]
 */
function OverviewStreamRow(props: {
  readonly item: OverviewThreadItem;
  readonly priority: ResolvedThreadPriority;
  readonly scoring: boolean;
  readonly expanded: boolean;
  readonly nowMs: number;
  readonly showDeviceName: boolean;
  readonly onToggleExpand: (key: string) => void;
  readonly onOpenInSplit: (item: OverviewThreadItem) => void;
  readonly onOpenFull: (item: OverviewThreadItem) => void;
  readonly onStop: (item: OverviewThreadItem) => void;
  readonly onSettle: (item: OverviewThreadItem) => void;
  readonly onSelectPriority: (item: OverviewThreadItem, level: OverviewPriorityLevel) => void;
  readonly onResetPriority: (item: OverviewThreadItem) => void;
  readonly onRememberProjectLevel: (
    item: OverviewThreadItem,
    level: OverviewAiPriorityLevel,
  ) => void;
}) {
  const {
    item,
    priority,
    scoring,
    expanded,
    nowMs,
    showDeviceName,
    onToggleExpand,
    onOpenInSplit,
    onOpenFull,
    onStop,
    onSettle,
    onSelectPriority,
    onResetPriority,
    onRememberProjectLevel,
  } = props;
  const t = useWeftMessages();
  const canOperate = useEnvironmentScope(item.thread.environmentId, AuthOrchestrationOperateScope);
  const activityLine = useOverviewRowActivityLine(
    item,
    expanded || (item.device.primary && item.urgency === "working"),
  );
  const summaryLine = priority.headline || activityLine;
  const timeLabel =
    item.urgency === "working"
      ? formatElapsedClock(item.workingStartedAt, nowMs)
      : item.urgency === "unread" || item.urgency === "idle" || item.urgency === "failed"
        ? formatCompactAge(item.sortTimestampMs, nowMs, t)
        : null;
  const provider = resolveOverviewProvider(item.thread, t.overviewOtherProvider);
  const projectLabel = item.project
    ? item.project.isScratch
      ? t.overviewScratchProject
      : item.project.title
    : t.overviewScratchProject;
  const canRememberProject = item.project !== null && !item.project.isScratch;

  return (
    <div
      data-testid={`overview-stream-item-${item.key}`}
      className="border-b border-border/50 last:border-b-0"
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={() => onToggleExpand(item.key)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onToggleExpand(item.key);
          }
        }}
        className="group/srow flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.045] focus-visible:outline-none"
      >
        {/* Column 1: Fixed-width Agent + Project */}
        <div className="flex w-36 shrink-0 items-center gap-2 sm:w-44">
          <OverviewStatusGlyph urgency={item.urgency} />
          <OverviewProviderIcon providerId={provider.id} label={provider.label} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-xs font-medium text-foreground/85">{projectLabel}</span>
            {showDeviceName ? (
              <span className="truncate text-3xs text-muted-foreground/75">
                {item.device.label}
              </span>
            ) : null}
          </div>
        </div>

        {/* Column 2: Single-line Bold Title + Muted Summary */}
        <div className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden">
          <span className="max-w-[55%] shrink-0 truncate text-sm leading-snug font-medium text-foreground">
            {item.thread.title}
          </span>
          {summaryLine ? (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {summaryLine}
            </span>
          ) : null}
        </div>

        {/* Column 3: Interactive 4-bar Priority + Quick Actions */}
        <div className="flex shrink-0 items-center gap-1">
          <OverviewPriorityPicker
            priority={priority}
            variant="icon"
            projectTitle={canRememberProject ? projectLabel : null}
            scoring={scoring}
            testId={`overview-stream-priority-${item.key}`}
            onSelectLevel={(level) => onSelectPriority(item, level)}
            onResetAuto={() => onResetPriority(item)}
            onRememberProjectLevel={(level) => onRememberProjectLevel(item, level)}
          />
          {canRowQuickSettle(item.urgency) && canOperate ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onSettle(item);
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-background px-2 py-0.5 text-2xs font-medium text-foreground opacity-0 transition-opacity group-hover/srow:opacity-100 focus-visible:opacity-100 hover:bg-muted"
            >
              <CheckIcon className="size-3" aria-hidden />
              {t.overviewActionSettle}
            </button>
          ) : null}
          <button
            type="button"
            aria-label={t.overviewActionOpenFull}
            onClick={(event) => {
              event.stopPropagation();
              onOpenFull(item);
            }}
            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </button>
        </div>

        {/* Column 4: Right-aligned tabular time */}
        <div className="w-12 shrink-0 text-right font-mono text-2xs tabular-nums text-muted-foreground/80">
          {timeLabel ?? ""}
        </div>
      </div>

      {expanded ? (
        <OverviewInlinePanel
          item={item}
          onOpenInSplit={onOpenInSplit}
          onOpenFull={onOpenFull}
          onStop={onStop}
          onSettle={onSettle}
        />
      ) : null}
    </div>
  );
}

function OverviewProjectCardView(props: {
  readonly card: OverviewProjectCard;
  readonly nowMs: number;
  readonly onOpenInSplit: (item: OverviewThreadItem) => void;
  readonly onOpenFull: (item: OverviewThreadItem) => void;
  readonly onSettle: (item: OverviewThreadItem) => void;
  readonly onNewThread: (card: OverviewProjectCard) => void;
}) {
  const t = useWeftMessages();
  const [expanded, setExpanded] = useState(false);
  const { card, nowMs } = props;
  const canOperate = useEnvironmentScope(card.device.environmentId, AuthOrchestrationOperateScope);
  const visibleThreads = expanded
    ? card.threads
    : card.threads.slice(0, MAX_THREADS_PER_PROJECT_CARD);
  const hiddenCount = Math.max(0, card.threads.length - MAX_THREADS_PER_PROJECT_CARD);

  return (
    <article
      data-testid={`overview-project-card-${card.key}`}
      className="flex flex-col overflow-hidden rounded-xl border border-border/75 bg-card/70 transition-colors hover:border-border"
    >
      <div className="flex items-center gap-2.5 border-b border-border/45 px-4 py-2.5">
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
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <PlusIcon className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      {visibleThreads.length > 0 ? (
        <ul className="divide-y divide-border/35">
          {visibleThreads.map((item) => {
            const elapsed =
              item.urgency === "working"
                ? formatElapsedClock(item.workingStartedAt, nowMs)
                : formatCompactAge(item.sortTimestampMs, nowMs, t);
            const fallbackLine = extractShellActivityLine(item.thread, item.urgency, t);
            return (
              <li
                key={item.key}
                className="group/row flex items-center gap-1 pr-2 transition-colors hover:bg-foreground/[0.04]"
              >
                <button
                  type="button"
                  onClick={() => props.onOpenInSplit(item)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2 pr-1 pl-4 text-left focus-visible:outline-none"
                >
                  <OverviewStatusGlyph urgency={item.urgency} />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={cn(
                        "truncate text-sm leading-snug",
                        item.urgency === "idle"
                          ? "text-muted-foreground group-hover/row:text-foreground"
                          : "font-medium text-foreground",
                      )}
                    >
                      {item.thread.title}
                    </span>
                    {fallbackLine ? (
                      <span className="truncate text-2xs text-muted-foreground/80">
                        {fallbackLine}
                      </span>
                    ) : null}
                  </div>
                  {elapsed ? (
                    <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                      {elapsed}
                    </span>
                  ) : null}
                </button>
                {canRowQuickSettle(item.urgency) && canOperate ? (
                  <button
                    type="button"
                    aria-label={t.overviewActionSettle}
                    onClick={() => props.onSettle(item)}
                    className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground/70 opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 hover:bg-foreground/[0.07] hover:text-foreground"
                  >
                    <CheckIcon className="size-3.5" aria-hidden />
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={t.overviewActionOpenFull}
                  onClick={() => props.onOpenFull(item)}
                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground/60 opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 hover:bg-foreground/[0.07] hover:text-foreground"
                >
                  <ArrowUpRightIcon aria-hidden className="size-3.5" />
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
          className="flex cursor-pointer items-center justify-center gap-1 border-t border-border/40 py-2 text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.035] hover:text-foreground"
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

function formatShortDoneDate(iso: string | null | undefined): string {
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

function doneGroupTitle(key: DoneTimeGroupKey, t: ReturnType<typeof useWeftMessages>): string {
  switch (key) {
    case "today":
      return t.doneGroupToday;
    case "yesterday":
      return t.doneGroupYesterday;
    case "this-week":
      return t.doneGroupThisWeek;
    case "earlier":
      return t.doneGroupEarlier;
  }
}

function DoneRailRow(props: {
  readonly entry: DoneStageThreadEntry;
  readonly summaryPreview: string | null;
  readonly selected: boolean;
  readonly showDeviceName: boolean;
  readonly onSelect: (entry: DoneStageThreadEntry) => void;
  readonly onRestore: (entry: DoneStageThreadEntry) => void;
}) {
  const { entry, summaryPreview, selected, showDeviceName, onSelect, onRestore } = props;
  const t = useWeftMessages();
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const provider = resolveOverviewProvider(entry.thread, t.overviewOtherProvider);
  const projectLabel = entry.project
    ? entry.project.isScratch
      ? t.overviewScratchProject
      : entry.project.title
    : t.overviewScratchProject;
  const dateLabel = formatShortDoneDate(resolveDoneThreadTimestamp(entry.thread));

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`done-rail-row-${entry.key}`}
      data-weft-overview-row=""
      data-selected={selected ? "true" : "false"}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(entry)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(entry);
        }
      }}
      className={cn(
        "group/rail relative flex w-full cursor-pointer flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors outline-none",
        "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/60",
        selected ? "bg-foreground/[0.08]" : "hover:bg-foreground/[0.045]",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <CheckCircle2Icon className="size-3.5 shrink-0 text-success/70" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm leading-snug font-medium text-foreground">
          {entry.thread.title}
        </span>
        {dateLabel ? (
          <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground/75">
            {dateLabel}
          </span>
        ) : null}
      </div>

      {summaryPreview ? (
        <div
          data-testid={`done-rail-summary-${entry.key}`}
          className="truncate pl-5 text-xs text-muted-foreground"
        >
          {summaryPreview}
        </div>
      ) : null}

      <div className="flex min-w-0 items-center gap-1.5 pl-5 text-2xs text-muted-foreground/75">
        <OverviewProviderIcon
          providerId={provider.id}
          label={provider.label}
          className="scale-85 opacity-85"
        />
        <span className="truncate">{projectLabel}</span>
        {showDeviceName ? (
          <>
            <span aria-hidden className="opacity-40">
              ·
            </span>
            <span className="truncate">{entry.device.label}</span>
          </>
        ) : null}
      </div>

      {canOperate ? (
        <button
          type="button"
          data-testid={`done-rail-restore-${entry.key}`}
          onClick={(event) => {
            event.stopPropagation();
            onRestore(entry);
          }}
          className={cn(
            "pointer-events-none absolute right-2 bottom-1.5 inline-flex cursor-pointer items-center gap-1 rounded-md border border-border/85 bg-card px-2 py-0.5 text-2xs font-medium text-foreground opacity-0 shadow-2xs transition-opacity hover:bg-muted",
            "group-hover/rail:pointer-events-auto group-hover/rail:opacity-100 group-focus-within/rail:pointer-events-auto group-focus-within/rail:opacity-100",
          )}
        >
          <RotateCcwIcon className="size-2.5" aria-hidden />
          <span>{t.doneRestoreAction}</span>
        </button>
      ) : null}
    </div>
  );
}

export default function WorkspaceOverviewPage(props?: {
  readonly initialBucket?: OverviewQueueBucket;
}) {
  const initialBucket = props?.initialBucket ?? "all";
  const t = useWeftMessages();
  const uiLocale = useLocale();
  const navigate = useNavigate();
  const { handleNewThread } = useHandleNewThread();
  const { settleThread, snoozeThread, unsettleThread } = useThreadActions();
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });

  const nowIso = useNowMinute();
  const parsedNowMs = Date.parse(nowIso);
  const minuteNowMs = Number.isNaN(parsedNowMs) ? 0 : parsedNowMs;

  const [layout, setLayout] = useState<OverviewLayoutMode>(() =>
    initialBucket === "done" ? "split" : readInitialLayoutMode(),
  );
  const [stageMode, setStageMode] = useState<OverviewStageViewMode>(readInitialStageMode);
  const [awayRecap, setAwayRecap] = useState<AwayRecapSnapshot | null>(null);
  const [recentlySettled, setRecentlySettled] = useState<{
    readonly key: string;
    readonly ref: ScopedThreadRef;
    readonly title: string;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Syncs triage memory with SQLite backend on mount.
  useEffect(() => {
    void syncOverviewTriageWithServer();
  }, []);
  const [lastQueueLayout, setLastQueueLayout] = useState<"split" | "stream">(() => {
    const initial = readInitialLayoutMode();
    return initial === "stream" ? "stream" : "split";
  });
  const [bucket, setBucket] = useState<OverviewQueueBucket>(initialBucket);
  const [deviceFilter, setDeviceFilter] = useState<EnvironmentId | "all">("all");
  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  const [providerFilter, setProviderFilter] = useState<string | null>(null);
  const [selection, setSelection] = useState<OverviewSelectionState | null>(null);
  const [activeStageKey, setActiveStageKey] = useState<string | null>(null);
  const [doneQuery, setDoneQuery] = useState("");
  const [doneSelectedKey, setDoneSelectedKey] = useState<string | null>(null);
  const [doneVisibleTail, setDoneVisibleTail] = useState<{
    readonly scope: string;
    readonly count: number;
  }>({ scope: "all|", count: DONE_PAGE_SIZE });
  const [sessionReviewedKeys, setSessionReviewedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [expandedStreamKeys, setExpandedStreamKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [manuallyCollapsedKeys, setManuallyCollapsedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const triageState = useOverviewTriageState();
  const recapStore = useThreadRecapStore();
  const assistConfig = useEvieAssistConfig();
  const targetLocale = resolveEffectiveTranslationLocale(
    assistConfig.translationTargetLocale,
    uiLocale,
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primarySettings = useAtomValue(primaryServerSettingsAtom);
  const providersByEnvironment = useEnvironmentProviders();
  const deviceSplit = useSidebarDeviceSplit();
  const allProjects = useProjects();
  const serverConfigs = useServerConfigs();
  const projectClaims = useSidebarProjectClaims();
  const projects = filterPublicProjects(allProjects, projectClaims, serverConfigs);
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const claimedThreadKeys = useClaimedSidebarThreadKeys();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);

  const isDoneBucket = layout !== "projects" && bucket === "done";
  const activeQueueBucket: "all" | "needs-you" | "working" = bucket === "done" ? "all" : bucket;

  const effectiveDeviceFilter =
    deviceFilter === "all" ||
    deviceSplit.allDevices.some((device) => device.environmentId === deviceFilter)
      ? deviceFilter
      : "all";

  // First pass computes baseline items; resolve each item's 4-level priority (manual > keyword > AI > project > default)
  // so every group sorts strictly by priority before urgency and recency.
  const baseSnapshot = buildWorkspaceOverviewSnapshot({
    devices: deviceSplit.allDevices,
    projects,
    threads,
    delegatedUnderParent,
    claimedThreadKeys,
    localLastVisitedAtById,
    filter: layout === "projects" ? "all-projects" : "active",
    deviceFilter: effectiveDeviceFilter,
    bucket: activeQueueBucket,
    projectFilter,
    providerFilter,
    retainedReviewedKeys: sessionReviewedKeys,
    pinnedNeedsYouKey:
      layout === "split" && activeQueueBucket === "needs-you" ? activeStageKey : null,
    scratchProjectLabel: t.overviewScratchProject,
    otherProviderLabel: t.overviewOtherProvider,
    nowIso,
  });

  const priorityByKey = new Map<string, ResolvedThreadPriority>();
  const priorityScoreByKey: Record<string, number> = {};
  for (const item of [
    ...baseSnapshot.attentionItems,
    ...baseSnapshot.unreadItems,
    ...baseSnapshot.workingItems,
    ...baseSnapshot.idleItems,
  ]) {
    const projectKey = `${item.thread.environmentId}:${item.thread.projectId}`;
    const projectTitle = item.project
      ? item.project.isScratch
        ? t.overviewScratchProject
        : item.project.title
      : t.overviewScratchProject;
    const resolved = resolveOverviewThreadPriority({
      key: item.key,
      urgency: item.urgency,
      threadTitle: item.thread.title,
      projectKey,
      projectTitle,
      activityHint: extractShellActivityLine(item.thread, item.urgency, t),
      state: triageState,
    });
    priorityByKey.set(item.key, resolved);
    priorityScoreByKey[item.key] = resolved.score;
  }

  const snapshot = buildWorkspaceOverviewSnapshot({
    devices: deviceSplit.allDevices,
    projects,
    threads,
    delegatedUnderParent,
    claimedThreadKeys,
    localLastVisitedAtById,
    filter: layout === "projects" ? "all-projects" : "active",
    deviceFilter: effectiveDeviceFilter,
    bucket: activeQueueBucket,
    projectFilter,
    providerFilter,
    retainedReviewedKeys: sessionReviewedKeys,
    pinnedNeedsYouKey:
      layout === "split" && activeQueueBucket === "needs-you" ? activeStageKey : null,
    priorityScoreByKey,
    scratchProjectLabel: t.overviewScratchProject,
    otherProviderLabel: t.overviewOtherProvider,
    nowIso,
  });

  const projectByKey = new Map<string, (typeof allProjects)[number]>(
    allProjects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const deviceById = new Map(
    deviceSplit.allDevices.map((device) => [device.environmentId, device] as const),
  );
  const visibleAllThreads = filterSidebarV2VisibleThreads(threads, null, delegatedUnderParent);
  const allSettledThreads = sortDoneThreads(
    visibleAllThreads.filter((thread) => {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      if (isSidebarThreadClaimed(claimedThreadKeys, thread.environmentId, key)) return false;
      return thread.settledOverride === "settled";
    }),
  );

  const doneActiveDevices =
    effectiveDeviceFilter === "all"
      ? deviceSplit.allDevices
      : deviceSplit.allDevices.filter((device) => device.environmentId === effectiveDeviceFilter);
  const doneTailScopeKey = `${effectiveDeviceFilter}|${projectFilter ?? ""}`;
  const doneVisibleLimit =
    doneVisibleTail.scope === doneTailScopeKey ? doneVisibleTail.count : DONE_PAGE_SIZE;

  const olderSettledShelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({
      environmentIds: doneActiveDevices.map((device) => device.environmentId),
      scopedProjectKeys: projectFilter !== null ? new Set([projectFilter]) : null,
    }),
    expanded: isDoneBucket,
    visibleCount: doneVisibleLimit,
  });

  const doneCountByDeviceId: Record<string, number> = {};
  for (const thread of allSettledThreads) {
    doneCountByDeviceId[thread.environmentId] =
      (doneCountByDeviceId[thread.environmentId] ?? 0) + 1;
  }

  const settledInDeviceScope = allSettledThreads.filter(
    (thread) => effectiveDeviceFilter === "all" || thread.environmentId === effectiveDeviceFilter,
  );

  const doneProjectCounts = new Map<string, number>();
  for (const thread of settledInDeviceScope) {
    const pKey = `${thread.environmentId}:${thread.projectId}`;
    doneProjectCounts.set(pKey, (doneProjectCounts.get(pKey) ?? 0) + 1);
  }
  const doneProjectFilterOptions: OverviewProjectFilterOption[] = Array.from(
    doneProjectCounts.entries(),
  )
    .map(([key, count]) => {
      const project = projectByKey.get(key);
      const envId = key.split(":")[0] as EnvironmentId;
      const device = deviceById.get(envId);
      return {
        key,
        title: project
          ? project.isScratch
            ? t.overviewScratchProject
            : project.title
          : t.overviewScratchProject,
        deviceLabel: device?.label ?? "",
        count,
      };
    })
    .toSorted((a, b) => b.count - a.count || a.title.localeCompare(b.title));

  const settledInProjectScope = settledInDeviceScope.filter(
    (thread) =>
      projectFilter === null || `${thread.environmentId}:${thread.projectId}` === projectFilter,
  );

  const doneProviderMap = new Map<string, { readonly label: string; count: number }>();
  for (const thread of settledInProjectScope) {
    const provider = resolveOverviewProvider(thread, t.overviewOtherProvider);
    const existing = doneProviderMap.get(provider.id);
    if (existing) existing.count += 1;
    else doneProviderMap.set(provider.id, { label: provider.label, count: 1 });
  }
  const doneProviderFilterOptions: OverviewProviderFilterOption[] = Array.from(
    doneProviderMap.entries(),
  )
    .map(([id, info]) => ({ id, label: info.label, count: info.count }))
    .toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const settledInFullFilter = settledInProjectScope.filter(
    (thread) =>
      providerFilter === null ||
      resolveOverviewProvider(thread, t.overviewOtherProvider).id === providerFilter,
  );

  const listedSettled = settledInFullFilter.filter((thread) => olderSettledShelf.isListed(thread));
  const olderSettledFailed = useOlderSettledShelfGrowth(olderSettledShelf, listedSettled);
  const unloadedSettledCount = olderSettledShelf.unloadedCount(visibleAllThreads);

  const normalizedDoneQuery = doneQuery.trim().toLowerCase();
  const renderedDoneThreads =
    normalizedDoneQuery.length > 0
      ? settledInFullFilter.filter((thread) => {
          const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
          const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
          const projectName = project
            ? project.isScratch
              ? t.overviewScratchProject
              : project.title
            : "";
          const cachedRecap = recapStore.byThreadKey[key];
          const recapText = cachedRecap
            ? `${cachedRecap.summary} ${cachedRecap.bullets.join(" ")}`
            : "";
          const haystack = `${thread.title} ${projectName} ${recapText}`.toLowerCase();
          return haystack.includes(normalizedDoneQuery);
        })
      : listedSettled.slice(0, doneVisibleLimit);

  const renderedDoneEntries: DoneStageThreadEntry[] = renderedDoneThreads.flatMap((thread) => {
    const device = deviceById.get(thread.environmentId) ?? deviceSplit.allDevices[0];
    if (!device) return [];
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null;
    return [{ key, thread, project, device }];
  });

  const globalDoneTotalCount = allSettledThreads.length + unloadedSettledCount;
  const scopedDoneTotalCount =
    normalizedDoneQuery.length > 0 || providerFilter !== null
      ? renderedDoneEntries.length
      : settledInFullFilter.length + unloadedSettledCount;
  const doneRemainingCount =
    normalizedDoneQuery.length > 0
      ? unloadedSettledCount
      : providerFilter !== null
        ? Math.max(0, listedSettled.length - renderedDoneThreads.length) + unloadedSettledCount
        : Math.max(0, scopedDoneTotalCount - renderedDoneThreads.length);

  const resolvedDoneSelectedKey =
    renderedDoneEntries.length === 0
      ? null
      : doneSelectedKey !== null &&
          renderedDoneEntries.some((entry) => entry.key === doneSelectedKey)
        ? doneSelectedKey
        : renderedDoneEntries[0]!.key;

  const selectedDoneEntry =
    resolvedDoneSelectedKey !== null
      ? (renderedDoneEntries.find((entry) => entry.key === resolvedDoneSelectedKey) ?? null)
      : null;

  const handleLoadMoreDone = () => {
    if (olderSettledShelf.loading) return;
    olderSettledShelf.retry();
    if (!olderSettledFailed) {
      setDoneVisibleTail({
        scope: doneTailScopeKey,
        count: doneVisibleLimit + DONE_PAGE_SIZE,
      });
    }
  };

  const autoTriage = useOverviewAutoTriage({
    items: snapshot.orderedQueueItems,
    triageState,
  });

  // Retain threads seen as "Just finished" during this Overview visit so ThreadVisitWatermark
  // does not vanish them the instant Split Inbox opens them before the user reviews & marks Done.
  const reviewedKeysChanged =
    snapshot.nextReviewedKeys.length !== sessionReviewedKeys.size ||
    snapshot.nextReviewedKeys.some((key) => !sessionReviewedKeys.has(key));
  if (reviewedKeysChanged) {
    setSessionReviewedKeys(new Set(snapshot.nextReviewedKeys));
  }

  const liveNowMs = useLiveSecondMs(snapshot.counts.working > 0, minuteNowMs);

  const setLayoutMode = (next: OverviewLayoutMode) => {
    setLayout(next);
    writeLayoutMode(next);
    if (next === "split" || next === "stream") {
      setLastQueueLayout(next);
    }
  };

  const handleStageModeChange = (next: OverviewStageViewMode) => {
    setStageMode(next);
    writeStageMode(next);
  };

  const selectBucket = (next: OverviewQueueBucket) => {
    setBucket(next);
    setSelection(null);
    setActiveStageKey(null);
    if (next === "done") {
      setRecentlySettled(null);
    }
    if (layout === "projects") {
      setLayout(lastQueueLayout);
      writeLayoutMode(lastQueueLayout);
    }
  };

  const visibleQueueItems = snapshot.orderedQueueItems;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks browser tab visibility transitions to surface a zero-LLM Away Recap banner when returning after >= 5 minutes.
  useEffect(() => {
    if (typeof document === "undefined") return;
    let hiddenAtMs: number | null = null;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAtMs = Date.now();
      } else if (document.visibilityState === "visible" && hiddenAtMs !== null) {
        const recap = computeAwayRecap({
          lastActiveAtMs: hiddenAtMs,
          returnedAtMs: Date.now(),
          attentionCount: snapshot.counts.attention,
          doneCount: snapshot.counts.unread,
          workingCount: snapshot.counts.working,
        });
        hiddenAtMs = null;
        if (recap) setAwayRecap(recap);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [snapshot.counts.attention, snapshot.counts.unread, snapshot.counts.working]);

  const effectiveSelection: OverviewSelectionState | null =
    selection ?? (activeStageKey !== null ? { key: activeStageKey, followAttention: false } : null);

  const resolvedSelectedKey = resolveOverviewSelectionKey({
    selection: effectiveSelection,
    attentionItems: snapshot.attentionItems,
    orderedItems: visibleQueueItems,
  });

  // Track the currently displayed Split Inbox thread so replying/approving keeps it in front of
  // the user instead of teleporting away when its status changes to working.
  const nextActiveStageKey = layout === "split" ? resolvedSelectedKey : null;
  if (nextActiveStageKey !== activeStageKey) {
    setActiveStageKey(nextActiveStageKey);
  }

  const selectedItem = resolvedSelectedKey
    ? (visibleQueueItems.find((item) => item.key === resolvedSelectedKey) ?? null)
    : null;

  const getPriorityForItem = (item: OverviewThreadItem): ResolvedThreadPriority => {
    const cached = priorityByKey.get(item.key);
    if (cached) return cached;
    const projectKey = `${item.thread.environmentId}:${item.thread.projectId}`;
    const projectTitle = item.project
      ? item.project.isScratch
        ? t.overviewScratchProject
        : item.project.title
      : t.overviewScratchProject;
    return resolveOverviewThreadPriority({
      key: item.key,
      urgency: item.urgency,
      threadTitle: item.thread.title,
      projectKey,
      projectTitle,
      state: triageState,
    });
  };

  const handleSelectPriority = (item: OverviewThreadItem, level: OverviewPriorityLevel) => {
    const currentPriority = getPriorityForItem(item);
    const provider = resolveOverviewProvider(item.thread, t.overviewOtherProvider);
    const projectKey = `${item.thread.environmentId}:${item.thread.projectId}`;
    const projectTitle = item.project ? (item.project.isScratch ? "" : item.project.title) : "";
    setManualThreadPriority({
      threadKey: item.key,
      level,
      previousLevel: currentPriority.level,
      threadTitle: item.thread.title,
      projectKey,
      projectTitle,
      providerId: provider.id,
      urgency: item.urgency,
    });
  };

  const handleResetPriority = (item: OverviewThreadItem) => {
    clearManualThreadPriority(item.key);
  };

  const handleRememberProjectLevel = (item: OverviewThreadItem, level: OverviewAiPriorityLevel) => {
    if (!item.project || item.project.isScratch) return;
    addOverviewTriageRule({
      kind: "project",
      label: item.project.title,
      projectKey: `${item.thread.environmentId}:${item.thread.projectId}`,
      projectTitle: item.project.title,
      targetLevel: level,
    });
  };

  const prewarmSettledRecap = (item: OverviewThreadItem) => {
    if (!autoTriage.hasFastModel) return;
    const envSettings =
      item.thread.environmentId === primaryEnvironmentId
        ? primarySettings
        : serverConfigs.get(item.thread.environmentId)?.settings;
    const envProviders = providersByEnvironment.get(item.thread.environmentId);
    const recapModelSelection =
      resolveDedicatedAssistModelSelectionForEnvironment({
        config: assistConfig,
        purpose: "translate",
        environmentId: item.thread.environmentId,
        serverSettings: envSettings,
        providers: envProviders,
      }) ??
      resolveDedicatedAssistModelSelectionForEnvironment({
        config: assistConfig,
        purpose: "triage",
        environmentId: item.thread.environmentId,
        serverSettings: envSettings,
        providers: envProviders,
      });
    void ensureThreadRecap({
      environmentId: item.thread.environmentId,
      threadId: item.thread.id,
      projectId: item.thread.projectId,
      locale: targetLocale,
      modelSelection: recapModelSelection,
      silent: true,
    });
  };

  const handleSettleItem = (item: OverviewThreadItem) => {
    const nextSelection = resolveSelectionAfterRemoval({
      removedKey: item.key,
      currentSelectedKey: resolvedSelectedKey,
      orderedItems: visibleQueueItems,
    });
    setSelection(nextSelection);
    if (activeStageKey === item.key) {
      setActiveStageKey(nextSelection?.key ?? null);
    }
    const ref = scopeThreadRef(item.thread.environmentId, item.thread.id);
    setRecentlySettled({ key: item.key, ref, title: item.thread.title });
    void settleThread(ref);
    prewarmSettledRecap(item);
  };

  const handleRestoreDoneEntry = (entry: DoneStageThreadEntry) => {
    const index = renderedDoneEntries.findIndex((candidate) => candidate.key === entry.key);
    const neighbor =
      index >= 0
        ? (renderedDoneEntries[index + 1] ?? renderedDoneEntries[index - 1] ?? null)
        : null;
    if (resolvedDoneSelectedKey === entry.key) {
      setDoneSelectedKey(neighbor?.key ?? null);
    }
    void unsettleThread(scopeThreadRef(entry.thread.environmentId, entry.thread.id));
  };

  const handleSnoozeItem = (item: OverviewThreadItem) => {
    const nextSelection = resolveSelectionAfterRemoval({
      removedKey: item.key,
      currentSelectedKey: resolvedSelectedKey,
      orderedItems: visibleQueueItems,
    });
    setSelection(nextSelection);
    if (activeStageKey === item.key) {
      setActiveStageKey(nextSelection?.key ?? null);
    }
    const snoozedUntil = new Date((liveNowMs || minuteNowMs) + SNOOZE_DURATION_MS).toISOString();
    void snoozeThread(scopeThreadRef(item.thread.environmentId, item.thread.id), snoozedUntil);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a window keydown listener for Split Inbox (active & completed) keyboard navigation, settle/restore, and card/chat toggle
  useEffect(() => {
    if (layout !== "split") return;
    if (isDoneBucket ? renderedDoneEntries.length === 0 : visibleQueueItems.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableFocused()) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest('[role="listbox"], [role="menu"], [role="dialog"], [aria-modal="true"]')
      ) {
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (isDoneBucket) {
          if (renderedDoneEntries.length <= 1) return;
          const currentIndex = renderedDoneEntries.findIndex(
            (entry) => entry.key === resolvedDoneSelectedKey,
          );
          const nextIndex =
            event.key === "ArrowDown"
              ? (currentIndex + 1) % renderedDoneEntries.length
              : (currentIndex - 1 + renderedDoneEntries.length) % renderedDoneEntries.length;
          const nextEntry = renderedDoneEntries[nextIndex];
          if (!nextEntry) return;
          event.preventDefault();
          setDoneSelectedKey(nextEntry.key);
          return;
        }
        if (visibleQueueItems.length <= 1) return;
        const currentIndex = visibleQueueItems.findIndex(
          (item) => item.key === resolvedSelectedKey,
        );
        const nextIndex =
          event.key === "ArrowDown"
            ? (currentIndex + 1) % visibleQueueItems.length
            : (currentIndex - 1 + visibleQueueItems.length) % visibleQueueItems.length;
        const nextItem = visibleQueueItems[nextIndex];
        if (!nextItem) return;
        event.preventDefault();
        setSelection({
          key: nextItem.key,
          followAttention: false,
          index: nextIndex,
        });
        return;
      }
      if (!event.repeat && (event.key === "c" || event.key === "C")) {
        event.preventDefault();
        setStageMode((prev) => {
          const next = prev === "card" ? "chat" : "card";
          writeStageMode(next);
          return next;
        });
        return;
      }
      if (isDoneBucket) {
        if (!event.repeat && (event.key === "u" || event.key === "U")) {
          if (
            !selectedDoneEntry ||
            !readEnvironmentScope(
              selectedDoneEntry.thread.environmentId,
              AuthOrchestrationOperateScope,
            )
          ) {
            return;
          }
          event.preventDefault();
          const index = renderedDoneEntries.findIndex(
            (candidate) => candidate.key === selectedDoneEntry.key,
          );
          const neighbor =
            index >= 0
              ? (renderedDoneEntries[index + 1] ?? renderedDoneEntries[index - 1] ?? null)
              : null;
          setDoneSelectedKey(neighbor?.key ?? null);
          void unsettleThread(
            scopeThreadRef(selectedDoneEntry.thread.environmentId, selectedDoneEntry.thread.id),
          );
        }
        return;
      }
      if (!event.repeat && (event.key === "e" || event.key === "E")) {
        if (
          !selectedItem ||
          !canStageSettle(selectedItem.urgency) ||
          !readEnvironmentScope(selectedItem.thread.environmentId, AuthOrchestrationOperateScope)
        ) {
          return;
        }
        event.preventDefault();
        const nextSelection = resolveSelectionAfterRemoval({
          removedKey: selectedItem.key,
          currentSelectedKey: resolvedSelectedKey,
          orderedItems: visibleQueueItems,
        });
        setSelection(nextSelection);
        setActiveStageKey(nextSelection?.key ?? null);
        const ref = scopeThreadRef(selectedItem.thread.environmentId, selectedItem.thread.id);
        setRecentlySettled({ key: selectedItem.key, ref, title: selectedItem.thread.title });
        void settleThread(ref);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isDoneBucket,
    layout,
    renderedDoneEntries,
    resolvedDoneSelectedKey,
    resolvedSelectedKey,
    selectedDoneEntry,
    selectedItem,
    settleThread,
    unsettleThread,
    visibleQueueItems,
  ]);

  const openFullThread = (item: Pick<OverviewThreadItem, "thread">) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: {
        environmentId: item.thread.environmentId,
        threadId: item.thread.id,
      },
    });
  };

  const openInSplit = (item: OverviewThreadItem) => {
    if (item.urgency === "idle") {
      openFullThread(item);
      return;
    }
    const nextBucket: OverviewQueueBucket =
      bucket === "working" && item.urgency !== "working"
        ? "all"
        : bucket === "needs-you" && item.urgency === "working"
          ? "all"
          : bucket;
    setBucket(nextBucket);
    setSelection({
      key: item.key,
      followAttention: false,
    });
    setActiveStageKey(item.key);
    setLayoutMode("split");
  };

  const handleStopItem = (item: OverviewThreadItem) => {
    void interruptTurn({
      environmentId: item.thread.environmentId,
      input: { threadId: item.thread.id },
    });
  };

  const startThreadInCard = (card: OverviewProjectCard) => {
    void handleNewThread(scopeProjectRef(card.project.environmentId, card.project.id));
  };

  const toggleStreamExpanded = (key: string, defaultOpen: boolean) => {
    const currentlyOpen = defaultOpen
      ? !manuallyCollapsedKeys.has(key)
      : expandedStreamKeys.has(key);
    if (defaultOpen) {
      setManuallyCollapsedKeys((prev) => {
        const next = new Set(prev);
        if (currentlyOpen) next.add(key);
        else next.delete(key);
        return next;
      });
    } else {
      setExpandedStreamKeys((prev) => {
        const next = new Set(prev);
        if (currentlyOpen) next.delete(key);
        else next.add(key);
        return next;
      });
    }
  };

  const queueGroups = (
    bucket === "working"
      ? [
          {
            key: "working",
            title: t.overviewGroupWorking,
            items: snapshot.workingItems,
            totalCount: snapshot.workingItems.length,
          },
        ]
      : bucket === "needs-you"
        ? [
            {
              key: "attention",
              title: t.overviewGroupAttention,
              items: snapshot.attentionItems,
              totalCount: snapshot.attentionItems.length,
            },
            {
              key: "done",
              title: t.overviewGroupDone,
              items: snapshot.unreadItems,
              totalCount: snapshot.unreadItems.length,
            },
            {
              key: "working",
              title: t.overviewGroupWorking,
              items: snapshot.pinnedWorkingItem ? [snapshot.pinnedWorkingItem] : [],
              totalCount: snapshot.pinnedWorkingItem ? 1 : 0,
            },
          ]
        : [
            {
              key: "attention",
              title: t.overviewGroupAttention,
              items: snapshot.attentionItems,
              totalCount: snapshot.attentionItems.length,
            },
            {
              key: "done",
              title: t.overviewGroupDone,
              items: snapshot.unreadItems,
              totalCount: snapshot.unreadItems.length,
            },
            {
              key: "working",
              title: t.overviewGroupWorking,
              items: snapshot.workingItems,
              totalCount: snapshot.workingItems.length,
            },
          ]
  ).filter((group) => group.items.length > 0);

  const isQueueEmpty = layout !== "projects" && !isDoneBucket && visibleQueueItems.length === 0;
  const hasActiveNarrowing =
    effectiveDeviceFilter !== "all" ||
    projectFilter !== null ||
    providerFilter !== null ||
    (isDoneBucket && normalizedDoneQuery.length > 0);

  const projectOptions = isDoneBucket ? doneProjectFilterOptions : snapshot.projectFilterOptions;
  const providerOptions = isDoneBucket ? doneProviderFilterOptions : snapshot.providerFilterOptions;
  const projectTitleCounts = new Map<string, number>();
  for (const option of projectOptions) {
    projectTitleCounts.set(option.title, (projectTitleCounts.get(option.title) ?? 0) + 1);
  }
  const hasSelectedProjectInOptions =
    projectFilter !== null && projectOptions.some((option) => option.key === projectFilter);
  const showProjectFilter = projectOptions.length > 1 || projectFilter !== null;
  const showProviderFilter = providerOptions.length > 0;
  const showFilterStrip =
    deviceSplit.allDevices.length > 1 || showProjectFilter || showProviderFilter;

  const clearNarrowingFilters = () => {
    setDeviceFilter("all");
    setProjectFilter(null);
    setProviderFilter(null);
    setDoneQuery("");
    setSelection(null);
    setActiveStageKey(null);
  };

  const bucketTotalForDevicePillAll =
    layout === "projects"
      ? snapshot.counts.totalOpen
      : bucket === "done"
        ? globalDoneTotalCount
        : bucket === "working"
          ? snapshot.counts.working
          : bucket === "needs-you"
            ? snapshot.counts.needsYou
            : snapshot.counts.totalActive;

  const bucketCountForDevice = (environmentId: EnvironmentId): number => {
    if (layout === "projects") return snapshot.openCountByDeviceId[environmentId] ?? 0;
    if (bucket === "done") return doneCountByDeviceId[environmentId] ?? 0;
    if (bucket === "working") return snapshot.workingCountByDeviceId[environmentId] ?? 0;
    if (bucket === "needs-you") return snapshot.needsYouCountByDeviceId[environmentId] ?? 0;
    return snapshot.activeCountByDeviceId[environmentId] ?? 0;
  };

  const doneTimeGroups = isDoneBucket
    ? groupDoneThreadsByTime(
        renderedDoneEntries.map((entry) => entry.thread),
        liveNowMs || minuteNowMs,
      ).map((group) => ({
        key: group.key,
        title: doneGroupTitle(group.key, t),
        entries: group.items.flatMap((thread) => {
          const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
          const matched = renderedDoneEntries.find((candidate) => candidate.key === key);
          return matched ? [matched] : [];
        }),
      }))
    : [];

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none isolate">
      <div
        data-testid="workspace-overview-page"
        data-weft-overview-page=""
        className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
      >
        <WorkspacePageHeader
          electron={isElectron}
          className="justify-between gap-2 border-b border-border/60"
        >
          <div
            role="tablist"
            aria-label={t.overviewTitle}
            className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [-webkit-app-region:no-drag]"
          >
            {(
              [
                ["all", t.overviewBucketAll, snapshot.counts.totalActive, null],
                [
                  "needs-you",
                  t.overviewBucketNeedsYou,
                  snapshot.counts.needsYou,
                  snapshot.counts.attention > 0 ? "bg-warning" : null,
                ],
                [
                  "working",
                  t.overviewBucketWorking,
                  snapshot.counts.working,
                  snapshot.counts.working > 0 ? "bg-info animate-pulse" : null,
                ],
                ["done", t.overviewBucketDone, globalDoneTotalCount, null],
              ] as const
            ).map(([id, label, count, dotClass]) => {
              const selected = layout !== "projects" && bucket === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`overview-bucket-${id}`}
                  onClick={() => selectBucket(id)}
                  className={cn(
                    "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs whitespace-nowrap transition-colors sm:px-2.5",
                    selected
                      ? "bg-foreground/[0.08] font-semibold text-foreground"
                      : "font-medium text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                  )}
                >
                  {dotClass ? (
                    <span aria-hidden className={cn("size-1.5 rounded-full", dotClass)} />
                  ) : null}
                  <span>{label}</span>
                  {count > 0 ? (
                    <span className="font-mono text-2xs font-normal tabular-nums opacity-65">
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
            {!isDoneBucket ? (
              <OverviewTriageMemoryPopover
                state={triageState}
                hasFastModel={autoTriage.hasFastModel}
                scoringCount={autoTriage.scoringKeys.size}
                onRescore={autoTriage.triggerManualRescore}
              />
            ) : null}

            <div
              role="tablist"
              aria-label={t.overviewLayoutSplit}
              className="flex shrink-0 items-center gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5"
            >
              {(
                [
                  ["split", t.overviewLayoutSplit, Columns2Icon],
                  ["stream", t.overviewLayoutStream, Rows3Icon],
                  ["projects", t.overviewLayoutProjects, LayoutGridIcon],
                ] as const
              ).map(([mode, label, Icon]) => {
                const activeLayout = layout === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={activeLayout}
                    aria-label={label}
                    data-testid={`overview-layout-${mode}`}
                    onClick={() => setLayoutMode(mode)}
                    className={cn(
                      "inline-flex cursor-pointer items-center justify-center rounded-md px-2 py-1 text-xs whitespace-nowrap transition-colors sm:px-2.5",
                      activeLayout
                        ? "bg-card font-medium text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon aria-hidden className="size-3.5 sm:hidden" />
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </WorkspacePageHeader>

        {/* Single direct child of header so evie-craft's `header + *` L0 well cleanly frames every layout */}
        <div
          data-weft-overview-well=""
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          {showFilterStrip ? (
            <div
              data-testid="overview-filter-strip"
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/50 px-4 py-1.5"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {deviceSplit.allDevices.length > 1 ? (
                  <nav
                    data-testid="overview-device-filter-bar"
                    aria-label={t.overviewAllDevices}
                    className="flex min-w-0 items-center gap-0.5 overflow-x-auto"
                  >
                    <button
                      type="button"
                      data-testid="overview-device-pill-all"
                      aria-pressed={effectiveDeviceFilter === "all"}
                      onClick={() => {
                        setDeviceFilter("all");
                        setProjectFilter(null);
                        setSelection(null);
                        setActiveStageKey(null);
                      }}
                      className={cn(
                        "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors",
                        effectiveDeviceFilter === "all"
                          ? "bg-foreground/[0.08] font-medium text-foreground"
                          : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                      )}
                    >
                      <span>{t.overviewAllDevices}</span>
                      {bucketTotalForDevicePillAll > 0 ? (
                        <span className="font-mono text-2xs tabular-nums opacity-65">
                          {bucketTotalForDevicePillAll}
                        </span>
                      ) : null}
                    </button>
                    {deviceSplit.allDevices.map((device) => {
                      const count = bucketCountForDevice(device.environmentId);
                      const active = effectiveDeviceFilter === device.environmentId;
                      return (
                        <button
                          key={device.environmentId}
                          type="button"
                          data-testid={`overview-device-pill-${device.environmentId}`}
                          aria-pressed={active}
                          onClick={() => {
                            setDeviceFilter(device.environmentId);
                            if (
                              projectFilter !== null &&
                              !projectFilter.startsWith(`${device.environmentId}:`)
                            ) {
                              setProjectFilter(null);
                            }
                            setSelection(null);
                            setActiveStageKey(null);
                          }}
                          className={cn(
                            "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors",
                            active
                              ? "bg-foreground/[0.08] font-medium text-foreground"
                              : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                          )}
                        >
                          {device.status !== "online" ? (
                            <span
                              aria-hidden
                              className={cn(
                                "size-1.5 rounded-full",
                                CONNECTION_DOT_CLASS[device.status],
                              )}
                            />
                          ) : null}
                          <span>{device.label}</span>
                          {count > 0 ? (
                            <span className="font-mono text-2xs tabular-nums opacity-65">
                              {count}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </nav>
                ) : null}

                {showProjectFilter ? (
                  <div className="inline-flex items-center gap-1">
                    <label className="relative inline-flex items-center">
                      <FolderIcon
                        aria-hidden
                        className="pointer-events-none absolute left-2 size-3 text-muted-foreground/80"
                      />
                      <select
                        data-testid="overview-project-filter"
                        aria-label={t.overviewAllProjectsFilter}
                        value={projectFilter ?? ""}
                        onChange={(event) => {
                          setProjectFilter(event.target.value ? event.target.value : null);
                          setSelection(null);
                          setActiveStageKey(null);
                        }}
                        className={cn(
                          "h-6.5 max-w-48 cursor-pointer appearance-none rounded-md border border-transparent bg-transparent pr-6 pl-6.5 text-xs outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:border-ring",
                          projectFilter !== null
                            ? "bg-foreground/[0.08] font-medium text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <option value="">{t.overviewAllProjectsFilter}</option>
                        {projectFilter !== null && !hasSelectedProjectInOptions ? (
                          <option value={projectFilter}>
                            {projects.find(
                              (project) =>
                                `${project.environmentId}:${project.id}` === projectFilter,
                            )?.title ?? projectFilter}
                          </option>
                        ) : null}
                        {projectOptions.map((option) => {
                          const disambiguate =
                            (projectTitleCounts.get(option.title) ?? 0) > 1 && option.deviceLabel;
                          const label = disambiguate
                            ? `${option.title} · ${option.deviceLabel}`
                            : option.title;
                          return (
                            <option key={option.key} value={option.key}>
                              {option.count > 0 ? `${label} (${option.count})` : label}
                            </option>
                          );
                        })}
                      </select>
                      <ChevronDownIcon
                        aria-hidden
                        className="pointer-events-none absolute right-1.5 size-3 text-muted-foreground/75"
                      />
                    </label>
                    {projectFilter !== null ? (
                      <button
                        type="button"
                        aria-label={t.overviewClearFilters}
                        onClick={() => {
                          setProjectFilter(null);
                          setSelection(null);
                          setActiveStageKey(null);
                        }}
                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                      >
                        <XIcon className="size-3" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {showProviderFilter ? (
                <nav
                  data-testid="overview-provider-filter-bar"
                  aria-label={t.overviewAllProvidersFilter}
                  className="flex shrink-0 items-center gap-1 overflow-x-auto"
                >
                  <button
                    type="button"
                    data-testid="overview-provider-pill-all"
                    aria-pressed={providerFilter === null}
                    onClick={() => {
                      setProviderFilter(null);
                      setSelection(null);
                      setActiveStageKey(null);
                    }}
                    className={cn(
                      "cursor-pointer rounded-md px-2 py-0.5 text-2xs transition-colors",
                      providerFilter === null
                        ? "bg-foreground/[0.08] font-medium text-foreground"
                        : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                    )}
                  >
                    {t.overviewAllProvidersFilter}
                  </button>
                  {providerOptions.map((provider) => {
                    const active = providerFilter === provider.id;
                    return (
                      <button
                        key={provider.id}
                        type="button"
                        data-testid={`overview-provider-pill-${provider.id}`}
                        aria-pressed={active}
                        onClick={() => {
                          setProviderFilter(active ? null : provider.id);
                          setSelection(null);
                          setActiveStageKey(null);
                        }}
                        className={cn(
                          "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-0.5 text-2xs transition-colors",
                          active
                            ? "bg-foreground/[0.08] font-medium text-foreground"
                            : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                        )}
                      >
                        <OverviewProviderIcon
                          providerId={provider.id}
                          label={provider.label}
                          className="scale-90"
                        />
                        <span>{provider.label}</span>
                        <span className="font-mono tabular-nums opacity-65">{provider.count}</span>
                      </button>
                    );
                  })}
                </nav>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5 px-3 pt-2 empty:hidden">
            {recentlySettled && !isDoneBucket ? (
              <div
                data-testid="overview-settled-notice"
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-1.5 text-xs text-foreground"
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <CheckCircle2Icon className="size-3.5 shrink-0 text-success" aria-hidden />
                  <span className="truncate">{t.doneSettledNotice(recentlySettled.title)}</span>
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    data-testid="overview-settled-jump-done"
                    onClick={() => {
                      setDoneSelectedKey(recentlySettled.key);
                      setBucket("done");
                      setRecentlySettled(null);
                      if (layout === "projects") setLayoutMode("split");
                    }}
                  >
                    {t.doneViewCompleted}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    data-testid="overview-settled-undo"
                    onClick={() => {
                      void unsettleThread(recentlySettled.ref);
                      setRecentlySettled(null);
                    }}
                  >
                    <RotateCcwIcon className="size-3" aria-hidden />
                    {t.doneUndoSettle}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-label={t.overviewAwayDismiss}
                    onClick={() => setRecentlySettled(null)}
                  >
                    <XIcon className="size-3.5" aria-hidden />
                  </Button>
                </div>
              </div>
            ) : null}
            {awayRecap ? (
              <div
                data-testid="evie-away-recap-banner"
                className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/40 px-3.5 py-2 text-xs text-foreground"
              >
                <span className="truncate font-medium">
                  {t.overviewAwaySummary(
                    awayRecap.awayMinutes,
                    awayRecap.attentionCount,
                    awayRecap.doneCount,
                    awayRecap.workingCount,
                  )}
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={t.overviewAwayDismiss}
                  onClick={() => setAwayRecap(null)}
                >
                  <XIcon className="size-3.5" aria-hidden />
                </Button>
              </div>
            ) : null}
            <SnapShotsTipCard />
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            {isDoneBucket ? (
              renderedDoneEntries.length === 0 &&
              !olderSettledShelf.loading &&
              !hasActiveNarrowing ? (
                <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-12 scrollbar-gutter-both">
                  <div
                    data-testid="done-empty-state"
                    className="flex w-full max-w-md flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/75 px-6 py-14 text-center"
                  >
                    <div className="flex size-10 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
                      <CheckCircle2Icon className="size-5" aria-hidden />
                    </div>
                    <div className="flex flex-col gap-1">
                      <p className="text-sm font-medium text-foreground">{t.doneEmptyTitle}</p>
                      <p className="max-w-sm text-xs text-muted-foreground">{t.doneEmptyDesc}</p>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => selectBucket("all")}>
                        {t.overviewTitle}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : layout === "stream" ? (
                <div
                  data-testid="overview-done-stream-layout"
                  className="min-h-0 flex-1 overflow-y-auto px-5 py-6 scrollbar-gutter-both sm:px-8"
                >
                  <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
                    <div className="flex items-center gap-2">
                      <label className="flex h-8 min-w-48 flex-1 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs text-muted-foreground focus-within:border-ring">
                        <SearchIcon className="size-3.5 shrink-0" />
                        <input
                          type="search"
                          value={doneQuery}
                          onChange={(event) => setDoneQuery(event.target.value)}
                          placeholder={t.doneSearchPlaceholder}
                          data-testid="done-search-input"
                          className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                        />
                      </label>
                      {scopedDoneTotalCount > 0 ? (
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {t.doneCount(scopedDoneTotalCount)}
                        </span>
                      ) : null}
                    </div>

                    {renderedDoneEntries.length === 0 ? (
                      <div
                        data-testid="done-empty-state"
                        className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/80 px-6 py-12 text-center"
                      >
                        <p className="text-sm font-medium text-foreground">{t.doneEmptyTitle}</p>
                        {hasActiveNarrowing ? (
                          <Button size="sm" variant="outline" onClick={clearNarrowingFilters}>
                            {t.overviewClearFilters}
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      doneTimeGroups.map((group) => (
                        <section key={group.key} className="flex flex-col gap-2">
                          <div className="flex items-center justify-between px-0.5 text-xs font-medium text-muted-foreground/80">
                            <span>{group.title}</span>
                            <span className="font-mono tabular-nums">{group.entries.length}</span>
                          </div>
                          <div className="overflow-hidden rounded-xl border border-border/80 bg-card/80">
                            {group.entries.map((entry) => {
                              const projectLabel = entry.project
                                ? entry.project.isScratch
                                  ? t.overviewScratchProject
                                  : entry.project.title
                                : t.overviewScratchProject;
                              const dateText = formatShortDoneDate(
                                resolveDoneThreadTimestamp(entry.thread),
                              );
                              const summaryLine =
                                recapStore.byThreadKey[entry.key]?.summary ?? null;
                              return (
                                <div
                                  key={entry.key}
                                  className="group flex items-center gap-3 border-b border-border/50 px-3.5 py-2.5 last:border-b-0 hover:bg-foreground/[0.035]"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDoneSelectedKey(entry.key);
                                      setLayoutMode("split");
                                    }}
                                    className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-left outline-none"
                                  >
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                                        {entry.thread.title}
                                      </span>
                                      <span className="shrink-0 truncate text-xs text-muted-foreground">
                                        {projectLabel}
                                      </span>
                                      {dateText ? (
                                        <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground/80">
                                          {dateText}
                                        </span>
                                      ) : null}
                                    </div>
                                    {summaryLine ? (
                                      <p className="truncate text-xs text-muted-foreground">
                                        {summaryLine}
                                      </p>
                                    ) : null}
                                  </button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    onClick={() => handleRestoreDoneEntry(entry)}
                                  >
                                    <RotateCcwIcon className="size-3" aria-hidden />
                                    <span>{t.doneRestoreAction}</span>
                                  </Button>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      ))
                    )}

                    {olderSettledShelf.loading || doneRemainingCount > 0 || olderSettledFailed ? (
                      <div className="flex justify-center pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          data-testid="done-load-more"
                          disabled={olderSettledShelf.loading}
                          onClick={handleLoadMoreDone}
                        >
                          <ChevronDownIcon className="size-3.5" aria-hidden />
                          <span>
                            {olderSettledShelf.loading
                              ? t.doneLoadingMore
                              : olderSettledFailed
                                ? t.doneLoadFailedRetry
                                : t.doneLoadMore(doneRemainingCount)}
                          </span>
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div
                  data-testid="overview-done-split-layout"
                  className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
                >
                  <aside
                    data-testid="overview-done-rail"
                    data-weft-overview-rail=""
                    aria-label={t.doneTitle}
                    className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto border-border/70 px-2 py-3 md:w-76 md:border-r lg:w-82"
                  >
                    <label className="mx-0.5 flex h-8 shrink-0 items-center gap-2 rounded-lg border border-border/80 bg-card/80 px-2.5 text-xs text-muted-foreground focus-within:border-ring">
                      <SearchIcon className="size-3.5 shrink-0" />
                      <input
                        type="search"
                        value={doneQuery}
                        onChange={(event) => setDoneQuery(event.target.value)}
                        placeholder={t.doneSearchPlaceholder}
                        data-testid="done-search-input"
                        className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                      />
                      {doneQuery ? (
                        <button
                          type="button"
                          aria-label={t.overviewClearFilters}
                          onClick={() => setDoneQuery("")}
                          className="inline-flex size-4 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
                        >
                          <XIcon className="size-3" aria-hidden />
                        </button>
                      ) : null}
                    </label>

                    {renderedDoneEntries.length === 0 && !olderSettledShelf.loading ? (
                      <div
                        data-testid="done-empty-state"
                        className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/75 px-4 py-10 text-center"
                      >
                        <p className="text-xs font-medium text-foreground">{t.doneEmptyTitle}</p>
                        {hasActiveNarrowing ? (
                          <Button size="xs" variant="outline" onClick={clearNarrowingFilters}>
                            {t.overviewClearFilters}
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      doneTimeGroups.map((group) => (
                        <section
                          key={group.key}
                          data-testid={`done-time-group-${group.key}`}
                          className="flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between px-2.5 pb-0.5 text-2xs font-medium text-muted-foreground/75">
                            <span>{group.title}</span>
                            <span className="font-mono tabular-nums">{group.entries.length}</span>
                          </div>
                          <div className="flex flex-col gap-0.5">
                            {group.entries.map((entry) => (
                              <DoneRailRow
                                key={entry.key}
                                entry={entry}
                                summaryPreview={recapStore.byThreadKey[entry.key]?.summary ?? null}
                                selected={entry.key === resolvedDoneSelectedKey}
                                showDeviceName={deviceSplit.isSplit}
                                onSelect={(clicked) => {
                                  setDoneSelectedKey(clicked.key);
                                  if (
                                    typeof window !== "undefined" &&
                                    typeof window.matchMedia === "function" &&
                                    !window.matchMedia("(min-width: 768px)").matches
                                  ) {
                                    openFullThread(clicked);
                                  }
                                }}
                                onRestore={handleRestoreDoneEntry}
                              />
                            ))}
                          </div>
                        </section>
                      ))
                    )}

                    {olderSettledShelf.loading || doneRemainingCount > 0 || olderSettledFailed ? (
                      <div className="flex justify-center pt-1">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          data-testid="done-load-more"
                          disabled={olderSettledShelf.loading}
                          onClick={handleLoadMoreDone}
                        >
                          <ChevronDownIcon className="size-3" aria-hidden />
                          <span>
                            {olderSettledShelf.loading
                              ? t.doneLoadingMore
                              : olderSettledFailed
                                ? t.doneLoadFailedRetry
                                : t.doneLoadMore(doneRemainingCount)}
                          </span>
                        </Button>
                      </div>
                    ) : null}

                    {renderedDoneEntries.length > 0 ? (
                      <div className="mt-auto hidden px-2.5 pt-2 text-2xs text-muted-foreground/55 md:block">
                        {t.doneKeyHint}
                      </div>
                    ) : null}
                  </aside>

                  <div className="hidden min-h-0 min-w-0 flex-1 md:flex">
                    {selectedDoneEntry ? (
                      <OverviewDoneStagePane
                        key={selectedDoneEntry.key}
                        entry={selectedDoneEntry}
                        stageMode={stageMode}
                        showDeviceName={deviceSplit.isSplit}
                        onStageModeChange={handleStageModeChange}
                        onRestore={handleRestoreDoneEntry}
                        onOpenFull={openFullThread}
                        onRevivedByFollowUp={(revived) => {
                          setBucket("all");
                          setSelection({ key: revived.key, followAttention: false });
                          setActiveStageKey(revived.key);
                        }}
                      />
                    ) : null}
                  </div>
                </div>
              )
            ) : isQueueEmpty ? (
              <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-12 scrollbar-gutter-both">
                <div
                  data-testid="overview-empty-state"
                  className="flex w-full max-w-md flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/75 px-6 py-14 text-center"
                >
                  <div className="flex size-10 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
                    <ActivityIcon className="size-5" aria-hidden />
                  </div>
                  <div className="flex flex-col gap-1">
                    <p className="text-sm font-medium text-foreground">
                      {bucket === "working"
                        ? t.overviewWorkingEmptyTitle
                        : bucket === "needs-you"
                          ? t.overviewNeedsYouEmptyTitle
                          : t.overviewAllQuietTitle}
                    </p>
                    <p className="max-w-sm text-xs text-muted-foreground">
                      {bucket === "working"
                        ? t.overviewWorkingEmptyDesc
                        : bucket === "needs-you"
                          ? t.overviewNeedsYouEmptyDesc
                          : t.overviewAllQuietDesc}
                    </p>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                    {hasActiveNarrowing ? (
                      <Button size="sm" variant="outline" onClick={clearNarrowingFilters}>
                        {t.overviewClearFilters}
                      </Button>
                    ) : null}
                    {bucket === "needs-you" && snapshot.counts.working > 0 ? (
                      <Button size="sm" variant="outline" onClick={() => selectBucket("working")}>
                        {t.overviewGoToWorking(snapshot.counts.working)}
                      </Button>
                    ) : null}
                    {bucket === "working" && snapshot.counts.needsYou > 0 ? (
                      <Button size="sm" variant="outline" onClick={() => selectBucket("needs-you")}>
                        {t.overviewGoToNeedsYou}
                      </Button>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={() => setLayoutMode("projects")}>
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
              </div>
            ) : layout === "split" ? (
              <div
                data-testid="overview-split-layout"
                className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
              >
                <aside
                  data-testid="overview-inbox-rail"
                  data-weft-overview-rail=""
                  aria-label={t.overviewTitle}
                  className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto border-border/70 px-2 py-3 md:w-76 md:border-r lg:w-82"
                >
                  {queueGroups.map((group) => (
                    <section key={group.key} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between px-2.5 pb-0.5 text-2xs font-medium text-muted-foreground/75">
                        <span>{group.title}</span>
                        <span className="font-mono tabular-nums">{group.totalCount}</span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        {group.items.map((item) => (
                          <OverviewRailRow
                            key={item.key}
                            item={item}
                            priority={getPriorityForItem(item)}
                            scoring={autoTriage.scoringKeys.has(item.key)}
                            selected={item.key === resolvedSelectedKey}
                            nowMs={liveNowMs}
                            showDeviceName={deviceSplit.isSplit}
                            onSelect={(clicked) => {
                              const idx = visibleQueueItems.findIndex(
                                (candidate) => candidate.key === clicked.key,
                              );
                              setSelection({
                                key: clicked.key,
                                followAttention: false,
                                ...(idx >= 0 ? { index: idx } : {}),
                              });
                              if (
                                typeof window !== "undefined" &&
                                typeof window.matchMedia === "function" &&
                                !window.matchMedia("(min-width: 768px)").matches
                              ) {
                                openFullThread(clicked);
                              }
                            }}
                            onStop={handleStopItem}
                            onSettle={handleSettleItem}
                            onSelectPriority={handleSelectPriority}
                            onResetPriority={handleResetPriority}
                            onRememberProjectLevel={handleRememberProjectLevel}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                  {visibleQueueItems.length > 0 ? (
                    <div className="mt-auto hidden px-2.5 pt-2 text-2xs text-muted-foreground/55 md:block">
                      {bucket === "working" ? "↑ ↓ · C" : t.overviewKeyHintEnhanced}
                    </div>
                  ) : null}
                </aside>

                <div className="hidden min-h-0 min-w-0 flex-1 md:flex">
                  {selectedItem ? (
                    <OverviewStagePane
                      item={selectedItem}
                      priority={getPriorityForItem(selectedItem)}
                      scoring={autoTriage.scoringKeys.has(selectedItem.key)}
                      nowMs={liveNowMs}
                      stageMode={stageMode}
                      showDeviceName={deviceSplit.isSplit}
                      onStageModeChange={handleStageModeChange}
                      onOpenFull={openFullThread}
                      onStop={handleStopItem}
                      onSettle={handleSettleItem}
                      onSnooze={handleSnoozeItem}
                      onSelectPriority={(level) => handleSelectPriority(selectedItem, level)}
                      onResetPriority={() => handleResetPriority(selectedItem)}
                      onRememberProjectLevel={(level) =>
                        handleRememberProjectLevel(selectedItem, level)
                      }
                    />
                  ) : null}
                </div>
              </div>
            ) : layout === "stream" ? (
              <div
                data-testid="overview-stream-layout"
                className="min-h-0 flex-1 overflow-y-auto px-5 py-6 scrollbar-gutter-both sm:px-8"
              >
                <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
                  {queueGroups.map((group) => (
                    <section key={group.key} className="flex flex-col gap-2">
                      <div className="flex items-center justify-between px-0.5 text-xs font-medium text-muted-foreground/80">
                        <span>{group.title}</span>
                        <span className="font-mono tabular-nums">{group.totalCount}</span>
                      </div>
                      <div className="overflow-hidden rounded-xl border border-border/80 bg-card/80">
                        <div className="hidden items-center gap-3 border-b border-border/50 px-3.5 py-1.5 text-2xs font-medium text-muted-foreground/65 sm:flex">
                          <span className="w-44 shrink-0">{t.overviewStreamColAgent}</span>
                          <span className="min-w-0 flex-1">{t.overviewStreamColTask}</span>
                          <span className="shrink-0 pr-8">{t.overviewStreamColPriority}</span>
                          <span className="w-12 shrink-0 text-right">
                            {t.overviewStreamColTime}
                          </span>
                        </div>
                        {group.items.map((item) => {
                          const defaultOpen = isAttentionUrgency(item.urgency);
                          const expanded = defaultOpen
                            ? !manuallyCollapsedKeys.has(item.key)
                            : expandedStreamKeys.has(item.key);
                          return (
                            <OverviewStreamRow
                              key={item.key}
                              item={item}
                              priority={getPriorityForItem(item)}
                              scoring={autoTriage.scoringKeys.has(item.key)}
                              expanded={expanded}
                              nowMs={liveNowMs}
                              showDeviceName={deviceSplit.isSplit}
                              onToggleExpand={(k) => toggleStreamExpanded(k, defaultOpen)}
                              onOpenInSplit={openInSplit}
                              onOpenFull={openFullThread}
                              onStop={handleStopItem}
                              onSettle={handleSettleItem}
                              onSelectPriority={handleSelectPriority}
                              onResetPriority={handleResetPriority}
                              onRememberProjectLevel={handleRememberProjectLevel}
                            />
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              </div>
            ) : (
              <div
                data-testid="overview-projects-layout"
                className="min-h-0 flex-1 overflow-y-auto px-5 py-6 scrollbar-gutter-both sm:px-8"
              >
                <div className="mx-auto flex w-full max-w-5xl flex-col gap-7">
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
                          {section.device.status !== "online" ? (
                            <span
                              aria-hidden
                              className={cn(
                                "size-1.5 rounded-full",
                                CONNECTION_DOT_CLASS[section.device.status],
                              )}
                            />
                          ) : null}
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
                                nowMs={liveNowMs}
                                onOpenInSplit={openInSplit}
                                onOpenFull={openFullThread}
                                onSettle={handleSettleItem}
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
              </div>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
