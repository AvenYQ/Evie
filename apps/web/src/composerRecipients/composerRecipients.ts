import type { NavigateOptions } from "@tanstack/react-router";
import { wasBootstrapThreadDeleted, wasLaunchThreadIdTaken } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  CommandId,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2ThreadLaunchResult,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type * as Cause from "effect/Cause";
import { getMessages, msg, type M, useGT } from "gt-react";
import { BotIcon } from "lucide-react";
import { createElement, useSyncExternalStore } from "react";

import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import type { ComposerBannerStackItem } from "../components/chat/ComposerBannerStack";
import type { ComposerCommandItem } from "../components/chat/ComposerCommandMenu";
import { planComposerTurn } from "../components/ChatView.logic";
import { errorToastDescription } from "../components/errors/ErrorDetails";
import { toastManager } from "../components/ui/toast";
import { stackedThreadToast } from "../components/ui/toastHelpers";
import {
  clearBackgroundDraftSubmissionByRef,
  finalizePromotedDraftThreadByRef,
  markPromotedDraftThreadByRef,
  restoreFailedDraftThread,
  type DraftId,
  type DraftSessionState,
  type DraftThreadEnvMode,
} from "../composerDraftStore";
import { connectionAtomRuntime } from "../connection/runtime";
import { newMessageId, newThreadId, randomUUID } from "../lib/utils";
import { WEB_PRODUCT } from "../product/productEntry";
import type { ExperimentalWebComposerRecipient } from "../product/WebFeature";
import type { ensureWorktreeLayoutApproved } from "../worktreeLayoutApproval";
import {
  BOT_MENTION_CONTEXT_KIND,
  type ComposerRecipientMessage,
  hasNonContextRecipientText,
  matchComposerRecipients,
  parseComposerRecipientMessage,
  prepareInlineComposerRecipientMentions,
  type PreparedInlineRecipientMentions,
  withoutComposerRecipientChats,
} from "./composerRecipients.logic";

export { BOT_MENTION_CONTEXT_KIND };

export const launchComposerRecipientThreadCommand = createEnvironmentRpcCommand(
  connectionAtomRuntime,
  {
    label: "environment-data:orchestration:composer-recipient-launch-thread",
    tag: ORCHESTRATION_V2_WS_METHODS.launchThread,
  },
);

const EMPTY_RECIPIENTS: ReadonlyArray<ExperimentalWebComposerRecipient> = [];

/**
 * Who the composer of `threadId` can address with `@`, from every product feature, with ids
 * no other feature uses. A feature that fails to answer adds nobody.
 */
export function productComposerRecipients(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): ReadonlyArray<ExperimentalWebComposerRecipient> {
  return WEB_PRODUCT.features.flatMap((feature) => {
    if (!feature.composerRecipients) return [];
    try {
      return feature
        .composerRecipients({ environmentId, threadId })
        .map((recipient) => ({ ...recipient, id: `feature:${feature.id}:${recipient.id}` }));
    } catch {
      return [];
    }
  });
}

let recipientsRevision = 0;
const readRecipientsRevision = () => recipientsRevision;
const subscribeNever = () => () => undefined;
const subscribersByEnvironment = new Map<EnvironmentId, (listener: () => void) => () => void>();

// One stable subscribe function per environment so useSyncExternalStore does not resubscribe
// even where the React Compiler does not run.
function subscribeForEnvironment(environmentId: EnvironmentId | null) {
  if (environmentId === null) return subscribeNever;
  let subscribe = subscribersByEnvironment.get(environmentId);
  if (subscribe === undefined) {
    subscribe = (listener: () => void) => {
      const onChange = () => {
        recipientsRevision += 1;
        listener();
      };
      const stops = WEB_PRODUCT.features.flatMap((feature) =>
        feature.subscribeComposerRecipients
          ? [feature.subscribeComposerRecipients(environmentId, onChange)]
          : [],
      );
      return () => {
        for (const stop of stops) stop();
      };
    };
    subscribersByEnvironment.set(environmentId, subscribe);
  }
  return subscribe;
}

/**
 * Who the composer of `threadId` can address, kept current while it is mounted: features load
 * what they answer from, whether or not the view that usually shows it, such as the sidebar, is.
 */
export function useProductComposerRecipients(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): ReadonlyArray<ExperimentalWebComposerRecipient> {
  const revision = useSyncExternalStore(
    subscribeForEnvironment(environmentId),
    readRecipientsRevision,
    readRecipientsRevision,
  );
  return environmentId === null
    ? EMPTY_RECIPIENTS
    : composerRecipientsAt(environmentId, threadId, revision);
}

