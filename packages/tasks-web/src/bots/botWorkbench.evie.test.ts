import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
  TaskAgentId,
  TaskAgentRunId,
  TaskId,
  type Task,
  type TaskAgentRun,
} from "@t3tools/tasks-contracts/v1";
import { IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BOT_WORKBENCH_AUTO_OPEN_MIN_WIDTH,
  formatBotMemoryMarkdown,
  isBotWorkbenchDismissed,
  setBotWorkbenchDismissed,
  shouldAutoOpenBotWorkbench,
} from "./botWorkbenchPref.ts";
import {
  filterBotWorkbenchTasks,
  isTaskCompletedStatus,
  matchesFileCategory,
  mergeBotWorkbenchTasks,
  nextToggledTaskStatus,
  splitFilePath,
  splitTaskTagsAndBots,
} from "./botWorkbenchHelpers.ts";

describe("botWorkbenchPref & helpers", () => {
  beforeEach(() => {
    if (typeof window !== "undefined") {
      window.localStorage.clear();
    }
  });

  it("keeps the Bot cockpit closed by default so Bot chats open in serene assistant posture", () => {
    expect(
      shouldAutoOpenBotWorkbench({
        threadKey: "env-1:thread-bot-1",
        viewportWidth: BOT_WORKBENCH_AUTO_OPEN_MIN_WIDTH,
        isPanelOpen: false,
        surfaceCount: 0,
        closeRevision: 0,
      }),
    ).toBe(false);
  });

  it("does not auto-open on narrow viewports or when already closed/populated", () => {
    expect(
      shouldAutoOpenBotWorkbench({
        threadKey: "env-1:thread-bot-1",
        viewportWidth: 900,
        isPanelOpen: false,
        surfaceCount: 0,
        closeRevision: 0,
      }),
    ).toBe(false);

    expect(
      shouldAutoOpenBotWorkbench({
        threadKey: "env-1:thread-bot-1",
        viewportWidth: 1440,
        isPanelOpen: false,
        surfaceCount: 1,
        closeRevision: 0,
      }),
    ).toBe(false);

    expect(
      shouldAutoOpenBotWorkbench({
        threadKey: "env-1:thread-bot-1",
        viewportWidth: 1440,
        isPanelOpen: false,
        surfaceCount: 0,
        closeRevision: 1,
      }),
    ).toBe(false);
  });

  it("persists per-thread dismissal cleanly when localStorage is available", () => {
    if (typeof window === "undefined") return;
    setBotWorkbenchDismissed("env-1:thread-bot-2", true);
    expect(isBotWorkbenchDismissed("env-1:thread-bot-2")).toBe(true);
    expect(
      shouldAutoOpenBotWorkbench({
        threadKey: "env-1:thread-bot-2",
        viewportWidth: 1440,
        isPanelOpen: false,
        surfaceCount: 0,
        closeRevision: 0,
      }),
    ).toBe(false);

    setBotWorkbenchDismissed("env-1:thread-bot-2", false);
    expect(isBotWorkbenchDismissed("env-1:thread-bot-2")).toBe(false);
  });

  it("formats locked and learned memories as Orca-style MEMORY.md", () => {
    const md = formatBotMemoryMarkdown({
      botName: "VAVE 降本专家",
      role: "汽车开关 BOM 降本",
      entries: [
        {
          text: "所有弹片类降本必须标注盐雾测试周期",
          owner: "user",
          updatedAt: "2026-12-05T00:00:00Z",
        },
        { text: "A 供应商 PMMA MOQ 降至 5 万件", owner: "bot", updatedAt: "2026-12-05T01:00:00Z" },
      ],
    });
    expect(md).toContain("# VAVE 降本专家: MEMORY.md");
    expect(md).toContain("> 汽车开关 BOM 降本");
    expect(md).toContain("## Locked Rules (User)\n- 所有弹片类降本必须标注盐雾测试周期");
    expect(md).toContain("## Learned Facts (Bot)\n- A 供应商 PMMA MOQ 降至 5 万件");
  });

  it("merges, deduplicates, attaches latest runs, and filters bot tasks cleanly", () => {
    const t1 = TaskId.make("task-1");
    const t2 = TaskId.make("task-2");
    const taggedTask = {
      id: t1,
      title: "Audit Q4 BOM quotes",
      description: "Compare supplier A and B",
      output: "Saved 41.8w",
      status: "In Progress",
      tags: ["bot:agent-1", "vave"],
      audience: "agent",
      updatedAt: IsoDateTime.make("2026-12-05T02:00:00.000Z"),
      projectId: ProjectId.make("proj-1"),
    } as unknown as Task;

    const latestRun = {
      id: TaskAgentRunId.make("run-2"),
      taskId: t1,
      agentId: TaskAgentId.make("agent-1"),
      threadId: ThreadId.make("thread-run-2"),
      status: "running",
      startedAt: IsoDateTime.make("2026-12-05T02:05:00.000Z"),
      completedAt: null,
    } as unknown as TaskAgentRun;

    const merged = mergeBotWorkbenchTasks({
      taggedTasks: [taggedTask],
      threadTasks: [
        {
          id: t1,
          title: "Audit Q4 BOM quotes",
          status: "In Progress",
          tags: ["bot:agent-1", "vave"],
          audience: "agent",
          updatedAt: "2026-12-05T02:00:00.000Z",
        },
        {
          id: t2,
          title: "Confirm salt-spray test",
          description: "",
          output: null,
          status: "Done",
          tags: [],
          audience: "person",
          updatedAt: "2026-12-05T03:00:00.000Z",
        },
      ],
      runs: [latestRun],
    });

    expect(merged).toHaveLength(2);
    // Open tasks always sort before completed tasks
    expect(merged[0]?.id).toBe(t1);
    expect(merged[0]?.description).toBe("Compare supplier A and B");
    expect(merged[0]?.output).toBe("Saved 41.8w");
    expect(merged[0]?.latestRun?.threadId).toBe("thread-run-2");
    expect(merged[1]?.id).toBe(t2);

    expect(filterBotWorkbenchTasks(merged, "open").map((t) => t.id)).toEqual([t1]);
    expect(filterBotWorkbenchTasks(merged, "done").map((t) => t.id)).toEqual([t2]);
    expect(isTaskCompletedStatus("Done")).toBe(true);
    expect(isTaskCompletedStatus("In Progress")).toBe(false);
    expect(nextToggledTaskStatus("To Do")).toBe("Done");
    expect(nextToggledTaskStatus("Done")).toBe("To Do");
  });

  it("resolves internal bot:bot:<uuid> routing tags to real Bot names instead of raw UUIDs", () => {
    const auditBotId = TaskAgentId.make("bot:11ec31b8-4a2e-4614-a5d3-98edfd466674");
    const auditBot = {
      agent: {
        id: auditBotId,
        name: "文本审计专员",
      },
      appearance: { color: "purple" },
    } as unknown as import("@t3tools/tasks-contracts/v1").Bot;
    const botsByAgentId = new Map([[auditBotId as string, auditBot]]);

    const resolved = splitTaskTagsAndBots(
      [`bot:${auditBotId}`, "evie-agent-text-audit"],
      botsByAgentId,
    );
    expect(resolved.plainTags).toEqual(["evie-agent-text-audit"]);
    expect(resolved.assignedBots).toHaveLength(1);
    expect(resolved.assignedBots[0]?.bot?.agent.name).toBe("文本审计专员");

    // Also resolves missing-prefix tags and attaches active run's bot without duplicates.
    const withRun = splitTaskTagsAndBots(
      ["bot:11ec31b8-4a2e-4614-a5d3-98edfd466674", "evie-agent-text-audit"],
      botsByAgentId,
      auditBotId,
    );
    expect(withRun.assignedBots).toHaveLength(1);
    expect(withRun.assignedBots[0]?.bot?.agent.name).toBe("文本审计专员");

    // Deleted bots still never leak raw `#bot:bot:<uuid>` into plainTags.
    const missing = splitTaskTagsAndBots(["bot:bot:deleted-uuid", "vave"], botsByAgentId);
    expect(missing.plainTags).toEqual(["vave"]);
    expect(missing.assignedBots).toEqual([{ agentId: "bot:deleted-uuid", bot: null }]);
  });

  it("categorizes and splits workspace file paths accurately", () => {
    expect(matchesFileCategory("docs/SOUL.md", "docs")).toBe(true);
    expect(matchesFileCategory("vave/2026_台账.xlsx", "data")).toBe(true);
    expect(matchesFileCategory("src/App.tsx", "code")).toBe(true);
    expect(matchesFileCategory("src/App.tsx", "data")).toBe(false);
    expect(splitFilePath("vave/q4/台账.xlsx")).toEqual({ name: "台账.xlsx", dir: "vave/q4" });
    expect(splitFilePath("README.md")).toEqual({ name: "README.md", dir: "" });
  });
});
