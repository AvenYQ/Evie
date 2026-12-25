import * as DateTime from "effect/DateTime";
import {
  IsoDateTime,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  TaskAgentId,
  TaskAgentRunId,
  TaskId,
  type Bot,
  type TaskAgentRun,
} from "@t3tools/tasks-contracts/v1";
import { describe, expect, it } from "vite-plus/test";
import { buildBotCollaborations } from "./botCollaborations.ts";
import {
  buildBotDialogueState,
  buildPendingTaskDialogueState,
  cleanInitiatorMessageText,
  cleanResponderMessageText,
  formatDialogueTimestamp,
  shouldShowTimestampDivider,
} from "./botConversationMessages.ts";

function makeBot(id: string, name: string, color: string): Bot {
  const agentId = TaskAgentId.make(id);
  const projectId = ProjectId.make("proj-1");
  return {
    agent: {
      id: agentId,
      projectId,
      name,
      enabled: true,
      startStatuses: ["todo"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: name,
        instructions: "Helpful",
        modelSelection: {
          instanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
        },
      },
      createdAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make(`thread-${id}`),
    projectId,
    allowedProjectIds: [projectId],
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

  it("builds a clean read-only single-bubble pending task dialogue without loading any main chat", () => {
    const pm = makeBot("agent-pm", "项目经理·小鲸鱼", "#38BDF8");
    const coder = makeBot("agent-coder", "八爪码农·小章鱼", "#8B6CE8");

    const queuedDialogue = buildPendingTaskDialogueState({
      currentBot: coder,
      peerBot: pm,
      peerName: pm.agent.name,
      direction: "incoming",
      pendingTaskBrief: {
        taskId: "task-queued",
        title: "修复协作条串台",
        description: "未开工任务严禁回退主聊天室。",
        statusLabel: "Queued",
        blockedReason: null,
        updatedAt: "2026-12-21T02:10:00.000Z",
      },
    });
    expect(queuedDialogue.initiator.name).toBe("项目经理·小鲸鱼");
    expect(queuedDialogue.responder.name).toBe("八爪码农·小章鱼");
    expect(queuedDialogue.isResponderWorking).toBe(false);
    expect(queuedDialogue.messages).toHaveLength(1);
    expect(queuedDialogue.messages[0]?.speaker.name).toBe("项目经理·小鲸鱼");
    expect(queuedDialogue.messages[0]?.text).toBe(
      "**修复协作条串台**\n\n未开工任务严禁回退主聊天室。",
    );
    expect(queuedDialogue.pendingFooter).toEqual({
      statusLabel: "Queued",
      blockedReason: null,
    });

    const blockedDialogue = buildPendingTaskDialogueState({
      currentBot: pm,
      peerBot: coder,
      peerName: coder.agent.name,
      direction: "outgoing",
      pendingTaskBrief: {
        taskId: "task-not-started",
        title: "后台跑全量门禁",
        description: null,
        statusLabel: "To Do",
        blockedReason: "This is a bot, and this task's project is not one of its projects.",
      },
    });
    expect(blockedDialogue.messages).toHaveLength(1);
    expect(blockedDialogue.messages[0]?.text).toBe("后台跑全量门禁");
    expect(blockedDialogue.pendingFooter?.blockedReason).toContain(
      "task's project is not one of its projects",
    );
  });

  it("isolates permanent Bot main-chat turns across PM, QA, and disjoint DINO views without leaking human private chats or other Bots' @Bot / MCP turns", () => {
    const pm = makeBot("agent-pm", "项目经理·小鲸鱼", "#38BDF8");
    const coder = makeBot("agent-coder", "八爪码农·小章鱼", "#8B6CE8");
    const qa = makeBot("agent-qa", "鹰眼挑刺·猫头鹰", "#E09F3E");
    const dino = makeBot("agent-dino", "发版护航·小恐龙", "#4E9A74");

    // Shared CODER permanent chat mixing ① human private chat, ② PM @CODER, ③ PM MCP, and ④ QA MCP.
    const turnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "human-u",
        ordinal: 1,
        runId: RunId.make("run-human"),
        type: "user_message",
        messageId: MessageId.make("msg-human-1"),
        text: "小章鱼，帮我私下查一下本地草稿配置，别同步给别人。",
      }),
      makeTurnItem({
        id: "human-a",
        ordinal: 2,
        runId: RunId.make("run-human"),
        type: "assistant_message",
        messageId: MessageId.make("msg-human-2"),
        text: "收到，本地私密草稿仅在咱们主聊处理。",
        streaming: false,
      }),
      makeTurnItem({
        id: "mention-u",
        ordinal: 3,
        runId: RunId.make("run-pm-mention"),
        type: "user_message",
        messageId: MessageId.make("msg-pm-mention-1"),
        // `@Bot` dispatched by BotMentions.mention uses `createdBy: "user", creationSource: "web"` with no `senderThreadId`.
        text: "@八爪码农·小章鱼 这轮返修几个文件？",
      }),
      makeTurnItem({
        id: "mention-a",
        ordinal: 4,
        runId: RunId.make("run-pm-mention"),
        type: "assistant_message",
        messageId: MessageId.make("msg-pm-mention-2"),
        text: "一共涉及 8 个核心模块文件。",
        streaming: false,
      }),
      makeTurnItem({
        id: "pm-u",
        ordinal: 5,
        runId: RunId.make("run-pm-mcp"),
        type: "user_message",
        messageId: MessageId.make("msg-pm-mcp-1"),
        senderThreadId: pm.threadId,
        text: "这版侧边栏 3D 动效预计多久能提测？",
      }),
      makeTurnItem({
        id: "pm-a",
        ordinal: 6,
        runId: RunId.make("run-pm-mcp"),
        type: "assistant_message",
        messageId: MessageId.make("msg-pm-mcp-2"),
        text: "已经改完正在跑前台自测，5 分钟内提测！",
        streaming: false,
      }),
      makeTurnItem({
        id: "qa-u",
        ordinal: 7,
        runId: RunId.make("run-qa-mcp"),
        type: "user_message",
        messageId: MessageId.make("msg-qa-mcp-1"),
        senderThreadId: qa.threadId,
        text: "请确认单测覆盖率。",
      }),
      makeTurnItem({
        id: "qa-a",
        ordinal: 8,
        runId: RunId.make("run-qa-mcp"),
        type: "assistant_message",
        messageId: MessageId.make("msg-qa-mcp-2"),
        text: "单测已全部补齐。",
        streaming: false,
      }),
      makeTurnItem({
        id: "human-live-u",
        ordinal: 9,
        runId: RunId.make("run-human-live"),
        type: "user_message",
        messageId: MessageId.make("msg-human-live-1"),
        text: "我现在单独在主聊问个新问题...",
      }),
    ];

    const projection = {
      thread: { id: coder.threadId },
      messages: [
        {
          id: MessageId.make("msg-human-1"),
          role: "user",
          runId: RunId.make("run-human"),
          text: "小章鱼，帮我私下查一下本地草稿配置，别同步给别人。",
        },
        {
          id: MessageId.make("msg-pm-mention-1"),
          role: "user",
          runId: RunId.make("run-pm-mention"),
          text: "@八爪码农·小章鱼 这轮返修几个文件？",
        },
        {
          id: MessageId.make("msg-pm-mcp-1"),
          role: "user",
          runId: RunId.make("run-pm-mcp"),
          senderThreadId: pm.threadId,
          text: "这版侧边栏 3D 动效预计多久能提测？",
        },
        {
          id: MessageId.make("msg-qa-mcp-1"),
          role: "user",
          runId: RunId.make("run-qa-mcp"),
          senderThreadId: qa.threadId,
          text: "请确认单测覆盖率。",
        },
        {
          id: MessageId.make("msg-human-live-1"),
          role: "user",
          runId: RunId.make("run-human-live"),
          text: "我现在单独在主聊问个新问题...",
        },
      ],
      turnItems,
      visibleTurnItems: turnItems.map((item) => ({ item, visibility: "local" as const })),
      runs: [
        { id: RunId.make("run-human"), ordinal: 1, status: "completed" },
        { id: RunId.make("run-pm-mention"), ordinal: 2, status: "completed" },
        { id: RunId.make("run-pm-mcp"), ordinal: 3, status: "completed" },
        { id: RunId.make("run-qa-mcp"), ordinal: 4, status: "completed" },
        { id: RunId.make("run-human-live"), ordinal: 5, status: "running" },
      ],
    } as unknown as OrchestrationV2ThreadProjection;

    const mentionOriginByMessageId = new Map<string, ThreadId>([["msg-pm-mention-1", pm.threadId]]);

    // 1. PM ↔ CODER perspective (outgoing & incoming): shows ONLY ② (PM @CODER) + ③ (PM MCP),
    //    strictly zero leakage of ① (human private chats / live status) or ④ (QA MCP).
    for (const pmView of [
      buildBotDialogueState(
        projection,
        { currentBot: pm, peerBot: coder, peerName: coder.agent.name, direction: "outgoing" },
        { mentionOriginByMessageId },
      ),
      buildBotDialogueState(
        projection,
        { currentBot: coder, peerBot: pm, peerName: pm.agent.name, direction: "incoming" },
        { mentionOriginByMessageId },
      ),
    ]) {
      expect(pmView.isResponderWorking).toBe(false);
      expect(pmView.endedWithoutReply).toBeNull();
      expect(pmView.closureStatus).toBe("replied");
      expect(pmView.messages.map((msg) => msg.text)).toEqual([
        "@八爪码农·小章鱼 这轮返修几个文件？",
        "一共涉及 8 个核心模块文件。",
        "这版侧边栏 3D 动效预计多久能提测？",
        "已经改完正在跑前台自测，5 分钟内提测！",
      ]);
      expect(pmView.messages.map((msg) => msg.speaker.name)).toEqual([
        "项目经理·小鲸鱼",
        "八爪码农·小章鱼",
        "项目经理·小鲸鱼",
        "八爪码农·小章鱼",
      ]);
    }

    // 2. QA ↔ CODER perspective (outgoing & incoming): shows ONLY ④ (QA MCP),
    //    strictly zero leakage of ① (human private chat), ② (PM @CODER), or ③ (PM MCP).
    for (const qaView of [
      buildBotDialogueState(
        projection,
        { currentBot: qa, peerBot: coder, peerName: coder.agent.name, direction: "outgoing" },
        { mentionOriginByMessageId },
      ),
      buildBotDialogueState(
        projection,
        { currentBot: coder, peerBot: qa, peerName: qa.agent.name, direction: "incoming" },
        { mentionOriginByMessageId },
      ),
    ]) {
      expect(qaView.isResponderWorking).toBe(false);
      expect(qaView.endedWithoutReply).toBeNull();
      expect(qaView.closureStatus).toBe("replied");
      expect(qaView.messages.map((msg) => msg.text)).toEqual([
        "请确认单测覆盖率。",
        "单测已全部补齐。",
      ]);
      expect(qaView.messages.map((msg) => msg.speaker.name)).toEqual([
        "鹰眼挑刺·猫头鹰",
        "八爪码农·小章鱼",
      ]);
    }

    // 3. Disjoint DINO ↔ CODER perspective (no direct messages, no @CODER):
    //    must render 0 messages and idle status, never leaking human chats or other Bots' turns.
    const dinoView = buildBotDialogueState(
      projection,
      { currentBot: dino, peerBot: coder, peerName: coder.agent.name, direction: "outgoing" },
      { mentionOriginByMessageId },
    );
    expect(dinoView.messages).toEqual([]);
    expect(dinoView.isResponderWorking).toBe(false);
    expect(dinoView.endedWithoutReply).toBeNull();
    expect(dinoView.closureStatus).toBeNull();

    // 4. Fallback when `mentionOriginByMessageId` is absent/empty (e.g. older server or RPC error):
    //    still NEVER leaks human private chat ① into PM or QA views, only matching explicit `senderThreadId`.
    const degradedPmView = buildBotDialogueState(projection, {
      currentBot: pm,
      peerBot: coder,
      peerName: coder.agent.name,
      direction: "outgoing",
    });
    expect(degradedPmView.isResponderWorking).toBe(false);
    expect(degradedPmView.messages.map((msg) => msg.text)).toEqual([
      "这版侧边栏 3D 动效预计多久能提测？",
      "已经改完正在跑前台自测，5 分钟内提测！",
    ]);
  });

  it("preserves continuation replies on attributed @Bot mentions without leaking them to unrelated Bot views", () => {
    const pm = makeBot("agent-pm", "项目经理·小鲸鱼", "#38BDF8");
    const coder = makeBot("agent-coder", "八爪码农·小章鱼", "#8B6CE8");
    const qa = makeBot("agent-qa", "鹰眼挑刺·猫头鹰", "#E09F3E");

    const turnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "cont-u",
        ordinal: 1,
        runId: RunId.make("run-initial"),
        type: "user_message",
        messageId: MessageId.make("msg-mention-cont"),
        text: "@八爪码农·小章鱼 请汇总全量验证结果。",
      }),
      makeTurnItem({
        id: "cont-a",
        ordinal: 2,
        runId: RunId.make("run-resumed"),
        type: "assistant_message",
        messageId: MessageId.make("msg-reply-resumed"),
        text: "额度恢复后续跑完成，8/8 门禁全部通过！",
        streaming: false,
      }),
    ];

    const projection = {
      thread: { id: coder.threadId },
      messages: [
        {
          id: MessageId.make("msg-mention-cont"),
          role: "user",
          runId: RunId.make("run-initial"),
          text: "@八爪码农·小章鱼 请汇总全量验证结果。",
        },
        {
          id: MessageId.make("limit-resume:1"),
          role: "user",
          runId: RunId.make("run-resumed"),
          text: "Continue where you left off.",
        },
      ],
      turnItems,
      visibleTurnItems: turnItems.map((item) => ({ item, visibility: "local" as const })),
      runs: [
        {
          id: RunId.make("run-initial"),
          ordinal: 1,
          userMessageId: MessageId.make("msg-mention-cont"),
          status: "interrupted",
        },
        {
          id: RunId.make("run-resumed"),
          ordinal: 2,
          userMessageId: MessageId.make("limit-resume:1"),
          usageLimitContinuationOfRunId: RunId.make("run-initial"),
          status: "completed",
        },
      ],
    } as unknown as OrchestrationV2ThreadProjection;

    const mentionOriginByMessageId = new Map<string, ThreadId>([["msg-mention-cont", pm.threadId]]);

    const pmState = buildBotDialogueState(
      projection,
      { currentBot: pm, peerBot: coder, peerName: coder.agent.name, direction: "outgoing" },
      { mentionOriginByMessageId },
    );
    expect(pmState.messages.map((msg) => msg.text)).toEqual([
      "@八爪码农·小章鱼 请汇总全量验证结果。",
      "额度恢复后续跑完成，8/8 门禁全部通过！",
    ]);
    expect(pmState.closureStatus).toBe("replied");

    const qaState = buildBotDialogueState(
      projection,
      { currentBot: qa, peerBot: coder, peerName: coder.agent.name, direction: "outgoing" },
      { mentionOriginByMessageId },
    );
    expect(qaState.messages).toEqual([]);
    expect(qaState.closureStatus).toBeNull();
  });

  it("wires buildBotCollaborations incoming direct-message cards end-to-end into buildBotDialogueState for both PM main chat and PM background task threads", () => {
    const pm = makeBot("bot:pm", "项目经理·小鲸鱼", "#38BDF8");
    const coder = makeBot("bot:coder", "八爪码农·小章鱼", "#8B6CE8");
    const qa = makeBot("bot:qa", "鹰眼挑刺·猫头鹰", "#E09F3E");
    const pmTaskRunThreadId = ThreadId.make("task-agent-pm-1");

    const pmTaskRun = {
      id: TaskAgentRunId.make("run-pm-task-1"),
      taskId: TaskId.make("task-pm-orchestrate"),
      agentId: pm.agent.id,
      threadId: pmTaskRunThreadId,
      status: "running",
      startedAt: IsoDateTime.make("2026-12-21T03:00:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    // Decoy 1: PM's permanent main chat (contains only human<->PM talk; would render [] if opened by mistake).
    const pmMainTurnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "pm-human-u",
        ordinal: 1,
        threadId: pm.threadId,
        runId: RunId.make("run-pm-human"),
        type: "user_message",
        messageId: MessageId.make("msg-pm-human-1"),
        text: "小鲸鱼，帮我盯紧第 1 阶段收口。",
      }),
      makeTurnItem({
        id: "pm-human-a",
        ordinal: 2,
        threadId: pm.threadId,
        runId: RunId.make("run-pm-human"),
        type: "assistant_message",
        messageId: MessageId.make("msg-pm-human-2"),
        text: "收到老大，马上找小章鱼同步进度。",
        streaming: false,
      }),
    ];
    const pmMainProjection = {
      thread: { id: pm.threadId },
      messages: [
        {
          id: MessageId.make("msg-pm-human-1"),
          role: "user",
          runId: RunId.make("run-pm-human"),
          text: "小鲸鱼，帮我盯紧第 1 阶段收口。",
        },
      ],
      turnItems: pmMainTurnItems,
      visibleTurnItems: pmMainTurnItems.map((item) => ({ item, visibility: "local" as const })),
      runs: [{ id: RunId.make("run-pm-human"), ordinal: 1, status: "completed" }],
    } as unknown as OrchestrationV2ThreadProjection;

    // Decoy 2: PM's background task run thread `task-agent-pm-1` (contains PM's secret task brief
    // and PM's own reply, which would be misattributed to CODER if targetThreadId pointed here!).
    const pmTaskTurnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "pm-task-u",
        ordinal: 1,
        threadId: pmTaskRunThreadId,
        runId: RunId.make("run-pm-bg"),
        type: "user_message",
        messageId: MessageId.make("task-agent-message:run-pm-bg"),
        text: "Assigned task:\n- title: PM 内部调度单\n\nDescription:\n绝密 PM 任务书，严禁泄露给小章鱼浮层。\n\nMetadata:\n(none)",
      }),
      makeTurnItem({
        id: "pm-task-a",
        ordinal: 2,
        threadId: pmTaskRunThreadId,
        runId: RunId.make("run-pm-bg"),
        type: "assistant_message",
        messageId: MessageId.make("msg-pm-bg-reply"),
        text: "这是 PM 自己的后台复盘总结，绝不能张冠李戴署名为八爪码农·小章鱼。",
        streaming: false,
      }),
    ];
    const pmTaskProjection = {
      thread: { id: pmTaskRunThreadId },
      messages: [],
      turnItems: pmTaskTurnItems,
      visibleTurnItems: pmTaskTurnItems.map((item) => ({ item, visibility: "local" as const })),
      runs: [{ id: RunId.make("run-pm-bg"), ordinal: 1, status: "completed" }],
    } as unknown as OrchestrationV2ThreadProjection;

    // Scenario A: PM sends direct message from PM main chat (`pm.threadId`) into `coder.threadId`.
    const coderScenarioATurnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "a-human-u",
        ordinal: 1,
        threadId: coder.threadId,
        runId: RunId.make("a-run-human"),
        type: "user_message",
        messageId: MessageId.make("a-msg-human"),
        text: "人类私聊草稿：勿外泄。",
      }),
      makeTurnItem({
        id: "a-human-a",
        ordinal: 2,
        threadId: coder.threadId,
        runId: RunId.make("a-run-human"),
        type: "assistant_message",
        messageId: MessageId.make("a-msg-human-reply"),
        text: "好的，私聊内容已隔离。",
        streaming: false,
      }),
      makeTurnItem({
        id: "a-pm-u",
        ordinal: 3,
        threadId: coder.threadId,
        runId: RunId.make("a-run-pm"),
        type: "user_message",
        messageId: MessageId.make("a-msg-pm"),
        senderThreadId: pm.threadId,
        text: "小章鱼，主聊直聊确认下 P1-B targetThreadId 修好了吗？",
        updatedAt: DateTime.makeUnsafe("2026-12-21T03:10:00.000Z"),
      }),
      makeTurnItem({
        id: "a-pm-a",
        ordinal: 4,
        threadId: coder.threadId,
        runId: RunId.make("a-run-pm"),
        type: "assistant_message",
        messageId: MessageId.make("a-msg-pm-reply"),
        text: "报告小鲸鱼，入向直聊已精准指向小章鱼主聊！",
        streaming: false,
        updatedAt: DateTime.makeUnsafe("2026-12-21T03:10:05.000Z"),
      }),
      makeTurnItem({
        id: "a-qa-u",
        ordinal: 5,
        threadId: coder.threadId,
        runId: RunId.make("a-run-qa"),
        type: "user_message",
        messageId: MessageId.make("a-msg-qa"),
        senderThreadId: qa.threadId,
        text: "猫头鹰探针：准备跑 R4 终验。",
        updatedAt: DateTime.makeUnsafe("2026-12-21T03:11:00.000Z"),
      }),
      makeTurnItem({
        id: "a-qa-a",
        ordinal: 6,
        threadId: coder.threadId,
        runId: RunId.make("a-run-qa"),
        type: "assistant_message",
        messageId: MessageId.make("a-msg-qa-reply"),
        text: "随时欢迎猫头鹰复验！",
        streaming: false,
        updatedAt: DateTime.makeUnsafe("2026-12-21T03:11:05.000Z"),
      }),
    ];
    const coderScenarioAProjection = {
      thread: { id: coder.threadId },
      messages: [
        {
          id: MessageId.make("a-msg-human"),
          role: "user",
          runId: RunId.make("a-run-human"),
          text: "人类私聊草稿：勿外泄。",
        },
        {
          id: MessageId.make("a-msg-pm"),
          role: "user",
          runId: RunId.make("a-run-pm"),
          senderThreadId: pm.threadId,
          text: "小章鱼，主聊直聊确认下 P1-B targetThreadId 修好了吗？",
        },
        {
          id: MessageId.make("a-msg-qa"),
          role: "user",
          runId: RunId.make("a-run-qa"),
          senderThreadId: qa.threadId,
          text: "猫头鹰探针：准备跑 R4 终验。",
        },
      ],
      turnItems: coderScenarioATurnItems,
      visibleTurnItems: coderScenarioATurnItems.map((item) => ({
        item,
        visibility: "local" as const,
      })),
      runs: [
        { id: RunId.make("a-run-human"), ordinal: 1, status: "completed" },
        { id: RunId.make("a-run-pm"), ordinal: 2, status: "completed" },
        { id: RunId.make("a-run-qa"), ordinal: 3, status: "completed" },
      ],
      subagents: [],
    } as unknown as OrchestrationV2ThreadProjection;

    const scenarioAThreads = new Map<ThreadId, OrchestrationV2ThreadProjection>([
      [pm.threadId, pmMainProjection],
      [pmTaskRunThreadId, pmTaskProjection],
      [coder.threadId, coderScenarioAProjection],
    ]);

    const scenarioACards = buildBotCollaborations({
      currentBot: coder,
      bots: [pm, coder, qa],
      tasks: [],
      runs: [],
      projection: coderScenarioAProjection,
    });
    const pmCardA = scenarioACards.find((card) => card.peerBot?.agent.id === pm.agent.id);
    expect(pmCardA).toBeDefined();
    expect(pmCardA?.direction).toBe("incoming");
    expect(pmCardA?.targetThreadId).toBe(coder.threadId);
    expect(pmCardA?.allowedOriginThreadIds).toContain(pm.threadId);

    // Feed card output verbatim into ConnectedBotThreadDialogue's lookup + buildBotDialogueState.
    const openedProjectionA = scenarioAThreads.get(pmCardA!.targetThreadId!);
    expect(openedProjectionA).toBe(coderScenarioAProjection);
    const dialogueA = buildBotDialogueState(openedProjectionA!, {
      currentBot: coder,
      peerBot: pmCardA!.peerBot,
      peerName: pmCardA!.peerName,
      direction: pmCardA!.direction,
      allowedOriginThreadIds: pmCardA!.allowedOriginThreadIds,
    });
    expect(dialogueA.closureStatus).toBe("replied");
    expect(
      dialogueA.messages.map((msg) => ({ speaker: msg.speaker.name, text: msg.text })),
    ).toEqual([
      {
        speaker: "项目经理·小鲸鱼",
        text: "小章鱼，主聊直聊确认下 P1-B targetThreadId 修好了吗？",
      },
      {
        speaker: "八爪码农·小章鱼",
        text: "报告小鲸鱼，入向直聊已精准指向小章鱼主聊！",
      },
    ]);

    // Scenario B: PM sends direct message from PM background task thread `task-agent-pm-1`.
    const coderScenarioBTurnItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "b-human-u",
        ordinal: 1,
        threadId: coder.threadId,
        runId: RunId.make("b-run-human"),
        type: "user_message",
        messageId: MessageId.make("b-msg-human"),
        text: "人类私聊敏感配置：API_KEY_DRAFT。",
      }),
      makeTurnItem({
        id: "b-human-a",
        ordinal: 2,
        threadId: coder.threadId,
        runId: RunId.make("b-run-human"),
        type: "assistant_message",
        messageId: MessageId.make("b-msg-human-reply"),
        text: "已保存在本地草稿。",
        streaming: false,
      }),
      makeTurnItem({
        id: "b-pm-task-u",
        ordinal: 3,
        threadId: coder.threadId,
        runId: RunId.make("b-run-pm-task"),
        type: "user_message",
        messageId: MessageId.make("b-msg-pm-task"),
        senderThreadId: pmTaskRunThreadId,
        text: "小章鱼，我是从后台调度线程发来的直聊：verify.sh 8/8 全绿了吗？",
        updatedAt: DateTime.makeUnsafe("2026-12-21T03:20:00.000Z"),
      }),
      makeTurnItem({
        id: "b-pm-task-a",
        ordinal: 4,
        threadId: coder.threadId,
        runId: RunId.make("b-run-pm-task"),
        type: "assistant_message",
        messageId: MessageId.make("b-msg-pm-task-reply"),
        text: "8/8 全绿通过，0 改动上游 apps/server/！",
        streaming: false,
        updatedAt: DateTime.makeUnsafe("2026-12-21T03:20:08.000Z"),
      }),
      makeTurnItem({
        id: "b-qa-u",
        ordinal: 5,
        threadId: coder.threadId,
        runId: RunId.make("b-run-qa"),
        type: "user_message",
        messageId: MessageId.make("b-msg-qa"),
        senderThreadId: qa.threadId,
        text: "QA 独立问询：浏览器回归跑了吗？",
        updatedAt: DateTime.makeUnsafe("2026-12-21T03:21:00.000Z"),
      }),
      makeTurnItem({
        id: "b-qa-a",
        ordinal: 6,
        threadId: coder.threadId,
        runId: RunId.make("b-run-qa"),
        type: "assistant_message",
        messageId: MessageId.make("b-msg-qa-reply"),
        text: "浏览器回归也全绿！",
        streaming: false,
        updatedAt: DateTime.makeUnsafe("2026-12-21T03:21:04.000Z"),
      }),
    ];
    const coderScenarioBProjection = {
      thread: { id: coder.threadId },
      messages: [
        {
          id: MessageId.make("b-msg-human"),
          role: "user",
          runId: RunId.make("b-run-human"),
          text: "人类私聊敏感配置：API_KEY_DRAFT。",
        },
        {
          id: MessageId.make("b-msg-pm-task"),
          role: "user",
          runId: RunId.make("b-run-pm-task"),
          senderThreadId: pmTaskRunThreadId,
          text: "小章鱼，我是从后台调度线程发来的直聊：verify.sh 8/8 全绿了吗？",
        },
        {
          id: MessageId.make("b-msg-qa"),
          role: "user",
          runId: RunId.make("b-run-qa"),
          senderThreadId: qa.threadId,
          text: "QA 独立问询：浏览器回归跑了吗？",
        },
      ],
      turnItems: coderScenarioBTurnItems,
      visibleTurnItems: coderScenarioBTurnItems.map((item) => ({
        item,
        visibility: "local" as const,
      })),
      runs: [
        { id: RunId.make("b-run-human"), ordinal: 1, status: "completed" },
        { id: RunId.make("b-run-pm-task"), ordinal: 2, status: "completed" },
        { id: RunId.make("b-run-qa"), ordinal: 3, status: "completed" },
      ],
      subagents: [],
    } as unknown as OrchestrationV2ThreadProjection;

    const scenarioBThreads = new Map<ThreadId, OrchestrationV2ThreadProjection>([
      [pm.threadId, pmMainProjection],
      [pmTaskRunThreadId, pmTaskProjection],
      [coder.threadId, coderScenarioBProjection],
    ]);

    const scenarioBCards = buildBotCollaborations({
      currentBot: coder,
      bots: [pm, coder, qa],
      tasks: [],
      runs: [pmTaskRun],
      projection: coderScenarioBProjection,
    });
    const pmCardB = scenarioBCards.find((card) => card.peerBot?.agent.id === pm.agent.id);
    expect(pmCardB).toBeDefined();
    expect(pmCardB?.direction).toBe("incoming");
    expect(pmCardB?.targetThreadId).toBe(coder.threadId);
    expect(pmCardB?.targetThreadId).not.toBe(pmTaskRunThreadId);
    expect(pmCardB?.allowedOriginThreadIds).toEqual([pm.threadId, pmTaskRunThreadId]);

    const openedProjectionB = scenarioBThreads.get(pmCardB!.targetThreadId!);
    expect(openedProjectionB).toBe(coderScenarioBProjection);
    const dialogueB = buildBotDialogueState(openedProjectionB!, {
      currentBot: coder,
      peerBot: pmCardB!.peerBot,
      peerName: pmCardB!.peerName,
      direction: pmCardB!.direction,
      allowedOriginThreadIds: pmCardB!.allowedOriginThreadIds,
    });
    expect(dialogueB.closureStatus).toBe("replied");
    expect(
      dialogueB.messages.map((msg) => ({ speaker: msg.speaker.name, text: msg.text })),
    ).toEqual([
      {
        speaker: "项目经理·小鲸鱼",
        text: "小章鱼，我是从后台调度线程发来的直聊：verify.sh 8/8 全绿了吗？",
      },
      {
        speaker: "八爪码农·小章鱼",
        text: "8/8 全绿通过，0 改动上游 apps/server/！",
      },
    ]);
  });

  it("collects per-turn work activity summaries (steps, counts, duration) and live in-progress actions for responder turns", () => {
    const whale = makeBot("agent-whale", "项目经理·小鲸鱼", "#38BDF8");
    const penguin = makeBot("agent-penguin", "材料把关·小企鹅", "#8B6CE8");

    const settledItems: OrchestrationV2TurnItem[] = [
      makeTurnItem({
        id: "act-u1",
        ordinal: 1,
        type: "user_message",
        messageId: MessageId.make("msg-u1"),
        text: "请核验 material-gate 新红线并更新本地记忆。",
        startedAt: DateTime.makeUnsafe("2026-12-25T01:00:00.000Z"),
        completedAt: DateTime.makeUnsafe("2026-12-25T01:00:00.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-12-25T01:00:00.000Z"),
      }),
      makeTurnItem({
        id: "act-s1",
        ordinal: 2,
        type: "file_search",
        pattern: "core.yaml",
        startedAt: DateTime.makeUnsafe("2026-12-25T01:00:05.000Z"),
        completedAt: DateTime.makeUnsafe("2026-12-25T01:00:08.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-12-25T01:00:08.000Z"),
      }),
      makeTurnItem({
        id: "act-c1",
        ordinal: 3,
        type: "command_execution",
        description: "Run material-gate checks",
        input: "python3 gate.py",
        startedAt: DateTime.makeUnsafe("2026-12-25T01:00:10.000Z"),
        completedAt: DateTime.makeUnsafe("2026-12-25T01:01:20.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-12-25T01:01:20.000Z"),
      }),
      makeTurnItem({
        id: "act-f1",
        ordinal: 4,
        type: "file_change",
        fileName: "rules/core.yaml",
        operation: "edit",
        startedAt: DateTime.makeUnsafe("2026-12-25T01:01:22.000Z"),
        completedAt: DateTime.makeUnsafe("2026-12-25T01:01:40.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-12-25T01:01:40.000Z"),
      }),
      makeTurnItem({
        id: "act-a1",
        ordinal: 5,
        type: "assistant_message",
        messageId: MessageId.make("msg-a1"),
        text: "已核实并记入 bot_remember。",
        streaming: false,
        startedAt: DateTime.makeUnsafe("2026-12-25T01:01:45.000Z"),
        completedAt: DateTime.makeUnsafe("2026-12-25T01:01:49.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-12-25T01:01:49.000Z"),
      }),
    ];

    const settled = buildBotDialogueState(
      {
        messages: [],
        turnItems: settledItems,
        visibleTurnItems: settledItems.map((item) => ({ item, visibility: "local" as const })),
        runs: [{ id: RunId.make("run-1"), ordinal: 1, status: "completed" }],
      } as unknown as OrchestrationV2ThreadProjection,
      {
        currentBot: penguin,
        peerBot: whale,
        peerName: whale.agent.name,
        direction: "incoming",
      },
    );

    expect(settled.messages).toHaveLength(2);
    expect(settled.messages[0]?.activity).toBeUndefined();
    const activity = settled.messages[1]?.activity;
    expect(activity).toBeDefined();
    expect(activity?.steps).toHaveLength(3);
    expect(activity?.counts).toEqual({ commands: 1, files: 1, searches: 1, tools: 0 });
    expect(activity?.durationMs).toBe(109_000);

    // Live run surfaces current running step in `liveActivity`.
    const liveItems: OrchestrationV2TurnItem[] = [
      settledItems[0]!,
      makeTurnItem({
        id: "act-live-cmd",
        ordinal: 2,
        type: "command_execution",
        status: "running",
        description: "Verify PPT deck typography",
        input: "python3 verify_ppt.py",
        startedAt: DateTime.makeUnsafe("2026-12-25T01:02:00.000Z"),
        completedAt: null,
        updatedAt: DateTime.makeUnsafe("2026-12-25T01:02:05.000Z"),
      }),
    ];
    const live = buildBotDialogueState(
      {
        messages: [],
        turnItems: liveItems,
        visibleTurnItems: liveItems.map((item) => ({ item, visibility: "local" as const })),
        runs: [{ id: RunId.make("run-1"), ordinal: 1, status: "running" }],
      } as unknown as OrchestrationV2ThreadProjection,
      {
        currentBot: penguin,
        peerBot: whale,
        peerName: whale.agent.name,
        direction: "incoming",
      },
    );

    expect(live.isResponderWorking).toBe(true);
    expect(live.liveActivity?.currentAction).toBe("Verify PPT deck typography");
    expect(live.liveActivity?.steps).toHaveLength(1);
  });
});
