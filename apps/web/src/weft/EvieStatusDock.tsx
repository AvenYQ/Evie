import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { EvieSmartCapsuleResult } from "@t3tools/shared/evieAssistContracts";
import { BotAvatar } from "@t3tools/tasks-web/avatar";
import { useBotForThread } from "@t3tools/tasks-web/botData";
import { useLocale } from "gt-react";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleDotIcon,
  CircleIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  GitCompareArrowsIcon,
  GlobeIcon,
  PresentationIcon,
  ScanSearchIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import { cn } from "~/lib/utils";
import { useOpenLink } from "../browser/useOpenLink";
import { openFileLinkFromChat } from "../components/files/FilePreviewDialog";
import { useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadStructureValue } from "../state/entities";
import { childThreadApprovalsAtom, environmentThreadDetails } from "../state/threads";
import type { SessionPhase } from "../types";
import {
  getCachedEvieSmartCapsule,
  hasFastDirectSmartCapsuleGenerator,
  requestEvieSmartCapsule,
} from "./evieAssistClient";
import { getDedicatedAssistModelSelection, useEvieAssistConfig } from "./evieAssistConfig";
import { attachEvieDockPhysics, useCloseOnOutsidePress } from "./evieDockPhysics";
import { useEvieDress } from "./evieEasterEggs";
import { EvieDotMatrixSignal } from "./EvieDotMatrixSignal";
import { EvieRobot } from "./EvieRobot";
import {
  deriveSmartCapsuleBrief,
  extractSmartCapsuleCandidates,
  mergeSmartCapsuleModelResult,
  toWireSmartCapsuleCandidates,
  type SmartActionKind,
  type SmartActionTone,
  type SmartCapsuleAction,
  type SmartCapsuleBrief,
} from "./evieSmartCapsule.logic";
import {
  EVIE_DOCK_DONE_HOLD_MS,
  formatDockElapsed,
  resolveEvieDockState,
  selectDockRunMeta,
} from "./evieStatusDock.logic";
import { useWeftMessages } from "./i18n";
import { useIsEvieTheme } from "./useIsEvieTheme";
import "./evie-status-dock.css";

export interface EvieStatusDockProps {
  readonly threadRef: ScopedThreadRef | null;
  readonly phase: SessionPhase;
  readonly isPreparingWorktree: boolean;
  readonly pendingApprovalCount: number;
  readonly pendingUserInputCount: number;
  readonly embedded?: boolean;
  /** Portal host callback so ChatComposer renders approvals/questions directly inside this capsule. */
  readonly decisionHostRef?: ((node: HTMLDivElement | null) => void) | undefined;
  /** Subagent approvals slot rendered inside the capsule when no main-thread decision preempts it. */
  readonly childApprovalContent?: ReactNode;
  readonly onStop?: (() => void) | undefined;
  /** Sends a chosen option or quick-reply action immediately so the agent continues in 1 click. */
  readonly onSendPrompt?: ((prompt: string) => void) | undefined;
  readonly onFillPrompt?: ((prompt: string) => void) | undefined;
  /** Optional explicit smart brief override (primarily for isolated tests). */
  readonly smartBriefOverride?: SmartCapsuleBrief | null | undefined;
}

const EMPTY_APPROVALS: ReadonlyArray<unknown> = Object.freeze([]);
const AUTO_SMART_SETTLE_MS = 260;
const MIN_AI_ANALYZE_CHARS = 24;

let dockBootEpochMs = Date.now();
const dismissedBriefIds = new Set<string>();
const settledBriefIds = new Set<string>();

/** Resets in-memory session arming state for deterministic tests. */
export function resetEvieDockSessionForTest(bootEpochMs = Date.now()): void {
  dockBootEpochMs = bootEpochMs;
  dismissedBriefIds.clear();
  settledBriefIds.clear();
}

function readTurnMessageText(
  threadRef: ScopedThreadRef | null,
  messageId: string | null,
  expectedType: "assistant_message" | "user_message",
): string | null {
  if (threadRef === null || messageId === null) return null;
  const projection = appAtomRegistry.get(
    environmentThreadDetails.threadAtom(threadRef),
  )?.projection;
  if (!projection) return null;
  for (let index = projection.turnItems.length - 1; index >= 0; index -= 1) {
    const item = projection.turnItems[index]!;
    if (item.id === messageId && item.type === expectedType) {
      return typeof item.text === "string" ? item.text : null;
    }
  }
  return null;
}

