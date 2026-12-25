import {
  MessageId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveMessagesTimelineRows } from "../components/chat/MessagesTimeline.logic";
import type { TimelineEntry } from "../session-logic";

const penguinThreadId = ThreadId.make("thread:bot-penguin");
const whaleThreadId = ThreadId.make("thread:bot-whale");
const runBot1 = RunId.make("run:bot-1");
const runBot2 = RunId.make("run:bot-2");
const runHuman = RunId.make("run:human-1");
const t1 = "2026-12-24T13:18:00.000Z";
const t2 = "2026-12-24T13:19:00.000Z";
const t3 = "2026-12-24T13:20:00.000Z";
const t4 = "2026-12-24T13:21:00.000Z";
const t5 = "2026-12-24T13:22:00.000Z";
const t6 = "2026-12-24T13:23:00.000Z";

function makeTaskNotificationEntry(input: {
  readonly id: string;
  readonly ordinal: number;
  readonly createdAt: string;
  readonly step: "sent" | "reply";
  readonly direction: "incoming" | "outgoing";
  readonly childThreadId: ThreadId;
  readonly summary: string;
  readonly detail?: string;
}): Extract<TimelineEntry, { kind: "work" }> {
  const itemId = TurnItemId.make(input.id);
  const projectedItem: OrchestrationV2ProjectedTurnItem = {
    position: input.ordinal,
    visibility: "local",
    sourceThreadId: penguinThreadId,
    sourceItemId: itemId,
    item: {
      id: itemId,
      threadId: penguinThreadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: input.ordinal,
      status: "completed",
      title: null,
      startedAt: DateTime.makeUnsafe(input.createdAt),
      completedAt: DateTime.makeUnsafe(input.createdAt),
      updatedAt: DateTime.makeUnsafe(input.createdAt),
      type: "notification",
      outcome: input.step === "reply" ? "completed" : "updated",
      summary: input.summary,
      ...(input.detail ? { detail: input.detail } : {}),
      source: {
        kind: "task_agent_run",
        step: input.step,
        direction: input.direction,
        childThreadId: input.childThreadId,
        peerAgentId: "bot:whale",
        peerName: "项目经理·小鲸鱼",
        peerThreadId: whaleThreadId,
        tasks: [{ id: "task-ppt-1", title: "终审 PPT 成品", status: "In Progress" }],
      },
    },
  };
  return {
    id: input.id,
    kind: "work",
    createdAt: input.createdAt,
    entry: {
      id: input.id,
      itemType: "notification",
      createdAt: input.createdAt,
      runId: null,
      label: input.summary,
      tone: "info",
      projectedItem,
      structuredPayload: projectedItem.item,
    },
  };
}