// `revision` is not read: it makes the React Compiler ask again once a feature's state changed.
const composerRecipientsAt = (
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
  _revision: number,
) => productComposerRecipients(environmentId, threadId);

export function composerRecipientItems(
  recipients: ReadonlyArray<ExperimentalWebComposerRecipient>,
  query: string,
  gt: ReturnType<typeof useGT>,
): ComposerCommandItem[] {
  return matchComposerRecipients(recipients, query).map((recipient) => {
    const description =
      recipient.agentId !== undefined
        ? recipient.role
          ? gt`${{ role: recipient.role }} · Start message to summon · mention to delegate`
          : gt`Start message to summon · mention to delegate`
        : recipient.description;
    return {
      id: `recipient:${recipient.id}`,
      type: "recipient",
      recipientId: recipient.id,
      name: recipient.name,
      icon: recipient.icon,
      label: recipient.name,
      description,
    };
  });
}

/** Keeps the upstream `@` menu hook to two lines: recipient items and thread filtering. */
export function useComposerRecipientMenu(
  environmentId: EnvironmentId,
  activeThreadId: ThreadId | null,
) {
  const gt = useGT();
  const recipients = useProductComposerRecipients(environmentId, activeThreadId);
  return {
    items: (query: string, enabled: boolean): ComposerCommandItem[] =>
      enabled ? composerRecipientItems(recipients, query, gt) : [],
    filterThreads: <S extends { readonly environmentId: string; readonly id: string }>(
      shells: ReadonlyArray<S>,
    ) => withoutComposerRecipientChats(shells, environmentId, recipients),
  };
}

/**
 * Rewrites mid-sentence `@Bot` mentions in an outgoing main-agent prompt into structured
 * `bot-mention` inline context references + `UnknownContextRecord` entries (`bot_delegate` hint).
 */
export function prepareInlineProductRecipientMentions(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly prompt: string;
  readonly reservedContextIds?: Iterable<string> | undefined;
  readonly recipientsOverride?: ReadonlyArray<ExperimentalWebComposerRecipient> | undefined;
}): PreparedInlineRecipientMentions<ExperimentalWebComposerRecipient> {
  const recipients =
    input.recipientsOverride ?? productComposerRecipients(input.environmentId, input.threadId);
  return prepareInlineComposerRecipientMentions(input.prompt, recipients, input.reservedContextIds);
}

const NO_BANNER_ITEMS: ReadonlyArray<ComposerBannerStackItem> = [];

/**
 * The composer line that says, before sending, that one or more leading `@Bot` mentions summon
 * those bots directly here as subagents in parallel instead of disturbing the main chat.
 */
export function useComposerRecipientBanner(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
  prompt: string,
  enabled: boolean,
): ReadonlyArray<ComposerBannerStackItem> {
  const gt = useGT();
  const recipients = useProductComposerRecipients(environmentId, threadId);
  const message = enabled ? parseComposerRecipientMessage(prompt, recipients) : null;
  if (message === null) return NO_BANNER_ITEMS;
  if ("recipients" in message) {
    const names = message.recipients.map((recipient) => `@${recipient.name}`).join("、");
    return [
      {
        id: "composer-recipient",
        variant: "info",
        icon: createElement(BotIcon),
        title: gt({
          context: "composer notice: the message being written will be sent to multiple bots",
        })`Goes to ${{ names }}`,
      },
    ];
  }
  const Icon = message.recipient.icon ?? BotIcon;
  return [
    {
      id: "composer-recipient",
      variant: "info",
      icon: createElement(Icon),
      title: gt({
        context: "composer notice: the message being written will be sent to this bot",
      })`Goes to ${{ name: message.recipient.name }}`,
    },
  ];
}

export interface PreparedComposerRecipientSendPayload {
  readonly originThreadId: ThreadId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly context: OrchestrationMessageContext | undefined;
  readonly clearSubmittedDraft: () => void;
  readonly onSendFailed?: ((error: unknown) => Promise<void> | void) | undefined;
}

