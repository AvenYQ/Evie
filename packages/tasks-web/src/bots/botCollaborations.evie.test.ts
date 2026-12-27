import { describe, expect, it } from "vite-plus/test";
import { IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  TaskAgentId,
  TaskAgentRunId,
  TaskId,
  type Bot,
  type TaskAgentRun,
} from "@t3tools/tasks-contracts/v1";
import { buildBotCollaborations, resolveUnstartedBlockedReason } from "./botCollaborations.ts";
import type { WorkbenchTaskItem } from "./botWorkbenchHelpers.ts";

function makeBot(id: string, name: string, threadId: string, role = ""): Bot {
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
        role,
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
    threadId: ThreadId.make(threadId),
    projectId,
    allowedProjectIds: [projectId],
    appearance: {
      shape: "capsule",
      color: "purple",
      accessory: "none",
      avatarEngine: "openbot-fluffy",
      avatarIcon: "cloud",
      avatarColor: "#8B6CE8",
    },
    memoryMode: "evie",
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

describe("Evie Bot-to-Bot collaborations aggregator", () => {
  it("combines delegated bot runs, direct t3_thread_send calls, @Bot mentions, and subagents cleanly", () => {
    const lead = makeBot("bot:lead", "吏部尚书·蹇义", "thread-lead", "统筹协调");
    const auditor = makeBot(
      "bot:11ec31b8-4a2e-4614-a5d3-98edfd466674",
      "文本审计专员",
      "thread-auditor",
      "文本审计",
    );
    const designer = makeBot("bot:designer", "礼部尚书", "thread-designer", "方案撰写");

    const runId = TaskAgentRunId.make("run-audit-1");
    const runThreadId = ThreadId.make("thread-run-audit-1");
    const auditRun = {
      id: runId,
      taskId: TaskId.make("task-1"),
      agentId: auditor.agent.id,
      threadId: runThreadId,
      status: "running",
      startedAt: IsoDateTime.make("2026-12-05T10:00:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    const tasks: ReadonlyArray<WorkbenchTaskItem> = [
      {
        id: TaskId.make("task-1"),
        title: "[Evie文本审计-阶段1] 全量盘点",
        description: "请对提示词与工具描述进行全量盘点并给出替换方案",
        output: null,
        status: "In Progress",
        tags: [`bot:${auditor.agent.id}`, "evie-agent-text-audit"],
        audience: "agent",
        updatedAt: "2026-12-05T10:00:00.000Z",
        latestRun: auditRun,
      },
      // Lead's own background task is excluded from inter-bot collaborations.
      {
        id: TaskId.make("task-self"),
        title: "整理会议纪要",
        description: "自己后台跑",
        output: null,
        status: "In Progress",
        tags: [`bot:${lead.agent.id}`],
        audience: "agent",
        updatedAt: "2026-12-05T10:02:00.000Z",
      },
    ];

    const projection = {
      turnItems: [
        {
          type: "dynamic_tool",
          toolName: "t3_thread_send",
          status: "completed",
          input: {
            threadId: designer.threadId,
            message: "请帮忙把审计结论整理成正式汇报稿",
          },
          createdAt: "2026-12-05T09:50:00.000Z",
          updatedAt: "2026-12-05T09:50:05.000Z",
        },
        {
          type: "notification",
          source: {
            kind: "bot_mention",
            agentId: designer.agent.id,
            name: designer.agent.name,
            botThreadId: designer.threadId,
            step: "reply",
          },
          outcome: "completed",
          summary: `${designer.agent.name} replied`,
          detail: "初稿已完成，已同步至项目目录",
          createdAt: "2026-12-05T09:55:00.000Z",
          updatedAt: "2026-12-05T09:55:00.000Z",
        },
      ],
      subagents: [],
    } as unknown as Parameters<typeof buildBotCollaborations>[0]["projection"];

    const items = buildBotCollaborations({
      currentBot: lead,
      bots: [lead, auditor, designer],
      tasks,
      runs: [auditRun],
      projection,
    });

    // Live delegated run sorts first, then merged direct_message/mention with designer; self task excluded.
    expect(items).toHaveLength(2);
    expect(items[0]?.peerName).toBe("文本审计专员");
    expect(items[0]?.status).toBe("live");
    expect(items[0]?.targetThreadId).toBe(runThreadId);
    expect(items[0]?.peerChatThreadId).toBe(auditor.threadId);
    expect(items[0]?.sentPreview).toContain("全量盘点");

    expect(items[1]?.peerName).toBe("礼部尚书");
    expect(items[1]?.status).toBe("done");
    expect(items[1]?.targetThreadId).toBe(designer.threadId);
    expect(items[1]?.exchangeCount).toBe(2);
    expect(items[1]?.sentPreview).toContain("正式汇报稿");
    expect(items[1]?.replyPreview).toContain("初稿已完成");

    // Receiver Bot side (徐光启 / auditor): sees incoming live task from lead (张居正)!
    const incomingItems = buildBotCollaborations({
      currentBot: auditor,
      bots: [lead, auditor, designer],
      tasks: [
        {
          ...tasks[0]!,
          sourceThreadId: lead.threadId,
        },
      ],
      runs: [auditRun],
      projection: null,
    });
    expect(incomingItems).toHaveLength(1);
    expect(incomingItems[0]?.direction).toBe("incoming");
    expect(incomingItems[0]?.peerName).toBe("吏部尚书·蹇义");
    expect(incomingItems[0]?.status).toBe("live");
    expect(incomingItems[0]?.targetThreadId).toBe(runThreadId);
    expect(incomingItems[0]?.peerChatThreadId).toBe(lead.threadId);
  });

  it("localizes untitled subagent fallback through MessageResolver while defaulting to English", () => {
    const lead = makeBot("bot:lead", "吏部尚书·蹇义", "thread-lead", "统筹协调");
    const subagentProjection = {
      turnItems: [],
      subagents: [
        {
          childThreadId: ThreadId.make("thread-sub-1"),
          title: "   ",
          status: "running",
          prompt: "检查边界情况",
          result: null,
          progress: null,
          startedAt: "2026-12-05T11:00:00.000Z",
          updatedAt: "2026-12-05T11:00:00.000Z",
          completedAt: null,
        },
      ],
    } as unknown as Parameters<typeof buildBotCollaborations>[0]["projection"];

    const defaultItems = buildBotCollaborations({
      currentBot: lead,
      bots: [lead],
      tasks: [],
      runs: [],
      projection: subagentProjection,
    });
    expect(defaultItems).toHaveLength(1);
    expect(defaultItems[0]?.peerName).toBe("Subagent");
    expect(defaultItems[0]?.title).toBe("Subagent");

    const zhItems = buildBotCollaborations(
      {
        currentBot: lead,
        bots: [lead],
        tasks: [],
        runs: [],
        projection: subagentProjection,
      },
      ((message: unknown) => (message === "Subagent" ? "子智能体" : String(message))) as never,
    );
    expect(zhItems[0]?.peerName).toBe("子智能体");
    expect(zhItems[0]?.title).toBe("子智能体");
  });

  it("marks completed runs handed back as Needs Review as done instead of waiting/live", () => {
    const lead = makeBot("bot:lead", "内阁首辅·张居正", "thread-lead", "统筹协调");
    const xu = makeBot("bot:xu", "历局·徐光启", "thread-xu", "研发主官");

    const completedRun = (id: string, taskId: string, threadId: string) =>
      ({
        id: TaskAgentRunId.make(id),
        taskId: TaskId.make(taskId),
        agentId: xu.agent.id,
        threadId: ThreadId.make(threadId),
        status: "completed",
        startedAt: IsoDateTime.make("2026-12-06T01:20:00.000Z"),
        completedAt: IsoDateTime.make("2026-12-06T01:30:00.000Z"),
      }) as unknown as TaskAgentRun;

    const runReview = completedRun("run-review", "task-review", "thread-run-review");
    const runNeedsYou = completedRun("run-needs-you", "task-needs-you", "thread-run-needs-you");

    const items = buildBotCollaborations({
      currentBot: xu,
      bots: [lead, xu],
      tasks: [
        {
          id: TaskId.make("task-review"),
          title: "发版验收",
          description: "执行发版并交卷",
          output: "已正式发版上线",
          status: "Needs Review",
          tags: [`bot:${xu.agent.id}`],
          audience: "agent",
          sourceThreadId: lead.threadId,
          updatedAt: "2026-12-06T01:30:00.000Z",
          latestRun: runReview,
        },
        {
          id: TaskId.make("task-needs-you"),
          title: "待确认事项",
          description: "请确认选项",
          output: "需要确认部署目标",
          status: "Needs You",
          tags: [`bot:${xu.agent.id}`],
          audience: "agent",
          sourceThreadId: lead.threadId,
          updatedAt: "2026-12-06T01:25:00.000Z",
          latestRun: runNeedsYou,
        },
      ],
      runs: [runReview, runNeedsYou],
      projection: null,
    });

    const reviewItem = items.find((item) => item.targetThreadId === runReview.threadId);
    const needsYouItem = items.find((item) => item.targetThreadId === runNeedsYou.threadId);
    expect(reviewItem?.status).toBe("done");
    expect(needsYouItem?.status).toBe("waiting");
  });

  it("never falls back to origin or peer permanent main chat when a delegated task has not started yet", () => {
    const pm = makeBot("bot:pm", "项目经理·小鲸鱼", "bot-chat:pm", "项目经理");
    const coder: Bot = {
      ...makeBot("bot:coder", "八爪码农·小章鱼", "bot-chat:coder", "主力开发"),
      notStartedTask: {
        taskId: TaskId.make("task-blocked-perm"),
        title: "修复侧边栏 3D 动效",
        reason:
          "This is a bot, and this task's project is not one of its projects. Add the project in the bot's settings.",
        at: IsoDateTime.make("2026-12-21T02:00:05.000Z"),
      },
    };

    const queuedTask: WorkbenchTaskItem = {
      id: TaskId.make("task-queued-1"),
      title: "补齐协作卡片单测",
      description: "验证未开工卡片不串台。",
      output: "PM 备注：等上一单完成后自动接力，不是报错。",
      status: "Queued",
      tags: [`bot:${coder.agent.id}`],
      audience: "agent",
      sourceThreadId: pm.threadId,
      updatedAt: "2026-12-21T02:00:00.000Z",
    };

    expect(resolveUnstartedBlockedReason(queuedTask, coder)).toBeNull();

    const unstartedRefusedTask: WorkbenchTaskItem = {
      id: TaskId.make("task-blocked-perm"),
      title: "修复侧边栏 3D 动效",
      description: "激活 working 跳动与蓝光旋转。",
      output: null,
      status: "To Do",
      tags: [`bot:${coder.agent.id}`],
      audience: "agent",
      sourceThreadId: pm.threadId,
      updatedAt: "2026-12-21T02:00:04.000Z",
    };

    // 1. Outgoing view (from PM 小鲸鱼): targetThreadId MUST be null, never coder.threadId!
    const outgoing = buildBotCollaborations({
      currentBot: pm,
      bots: [pm, coder],
      tasks: [queuedTask, unstartedRefusedTask],
      runs: [],
      projection: null,
    });
    expect(outgoing).toHaveLength(2);
    for (const item of outgoing) {
      expect(item.targetThreadId).toBeNull();
      expect(item.peerChatThreadId).toBe(coder.threadId);
      expect(item.pendingTaskBrief).not.toBeNull();
    }
    const outgoingRefused = outgoing.find((item) => item.key === "task:task-blocked-perm");
    expect(outgoingRefused?.status).toBe("failed");
    expect(outgoingRefused?.pendingTaskBrief?.blockedReason).toContain(
      "task's project is not one of its projects",
    );

    const outgoingQueued = outgoing.find((item) => item.key === "task:task-queued-1");
    expect(outgoingQueued?.status).toBe("queued");
    expect(outgoingQueued?.pendingTaskBrief?.blockedReason).toBeNull();

    // 2. Incoming view (from Coder 小章鱼): targetThreadId MUST be null, never pm.threadId!
    const incoming = buildBotCollaborations({
      currentBot: coder,
      bots: [pm, coder],
      tasks: [queuedTask, unstartedRefusedTask],
      runs: [],
      projection: null,
    });
    expect(incoming).toHaveLength(2);
    for (const item of incoming) {
      expect(item.direction).toBe("incoming");
      expect(item.targetThreadId).toBeNull();
      expect(item.peerName).toBe("项目经理·小鲸鱼");
      expect(item.pendingTaskBrief).not.toBeNull();
    }
    const incomingRefused = incoming.find((item) => item.key === "task:task-blocked-perm");
    expect(incomingRefused?.status).toBe("failed");
    expect(incomingRefused?.pendingTaskBrief?.title).toBe("修复侧边栏 3D 动效");
    expect(incomingRefused?.pendingTaskBrief?.blockedReason).toContain(
      "task's project is not one of its projects",
    );

    const incomingQueued = incoming.find((item) => item.key === "task:task-queued-1");
    expect(incomingQueued?.status).toBe("queued");
    expect(incomingQueued?.pendingTaskBrief?.blockedReason).toBeNull();
  });

  it("targets currentBot.threadId for incoming direct messages, merges multi-thread origins stably, and never collides with outgoing direct cards", () => {
    const pm = makeBot("bot:pm", "项目经理·小鲸鱼", "bot-chat:pm", "项目经理");
    const coder = makeBot("bot:coder", "八爪码农·小章鱼", "bot-chat:coder", "主力开发");
    const pmRun1ThreadId = ThreadId.make("task-agent-pm-1");
    const pmRun2ThreadId = ThreadId.make("task-agent-pm-2");

    const pmRun1 = {
      id: TaskAgentRunId.make("run-pm-1"),
      taskId: TaskId.make("task-pm-1"),
      agentId: pm.agent.id,
      threadId: pmRun1ThreadId,
      status: "running",
      startedAt: IsoDateTime.make("2026-12-21T03:00:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    const pmRun2 = {
      id: TaskAgentRunId.make("run-pm-2"),
      taskId: TaskId.make("task-pm-2"),
      agentId: pm.agent.id,
      threadId: pmRun2ThreadId,
      status: "completed",
      startedAt: IsoDateTime.make("2026-12-21T02:50:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-21T02:55:00.000Z"),
    } as unknown as TaskAgentRun;

    const projection = {
      turnItems: [
        {
          type: "user_message",
          senderThreadId: pm.threadId,
          text: "小章鱼，P1-B 这单准备好了吗？",
          updatedAt: "2026-12-21T03:01:00.000Z",
        },
        {
          type: "user_message",
          senderThreadId: pmRun1ThreadId,
          text: "请顺便补上卡片到浮层的链式回归测试。",
          updatedAt: "2026-12-21T03:02:00.000Z",
        },
        {
          type: "dynamic_tool",
          toolName: "t3_thread_send",
          status: "completed",
          input: {
            threadId: pm.threadId,
            message: "已补齐链式单测并跑绿全套门禁。",
          },
          updatedAt: "2026-12-21T03:03:00.000Z",
        },
      ],
      subagents: [],
    } as unknown as Parameters<typeof buildBotCollaborations>[0]["projection"];

    const items = buildBotCollaborations({
      currentBot: coder,
      bots: [pm, coder],
      tasks: [],
      runs: [pmRun1, pmRun2],
      projection,
    });

    expect(items).toHaveLength(2);
    const incomingCard = items.find((item) => item.direction === "incoming");
    const outgoingCard = items.find((item) => item.direction === "outgoing");

    expect(incomingCard).toBeDefined();
    expect(incomingCard?.kind).toBe("direct_message");
    expect(incomingCard?.targetThreadId).toBe(coder.threadId);
    expect(incomingCard?.peerChatThreadId).toBe(pm.threadId);
    expect(incomingCard?.exchangeCount).toBe(2);
    expect(incomingCard?.replyPreview).toContain("链式回归测试");
    expect(incomingCard?.allowedOriginThreadIds).toEqual([
      pm.threadId,
      pmRun1ThreadId,
      pmRun2ThreadId,
    ]);

    expect(outgoingCard).toBeDefined();
    expect(outgoingCard?.kind).toBe("direct_message");
    expect(outgoingCard?.targetThreadId).toBe(pm.threadId);
    expect(outgoingCard?.peerChatThreadId).toBe(pm.threadId);
  });

  it("associates Bot-backed subagents with their peerBot via subagent.bot identity even when childThreadId is an ephemeral subagent thread", () => {
    const pm = makeBot("bot:pm", "项目经理·小鲸鱼", "bot-chat:pm", "项目经理");
    const owl = makeBot("bot:owl", "鹰眼挑刺·猫头鹰", "bot-chat:owl", "视觉与质量挑刺");
    const ephemeralChildThreadId = ThreadId.make("subagent-thread-owl-ephemeral");

    const projection = {
      turnItems: [],
      subagents: [
        {
          id: "node-subagent-owl",
          childThreadId: ephemeralChildThreadId,
          bot: {
            agentId: owl.agent.id,
            name: owl.agent.name,
          },
          status: "running",
          title: "鹰眼挑刺·猫头鹰: 复审 PPT 第 3-5 页",
          prompt: "复审 PPT 第 3-5 页",
          result: null,
          progress: "正在检查第 4 页字号对比度",
          startedAt: "2026-12-21T05:12:00.000Z",
          updatedAt: "2026-12-21T05:12:05.000Z",
          completedAt: null,
        },
      ],
    } as unknown as Parameters<typeof buildBotCollaborations>[0]["projection"];

    const items = buildBotCollaborations({
      currentBot: pm,
      bots: [pm, owl],
      tasks: [],
      runs: [],
      projection,
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: `thread:${ephemeralChildThreadId}`,
      kind: "subagent",
      direction: "outgoing",
      status: "live",
      peerBot: owl,
      peerName: owl.agent.name,
      peerChatThreadId: owl.threadId,
      targetThreadId: ephemeralChildThreadId,
    });
  });

  it("resolves incoming delegated tasks from a peer Bot's task-run thread and never labels a receiver Bot as coming from itself", () => {
    const panda = makeBot("bot:panda", "材料主笔·小熊猫", "bot-chat:panda", "材料主笔");
    const penguin = makeBot("bot:penguin", "材料把关·小企鹅", "bot-chat:penguin", "材料把关");
    const pandaRunThreadId = ThreadId.make("run-thread-panda-1");
    const penguinRunThreadId = ThreadId.make("run-thread-penguin-1");
    const standaloneRunThreadId = ThreadId.make("run-thread-penguin-standalone");

    const pandaRun = {
      id: TaskAgentRunId.make("run-panda-1"),
      taskId: TaskId.make("task-panda-parent"),
      agentId: panda.agent.id,
      threadId: pandaRunThreadId,
      status: "running",
      startedAt: IsoDateTime.make("2026-12-25T05:00:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    const penguinRunFromPanda = {
      id: TaskAgentRunId.make("run-penguin-1"),
      taskId: TaskId.make("task-review-1"),
      agentId: penguin.agent.id,
      threadId: penguinRunThreadId,
      status: "running",
      startedAt: IsoDateTime.make("2026-12-25T05:05:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    const standaloneRun = {
      id: TaskAgentRunId.make("run-penguin-2"),
      taskId: TaskId.make("task-standalone-2"),
      agentId: penguin.agent.id,
      threadId: standaloneRunThreadId,
      status: "running",
      startedAt: IsoDateTime.make("2026-12-25T05:06:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    const items = buildBotCollaborations({
      currentBot: penguin,
      bots: [panda, penguin],
      tasks: [
        {
          id: TaskId.make("task-review-1"),
          title: "复审终稿 PPT",
          description: "请用 material-gate 门禁核验。",
          output: null,
          status: "In Progress",
          tags: [`bot:${penguin.agent.id}`],
          audience: "agent",
          sourceThreadId: pandaRunThreadId,
          updatedAt: "2026-12-25T05:05:00.000Z",
          latestRun: penguinRunFromPanda,
        },
        {
          id: TaskId.make("task-standalone-2"),
          title: "定时自检任务",
          description: "后台触发。",
          output: null,
          status: "In Progress",
          tags: [`bot:${penguin.agent.id}`],
          audience: "agent",
          sourceThreadId: null,
          updatedAt: "2026-12-25T05:06:00.000Z",
          latestRun: standaloneRun,
        },
      ],
      runs: [pandaRun, penguinRunFromPanda, standaloneRun],
      projection: null,
    });

    const fromPanda = items.find((item) => item.targetThreadId === penguinRunThreadId);
    expect(fromPanda).toBeDefined();
    expect(fromPanda?.peerBot?.agent.id).toBe(panda.agent.id);
    expect(fromPanda?.peerName).toBe("材料主笔·小熊猫");

    const standalone = items.find((item) => item.targetThreadId === standaloneRunThreadId);
    expect(standalone).toBeDefined();
    expect(standalone?.peerBot).toBeNull();
    expect(standalone?.peerName).toBe("Background task");
    expect(standalone?.peerName).not.toBe("材料把关·小企鹅");
  });

  it("surfaces live room-dispatched and self-assigned background task runs in the Bot's main chat footer instead of hiding them", () => {
    const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "bot-chat:whale", "项目经理");
    const roomRunThreadId = ThreadId.make("run-thread-whale-room-1");
    const selfRunThreadId = ThreadId.make("run-thread-whale-self-1");

    const roomRun = {
      id: TaskAgentRunId.make("run-whale-room-1"),
      taskId: TaskId.make("task-whale-room-1"),
      agentId: whale.agent.id,
      threadId: roomRunThreadId,
      status: "running",
      startedAt: IsoDateTime.make("2026-12-27T01:55:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    const selfRun = {
      id: TaskAgentRunId.make("run-whale-self-1"),
      taskId: TaskId.make("task-whale-self-1"),
      agentId: whale.agent.id,
      threadId: selfRunThreadId,
      status: "running",
      startedAt: IsoDateTime.make("2026-12-27T01:56:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    const items = buildBotCollaborations({
      currentBot: whale,
      bots: [whale],
      tasks: [
        {
          id: TaskId.make("task-whale-room-1"),
          title: "盘点最新版开关年度规划PPT并出图示化改版蓝图",
          description: "从群聊派发的只读盘点任务。",
          output: null,
          status: "In Progress",
          tags: [`bot:${whale.agent.id}`],
          audience: "agent",
          sourceThreadId: whale.threadId,
          sourceRoomTitle: "文档交付组",
          updatedAt: "2026-12-27T01:55:00.000Z",
          latestRun: roomRun,
        },
        {
          id: TaskId.make("task-whale-self-1"),
          title: "整理季度总结",
          description: "后台自执行。",
          output: null,
          status: "In Progress",
          tags: [`bot:${whale.agent.id}`],
          audience: "agent",
          sourceThreadId: whale.threadId,
          updatedAt: "2026-12-27T01:56:00.000Z",
          latestRun: selfRun,
        },
      ],
      runs: [roomRun, selfRun],
      projection: null,
    });

    const roomItem = items.find((item) => item.targetThreadId === roomRunThreadId);
    expect(roomItem).toBeDefined();
    expect(roomItem?.direction).toBe("incoming");
    expect(roomItem?.status).toBe("live");
    expect(roomItem?.peerName).toBe("文档交付组");

    const selfItem = items.find((item) => item.targetThreadId === selfRunThreadId);
    expect(selfItem).toBeDefined();
    expect(selfItem?.direction).toBe("incoming");
    expect(selfItem?.status).toBe("live");
    expect(selfItem?.peerName).toBe("Background task");
  });
});
