import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  derivePendingThreadRequests,
  questionAnswerModel,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import {
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type UploadChatImageAttachment,
} from "@t3tools/contracts/chatAttachment";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CornerDownRightIcon,
  FileDiffIcon,
  ImagePlusIcon,
  ListFilterIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  SendHorizontalIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from "react";

import { AssistantMessageMarkdown } from "../components/chat/AssistantMessageMarkdown";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { Button } from "../components/ui/button";
import { isEditableFocused } from "../lib/editableFocus";
import { cn, newMessageId, randomUUID } from "../lib/utils";
import { derivePendingApprovals, derivePendingUserInputs } from "../session-logic";
import { useServerConfigs, useThreadProjection } from "../state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerSettingsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { orderApprovalChoices, useApprovalMessages } from "./ComposerApprovalCard";
import { hasFastDirectAssistGenerator, requestEvieTriage } from "./evieAssistClient";
import {
  resolveDedicatedAssistModelSelectionForEnvironment,
  resolveEffectiveTranslationLocale,
  useEvieAssistConfig,
} from "./evieAssistConfig";
import { useWeftMessages } from "./i18n";
import { OverviewPriorityPicker, OverviewProviderIcon } from "./OverviewPriorityGlyph";
import { OverviewStatusGlyph } from "./OverviewStatusGlyph";
import {
  buildTriageFingerprint,
  buildTriagePromptMemory,
  extractDecisionCardModel,
  extractInferredDecisionPrompt,
  type OverviewAiPriorityLevel,
  type OverviewInferredDecisionOption,
  type OverviewInferredDecisionPrompt,
  type OverviewPriorityLevel,
  type ResolvedThreadPriority,
} from "./overviewTriage.logic";
import { saveAiTriageResult, useOverviewTriageState } from "./overviewTriageStore";
import {
  canStageSettle,
  extractShellActivityLine,
  formatCompactAge,
  formatElapsedClock,
  resolveOverviewProvider,
  type OverviewThreadItem,
} from "./workspaceOverview.logic";

interface PendingReplyImage {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly dataUrl: string;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read image."));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read image."));
    reader.readAsDataURL(file);
  });
}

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