describe("Bot-to-Bot chronological timeline collapsing (Option 1)", () => {
  it("collapses incoming peer-agent turns on Bot chats into chronological peer-exchange cards while keeping human messages untouched", () => {
    const timelineEntries: ReadonlyArray<TimelineEntry> = [
      {
        id: "msg-peer-1",
        kind: "message",
        createdAt: t1,
        message: {
          id: MessageId.make("msg-peer-1"),
          role: "user",
          text: "小企鹅，同步一项刚刚升级进 material-gate 的新红线",
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: whaleThreadId,
          createdAt: t1,
          updatedAt: t1,
          streaming: false,
          runId: runBot1,
        },
      },
      {
        id: "work-peer-1",
        kind: "work",
        createdAt: t2,
        entry: {
          id: "work-peer-1",
          itemType: "command_execution",
          createdAt: t2,
          label: "check core.yaml",
          tone: "tool",
          runId: runBot1,
          toolLifecycleStatus: "completed",
        },
      },
      {
        id: "msg-peer-reply-1",
        kind: "message",
        createdAt: t3,
        message: {
          id: MessageId.make("msg-peer-reply-1"),
          role: "assistant",
          text: "已核实并记入 bot_remember，后续从 R6 起全部审校严格执行。",
          createdAt: t3,
          updatedAt: t3,
          streaming: false,
          runId: runBot1,
        },
      },
      {
        id: "msg-human-1",
        kind: "message",
        createdAt: t4,
        message: {
          id: MessageId.make("msg-human-1"),
          role: "user",
          text: "我现在开始审核 ppt",
          createdAt: t4,
          updatedAt: t4,
          streaming: false,
          runId: runHuman,
        },
      },
      {
        id: "msg-human-reply-1",
        kind: "message",
        createdAt: t5,
        message: {
          id: MessageId.make("msg-human-reply-1"),
          role: "assistant",
          text: "收到，你把问题发过来即可。",
          createdAt: t5,
          updatedAt: t5,
          streaming: false,
          runId: runHuman,
        },
      },
    ];

    // On a Bot chat (`collapsePeerAgentTurns: true`), the peer-agent turn collapses to 1 card.
    const botRows = deriveMessagesTimelineRows({
      timelineEntries,
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      collapsePeerAgentTurns: true,
    });

    const peerRows = botRows.filter((row) => row.kind === "peer-exchange");
    expect(peerRows).toHaveLength(1);
    expect(peerRows[0]).toMatchObject({
      kind: "peer-exchange",
      senderThreadId: whaleThreadId,
      messageId: "msg-peer-1",
      promptText: "小企鹅，同步一项刚刚升级进 material-gate 的新红线",
      replyText: "已核实并记入 bot_remember，后续从 R6 起全部审校严格执行。",
      status: "replied",
      stepCount: 1,
      exchangeCount: 1,
    });
    // The peer-exchange card sits chronologically BEFORE the human turn, and the human turn remains intact.
    const messageRows = botRows.filter((row) => row.kind === "message");
    expect(messageRows.map((row) => row.message.id)).toEqual(["msg-human-1", "msg-human-reply-1"]);
    expect(botRows.findIndex((row) => row.kind === "peer-exchange")).toBeLessThan(
      botRows.findIndex((row) => row.kind === "message" && row.message.id === "msg-human-1"),
    );

    // On a normal non-Bot chat (`collapsePeerAgentTurns` omitted/false), upstream rows stay untouched.
    const normalRows = deriveMessagesTimelineRows({
      timelineEntries,
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    expect(normalRows.some((row) => row.kind === "peer-exchange")).toBe(false);
    expect(normalRows.filter((row) => row.kind === "message")).toHaveLength(4);
  });

  it("merges consecutive turns from the same peer Bot and preserves pending approval rows", () => {
    const approvalReqId = RuntimeRequestId.make("req-approval-1");
    const approvalItemId = TurnItemId.make("item-approval-1");
    const timelineEntries: ReadonlyArray<TimelineEntry> = [
      {
        id: "msg-p1",
        kind: "message",
        createdAt: t1,
        message: {
          id: MessageId.make("msg-p1"),
          role: "user",
          text: "第一轮同步",
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: whaleThreadId,
          createdAt: t1,
          updatedAt: t1,
          streaming: false,
          runId: runBot1,
        },
      },
      {
        id: "msg-a1",
        kind: "message",
        createdAt: t2,
        message: {
          id: MessageId.make("msg-a1"),
          role: "assistant",
          text: "第一轮已确认",
          createdAt: t2,
          updatedAt: t2,
          streaming: false,
          runId: runBot1,
        },
      },
      {
        id: "msg-p2",
        kind: "message",
        createdAt: t3,
        message: {
          id: MessageId.make("msg-p2"),
          role: "user",
          text: "第二轮再核对下表格",
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: whaleThreadId,
          createdAt: t3,
          updatedAt: t3,
          streaming: false,
          runId: runBot2,
        },
      },
      {
        id: "msg-a2",
        kind: "message",
        createdAt: t4,
        message: {
          id: MessageId.make("msg-a2"),
          role: "assistant",
          text: "表格也核对完了",
          createdAt: t4,
          updatedAt: t4,
          streaming: false,
          runId: runBot2,
        },
      },
    ];

    const mergedRows = deriveMessagesTimelineRows({
      timelineEntries,
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      collapsePeerAgentTurns: true,
    });
    expect(mergedRows).toHaveLength(1);
    expect(mergedRows[0]).toMatchObject({
      kind: "peer-exchange",
      exchangeCount: 2,
      promptText: "第二轮再核对下表格",
      replyText: "表格也核对完了",
    });

    // When a peer turn has a pending approval, the approval row stays visible right after the card.
    const approvalProjected: OrchestrationV2ProjectedTurnItem = {
      position: 2,
      visibility: "local",
      sourceThreadId: penguinThreadId,
      sourceItemId: approvalItemId,
      item: {
        id: approvalItemId,
        threadId: penguinThreadId,
        runId: runBot1,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "waiting",
        title: null,
        startedAt: DateTime.makeUnsafe(t2),
        completedAt: null,
        updatedAt: DateTime.makeUnsafe(t2),
        type: "approval_request",
        requestId: approvalReqId,
        requestKind: "command",
        summary: "Run rm -rf build",
      } as unknown as OrchestrationV2ProjectedTurnItem["item"],
    };
    const withApproval = deriveMessagesTimelineRows({
      timelineEntries: [
        timelineEntries[0]!,
        {
          id: "work-approval",
          kind: "work",
          createdAt: t2,
          entry: {
            id: "work-approval",
            itemType: "approval_request",
            createdAt: t2,
            runId: runBot1,
            label: "Run rm -rf build",
            tone: "info",
            projectedItem: approvalProjected,
          },
        },
      ],
      pendingApprovalRequestIds: new Set([approvalReqId]),
      isWorking: true,
      latestRun: { runId: runBot1, status: "running", startedAt: t1, completedAt: null },
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      collapsePeerAgentTurns: true,
    });
    expect(withApproval.some((row) => row.kind === "peer-exchange")).toBe(true);
    expect(
      withApproval.some(
        (row) =>
          row.kind === "work" &&
          row.groupedEntries.some((entry) => entry.itemType === "approval_request"),
      ),
    ).toBe(true);
  });

  it("merges adjacent sent+reply task_agent_run notifications for the same run thread, but keeps separated ones chronological", () => {
    const runThread = ThreadId.make("run-thread-ppt-1");
    const sent = makeTaskNotificationEntry({
      id: "notif-in-start",
      ordinal: 1,
      createdAt: t1,
      step: "sent",
      direction: "incoming",
      childThreadId: runThread,
      summary: "Task from 项目经理·小鲸鱼",
      detail: "请核验终稿 PPT",
    });
    const reply = makeTaskNotificationEntry({
      id: "notif-in-end",
      ordinal: 2,
      createdAt: t2,
      step: "reply",
      direction: "incoming",
      childThreadId: runThread,
      summary: "Replied to 项目经理·小鲸鱼",
      detail: "全部通过",
    });

    const adjacentRows = deriveMessagesTimelineRows({
      timelineEntries: [sent, reply],
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      collapsePeerAgentTurns: true,
    });
    expect(adjacentRows).toHaveLength(1);
    expect(adjacentRows[0]?.kind).toBe("work");
    if (adjacentRows[0]?.kind === "work") {
      expect(adjacentRows[0].groupedEntries).toHaveLength(2);
    }

    // With a human turn in between, both chronological milestones stay visible at their real positions.
    const separatedRows = deriveMessagesTimelineRows({
      timelineEntries: [
        sent,
        {
          id: "msg-mid",
          kind: "message",
          createdAt: t3,
          message: {
            id: MessageId.make("msg-mid"),
            role: "user",
            text: "顺便问一句进展",
            createdAt: t3,
            updatedAt: t3,
            streaming: false,
            runId: runHuman,
          },
        },
        {
          id: "msg-mid-reply",
          kind: "message",
          createdAt: t4,
          message: {
            id: MessageId.make("msg-mid-reply"),
            role: "assistant",
            text: "正在推进。",
            createdAt: t4,
            updatedAt: t4,
            streaming: false,
            runId: runHuman,
          },
        },
        { ...reply, createdAt: t6 },
      ],
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      collapsePeerAgentTurns: true,
    });
    const workRows = separatedRows.filter((row) => row.kind === "work");
    expect(workRows).toHaveLength(2);
    expect(separatedRows.at(-1)?.kind).toBe("work");
  });

  it("re-interleaves legacy bucket-0 run-less notifications chronologically with run-bucketed peer turns", () => {
    const yesterdayPromptAt = "2026-12-24T07:37:52.818Z";
    const yesterdayToolAt = "2026-12-24T07:38:20.000Z";
    const yesterdayMem1At = "2026-12-24T07:38:32.094Z";
    const yesterdayMem2At = "2026-12-24T07:38:32.212Z";
    const yesterdayReplyAt = "2026-12-24T07:38:42.000Z";
    const todaySentAt = "2026-12-25T06:42:57.795Z";
    const todayReplyAt = "2026-12-25T07:10:00.000Z";
    const todayRunThread = ThreadId.make("run-thread-today-9ppt");

    const makeMemoryEntry = (
      id: string,
      ordinal: number,
      createdAt: string,
      summary: string,
    ): Extract<TimelineEntry, { kind: "work" }> => {
      const itemId = TurnItemId.make(id);
      const projectedItem: OrchestrationV2ProjectedTurnItem = {
        position: ordinal,
        visibility: "local",
        sourceThreadId: penguinThreadId,
        sourceItemId: itemId,
        item: {
          id: itemId,
          threadId: penguinThreadId,
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal,
          status: "completed",
          title: null,
          startedAt: DateTime.makeUnsafe(createdAt),
          completedAt: DateTime.makeUnsafe(createdAt),
          updatedAt: DateTime.makeUnsafe(createdAt),
          type: "notification",
          outcome: "updated",
          summary,
          source: { kind: "memory", action: "saved" } as never,
        },
      };
      return {
        id,
        kind: "work",
        createdAt,
        entry: {
          id,
          itemType: "notification",
          createdAt,
          runId: null,
          label: summary,
          tone: "info",
          projectedItem,
          structuredPayload: projectedItem.item,
        },
      };
    };

    const makeProjectedMessage = (input: {
      readonly id: string;
      readonly ordinal: number;
      readonly role: "user" | "assistant";
      readonly createdAt: string;
      readonly text: string;
      readonly senderThreadId?: ThreadId;
    }): Extract<TimelineEntry, { kind: "message" }> => {
      const itemId = TurnItemId.make(input.id);
      const messageId = MessageId.make(input.id);
      const projectedItem: OrchestrationV2ProjectedTurnItem = {
        position: input.ordinal,
        visibility: "local",
        sourceThreadId: penguinThreadId,
        sourceItemId: itemId,
        item: {
          id: itemId,
          threadId: penguinThreadId,
          runId: runBot1,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: input.ordinal,
          status: "completed",
          title: null,
          startedAt: DateTime.makeUnsafe(input.createdAt),
          completedAt: DateTime.makeUnsafe(input.createdAt),
          updatedAt: DateTime.makeUnsafe(input.createdAt),
          type: input.role === "user" ? "user_message" : "assistant_message",
          messageId,
          text: input.text,
          ...(input.role === "assistant" ? { streaming: false } : {}),
        } as unknown as OrchestrationV2ProjectedTurnItem["item"],
      };
      return {
        id: input.id,
        kind: "message",
        createdAt: input.createdAt,
        projectedItem,
        message: {
          id: messageId,
          role: input.role,
          text: input.text,
          ...(input.senderThreadId
            ? {
                createdBy: "agent" as const,
                creationSource: "mcp" as const,
                senderThreadId: input.senderThreadId,
              }
            : {}),
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
          streaming: false,
          runId: runBot1,
        },
      };
    };

    // Exact DB order from the regression: legacy bucket-0 notifications (1, 2, 3) sit ahead of Run 1 (1_000_001..1_000_003).
    const legacyEntries: ReadonlyArray<TimelineEntry> = [
      makeMemoryEntry("mem-1", 1, yesterdayMem1At, "Saved: 共享门禁 material-gate"),
      makeMemoryEntry("mem-2", 2, yesterdayMem2At, "Saved: 竞品开关对标固定视角"),
      makeTaskNotificationEntry({
        id: "today-sent",
        ordinal: 3,
        createdAt: todaySentAt,
        step: "sent",
        direction: "incoming",
        childThreadId: todayRunThread,
        summary: "Task from 项目经理·小鲸鱼",
        detail: "精修智界整车开关年度规划全套9份PPT",
      }),
      makeProjectedMessage({
        id: "msg-yesterday-prompt",
        ordinal: 1_000_001,
        role: "user",
        createdAt: yesterdayPromptAt,
        text: "小熊猫，这轮 18 页重编质感非常棒！",
        senderThreadId: whaleThreadId,
      }),
      {
        id: "tool-yesterday",
        kind: "work",
        createdAt: yesterdayToolAt,
        entry: {
          id: "tool-yesterday",
          itemType: "command_execution",
          createdAt: yesterdayToolAt,
          runId: runBot1,
          label: "check core.yaml",
          tone: "tool",
          toolLifecycleStatus: "completed",
        },
      },
      makeProjectedMessage({
        id: "msg-yesterday-reply",
        ordinal: 1_000_003,
        role: "assistant",
        createdAt: yesterdayReplyAt,
        text: "已核实 [core.yaml](file:///rules/core.yaml) 的新增禁词",
      }),
    ];

    const rows = deriveMessagesTimelineRows({
      timelineEntries: legacyEntries,
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      collapsePeerAgentTurns: true,
    });

    // Yesterday's collapsed peer-exchange sits FIRST, followed by its Saved memory rows,
    // and today's incoming task sits LAST (chronological order).
    expect(rows.map((row) => row.id)).toEqual([
      "peer-exchange:msg-yesterday-prompt",
      "mem-1",
      "mem-2",
      "today-sent",
    ]);
    expect(rows[0]).toMatchObject({
      kind: "peer-exchange",
      replyText: "已核实 [core.yaml](file:///rules/core.yaml) 的新增禁词",
    });

    // When today's reply later arrives with a post-fix ordinal (1_000_004), legacy bucket-0 `sent`
    // lands right before it and merges cleanly into a single chronological card at the bottom.
    const withTodayReply = deriveMessagesTimelineRows({
      timelineEntries: [
        ...legacyEntries,
        makeTaskNotificationEntry({
          id: "today-reply",
          ordinal: 1_000_004,
          createdAt: todayReplyAt,
          step: "reply",
          direction: "incoming",
          childThreadId: todayRunThread,
          summary: "Replied to 项目经理·小鲸鱼",
          detail: "9份PPT已全部精修完成",
        }),
      ],
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      collapsePeerAgentTurns: true,
    });
    expect(withTodayReply.map((row) => row.id)).toEqual([
      "peer-exchange:msg-yesterday-prompt",
      "mem-1",
      "mem-2",
      "today-sent",
    ]);
    const mergedTodayRow = withTodayReply.at(-1);
    expect(mergedTodayRow?.kind).toBe("work");
    if (mergedTodayRow?.kind === "work") {
      expect(mergedTodayRow.groupedEntries.map((entry) => entry.id)).toEqual([
        "today-sent",
        "today-reply",
      ]);
    }
  });
});
