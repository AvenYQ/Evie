import * as DateTime from "effect/DateTime";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import { describe, expect, it } from "vite-plus/test";
import { buildBotDialogueState } from "./botConversationMessages.ts";
import {
  formatBotVisitAckKey,
  resolveBotOverlaySeenTimestamp,
  resolveBotRunSeenTimestamp,
  shouldAcknowledgeBotVisit,
} from "./botTaskSeen.ts";

function makeTestBot(
  id: string,
  name: string,
  threadId: string,
  latestTaskRun?: Bot["latestTaskRun"],
): Bot {
  const agentId = TaskAgentId.make(id);
  const projectId = ProjectId.make("proj-bot-seen");
  return {
    agent: {
      id: agentId,
      projectId,
      name,
      enabled: true,
      startStatuses: ["To Do"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: name,
        instructions: "Ship verified code.",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
        },
      },
      createdAt: "2026-12-21T00:00:00.000Z",
      updatedAt: "2026-12-21T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make(threadId),
    projectId,
    allowedProjectIds: [projectId],
    appearance: {
      shape: "circle",
      color: "blue",
      accessory: "none",
      avatarEngine: "openbot-glass",
      avatarIcon: "shield",
      avatarColor: "#6366F1",
    },
    ...(latestTaskRun !== undefined ? { latestTaskRun } : {}),
  };
}