/** Single-card decision view for Overview Split Inbox with interactive choice cards and image-capable quick reply. */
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

  const triageState = useOverviewTriageState();
  const assistConfig = useEvieAssistConfig();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primarySettings = useAtomValue(primaryServerSettingsAtom);
  const providersByEnvironment = useEnvironmentProviders();
  const serverConfigs = useServerConfigs();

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
  const [pendingImages, setPendingImages] = useState<ReadonlyArray<PendingReplyImage>>([]);
  const [dragOverReply, setDragOverReply] = useState(false);
  const [dispatchMode, setDispatchMode] = useState<"steer" | "queue">("steer");
  const [filesExpanded, setFilesExpanded] = useState<boolean | null>(null);
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const enrichedExcerptKeyRef = useRef<string | null>(null);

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

  // Enrich the currently viewed finished card with AI decision-question & option extraction
  // using the actual tail of `latestAssistantMarkdown` when a fast/pinned triage model is available.
  const latestRunId = item.thread.latestRun?.runId ?? null;
  const primaryProviders = primaryEnvironmentId
    ? providersByEnvironment.get(primaryEnvironmentId)
    : undefined;
  const primaryDedicatedModel = resolveDedicatedAssistModelSelectionForEnvironment({
    config: assistConfig,
    purpose: "triage",
    environmentId: primaryEnvironmentId,
    serverSettings: primarySettings,
    providers: primaryProviders,
  });
  const envDedicatedModel = resolveDedicatedAssistModelSelectionForEnvironment({
    config: assistConfig,
    purpose: "triage",
    environmentId: item.thread.environmentId,
    serverSettings: serverConfigs.get(item.thread.environmentId)?.settings,
    providers: providersByEnvironment.get(item.thread.environmentId),
  });
  const effectiveTriageModel = envDedicatedModel ?? primaryDedicatedModel;
  const hasDirectFastGenerator =
    Object.values(primarySettings.textGenerators ?? {}).some((cfg) => cfg.enabled) ||
    hasFastDirectAssistGenerator(item.thread.environmentId);
  const currentTriageFingerprint = buildTriageFingerprint({
    urgency: item.urgency,
    latestRunId,
    updatedAt: item.thread.updatedAt,
    rulesRevision: triageState.rulesRevision,
    ...(effectiveTriageModel
      ? { modelKey: `${effectiveTriageModel.instanceId}:${effectiveTriageModel.model}` }
      : {}),
  });
  const aiEntry = triageState.aiByThreadKey[item.key];
  const aiEntryMatchesCurrent = aiEntry?.fingerprint === currentTriageFingerprint;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers one-shot background AI option extraction for the viewed finished turn
  useEffect(() => {
    if (!triageState.aiAutoTriageEnabled) return;
    if (item.urgency !== "unread" && item.urgency !== "idle") return;
    if (effectiveApproval !== null || activeUserInput !== null) return;
    if (!cardModel.latestAssistantMarkdown) return;
    if (!effectiveTriageModel && !hasDirectFastGenerator) return;
    if (aiEntryMatchesCurrent && aiEntry?.hasExcerpt) return;

    const excerptTail = cardModel.latestAssistantMarkdown.slice(-900);
    const dedupeKey = `${item.key}@${currentTriageFingerprint}:${excerptTail.length}`;
    if (enrichedExcerptKeyRef.current === dedupeKey) return;
    enrichedExcerptKeyRef.current = dedupeKey;

    let cancelled = false;
    const { learnedRules, recentCorrections } = buildTriagePromptMemory(triageState);
    const targetLocale = resolveEffectiveTranslationLocale(assistConfig.translationTargetLocale);
    const diffSummary =
      cardModel.changedFiles.length > 0
        ? `${cardModel.changedFiles.length} files (+${cardModel.diffAdditions}/-${cardModel.diffDeletions})`
        : undefined;

    void requestEvieTriage(item.thread.environmentId, {
      threadTitle: item.thread.title,
      projectTitle: projectLabel,
      providerLabel: provider.label,
      urgency: item.urgency,
      activitySummary: extractShellActivityLine(item.thread, item.urgency, t) || undefined,
      latestAssistantExcerpt: excerptTail,
      ...(diffSummary ? { diffSummary } : {}),
      learnedRules: learnedRules.length > 0 ? [...learnedRules] : undefined,
      recentCorrections: recentCorrections.length > 0 ? [...recentCorrections] : undefined,
      targetLocale,
      projectId: item.thread.projectId,
      ...(effectiveTriageModel ? { modelSelection: effectiveTriageModel } : {}),
    })
      .then((result) => {
        if (cancelled) return;
        saveAiTriageResult({
          threadKey: item.key,
          level: result.priority,
          headline: result.headline,
          reason: result.reason,
          fingerprint: currentTriageFingerprint,
          hasExcerpt: true,
          ...(result.decisionKind ? { decisionKind: result.decisionKind } : {}),
          ...(result.question ? { question: result.question } : {}),
          ...(result.options && result.options.length >= 2 ? { options: result.options } : {}),
        });
      })
      .catch(() => {
        // Keep local heuristic options silently when fast model fails.
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeUserInput,
    aiEntry?.hasExcerpt,
    aiEntryMatchesCurrent,
    assistConfig.translationTargetLocale,
    cardModel.changedFiles.length,
    cardModel.diffAdditions,
    cardModel.diffDeletions,
    cardModel.latestAssistantMarkdown,
    currentTriageFingerprint,
    effectiveApproval,
    effectiveTriageModel,
    hasDirectFastGenerator,
    item.key,
    item.thread,
    item.urgency,
    projectLabel,
    provider.label,
    t,
    triageState,
  ]);

  const inferredDecisionPrompt: OverviewInferredDecisionPrompt | null = (() => {
    if (item.urgency === "working" || effectiveApproval !== null || activeUserInput !== null) {
      return null;
    }
    if (
      aiEntryMatchesCurrent &&
      aiEntry?.hasExcerpt &&
      aiEntry.decisionKind === "question" &&
      aiEntry.options &&
      aiEntry.options.length >= 2
    ) {
      return {
        source: "ai",
        question: aiEntry.question || priority.headline || item.thread.title,
        options: aiEntry.options.map((opt) => ({
          label: opt.label,
          replyText: opt.replyText,
          ...(opt.description ? { description: opt.description } : {}),
          ...(opt.recommended ? { recommended: true } : {}),
          action: "send" as const,
        })),
      };
    }
    if (
      aiEntryMatchesCurrent &&
      aiEntry?.hasExcerpt &&
      aiEntry.decisionKind !== undefined &&
      aiEntry.decisionKind !== "question"
    ) {
      return null;
    }
    return extractInferredDecisionPrompt(cardModel.latestAssistantMarkdown);
  })();

  const appendImageFiles = async (files: ReadonlyArray<File>) => {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    setErrorText(null);
    const additions: PendingReplyImage[] = [];
    for (const file of imageFiles) {
      if (file.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
        setErrorText(t.overviewCardImageTooLarge);
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const id = `img:${randomUUID()}`;
        additions.push({
          id,
          name: file.name || `screenshot-${id.slice(4, 12)}.png`,
          mimeType: file.type || "image/png",
          sizeBytes: file.size,
          dataUrl,
        });
      } catch {
        setErrorText(approvalMessages.failed);
      }
    }
    if (additions.length === 0) return;

    setPendingImages((prev) => {
      const merged = [...prev, ...additions];
      const limitError = getProviderAttachmentLimitError(
        merged.map((img) => ({
          type: "image" as const,
          mimeType: img.mimeType,
          sizeBytes: img.sizeBytes,
        })),
      );
      if (limitError) {
        setErrorText(limitError);
        return prev;
      }
      return merged;
    });
    setReplyOpen(true);
    window.requestAnimationFrame(() => {
      replyInputRef.current?.focus();
    });
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (selected.length > 0) {
      void appendImageFiles(selected);
    }
  };

  const handleReplyPaste = (event: ClipboardEvent<HTMLElement>) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const entry of Array.from(items)) {
      if (entry.kind === "file" && entry.type.startsWith("image/")) {
        const file = entry.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      event.preventDefault();
      void appendImageFiles(files);
    }
  };

  const handleReplyDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragOverReply(false);
    const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
    if (files.length > 0) {
      void appendImageFiles(files);
    }
  };

  const sendMessageTurn = async (
    text: string,
    attachments: ReadonlyArray<UploadChatImageAttachment> = [],
  ) => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || !canOperate || submitting) return false;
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
            attachments: [...attachments],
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
        return false;
      }
      return true;
    } finally {
      setSubmitting(false);
    }
  };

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

  const handleChooseInferredOption = async (option: OverviewInferredDecisionOption) => {
    if (option.action === "reply" || !option.replyText.trim()) {
      openReplyBox();
      return;
    }
    await sendMessageTurn(option.replyText);
  };

  const handleSendReply = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const attachments: UploadChatImageAttachment[] = pendingImages.map((img) => ({
      type: "image" as const,
      name: img.name,
      mimeType: img.mimeType,
      sizeBytes: img.sizeBytes,
      dataUrl: img.dataUrl,
    }));
    const ok = await sendMessageTurn(replyText, attachments);
    if (ok) {
      setReplyText("");
      setPendingImages([]);
      setReplyOpen(false);
    }
  };

  const openReplyBox = () => {
    setReplyOpen(true);
    window.requestAnimationFrame(() => {
      replyInputRef.current?.focus();
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- handles card-scoped R (reply), 1-9 quick choices, Enter approve, and global image paste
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
          return;
        }
      }

      if (inferredDecisionPrompt && canOperate && !submitting) {
        if (!event.repeat && /^[1-9]$/.test(event.key)) {
          const option = inferredDecisionPrompt.options[Number(event.key) - 1];
          if (option) {
            event.preventDefault();
            void handleChooseInferredOption(option);
          }
        }
      }
    };

    const onWindowPaste = (event: globalThis.ClipboardEvent) => {
      if (!canOperate || isEditableFocused()) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const entry of Array.from(items)) {
        if (entry.kind === "file" && entry.type.startsWith("image/")) {
          const file = entry.getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length > 0) {
        event.preventDefault();
        void appendImageFiles(files);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onWindowPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onWindowPaste);
    };
  });

  const headline = effectiveApproval
    ? effectiveApproval.subagentTitle
      ? approvalMessages.subagentQuestion[effectiveApproval.approval.requestKind]
      : approvalMessages.question[effectiveApproval.approval.requestKind]
    : singleQuestion
      ? singleQuestion.question
      : activeUserInput?.questions[0]?.question
        ? activeUserInput.questions[0].question
        : item.urgency !== "working" && priority.headline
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
  const awaitingChoice =
    effectiveApproval !== null || activeUserInput !== null || inferredDecisionPrompt !== null;
  const canSubmitReply =
    canOperate && !submitting && (replyText.trim().length > 0 || pendingImages.length > 0);

  return (
    <div
      data-testid="overview-decision-card-view"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        data-testid="decision-card-image-input"
        onChange={handleFileInputChange}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-32 scrollbar-gutter-both sm:px-8 sm:pt-7">
        <div className="mx-auto flex w-full max-w-[740px] flex-col gap-3.5">
          {/* Top metadata row: status · clickable priority · agent/project · expand full history */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
                  item.urgency === "working"
                    ? "border-info/35 bg-card/80 text-info"
                    : item.urgency === "approval" ||
                        item.urgency === "input" ||
                        item.urgency === "request" ||
                        inferredDecisionPrompt !== null
                      ? "border-warning/35 bg-card/80 text-warning"
                      : item.urgency === "failed"
                        ? "border-destructive/35 bg-card/80 text-destructive"
                        : item.urgency === "unread"
                          ? "border-success/35 bg-card/80 text-success"
                          : "border-border/70 bg-card/75 text-foreground",
                )}
              >
                <OverviewStatusGlyph
                  urgency={inferredDecisionPrompt !== null ? "input" : item.urgency}
                />
                <span>
                  {inferredDecisionPrompt !== null
                    ? t.overviewCardDecisionPromptBadge
                    : statusPillLabel(item.urgency, t)}
                </span>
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

            {/* Live working telemetry & current-turn progress log */}
            {item.urgency === "working" ? (
              <div
                data-testid="decision-card-working-progress"
                className="flex flex-col gap-2.5 rounded-xl border border-border/65 bg-background/60 px-4 py-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <OverviewStatusGlyph urgency="working" />
                    <span className="truncate font-medium text-foreground">
                      {liveActivityLine || t.overviewCardWorkingHeadline}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 font-mono text-2xs tabular-nums text-muted-foreground">
                    {subagentCount > 0 ? (
                      <span>{t.overviewSubagentCount(subagentCount)}</span>
                    ) : null}
                    {timeLabel ? <span>{timeLabel}</span> : null}
                  </div>
                </div>

                {cardModel.currentRunSteps.length > 1 ? (
                  <div className="flex flex-col gap-1 border-t border-border/45 pt-2">
                    <span className="text-3xs font-medium text-muted-foreground/75">
                      {t.overviewCardWorkingStepsLabel}
                    </span>
                    <ul className="flex flex-col gap-1">
                      {cardModel.currentRunSteps.map((step) => (
                        <li
                          key={step.id}
                          className={cn(
                            "flex items-center gap-2 text-2xs",
                            step.active ? "font-medium text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {step.active ? (
                            <span
                              aria-hidden
                              className="size-1.5 shrink-0 rounded-full bg-info animate-pulse"
                            />
                          ) : (
                            <CheckIcon
                              className="size-3 shrink-0 text-muted-foreground/65"
                              aria-hidden
                            />
                          )}
                          <span className="min-w-0 flex-1 truncate">{step.label}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {!cardModel.latestAssistantMarkdown ? (
                  <p className="border-t border-border/45 pt-2 text-2xs text-muted-foreground/85">
                    {t.overviewCardWorkingPendingHint}
                  </p>
                ) : null}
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

            {/* Pending native user input */}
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

            {/* Spotlighted latest assistant answer (strictly from the current turn) */}
            {cardModel.latestAssistantMarkdown ? (
              <div data-testid="decision-card-assistant-body" className="flex flex-col gap-1.5">
                {item.urgency === "working" ? (
                  <span className="text-3xs font-medium text-muted-foreground/80">
                    {t.overviewCardWorkingStreamLabel}
                  </span>
                ) : null}
                <div className="max-h-[40vh] overflow-y-auto pr-1 text-sm leading-relaxed text-foreground/92">
                  <AssistantMessageMarkdown
                    text={cardModel.latestAssistantMarkdown}
                    cwd={item.project?.workspaceRoot}
                    threadRef={threadRef}
                    isStreaming={cardModel.latestAssistantStreaming}
                  />
                </div>
              </div>
            ) : item.urgency !== "working" &&
              !effectiveApproval &&
              !activeUserInput &&
              !cardModel.latestErrorMessage ? (
              <p className="py-2 text-xs text-muted-foreground">
                {liveActivityLine || t.overviewCardNoOutputYet}
              </p>
            ) : null}

            {/* Inferred / AI-extracted clickable decision options when the agent ended with a question */}
            {inferredDecisionPrompt ? (
              <div
                data-testid="decision-card-inferred-options"
                className="flex flex-col gap-2 rounded-xl border border-border/80 bg-background/75 px-4 py-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-2xs font-medium text-muted-foreground">
                    {t.overviewCardDecisionPromptBadge}
                  </span>
                </div>
                <p className="text-sm font-medium text-foreground">
                  {inferredDecisionPrompt.question}
                </p>
                <div className="flex flex-col gap-1 pt-0.5">
                  {inferredDecisionPrompt.options.map((option, index) => (
                    <button
                      key={`${option.label}:${option.replyText}`}
                      type="button"
                      data-testid={`decision-card-inferred-option-${index}`}
                      disabled={!canOperate || submitting}
                      onClick={() => void handleChooseInferredOption(option)}
                      className={cn(
                        "flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors",
                        index === 0 || option.recommended
                          ? "bg-foreground/[0.075] font-medium"
                          : "hover:bg-foreground/[0.045]",
                        "disabled:cursor-default disabled:opacity-55",
                      )}
                    >
                      <kbd
                        className={cn(
                          "inline-flex size-5 flex-none items-center justify-center rounded-md border font-mono text-2xs tabular-nums",
                          index === 0 || option.recommended
                            ? "border-transparent bg-primary font-semibold text-primary-foreground"
                            : "border-border bg-background text-muted-foreground",
                        )}
                      >
                        {index + 1}
                      </kbd>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="break-words">{option.label}</span>
                        {option.description ? (
                          <span className="text-2xs font-normal text-muted-foreground">
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                      {option.recommended ? (
                        <span className="shrink-0 rounded bg-foreground/[0.07] px-1.5 py-0.5 text-3xs font-normal text-muted-foreground">
                          {t.overviewCardDecisionRecommended}
                        </span>
                      ) : null}
                    </button>
                  ))}
                  {canOperate ? (
                    <button
                      type="button"
                      onClick={openReplyBox}
                      className="mt-0.5 flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground"
                    >
                      <kbd className="inline-flex size-5 flex-none items-center justify-center rounded-md border border-border bg-background font-mono text-2xs">
                        R
                      </kbd>
                      <span>{t.overviewCardDecisionCustomReply}</span>
                    </button>
                  ) : null}
                </div>
              </div>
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

      {/* Floating sleek bottom action capsule (with image paste / attach support in reply mode) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
        {replyOpen ? (
          <form
            data-testid="decision-card-reply-form"
            data-weft-decision-dock=""
            onSubmit={(event) => void handleSendReply(event)}
            onPaste={handleReplyPaste}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOverReply(true);
            }}
            onDragLeave={() => setDragOverReply(false)}
            onDrop={handleReplyDrop}
            className={cn(
              "pointer-events-auto flex w-full max-w-[660px] flex-col gap-2 rounded-2xl border bg-card/95 px-3 py-2 shadow-lg backdrop-blur-md transition-colors",
              dragOverReply
                ? "border-primary/70 ring-1 ring-inset ring-primary/30"
                : "border-border/85",
            )}
          >
            {pendingImages.length > 0 ? (
              <div
                data-testid="decision-card-reply-images"
                className="flex flex-wrap items-center gap-2 pt-0.5"
              >
                {pendingImages.map((img) => (
                  <div
                    key={img.id}
                    className="group/thumb relative size-12 overflow-hidden rounded-lg border border-border/80 bg-background"
                  >
                    <img src={img.dataUrl} alt={img.name} className="size-full object-cover" />
                    <button
                      type="button"
                      aria-label={t.overviewCardReplyRemoveImage}
                      onClick={() =>
                        setPendingImages((prev) =>
                          prev.filter((candidate) => candidate.id !== img.id),
                        )
                      }
                      className="absolute top-0.5 right-0.5 inline-flex size-4 cursor-pointer items-center justify-center rounded-full bg-background/85 text-foreground shadow-2xs transition-opacity hover:bg-background"
                    >
                      <XIcon className="size-2.5" aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex items-center gap-2">
              {item.urgency === "working" ? (
                <button
                  type="button"
                  onClick={() => setDispatchMode((mode) => (mode === "steer" ? "queue" : "steer"))}
                  className="shrink-0 cursor-pointer rounded-md bg-foreground/[0.07] px-2 py-1 text-2xs font-medium text-foreground/85 transition-colors hover:bg-foreground/[0.12]"
                >
                  {dispatchMode === "steer" ? t.overviewSteerMode : t.overviewQueueMode}
                </button>
              ) : null}
              <button
                type="button"
                data-testid="decision-card-reply-add-image"
                aria-label={t.overviewCardReplyAddImage}
                disabled={!canOperate || submitting}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground disabled:opacity-50"
              >
                <ImagePlusIcon className="size-4" aria-hidden />
              </button>
              <textarea
                ref={replyInputRef}
                rows={1}
                data-testid="decision-card-reply-input"
                value={replyText}
                disabled={!canOperate || submitting}
                onChange={(event) => setReplyText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setReplyOpen(false);
                    return;
                  }
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (canSubmitReply) {
                      void handleSendReply();
                    }
                  }
                }}
                placeholder={
                  item.urgency === "working"
                    ? dispatchMode === "steer"
                      ? t.overviewQuickInputWorking
                      : t.overviewQuickInputQueue
                    : t.overviewCardReplyPlaceholder
                }
                className="max-h-28 min-w-0 flex-1 resize-none bg-transparent py-1 text-sm leading-snug text-foreground outline-none placeholder:text-muted-foreground/70"
              />
              <Button
                type="submit"
                size="xs"
                data-testid="decision-card-reply-send"
                disabled={!canSubmitReply}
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
            </div>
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
            ) : canStageSettle(item.urgency) && canOperate && !awaitingChoice ? (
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

            {canOperate ? (
              <button
                type="button"
                data-testid="decision-card-reply-trigger"
                onClick={openReplyBox}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                  awaitingChoice && !effectiveApproval
                    ? "bg-primary text-primary-foreground hover:opacity-90"
                    : "text-foreground/90 hover:bg-foreground/[0.07]",
                )}
              >
                <MessageCircleIcon className="size-3.5" aria-hidden />
                <span>{t.overviewCardReplyAction}</span>
                <kbd
                  className={cn(
                    "rounded px-1 font-mono text-3xs",
                    awaitingChoice && !effectiveApproval
                      ? "bg-primary-foreground/15"
                      : "bg-foreground/[0.07] text-muted-foreground",
                  )}
                >
                  R
                </kbd>
              </button>
            ) : null}

            {canOperate ? (
              <button
                type="button"
                data-testid="decision-card-dock-attach-image"
                aria-label={t.overviewCardReplyAddImage}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
              >
                <ImagePlusIcon className="size-3.5" aria-hidden />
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

            {canStageSettle(item.urgency) && canOperate && awaitingChoice ? (
              <button
                type="button"
                data-testid="decision-card-secondary-done"
                onClick={() => onSettle(item)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <CheckIcon className="size-3.5" aria-hidden />
                <span>{t.overviewCardDonePrimary}</span>
                <kbd className="rounded bg-foreground/[0.07] px-1 font-mono text-3xs">E</kbd>
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
