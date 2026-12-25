import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  ComposerContextId,
  type OrchestrationMessageContext,
} from "@t3tools/contracts/composerContext";
import { BOTS_RPC_METHODS, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const permissionState = vi.hoisted(() => ({
  allowedMethods: new Set<string>(),
  listenersByMethod: new Map<string, Set<() => void>>(),
}));

const clientMocks = vi.hoisted(() => ({
  delegate: vi.fn(),
  mention: vi.fn(),
  botsChanged: vi.fn(),
}));

vi.mock("../../../../apps/web/src/extensionApi.ts", () => ({
  readExperimentalFeatureRpcPermission: (_env: EnvironmentId, method: string) =>
    permissionState.allowedMethods.has(method),
  subscribeExperimentalFeatureRpcPermission: (
    _env: EnvironmentId,
    method: string,
    listener: () => void,
  ) => {
    let set = permissionState.listenersByMethod.get(method);
    if (!set) {
      set = new Set();
      permissionState.listenersByMethod.set(method, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  },
}));

vi.mock("../environmentApi.ts", () => ({
  readTasksWebAccess: () => ({ canReadAgents: true }),
  readTasksWebClient: () => ({
    bots: {
      delegate: clientMocks.delegate,
      mention: clientMocks.mention,
    },
  }),
  subscribeTasksWebAccess: () => () => undefined,
}));

const novaBot = {
  agent: {
    id: TaskAgentId.make("bot:nova"),
    name: "Nova",
    config: { role: "QA Reviewer" },
  },
  appearance: { engine: "openbot-glass", icon: "cloud", color: "blue" },
  threadId: ThreadId.make("thread-nova"),
};

vi.mock("./botData.tsx", () => ({
  botsChanged: clientMocks.botsChanged,
  readShownBots: () => [novaBot],
  subscribeBots: () => () => undefined,
}));

import { addressableBots, botComposerRecipients, subscribeBotRecipients } from "./botRecipients.ts";

const env = EnvironmentId.make("env-1");
const nova = { name: "Nova", threadId: ThreadId.make("thread-nova") };
const release = { name: "Release helper", threadId: ThreadId.make("thread-release") };

describe("bots a chat can address with @", () => {
  beforeEach(() => {
    permissionState.allowedMethods.clear();
    permissionState.listenersByMethod.clear();
    clientMocks.delegate.mockReset();
    clientMocks.mention.mockReset();
    clientMocks.botsChanged.mockReset();
  });

  it("offers every bot in an ordinary chat", () => {
    expect(addressableBots([nova, release], ThreadId.make("thread-chat"))).toEqual([nova, release]);
  });

  it("leaves out the bot whose chat it is, so its own name sends there once", () => {
    expect(addressableBots([nova, release], nova.threadId)).toEqual([release]);
  });

  it("gates recipients with delegate/mention permissions, exposes 3D avatar icon & role subtitle, and dispatches attachments via bots.delegate", async () => {
    const chatThread = ThreadId.make("thread-chat");
    expect(botComposerRecipients({ environmentId: env, threadId: chatThread })).toEqual([]);

    const onChange = vi.fn();
    const stop = subscribeBotRecipients(env, onChange);
    expect(onChange).not.toHaveBeenCalled();

    permissionState.allowedMethods.add(BOTS_RPC_METHODS.delegate);
    for (const listener of permissionState.listenersByMethod.get(BOTS_RPC_METHODS.delegate) ?? []) {
      listener();
    }
    expect(onChange).toHaveBeenCalledTimes(1);

    const recipients = botComposerRecipients({ environmentId: env, threadId: chatThread });
    const secondRead = botComposerRecipients({ environmentId: env, threadId: chatThread });
    expect(recipients.map((r) => r.id)).toEqual([novaBot.agent.id]);
    expect(recipients[0]?.agentId).toBe(novaBot.agent.id);
    expect(recipients[0]?.role).toBe("QA Reviewer");
    expect(recipients[0]?.description).toBe(
      "QA Reviewer · Start message to summon · mention to delegate",
    );
    expect(recipients[0]?.icon).toBeDefined();
    // Same botId + appearance reuses one stable 3D avatar component reference across renders.
    expect(recipients[0]?.icon).toBe(secondRead[0]?.icon);

    clientMocks.delegate.mockResolvedValueOnce({
      taskId: "node-1",
      childThreadId: ThreadId.make("child-1"),
    });
    const attachments: ReadonlyArray<ChatAttachment> = [
      {
        type: "image",
        id: "img_1",
        name: "deck.png",
        mimeType: "image/png",
        sizeBytes: 1024,
      },
    ];
    const context: OrchestrationMessageContext = {
      version: 1,
      records: [
        {
          version: 1,
          contextId: ComposerContextId.make("preview-annotation_1"),
          kind: "preview-annotation",
          label: "Slide 1",
          annotationId: "ann-1",
          pageUrl: "http://localhost:3000",
          pageTitle: "Slide 1",
          comment: "Check contrast",
          targetSummary: "1 element",
          styleChanges: [],
        },
      ],
    };
    const messageId = MessageId.make("msg-direct-1");
    const res = await recipients[0]!.send({
      text: "Review this slide",
      originThreadId: chatThread,
      messageId,
      attachments,
      context,
    });
    expect(res).toEqual({ repliesHere: true });
    expect(clientMocks.delegate).toHaveBeenCalledWith({
      agentId: novaBot.agent.id,
      originThreadId: chatThread,
      messageId,
      text: "Review this slide",
      attachments,
      context,
    });
    expect(clientMocks.botsChanged).toHaveBeenCalledTimes(1);

    stop();
    expect(permissionState.listenersByMethod.get(BOTS_RPC_METHODS.delegate)?.size ?? 0).toBe(0);
  });

  it("falls back to plain-text bots.mention on older servers without delegate permission and rejects attachments cleanly", async () => {
    const chatThread = ThreadId.make("thread-chat");
    permissionState.allowedMethods.add(BOTS_RPC_METHODS.mention);
    clientMocks.mention.mockResolvedValueOnce({ repliesHere: true });

    const [recipient] = botComposerRecipients({ environmentId: env, threadId: chatThread });
    expect(recipient).toBeDefined();

    const messageId = MessageId.make("msg-legacy-1");
    await expect(
      recipient!.send({
        text: "Quick text ping",
        originThreadId: chatThread,
        messageId,
      }),
    ).resolves.toEqual({ repliesHere: true });
    expect(clientMocks.mention).toHaveBeenCalledWith({
      agentId: novaBot.agent.id,
      threadId: chatThread,
      messageId,
      text: "Quick text ping",
    });

    await expect(
      recipient!.send({
        text: "With file",
        originThreadId: chatThread,
        messageId,
        attachments: [
          {
            type: "file",
            id: "file_1",
            name: "spec.pdf",
            mimeType: "application/pdf",
            sizeBytes: 512,
          },
        ],
      }),
    ).rejects.toThrow("predates Bot subagents");
  });
});
