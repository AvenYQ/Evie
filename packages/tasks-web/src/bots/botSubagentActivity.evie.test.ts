import { MessageId, NodeId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  buildApplyBotSubagentResultPrompt,
  deriveBotSubagentLiveActivity,
  deriveUserMemoryId,
  shouldCollapseReportPreview,
  stripDuplicateBotPrefix,
} from "./botSubagentActivity.ts";

const threadId = ThreadId.make("thread:child-review");
const runId = RunId.make("run:child-1");
const at = DateTime.makeUnsafe("2026-12-23T02:50:00.000Z");

const baseItem = (id: string, ordinal: number, status: OrchestrationV2TurnItem["status"]) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId: NodeId.make(`node:${id}`),
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status,
  title: null,
  startedAt: at,
  completedAt: status === "completed" ? at : null,
  updatedAt: at,
});

describe("botSubagentActivity helpers", () => {
  it("derives live step counts, current active action, recent step window, and latest draft text", () => {
    const turnItems: ReadonlyArray<OrchestrationV2TurnItem> = [
      {
        ...baseItem("cmd-1", 1, "completed"),
        type: "command_execution",
        input: "python3 material-gate.py --profile luxeed",
        description: "Run material-gate hard check",
      },
      {
        ...baseItem("search-1", 2, "completed"),
        type: "file_search",
        pattern: "*.pptx",
      },
      {
        ...baseItem("tool-1", 3, "running"),
        type: "dynamic_tool",
        toolName: "Read",
        title: "Read renders/p17.png",
        input: { path: "/tmp/renders/p17.png" },
      },
    ];
    const messages: ReadonlyArray<OrchestrationV2ConversationMessage> = [
      {
        id: MessageId.make("msg-user"),
        threadId,
        runId,
        nodeId: null,
        role: "user",
        text: "Review all 9 slides",
        attachments: [],
        streaming: false,
        createdBy: "agent",
        creationSource: "mcp",
        createdAt: at,
        updatedAt: at,
      },
      {
        id: MessageId.make("msg-assistant-draft"),
        threadId,
        runId,
        nodeId: null,
        role: "assistant",
        text: "### Draft Findings\nChecking slide 17 table alignment...",
        attachments: [],
        streaming: true,
        createdBy: "agent",
        creationSource: "provider",
        createdAt: at,
        updatedAt: at,
      },
    ];

    const activity = deriveBotSubagentLiveActivity({ turnItems, messages });
    expect(activity.stepCount).toBe(3);
    expect(activity.currentAction).toBe("Read renders/p17.png");
    expect(activity.recentSteps.map((step) => [step.kind, step.status, step.label])).toEqual([
      ["command", "completed", "Run material-gate hard check"],
      ["search", "completed", "Searching files: *.pptx"],
      ["tool", "running", "Read renders/p17.png"],
    ]);
    expect(activity.latestAssistantText).toContain("Checking slide 17 table alignment");
  });

  it("strips duplicate bot name prefixes cleanly without stripping distinct titles", () => {
    expect(stripDuplicateBotPrefix("材料把关·小企鹅: 审批 9 份 PPT", "材料把关·小企鹅")).toBe(
      "审批 9 份 PPT",
    );
    expect(stripDuplicateBotPrefix("材料把关·小企鹅 · 终审把关", "材料把关·小企鹅")).toBe(
      "终审把关",
    );
    expect(stripDuplicateBotPrefix("材料把关·小企鹅", "材料把关·小企鹅")).toBe("");
    expect(stripDuplicateBotPrefix("审批 9 份 PPT", "材料把关·小企鹅")).toBe("审批 9 份 PPT");
  });

  it("decides when a report needs collapsed preview vs full inline display", () => {
    expect(shouldCollapseReportPreview("全部通过，无问题。")).toBe(false);
    expect(shouldCollapseReportPreview("a".repeat(360))).toBe(true);
    expect(
      shouldCollapseReportPreview(Array.from({ length: 9 }, (_, i) => `- item ${i}`).join("\n")),
    ).toBe(true);
  });

  it("places user verdict overrides ahead of bot findings when building the handoff prompt", () => {
    const withNote = buildApplyBotSubagentResultPrompt({
      botName: "材料把关·小企鹅",
      prompt: "审阅 9 份 PPT",
      result: "### 退回整改\n1. P0 供方实名\n2. P1 表格对齐",
      childThreadId: threadId,
      userNote: "供应商名称可以保留，内部会议不用匿名，其余 P0/P1 全部修改",
    });
    expect(withNote).toContain("材料把关·小企鹅");
    expect(withNote.indexOf("供应商名称可以保留")).toBeLessThan(withNote.indexOf("P0 供方实名"));

    const withoutNote = buildApplyBotSubagentResultPrompt({
      botName: "材料把关·小企鹅",
      prompt: "审阅 9 份 PPT",
      result: "P1 表格对齐问题",
      childThreadId: threadId,
    });
    expect(withoutNote).toContain("@材料把关·小企鹅");
    expect(withoutNote).toContain("> 审阅 9 份 PPT");
    expect(withoutNote).toContain("P1 表格对齐问题");
  });

  it("generates deterministic memory IDs invariant to extra whitespace and casing", () => {
    const a = deriveUserMemoryId("  内部汇报 允许保留供应商实名  ");
    const b = deriveUserMemoryId("内部汇报\n允许保留供应商实名");
    expect(a).toBe(b);
    expect(a).toMatch(/^review-rule-[0-9a-f]{8}$/);
  });
});
