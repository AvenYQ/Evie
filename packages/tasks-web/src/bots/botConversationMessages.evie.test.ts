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
      expect(state.closureStatus).toBe("replied");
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
    expect(state.closureStatus).toBeNull();
  });

  it("extracts final task_update release output as the responder reply even when the run was interrupted upon release", () => {
    const zhang = makeBot("agent-zhang", "内阁首辅·张居正", "#4A86E8");
    const xu = makeBot("agent-xu", "历局·徐光启", "#4E9A74");

    const turnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "item-1",
        ordinal: 1,
        type: "user_message",
        messageId: MessageId.make("task-agent-message:run-1"),
        text: "Assigned task:\n- title: Evie 正式发版\n\nDescription:\n跑门禁打包并发布 GitHub Release。\n\nMetadata:\n(none)",
      }),
      makeTurnItem({
        id: "item-2",
        ordinal: 2,
        type: "dynamic_tool",
        toolName: "t3-code.task_update",
        input: {
          id: "task-release",
          status: "In Progress",
          output: "正在执行前置净态核查。",
        },
      }),
      makeTurnItem({
        id: "item-3",
        ordinal: 3,
        type: "assistant_message",
        messageId: MessageId.make("msg-pre-release"),
        text: "线上回执已核验无误。接下来读取当前任务状态并写入最终发版回执。",
        streaming: false,
      }),
      makeTurnItem({
        id: "item-4",
        ordinal: 4,
        type: "dynamic_tool",
        toolName: "t3-code.task_update",
        input: {
          id: "task-release",
          assigneeAgentRunId: null,
          status: "To Verify",
          output: "### 发版结果（已正式上线）\n- 新版本号：`0.1.14-nightly.20261206.5225`",
        },
      }),
    ];

    const projection = {
      messages: [],
      turnItems,
      visibleTurnItems: turnItems.map((item) => ({ item, visibility: "local" as const })),
      // TaskAgentService.releaseRun interrupts the provider turn immediately after task_update releases the task.
      runs: [{ id: RunId.make("run-1"), ordinal: 1, status: "interrupted" }],
    } as unknown as OrchestrationV2ThreadProjection;

    const state = buildBotDialogueState(projection, {
      currentBot: xu,
      peerBot: zhang,
      peerName: zhang.agent.name,
      direction: "incoming",
    });

    expect(state.isResponderWorking).toBe(false);
    expect(state.endedWithoutReply).toBeNull();
    expect(state.closureStatus).toBe("replied");
    expect(state.messages).toHaveLength(2);
    expect(state.messages[1]?.text).toBe(
      "### 发版结果（已正式上线）\n- 新版本号：`0.1.14-nightly.20261206.5225`",
    );
  });

  it("preserves both turns across task_update release with output and continuation release without output", () => {
    const zhang = makeBot("agent-zhang", "内阁首辅·张居正", "#4A86E8");
    const xu = makeBot("agent-xu", "历局·徐光启", "#4E9A74");

    const turnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "r1-user",
        ordinal: 1,
        runId: RunId.make("run-1"),
        type: "user_message",
        messageId: MessageId.make("task-agent-message:run-1"),
        text: "Assigned task:\n- title: 合流代码\n\nDescription:\n合入 evie/main 并推送。\n\nMetadata:\n(none)",
      }),
      makeTurnItem({
        id: "r1-interim",
        ordinal: 2,
        runId: RunId.make("run-1"),
        type: "assistant_message",
        messageId: MessageId.make("msg-r1-interim"),
        text: "正在准备写入任务回执...",
        streaming: false,
      }),
      makeTurnItem({
        id: "r1-release",
        ordinal: 3,
        runId: RunId.make("run-1"),
        type: "dynamic_tool",
        toolName: "t3-code.task_update",
        input: {
          id: "task-merge",
          assigneeAgentRunId: null,
          output: "已完成变基与快进合入 `origin/evie/main`。",
        },
      }),
      makeTurnItem({
        id: "r2-user",
        ordinal: 4,
        runId: RunId.make("run-2"),
        type: "user_message",
        messageId: MessageId.make("task-agent-message:run-2"),
        text: "Task-agent run continued:\nFinish as before: release the task.\n\n是否已经正式发版？",
      }),
      makeTurnItem({
        id: "r2-reply",
        ordinal: 5,
        runId: RunId.make("run-2"),
        type: "assistant_message",
        messageId: MessageId.make("msg-r2-reply"),
        text: "启禀陛下：尚未发版，仅完成了代码合入与推送。",
        streaming: false,
      }),
      makeTurnItem({
        id: "r2-release",
        ordinal: 6,
        runId: RunId.make("run-2"),
        type: "dynamic_tool",
        toolName: "t3-code.task_update",
        input: {
          id: "task-merge",
          assigneeAgentRunId: null,
        },
      }),
    ];

    const projection = {
      messages: [],
      turnItems,
      visibleTurnItems: turnItems.map((item) => ({ item, visibility: "local" as const })),
      runs: [
        { id: RunId.make("run-1"), ordinal: 1, status: "interrupted" },
        { id: RunId.make("run-2"), ordinal: 2, status: "interrupted" },
      ],
    } as unknown as OrchestrationV2ThreadProjection;

    const state = buildBotDialogueState(projection, {
      currentBot: xu,
      peerBot: zhang,
      peerName: zhang.agent.name,
      direction: "incoming",
    });

    expect(state.isResponderWorking).toBe(false);
    expect(state.closureStatus).toBe("replied");
    expect(state.messages).toHaveLength(4);
    expect(state.messages[1]?.text).toBe("已完成变基与快进合入 `origin/evie/main`。");
    expect(state.messages[2]?.text).toBe("是否已经正式发版？");
    expect(state.messages[3]?.text).toBe("启禀陛下：尚未发版，仅完成了代码合入与推送。");
  });

  it("handles zero-assistant-message task_update releases and blocked task_update releases cleanly", () => {
    const zhang = makeBot("agent-zhang", "内阁首辅·张居正", "#4A86E8");
    const xu = makeBot("agent-xu", "历局·徐光启", "#4E9A74");

    const blockedItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "b-user",
        ordinal: 1,
        type: "user_message",
        messageId: MessageId.make("task-agent-message:run-blocked"),
        text: "Assigned task:\n- title: 发布构建\n\nDescription:\n执行发版。\n\nMetadata:\n(none)",
      }),
      makeTurnItem({
        id: "b-release",
        ordinal: 2,
        type: "dynamic_tool",
        toolName: "mcp_t3-code_tool_call",
        input: {
          name: "task_update",
          arguments: {
            id: "task-blocked",
            assigneeAgentRunId: null,
            status: "Blocked",
            output: "缺少 GitHub Release 发布令牌，无法继续。",
          },
        },
      }),
    ];

    const blockedState = buildBotDialogueState(
      {
        messages: [],
        turnItems: blockedItems,
        visibleTurnItems: blockedItems.map((item) => ({ item, visibility: "local" as const })),
        runs: [{ id: RunId.make("run-1"), ordinal: 1, status: "interrupted" }],
      } as unknown as OrchestrationV2ThreadProjection,
      {
        currentBot: xu,
        peerBot: zhang,
        peerName: zhang.agent.name,
        direction: "incoming",
      },
    );

    expect(blockedState.isResponderWorking).toBe(false);
    expect(blockedState.endedWithoutReply).toBeNull();
    expect(blockedState.closureStatus).toBe("blocked");
    expect(blockedState.messages).toHaveLength(2);
    expect(blockedState.messages[1]?.text).toBe("缺少 GitHub Release 发布令牌，无法继续。");
  });

  it("ignores in-progress task_update tool calls while the responder run is still live", () => {
    const zhang = makeBot("agent-zhang", "内阁首辅·张居正", "#4A86E8");
    const xu = makeBot("agent-xu", "历局·徐光启", "#4E9A74");

    const liveItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "l-user",
        ordinal: 1,
        type: "user_message",
        messageId: MessageId.make("task-agent-message:run-live"),
        text: "Assigned task:\n- title: 门禁校验\n\nDescription:\n运行全套门禁。\n\nMetadata:\n(none)",
      }),
      makeTurnItem({
        id: "l-progress",
        ordinal: 2,
        type: "dynamic_tool",
        toolName: "t3-code.task_update",
        input: {
          id: "task-live",
          status: "In Progress",
          output: "[进行中] 正在运行 verify.sh...",
        },
      }),
    ];

    const liveState = buildBotDialogueState(
      {
        messages: [],
        turnItems: liveItems,
        visibleTurnItems: liveItems.map((item) => ({ item, visibility: "local" as const })),
        runs: [{ id: RunId.make("run-1"), ordinal: 1, status: "running" }],
      } as unknown as OrchestrationV2ThreadProjection,
      {
        currentBot: xu,
        peerBot: zhang,
        peerName: zhang.agent.name,
        direction: "incoming",
      },
    );

    expect(liveState.messages).toHaveLength(1);
    expect(liveState.isResponderWorking).toBe(true);
    expect(liveState.closureStatus).toBeNull();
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
