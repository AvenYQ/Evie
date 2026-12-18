import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  derivePendingThreadRequests,
  questionAnswerModel,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
} from "@t3tools/contracts";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CornerDownRightIcon,
  FileDiffIcon,
  ListFilterIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  SendHorizontalIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { AssistantMessageMarkdown } from "../components/chat/AssistantMessageMarkdown";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { Button } from "../components/ui/button";
import { isEditableFocused } from "../lib/editableFocus";
import { cn, newMessageId } from "../lib/utils";
import { derivePendingApprovals, derivePendingUserInputs } from "../session-logic";
import { useThreadProjection } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { orderApprovalChoices, useApprovalMessages } from "./ComposerApprovalCard";
import { useWeftMessages } from "./i18n";
import { OverviewPriorityPicker, OverviewProviderIcon } from "./OverviewPriorityGlyph";
import { OverviewStatusGlyph } from "./OverviewStatusGlyph";
import {
  extractDecisionCardModel,
  type OverviewAiPriorityLevel,
  type OverviewPriorityLevel,
  type ResolvedThreadPriority,
} from "./overviewTriage.logic";
import {
  canStageSettle,
  extractShellActivityLine,
  formatCompactAge,
  formatElapsedClock,
  resolveOverviewProvider,
  type OverviewThreadItem,
} from "./workspaceOverview.logic";