export interface ComposerRecipientDraftBootstrapRequest {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isLocalDraftThread: boolean;
  readonly isServerThread: boolean;
  readonly activeMessageCount: number;
  readonly sendQueuesBehindSetup: boolean;
  readonly draftId: DraftId | null;
  readonly draftThread: DraftSessionState | null;
  readonly project: {
    readonly id: ProjectId;
    readonly title: string;
    readonly workspaceRoot: string;
  };
  readonly isScratchProject: boolean;
  readonly knownIsGitRepo: boolean | undefined;
  readonly worktreeLaunchWithoutBaseRef: boolean;
  readonly sendEnvMode: DraftThreadEnvMode;
  readonly activeThreadBranch: string | null;
  readonly worktreePath: string | null;
  readonly plainProjectBaseBranch?: string | undefined;
  readonly startFromOrigin: boolean;
  readonly worktreeRepositories: ReadonlyArray<{ readonly path: string }> | undefined;
  readonly messageText: string;
  readonly title: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly createdAt: string;
  readonly group?: ThreadGroup | undefined;
}

export interface ComposerRecipientThreadLaunchCall {
  readonly environmentId: EnvironmentId;
  readonly createdAt: string;
  readonly input: OrchestrationV2ThreadLaunchInput;
}

export type RecipientCommandOutcome<A> =
  | { readonly _tag: "Success"; readonly value: A }
  | { readonly _tag: "Failure"; readonly cause: Cause.Cause<unknown> };

export interface ComposerRecipientDraftBootstrapDeps {
  readonly m: M;
  readonly setThreadError: (threadId: ThreadId, error: string | null) => void;
  readonly hasDraftChanged: () => boolean;
  readonly refreshLocalStatus: (
    cwd: string,
  ) => Promise<RecipientCommandOutcome<{ readonly isRepo: boolean } | { readonly omitted: true }>>;
  readonly approveWorktreeLayout: () => Promise<
    Awaited<ReturnType<typeof ensureWorktreeLayoutApproved>>
  >;
  readonly beginWorktreeSetup?:
    | ((
        thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null,
        checkingProject?: boolean,
      ) => (() => void) | void)
    | undefined;
  readonly prepareAttachments: () => Promise<ReadonlyArray<ChatAttachment>>;
  readonly launchThread: (
    call: ComposerRecipientThreadLaunchCall,
  ) => Promise<RecipientCommandOutcome<OrchestrationV2ThreadLaunchResult>>;
  readonly deleteUnusedThread?: ((threadId: ThreadId) => Promise<unknown>) | undefined;
  readonly markPromotedDraftThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
  readonly restoreFailedDraft?:
    | ((draftId: DraftId, draftThread: DraftSessionState, nextThreadId: ThreadId) => void)
    | undefined;
  readonly clearBackgroundDraftSubmission?: ((threadRef: ScopedThreadRef) => void) | undefined;
  readonly finalizePromotedDraftThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
  readonly allocateThreadId?: (() => ThreadId) | undefined;
  readonly allocateCommandId?: (() => CommandId) | undefined;
}

export type ComposerRecipientDraftBootstrapOutcome =
  | { readonly status: "aborted" }
  | {
      readonly status: "ready";
      readonly attachments: ReadonlyArray<ChatAttachment>;
      readonly finalizeDraftPromotion: () => void;
      readonly rollbackOnSendFailure: () => Promise<void>;
    };

/**
 * Prepares worktree validation/bootstrap and draft promotion for a leading `@Bot` dispatch so
 * "New worktree" drafts never silently fall back to the main checkout (`worktreePath: null`) and
 * failed launches or dispatches cleanly restore the draft and its attachments for retry.
 */
