import { useCallback, useState, useSyncExternalStore } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, OrchestrationV2TurnItem, ThreadId } from "@t3tools/contracts";
import { TaskAgentId, type BotMemoryProposal } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
import { CheckIcon, CornerDownRightIcon, SparklesIcon, SquareIcon } from "lucide-react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import type {
  ExperimentalWebSubagentAvatarProps,
  ExperimentalWebSubagentFooterProps,
} from "../../../../apps/web/src/product/WebFeature.ts";
import { readTasksWebAccess, readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { gtFallback } from "../i18n/gtFallback.ts";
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

const MAX_APPLIED_RESULT_CHARS = 12_000;

export function subagentStatusToBotAvatarState(
  status: OrchestrationV2TurnItem["status"] | undefined,
): BotAvatarState {
  return status !== undefined && ACTIVE_SUBAGENT_STATUSES.has(status) ? "working" : "idle";
}

export function buildApplyBotSubagentResultPrompt(
  input: {
    readonly botName: string;
    readonly prompt: string;
    readonly result: string;
    readonly childThreadId: ThreadId | null;
  },
  gt: ReturnType<typeof useGT> = gtFallback,
): string {
  const trimmedResult = input.result.trim();
  const clipped =
    trimmedResult.length > MAX_APPLIED_RESULT_CHARS
      ? `${trimmedResult.slice(0, MAX_APPLIED_RESULT_CHARS).trimEnd()}\n…`
      : trimmedResult;
  const heading = gt`Apply @${{ name: input.botName }}'s findings below and proceed:`;
  const trimmedPrompt = input.prompt.trim();
  const firstPromptLine = trimmedPrompt.split(/\r?\n/u)[0]?.slice(0, 240) ?? "";
  const lines = [heading];
  if (firstPromptLine.length > 0) {
    lines.push(`> ${firstPromptLine}`);
  }
  if (trimmedResult.length > MAX_APPLIED_RESULT_CHARS && input.childThreadId !== null) {
    lines.push(`(${input.childThreadId})`);
  }
  lines.push("", clipped);
  return lines.join("\n");
}

export function BotSubagentAvatar({
  environmentId,
  bot,
  status,
  plain,
}: ExperimentalWebSubagentAvatarProps) {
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
        !plain && "rounded-full border border-border/70 bg-muted ring-2 ring-background",
      )}
    >
      <BotAvatar
        botId={bot.agentId}
        appearance={savedBot?.appearance}
        size={plain ? 18 : 16}
        state={avatarState}
        interactive={false}
      />
      {!plain && status !== undefined ? (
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
                <p className="min-w-0 flex-1 break-words text-secondary-label leading-relaxed">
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
