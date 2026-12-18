import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { ArrowUpRightIcon, CheckIcon, SquareIcon } from "lucide-react";

import ChatView from "../components/ChatView";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { PoppedOutThreadState } from "../components/ThreadPopoutHost";
import { Button } from "../components/ui/button";
import { ComposerHandleContext } from "../composerHandleContext";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { useThreadProjection } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useThreadPopout } from "../threadPopoutStore";
import { useWeftMessages } from "./i18n";
import {
  canStageSettle,
  extractProjectionLiveSummary,
  type OverviewThreadItem,
} from "./workspaceOverview.logic";

/**
 * Right-hand live stage for Overview Split Inbox.
 * Mounts the real embedded `<ChatView>` so every Evie theme (evie-craft, evie, dune-*,
 * stock T3 themes) natively renders its own conversation canvas, bubbles, composer,
 * ComposerApprovalCard, ChildThreadApprovals, and pending user-input controls.
 */
export function OverviewStagePane(props: {
  readonly item: OverviewThreadItem;
  readonly showDeviceName: boolean;
  readonly onOpenFull: (item: OverviewThreadItem) => void;
  readonly onStop: (item: OverviewThreadItem) => void;
  readonly onSettle: (item: OverviewThreadItem) => void;
}) {
  const { item, showDeviceName, onOpenFull, onStop, onSettle } = props;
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
        className="flex shrink-0 items-start justify-between gap-3 border-b border-border/55 px-5 py-3"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="truncate text-sm font-semibold tracking-tight text-foreground">
            {item.thread.title}
          </h2>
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
