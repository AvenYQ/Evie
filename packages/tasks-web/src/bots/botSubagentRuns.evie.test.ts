import { describe, expect, it } from "vite-plus/test";
import { IsoDateTime, NodeId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  TaskAgentId,
  TaskAgentRunId,
  TaskId,
  type BotSubagentRunSummary,
  type TaskAgentRun,
} from "@t3tools/tasks-contracts/v1";
import {
  isBotSubagentRunActive,
  mergeBotBackgroundRuns,
  resolveBotSubagentRunTitle,
  sortBotSubagentRuns,
  visibleFooterBotSubagentRuns,
} from "./botSubagentRuns.ts";

function makeSubagentRun(overrides: Partial<BotSubagentRunSummary> = {}): BotSubagentRunSummary {
  return {
    childThreadId: ThreadId.make("thread:child-1"),
    originThreadId: ThreadId.make("thread:origin-1"),
    projectId: ProjectId.make("project:v9"),
    triggerKind: "user_direct",
    taskId: NodeId.make("node:task-1"),
    status: "running",
    startedAt: IsoDateTime.make("2026-12-25T06:00:00.000Z"),
    completedAt: null,
    originTitle: "智界V9竞品开关调研",
    projectTitle: "EHV 竞品调研",
    taskTitle: "项目经理·小鲸鱼: 确认各车型是否需要车主手册复核",
    promptPreview: "你来处理这个事情，确认各车型是否需要车主手册复核",
    resultPreview: null,
    ...overrides,
  };
}

describe("botSubagentRuns helpers", () => {
  it("prioritizes active running subagents ahead of newer settled runs", () => {
    const runningOld = makeSubagentRun({
      childThreadId: ThreadId.make("thread:running-old"),
      status: "running",
      startedAt: IsoDateTime.make("2026-12-25T05:00:00.000Z"),
      completedAt: null,
    });
    const completedNew = makeSubagentRun({
      childThreadId: ThreadId.make("thread:completed-new"),
      status: "completed",
      startedAt: IsoDateTime.make("2026-12-25T06:10:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-25T06:15:00.000Z"),
    });
    const failedOlder = makeSubagentRun({
      childThreadId: ThreadId.make("thread:failed-older"),
      status: "failed",
      startedAt: IsoDateTime.make("2026-12-25T04:00:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-25T04:05:00.000Z"),
    });

    expect(isBotSubagentRunActive("running")).toBe(true);
    expect(isBotSubagentRunActive("finalizing:reply")).toBe(true);
    expect(isBotSubagentRunActive("completed")).toBe(false);

    const sorted = sortBotSubagentRuns([failedOlder, completedNew, runningOld]);
    expect(sorted.map((run) => run.childThreadId)).toEqual([
      "thread:running-old",
      "thread:completed-new",
      "thread:failed-older",
    ]);
  });

  it("shows only active runs on non-empty main chats and up to 3 recent runs on empty main chats", () => {
    const running = makeSubagentRun({
      childThreadId: ThreadId.make("thread:running"),
      status: "running",
      completedAt: null,
    });
    const settled = [1, 2, 3, 4].map((index) =>
      makeSubagentRun({
        childThreadId: ThreadId.make(`thread:done-${String(index)}`),
        status: "completed",
        startedAt: IsoDateTime.make(`2026-12-25T0${String(index)}:00:00.000Z`),
        completedAt: IsoDateTime.make(`2026-12-25T0${String(index)}:10:00.000Z`),
      }),
    );

    // Active run always shows regardless of whether the main chat has history.
    expect(
      visibleFooterBotSubagentRuns([...settled, running], false).map((r) => r.childThreadId),
    ).toEqual(["thread:running"]);
    expect(
      visibleFooterBotSubagentRuns([...settled, running], true).map((r) => r.childThreadId),
    ).toEqual(["thread:running"]);

    // Once settled, non-empty main chats stay quiet while empty chats show top 3 newest runs.
    expect(visibleFooterBotSubagentRuns(settled, false)).toEqual([]);
    expect(visibleFooterBotSubagentRuns(settled, true).map((r) => r.childThreadId)).toEqual([
      "thread:done-4",
      "thread:done-3",
      "thread:done-2",
    ]);
  });

  it("strips duplicate bot prefixes and falls back from taskTitle to promptPreview to fallbackLabel", () => {
    expect(
      resolveBotSubagentRunTitle(
        {
          taskTitle: "项目经理·小鲸鱼: 确认各车型是否需要车主手册复核",
          promptPreview: "备用提示词",
        },
        "项目经理·小鲸鱼",
        "跨对话任务",
      ),
    ).toBe("确认各车型是否需要车主手册复核");

    expect(
      resolveBotSubagentRunTitle(
        {
          taskTitle: "项目经理·小鲸鱼",
          promptPreview: "项目经理·小鲸鱼：帮我梳理智界 V9 开关清单",
        },
        "项目经理·小鲸鱼",
        "跨对话任务",
      ),
    ).toBe("帮我梳理智界 V9 开关清单");

    expect(
      resolveBotSubagentRunTitle(
        { taskTitle: null, promptPreview: null },
        "项目经理·小鲸鱼",
        "跨对话任务",
      ),
    ).toBe("跨对话任务");
  });

  it("merges task agent runs and cross-thread subagent runs with active work first", () => {
    const completedTaskRun = {
      id: TaskAgentRunId.make("run:task-done"),
      taskId: TaskId.make("task:1"),
      agentId: TaskAgentId.make("bot:pm"),
      threadId: ThreadId.make("thread:task-done"),
      status: "completed",
      startedAt: IsoDateTime.make("2026-12-25T06:20:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-25T06:25:00.000Z"),
    } as unknown as TaskAgentRun;

    const runningSubagent = makeSubagentRun({
      childThreadId: ThreadId.make("thread:sub-live"),
      status: "running",
      startedAt: IsoDateTime.make("2026-12-25T06:00:00.000Z"),
      completedAt: null,
    });

    const completedSubagent = makeSubagentRun({
      childThreadId: ThreadId.make("thread:sub-done"),
      status: "completed",
      startedAt: IsoDateTime.make("2026-12-25T06:30:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-25T06:35:00.000Z"),
    });

    const merged = mergeBotBackgroundRuns([completedTaskRun], [completedSubagent, runningSubagent]);
    expect(merged.map((entry) => `${entry.kind}:${entry.threadId}`)).toEqual([
      "subagent_run:thread:sub-live",
      "subagent_run:thread:sub-done",
      "task_run:thread:task-done",
    ]);
  });
});