function SmartActionIcon({
  kind,
  tone,
  recommended,
  inDrawer = false,
}: {
  readonly kind: SmartActionKind;
  readonly tone?: SmartActionTone | undefined;
  readonly recommended?: boolean | undefined;
  readonly inDrawer?: boolean | undefined;
}) {
  switch (kind) {
    case "open-url":
      return (
        <GlobeIcon aria-hidden data-evie-dock-tone={tone ?? "web"} className="size-3.5 shrink-0" />
      );
    case "open-doc":
    case "open-file":
      if (tone === "sheet") {
        return (
          <FileSpreadsheetIcon
            aria-hidden
            data-evie-dock-tone="sheet"
            className="size-3.5 shrink-0"
          />
        );
      }
      if (tone === "slide") {
        return (
          <PresentationIcon aria-hidden data-evie-dock-tone="slide" className="size-3.5 shrink-0" />
        );
      }
      return (
        <FileTextIcon
          aria-hidden
          data-evie-dock-tone={tone ?? "neutral"}
          className="size-3.5 shrink-0"
        />
      );
    case "open-diff":
      return (
        <GitCompareArrowsIcon
          aria-hidden
          data-evie-dock-tone="diff"
          className="size-3.5 shrink-0"
        />
      );
    case "reply-choice":
      if (!inDrawer) return null;
      return recommended ? (
        <CircleDotIcon aria-hidden data-evie-dock-tone="accent" className="size-3.5 shrink-0" />
      ) : (
        <CircleIcon aria-hidden data-evie-dock-tone="neutral" className="size-3.5 shrink-0" />
      );
    case "fill-prompt":
      return (
        <ArrowRightIcon aria-hidden data-evie-dock-tone="neutral" className="size-3.5 shrink-0" />
      );
  }
}

function isReplyActionKind(kind: SmartActionKind): boolean {
  return kind === "reply-choice" || kind === "fill-prompt";
}

/**
 * Standalone bottom-anchored Evie Smart Capsule above the composer: persistent ResizeObserver
 * droplet frame morphing smoothly upward across calm 3-stage progress, in-place approvals/choices,
 * and hybrid local + fast-model proactive deliverables.
 */
