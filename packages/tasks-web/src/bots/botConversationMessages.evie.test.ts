import * as DateTime from "effect/DateTime";
import {
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { describe, expect, it } from "vite-plus/test";
import {
  buildBotDialogueState,
  cleanInitiatorMessageText,
  cleanResponderMessageText,
  formatDialogueTimestamp,
  shouldShowTimestampDivider,
} from "./botConversationMessages.ts";

function makeBot(id: string, name: string, color: string): Bot {
  return {
    agent: {
      id,
      name,
      role: name,
    },
    threadId: ThreadId.make(`thread-${id}`),
    appearance: {
      shape: "round",
      color: "blue",
      accessory: "none",
      avatarEngine: "grok",
      avatarIcon: "round",
      avatarColor: color,
    },
  } as unknown as Bot;
}

type TurnItemOverrides = OrchestrationV2TurnItem extends infer Item
  ? Item extends OrchestrationV2TurnItem
    ? Omit<Partial<Item>, "id"> & {
        readonly id: string;
        readonly ordinal: number;
        readonly type: Item["type"];
      }
    : never
  : never;

function makeTurnItem(overrides: TurnItemOverrides): OrchestrationV2TurnItem {
  const now = DateTime.makeUnsafe("2026-12-06T04:49:00.000Z");
  return {
    threadId: ThreadId.make("run-thread-1"),
    runId: RunId.make("run-1"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    status: "completed",
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    ...overrides,
    id: TurnItemId.make(overrides.id),
  } as unknown as OrchestrationV2TurnItem;
}

describe("botConversationMessages", () => {
  it("strips persona system prompt, execution guidance, metadata, and protocol boilerplate from task-agent prompts", () => {
    const rawPrompt = `你是「历局·徐光启」，大明历局提督，也是陛下 (Aven) 专司 AI 工具、软件工程与技术前沿的研发主官。

言谈风格（轻度大明君臣议事风）：
- 自称「微臣」或「臣」，尊称用户为「陛下」。

Task execution guidance:
Keep diffs focused and verify every step.

Assigned task:
- id: task-bc2120f7
- rank: 1 (global position 1 of 3 in this environment; informational only)
- projectId: project-1
- title: 合流 3 笔文本门禁核心提交并全绿验收
- status: In Progress
- tags: bot:agent-xu

Description:
在独立合流 worktree merge-main 按序 Cherry-Pick 核准的 3 笔核心提交，跑通全量验证后向内阁回报结果。

Metadata:
(none)

Agent run identity:
- agentId: agent-xu
- agentRunId: run-1
- threadId: run-thread-1

Task system protocol:
- Work only on the assigned task.
- Set the task's final status yourself with task_update.

~~~task_agent_result
{"summary":"Outcome summary.","blocked":false,"events":[]}
~~~`;

    const cleaned = cleanInitiatorMessageText(rawPrompt, "task-agent-message:run-1");
    expect(cleaned).toBe(
      "**合流 3 笔文本门禁核心提交并全绿验收**\n\n在独立合流 worktree merge-main 按序 Cherry-Pick 核准的 3 笔核心提交，跑通全量验证后向内阁回报结果。",
    );
    expect(cleaned).not.toContain("你是「历局·徐光启」");
    expect(cleaned).not.toContain("Task execution guidance");
    expect(cleaned).not.toContain("Task system protocol");
    expect(cleaned).not.toContain("task_agent_result");
  });

  it("strips continuation headers to leave only the follow-up message", () => {
    const continued = `Task-agent run continued:
This thread continues ended run run-1 (status "completed") as a new run.
- agentRunId: run-2
- You own this task claim.
Finish as before: release the task in your final task_update, or end with a fenced task_agent_result JSON block.

请补跑移动端类型检查，确认无遗漏后再交卷。`;

    expect(cleanInitiatorMessageText(continued, "task-agent-message:run-2")).toBe(
      "请补跑移动端类型检查，确认无遗漏后再交卷。",
    );
  });

  it("strips trailing task_agent_result fences and falls back to summary when only JSON is returned", () => {
    const replyWithFence = `微臣已完成 3 笔核心提交合流并通过全部 8/8 步门禁校验。

~~~task_agent_result
{"summary":"合流完成并通过全绿验证","blocked":false,"events":[]}
~~~`;
    expect(cleanResponderMessageText(replyWithFence)).toBe(
      "微臣已完成 3 笔核心提交合流并通过全部 8/8 步门禁校验。",
    );

    const jsonOnly = `~~~task_agent_result
{"summary":"已完成验收并释放任务。","blocked":false,"events":[]}
~~~`;
    expect(cleanResponderMessageText(jsonOnly)).toBe("已完成验收并释放任务。");
  });

  it("projects a pure two-person chat record without reasoning, tool calls, or interim narration, identical from both sides", () => {
    const zhang = makeBot("agent-zhang", "内阁首辅·张居正", "#4A86E8");
    const xu = makeBot("agent-xu", "历局·徐光启", "#4E9A74");

    const turnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "item-1",
        ordinal: 1,
        type: "user_message",
        messageId: MessageId.make("task-agent-message:run-1"),
        text: `你是「历局·徐光启」\n\nAssigned task:\n- id: task-1\n- title: 盘点文本门禁\n\nDescription:\n请完成盘点并回报结论。\n\nTask system protocol:\n- Do not call task_get.`,
      }),
      makeTurnItem({
        id: "item-2",
        ordinal: 2,
        type: "reasoning",
        text: "Initial plan requires reviewing memory...",
        streaming: false,
      }),
      makeTurnItem({
        id: "item-3",
        ordinal: 3,
        type: "assistant_message",
        messageId: MessageId.make("msg-interim-1"),
        text: "微臣已开始建立独立工作树...",
        streaming: false,
      }),
      makeTurnItem({
        id: "item-4",
        ordinal: 4,
        type: "command_execution",
        title: "git cherry-pick",
      }),
      makeTurnItem({
        id: "item-5",
        ordinal: 5,
        type: "assistant_message",
        messageId: MessageId.make("msg-final-1"),
        text: '微臣已完成全部盘点与 8/8 门禁校验，结果已归档。\n\n~~~task_agent_result\n{"summary":"done","blocked":false,"events":[]}\n~~~',
        streaming: false,
      }),
    ];

    const projection = {
      messages: [],
      turnItems,
      visibleTurnItems: turnItems.map((item) => ({ item, visibility: "local" as const })),
      runs: [{ id: RunId.make("run-1"), ordinal: 1, status: "completed" }],
    } as unknown as OrchestrationV2ThreadProjection;

    const fromSender = buildBotDialogueState(projection, {
      currentBot: zhang,
      peerBot: xu,
      peerName: xu.agent.name,
      direction: "outgoing",
    });
    const fromReceiver = buildBotDialogueState(projection, {
      currentBot: xu,
      peerBot: zhang,
      peerName: zhang.agent.name,
      direction: "incoming",
    });

    for (const state of [fromSender, fromReceiver]) {
      expect(state.isResponderWorking).toBe(false);
      expect(state.messages).toHaveLength(2);
      expect(state.messages[0]?.speaker.name).toBe("内阁首辅·张居正");
      expect(state.messages[0]?.speaker.accentColor).toBe("#4A86E8");
      expect(state.messages[0]?.text).toBe("**盘点文本门禁**\n\n请完成盘点并回报结论。");
      expect(state.messages[1]?.speaker.name).toBe("历局·徐光启");
      expect(state.messages[1]?.speaker.accentColor).toBe("#4E9A74");
      expect(state.messages[1]?.text).toBe("微臣已完成全部盘点与 8/8 门禁校验，结果已归档。");
    }
  });

  it("shows serene working state instead of interim progress narration while the responder run is active", () => {
    const zhang = makeBot("agent-zhang", "内阁首辅·张居正", "#4A86E8");
    const xu = makeBot("agent-xu", "历局·徐光启", "#4E9A74");

    const turnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "item-1",
        ordinal: 1,
        type: "user_message",
        messageId: MessageId.make("task-agent-message:run-live"),
        text: "Assigned task:\n- title: 合流提交\n\nDescription:\n按序合流并验收。\n\nMetadata:\n(none)",
      }),
      makeTurnItem({
        id: "item-2",
        ordinal: 2,
        type: "assistant_message",
        messageId: MessageId.make("msg-interim-live"),
        text: "微臣已启动离线依赖安装，正待完成...",
        streaming: false,
      }),
    ];

    const projection = {
      messages: [],
      turnItems,
      visibleTurnItems: turnItems.map((item) => ({ item, visibility: "local" as const })),
      runs: [{ id: RunId.make("run-1"), ordinal: 1, status: "running" }],
    } as unknown as OrchestrationV2ThreadProjection;

    const state = buildBotDialogueState(projection, {
      currentBot: zhang,
      peerBot: xu,
      peerName: xu.agent.name,
      direction: "outgoing",
    });

    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]?.speaker.name).toBe("内阁首辅·张居正");
    expect(state.isResponderWorking).toBe(true);
  });

  it("formats Chinese timestamp dividers and detects 10-minute / day boundaries", () => {
    const t1 = new Date(2026, 11, 6, 4, 49).getTime();
    const t2 = new Date(2026, 11, 6, 4, 52).getTime();
    const t3 = new Date(2026, 11, 6, 5, 15).getTime();
    expect(shouldShowTimestampDivider(null, t1)).toBe(true);
    expect(shouldShowTimestampDivider(t1, t2)).toBe(false);
    expect(shouldShowTimestampDivider(t1, t3)).toBe(true);
    expect(formatDialogueTimestamp(t1, "zh")).toBe("12月6日周日 04:49");
  });
});
