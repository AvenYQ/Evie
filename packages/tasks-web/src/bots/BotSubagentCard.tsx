import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { TaskAgentId, type BotMemoryProposal } from "@t3tools/tasks-contracts/v1";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import {
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  CornerDownRightIcon,
  FileTextIcon,
  ListTreeIcon,
  MessageSquarePlusIcon,
  PanelRightOpenIcon,
  SearchIcon,
  SparklesIcon,
  SquareIcon,
  TerminalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Spinner } from "../../../../apps/web/src/components/ui/spinner.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import type {
  ExperimentalWebSubagentAvatarProps,
  ExperimentalWebSubagentCardProps,
  ExperimentalWebSubagentFooterProps,
} from "../../../../apps/web/src/product/WebFeature.ts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useTurnItemDetail } from "../../../../apps/web/src/state/queries.ts";
import { useEnvironmentThread } from "../../../../apps/web/src/state/threads.ts";
import { readTasksWebAccess, readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import type { BotAvatarState } from "./avatar/avatarCatalog.ts";
import {
  botPage,
  botsChanged,
  errorReason,
  notifyBotMemorySync,
  subscribeBotMemorySync,
  useBots,
} from "./botData.tsx";
import { invalidateBotMemoryCache } from "./BotInspectorPanel.tsx";
import {
  DeliveryReceiptCard,
  HonestReceiptBadge,
  SubagentCrystallizeButton,
} from "./HonestReceiptBadge.tsx";
import type { HonestReceiptEvent } from "./honestReceipt.ts";
import {
  buildApplyBotSubagentResultPrompt,
  deriveBotSubagentLiveActivity,
  deriveUserMemoryId,
  EMPTY_BOT_SUBAGENT_ACTIVITY,
  shouldCollapseReportPreview,
  stripDuplicateBotPrefix,
  type BotSubagentActivityStep,
} from "./botSubagentActivity.ts";

export { buildApplyBotSubagentResultPrompt };

const ACTIVE_SUBAGENT_STATUSES = new Set<OrchestrationV2TurnItem["status"]>([
  "pending",
  "running",
  "waiting",
]);

const SETTLED_SUBAGENT_STATUSES = new Set<OrchestrationV2TurnItem["status"]>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

const STATUS_DOT_CLASSES: Record<OrchestrationV2TurnItem["status"], string> = {
  pending: "bg-info",
  running: "bg-info",
  waiting: "bg-info",
  idle: "bg-muted-foreground/50",
  completed: "bg-success",
  failed: "bg-destructive",
  cancelled: "bg-muted-foreground/60",
  interrupted: "bg-muted-foreground/60",
};

export function subagentStatusToBotAvatarState(
  status: OrchestrationV2TurnItem["status"] | undefined,
): BotAvatarState {
  return status !== undefined && ACTIVE_SUBAGENT_STATUSES.has(status) ? "working" : "idle";
}

export function BotSubagentAvatar({
  environmentId,
  bot,
  status,
  plain,
  hideStatusDot,
}: ExperimentalWebSubagentAvatarProps & { readonly hideStatusDot?: boolean }) {
  const { bots } = useBots(environmentId);
  const savedBot = bots.find((candidate) => candidate.agent.id === bot.agentId);
  const avatarState = subagentStatusToBotAvatarState(status);
  return (
    <span
      aria-hidden
      data-evie-subagent-bot-id={bot.agentId}
      data-evie-subagent-avatar-state={avatarState}
      className={cn(
        "relative inline-flex size-6 shrink-0 items-center justify-center",
        !plain && "rounded-full border border-border/60 bg-muted/70",
      )}
    >
      <BotAvatar
        botId={bot.agentId}
        appearance={savedBot?.appearance}
        size={plain ? 18 : 17}
        state={avatarState}
        interactive={false}
      />
      {!plain && !hideStatusDot && status !== undefined ? (
        <span
          className={cn(
            "absolute -right-px -bottom-px size-2 rounded-full ring-2 ring-background",
            STATUS_DOT_CLASSES[status],
          )}
        />
      ) : null}
    </span>
  );
}

interface BotProposalsEntry {
  proposals: ReadonlyArray<BotMemoryProposal>;
  loaded: boolean;
  fetching: boolean;
  again: boolean;
  readonly listeners: Set<() => void>;
}

const EMPTY_PROPOSALS: ReadonlyArray<BotMemoryProposal> = [];
const proposalStores = new Map<string, BotProposalsEntry>();
const appliedToMainChatKeys = new Set<string>();

function appliedSubagentKey(
  environmentId: EnvironmentId,
  childThreadId: ThreadId | null,
  prompt: string,
): string {
  return `${environmentId}:${childThreadId ?? prompt}`;
}

function proposalStoreFor(environmentId: EnvironmentId, agentId: string): BotProposalsEntry {
  const key = `${environmentId}:${agentId}`;
  let entry = proposalStores.get(key);
  if (entry === undefined) {
    entry = {
      proposals: EMPTY_PROPOSALS,
      loaded: false,
      fetching: false,
      again: false,
      listeners: new Set(),
    };
    proposalStores.set(key, entry);
  }
  return entry;
}

function notifyProposalStore(entry: BotProposalsEntry) {
  for (const listener of entry.listeners) listener();
}

export async function refreshBotProposals(environmentId: EnvironmentId, agentId: string) {
  if (!readTasksWebAccess(environmentId).canReadAgents) return;
  const entry = proposalStoreFor(environmentId, agentId);
  if (entry.fetching) {
    entry.again = true;
    return;
  }
  entry.fetching = true;
  try {
    const proposals = await readTasksWebClient(environmentId).bots.proposals({
      agentId: TaskAgentId.make(agentId),
    });
    entry.proposals = proposals;
    entry.loaded = true;
    notifyProposalStore(entry);
  } catch {
    // Keep prior snapshot when proposals cannot be fetched (e.g. older remote environment).
  } finally {
    entry.fetching = false;
  }
  if (entry.again) {
    entry.again = false;
    await refreshBotProposals(environmentId, agentId);
  }
}

function removeCachedBotProposal(
  environmentId: EnvironmentId,
  agentId: string,
  proposalId: string,
) {
  const entry = proposalStores.get(`${environmentId}:${agentId}`);
  if (!entry) return;
  entry.proposals = entry.proposals.filter((proposal) => proposal.id !== proposalId);
  notifyProposalStore(entry);
}

export function resetBotSubagentProposalsForTests() {
  proposalStores.clear();
  appliedToMainChatKeys.clear();
}

function useSubagentMemoryProposals(
  environmentId: EnvironmentId,
  agentId: string,
  childThreadId: ThreadId | null,
  status: OrchestrationV2TurnItem["status"],
): ReadonlyArray<BotMemoryProposal> {
  const access = useTasksWebAccess(environmentId);
  const enabled = access.canReadAgents && childThreadId !== null;
  const settled = SETTLED_SUBAGENT_STATUSES.has(status);
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled) return () => undefined;
      const entry = proposalStoreFor(environmentId, agentId);
      entry.listeners.add(listener);
      const stopSync = subscribeBotMemorySync(environmentId, agentId, () => {
        void refreshBotProposals(environmentId, agentId);
      });
      if (!entry.loaded || settled) {
        void refreshBotProposals(environmentId, agentId);
      }
      return () => {
        entry.listeners.delete(listener);
        stopSync();
      };
    },
    [agentId, enabled, environmentId, settled],
  );
  const allProposals = useSyncExternalStore(
    subscribe,
    () => (enabled ? proposalStoreFor(environmentId, agentId).proposals : EMPTY_PROPOSALS),
    () => EMPTY_PROPOSALS,
  );

  if (!enabled || childThreadId === null) return EMPTY_PROPOSALS;
  const expectedSource = `subagent:${childThreadId}`;
  return allProposals.filter((proposal) => proposal.source === expectedSource);
}

