import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  ComposerContextId,
  type OrchestrationMessageContext,
} from "@t3tools/contracts/composerContext";
import {
  OrchestrationV2ThreadLaunchError,
  type OrchestrationV2ThreadLaunchResult,
  type OrchestrationV2TurnItem,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Exit from "effect/Exit";
import { mSource } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import { deriveMessagesTimelineRows } from "../components/chat/MessagesTimeline.logic";
import { DraftId, type DraftSessionState } from "../composerDraftStore";
import type { ExperimentalWebComposerRecipient } from "../product/WebFeature";
import {
  bootstrapComposerRecipientDraftThread,
  type ComposerRecipientThreadLaunchCall,
  prepareInlineProductRecipientMentions,
  trySendComposerRecipient,
} from "./composerRecipients";
import { composerRecipientMention } from "./composerRecipients.logic";

const envId = EnvironmentId.make("env-local");
const threadId = ThreadId.make("thread-project-1");

function makeSendContext(prompt: string): ReturnType<ChatComposerHandle["getSendContext"]> {
  return { prompt } as unknown as ReturnType<ChatComposerHandle["getSendContext"]>;
}

function makeOwlRecipient() {
  const send = vi.fn(async () => ({ repliesHere: true }));
  const open = vi.fn();
  const recipient: ExperimentalWebComposerRecipient = {
    id: "feature:evie.tasks.web:bot:owl",
    agentId: "bot:owl",
    name: "鹰眼挑刺·猫头鹰",
    role: "测试专家",
    description: "测试专家 · Start message to summon · mention to delegate",
    send,
    open,
  };
  return { recipient, send, open };
}

describe("trySendComposerRecipient (attachments, preview annotations, and 1A routing)", () => {
  it("allows images, files, and preview annotations on leading @Bot and clears draft on success", async () => {
    const { recipient, send } = makeOwlRecipient();
    const toastCalls: Array<{ type?: string; title?: unknown }> = [];
    const clearSubmittedDraft = vi.fn();
    const attachments: ReadonlyArray<ChatAttachment> = [
      {
        type: "image",
        id: "att_slide_3",
        name: "slide-3.png",
        mimeType: "image/png",
        sizeBytes: 2048,
      },
    ];
    const context: OrchestrationMessageContext = {
      version: 1,
      records: [
        {
          version: 1,
          contextId: ComposerContextId.make("preview-annotation_ann-1"),
          kind: "preview-annotation",
          label: "Slide 3",
          annotationId: "ann-1",
          pageUrl: "http://localhost:5173/deck",
          pageTitle: "Slide 3",
          comment: "标题字距偏挤",
          targetSummary: "1 selected element",
          styleChanges: [],
        },
      ],
    };

    const prompt = `@"feature:evie.tasks.web:bot:owl" 帮我审一下这版 PPT 排版 [Slide 3](t3-context://v1/preview-annotation/preview-annotation_ann-1)`;
    const intercepted = await trySendComposerRecipient({
      sendContext: makeSendContext(prompt),
      blocked: false,
      prompt,
      environmentId: envId,
      threadId,
      hasAttachmentsOrContext: true,
      recipientsOverride: [recipient],
      resolveMessages: async () => mSource,
      addToast: ((toast: { type?: string; title?: unknown }) => {
        toastCalls.push(toast);
        return "toast-1";
      }) as never,
      preparePayload: async (strippedText) => ({
        originThreadId: threadId,
        text: strippedText,
        attachments,
        context,
        clearSubmittedDraft,
      }),
      navigate: vi.fn(),
    });

    expect(intercepted).toBe(true);
    expect(toastCalls).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        originThreadId: threadId,
        text: "帮我审一下这版 PPT 排版 [Slide 3](t3-context://v1/preview-annotation/preview-annotation_ann-1)",
        attachments,
        context,
      }),
    );
    expect(clearSubmittedDraft).toHaveBeenCalledTimes(1);
  });

  it("allows an attachment-only leading @Bot dispatch without requiring extra prose", async () => {
    const { recipient, send } = makeOwlRecipient();
    const clearSubmittedDraft = vi.fn();
    const prompt = `@"feature:evie.tasks.web:bot:owl" [Slide 3](t3-context://v1/preview-annotation/preview-annotation_ann-1)`;

    const intercepted = await trySendComposerRecipient({
      sendContext: makeSendContext(prompt),
      blocked: false,
      prompt,
      environmentId: envId,
      threadId,
      hasAttachmentsOrContext: true,
      recipientsOverride: [recipient],
      resolveMessages: async () => mSource,
      addToast: (() => "toast-1") as never,
      preparePayload: async (strippedText) => ({
        originThreadId: threadId,
        text: strippedText,
        attachments: [],
        context: {
          version: 1,
          records: [
            {
              version: 1,
              contextId: ComposerContextId.make("preview-annotation_ann-1"),
              kind: "preview-annotation",
              label: "Slide 3",
              annotationId: "ann-1",
              pageUrl: "http://localhost:5173/deck",
              pageTitle: "Slide 3",
              comment: "检查对齐",
              targetSummary: "1 region",
              styleChanges: [],
            },
          ],
        },
        clearSubmittedDraft,
      }),
      navigate: vi.fn(),
    });

    expect(intercepted).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(clearSubmittedDraft).toHaveBeenCalledTimes(1);
  });

  it("keeps the draft and attachments intact when direct dispatch fails or has neither text nor attachments", async () => {
    const { recipient, send } = makeOwlRecipient();
    const toastCalls: Array<{ type?: string; title?: unknown }> = [];
    const addToast = ((toast: { type?: string; title?: unknown }) => {
      toastCalls.push(toast);
      return "toast-1";
    }) as never;
    const clearSubmittedDraft = vi.fn();

    const emptyIntercepted = await trySendComposerRecipient({
      sendContext: makeSendContext("@鹰眼挑刺·猫头鹰"),
      blocked: false,
      prompt: "@鹰眼挑刺·猫头鹰",
      environmentId: envId,
      threadId,
      hasAttachmentsOrContext: false,
      recipientsOverride: [recipient],
      resolveMessages: async () => mSource,
      addToast,
      preparePayload: async (text) => ({
        originThreadId: threadId,
        text,
        attachments: [],
        context: undefined,
        clearSubmittedDraft,
      }),
      navigate: vi.fn(),
    });
    expect(emptyIntercepted).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(clearSubmittedDraft).not.toHaveBeenCalled();
    expect(toastCalls).toHaveLength(1);

    send.mockRejectedValueOnce(new Error("Workspace unavailable"));
    const failedIntercepted = await trySendComposerRecipient({
      sendContext: makeSendContext("@鹰眼挑刺·猫头鹰 审一下"),
      blocked: false,
      prompt: "@鹰眼挑刺·猫头鹰 审一下",
      environmentId: envId,
      threadId,
      hasAttachmentsOrContext: false,
      recipientsOverride: [recipient],
      resolveMessages: async () => mSource,
      addToast,
      preparePayload: async (text) => ({
        originThreadId: threadId,
        text,
        attachments: [],
        context: undefined,
        clearSubmittedDraft,
      }),
      navigate: vi.fn(),
    });
    expect(failedIntercepted).toBe(true);
    expect(clearSubmittedDraft).not.toHaveBeenCalled();
    expect(toastCalls.at(-1)?.type).toBe("error");
  });

  it("dispatches to multiple leading @Bots in parallel and handles partial failures without losing successful sends", async () => {
    const owl = makeOwlRecipient();
    const catSend = vi.fn(async () => ({ repliesHere: true }));
    const cat: ExperimentalWebComposerRecipient = {
      id: "feature:evie.tasks.web:bot:cat",
      agentId: "bot:cat",
      name: "小猫咪",
      role: "视觉审校",
      description: "视觉审校",
      send: catSend,
      open: vi.fn(),
    };
    const clearSubmittedDraft = vi.fn();
    const toastCalls: Array<{ type?: string; title?: unknown }> = [];
    const addToast = ((toast: { type?: string; title?: unknown }) => {
      toastCalls.push(toast);
      return "toast-multi";
    }) as never;

    const prompt = "@小猫咪 @鹰眼挑刺·猫头鹰 帮我看下这版开头";
    const intercepted = await trySendComposerRecipient({
      sendContext: makeSendContext(prompt),
      blocked: false,
      prompt,
      environmentId: envId,
      threadId,
      hasAttachmentsOrContext: false,
      recipientsOverride: [cat, owl.recipient],
      resolveMessages: async () => mSource,
      addToast,
      preparePayload: async (strippedText) => ({
        originThreadId: threadId,
        text: strippedText,
        attachments: [],
        context: undefined,
        clearSubmittedDraft,
      }),
      navigate: vi.fn(),
    });

    expect(intercepted).toBe(true);
    expect(toastCalls).toEqual([]);
    expect(catSend).toHaveBeenCalledTimes(1);
    expect(owl.send).toHaveBeenCalledTimes(1);
    expect(catSend).toHaveBeenCalledWith(
      expect.objectContaining({ originThreadId: threadId, text: "帮我看下这版开头" }),
    );
    expect(owl.send).toHaveBeenCalledWith(
      expect.objectContaining({ originThreadId: threadId, text: "帮我看下这版开头" }),
    );
    // Distinct messageIds are issued to each parallel recipient.
    const catMsgId = (catSend.mock.calls[0] as unknown as [{ messageId: string }])[0].messageId;
    const owlMsgId = (owl.send.mock.calls[0] as unknown as [{ messageId: string }])[0].messageId;
    expect(catMsgId).not.toBe(owlMsgId);
    expect(clearSubmittedDraft).toHaveBeenCalledTimes(1);

    // Partial failure: 1 succeeds, 1 fails -> draft is cleared (no duplicate resend) and error toast names the failed bot.
    clearSubmittedDraft.mockClear();
    owl.send.mockRejectedValueOnce(new Error("Bot offline"));
    const partialIntercepted = await trySendComposerRecipient({
      sendContext: makeSendContext(prompt),
      blocked: false,
      prompt,
      environmentId: envId,
      threadId,
      hasAttachmentsOrContext: false,
      recipientsOverride: [cat, owl.recipient],
      resolveMessages: async () => mSource,
      addToast,
      preparePayload: async (strippedText) => ({
        originThreadId: threadId,
        text: strippedText,
        attachments: [],
        context: undefined,
        clearSubmittedDraft,
      }),
      navigate: vi.fn(),
    });
    expect(partialIntercepted).toBe(true);
    expect(clearSubmittedDraft).toHaveBeenCalledTimes(1);
    expect(toastCalls.at(-1)?.type).toBe("error");
  });

  it("does NOT intercept mid-sentence @Bot mentions and produces clean bot_delegate metadata", async () => {
    const { recipient, send } = makeOwlRecipient();
    const chipToken = composerRecipientMention(recipient.id);
    const prompt = `把第 3-5 页改完后，叫 ${chipToken}复审一轮`;

    const intercepted = await trySendComposerRecipient({
      sendContext: makeSendContext(prompt),
      blocked: false,
      prompt,
      environmentId: envId,
      threadId,
      hasAttachmentsOrContext: false,
      recipientsOverride: [recipient],
      resolveMessages: async () => mSource,
      navigate: vi.fn(),
    });

    expect(intercepted).toBe(false);
    expect(send).not.toHaveBeenCalled();

    const inline = prepareInlineProductRecipientMentions({
      environmentId: envId,
      threadId,
      prompt,
      recipientsOverride: [recipient],
    });
    expect(inline.contextRecords).toHaveLength(1);
    expect(inline.contextRecords[0]?.payload).toMatchObject({
      agentId: "bot:owl",
      name: "鹰眼挑刺·猫头鹰",
      role: "测试专家",
      tool: "bot_delegate",
    });
  });

  it("prepares an isolated worktree (never falling back to worktreePath: null) and forwards group/createdAt when dispatching leading @Bot from a New worktree draft", async () => {
    const { recipient, send } = makeOwlRecipient();
    const draftId = DraftId.make("draft-worktree-1");
    const draftThreadId = ThreadId.make("thread-draft-worktree-1");
    const projectId = ProjectId.make("project-evie-1");
    const group: ThreadGroup = { id: "grp-ppt", name: "PPT 专项" } as unknown as ThreadGroup;
    const createdAt = "2026-12-21T06:00:00.000Z";
    const draftThread = {
      threadId: draftThreadId,
      environmentId: envId,
      projectId,
      createdAt,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      envMode: "worktree",
      promotedTo: null,
      group,
    } as unknown as DraftSessionState;
    const attachment: ChatAttachment = {
      type: "image",
      id: "att-worktree-img",
      name: "layout.png",
      mimeType: "image/png",
      sizeBytes: 4096,
    };

    const setThreadError = vi.fn();
    const launchCalls: ComposerRecipientThreadLaunchCall[] = [];
    const launchThread = vi.fn(async (call: ComposerRecipientThreadLaunchCall) => {
      launchCalls.push(call);
      return {
        _tag: "Success" as const,
        value: {
          threadId: call.input.threadId ?? draftThreadId,
          resumed: false,
          projection: {} as OrchestrationV2ThreadLaunchResult["projection"],
        },
      };
    });
    const markPromoted = vi.fn();
    const finalizePromoted = vi.fn();
    const clearSubmittedDraft = vi.fn();

    // 1) Missing base branch in New worktree mode refuses to send and NEVER degrades to root checkout.
    const missingBasePrompt = `@"feature:evie.tasks.web:bot:owl" 帮我在独立 worktree 里改排版`;
    const blockedByMissingBase = await trySendComposerRecipient({
      sendContext: makeSendContext(missingBasePrompt),
      blocked: false,
      prompt: missingBasePrompt,
      environmentId: envId,
      threadId: draftThreadId,
      hasAttachmentsOrContext: true,
      recipientsOverride: [recipient],
      resolveMessages: async () => mSource,
      addToast: (() => "toast-1") as never,
      preparePayload: async (strippedText) => {
        const outcome = await bootstrapComposerRecipientDraftThread(
          {
            environmentId: envId,
            threadId: draftThreadId,
            isLocalDraftThread: true,
            isServerThread: false,
            activeMessageCount: 0,
            sendQueuesBehindSetup: false,
            draftId,
            draftThread,
            project: { id: projectId, title: "Evie", workspaceRoot: "/repo/evie" },
            isScratchProject: false,
            knownIsGitRepo: true,
            worktreeLaunchWithoutBaseRef: false,
            sendEnvMode: "worktree",
            activeThreadBranch: null,
            worktreePath: null,
            startFromOrigin: true,
            worktreeRepositories: [{ path: "/repo/evie" }],
            messageText: strippedText,
            title: "改排版",
            modelSelection: {
              instanceId: ProviderInstanceId.make("codex-main"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            createdAt,
            group,
          },
          {
            m: mSource,
            setThreadError,
            hasDraftChanged: () => false,
            refreshLocalStatus: async () => ({ _tag: "Success", value: { isRepo: true } }),
            approveWorktreeLayout: async () => ({ status: "proceed" }),
            prepareAttachments: async () => [attachment],
            launchThread,
            markPromotedDraftThread: markPromoted,
            finalizePromotedDraftThread: finalizePromoted,
          },
        );
        if (outcome.status === "aborted") return null;
        return {
          originThreadId: draftThreadId,
          text: strippedText,
          attachments: outcome.attachments,
          context: undefined,
          clearSubmittedDraft,
        };
      },
      navigate: vi.fn(),
    });

    expect(blockedByMissingBase).toBe(true);
    expect(setThreadError).toHaveBeenCalledWith(
      draftThreadId,
      expect.stringContaining("New worktree"),
    );
    expect(launchThread).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(clearSubmittedDraft).not.toHaveBeenCalled();

    // 2) With base branch selected (`main`), prepares a real worktree launch with group/createdAt and promotes cleanly.
    const approvedLayout = vi.fn(async () => ({ status: "proceed" as const }));
    const beginWorktreeSetup = vi.fn();
    const sentInWorktree = await trySendComposerRecipient({
      sendContext: makeSendContext(missingBasePrompt),
      blocked: false,
      prompt: missingBasePrompt,
      environmentId: envId,
      threadId: draftThreadId,
      hasAttachmentsOrContext: true,
      recipientsOverride: [recipient],
      resolveMessages: async () => mSource,
      addToast: (() => "toast-1") as never,
      preparePayload: async (strippedText) => {
        const outcome = await bootstrapComposerRecipientDraftThread(
          {
            environmentId: envId,
            threadId: draftThreadId,
            isLocalDraftThread: true,
            isServerThread: false,
            activeMessageCount: 0,
            sendQueuesBehindSetup: false,
            draftId,
            draftThread: { ...draftThread, branch: "main" } as DraftSessionState,
            project: { id: projectId, title: "Evie", workspaceRoot: "/repo/evie" },
            isScratchProject: false,
            knownIsGitRepo: true,
            worktreeLaunchWithoutBaseRef: false,
            sendEnvMode: "worktree",
            activeThreadBranch: "main",
            worktreePath: null,
            startFromOrigin: true,
            worktreeRepositories: [{ path: "/repo/evie" }],
            messageText: strippedText,
            title: "改排版",
            modelSelection: {
              instanceId: ProviderInstanceId.make("codex-main"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            createdAt,
            group,
          },
          {
            m: mSource,
            setThreadError,
            hasDraftChanged: () => false,
            refreshLocalStatus: async () => ({ _tag: "Success", value: { isRepo: true } }),
            approveWorktreeLayout: approvedLayout,
            beginWorktreeSetup,
            prepareAttachments: async () => [attachment],
            launchThread,
            markPromotedDraftThread: markPromoted,
            finalizePromotedDraftThread: finalizePromoted,
            allocateCommandId: () => CommandId.make("cmd-worktree-bot-1"),
          },
        );
        if (outcome.status === "aborted") return null;
        return {
          originThreadId: draftThreadId,
          text: strippedText,
          attachments: outcome.attachments,
          context: undefined,
          onSendFailed: () => outcome.rollbackOnSendFailure(),
          clearSubmittedDraft: () => {
            clearSubmittedDraft();
            outcome.finalizeDraftPromotion();
          },
        };
      },
      navigate: vi.fn(),
    });

    expect(sentInWorktree).toBe(true);
    expect(approvedLayout).toHaveBeenCalledTimes(1);
    expect(beginWorktreeSetup).toHaveBeenCalledWith(
      { environmentId: envId, threadId: draftThreadId },
      false,
    );
    expect(launchCalls).toHaveLength(1);
    expect(launchCalls[0]).toMatchObject({
      environmentId: envId,
      createdAt,
      input: {
        threadId: draftThreadId,
        projectId,
        group,
        workspaceStrategy: {
          type: "worktree",
          baseRef: "main",
          startFromOrigin: true,
          repositories: [{ path: "/repo/evie" }],
        },
      },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        originThreadId: draftThreadId,
        attachments: [attachment],
      }),
    );
    expect(clearSubmittedDraft).toHaveBeenCalledTimes(1);
    expect(finalizePromoted).toHaveBeenCalledWith(scopeThreadRef(envId, draftThreadId));
  });

  it("cleanly restores draft state, attachments, and rotates threadId when worktree launch or @Bot dispatch fails, allowing immediate retry", async () => {
    const { recipient, send } = makeOwlRecipient();
    const draftId = DraftId.make("draft-retry-1");
    let currentDraftThreadId = ThreadId.make("thread-taken-1");
    const projectId = ProjectId.make("project-evie-1");
    const attachment: ChatAttachment = {
      type: "image",
      id: "att-keep-on-fail",
      name: "keep-me.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    };
    let draftSession = {
      threadId: currentDraftThreadId,
      environmentId: envId,
      projectId,
      createdAt: "2026-12-21T06:10:00.000Z",
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "main",
      worktreePath: null,
      envMode: "worktree",
      promotedTo: null,
    } as unknown as DraftSessionState;

    const restoredCalls: Array<{ draftId: DraftId; nextThreadId: ThreadId }> = [];
    const clearedBackgroundRefs: Array<ReturnType<typeof scopeThreadRef>> = [];
    const deletedUnusedThreads: ThreadId[] = [];
    const clearSubmittedDraft = vi.fn();
    let nextIdCounter = 1;
    const allocateThreadId = () => ThreadId.make(`thread-rotated-${nextIdCounter++}`);

    const takenError = new OrchestrationV2ThreadLaunchError({
      commandId: CommandId.make("cmd-taken-1"),
      projectId,
      message: "Thread id already exists",
      threadIdTaken: true,
    });
    const launchThread = vi
      .fn()
      .mockResolvedValueOnce(Exit.fail(takenError))
      .mockResolvedValue(
        Exit.succeed({
          threadId: currentDraftThreadId,
          resumed: false,
          projection: {} as OrchestrationV2ThreadLaunchResult["projection"],
        }),
      );

    const runSendAttempt = () => {
      const prompt = `@"feature:evie.tasks.web:bot:owl" 修复这个布局瑕疵`;
      return trySendComposerRecipient({
        sendContext: makeSendContext(prompt),
        blocked: false,
        prompt,
        environmentId: envId,
        threadId: currentDraftThreadId,
        hasAttachmentsOrContext: true,
        recipientsOverride: [recipient],
        resolveMessages: async () => mSource,
        addToast: (() => "toast-err") as never,
        preparePayload: async (strippedText) => {
          const threadIdAtAttempt = currentDraftThreadId;
          const outcome = await bootstrapComposerRecipientDraftThread(
            {
              environmentId: envId,
              threadId: threadIdAtAttempt,
              isLocalDraftThread: true,
              isServerThread: false,
              activeMessageCount: 0,
              sendQueuesBehindSetup: false,
              draftId,
              draftThread: draftSession,
              project: { id: projectId, title: "Evie", workspaceRoot: "/repo/evie" },
              isScratchProject: false,
              knownIsGitRepo: true,
              worktreeLaunchWithoutBaseRef: false,
              sendEnvMode: "worktree",
              activeThreadBranch: "main",
              worktreePath: null,
              startFromOrigin: false,
              worktreeRepositories: undefined,
              messageText: strippedText,
              title: "修复布局瑕疵",
              modelSelection: {
                instanceId: ProviderInstanceId.make("codex-main"),
                model: "gpt-5.4",
              },
              runtimeMode: "full-access",
              interactionMode: "default",
              createdAt: draftSession.createdAt,
            },
            {
              m: mSource,
              setThreadError: vi.fn(),
              hasDraftChanged: () => false,
              refreshLocalStatus: async () => ({ _tag: "Success", value: { isRepo: true } }),
              approveWorktreeLayout: async () => ({ status: "proceed" }),
              prepareAttachments: async () => [attachment],
              launchThread,
              deleteUnusedThread: async (unusedId) => {
                deletedUnusedThreads.push(unusedId);
              },
              markPromotedDraftThread: (ref) => {
                draftSession = { ...draftSession, promotedTo: ref } as DraftSessionState;
              },
              restoreFailedDraft: (id, _prev, rotatedThreadId) => {
                restoredCalls.push({ draftId: id, nextThreadId: rotatedThreadId });
                currentDraftThreadId = rotatedThreadId;
                draftSession = {
                  ...draftSession,
                  threadId: rotatedThreadId,
                  promotedTo: null,
                } as DraftSessionState;
              },
              clearBackgroundDraftSubmission: (ref) => {
                clearedBackgroundRefs.push(ref);
              },
              finalizePromotedDraftThread: () => undefined,
              allocateThreadId,
            },
          );
          if (outcome.status === "aborted") return null;
          return {
            originThreadId: threadIdAtAttempt,
            text: strippedText,
            attachments: outcome.attachments,
            context: undefined,
            onSendFailed: () => outcome.rollbackOnSendFailure(),
            clearSubmittedDraft,
          };
        },
        navigate: vi.fn(),
      });
    };

    // Attempt 1: launchThread fails with taken threadId -> rotates threadId via wasLaunchThreadIdTaken and keeps draft/attachments!
    await runSendAttempt();
    expect(clearSubmittedDraft).not.toHaveBeenCalled();
    expect(draftSession.promotedTo).toBeNull();
    expect(currentDraftThreadId).toBe("thread-rotated-1");
    expect(restoredCalls).toEqual([{ draftId, nextThreadId: ThreadId.make("thread-rotated-1") }]);
    expect(clearedBackgroundRefs).toHaveLength(1);

    // Attempt 2: launchThread succeeds, then recipient.send fails -> restores draft with fresh threadId & deletes unused server thread!
    send.mockRejectedValueOnce(new Error("Worktree checkout failed"));
    await runSendAttempt();
    expect(clearSubmittedDraft).not.toHaveBeenCalled();
    expect(draftSession.promotedTo).toBeNull();
    expect(currentDraftThreadId).toBe("thread-rotated-2");
    expect(deletedUnusedThreads).toEqual([ThreadId.make("thread-rotated-1")]);

    // Attempt 3: Retry succeeds cleanly with preserved draft and attachment!
    await runSendAttempt();
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        originThreadId: ThreadId.make("thread-rotated-2"),
        attachments: [attachment],
      }),
    );
    expect(clearSubmittedDraft).toHaveBeenCalledTimes(1);
  });
});

