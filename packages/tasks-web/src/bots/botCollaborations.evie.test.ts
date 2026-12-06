import { describe, expect, it } from "vite-plus/test";
import { IsoDateTime, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import {
  TaskAgentId,
  TaskAgentRunId,
  TaskId,
  type Bot,
  type TaskAgentRun,
} from "@t3tools/tasks-contracts/v1";
import { buildBotCollaborations } from "./botCollaborations.ts";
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
});
