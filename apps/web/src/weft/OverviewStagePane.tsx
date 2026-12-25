import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  ArrowUpRightIcon,
  CheckIcon,
  LayersIcon,
  MessagesSquareIcon,
  SquareIcon,
} from "lucide-react";

import ChatView from "../components/ChatView";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { PoppedOutThreadState } from "../components/ThreadPopoutHost";
import { Button } from "../components/ui/button";
import { ComposerHandleContext } from "../composerHandleContext";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { cn } from "../lib/utils";
import { useThreadProjection } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useThreadPopout } from "../threadPopoutStore";
import { useWeftMessages } from "./i18n";
import { OverviewDecisionCard } from "./OverviewDecisionCard";
import { OverviewPriorityPicker } from "./OverviewPriorityGlyph";
import type {
  OverviewAiPriorityLevel,
  OverviewPriorityLevel,
  ResolvedThreadPriority,
} from "./overviewTriage.logic";
import {
  canStageSettle,
  extractProjectionLiveSummary,
  type OverviewThreadItem,
} from "./workspaceOverview.logic";

export type OverviewStageViewMode = "card" | "chat";

/**
 * Right-hand live stage for Overview Split Inbox.
 * Supports toggling cleanly between Dream-style Single-Card Decision View (`card`, default)
 * and the real embedded `<ChatView>` (`chat`) so every Evie theme adapts natively while
 * keeping long chat histories out of the way until needed.
 */
export function OverviewStagePane(props: {
  readonly item: OverviewThreadItem;
  readonly priority: ResolvedThreadPriority;
  readonly scoring: boolean;
  readonly nowMs: number;
  readonly stageMode: OverviewStageViewMode;
  readonly showDeviceName: boolean;
  readonly onStageModeChange: (mode: OverviewStageViewMode) => void;
  readonly onOpenFull: (item: OverviewThreadItem) => void;
  readonly onStop: (item: OverviewThreadItem) => void;
  readonly onSettle: (item: OverviewThreadItem) => void;
  readonly onSnooze: (item: OverviewThreadItem) => void;
  readonly onSelectPriority: (level: OverviewPriorityLevel) => void;
  readonly onResetPriority: () => void;
  readonly onRememberProjectLevel: (level: OverviewAiPriorityLevel) => void;
}) {
  const {
    item,
    priority,
    scoring,
    nowMs,
    stageMode,
    showDeviceName,
    onStageModeChange,
    onOpenFull,
    onStop,
    onSettle,
    onSnooze,
    onSelectPriority,
    onResetPriority,
    onRememberProjectLevel,
  } = props;
  const t = useWeftMessages();
  const threadRef = scopeThreadRef(item.thread.environmentId, item.thread.id);
  const canOperate = useEnvironmentScope(item.thread.environmentId, AuthOrchestrationOperateScope);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const projectionState = useThreadProjection(threadRef);
  const liveSummary = extractProjectionLiveSummary(
    projectionState?.projection ?? null,
    item.urgency,
    t,
  );

  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: () => onOpenFull(item),
    runShellCommand: () => onOpenFull(item),
  };

  const projectLabel = item.project
    ? item.project.isScratch
      ? t.overviewScratchProject
      : item.project.title
    : t.overviewScratchProject;
  const canRememberProject = item.project !== null && !item.project.isScratch;
  const modelLabel = item.thread.modelSelection?.model ?? null;
  const branchLabel = item.thread.branch;
  const subagentCount = item.thread.runningSubagentCount ?? 0;

  return (
    <section
      data-testid="overview-stage-pane"
      data-weft-overview-stage=""
      aria-label={item.thread.title}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div
        data-testid="overview-stage-header"
        data-weft-overview-stage-header=""
        className="flex shrink-0 items-center justify-between gap-3 border-b border-border/55 px-5 py-2.5"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-sm font-semibold tracking-tight text-foreground">
              {item.thread.title}
            </h2>
            {stageMode === "chat" ? (
              <OverviewPriorityPicker
                priority={priority}
                variant="icon"
                projectTitle={canRememberProject ? projectLabel : null}
                scoring={scoring}
                testId="stage-header-priority-picker"
                onSelectLevel={onSelectPriority}
                onResetAuto={onResetPriority}
                onRememberProjectLevel={onRememberProjectLevel}
              />
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            <span>{projectLabel}</span>
            {showDeviceName ? (
              <>
                <span aria-hidden className="opacity-35">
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
            {branchLabel ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="font-mono text-2xs">{branchLabel}</span>
              </>
            ) : null}
            {modelLabel ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span>{modelLabel}</span>
              </>
            ) : null}
            {subagentCount > 0 ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="tabular-nums">{t.overviewSubagentCount(subagentCount)}</span>
              </>
            ) : null}
            {liveSummary?.hasDiff ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-2xs tabular-nums">
                  {liveSummary.diffAdditions > 0 ? (
                    <span className="text-success">+{liveSummary.diffAdditions}</span>
                  ) : null}
                  {liveSummary.diffDeletions > 0 ? (
                    <span className="text-destructive">-{liveSummary.diffDeletions}</span>
                  ) : null}
                </span>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div
            role="tablist"
            aria-label={t.overviewStageModeCard}
            className="flex items-center gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={stageMode === "card"}
              data-testid="overview-stage-mode-card"
              onClick={() => onStageModeChange("card")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-2xs transition-colors",
                stageMode === "card"
                  ? "bg-card font-medium text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <LayersIcon className="size-3" aria-hidden />
              <span>{t.overviewStageModeCard}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stageMode === "chat"}
              data-testid="overview-stage-mode-chat"
              onClick={() => onStageModeChange("chat")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-2xs transition-colors",
                stageMode === "chat"
                  ? "bg-card font-medium text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <MessagesSquareIcon className="size-3" aria-hidden />
              <span>{t.overviewStageModeChat}</span>
            </button>
          </div>

          {item.urgency === "working" && canOperate ? (
            <Button
              type="button"
              size="xs"
              variant="ghost-destructive"
              data-testid="overview-stage-stop"
              onClick={() => onStop(item)}
            >
              <SquareIcon className="size-2.5 fill-current" aria-hidden />
              {t.overviewActionStop}
            </Button>
          ) : null}
          {canStageSettle(item.urgency) && canOperate ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-testid="overview-stage-settle"
              onClick={() => onSettle(item)}
            >
              <CheckIcon className="size-3" aria-hidden />
              {t.overviewActionSettle}
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-testid="overview-stage-open-full"
            onClick={() => onOpenFull(item)}
          >
            {t.overviewActionOpenFull}
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {poppedOut ? (
          <PoppedOutThreadState threadRef={threadRef} />
        ) : stageMode === "card" ? (
          <OverviewDecisionCard
            key={item.key}
            item={item}
            priority={priority}
            scoring={scoring}
            nowMs={nowMs}
            showDeviceName={showDeviceName}
            onSwitchToFullChat={() => onStageModeChange("chat")}
            onOpenFull={onOpenFull}
            onStop={onStop}
            onSettle={onSettle}
            onSnooze={onSnooze}
            onSelectPriority={onSelectPriority}
            onResetPriority={onResetPriority}
            onRememberProjectLevel={onRememberProjectLevel}
          />
        ) : (
          <ComposerHandleContext value={null}>
            <ChatView
              key={item.key}
              environmentId={item.thread.environmentId}
              threadId={item.thread.id}
              routeKind="server"
              embedded={panel}
            />
          </ComposerHandleContext>
        )}
      </div>
    </section>
  );
}