function ActivityStepIcon({ kind }: { readonly kind: BotSubagentActivityStep["kind"] }) {
  const className = "size-3 shrink-0 text-muted-foreground/80";
  switch (kind) {
    case "command":
      return <TerminalIcon aria-hidden className={className} />;
    case "file":
      return <FileTextIcon aria-hidden className={className} />;
    case "search":
      return <SearchIcon aria-hidden className={className} />;
    case "reasoning":
      return <SparklesIcon aria-hidden className={className} />;
    default:
      return <WrenchIcon aria-hidden className={className} />;
  }
}

function formatShortModelTag(
  model: string | null | undefined,
  modelSelectionModel: string | undefined,
): string | null {
  const raw = (model?.trim() || modelSelectionModel?.trim() || "").replace(/^.*\//u, "");
  return raw.length > 0 ? raw : null;
}

/**
 * First-class transparent timeline card for Bot-backed subagents (both leading `@Bot`
 * and main-agent `bot_delegate`). Shows live step progress while running, full expandable
 * Markdown review findings on completion, pause-for-user review gate actions (apply as-is
 * or with verdict override), inline "Teach bot" memory capture, and suggested memory approvals.
 */
export function BotSubagentTimelineCard(props: ExperimentalWebSubagentCardProps) {
  const {
    environmentId,
    sourceThreadId,
    turnItemId,
    turnItemRevision,
    resultOmitted,
    childThreadId,
    subagentId,
    bot,
    userDirect,
    completionWakeSuppressed,
    status,
    attention,
    rawTitle,
    prompt,
    result,
    progress,
    model,
    modelSelection,
    elapsed,
    onOpenChildThread,
    onSendToMainChat,
    renderMarkdown,
    turnItemDetailSource,
  } = props;

  const gt = useGT();
  const navigate = useNavigate();
  const access = useTasksWebAccess(environmentId);
  const { bots } = useBots(environmentId);
  const savedBot = useMemo(
    () => bots.find((candidate) => candidate.agent.id === bot.agentId) ?? null,
    [bots, bot.agentId],
  );
  const proposals = useSubagentMemoryProposals(environmentId, bot.agentId, childThreadId, status);

  const isRunning = ACTIVE_SUBAGENT_STATUSES.has(status);
  const settled = SETTLED_SUBAGENT_STATUSES.has(status);
  const failed = status === "failed";
  const pausedForReview = userDirect || completionWakeSuppressed === true;

  const applyKey = appliedSubagentKey(environmentId, childThreadId, prompt);
  const [appliedKey, setAppliedKey] = useState<string | null>(() =>
    appliedToMainChatKeys.has(applyKey) ? applyKey : null,
  );
  const applied = appliedKey === applyKey || appliedToMainChatKeys.has(applyKey);

  const [reportExpanded, setReportExpanded] = useState(false);
  const [processExpanded, setProcessExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [applying, setApplying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [refineNote, setRefineNote] = useState("");
  const [refineRemember, setRefineRemember] = useState(false);
  const [teachOpen, setTeachOpen] = useState(false);
  const [teachText, setTeachText] = useState("");
  const [savingRule, setSavingRule] = useState(false);
  const [savedRuleCount, setSavedRuleCount] = useState(0);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);

  // Always fetch the full body via `getTurnItem` when a settled Bot report was compacted on the
  // wire (`resultOmitted: true`) so inline Markdown preview, Copy, and Apply never read a 320-char
  // wire summary. Only subscribe to the child thread while running, viewing steps, or as a fallback
  // if `getTurnItem` cannot supply the full body.
  const needsFullDetailFetch = resultOmitted && settled;
  const canQueryTurnItem = needsFullDetailFetch && turnItemId !== null && turnItemRevision !== null;
  const detailQuery = useTurnItemDetail(
    canQueryTurnItem
      ? {
          environmentId,
          threadId: sourceThreadId,
          itemId: turnItemId,
          revision: turnItemRevision,
        }
      : null,
    turnItemDetailSource,
  );
  const fetchedItem = detailQuery.data?.item;
  const fetchedResult =
    fetchedItem?.type === "subagent" && typeof fetchedItem.result === "string"
      ? fetchedItem.result
      : null;
  const detailStillLoading = canQueryTurnItem && detailQuery.isPending && fetchedResult === null;

  const shouldWatchChild =
    childThreadId !== null &&
    (isRunning ||
      processExpanded ||
      (needsFullDetailFetch && !detailStillLoading && fetchedResult === null));
  const childThreadState = useEnvironmentThread(
    shouldWatchChild ? environmentId : null,
    shouldWatchChild ? childThreadId : null,
  );
  const childProjection = shouldWatchChild ? Option.getOrNull(childThreadState.data) : null;
  const liveActivity = useMemo(
    () =>
      childProjection !== null
        ? deriveBotSubagentLiveActivity(childProjection, gt)
        : EMPTY_BOT_SUBAGENT_ACTIVITY,
    [childProjection, gt],
  );

  const fullResult = useMemo(() => {
    const candidates = [fetchedResult, result, settled ? liveActivity.latestAssistantText : null];
    let best = "";
    for (const candidate of candidates) {
      const trimmed = candidate?.trim() ?? "";
      if (trimmed.length > best.length) best = trimmed;
    }
    return best;
  }, [fetchedResult, liveActivity.latestAssistantText, result, settled]);

  const taskSubtitle = useMemo(
    () => stripDuplicateBotPrefix(rawTitle, bot.name),
    [rawTitle, bot.name],
  );
  const modelTag = formatShortModelTag(model, modelSelection?.model);
  const isLongReport = settled && (resultOmitted || shouldCollapseReportPreview(fullResult));
  const canApplyResult =
    pausedForReview &&
    status === "completed" &&
    fullResult.length > 0 &&
    onSendToMainChat !== undefined;
  const canCancel = isRunning && childThreadId !== null && access.canMutateAgents;
  const canTeachBot =
    savedBot?.memoryMode !== "agent" && access.canMutateAgents && (settled || applied);

  const saveRuleToBotMemory = async (ruleText: string): Promise<boolean> => {
    const trimmed = ruleText.trim();
    if (!trimmed) return false;
    setSavingRule(true);
    try {
      const agentId = TaskAgentId.make(bot.agentId);
      await readTasksWebClient(environmentId).bots.remember({
        agentId,
        id: deriveUserMemoryId(trimmed),
        projectId: null,
        text: trimmed,
        source: `subagent:${childThreadId ?? subagentId}`,
      });
      invalidateBotMemoryCache(environmentId, bot.agentId);
      notifyBotMemorySync(environmentId, bot.agentId);
      setSavedRuleCount((count) => count + 1);
      toastManager.add({
        type: "success",
        title: gt`Saved to ${{ name: bot.name }}'s memory`,
      });
      return true;
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't save bot memory`,
        description: errorReason(cause, gt),
      });
      return false;
    } finally {
      setSavingRule(false);
    }
  };

  const sendFindingsToMainChat = async (userNote?: string) => {
    if (!onSendToMainChat || applying || applied) return;
    setApplying(true);
    try {
      const trimmedNote = userNote?.trim() ?? "";
      if (trimmedNote.length > 0 && refineRemember && canTeachBot) {
        await saveRuleToBotMemory(trimmedNote);
      }
      await onSendToMainChat(
        buildApplyBotSubagentResultPrompt(
          {
            botName: bot.name,
            prompt,
            result: fullResult,
            childThreadId,
            ...(trimmedNote.length > 0 ? { userNote: trimmedNote } : {}),
          },
          gt,
        ),
      );
      appliedToMainChatKeys.add(applyKey);
      setAppliedKey(applyKey);
      setRefineOpen(false);
      setRefineNote("");
      setRefineRemember(false);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't send to main chat`,
        description: errorReason(cause, gt),
      });
    } finally {
      setApplying(false);
    }
  };

  const handleCancel = async () => {
    if (!childThreadId || cancelling) return;
    setCancelling(true);
    try {
      await readTasksWebClient(environmentId).bots.cancelDelegate({ childThreadId });
      botsChanged();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't stop bot subagent`,
        description: errorReason(cause, gt),
      });
    } finally {
      setCancelling(false);
    }
  };

  const handleCopyReport = async () => {
    if (!fullResult) return;
    try {
      await navigator.clipboard.writeText(fullResult);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const handleSaveTeachRule = async () => {
    const ok = await saveRuleToBotMemory(teachText);
    if (ok) {
      setTeachText("");
      setTeachOpen(false);
    }
  };

  const handleProposalDecision = async (proposal: BotMemoryProposal, accept: boolean) => {
    if (!access.canMutateAgents || busyProposalId !== null) return;
    setBusyProposalId(proposal.id);
    try {
      const client = readTasksWebClient(environmentId).bots;
      const agentId = TaskAgentId.make(bot.agentId);
      if (accept) {
        await client.acceptProposal({ agentId, id: proposal.id });
      } else {
        await client.rejectProposal({ agentId, id: proposal.id });
      }
      removeCachedBotProposal(environmentId, bot.agentId, proposal.id);
      invalidateBotMemoryCache(environmentId, bot.agentId);
      void refreshBotProposals(environmentId, bot.agentId);
      notifyBotMemorySync(environmentId, bot.agentId);
    } catch (cause) {
      invalidateBotMemoryCache(environmentId, bot.agentId);
      void refreshBotProposals(environmentId, bot.agentId);
      notifyBotMemorySync(environmentId, bot.agentId);
      toastManager.add({
        type: "error",
        title: gt`Memory action failed`,
        description: errorReason(cause, gt),
      });
    } finally {
      setBusyProposalId(null);
    }
  };

  const statusPill = (() => {
    if (isRunning) {
      return {
        label: attention ?? gt`Working`,
        dotClass: "bg-info animate-pulse",
        pillClass: "bg-info/10 text-info",
      };
    }
    if (failed) {
      return {
        label: gt`Failed`,
        dotClass: "bg-destructive",
        pillClass: "bg-destructive/10 text-destructive",
      };
    }
    if (status === "completed") {
      if (pausedForReview) {
        if (applied) {
          return {
            label: gt`Sent to main chat`,
            dotClass: "bg-success",
            pillClass: "bg-success/10 text-success",
          };
        }
        return {
          label: gt`Awaiting your review`,
          dotClass: "bg-amber-500",
          pillClass: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
        };
      }
      return {
        label: gt`Handed off`,
        dotClass: "bg-success",
        pillClass: "bg-success/10 text-success",
      };
    }
    return {
      label: gt`Stopped`,
      dotClass: "bg-muted-foreground/60",
      pillClass: "bg-muted text-muted-foreground",
    };
  })();

  const liveLine =
    liveActivity.currentAction ??
    progress?.trim() ??
    (status === "pending"
      ? gt`Queued to start...`
      : gt`Reading project context and starting review...`);

  const showFooterBar = canApplyResult || canTeachBot || proposals.length > 0 || savedRuleCount > 0;

  return (
    <section
      data-v2-item-type="subagent"
      data-testid="bot-subagent-card"
      data-bot-id={bot.agentId}
      data-subagent-status={status}
      data-review-gate={pausedForReview ? "pause_for_user" : "auto_wake"}
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border bg-card/55 transition-colors",
        isRunning
          ? "border-info/35 bg-card/75"
          : failed
            ? "border-destructive/35 bg-destructive/[0.02]"
            : status === "completed" && pausedForReview && !applied
              ? "border-amber-500/30 bg-card/70"
              : "border-border/65",
      )}
    >
      {/* 1. Header: Bot identity, task title, model, status pill, elapsed, side-panel opener */}
      <div className="flex min-w-0 items-center justify-between gap-2.5 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <BotSubagentAvatar
            environmentId={environmentId}
            bot={bot}
            status={status}
            hideStatusDot
          />
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5 text-[13px]">
            <span className="shrink-0 font-medium text-foreground">{bot.name}</span>
            {taskSubtitle ? (
              <>
                <span aria-hidden className="shrink-0 text-muted-foreground/45">
                  ·
                </span>
                <span className="min-w-0 truncate text-muted-foreground">{taskSubtitle}</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {modelTag ? (
            <span className="hidden text-[11px] text-muted-foreground/75 sm:inline">
              {modelTag}
            </span>
          ) : null}
          <span
            data-testid="bot-subagent-status-pill"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
              statusPill.pillClass,
            )}
          >
            <span aria-hidden className={cn("size-1.5 rounded-full", statusPill.dotClass)} />
            {statusPill.label}
          </span>
          {settled ? (
            <HonestReceiptBadge
              events={[
                ...liveActivity.recentSteps.map((step): HonestReceiptEvent => ({
                  kind: step.status === "failed" ? "tool_failed" : "check_passed",
                  detail: step.label,
                })),
                {
                  kind:
                    status === "failed" || status === "cancelled" || status === "interrupted"
                      ? "run_failed"
                      : "run_completed",
                },
              ]}
            />
          ) : null}
          <span className="text-[11px] tabular-nums text-muted-foreground">{elapsed}</span>
          {onOpenChildThread !== null ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-micro"
                    variant="ghost"
                    data-testid="bot-subagent-open-panel"
                    aria-label={gt`Open ${{ name: bot.name }}'s process in side panel`}
                    onClick={() => onOpenChildThread("panel")}
                  >
                    <PanelRightOpenIcon className="size-3.5 text-muted-foreground" />
                  </Button>
                }
              />
              <TooltipPopup side="top">{gt`Open full process in side panel`}</TooltipPopup>
            </Tooltip>
          ) : null}
        </div>
      </div>

      {/* 2. Live Progress Strip while running */}
      {isRunning ? (
        <div
          data-testid="bot-subagent-live-progress"
          className="border-t border-border/45 bg-muted/15 px-3.5 py-2"
        >
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-foreground/85">
              <Spinner size="xs" tone="muted" aria-label={statusPill.label} />
              {liveActivity.stepCount > 0 ? (
                <span
                  data-testid="bot-subagent-step-count"
                  className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground"
                >
                  {gt`Step ${{ count: liveActivity.stepCount }}`}
                </span>
              ) : null}
              <span data-testid="bot-subagent-current-action" className="min-w-0 flex-1 truncate">
                {liveLine}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {liveActivity.recentSteps.length > 0 ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="bot-subagent-toggle-process"
                  onClick={() => setProcessExpanded((prev) => !prev)}
                >
                  <ListTreeIcon aria-hidden className="size-3 text-muted-foreground" />
                  {processExpanded ? gt`Hide steps` : gt`Live steps`}
                </Button>
              ) : null}
              {canCancel ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="bot-subagent-cancel"
                  disabled={cancelling}
                  onClick={() => void handleCancel()}
                >
                  <SquareIcon aria-hidden className="size-2.5 fill-current text-muted-foreground" />
                  {gt`Stop`}
                </Button>
              ) : null}
            </div>
          </div>

          {liveActivity.latestAssistantText ? (
            <p
              data-testid="bot-subagent-live-draft"
              className="mt-1.5 line-clamp-2 pl-5 text-xs leading-relaxed text-muted-foreground"
            >
              {liveActivity.latestAssistantText}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* 3. Expandable Step Trace Drawer (live or post-completion) */}
      {processExpanded ? (
        <div
          data-testid="bot-subagent-process-drawer"
          className="border-t border-border/45 bg-muted/20 px-3.5 py-2.5 text-xs"
        >
          {liveActivity.recentSteps.length > 0 ? (
            <ul className="space-y-1.5">
              {liveActivity.recentSteps.map((step) => (
                <li
                  key={step.id}
                  data-testid="bot-subagent-process-step"
                  className="flex min-w-0 items-center gap-2 text-secondary-label"
                >
                  <ActivityStepIcon kind={step.kind} />
                  <span className="min-w-0 flex-1 truncate">{step.label}</span>
                  {step.status === "running" ? (
                    <Spinner size="xs" tone="muted" />
                  ) : step.status === "failed" ? (
                    <XIcon aria-hidden className="size-3 shrink-0 text-destructive" />
                  ) : (
                    <CheckIcon aria-hidden className="size-3 shrink-0 text-success/80" />
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">
              {childThreadState.status === "empty" || childThreadState.status === "synchronizing"
                ? gt`Loading execution steps...`
                : gt`No detailed steps recorded for this run.`}
            </p>
          )}
          {onOpenChildThread !== null ? (
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={() => onOpenChildThread("panel")}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <PanelRightOpenIcon aria-hidden className="size-3" />
                {gt`Inspect full transcript in side panel`}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 4. Settled Report Body (Markdown preview + inline full-report expansion) */}
      {settled && (fullResult.length > 0 || detailQuery.isPending) ? (
        <div
          data-testid="bot-subagent-report-body"
          className="border-t border-border/45 px-3.5 py-3"
        >
          {fullResult.length > 0 ? (
            <>
              <div
                data-testid="bot-subagent-report-content"
                data-expanded={reportExpanded || !isLongReport ? "true" : "false"}
                className={cn(
                  "text-[13px] leading-relaxed text-foreground",
                  isLongReport &&
                    !reportExpanded &&
                    "max-h-48 overflow-hidden [mask-image:linear-gradient(to_bottom,black_64%,transparent_100%)]",
                  isLongReport && reportExpanded && "max-h-[34rem] overflow-y-auto pr-1",
                )}
              >
                {renderMarkdown(fullResult)}
              </div>
              <DeliveryReceiptCard
                markdown={fullResult}
                threadRef={
                  childThreadId !== null ? scopeThreadRef(environmentId, childThreadId) : undefined
                }
              />
            </>
          ) : (
            <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
              <Spinner size="xs" tone="muted" />
              <span>{gt`Loading full review report...`}</span>
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {isLongReport ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="bot-subagent-toggle-report"
                  onClick={() => setReportExpanded((prev) => !prev)}
                >
                  {detailQuery.isPending && reportExpanded ? (
                    <Spinner size="xs" tone="muted" />
                  ) : reportExpanded ? (
                    <ChevronUpIcon aria-hidden className="size-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronDownIcon aria-hidden className="size-3.5 text-muted-foreground" />
                  )}
                  {reportExpanded ? gt`Collapse report` : gt`Read full report`}
                </Button>
              ) : null}
              {childThreadId !== null ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="bot-subagent-toggle-process"
                  onClick={() => setProcessExpanded((prev) => !prev)}
                >
                  <ListTreeIcon aria-hidden className="size-3 text-muted-foreground" />
                  {processExpanded ? gt`Hide steps` : gt`View steps`}
                </Button>
              ) : null}
            </div>

            {fullResult.length > 0 ? (
              <div className="flex items-center gap-1">
                <SubagentCrystallizeButton
                  environmentId={environmentId}
                  botName={bot.name}
                  reportText={fullResult}
                  threadId={childThreadId}
                />
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="bot-subagent-copy-report"
                  disabled={detailStillLoading}
                  onClick={() => void handleCopyReport()}
                >
                  {copied ? (
                    <CheckIcon aria-hidden className="size-3 text-success" />
                  ) : (
                    <CopyIcon aria-hidden className="size-3 text-muted-foreground" />
                  )}
                  {copied ? gt`Copied` : gt`Copy`}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 5. Footer: Pause-Gate Handoff Actions, Verdict Override, Teach Bot & Memory Proposals */}
      {showFooterBar ? (
        <div
          data-testid="bot-subagent-footer"
          data-bot-id={bot.agentId}
          data-user-direct={userDirect ? "true" : "false"}
          className="flex min-w-0 flex-col gap-2.5 border-t border-border/45 bg-muted/15 px-3.5 py-2.5"
        >
          {canApplyResult || canTeachBot || savedRuleCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {canApplyResult ? (
                  <>
                    <Button
                      type="button"
                      size="xs"
                      variant={applied || refineOpen ? "outline" : "default"}
                      data-testid="bot-subagent-apply-main"
                      disabled={applying || applied || detailStillLoading}
                      onClick={() => void sendFindingsToMainChat()}
                    >
                      {applied ? (
                        <>
                          <CheckIcon aria-hidden className="size-3 text-success" />
                          {gt`Sent to main chat`}
                        </>
                      ) : (
                        <>
                          <CornerDownRightIcon aria-hidden className="size-3" />
                          {gt`Apply in main chat`}
                        </>
                      )}
                    </Button>
                    {!applied ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        data-testid="bot-subagent-refine-trigger"
                        disabled={applying}
                        className={cn(
                          refineOpen && "border-primary/40 bg-primary/8 text-foreground",
                        )}
                        onClick={() => {
                          setRefineOpen((prev) => !prev);
                          setTeachOpen(false);
                        }}
                      >
                        <MessageSquarePlusIcon
                          aria-hidden
                          className="size-3 text-muted-foreground"
                        />
                        {gt`Add note & proceed`}
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {savedRuleCount > 0 ? (
                  <span
                    data-testid="bot-subagent-saved-rule-badge"
                    className="inline-flex items-center gap-1 text-[11px] text-success"
                  >
                    <CheckIcon aria-hidden className="size-3" />
                    {gt`Remembered`}
                  </span>
                ) : null}
                {canTeachBot ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    data-testid="bot-subagent-teach-trigger"
                    className={cn(teachOpen && "bg-primary/8 text-foreground")}
                    onClick={() => {
                      setTeachOpen((prev) => !prev);
                      setRefineOpen(false);
                    }}
                  >
                    <BrainIcon aria-hidden className="size-3 text-muted-foreground" />
                    {gt`Teach ${{ name: bot.name }}`}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Inline Verdict Override + Optional Simultaneous Bot Memory Capture */}
          {refineOpen && canApplyResult && !applied ? (
            <div
              data-testid="bot-subagent-refine-panel"
              className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background p-2.5"
            >
              <Textarea
                data-testid="bot-subagent-refine-input"
                rows={2}
                value={refineNote}
                disabled={applying}
                placeholder={gt`Add your decision or exception (e.g. keep supplier names for internal meeting, fix everything else)...`}
                onChange={(event) => setRefineNote(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing &&
                    refineNote.trim().length > 0
                  ) {
                    event.preventDefault();
                    void sendFindingsToMainChat(refineNote);
                  }
                }}
                className="min-h-14 resize-none text-xs"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                {canTeachBot ? (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none hover:text-foreground">
                    <input
                      type="checkbox"
                      data-testid="bot-subagent-refine-remember-checkbox"
                      checked={refineRemember}
                      onChange={(event) => setRefineRemember(event.target.checked)}
                      className="size-3.5 rounded border-border accent-primary"
                    />
                    <span>{gt`Also save as a standing rule for ${{ name: bot.name }}`}</span>
                  </label>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={applying}
                    onClick={() => setRefineOpen(false)}
                  >
                    {gt`Cancel`}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    data-testid="bot-subagent-refine-submit"
                    disabled={applying || detailStillLoading || refineNote.trim().length === 0}
                    onClick={() => void sendFindingsToMainChat(refineNote)}
                  >
                    <CornerDownRightIcon aria-hidden className="size-3" />
                    {gt`Send with note`}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Inline Standalone Teach Bot Drawer */}
          {teachOpen && canTeachBot ? (
            <div
              data-testid="bot-subagent-teach-panel"
              className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background p-2.5"
            >
              <Textarea
                data-testid="bot-subagent-teach-input"
                rows={2}
                value={teachText}
                disabled={savingRule}
                placeholder={gt`Write a standing rule for ${{ name: bot.name }} to remember next time...`}
                onChange={(event) => setTeachText(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing &&
                    teachText.trim().length > 0
                  ) {
                    event.preventDefault();
                    void handleSaveTeachRule();
                  }
                }}
                className="min-h-14 resize-none text-xs"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {gt`Saved directly to this bot's memory for future reviews.`}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={savingRule}
                    onClick={() => setTeachOpen(false)}
                  >
                    {gt`Cancel`}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    data-testid="bot-subagent-teach-submit"
                    disabled={savingRule || teachText.trim().length === 0}
                    onClick={() => void handleSaveTeachRule()}
                  >
                    <BrainIcon aria-hidden className="size-3" />
                    {savingRule ? gt`Saving...` : gt`Save memory`}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Bot-proposed Memory Suggestions */}
          {proposals.length > 0 ? (
            <div
              data-testid="bot-subagent-memory-proposals"
              className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/75 px-2.5 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <SparklesIcon aria-hidden className="size-3.5 text-muted-foreground" />
                  {gt`Suggested memory for ${{ name: bot.name }}`}
                </span>
                <button
                  type="button"
                  data-testid="bot-subagent-open-bot-memory"
                  onClick={() =>
                    void navigate(botPage(environmentId, { bot: TaskAgentId.make(bot.agentId) }))
                  }
                  className="cursor-pointer text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
                >
                  {gt`View bot`}
                </button>
              </div>
              {proposals.map((proposal) => {
                const busy = busyProposalId === proposal.id;
                return (
                  <div
                    key={proposal.id}
                    data-testid="bot-subagent-memory-proposal-item"
                    data-proposal-id={proposal.id}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <p className="min-w-0 flex-1 break-words leading-relaxed text-secondary-label">
                      {proposal.text}
                    </p>
                    {access.canMutateAgents ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          data-testid="bot-subagent-approve-memory"
                          disabled={busyProposalId !== null}
                          onClick={() => void handleProposalDecision(proposal, true)}
                        >
                          {busy ? gt`Saving...` : gt`Approve memory`}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          data-testid="bot-subagent-reject-memory"
                          disabled={busyProposalId !== null}
                          onClick={() => void handleProposalDecision(proposal, false)}
                        >
                          {gt`Dismiss`}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/**
 * Legacy compact footer slot kept for backward compatibility when `subagentCard.card` is absent.
 */
export function BotSubagentFooter({
  environmentId,
  childThreadId,
  bot,
  userDirect,
  status,
  prompt,
  result,
  onSendToMainChat,
}: ExperimentalWebSubagentFooterProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const access = useTasksWebAccess(environmentId);
  const proposals = useSubagentMemoryProposals(environmentId, bot.agentId, childThreadId, status);
  const applyKey = appliedSubagentKey(environmentId, childThreadId, prompt);
  const [applying, setApplying] = useState(false);
  const [appliedKey, setAppliedKey] = useState<string | null>(() =>
    appliedToMainChatKeys.has(applyKey) ? applyKey : null,
  );
  const applied = appliedKey === applyKey || appliedToMainChatKeys.has(applyKey);
  const [cancelling, setCancelling] = useState(false);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);

  const isRunning = ACTIVE_SUBAGENT_STATUSES.has(status);
  const trimmedResult = result?.trim() ?? "";
  const canApplyResult =
    userDirect &&
    status === "completed" &&
    trimmedResult.length > 0 &&
    onSendToMainChat !== undefined;
  const canCancelDirect =
    userDirect && isRunning && childThreadId !== null && access.canMutateAgents;

  if (!canApplyResult && !canCancelDirect && proposals.length === 0) {
    return null;
  }

  const handleApplyToMainChat = async () => {
    if (!onSendToMainChat || applying || applied) return;
    setApplying(true);
    try {
      await onSendToMainChat(
        buildApplyBotSubagentResultPrompt(
          {
            botName: bot.name,
            prompt,
            result: trimmedResult,
            childThreadId,
          },
          gt,
        ),
      );
      appliedToMainChatKeys.add(applyKey);
      setAppliedKey(applyKey);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't send to main chat`,
        description: errorReason(cause, gt),
      });
    } finally {
      setApplying(false);
    }
  };

  const handleCancelDirect = async () => {
    if (!childThreadId || cancelling) return;
    setCancelling(true);
    try {
      await readTasksWebClient(environmentId).bots.cancelDelegate({ childThreadId });
      botsChanged();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't stop bot subagent`,
        description: errorReason(cause, gt),
      });
    } finally {
      setCancelling(false);
    }
  };

  const handleProposalDecision = async (proposal: BotMemoryProposal, accept: boolean) => {
    if (!access.canMutateAgents || busyProposalId !== null) return;
    setBusyProposalId(proposal.id);
    try {
      const client = readTasksWebClient(environmentId).bots;
      const agentId = TaskAgentId.make(bot.agentId);
      if (accept) {
        await client.acceptProposal({ agentId, id: proposal.id });
      } else {
        await client.rejectProposal({ agentId, id: proposal.id });
      }
      removeCachedBotProposal(environmentId, bot.agentId, proposal.id);
      invalidateBotMemoryCache(environmentId, bot.agentId);
      void refreshBotProposals(environmentId, bot.agentId);
      notifyBotMemorySync(environmentId, bot.agentId);
    } catch (cause) {
      invalidateBotMemoryCache(environmentId, bot.agentId);
      void refreshBotProposals(environmentId, bot.agentId);
      notifyBotMemorySync(environmentId, bot.agentId);
      toastManager.add({
        type: "error",
        title: gt`Memory action failed`,
        description: errorReason(cause, gt),
      });
    } finally {
      setBusyProposalId(null);
    }
  };

  return (
    <div
      data-testid="bot-subagent-footer"
      data-bot-id={bot.agentId}
      data-user-direct={userDirect ? "true" : "false"}
      className="ms-7 mt-1 flex min-w-0 flex-col gap-1.5"
    >
      {canApplyResult || canCancelDirect ? (
        <div className="flex flex-wrap items-center gap-2">
          {canApplyResult ? (
            <Button
              size="xs"
              variant="outline"
              data-testid="bot-subagent-apply-main"
              disabled={applying || applied}
              onClick={() => void handleApplyToMainChat()}
            >
              {applied ? (
                <>
                  <CheckIcon aria-hidden className="size-3 text-success" />
                  {gt`Sent to main chat`}
                </>
              ) : (
                <>
                  <CornerDownRightIcon aria-hidden className="size-3 text-muted-foreground" />
                  {gt`Apply in main chat`}
                </>
              )}
            </Button>
          ) : null}
          {canCancelDirect ? (
            <Button
              size="xs"
              variant="ghost"
              data-testid="bot-subagent-cancel"
              disabled={cancelling}
              onClick={() => void handleCancelDirect()}
            >
              <SquareIcon aria-hidden className="size-2.5 fill-current text-muted-foreground" />
              {gt`Stop`}
            </Button>
          ) : null}
        </div>
      ) : null}

      {proposals.length > 0 ? (
        <div
          data-testid="bot-subagent-memory-proposals"
          className="flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <SparklesIcon aria-hidden className="size-3.5 text-muted-foreground" />
              {gt`Suggested memory for ${{ name: bot.name }}`}
            </span>
            <button
              type="button"
              data-testid="bot-subagent-open-bot-memory"
              onClick={() =>
                void navigate(botPage(environmentId, { bot: TaskAgentId.make(bot.agentId) }))
              }
              className="cursor-pointer text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
            >
              {gt`View bot`}
            </button>
          </div>
          {proposals.map((proposal) => {
            const busy = busyProposalId === proposal.id;
            return (
              <div
                key={proposal.id}
                data-testid="bot-subagent-memory-proposal-item"
                data-proposal-id={proposal.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <p className="min-w-0 flex-1 break-words leading-relaxed text-secondary-label">
                  {proposal.text}
                </p>
                {access.canMutateAgents ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      data-testid="bot-subagent-approve-memory"
                      disabled={busyProposalId !== null}
                      onClick={() => void handleProposalDecision(proposal, true)}
                    >
                      {busy ? gt`Saving...` : gt`Approve memory`}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      data-testid="bot-subagent-reject-memory"
                      disabled={busyProposalId !== null}
                      onClick={() => void handleProposalDecision(proposal, false)}
                    >
                      {gt`Dismiss`}
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
