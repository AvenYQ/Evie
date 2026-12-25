import { MessageId, NodeId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveMessagesTimelineRows } from "../components/chat/MessagesTimeline.logic";
import type { TimelineEntry } from "../session-logic";

const threadId = ThreadId.make("thread:ppt-main");
const run1 = RunId.make("run:ppt-1");
const at1 = "2026-12-23T02:40:00.000Z";
const at2 = "2026-12-23T02:42:00.000Z";
const at3 = "2026-12-23T02:44:00.000Z";
const at4 = "2026-12-23T02:54:00.000Z";

function makeProjectedSubagent(input: {
  readonly id: string;
  readonly subagentId: string;
  readonly ordinal: number;
  readonly bot?: { readonly agentId: string; readonly name: string };
}): OrchestrationV2ProjectedTurnItem {
  const itemId = TurnItemId.make(input.id);
  return {
    position: input.ordinal,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: itemId,
    item: {
      id: itemId,
      threadId,
      runId: run1,
      nodeId: NodeId.make(input.subagentId),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: input.ordinal,
      status: "completed",
      title: input.bot ? "审批 9 份 PPT 成品" : "Anonymous helper",
      startedAt: DateTime.makeUnsafe(at3),
      completedAt: DateTime.makeUnsafe(at4),
      updatedAt: DateTime.makeUnsafe(at4),
      type: "subagent",
      subagentId: NodeId.make(input.subagentId),
      origin: "app_owned",
      driver: ProviderDriverKind.make("antigravity"),
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      childThreadId: ThreadId.make(`thread:child-${input.id}`),
      ...(input.bot ? { bot: input.bot } : {}),
      prompt: "请审核全部 PPT",
      result: "### REJECT\n1. P0 算术口径不一致\n2. P1 表格对齐",
    },
  };
}

describe("Bot-backed subagent timeline visibility (never folded)", () => {
  it("keeps completed agent_delegate Bot subagent cards visible outside TurnFold and never merges them with anonymous subagents", () => {
    const botProjected = makeProjectedSubagent({
      id: "item-bot-penguin",
      subagentId: "node:bot-penguin",
      ordinal: 3,
      bot: {
        agentId: "bot:61ff1daf-6be9-43ce-a143-998a160abd4f",
        name: "材料把关·小企鹅",
      },
    });
    const anonProjected = makeProjectedSubagent({
      id: "item-anon-subagent",
      subagentId: "node:anon-1",
      ordinal: 2,
    });

    const timelineEntries: ReadonlyArray<TimelineEntry> = [
      {
        id: "user-1",
        kind: "message",
        createdAt: at1,
        message: {
          id: MessageId.make("msg-user-1"),
          role: "user",
          text: "修改完成后交 @材料把关·小企鹅 审批",
          createdAt: at1,
          updatedAt: at1,
          streaming: false,
          runId: run1,
        },
      },
      {
        id: "work-1",
        kind: "work",
        createdAt: at2,
        entry: {
          id: "work-1",
          itemType: "command_execution",
          createdAt: at2,
          label: "python3 build_all.py",
          tone: "tool",
          runId: run1,
          toolLifecycleStatus: "completed",
        },
      },
      {
        id: "event-anon",
        kind: "event",
        createdAt: at3,
        projectedItem: anonProjected,
      },
      {
        id: "event-bot",
        kind: "event",
        createdAt: at3,
        projectedItem: botProjected,
      },
      {
        id: "assistant-final",
        kind: "message",
        createdAt: at4,
        message: {
          id: MessageId.make("msg-assistant-1"),
          role: "assistant",
          text: "已交给 @材料把关·小企鹅 终审，审核结果出来后会先停下来等你过目。",
          createdAt: at4,
          updatedAt: at4,
          streaming: false,
          runId: run1,
        },
      },
    ];

    const rows = deriveMessagesTimelineRows({
      timelineEntries,
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });

    // Anonymous subagent folds into the settled turn summary, while the Bot subagent card stays
    // visible as its own standalone event row directly in the main timeline!
    const botRows = rows.filter(
      (row) =>
        row.kind === "event" &&
        row.projectedItem.item.type === "subagent" &&
        row.projectedItem.item.bot?.agentId === "bot:61ff1daf-6be9-43ce-a143-998a160abd4f",
    );
    expect(botRows).toHaveLength(1);
    const botRow = botRows[0]!;
    if (botRow.kind === "event") {
      expect(botRow.subagents).toBeUndefined();
    }

    const anonRows = rows.filter(
      (row) =>
        row.kind === "event" &&
        row.projectedItem.item.type === "subagent" &&
        row.projectedItem.item.bot === undefined,
    );
    expect(anonRows).toHaveLength(0);
  });
});