function makeDirectChatProjection(input: {
  readonly botThreadId: ThreadId;
  readonly initiatorThreadId: ThreadId;
  readonly mentionReplyAt: string;
  readonly mentionRunCompletedAt: string;
  readonly humanUnreadRunCompletedAt?: string | undefined;
}): OrchestrationV2ThreadProjection {
  const baseAt = DateTime.makeUnsafe("2026-12-21T06:00:00.000Z");
  const mentionPromptAt = DateTime.makeUnsafe("2026-12-21T06:05:00.000Z");
  const mentionReplyUtc = DateTime.makeUnsafe(input.mentionReplyAt);
  const mentionRunDoneUtc = DateTime.makeUnsafe(input.mentionRunCompletedAt);
  const providerInstanceId = ProviderInstanceId.make("codex");
  const mentionRunId = RunId.make("run-direct-mention");
  const mentionUserMsgId = MessageId.make("msg-mention-user");
  const mentionReplyMsgId = MessageId.make("msg-mention-reply");

  const runs: Array<OrchestrationV2ThreadProjection["runs"][number]> = [
    {
      id: mentionRunId,
      threadId: input.botThreadId,
      ordinal: 1,
      status: "completed",
      userMessageId: mentionUserMsgId,
      requestedAt: mentionPromptAt,
      startedAt: mentionPromptAt,
      completedAt: mentionRunDoneUtc,
      updatedAt: mentionRunDoneUtc,
    } as unknown as OrchestrationV2ThreadProjection["runs"][number],
  ];

  const messages: Array<OrchestrationV2ThreadProjection["messages"][number]> = [
    {
      id: mentionUserMsgId,
      threadId: input.botThreadId,
      runId: mentionRunId,
      nodeId: null,
      role: "user",
      text: "请帮我核对热修改动清单。",
      attachments: [],
      streaming: false,
      createdBy: "agent",
      creationSource: "web",
      senderThreadId: input.initiatorThreadId,
      createdAt: mentionPromptAt,
      updatedAt: mentionPromptAt,
    } as unknown as OrchestrationV2ThreadProjection["messages"][number],
    {
      id: mentionReplyMsgId,
      threadId: input.botThreadId,
      runId: mentionRunId,
      nodeId: null,
      role: "assistant",
      text: "热修改动清单已核对通过，共 0 处上游侵入。",
      attachments: [],
      streaming: false,
      createdBy: "agent",
      creationSource: "provider",
      createdAt: mentionReplyUtc,
      updatedAt: mentionReplyUtc,
    } as unknown as OrchestrationV2ThreadProjection["messages"][number],
  ];

  const turnItems: Array<OrchestrationV2ThreadProjection["turnItems"][number]> = [
    {
      id: TurnItemId.make("item-mention-user"),
      threadId: input.botThreadId,
      runId: mentionRunId,
      ordinal: 1,
      type: "user_message",
      messageId: mentionUserMsgId,
      text: "请帮我核对热修改动清单。",
      attachments: [],
      senderThreadId: input.initiatorThreadId,
      startedAt: mentionPromptAt,
      updatedAt: mentionPromptAt,
      completedAt: mentionPromptAt,
    } as unknown as OrchestrationV2ThreadProjection["turnItems"][number],
    {
      id: TurnItemId.make("item-mention-reply"),
      threadId: input.botThreadId,
      runId: mentionRunId,
      ordinal: 2,
      type: "assistant_message",
      messageId: mentionReplyMsgId,
      text: "热修改动清单已核对通过，共 0 处上游侵入。",
      streaming: false,
      startedAt: mentionReplyUtc,
      updatedAt: mentionReplyUtc,
      completedAt: mentionReplyUtc,
    } as unknown as OrchestrationV2ThreadProjection["turnItems"][number],
  ];

  if (input.humanUnreadRunCompletedAt !== undefined) {
    const humanRunId = RunId.make("run-human-private");
    const humanUserMsgId = MessageId.make("msg-human-user");
    const humanReplyMsgId = MessageId.make("msg-human-reply");
    const humanDoneUtc = DateTime.makeUnsafe(input.humanUnreadRunCompletedAt);
    runs.push({
      id: humanRunId,
      threadId: input.botThreadId,
      ordinal: 2,
      status: "completed",
      userMessageId: humanUserMsgId,
      requestedAt: humanDoneUtc,
      startedAt: humanDoneUtc,
      completedAt: humanDoneUtc,
      updatedAt: humanDoneUtc,
    } as unknown as OrchestrationV2ThreadProjection["runs"][number]);
    messages.push(
      {
        id: humanUserMsgId,
        threadId: input.botThreadId,
        runId: humanRunId,
        nodeId: null,
        role: "user",
        text: "老大私聊提问",
        attachments: [],
        streaming: false,
        createdBy: "user",
        creationSource: "web",
        createdAt: humanDoneUtc,
        updatedAt: humanDoneUtc,
      } as unknown as OrchestrationV2ThreadProjection["messages"][number],
      {
        id: humanReplyMsgId,
        threadId: input.botThreadId,
        runId: humanRunId,
        nodeId: null,
        role: "assistant",
        text: "给老大的私聊单独回复",
        attachments: [],
        streaming: false,
        createdBy: "agent",
        creationSource: "provider",
        createdAt: humanDoneUtc,
        updatedAt: humanDoneUtc,
      } as unknown as OrchestrationV2ThreadProjection["messages"][number],
    );
    turnItems.push(
      {
        id: TurnItemId.make("item-human-user"),
        threadId: input.botThreadId,
        runId: humanRunId,
        ordinal: 3,
        type: "user_message",
        messageId: humanUserMsgId,
        text: "老大私聊提问",
        attachments: [],
        startedAt: humanDoneUtc,
        updatedAt: humanDoneUtc,
        completedAt: humanDoneUtc,
      } as unknown as OrchestrationV2ThreadProjection["turnItems"][number],
      {
        id: TurnItemId.make("item-human-reply"),
        threadId: input.botThreadId,
        runId: humanRunId,
        ordinal: 4,
        type: "assistant_message",
        messageId: humanReplyMsgId,
        text: "给老大的私聊单独回复",
        streaming: false,
        startedAt: humanDoneUtc,
        updatedAt: humanDoneUtc,
        completedAt: humanDoneUtc,
      } as unknown as OrchestrationV2ThreadProjection["turnItems"][number],
    );
  }

  return {
    thread: {
      id: input.botThreadId,
      projectId: ProjectId.make("proj-bot-seen"),
      title: "Peer Bot",
      providerInstanceId,
      modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: {
        rootThreadId: input.botThreadId,
        parentThreadId: null,
        relationshipToParent: null,
      },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      createdAt: baseAt,
      updatedAt: mentionRunDoneUtc,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    runs,
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages,
    plans: [],
    turnItems,
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: [],
    updatedAt: mentionRunDoneUtc,
  };
}

describe("botTaskSeen pure helpers", () => {
  it("resolves terminal run timestamps for permanent Bot chats and ignores active or empty runs", () => {
    const completedAt = IsoDateTime.make("2026-12-21T07:30:00.000Z");
    for (const terminalStatus of ["completed", "failed", "blocked", "interrupted"]) {
      const bot = makeTestBot("bot:octo", "小章鱼", "bot-chat:octo", {
        threadId: ThreadId.make("task-run-1"),
        status: terminalStatus,
        completedAt,
      });
      expect(resolveBotRunSeenTimestamp(bot)).toBe(completedAt);
    }

    for (const activeStatus of ["running", "finalizing:summary"]) {
      const activeBot = makeTestBot("bot:octo", "小章鱼", "bot-chat:octo", {
        threadId: ThreadId.make("task-run-active"),
        status: activeStatus,
        completedAt,
      });
      expect(resolveBotRunSeenTimestamp(activeBot)).toBeNull();
    }

    expect(resolveBotRunSeenTimestamp(null)).toBeNull();
    expect(resolveBotRunSeenTimestamp(undefined)).toBeNull();
    expect(resolveBotRunSeenTimestamp(makeTestBot("bot:idle", "闲置", "bot-chat:idle"))).toBeNull();
    expect(
      resolveBotRunSeenTimestamp(
        makeTestBot("bot:no-ts", "无时间", "bot-chat:no-ts", {
          threadId: ThreadId.make("task-run-null"),
          status: "completed",
          completedAt: null,
        }),
      ),
    ).toBeNull();
    expect(
      resolveBotRunSeenTimestamp(
        makeTestBot("bot:bad-ts", "坏时间", "bot-chat:bad-ts", {
          threadId: ThreadId.make("task-run-invalid"),
          status: "completed",
          completedAt: "not-a-timestamp" as IsoDateTime,
        }),
      ),
    ).toBeNull();
  });

  it("matches terminal peer task runs in BotConversationOverlay while guarding historical cards, loading states, and incoming views", () => {
    const pm = makeTestBot("bot:whale", "项目经理·小鲸鱼", "bot-chat:whale");
    const runNewThread = ThreadId.make("task-agent-new");
    const runOldThread = ThreadId.make("task-agent-old");
    const completedAt = IsoDateTime.make("2026-12-21T08:15:00.000Z");
    const octo = makeTestBot("bot:octo", "八爪码农·小章鱼", "bot-chat:octo", {
      threadId: runNewThread,
      status: "completed",
      completedAt,
    });

    const settledDialogue = {
      messages: [
        {
          id: "m-1",
          role: "initiator" as const,
          speaker: { bot: pm, name: pm.agent.name, accentColor: "#38BDF8" },
          text: "请修复侧栏状态卡住。",
          timestampMs: Date.parse("2026-12-21T08:00:00.000Z"),
          streaming: false,
        },
        {
          id: "m-2",
          role: "responder" as const,
          speaker: { bot: octo, name: octo.agent.name, accentColor: "#6366F1" },
          text: "已修复并通过全套测试。",
          timestampMs: Date.parse("2026-12-21T08:14:59.000Z"),
          streaming: false,
        },
      ],
      isResponderWorking: false,
      closureStatus: "replied" as const,
      endedWithoutReply: null,
    };

    // Matching the latest task run clears it.
    expect(
      resolveBotOverlaySeenTimestamp({
        direction: "outgoing",
        targetThreadId: runNewThread,
        livePeerBot: octo,
        dialogue: settledDialogue,
      }),
    ).toBe(completedAt);

    // Opening a historical older task card MUST NOT clear a newer unread task run.
    expect(
      resolveBotOverlaySeenTimestamp({
        direction: "outgoing",
        targetThreadId: runOldThread,
        livePeerBot: octo,
        dialogue: settledDialogue,
      }),
    ).toBeNull();

    // Unloaded dialogue (`Loading conversation…`), incoming direction, or still-working responder returns null.
    expect(
      resolveBotOverlaySeenTimestamp({
        direction: "outgoing",
        targetThreadId: runNewThread,
        livePeerBot: octo,
        dialogue: null,
      }),
    ).toBeNull();
    expect(
      resolveBotOverlaySeenTimestamp({
        direction: "incoming",
        targetThreadId: runNewThread,
        livePeerBot: pm,
        dialogue: settledDialogue,
      }),
    ).toBeNull();
    expect(
      resolveBotOverlaySeenTimestamp({
        direction: "outgoing",
        targetThreadId: runNewThread,
        livePeerBot: octo,
        dialogue: { ...settledDialogue, isResponderWorking: true },
      }),
    ).toBeNull();
  });

  it("clears direct @Bot mention replies on peerBot.threadId without swallowing newer unrelated private-chat unread messages", () => {
    const whale = makeTestBot("bot:whale", "项目经理·小鲸鱼", "bot-chat:whale");
    const owl = makeTestBot("bot:owl", "鹰眼挑刺·猫头鹰", "bot-chat:owl");

    // Direct mention reply where assistant message completed 180ms before run.completedAt.
    const directOnlyProjection = makeDirectChatProjection({
      botThreadId: owl.threadId,
      initiatorThreadId: whale.threadId,
      mentionReplyAt: "2026-12-21T06:10:00.120Z",
      mentionRunCompletedAt: "2026-12-21T06:10:00.300Z",
    });
    const directDialogue = buildBotDialogueState(directOnlyProjection, {
      currentBot: whale,
      peerBot: owl,
      peerName: owl.agent.name,
      direction: "outgoing",
    });

    expect(
      resolveBotOverlaySeenTimestamp({
        direction: "outgoing",
        targetThreadId: owl.threadId,
        livePeerBot: owl,
        dialogue: directDialogue,
        projection: directOnlyProjection,
      }),
    ).toBe("2026-12-21T06:10:00.300Z");

    // If the user later had a private direct conversation in owl's main chat at 06:25 (excluded from the overlay),
    // opening the whale <-> owl overlay MUST NOT advance lastVisitedAt to 06:25.
    const withNewerPrivateTurn = makeDirectChatProjection({
      botThreadId: owl.threadId,
      initiatorThreadId: whale.threadId,
      mentionReplyAt: "2026-12-21T06:10:00.120Z",
      mentionRunCompletedAt: "2026-12-21T06:10:00.300Z",
      humanUnreadRunCompletedAt: "2026-12-21T06:25:00.000Z",
    });
    const filteredDialogue = buildBotDialogueState(withNewerPrivateTurn, {
      currentBot: whale,
      peerBot: owl,
      peerName: owl.agent.name,
      direction: "outgoing",
    });

    expect(
      resolveBotOverlaySeenTimestamp({
        direction: "outgoing",
        targetThreadId: owl.threadId,
        livePeerBot: owl,
        dialogue: filteredDialogue,
        projection: withNewerPrivateTurn,
      }),
    ).toBeNull();

    // Opening an older direct-message card on `owl.threadId` (06:10) MUST NOT swallow a newer
    // unrelated background task run (`task-agent-newer` at 06:30).
    const owlWithNewerTask = makeTestBot("bot:owl", "鹰眼挑刺·猫头鹰", "bot-chat:owl", {
      threadId: ThreadId.make("task-agent-newer"),
      status: "completed",
      completedAt: IsoDateTime.make("2026-12-21T06:30:00.000Z"),
    });
    expect(
      resolveBotOverlaySeenTimestamp({
        direction: "outgoing",
        targetThreadId: owlWithNewerTask.threadId,
        livePeerBot: owlWithNewerTask,
        dialogue: directDialogue,
        projection: directOnlyProjection,
      }),
    ).toBe("2026-12-21T06:10:00.300Z");
  });

  it("enforces visibility, watermark comparison, and once-per-mount key guard for mark-unread safety", () => {
    const envId = EnvironmentId.make("local");
    const botThreadId = ThreadId.make("bot-chat:octo");
    const run1At = "2026-12-21T08:10:00.000Z";
    const run2At = "2026-12-21T08:20:00.000Z";
    const key1 = formatBotVisitAckKey(envId, botThreadId, run1At);
    const key2 = formatBotVisitAckKey(envId, botThreadId, run2At);

    // Unseen (`lastVisitedAt < targetVisitedAt` or null) while visible -> true.
    expect(
      shouldAcknowledgeBotVisit({
        targetVisitedAt: run1At,
        lastVisitedAt: null,
        documentVisible: true,
        acknowledgedKey: null,
        currentKey: key1,
      }),
    ).toBe(true);
    expect(
      shouldAcknowledgeBotVisit({
        targetVisitedAt: run1At,
        lastVisitedAt: "2026-12-21T07:59:00.000Z",
        documentVisible: true,
        acknowledgedKey: null,
        currentKey: key1,
      }),
    ).toBe(true);

    // Hidden document -> false.
    expect(
      shouldAcknowledgeBotVisit({
        targetVisitedAt: run1At,
        lastVisitedAt: null,
        documentVisible: false,
        acknowledgedKey: null,
        currentKey: key1,
      }),
    ).toBe(false);

    // Already visited at or after target -> false.
    expect(
      shouldAcknowledgeBotVisit({
        targetVisitedAt: run1At,
        lastVisitedAt: run1At,
        documentVisible: true,
        acknowledgedKey: null,
        currentKey: key1,
      }),
    ).toBe(false);

    // Manual "Mark as unread" rewind within the same mount (`lastVisitedAt` rewound, `acknowledgedKey === currentKey`) -> false.
    expect(
      shouldAcknowledgeBotVisit({
        targetVisitedAt: run1At,
        lastVisitedAt: "2026-12-21T07:00:00.000Z",
        documentVisible: true,
        acknowledgedKey: key1,
        currentKey: key1,
      }),
    ).toBe(false);

    // A newer run finishes during the same mount (`key2 !== key1`) -> true!
    expect(
      shouldAcknowledgeBotVisit({
        targetVisitedAt: run2At,
        lastVisitedAt: run1At,
        documentVisible: true,
        acknowledgedKey: key1,
        currentKey: key2,
      }),
    ).toBe(true);
  });
});