export async function bootstrapComposerRecipientDraftThread(
  request: ComposerRecipientDraftBootstrapRequest,
  deps: ComposerRecipientDraftBootstrapDeps,
): Promise<ComposerRecipientDraftBootstrapOutcome> {
  const { m } = deps;
  let projectIsGitRepo = request.knownIsGitRepo;
  if (
    request.knownIsGitRepo === undefined &&
    !request.worktreeLaunchWithoutBaseRef &&
    request.sendEnvMode === "worktree" &&
    !request.activeThreadBranch &&
    !request.worktreePath &&
    !request.isScratchProject
  ) {
    projectIsGitRepo = true;
    const status = await deps.refreshLocalStatus(request.project.workspaceRoot);
    if (status._tag === "Success" && !("omitted" in status.value) && !status.value.isRepo) {
      projectIsGitRepo = false;
    }
    if (deps.hasDraftChanged()) {
      deps.setThreadError(
        request.threadId,
        m(msg("Draft changed while preparing this message. Review it and send again.")),
      );
      return { status: "aborted" };
    }
  }

  const { missingWorktreeBaseBranch, baseBranchForWorktree } = planComposerTurn({
    messageText: request.messageText,
    sendQueuesBehindSetup: request.sendQueuesBehindSetup,
    isServerThread: request.isServerThread,
    activeMessageCount: request.activeMessageCount,
    sendEnvMode: request.sendEnvMode,
    worktreePath: request.worktreePath,
    activeThreadBranch: request.activeThreadBranch,
    projectIsGitRepo,
    plainProjectBaseBranch: request.plainProjectBaseBranch,
    isScratchProject: request.isScratchProject,
    resumeCompactionTokens: null,
    keepFullHistory: true,
    phase: "ready",
    dispatchMode: "auto",
    freshContext: false,
  });

  if (missingWorktreeBaseBranch) {
    deps.setThreadError(
      request.threadId,
      m(msg("Select a base branch before sending in New worktree mode.")),
    );
    return { status: "aborted" };
  }

  const prepareWorktree = baseBranchForWorktree !== null;
  if (prepareWorktree) {
    const layoutApproval = await deps.approveWorktreeLayout();
    if (layoutApproval.status === "cancelled") {
      return { status: "aborted" };
    }
    if (layoutApproval.status === "blocked") {
      deps.setThreadError(request.threadId, layoutApproval.message);
      return { status: "aborted" };
    }
    if (deps.hasDraftChanged()) {
      deps.setThreadError(
        request.threadId,
        m(msg("Draft changed while preparing this message. Review it and send again.")),
      );
      return { status: "aborted" };
    }
  }

  deps.setThreadError(request.threadId, null);
  const attachments = await deps.prepareAttachments();
  if (deps.hasDraftChanged()) {
    deps.setThreadError(
      request.threadId,
      m(msg("Draft changed while preparing this message. Review it and send again.")),
    );
    return { status: "aborted" };
  }

  if (!request.isLocalDraftThread && !prepareWorktree) {
    return {
      status: "ready",
      attachments,
      finalizeDraftPromotion: () => undefined,
      rollbackOnSendFailure: async () => undefined,
    };
  }

  const markPromoted = deps.markPromotedDraftThread ?? markPromotedDraftThreadByRef;
  const restoreFailed = deps.restoreFailedDraft ?? restoreFailedDraftThread;
  const clearBackground =
    deps.clearBackgroundDraftSubmission ?? clearBackgroundDraftSubmissionByRef;
  const finalizePromoted = deps.finalizePromotedDraftThread ?? finalizePromotedDraftThreadByRef;
  const allocateThreadId = deps.allocateThreadId ?? newThreadId;
  const allocateCommandId = deps.allocateCommandId ?? (() => CommandId.make(randomUUID()));
  const draftRef = scopeThreadRef(request.environmentId, request.threadId);

  if (request.isLocalDraftThread) {
    markPromoted(draftRef);
  }
  const finishProjectCheck = prepareWorktree
    ? deps.beginWorktreeSetup?.(
        { environmentId: request.environmentId, threadId: request.threadId },
        baseBranchForWorktree === undefined && !request.sendQueuesBehindSetup,
      )
    : undefined;

  const workspaceStrategy: OrchestrationV2ThreadLaunchInput["workspaceStrategy"] = prepareWorktree
    ? {
        type: "worktree" as const,
        ...(baseBranchForWorktree === undefined
          ? request.plainProjectBaseBranch
            ? { plainProjectBaseRef: request.plainProjectBaseBranch }
            : {}
          : { baseRef: baseBranchForWorktree }),
        ...(request.startFromOrigin ? { startFromOrigin: true } : {}),
        ...(request.worktreeRepositories ? { repositories: request.worktreeRepositories } : {}),
      }
    : request.worktreePath
      ? {
          type: "existing_worktree" as const,
          worktreePath: request.worktreePath,
          ...(request.activeThreadBranch === null ? {} : { branch: request.activeThreadBranch }),
        }
      : {
          type: "root" as const,
          ...(request.activeThreadBranch === null ? {} : { branch: request.activeThreadBranch }),
        };

  const title = request.title.trim() || "New thread";
  const launchedOutcome = await settlePromise(() =>
    deps.launchThread({
      environmentId: request.environmentId,
      createdAt: request.createdAt,
      input: {
        commandId: allocateCommandId(),
        creationSource: "web",
        threadId: request.threadId,
        ...(request.isLocalDraftThread ? {} : { reuseExistingThread: true }),
        projectId: request.project.id,
        title,
        modelSelection: request.modelSelection,
        runtimeMode: request.runtimeMode,
        interactionMode: request.interactionMode,
        workspaceStrategy,
        ...(request.isLocalDraftThread && request.group ? { group: request.group } : {}),
      },
    }),
  ).finally(() => {
    finishProjectCheck?.();
  });

  const launchFailure =
    launchedOutcome._tag === "Failure"
      ? launchedOutcome
      : launchedOutcome.value._tag === "Failure"
        ? launchedOutcome.value
        : null;

  if (launchFailure !== null) {
    const failureError = squashAtomCommandFailure(launchFailure);
    if (prepareWorktree) {
      deps.beginWorktreeSetup?.(null);
    }
    if (request.isLocalDraftThread) {
      if (request.draftId && request.draftThread) {
        restoreFailed(
          request.draftId,
          request.draftThread,
          wasBootstrapThreadDeleted(failureError) || wasLaunchThreadIdTaken(failureError)
            ? allocateThreadId()
            : request.threadId,
        );
      }
      clearBackground(draftRef);
    }
    throw failureError instanceof Error ? failureError : new Error(String(failureError));
  }

  return {
    status: "ready",
    attachments,
    finalizeDraftPromotion: () => {
      if (request.isLocalDraftThread) {
        finalizePromoted(draftRef);
      }
    },
    rollbackOnSendFailure: async () => {
      if (prepareWorktree) {
        deps.beginWorktreeSetup?.(null);
      }
      if (request.isLocalDraftThread) {
        if (request.draftId && request.draftThread) {
          restoreFailed(request.draftId, request.draftThread, allocateThreadId());
        }
        clearBackground(draftRef);
        await deps.deleteUnusedThread?.(request.threadId).catch(() => undefined);
      }
    },
  };
}