describe("timeline persistence for user_direct Bot subagents (runId === null)", () => {
  it("keeps settled user_direct Bot subagent cards visible in the timeline without folding them away", () => {
    const run1 = RunId.make("run-main-1");
    const subagentTurnItem: Extract<OrchestrationV2TurnItem, { type: "subagent" }> = {
      id: TurnItemId.make("item-bot-direct-1"),
      threadId,
      runId: null,
      nodeId: NodeId.make("node-bot-direct-1"),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 10,
      status: "completed",
      title: "鹰眼挑刺·猫头鹰: 审一下 PPT 排版",
      startedAt: DateTime.makeUnsafe("2026-12-21T05:01:00.000Z"),
      updatedAt: DateTime.makeUnsafe("2026-12-21T05:01:12.000Z"),
      completedAt: DateTime.makeUnsafe("2026-12-21T05:01:12.000Z"),
      type: "subagent",
      subagentId: NodeId.make("node-bot-direct-1"),
      origin: "app_owned",
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: ProviderInstanceId.make("codex-main"),
      childThreadId: ThreadId.make("child-bot-direct-1"),
      bot: {
        agentId: "bot:owl",
        name: "鹰眼挑刺·猫头鹰",
      },
      prompt: "审一下 PPT 排版",
      result: "第 3 页字号偏小，建议调到 20pt。",
    };

    const rows = deriveMessagesTimelineRows({
      timelineEntries: [
        {
          id: "msg-user-1",
          kind: "message",
          createdAt: "2026-12-21T05:00:00.000Z",
          historyOrdinal: 1,
          message: {
            id: MessageId.make("msg-user-1"),
            role: "user",
            text: "先生成初稿",
            runId: run1,
            createdAt: "2026-12-21T05:00:00.000Z",
            updatedAt: "2026-12-21T05:00:00.000Z",
            streaming: false,
          },
        },
        {
          id: "work-1",
          kind: "work",
          createdAt: "2026-12-21T05:00:02.000Z",
          historyOrdinal: 2,
          entry: {
            id: "work-1",
            createdAt: "2026-12-21T05:00:02.000Z",
            label: "Edited deck.tsx",
            tone: "tool",
            runId: run1,
            itemType: "file_change",
          },
        },
        {
          id: "msg-assistant-1",
          kind: "message",
          createdAt: "2026-12-21T05:00:10.000Z",
          historyOrdinal: 3,
          message: {
            id: MessageId.make("msg-assistant-1"),
            role: "assistant",
            text: "初稿已生成。",
            runId: run1,
            createdAt: "2026-12-21T05:00:10.000Z",
            updatedAt: "2026-12-21T05:00:10.000Z",
            streaming: false,
          },
        },
        {
          id: "event-bot-direct-1",
          kind: "event",
          createdAt: "2026-12-21T05:01:00.000Z",
          historyOrdinal: 4,
          projectedItem: {
            position: 4,
            sourceThreadId: threadId,
            sourceItemId: subagentTurnItem.id,
            visibility: "local",
            item: subagentTurnItem,
          },
        },
      ],
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      latestRun: {
        runId: run1,
        status: "completed",
        startedAt: "2026-12-21T05:00:00.000Z",
        completedAt: "2026-12-21T05:00:10.000Z",
      },
    });

    const botCardRow = rows.find(
      (row) =>
        row.kind === "event" &&
        row.projectedItem.item.type === "subagent" &&
        row.projectedItem.item.subagentId === subagentTurnItem.subagentId,
    );
    expect(botCardRow).toBeDefined();

    // Non-Bot upstream subagents (`bot === undefined`) keep upstream folding behavior via `runlessKey`.
    const upstreamNonBotSubagent: Extract<OrchestrationV2TurnItem, { type: "subagent" }> = {
      ...subagentTurnItem,
      id: TurnItemId.make("item-upstream-sub-1"),
      subagentId: NodeId.make("node-upstream-sub-1"),
      bot: undefined,
    };
    const upstreamRows = deriveMessagesTimelineRows({
      timelineEntries: [
        {
          id: "msg-user-upstream",
          kind: "message",
          createdAt: "2026-12-21T05:00:00.000Z",
          historyOrdinal: 1,
          message: {
            id: MessageId.make("msg-user-upstream"),
            role: "user",
            text: "Run native subagent",
            runId: null,
            createdAt: "2026-12-21T05:00:00.000Z",
            updatedAt: "2026-12-21T05:00:00.000Z",
            streaming: false,
          },
        },
        {
          id: "event-upstream-sub-1",
          kind: "event",
          createdAt: "2026-12-21T05:00:03.000Z",
          historyOrdinal: 2,
          projectedItem: {
            position: 2,
            sourceThreadId: threadId,
            sourceItemId: upstreamNonBotSubagent.id,
            visibility: "local",
            item: upstreamNonBotSubagent,
          },
        },
        {
          id: "msg-assistant-upstream",
          kind: "message",
          createdAt: "2026-12-21T05:00:08.000Z",
          historyOrdinal: 3,
          message: {
            id: MessageId.make("msg-assistant-upstream"),
            role: "assistant",
            text: "Native subagent finished.",
            runId: null,
            createdAt: "2026-12-21T05:00:08.000Z",
            updatedAt: "2026-12-21T05:00:08.000Z",
            streaming: false,
          },
        },
      ],
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      latestRun: null,
    });
    const standaloneUpstreamCard = upstreamRows.find(
      (row) =>
        row.kind === "event" &&
        row.projectedItem.item.type === "subagent" &&
        row.projectedItem.item.subagentId === upstreamNonBotSubagent.subagentId,
    );
    expect(standaloneUpstreamCard).toBeUndefined();
  });
});
