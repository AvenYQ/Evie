import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  derivePendingThreadRequests,
  questionAnswerModel,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { ArrowUpRightIcon, CheckIcon, CornerDownRightIcon, SquareIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button } from "../components/ui/button";
import { cn, newMessageId } from "../lib/utils";
import { derivePendingApprovals, derivePendingUserInputs } from "../session-logic";
import { useThreadProjection } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { orderApprovalChoices, useApprovalMessages } from "./ComposerApprovalCard";
import { useWeftMessages } from "./i18n";
import {
  canStageSettle,
  extractProjectionLiveSummary,
  type OverviewThreadItem,
} from "./workspaceOverview.logic";

/**
 * Neutral in-place decision & quick-reply panel used inside Overview's Focused Stream layout.
 * Shares Evie's neutral numbered-keycap ComposerApprovalCard language with zero tinted cards
 * and zero colored left stripes.
 */
export function OverviewInlinePanel(props: {
  readonly item: OverviewThreadItem;
  readonly onOpenInSplit: (item: OverviewThreadItem) => void;
  readonly onOpenFull: (item: OverviewThreadItem) => void;
  readonly onStop: (item: OverviewThreadItem) => void;
  readonly onSettle: (item: OverviewThreadItem) => void;
}) {
  const { item, onOpenInSplit, onOpenFull, onStop, onSettle } = props;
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
  const [quickText, setQuickText] = useState("");
  const [dispatchMode, setDispatchMode] = useState<"steer" | "queue">("steer");

  const pendingRequests = projection ? derivePendingThreadRequests(projection) : null;
  const pendingApprovals = pendingRequests ? derivePendingApprovals(pendingRequests.approvals) : [];
  const pendingUserInputs = pendingRequests
    ? derivePendingUserInputs(pendingRequests.userInputs)
    : [];
  const liveSummary = extractProjectionLiveSummary(projection, item.urgency, t);

  const activeApproval = pendingApprovals[0] ?? null;
  const activeChildApproval = activeApproval === null ? (childApprovals[0] ?? null) : null;
  const activeUserInput =
    activeApproval === null && activeChildApproval === null ? (pendingUserInputs[0] ?? null) : null;

  const submitApproval = async (
    targetEnvironmentId: OverviewThreadItem["thread"]["environmentId"],
    targetThreadId: OverviewThreadItem["thread"]["id"],
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => {
    if (!canOperate || submitting) return;
    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await respondApproval({
        environmentId: targetEnvironmentId,
        input: { threadId: targetThreadId, requestId, decision },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        setErrorText(approvalMessages.failed);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const submitSingleOptionAnswer = async (questionId: string, optionValue: string) => {
    if (!canOperate || submitting || !activeUserInput) return;
    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await respondUserInput({
        environmentId: item.thread.environmentId,
        input: {
          threadId: item.thread.id,
          requestId: activeUserInput.requestId,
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

  const handleQuickSend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = quickText.trim();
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
        setQuickText("");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const renderApprovalChoices = (
    approval: NonNullable<typeof activeApproval>,
    targetEnvId: OverviewThreadItem["thread"]["environmentId"],
    targetThreadId: OverviewThreadItem["thread"]["id"],
    subagentTitle?: string,
  ) => {
    const live = approval.responseCapability === "live";
    const { choices } = orderApprovalChoices(approval.options, approvalMessages, "direct");
    const kindLabel = approval.appName
      ? `${approval.appName} · ${approvalMessages.kind[approval.requestKind]}`
      : approvalMessages.kind[approval.requestKind];
    const heading = subagentTitle
      ? approvalMessages.subagentQuestion[approval.requestKind]
      : approvalMessages.question[approval.requestKind];

    return (
      <div
        data-testid={`overview-inline-approval-${item.key}`}
        className="flex flex-col gap-2 rounded-xl border border-border/80 bg-card px-3.5 py-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            {subagentTitle ? (
              <>
                <CornerDownRightIcon className="size-3 shrink-0" aria-hidden />
                <span className="truncate font-medium text-foreground/85">{subagentTitle}</span>
                <span aria-hidden className="opacity-40">
                  ·
                </span>
              </>
            ) : null}
            <span>{kindLabel}</span>
          </span>
          {pendingApprovals.length + childApprovals.length > 1 ? (
            <span className="tabular-nums">
              {approvalMessages.remaining(pendingApprovals.length + childApprovals.length - 1)}
            </span>
          ) : null}
        </div>
        <p className="text-sm font-semibold text-foreground">{heading}</p>
        {approval.reason ? (
          <p className="text-xs text-muted-foreground">{approval.reason}</p>
        ) : null}
        {approval.detail ? (
          <code className="block max-h-28 overflow-auto rounded-lg bg-muted/70 px-2.5 py-1.5 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground">
            {approval.detail}
          </code>
        ) : null}
        {live ? (
          <div className="mt-0.5 flex flex-col gap-0.5">
            {choices.map((choice, index) => (
              <button
                key={choice.decision}
                type="button"
                disabled={!canOperate || submitting}
                onClick={() =>
                  void submitApproval(
                    targetEnvId,
                    targetThreadId,
                    approval.requestId,
                    choice.decision,
                  )
                }
                className={cn(
                  "flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1 text-left text-xs text-foreground transition-colors",
                  index === 0 ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.045]",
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
    );
  };

  const singleQuestion =
    activeUserInput &&
    activeUserInput.questions.length === 1 &&
    !activeUserInput.questions[0]?.multiSelect &&
    (activeUserInput.questions[0]?.options.length ?? 0) > 0
      ? activeUserInput.questions[0]!
      : null;

  const awaitingHydration =
    projection === null && (item.urgency === "approval" || item.urgency === "input");

  return (
    <div
      data-testid={`overview-inline-panel-${item.key}`}
      className="flex flex-col gap-2.5 px-3.5 pb-3.5 pl-9"
    >
      {liveSummary?.latestAssistantText ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {liveSummary.latestAssistantText}
        </p>
      ) : null}

      {activeApproval
        ? renderApprovalChoices(activeApproval, item.thread.environmentId, item.thread.id)
        : null}

      {activeChildApproval
        ? renderApprovalChoices(
            activeChildApproval.approval,
            activeChildApproval.thread.environmentId,
            activeChildApproval.thread.threadId,
            activeChildApproval.title,
          )
        : null}

      {singleQuestion ? (
        <div
          data-testid={`overview-inline-question-${item.key}`}
          className="flex flex-col gap-2 rounded-xl border border-border/80 bg-card px-3.5 py-3"
        >
          <p className="text-sm font-semibold text-foreground">{singleQuestion.question}</p>
          <div className="flex flex-col gap-0.5">
            {singleQuestion.options.map((opt, index) => (
              <button
                key={opt.label}
                type="button"
                disabled={!canOperate || submitting}
                onClick={() =>
                  void submitSingleOptionAnswer(singleQuestion.id, opt.value ?? opt.label)
                }
                className={cn(
                  "flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1 text-left text-xs text-foreground transition-colors",
                  index === 0 ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.045]",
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
                <span className="min-w-0 flex-1 break-words">{opt.label}</span>
              </button>
            ))}
          </div>
        </div>
      ) : activeUserInput ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-card px-3.5 py-2.5 text-xs">
          <span className="min-w-0 truncate text-foreground">
            {activeUserInput.questions[0]?.question ?? t.overviewStatusInput}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={() => onOpenInSplit(item)}>
            {t.overviewMultiQuestionInSplit}
          </Button>
        </div>
      ) : null}

      {!awaitingHydration &&
      activeApproval === null &&
      activeChildApproval === null &&
      activeUserInput === null ? (
        <form
          onSubmit={(event) => void handleQuickSend(event)}
          className="flex items-center gap-2 rounded-xl border border-border/85 bg-card px-2.5 py-1.5 focus-within:border-foreground/30"
        >
          {item.urgency === "working" ? (
            <button
              type="button"
              onClick={() => setDispatchMode((m) => (m === "steer" ? "queue" : "steer"))}
              className="shrink-0 cursor-pointer rounded-md bg-muted/80 px-2 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {dispatchMode === "steer" ? t.overviewSteerMode : t.overviewQueueMode}
            </button>
          ) : null}
          <input
            type="text"
            value={quickText}
            disabled={!canOperate || submitting}
            onChange={(event) => setQuickText(event.target.value)}
            placeholder={
              item.urgency === "working"
                ? dispatchMode === "steer"
                  ? t.overviewQuickInputWorking
                  : t.overviewQuickInputQueue
                : t.overviewQuickInputIdle
            }
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          <Button
            type="submit"
            size="xs"
            disabled={!canOperate || submitting || quickText.trim().length === 0}
          >
            {t.overviewActionSend}
          </Button>
        </form>
      ) : null}

      {errorText ? (
        <p role="alert" className="text-xs text-destructive">
          {errorText}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1.5">
          {item.urgency === "working" && canOperate ? (
            <Button
              type="button"
              size="xs"
              variant="ghost-destructive"
              onClick={() => onStop(item)}
            >
              <SquareIcon className="size-2.5 fill-current" aria-hidden />
              {t.overviewActionStop}
            </Button>
          ) : null}
          {canStageSettle(item.urgency) && canOperate ? (
            <Button type="button" size="xs" variant="outline" onClick={() => onSettle(item)}>
              <CheckIcon className="size-3" aria-hidden />
              {t.overviewActionSettle}
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          <Button type="button" size="xs" variant="ghost" onClick={() => onOpenInSplit(item)}>
            {t.overviewActionOpenSplit}
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => onOpenFull(item)}>
            {t.overviewActionOpenFull}
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}