const sendingThreads = new Set<string>();

/**
 * Dispatches a leading `@Bot` message directly (supporting images, files, terminal context, and
 * preview annotations) instead of sending to the main agent. Resolves false, keeping the draft,
 * when nothing was sent.
 */
export async function sendComposerRecipientMessage(input: {
  readonly sendKey: string;
  readonly message: ComposerRecipientMessage<ExperimentalWebComposerRecipient>;
  readonly originThreadId: ThreadId;
  readonly hasAttachmentsOrContext: boolean;
  readonly preparePayload?:
    | ((strippedText: string) => Promise<PreparedComposerRecipientSendPayload | null>)
    | undefined;
  readonly navigate: (options: NavigateOptions) => Promise<void>;
  readonly resolveMessages?: (() => Promise<Awaited<ReturnType<typeof getMessages>>>) | undefined;
  readonly addToast?: typeof toastManager.add | undefined;
}): Promise<boolean> {
  const m = await (input.resolveMessages ?? getMessages)();
  const addToast = input.addToast ?? ((toast) => toastManager.add(toast));
  if (sendingThreads.has(input.sendKey)) {
    addToast(
      stackedThreadToast({
        type: "info",
        title: m(msg("Sending previous message")),
        description: m(msg("Wait a moment for the earlier mention to finish sending.")),
      }),
    );
    return false;
  }
  const targetRecipients =
    "recipients" in input.message ? input.message.recipients : [input.message.recipient];
  const { text } = input.message;
  const mentionLabel = targetRecipients.map((recipient) => `@${recipient.name}`).join("、");
  if (!hasNonContextRecipientText(text) && !input.hasAttachmentsOrContext) {
    addToast(
      stackedThreadToast({
        type: "warning",
        title: m(msg`Write a message after ${{ mention: mentionLabel }}`),
      }),
    );
    return false;
  }
  sendingThreads.add(input.sendKey);
  let prepared: PreparedComposerRecipientSendPayload | null = null;
  let outcomes: ReadonlyArray<{
    readonly recipient: ExperimentalWebComposerRecipient;
    readonly result: PromiseSettledResult<{ readonly repliesHere: boolean }>;
  }> = [];
  try {
    prepared = input.preparePayload
      ? await input.preparePayload(text)
      : {
          originThreadId: input.originThreadId,
          text,
          attachments: [] as ReadonlyArray<ChatAttachment>,
          context: undefined,
          clearSubmittedDraft: () => undefined,
        };
    if (prepared === null) return false;
    const payload = prepared;
    outcomes = await Promise.all(
      targetRecipients.map(async (recipient) => {
        const result = await Promise.allSettled([
          recipient.send({
            text: payload.text,
            originThreadId: payload.originThreadId,
            messageId: newMessageId(),
            ...(payload.attachments.length > 0 ? { attachments: payload.attachments } : {}),
            ...(payload.context !== undefined ? { context: payload.context } : {}),
          }),
        ]);
        return { recipient, result: result[0]! };
      }),
    );
  } catch (error) {
    if (prepared?.onSendFailed) {
      try {
        await prepared.onSendFailed(error);
      } catch {
        // Keep the original dispatch error visible to the user.
      }
    }
    addToast(
      stackedThreadToast({
        type: "error",
        title: m(msg`Couldn't send to ${{ mention: mentionLabel }}`),
        description: errorToastDescription(error),
      }),
    );
    return false;
  } finally {
    sendingThreads.delete(input.sendKey);
  }

  const succeeded = outcomes.filter((entry) => entry.result.status === "fulfilled");
  const failed = outcomes.filter(
    (
      entry,
    ): entry is {
      readonly recipient: ExperimentalWebComposerRecipient;
      readonly result: PromiseRejectedResult;
    } => entry.result.status === "rejected",
  );

  if (succeeded.length === 0) {
    const firstError = failed[0]?.result.reason;
    if (prepared.onSendFailed) {
      try {
        await prepared.onSendFailed(firstError);
      } catch {
        // Keep the original dispatch error visible to the user.
      }
    }
    addToast(
      stackedThreadToast({
        type: "error",
        title: m(msg`Couldn't send to ${{ mention: mentionLabel }}`),
        description: errorToastDescription(firstError),
      }),
    );
    return false;
  }

  prepared.clearSubmittedDraft();

  if (failed.length > 0) {
    const failedNames = failed.map((entry) => `@${entry.recipient.name}`).join("、");
    addToast(
      stackedThreadToast({
        type: "error",
        title: m(msg`Couldn't send to ${{ mention: failedNames }}`),
        description: errorToastDescription(failed[0]!.result.reason),
      }),
    );
    return true;
  }

  // The chat shows Bot subagent cards directly in the timeline when every dispatch replies here.
  const remoteReplies = succeeded.filter(
    (entry) => entry.result.status === "fulfilled" && !entry.result.value.repliesHere,
  );
  if (remoteReplies.length === 0) return true;
  const firstRemote = remoteReplies[0]!.recipient;
  const remoteNames = remoteReplies.map((entry) => `@${entry.recipient.name}`).join("、");
  addToast(
    stackedThreadToast({
      type: "success",
      title: m(msg`Sent to ${{ mention: remoteNames }}`),
      description: m(msg("It answers in its own chat.")),
      ...(remoteReplies.length === 1
        ? {
            actionProps: {
              children: m(msg("Open chat")),
              onClick: () => firstRemote.open({ navigate: input.navigate }),
            },
          }
        : {}),
    }),
  );
  return true;
}