function statusPillLabel(
  urgency: OverviewThreadItem["urgency"],
  t: ReturnType<typeof useWeftMessages>,
): string {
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

/**
 * Dream-inspired single-card decision view for Overview's right-hand stage.
 * Collapses long conversation logs behind a one-click "Expand full chat" toggle,
 * spotlighting only the current decision, latest output, changed files, and a sleek
 * floating bottom action capsule.
 */
export function OverviewDecisionCard(props: {
  readonly item: OverviewThreadItem;
  readonly priority: ResolvedThreadPriority;
  readonly scoring: boolean;
  readonly nowMs: number;
  readonly showDeviceName: boolean;
  readonly onSwitchToFullChat: () => void;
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
    showDeviceName,
    onSwitchToFullChat,
    onOpenFull,
    onStop,
    onSettle,
    onSnooze,
    onSelectPriority,
    onResetPriority,
    onRememberProjectLevel,
  } = props;

  const t = useWeftMessages();
  const approvalMessages = useApprovalMessages();
  const threadRef = scopeThreadRef(item.thread.environmentId, item.thread.id);
  const canOperate = useEnvironmentScope(item.thread.environmentId, AuthOrchestrationOperateScope);
  const projectionState = useThreadProjection(threadRef);
  const projection = projectionState?.projection ?? null;
  const childApprovals = useAtomValue(childThreadApprovalsAtom(threadRef));

  const respondApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [dispatchMode, setDispatchMode] = useState<"steer" | "queue">("steer");
  const [filesExpanded, setFilesExpanded] = useState<boolean | null>(null);
  const replyInputRef = useRef<HTMLInputElement | null>(null);

  const pendingRequests = projection ? derivePendingThreadRequests(projection) : null;
  const pendingApprovals = pendingRequests ? derivePendingApprovals(pendingRequests.approvals) : [];
  const pendingUserInputs = pendingRequests
    ? derivePendingUserInputs(pendingRequests.userInputs)
    : [];

  const activeApproval = pendingApprovals[0] ?? null;
  const activeChildApproval = activeApproval === null ? (childApprovals[0] ?? null) : null;
  const activeUserInput =
    activeApproval === null && activeChildApproval === null ? (pendingUserInputs[0] ?? null) : null;

  const cardModel = extractDecisionCardModel(projection, item, t);
  const provider = resolveOverviewProvider(item.thread, t.overviewOtherProvider);
  const projectLabel = item.project
    ? item.project.isScratch
      ? t.overviewScratchProject
      : item.project.title
    : t.overviewScratchProject;
  const canRememberProject = item.project !== null && !item.project.isScratch;
  const timeLabel =
    item.urgency === "working"
      ? formatElapsedClock(item.workingStartedAt, nowMs)
      : formatCompactAge(item.sortTimestampMs, nowMs, t);

  const effectiveApproval = activeApproval
    ? {
        approval: activeApproval,
        envId: item.thread.environmentId,
        threadId: item.thread.id,
        subagentTitle: undefined,
      }
    : activeChildApproval
      ? {
          approval: activeChildApproval.approval,
          envId: activeChildApproval.thread.environmentId,
          threadId: activeChildApproval.thread.threadId,
          subagentTitle: activeChildApproval.title,
        }
      : null;

  const approvalChoices = effectiveApproval
    ? orderApprovalChoices(effectiveApproval.approval.options, approvalMessages, "direct").choices
    : [];
  const approvalIsLive = effectiveApproval?.approval.responseCapability === "live";

  const singleQuestion =
    activeUserInput &&
    activeUserInput.questions.length === 1 &&
    !activeUserInput.questions[0]?.multiSelect &&
    (activeUserInput.questions[0]?.options.length ?? 0) > 0
      ? activeUserInput.questions[0]!
      : null;

  const submitApproval = async (decision: ProviderApprovalDecision) => {
    if (!effectiveApproval || !canOperate || submitting) return;
    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await respondApproval({
        environmentId: effectiveApproval.envId,
        input: {
          threadId: effectiveApproval.threadId,
          requestId: effectiveApproval.approval.requestId,
          decision,
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        setErrorText(approvalMessages.failed);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const submitSingleOptionAnswer = async (
    requestId: RuntimeRequestId,
    questionId: string,
    optionValue: string,
  ) => {
    if (!canOperate || submitting || !activeUserInput) return;
    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await respondUserInput({
        environmentId: item.thread.environmentId,
        input: {
          threadId: item.thread.id,
          requestId,
          answers: { [questionId]: optionValue },
          ...questionAnswerModel(activeUserInput, projection?.thread.modelSelection, undefined),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        setErrorText(approvalMessages.failed);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || !canOperate || submitting) return;
    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await startTurn({
        environmentId: item.thread.environmentId,
        input: {
          threadId: item.thread.id,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: trimmed,
            attachments: [],
          },
          ...(item.thread.modelSelection ? { modelSelection: item.thread.modelSelection } : {}),
          runtimeMode: item.thread.runtimeMode,
          interactionMode: item.thread.interactionMode,
          ...(item.urgency === "working" ? { dispatchMode } : {}),
          createdAt: new Date().toISOString(),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        setErrorText(approvalMessages.failed);
      } else {
        setReplyText("");
        setReplyOpen(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openReplyBox = () => {
    setReplyOpen(true);
    window.requestAnimationFrame(() => {
      replyInputRef.current?.focus();
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- handles card-scoped R (reply) and 1/2/3/Enter quick-decision shortcuts
  useEffect(() => {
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

      if (!event.repeat && (event.key === "r" || event.key === "R") && canOperate) {
        event.preventDefault();
        setReplyOpen(true);
        window.requestAnimationFrame(() => {
          replyInputRef.current?.focus();
        });
        return;
      }

      if (effectiveApproval && approvalIsLive && canOperate && !submitting) {
        if (!event.repeat && event.key === "Enter" && approvalChoices[0]) {
          event.preventDefault();
          void submitApproval(approvalChoices[0].decision);
          return;
        }
        if (!event.repeat && /^[1-9]$/.test(event.key)) {
          const choice = approvalChoices[Number(event.key) - 1];
          if (choice) {
            event.preventDefault();
            void submitApproval(choice.decision);
          }
          return;
        }
      }

      if (singleQuestion && activeUserInput && canOperate && !submitting) {
        if (!event.repeat && /^[1-9]$/.test(event.key)) {
          const option = singleQuestion.options[Number(event.key) - 1];
          if (option) {
            event.preventDefault();
            void submitSingleOptionAnswer(
              activeUserInput.requestId,
              singleQuestion.id,
              option.value ?? option.label,
            );
          }
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const headline = effectiveApproval
    ? effectiveApproval.subagentTitle
      ? approvalMessages.subagentQuestion[effectiveApproval.approval.requestKind]
      : approvalMessages.question[effectiveApproval.approval.requestKind]
    : singleQuestion
      ? singleQuestion.question
      : activeUserInput?.questions[0]?.question
        ? activeUserInput.questions[0].question
        : priority.headline
          ? priority.headline
          : item.thread.title;

  const showThreadTitleSubline =
    headline.trim().toLowerCase() !== item.thread.title.trim().toLowerCase();

  const liveActivityLine =
    cardModel.liveVerb || extractShellActivityLine(item.thread, item.urgency, t);
  const canSnoozeHere =
    canOperate &&
    (item.urgency === "unread" || item.urgency === "failed" || item.urgency === "idle");

  const showFilesExpanded =
    filesExpanded !== null ? filesExpanded : cardModel.changedFiles.length <= 5;
  const subagentCount = item.thread.runningSubagentCount ?? 0;

  return (
    <div
      data-testid="overview-decision-card-view"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-28 scrollbar-gutter-both sm:px-8 sm:pt-7">
        <div className="mx-auto flex w-full max-w-[740px] flex-col gap-3.5">
          {/* Top metadata row: status · clickable priority · agent/project · expand full history */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/75 px-2.5 py-0.5 text-xs font-medium text-foreground">
                <OverviewStatusGlyph urgency={item.urgency} />
                <span>{statusPillLabel(item.urgency, t)}</span>
              </span>

              <OverviewPriorityPicker
                priority={priority}
                variant="pill"
                projectTitle={canRememberProject ? projectLabel : null}
                scoring={scoring}
                testId="decision-card-priority-picker"
                onSelectLevel={onSelectPriority}
                onResetAuto={onResetPriority}
                onRememberProjectLevel={onRememberProjectLevel}
              />

              <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-border/60 bg-card/55 px-2.5 py-0.5">
                <OverviewProviderIcon providerId={provider.id} label={provider.label} />
                <span className="max-w-36 truncate text-foreground/85">{projectLabel}</span>
                {showDeviceName ? (
                  <>
                    <span aria-hidden className="opacity-35">
                      ·
                    </span>
                    <EnvironmentMachineIcon
                      kind={item.device.machine}
                      className="size-3 opacity-70"
                    />
                    <span className="truncate">{item.device.label}</span>
                  </>
                ) : null}
              </span>

              {timeLabel ? (
                <span className="px-1 font-mono text-2xs tabular-nums text-muted-foreground/75">
                  {timeLabel}
                </span>
              ) : null}
            </div>

            <button
              type="button"
              data-testid="decision-card-expand-chat"
              onClick={onSwitchToFullChat}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <MessagesSquareIcon className="size-3.5 opacity-75" aria-hidden />
              <span>
                {cardModel.earlierMessageCount > 0
                  ? t.overviewCardEarlierMessages(cardModel.earlierMessageCount)
                  : t.overviewCardExpandFullChat}
              </span>
            </button>
          </div>

          {/* Main Single Decision Card */}
          <article
            data-testid="overview-decision-card"
            data-weft-decision-card=""
            className="flex flex-col gap-4 rounded-2xl border border-border/75 bg-card/88 px-5 py-5 shadow-2xs sm:px-6 sm:py-6"
          >
            <header className="flex flex-col gap-1.5">
              <h2 className="text-base leading-snug font-semibold tracking-tight text-foreground sm:text-lg">
                {headline}
              </h2>
              {showThreadTitleSubline ? (
                <p className="text-xs text-muted-foreground">{item.thread.title}</p>
              ) : null}
              {priority.reason ? (
                <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground/90">
                  <ListFilterIcon className="size-3 shrink-0 opacity-70" aria-hidden />
                  <span>
                    {t.overviewCardInsightPrefix}: {priority.reason}
                  </span>
                </div>
              ) : null}
            </header>

            {cardModel.latestUserPrompt &&
            cardModel.latestUserPrompt.toLowerCase() !== item.thread.title.trim().toLowerCase() ? (
              <div className="flex items-baseline gap-2 rounded-xl bg-foreground/[0.035] px-3.5 py-2 text-xs text-muted-foreground">
                <span className="shrink-0 font-medium text-foreground/70">
                  {t.overviewCardLatestPromptLabel}
                </span>
                <span className="min-w-0 flex-1 truncate">{cardModel.latestUserPrompt}</span>
              </div>
            ) : null}

            {/* Live working telemetry strip */}
            {item.urgency === "working" ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/65 bg-background/60 px-3.5 py-2.5 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <OverviewStatusGlyph urgency="working" />
                  <span className="truncate font-medium text-foreground">
                    {liveActivityLine || t.overviewCardWorkingHeadline}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 font-mono text-2xs tabular-nums text-muted-foreground">
                  {subagentCount > 0 ? <span>{t.overviewSubagentCount(subagentCount)}</span> : null}
                  {timeLabel ? <span>{timeLabel}</span> : null}
                </div>
              </div>
            ) : null}

            {/* Pending approval choices */}
            {effectiveApproval ? (
              <div
                data-testid="decision-card-approval"
                className="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-background/70 px-4 py-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                    {effectiveApproval.subagentTitle ? (
                      <>
                        <CornerDownRightIcon className="size-3 shrink-0" aria-hidden />
                        <span className="truncate font-medium text-foreground/85">
                          {effectiveApproval.subagentTitle}
                        </span>
                        <span aria-hidden className="opacity-40">
                          ·
                        </span>
                      </>
                    ) : null}
                    <span>
                      {effectiveApproval.approval.appName
                        ? `${effectiveApproval.approval.appName} · ${approvalMessages.kind[effectiveApproval.approval.requestKind]}`
                        : approvalMessages.kind[effectiveApproval.approval.requestKind]}
                    </span>
                  </span>
                  {pendingApprovals.length + childApprovals.length > 1 ? (
                    <span className="tabular-nums">
                      {approvalMessages.remaining(
                        pendingApprovals.length + childApprovals.length - 1,
                      )}
                    </span>
                  ) : null}
                </div>
                {effectiveApproval.approval.reason ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {effectiveApproval.approval.reason}
                  </p>
                ) : null}
                {effectiveApproval.approval.detail ? (
                  <code className="block max-h-40 overflow-auto rounded-lg bg-muted/75 px-3 py-2 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground">
                    {effectiveApproval.approval.detail}
                  </code>
                ) : null}
                {approvalIsLive ? (
                  <div className="flex flex-col gap-1 pt-0.5">
                    {approvalChoices.map((choice, index) => (
                      <button
                        key={choice.decision}
                        type="button"
                        disabled={!canOperate || submitting}
                        onClick={() => void submitApproval(choice.decision)}
                        className={cn(
                          "flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors",
                          index === 0
                            ? "bg-foreground/[0.08] font-medium"
                            : "hover:bg-foreground/[0.045]",
                          "disabled:cursor-default disabled:opacity-55",
                        )}
                      >
                        <kbd
                          className={cn(
                            "inline-flex size-5 flex-none items-center justify-center rounded-md border font-mono text-2xs tabular-nums",
                            index === 0
                              ? "border-transparent bg-primary font-semibold text-primary-foreground"
                              : "border-border bg-background text-muted-foreground",
                          )}
                        >
                          {index + 1}
                        </kbd>
                        <span className="min-w-0 flex-1 break-words">{choice.label}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">{approvalMessages.expired}</p>
                )}
              </div>
            ) : null}

            {/* Pending user input */}
            {singleQuestion && activeUserInput ? (
              <div
                data-testid="decision-card-question"
                className="flex flex-col gap-2 rounded-xl border border-border/80 bg-background/70 px-4 py-3.5"
              >
                <div className="flex flex-col gap-1">
                  {singleQuestion.options.map((option, index) => (
                    <button
                      key={option.label}
                      type="button"
                      disabled={!canOperate || submitting}
                      onClick={() =>
                        void submitSingleOptionAnswer(
                          activeUserInput.requestId,
                          singleQuestion.id,
                          option.value ?? option.label,
                        )
                      }
                      className={cn(
                        "flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors",
                        index === 0
                          ? "bg-foreground/[0.08] font-medium"
                          : "hover:bg-foreground/[0.045]",
                        "disabled:cursor-default disabled:opacity-55",
                      )}
                    >
                      <kbd
                        className={cn(
                          "inline-flex size-5 flex-none items-center justify-center rounded-md border font-mono text-2xs tabular-nums",
                          index === 0
                            ? "border-transparent bg-primary font-semibold text-primary-foreground"
                            : "border-border bg-background text-muted-foreground",
                        )}
                      >
                        {index + 1}
                      </kbd>
                      <span className="min-w-0 flex-1 break-words">{option.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : activeUserInput ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-background/70 px-4 py-3 text-xs">
                <span className="min-w-0 truncate text-foreground">
                  {activeUserInput.questions[0]?.question ?? t.overviewStatusInput}
                </span>
                <Button type="button" size="xs" variant="outline" onClick={onSwitchToFullChat}>
                  {t.overviewCardExpandFullChat}
                </Button>
              </div>
            ) : null}

            {/* Failure detail */}
            {item.urgency === "failed" && cardModel.latestErrorMessage ? (
              <div className="flex flex-col gap-1.5 rounded-xl border border-destructive/30 bg-background/70 px-4 py-3">
                <span className="text-2xs font-medium text-destructive">
                  {t.overviewCardErrorBadge}
                </span>
                <code className="block max-h-32 overflow-auto font-mono text-xs leading-5 whitespace-pre-wrap text-foreground/90">
                  {cardModel.latestErrorMessage}
                </code>
              </div>
            ) : null}

            {/* Proposed plan preview */}
            {cardModel.proposedPlanMarkdown ? (
              <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-background/60 px-4 py-3">
                <span className="text-2xs font-medium text-muted-foreground">
                  {t.overviewCardPlanBadge}
                </span>
                <div className="max-h-56 overflow-y-auto text-sm leading-relaxed">
                  <AssistantMessageMarkdown
                    text={cardModel.proposedPlanMarkdown}
                    cwd={item.project?.workspaceRoot}
                    threadRef={threadRef}
                  />
                </div>
              </div>
            ) : null}

            {/* Spotlighted latest assistant answer */}
            {cardModel.latestAssistantMarkdown ? (
              <div
                data-testid="decision-card-assistant-body"
                className="max-h-[44vh] overflow-y-auto pr-1 text-sm leading-relaxed text-foreground/92"
              >
                <AssistantMessageMarkdown
                  text={cardModel.latestAssistantMarkdown}
                  cwd={item.project?.workspaceRoot}
                  threadRef={threadRef}
                  isStreaming={cardModel.latestAssistantStreaming}
                />
              </div>
            ) : !effectiveApproval && !activeUserInput && !cardModel.latestErrorMessage ? (
              <p className="py-2 text-xs text-muted-foreground">
                {liveActivityLine || t.overviewCardNoOutputYet}
              </p>
            ) : null}

            {/* Changed files summary strip */}
            {cardModel.changedFiles.length > 0 ? (
              <div className="flex flex-col overflow-hidden rounded-xl border border-border/65 bg-background/55">
                <div className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setFilesExpanded(!showFilesExpanded)}
                    className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-foreground/85 hover:text-foreground"
                  >
                    <FileDiffIcon className="size-3.5 text-muted-foreground" aria-hidden />
                    <span>{t.overviewCardFilesChanged(cardModel.changedFiles.length)}</span>
                    <span className="inline-flex items-center gap-1 font-mono text-2xs tabular-nums">
                      {cardModel.diffAdditions > 0 ? (
                        <span className="text-success">+{cardModel.diffAdditions}</span>
                      ) : null}
                      {cardModel.diffDeletions > 0 ? (
                        <span className="text-destructive">-{cardModel.diffDeletions}</span>
                      ) : null}
                    </span>
                    <ChevronDownIcon
                      aria-hidden
                      className={cn(
                        "size-3 text-muted-foreground transition-transform",
                        showFilesExpanded && "rotate-180",
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenFull(item)}
                    className="inline-flex cursor-pointer items-center gap-1 text-2xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>{t.overviewCardOpenDiff}</span>
                    <ArrowUpRightIcon className="size-3" aria-hidden />
                  </button>
                </div>
                {showFilesExpanded ? (
                  <ul className="divide-y divide-border/40 border-t border-border/50 px-3.5 py-1">
                    {cardModel.changedFiles.map((file) => (
                      <li
                        key={file.path}
                        className="flex items-center justify-between gap-3 py-1 font-mono text-2xs"
                      >
                        <span className="min-w-0 flex-1 truncate text-foreground/80">
                          {file.path}
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                          {file.additions > 0 ? (
                            <span className="text-success">+{file.additions}</span>
                          ) : null}
                          {file.deletions > 0 ? (
                            <span className="text-destructive">-{file.deletions}</span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {errorText ? (
              <p role="alert" className="text-xs text-destructive">
                {errorText}
              </p>
            ) : null}
          </article>
        </div>
      </div>

      {/* Floating sleek bottom action capsule */}
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
        {replyOpen ? (
          <form
            data-testid="decision-card-reply-form"
            data-weft-decision-dock=""
            onSubmit={(event) => void handleSendReply(event)}
            className="pointer-events-auto flex w-full max-w-[660px] items-center gap-2 rounded-2xl border border-border/85 bg-card/95 px-3 py-2 shadow-lg backdrop-blur-md"
          >
            {item.urgency === "working" ? (
              <button
                type="button"
                onClick={() => setDispatchMode((mode) => (mode === "steer" ? "queue" : "steer"))}
                className="shrink-0 cursor-pointer rounded-md bg-foreground/[0.07] px-2 py-1 text-2xs font-medium text-foreground/85 transition-colors hover:bg-foreground/[0.12]"
              >
                {dispatchMode === "steer" ? t.overviewSteerMode : t.overviewQueueMode}
              </button>
            ) : null}
            <input
              ref={replyInputRef}
              type="text"
              data-testid="decision-card-reply-input"
              value={replyText}
              disabled={!canOperate || submitting}
              onChange={(event) => setReplyText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setReplyOpen(false);
                }
              }}
              placeholder={
                item.urgency === "working"
                  ? dispatchMode === "steer"
                    ? t.overviewQuickInputWorking
                    : t.overviewQuickInputQueue
                  : t.overviewCardReplyPlaceholder
              }
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
            />
            <Button
              type="submit"
              size="xs"
              data-testid="decision-card-reply-send"
              disabled={!canOperate || submitting || replyText.trim().length === 0}
            >
              <SendHorizontalIcon className="size-3" aria-hidden />
              {t.overviewActionSend}
            </Button>
            <button
              type="button"
              aria-label={t.overviewShowLess}
              onClick={() => setReplyOpen(false)}
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <XIcon className="size-3.5" aria-hidden />
            </button>
          </form>
        ) : (
          <div
            data-testid="decision-card-action-dock"
            data-weft-decision-dock=""
            className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-border/80 bg-card/94 p-1.5 shadow-lg backdrop-blur-md"
          >
            {effectiveApproval && approvalIsLive && approvalChoices[0] && canOperate ? (
              <button
                type="button"
                data-testid="decision-card-primary-approve"
                disabled={submitting}
                onClick={() => void submitApproval(approvalChoices[0]!.decision)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <CheckIcon className="size-3.5" aria-hidden />
                <span>{t.overviewCardApprovePrimary}</span>
                <kbd className="rounded bg-primary-foreground/15 px-1 font-mono text-3xs">↵</kbd>
              </button>
            ) : canStageSettle(item.urgency) && canOperate ? (
              <button
                type="button"
                data-testid="decision-card-primary-done"
                onClick={() => onSettle(item)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                <CheckIcon className="size-3.5" aria-hidden />
                <span>{t.overviewCardDonePrimary}</span>
                <kbd className="rounded bg-primary-foreground/15 px-1 font-mono text-3xs">E</kbd>
              </button>
            ) : item.urgency === "working" && canOperate ? (
              <button
                type="button"
                data-testid="decision-card-primary-stop"
                onClick={() => onStop(item)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
              >
                <SquareIcon className="size-2.5 fill-current" aria-hidden />
                <span>{t.overviewActionStop}</span>
              </button>
            ) : null}

            {canSnoozeHere ? (
              <button
                type="button"
                data-testid="decision-card-snooze"
                onClick={() => onSnooze(item)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <ClockIcon className="size-3.5" aria-hidden />
                <span>{t.overviewCardSnoozeAction}</span>
              </button>
            ) : null}

            {canOperate ? (
              <button
                type="button"
                data-testid="decision-card-reply-trigger"
                onClick={openReplyBox}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-foreground/90 transition-colors hover:bg-foreground/[0.07]"
              >
                <MessageCircleIcon className="size-3.5" aria-hidden />
                <span>{t.overviewCardReplyAction}</span>
                <kbd className="rounded bg-foreground/[0.07] px-1 font-mono text-3xs text-muted-foreground">
                  R
                </kbd>
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