export const EvieStatusDock = memo(function EvieStatusDock({
  threadRef,
  phase,
  isPreparingWorktree,
  pendingApprovalCount,
  pendingUserInputCount,
  embedded = false,
  decisionHostRef,
  childApprovalContent,
  onStop,
  onSendPrompt,
  onFillPrompt,
  smartBriefOverride,
}: EvieStatusDockProps) {
  const t = useWeftMessages();
  const locale = useLocale();
  const isEvieTheme = useIsEvieTheme();
  const dress = useEvieDress();
  const threadBot = useBotForThread(threadRef);
  const openLink = useOpenLink(threadRef);
  const assistConfig = useEvieAssistConfig();
  const frameRef = useRef<HTMLDivElement | null>(null);

  const runMeta = useThreadStructureValue(threadRef, selectDockRunMeta);
  const childApprovals = useAtomValue(
    childThreadApprovalsAtom(threadRef),
    (list) => list ?? EMPTY_APPROVALS,
  );

  const isCurrentlyRunning =
    phase === "running" || isPreparingWorktree || runMeta.activeRunId !== null;
  const threadScopeKey = threadRef ? `${threadRef.environmentId}:${threadRef.threadId}` : "";
  const smartSourceId = `${threadScopeKey}:${runMeta.latestAssistantMessageId ?? runMeta.latestRunId ?? "latest"}`;
  const [tick, setTick] = useState<{ readonly nowMs: number; readonly elapsedSec: number }>({
    nowMs: 0,
    elapsedSec: 0,
  });
  const [lifecycle, setLifecycle] = useState<{
    readonly scopeKey: string;
    readonly running: boolean;
    readonly armedByLiveRun: boolean;
    readonly lastSettledSourceId: string | null;
    readonly recentlyDone: { readonly elapsedMs: number | null; readonly nonce: number } | null;
  }>({
    scopeKey: threadScopeKey,
    running: isCurrentlyRunning,
    armedByLiveRun: isCurrentlyRunning,
    lastSettledSourceId: null,
    recentlyDone: null,
  });
  const [expanded, setExpanded] = useState(false);
  const [decisionCollapsed, setDecisionCollapsed] = useState(false);
  const [dismissedBriefId, setDismissedBriefId] = useState<string | null>(null);

  if (lifecycle.scopeKey !== threadScopeKey) {
    if (!lifecycle.running && lifecycle.lastSettledSourceId !== null) {
      settledBriefIds.add(lifecycle.lastSettledSourceId);
    }
    setLifecycle({
      scopeKey: threadScopeKey,
      running: isCurrentlyRunning,
      armedByLiveRun: isCurrentlyRunning,
      lastSettledSourceId: null,
      recentlyDone: null,
    });
    if (expanded) setExpanded(false);
    if (decisionCollapsed) setDecisionCollapsed(false);
  } else if (isCurrentlyRunning !== lifecycle.running) {
    if (isCurrentlyRunning) {
      setLifecycle({
        scopeKey: threadScopeKey,
        running: true,
        armedByLiveRun: true,
        lastSettledSourceId: null,
        recentlyDone: null,
      });
      if (expanded) setExpanded(false);
      if (decisionCollapsed) setDecisionCollapsed(false);
    } else {
      const elapsedMs =
        runMeta.activeRunStartedAtMs !== null && tick.nowMs > runMeta.activeRunStartedAtMs
          ? tick.nowMs - runMeta.activeRunStartedAtMs
          : tick.elapsedSec > 0
            ? tick.elapsedSec * 1_000
            : null;
      setLifecycle({
        scopeKey: threadScopeKey,
        running: false,
        armedByLiveRun: true,
        lastSettledSourceId: smartSourceId,
        recentlyDone: runMeta.latestRunFailed
          ? null
          : { elapsedMs, nonce: (lifecycle.recentlyDone?.nonce ?? 0) + 1 },
      });
      if (expanded) setExpanded(false);
    }
  } else if (
    !isCurrentlyRunning &&
    runMeta.latestRunCompletedAtMs !== null &&
    runMeta.latestRunCompletedAtMs >= dockBootEpochMs &&
    !settledBriefIds.has(smartSourceId) &&
    lifecycle.lastSettledSourceId !== smartSourceId
  ) {
    setLifecycle((current) => ({ ...current, lastSettledSourceId: smartSourceId }));
  }

  const doneNonce = lifecycle.recentlyDone?.nonce ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses the celebratory done pill after EVIE_DOCK_DONE_HOLD_MS
  useEffect(() => {
    if (doneNonce === null) return undefined;
    const timer = window.setTimeout(() => {
      setLifecycle((current) =>
        current.recentlyDone?.nonce === doneNonce ? { ...current, recentlyDone: null } : current,
      );
    }, EVIE_DOCK_DONE_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [doneNonce]);

  const hasPendingDecision =
    pendingApprovalCount > 0 || childApprovals.length > 0 || pendingUserInputCount > 0;
  const isFreshBackgroundCompletion =
    runMeta.latestRunCompletedAtMs !== null &&
    runMeta.latestRunCompletedAtMs >= dockBootEpochMs &&
    !settledBriefIds.has(smartSourceId);
  const isCapsuleArmed =
    isCurrentlyRunning ||
    hasPendingDecision ||
    lifecycle.armedByLiveRun ||
    isFreshBackgroundCompletion ||
    (smartBriefOverride !== undefined && smartBriefOverride !== null);
  const isDismissed = dismissedBriefId === smartSourceId || dismissedBriefIds.has(smartSourceId);

  const settledAssistantText =
    smartBriefOverride === undefined && isCapsuleArmed && !isCurrentlyRunning
      ? readTurnMessageText(threadRef, runMeta.latestAssistantMessageId, "assistant_message")
      : null;
  const settledUserPrompt =
    smartBriefOverride === undefined && isCapsuleArmed && !isCurrentlyRunning
      ? readTurnMessageText(threadRef, runMeta.latestUserMessageId, "user_message")
      : null;

  // Layer 1 (0ms): deterministic local whitelist and immediate proactive brief.
  const smartCandidates =
    smartBriefOverride === undefined && isCapsuleArmed && !isCurrentlyRunning
      ? extractSmartCapsuleCandidates({
          assistantText: settledAssistantText,
          changedFiles: runMeta.latestRunChangedFiles,
          locale,
        })
      : [];
  const baseSmartBrief: SmartCapsuleBrief | null =
    smartBriefOverride !== undefined
      ? smartBriefOverride
      : isCapsuleArmed &&
          !isCurrentlyRunning &&
          (runMeta.latestAssistantMessageId !== null ||
            runMeta.latestRunChangedFiles.length > 0 ||
            runMeta.latestRunFailed)
        ? deriveSmartCapsuleBrief({
            sourceId: smartSourceId,
            assistantText: settledAssistantText,
            changedFiles: runMeta.latestRunChangedFiles,
            latestRunFailed: runMeta.latestRunFailed,
            locale,
          })
        : null;

  // Layer 2 (async fast model): auto-smart trigger when a direct HTTP Text Generator is ready.
  const [aiState, setAiState] = useState<{
    readonly sourceId: string;
    readonly status: "idle" | "refining" | "done" | "error";
    readonly result: EvieSmartCapsuleResult | null;
  }>({ sourceId: smartSourceId, status: "idle", result: null });

  if (aiState.sourceId !== smartSourceId) {
    setAiState({ sourceId: smartSourceId, status: "idle", result: null });
  }

  const cachedAiResult =
    smartBriefOverride === undefined && !isCurrentlyRunning
      ? getCachedEvieSmartCapsule(smartSourceId, locale)
      : null;
  const resolvedAiResult =
    cachedAiResult ?? (aiState.sourceId === smartSourceId ? aiState.result : null);
  const isAiRefining = aiState.sourceId === smartSourceId && aiState.status === "refining";

  const canAutoEnhance =
    threadRef !== null && hasFastDirectSmartCapsuleGenerator(threadRef.environmentId);
  const hasMeaningfulReply =
    settledAssistantText !== null && settledAssistantText.trim().length >= MIN_AI_ANALYZE_CHARS;
  const dedicatedModelSelection = threadRef
    ? (getDedicatedAssistModelSelection(assistConfig, "triage", threadRef.environmentId) ??
      getDedicatedAssistModelSelection(assistConfig, "translate", threadRef.environmentId))
    : null;

  const shouldAutoRefine =
    smartBriefOverride === undefined &&
    isCapsuleArmed &&
    !isCurrentlyRunning &&
    !hasPendingDecision &&
    threadRef !== null &&
    hasMeaningfulReply &&
    canAutoEnhance &&
    resolvedAiResult === null &&
    !isDismissed;

  const changedFilesKey = runMeta.latestRunChangedFiles.join("\0");
  const environmentId = threadRef?.environmentId ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-smart background fast-model refinement via EvieAssist RPC when a direct HTTP generator is available
  useEffect(() => {
    if (!shouldAutoRefine || environmentId === null || settledAssistantText === null) {
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setAiState((current) =>
        current.sourceId === smartSourceId && current.status === "idle"
          ? { ...current, status: "refining" }
          : current,
      );
      const wireCandidates = toWireSmartCapsuleCandidates(
        extractSmartCapsuleCandidates({
          assistantText: settledAssistantText,
          changedFiles: changedFilesKey ? changedFilesKey.split("\0") : [],
          locale,
        }),
      );
      void requestEvieSmartCapsule(environmentId, {
        sourceId: smartSourceId,
        ...(settledUserPrompt ? { userPrompt: settledUserPrompt } : {}),
        assistantText: settledAssistantText,
        candidates: wireCandidates,
        latestRunFailed: runMeta.latestRunFailed,
        targetLocale: locale,
        ...(dedicatedModelSelection ? { modelSelection: dedicatedModelSelection } : {}),
      })
        .then((result) => {
          if (cancelled) return;
          setAiState({ sourceId: smartSourceId, status: "done", result });
        })
        .catch(() => {
          if (cancelled) return;
          setAiState((current) =>
            current.sourceId === smartSourceId ? { ...current, status: "error" } : current,
          );
        });
    }, AUTO_SMART_SETTLE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    shouldAutoRefine,
    environmentId,
    smartSourceId,
    settledUserPrompt,
    settledAssistantText,
    changedFilesKey,
    runMeta.latestRunFailed,
    locale,
    dedicatedModelSelection,
  ]);

  const mergedSmartBrief: SmartCapsuleBrief | null =
    smartBriefOverride !== undefined
      ? smartBriefOverride
      : resolvedAiResult !== null
        ? mergeSmartCapsuleModelResult({
            sourceId: smartSourceId,
            baseBrief: baseSmartBrief,
            candidates: smartCandidates,
            modelResult: resolvedAiResult,
          })
        : baseSmartBrief;

  const activeSmartBrief =
    mergedSmartBrief &&
    mergedSmartBrief.sourceId !== dismissedBriefId &&
    !dismissedBriefIds.has(mergedSmartBrief.sourceId)
      ? mergedSmartBrief
      : null;

  const dock = resolveEvieDockState({
    phase,
    isPreparingWorktree,
    pendingApprovalCount,
    childApprovalCount: childApprovals.length,
    pendingUserInputCount,
    runMeta,
    recentlyDone: lifecycle.recentlyDone,
    smartBrief: activeSmartBrief,
    armed: isCapsuleArmed,
  });

  // Persistent water-droplet ResizeObserver + closing ghost crossfade (layout phase avoids 0x0 first paint).
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches ResizeObserver & MutationObserver physics once to the persistent droplet frame
  useLayoutEffect(() => attachEvieDockPhysics(frameRef.current), []);

  const isDecision = dock?.kind === "approval" || dock?.kind === "input";
  const isAssist = dock?.kind === "assist";
  const hasTasks = (dock?.tasks.length ?? 0) > 0;
  const hasSubagents = (dock?.subagents.length ?? 0) > 0;
  // Never show an empty expandable work drawer with only a lonely Stop button.
  const hasWorkDrawer = dock?.isActive === true && (hasTasks || hasSubagents);
  const showInlineStop = dock?.isActive === true && !hasWorkDrawer && onStop !== undefined;
  const canManualRefine =
    smartBriefOverride === undefined &&
    !canAutoEnhance &&
    !isAiRefining &&
    resolvedAiResult === null &&
    hasMeaningfulReply &&
    environmentId !== null;
  const allSmartActions = dock?.smartBrief?.actions ?? [];
  const isChoicePairLead =
    isAssist &&
    allSmartActions.length >= 2 &&
    allSmartActions[0]?.kind === "reply-choice" &&
    allSmartActions[1]?.kind === "reply-choice";
  const inlineSmartActions =
    dock?.smartBrief != null && (isAssist || dock.kind === "blocked")
      ? isChoicePairLead
        ? allSmartActions.slice(0, 2)
        : allSmartActions.slice(0, 1)
      : [];
  const hiddenSmartCount =
    isAssist && dock?.smartBrief != null
      ? Math.max(0, allSmartActions.length - inlineSmartActions.length)
      : 0;
  const hasChoiceDetails =
    isChoicePairLead && allSmartActions.some((action) => Boolean(action.detail));
  const hasSmartDrawer = dock?.smartBrief != null && (hiddenSmartCount > 0 || hasChoiceDetails);
  const showExpandedBody =
    dock !== null &&
    (isDecision
      ? !decisionCollapsed
      : expanded && (hasWorkDrawer || hasSmartDrawer || dock.kind === "blocked"));

  // Auto-collapse non-blocking drawers when pressing anywhere outside the capsule.
  useCloseOnOutsidePress(frameRef, !isDecision && showExpandedBody, () => setExpanded(false));

  const needsClock = dock?.isActive === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives isolated 1s elapsed timer only while the thread is actively working
  useEffect(() => {
    if (!needsClock) return undefined;
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      setTick({ nowMs: now, elapsedSec: Math.floor((now - startedAt) / 1_000) });
    }, 1_000);
    return () => window.clearInterval(id);
  }, [needsClock]);

  const avatarSize = embedded ? 26 : 32;
  const botAvatarSize = embedded ? 25 : 30;
  const elapsedLabel =
    dock?.isActive === true
      ? dock.startedAtMs !== null && tick.nowMs > dock.startedAtMs
        ? formatDockElapsed(tick.nowMs - dock.startedAtMs)
        : tick.elapsedSec > 0
          ? formatDockElapsed(tick.elapsedSec * 1_000)
          : null
      : null;

  const title = (() => {
    if (!dock) return "";
    switch (dock.kind) {
      case "approval":
        return dock.count > 1 ? t.dockApprovalCount(dock.count) : t.dockApproval;
      case "input":
        return t.dockInput;
      case "blocked":
        return t.dockBlocked;
      case "preparing":
        return t.dockPreparing;
      case "thinking":
        return t.dockThinking;
      case "working":
        return t.dockWorking;
      case "writing":
        return t.dockWriting;
      case "waiting-subagents":
        return t.dockSubagents(dock.count);
      case "assist":
        return t.dockDone;
      case "done":
        return t.dockDone;
    }
  })();

  const handleSmartAction = (action: SmartCapsuleAction, event?: MouseEvent<HTMLButtonElement>) => {
    switch (action.kind) {
      case "open-url":
        void openLink(action.payload);
        return;
      case "open-doc":
      case "open-file":
        if (threadRef) {
          openFileLinkFromChat(threadRef, action.payload, undefined);
        }
        return;
      case "open-diff":
        if (threadRef) {
          useRightPanelStore.getState().open(threadRef, "diff");
        }
        return;
      case "reply-choice":
      case "fill-prompt":
        if ((event?.shiftKey || event?.altKey) && onFillPrompt) {
          onFillPrompt(action.payload);
        } else if (onSendPrompt) {
          onSendPrompt(action.payload);
        } else {
          onFillPrompt?.(action.payload);
        }
        setExpanded(false);
        return;
    }
  };

  const handleManualRefine = () => {
    if (environmentId === null || settledAssistantText === null || isAiRefining) return;
    const activeSource = smartSourceId;
    setAiState({ sourceId: activeSource, status: "refining", result: null });
    void requestEvieSmartCapsule(environmentId, {
      sourceId: activeSource,
      ...(settledUserPrompt ? { userPrompt: settledUserPrompt } : {}),
      assistantText: settledAssistantText,
      candidates: toWireSmartCapsuleCandidates(smartCandidates),
      latestRunFailed: runMeta.latestRunFailed,
      targetLocale: locale,
      ...(dedicatedModelSelection ? { modelSelection: dedicatedModelSelection } : {}),
    })
      .then((result) => {
        setAiState((current) =>
          current.sourceId === activeSource
            ? { sourceId: activeSource, status: "done", result }
            : current,
        );
      })
      .catch(() => {
        setAiState((current) =>
          current.sourceId === activeSource ? { ...current, status: "error" } : current,
        );
      });
  };

  const openActions = dock?.smartBrief
    ? dock.smartBrief.actions.filter((action) => !isReplyActionKind(action.kind))
    : [];
  const replyActions = dock?.smartBrief
    ? dock.smartBrief.actions.filter((action) => isReplyActionKind(action.kind))
    : [];
  const replyChoiceCount = replyActions.filter((action) => action.kind === "reply-choice").length;
  const showRecommendedBadge = replyChoiceCount >= 2;
  const isAssistExpanded = isAssist && showExpandedBody && hasSmartDrawer;
  const expandedBarSummary =
    dock?.smartBrief?.summary || t.dockActionCountSummary(allSmartActions.length);

  const metaText =
    dock && (dock.kind === "done" || dock.kind === "assist") && dock.detail
      ? t.dockWorkedFor(dock.detail)
      : elapsedLabel;

  // In collapsed assist mode, the unified expand-pill (+N / Compare) is the sole expand trigger.
  const showToggleButton = dock !== null && (isDecision || hasWorkDrawer || isAssistExpanded);
  const toggleExpandedState = isDecision ? !decisionCollapsed : expanded;
  const onToggleExpand = () => {
    if (isDecision) {
      setDecisionCollapsed((prev) => !prev);
    } else {
      setExpanded((prev) => !prev);
    }
  };

  const showChildApprovalsInside =
    dock?.kind === "approval" &&
    pendingApprovalCount === 0 &&
    pendingUserInputCount === 0 &&
    childApprovalContent != null;

  const isVisible = dock !== null;

  return (
    <div
      data-evie-status-dock=""
      data-dock-visible={isVisible ? "true" : undefined}
      data-dock-kind={dock?.kind}
      data-dock-avatar-state={dock?.avatarState}
      data-dock-compact={embedded ? "true" : undefined}
      data-dock-expanded={showExpandedBody ? "true" : undefined}
      data-dock-decision={isDecision ? "true" : undefined}
      data-dock-refined={dock?.smartBrief?.refinedByModel ? "true" : undefined}
      data-dock-refining={isAiRefining ? "true" : undefined}
      role={isVisible ? "status" : undefined}
      aria-live={isVisible ? "polite" : undefined}
      aria-hidden={!isVisible || undefined}
      inert={!isVisible || undefined}
    >
      <div ref={frameRef} data-evie-dock-part="frame">
        {/* Upper body-slot stays anchored right above the bar at target width so expanded text never reflows. */}
        <div data-evie-dock-part="body-slot">
          {dock ? (
            <>
              {isDecision ? (
                <div
                  data-evie-dock-body="true"
                  data-evie-dock-part="decision-body"
                  hidden={decisionCollapsed}
                >
                  <div ref={decisionHostRef} data-evie-dock-part="decision-portal" />
                  {showChildApprovalsInside ? childApprovalContent : null}
                </div>
              ) : null}

              {!isDecision && showExpandedBody && dock.smartBrief && hasSmartDrawer ? (
                <div data-evie-dock-body="true" data-evie-dock-part="smart-body">
                  <div data-evie-dock-part="action-list">
                    {(isChoicePairLead
                      ? [
                          { kind: "reply" as const, items: replyActions },
                          { kind: "open" as const, items: openActions },
                        ]
                      : [
                          { kind: "open" as const, items: openActions },
                          { kind: "reply" as const, items: replyActions },
                        ]
                    )
                      .filter((group) => group.items.length > 0)
                      .map((group, groupIndex) => (
                        <div key={group.kind} data-evie-dock-part="action-group">
                          {groupIndex > 0 ? (
                            <div data-evie-dock-part="action-divider" aria-hidden />
                          ) : null}
                          {group.items.map((action) => {
                            const isReply = isReplyActionKind(action.kind);
                            const isStackedChoice =
                              action.kind === "reply-choice" && Boolean(action.detail);
                            const showRec =
                              showRecommendedBadge &&
                              action.kind === "reply-choice" &&
                              action.recommended === true;
                            return (
                              <button
                                key={action.id}
                                type="button"
                                data-evie-dock-part="action-row"
                                data-evie-dock-row-recommended={showRec ? "true" : undefined}
                                onClick={(event) => handleSmartAction(action, event)}
                              >
                                <span data-evie-dock-part="action-row-icon">
                                  <SmartActionIcon
                                    kind={action.kind}
                                    tone={action.tone}
                                    recommended={showRec}
                                    inDrawer
                                  />
                                </span>
                                <span
                                  data-evie-dock-part="action-row-main"
                                  data-evie-dock-stacked={isStackedChoice ? "true" : undefined}
                                >
                                  <span data-evie-dock-part="action-row-title-line">
                                    <span data-evie-dock-part="action-row-label">
                                      {action.label}
                                    </span>
                                    {showRec ? (
                                      <span data-evie-dock-part="recommended-badge">
                                        {t.dockRecommended}
                                      </span>
                                    ) : null}
                                  </span>
                                  {isStackedChoice && action.detail ? (
                                    <span data-evie-dock-part="action-row-sub">
                                      {action.detail}
                                    </span>
                                  ) : null}
                                </span>
                                {!isStackedChoice && action.detail ? (
                                  <span data-evie-dock-part="action-row-detail">
                                    {action.detail}
                                  </span>
                                ) : null}
                                {!isReply ? (
                                  <ArrowUpRightIcon
                                    aria-hidden
                                    data-evie-dock-part="row-open-cue"
                                    className="size-3 shrink-0"
                                  />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                  </div>
                </div>
              ) : null}

              {!isDecision && showExpandedBody && hasWorkDrawer ? (
                <div data-evie-dock-body="true" data-evie-dock-part="details">
                  <div data-evie-dock-part="details-header">
                    <div data-evie-dock-part="details-title-group">
                      <span data-evie-dock-part="section-label">
                        {hasTasks ? t.dockTaskProgress : t.dockSubagentsSection}
                      </span>
                      {hasTasks ? (
                        <span data-evie-dock-part="task-ratio">
                          {dock.completedTaskCount}/{dock.tasks.length}
                        </span>
                      ) : null}
                    </div>
                    {onStop ? (
                      <button
                        type="button"
                        data-evie-dock-part="stop-button"
                        onClick={() => {
                          onStop();
                          setExpanded(false);
                        }}
                      >
                        <SquareIcon className="size-2.5 fill-current" />
                        <span>{t.dockStop}</span>
                      </button>
                    ) : null}
                  </div>

                  {hasTasks ? (
                    <ul data-evie-dock-part="task-list">
                      {dock.tasks.map((step) => (
                        <li
                          key={step.id}
                          data-evie-dock-part="task-row"
                          data-evie-dock-task-status={step.status}
                        >
                          <span data-evie-dock-part="task-icon" aria-hidden>
                            {step.status === "completed" ? (
                              <CheckIcon className="size-3.5" />
                            ) : step.status === "running" ? (
                              <EvieDotMatrixSignal pattern="work" live className="size-3" />
                            ) : (
                              <CircleIcon className="size-3" />
                            )}
                          </span>
                          <span data-evie-dock-part="task-text">{step.text}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {hasSubagents ? (
                    <div data-evie-dock-part="subagent-group">
                      {hasTasks ? (
                        <span data-evie-dock-part="section-label">{t.dockSubagentsSection}</span>
                      ) : null}
                      {dock.subagents.map((sub) => (
                        <div key={sub.id} data-evie-dock-part="detail-row">
                          <EvieDotMatrixSignal
                            pattern="wait"
                            live
                            className="size-3 shrink-0 opacity-75"
                          />
                          <span className="truncate">{sub.title}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        {/* Bottom-pinned bar rides frame's live 100% width so avatar and controls glide seamlessly with the walls. */}
        {dock ? (
          <div data-evie-dock-part="header">
            <span
              data-evie-dock-part="avatar"
              data-evie-dock-avatar-kind={threadBot ? "bot" : "evie"}
              data-evie-dock-bot-id={threadBot?.agent.id}
              style={{ width: avatarSize, height: avatarSize }}
            >
              {threadBot ? (
                <BotAvatar
                  key={threadBot.agent.id}
                  botId={threadBot.agent.id}
                  appearance={threadBot.appearance}
                  size={botAvatarSize}
                  state={dock.avatarState}
                  live={dock.isActive || dock.avatarState === "done" || dock.kind === "blocked"}
                  interactive
                  brushable={false}
                />
              ) : (
                <EvieRobot
                  size={avatarSize}
                  state={dock.avatarState}
                  live={dock.isActive || dock.avatarState === "done" || dock.kind === "blocked"}
                  interactive
                  dress={isEvieTheme ? dress : null}
                />
              )}
            </span>

            {isAssistExpanded ? (
              <>
                <span data-evie-dock-part="expanded-summary">{expandedBarSummary}</span>
                {isAiRefining ? (
                  <span data-evie-dock-part="refine-status">{t.dockAnalyzing}</span>
                ) : canManualRefine ? (
                  <button
                    type="button"
                    data-evie-dock-part="refine-button"
                    onClick={handleManualRefine}
                  >
                    <ScanSearchIcon aria-hidden className="size-3 shrink-0" />
                    <span>{t.dockDeepAnalyze}</span>
                  </button>
                ) : null}
              </>
            ) : isAssist && inlineSmartActions.length > 0 ? (
              <div
                data-evie-dock-part="inline-actions"
                data-evie-dock-inline-mode={isChoicePairLead ? "choices" : "single"}
              >
                {inlineSmartActions.map((action) => {
                  const showRecDot =
                    showRecommendedBadge &&
                    action.kind === "reply-choice" &&
                    action.recommended === true;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      data-evie-dock-action={action.kind}
                      data-evie-dock-action-recommended={showRecDot ? "true" : undefined}
                      onClick={(event) => handleSmartAction(action, event)}
                    >
                      {showRecDot ? (
                        <span data-evie-dock-part="rec-dot" aria-hidden />
                      ) : (
                        <SmartActionIcon kind={action.kind} tone={action.tone} />
                      )}
                      <span data-evie-dock-part="action-label">{action.label}</span>
                    </button>
                  );
                })}
                {hasSmartDrawer ? (
                  <button
                    type="button"
                    data-evie-dock-part="expand-pill"
                    aria-expanded={false}
                    aria-label={t.dockMoreActions}
                    onClick={onToggleExpand}
                  >
                    <span>
                      {hiddenSmartCount > 0 ? `+${hiddenSmartCount}` : t.dockCompareChoices}
                    </span>
                    <ChevronUpIcon aria-hidden className="size-3 shrink-0" />
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                <span data-evie-dock-part="title">
                  <span data-evie-dock-measure="text">{title}</span>
                </span>
                {hasTasks && dock.isActive ? (
                  <span data-evie-dock-part="task-ratio">
                    {dock.completedTaskCount}/{dock.tasks.length}
                  </span>
                ) : null}
                {dock.progressStage !== null ? (
                  <span
                    data-evie-dock-part="progress"
                    data-dock-stage={dock.progressStage}
                    aria-hidden
                  >
                    {([1, 2, 3] as const).map((step) => (
                      <span
                        key={step}
                        data-evie-dock-step={
                          step < dock.progressStage!
                            ? "done"
                            : step === dock.progressStage!
                              ? "current"
                              : "pending"
                        }
                      />
                    ))}
                  </span>
                ) : null}
                {metaText ? <span data-evie-dock-part="meta">{metaText}</span> : null}
                {dock.kind === "blocked" && inlineSmartActions[0] ? (
                  <button
                    type="button"
                    data-evie-dock-action={inlineSmartActions[0].kind}
                    onClick={(event) => handleSmartAction(inlineSmartActions[0]!, event)}
                  >
                    <SmartActionIcon
                      kind={inlineSmartActions[0].kind}
                      tone={inlineSmartActions[0].tone}
                    />
                    <span data-evie-dock-part="action-label">{inlineSmartActions[0].label}</span>
                  </button>
                ) : null}
              </>
            )}

            {showInlineStop ? (
              <button
                type="button"
                data-evie-dock-part="inline-stop"
                aria-label={t.dockStop}
                onClick={onStop}
              >
                <SquareIcon className="size-2.5 fill-current" />
              </button>
            ) : null}

            {showToggleButton ? (
              <button
                type="button"
                data-evie-dock-part="toggle"
                aria-expanded={toggleExpandedState}
                aria-label={
                  toggleExpandedState ? t.dockCollapse : isAssist ? t.dockMoreActions : t.dockExpand
                }
                onClick={onToggleExpand}
              >
                <ChevronDownIcon
                  className={cn(
                    "size-3.5 transition-transform duration-300 ease-out",
                    !toggleExpandedState && "rotate-180",
                  )}
                />
              </button>
            ) : null}

            {isAssist && dock.smartBrief ? (
              <button
                type="button"
                data-evie-dock-part="dismiss"
                aria-label={t.dockDismiss}
                onClick={() => {
                  dismissedBriefIds.add(dock.smartBrief!.sourceId);
                  setDismissedBriefId(dock.smartBrief!.sourceId);
                  setExpanded(false);
                }}
              >
                <XIcon className="size-3.5" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
});