/**
 * Handles sending to a leading `@Bot` recipient from the composer. Returns true when the send was
 * intercepted (dispatched or refused with a toast), so the caller does not send to the main agent.
 * Mid-sentence `@Bot` mentions return false so the main agent receives and orchestrates them.
 */
export async function trySendComposerRecipient(input: {
  readonly sendContext: ReturnType<ChatComposerHandle["getSendContext"]> | null | undefined;
  readonly blocked: boolean;
  readonly prompt: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly hasAttachmentsOrContext?: boolean | undefined;
  readonly preparePayload?:
    | ((strippedText: string) => Promise<PreparedComposerRecipientSendPayload | null>)
    | undefined;
  readonly onDefaultClearDraft?: (() => void) | undefined;
  readonly navigate: (options: NavigateOptions) => Promise<void>;
  readonly recipientsOverride?: ReadonlyArray<ExperimentalWebComposerRecipient> | undefined;
  readonly resolveMessages?: (() => Promise<Awaited<ReturnType<typeof getMessages>>>) | undefined;
  readonly addToast?: typeof toastManager.add | undefined;
}): Promise<boolean> {
  if (!input.sendContext || input.blocked) return false;
  const message = parseComposerRecipientMessage(
    input.prompt,
    input.recipientsOverride ?? productComposerRecipients(input.environmentId, input.threadId),
  );
  if (message === null) return false;
  const sent = await sendComposerRecipientMessage({
    sendKey: `${input.environmentId}:${input.threadId}`,
    message,
    originThreadId: input.threadId,
    hasAttachmentsOrContext: input.hasAttachmentsOrContext ?? false,
    preparePayload: input.preparePayload,
    navigate: input.navigate,
    resolveMessages: input.resolveMessages,
    addToast: input.addToast,
  });
  if (sent && !input.preparePayload) {
    input.onDefaultClearDraft?.();
  }
  return true;
}
