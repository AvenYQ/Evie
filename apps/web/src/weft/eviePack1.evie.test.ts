import { describe, expect, it } from "vite-plus/test";
import { RunId } from "@t3tools/contracts/baseSchemas";
import { BAYER_8X8, bayerCellAlpha, bayerThreshold, sampleOrganicDitherField } from "./ditherCells";
import { getDotMatrixCells, resolveDotMatrixPattern } from "./dotMatrixSignal.logic";
import {
  deriveSmartCapsuleBrief,
  extractSmartCapsuleCandidates,
  formatMiddleTruncatedStem,
  mergeSmartCapsuleModelResult,
} from "./evieSmartCapsule.logic";
import {
  formatDockElapsed,
  resolveEvieDockState,
  selectDockRunMeta,
  type DockRunMeta,
} from "./evieStatusDock.logic";

const EMPTY_META: DockRunMeta = {
  activeRunId: null,
  activeRunStartedAtMs: null,
  activeRunHasWork: false,
  activeRunIsWriting: false,
  latestRunFailed: false,
  latestRunId: null,
  latestRunCompletedAtMs: null,
  latestUserMessageId: null,
  latestAssistantMessageId: null,
  latestRunChangedFiles: [],
  runningSubagents: [],
  activeTasks: [],
};

describe("dotMatrixSignal.logic", () => {
  it("maps work entry icons to distinct 3x3 LED patterns with clean non-empty resting shapes", () => {
    expect(resolveDotMatrixPattern("brain")).toBe("think");
    expect(resolveDotMatrixPattern("search")).toBe("look");
    expect(resolveDotMatrixPattern("terminal")).toBe("command");
    expect(resolveDotMatrixPattern("bot")).toBe("wait");
    expect(resolveDotMatrixPattern("wrench")).toBe("work");
    expect(resolveDotMatrixPattern("check")).toBe("done");
    expect(resolveDotMatrixPattern("x")).toBe("fail");

    for (const pattern of ["think", "look", "work", "command", "wait", "compact"] as const) {
      const cells = getDotMatrixCells(pattern);
      expect(cells).toHaveLength(9);
      expect(cells.some((cell) => cell.livePhase !== null)).toBe(true);
      expect(cells.some((cell) => cell.restLit)).toBe(true);
    }
  });
});

describe("evieStatusDock.logic", () => {
  it("prioritizes blocking approval > user input > failure > preparing > calm 3-stage progress > smart assist > recently done", () => {
    const sampleBrief = deriveSmartCapsuleBrief({
      sourceId: "msg-1",
      assistantText: "已启动预览 http://127.0.0.1:5733 ，可直接查看。",
      changedFiles: [],
      latestRunFailed: false,
      locale: "zh-CN",
    });
    expect(sampleBrief).not.toBeNull();

    const approval = resolveEvieDockState({
      phase: "running",
      isPreparingWorktree: true,
      pendingApprovalCount: 1,
      childApprovalCount: 2,
      pendingUserInputCount: 1,
      runMeta: {
        ...EMPTY_META,
        activeRunId: RunId.make("run-1"),
        activeRunHasWork: true,
        latestRunFailed: true,
      },
      recentlyDone: { elapsedMs: 5_000 },
      smartBrief: sampleBrief,
    });
    expect(approval?.kind).toBe("approval");
    expect(approval?.avatarState).toBe("waiting");
    expect(approval?.progressStage).toBeNull();
    expect(approval?.count).toBe(3);

    const userInput = resolveEvieDockState({
      phase: "running",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 1,
      runMeta: EMPTY_META,
      recentlyDone: null,
      smartBrief: sampleBrief,
    });
    expect(userInput?.kind).toBe("input");
    expect(userInput?.avatarState).toBe("waiting");

    const blocked = resolveEvieDockState({
      phase: "ready",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 0,
      runMeta: { ...EMPTY_META, latestRunFailed: true },
      recentlyDone: null,
      smartBrief: sampleBrief,
    });
    expect(blocked?.kind).toBe("blocked");
    expect(blocked?.avatarState).toBe("blocked");

    // Stage 1: thinking before any tool work begins.
    const thinking = resolveEvieDockState({
      phase: "running",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 0,
      runMeta: { ...EMPTY_META, activeRunId: RunId.make("run-1") },
      recentlyDone: null,
      smartBrief: sampleBrief,
    });
    expect(thinking?.kind).toBe("thinking");
    expect(thinking?.progressStage).toBe(1);
    expect(thinking?.detail).toBeNull();

    // Stage 2: calm working state across tool calls (never leaks tool/folder labels).
    const working = resolveEvieDockState({
      phase: "running",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 0,
      runMeta: {
        ...EMPTY_META,
        activeRunId: RunId.make("run-1"),
        activeRunHasWork: true,
        activeRunStartedAtMs: Date.parse("2027-01-01T10:00:00.000Z"),
      },
      recentlyDone: null,
      smartBrief: sampleBrief,
    });
    expect(working?.kind).toBe("working");
    expect(working?.avatarState).toBe("working");
    expect(working?.progressStage).toBe(2);
    expect(working?.detail).toBeNull();

    // Stage 2 (subagents): waiting on active subagents.
    const waitingSubs = resolveEvieDockState({
      phase: "running",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 0,
      runMeta: {
        ...EMPTY_META,
        activeRunId: RunId.make("run-1"),
        activeRunHasWork: true,
        runningSubagents: [{ id: "sub-1", title: "Codebase Researcher" }],
      },
      recentlyDone: null,
      smartBrief: sampleBrief,
    });
    expect(waitingSubs?.kind).toBe("waiting-subagents");
    expect(waitingSubs?.progressStage).toBe(2);
    expect(waitingSubs?.count).toBe(1);

    // Stage 3: streaming reply text.
    const writing = resolveEvieDockState({
      phase: "running",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 0,
      runMeta: {
        ...EMPTY_META,
        activeRunId: RunId.make("run-1"),
        activeRunHasWork: true,
        activeRunIsWriting: true,
      },
      recentlyDone: null,
      smartBrief: sampleBrief,
    });
    expect(writing?.kind).toBe("writing");
    expect(writing?.progressStage).toBe(3);

    const assist = resolveEvieDockState({
      phase: "ready",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 0,
      runMeta: EMPTY_META,
      recentlyDone: { elapsedMs: 3_000 },
      smartBrief: sampleBrief,
    });
    expect(assist?.kind).toBe("assist");
    expect(assist?.avatarState).toBe("done");
    expect(assist?.smartBrief?.actions[0]?.kind).toBe("open-url");

    const done = resolveEvieDockState({
      phase: "ready",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 0,
      runMeta: EMPTY_META,
      recentlyDone: { elapsedMs: 65_000 },
      smartBrief: null,
    });
    expect(done?.kind).toBe("done");
    expect(done?.avatarState).toBe("done");
    expect(done?.detail).toBe("1m 5s");

    const idle = resolveEvieDockState({
      phase: "ready",
      isPreparingWorktree: false,
      pendingApprovalCount: 0,
      childApprovalCount: 0,
      pendingUserInputCount: 0,
      runMeta: EMPTY_META,
      recentlyDone: null,
      smartBrief: null,
    });
    expect(idle).toBeNull();

    // Unarmed historical idle threads stay quiet even with prior failures or smart briefs,
    // while live processes (running / approval / input) still wake immediately.
    expect(
      resolveEvieDockState({
        phase: "ready",
        isPreparingWorktree: false,
        pendingApprovalCount: 0,
        childApprovalCount: 0,
        pendingUserInputCount: 0,
        runMeta: { ...EMPTY_META, latestRunFailed: true },
        recentlyDone: null,
        smartBrief: sampleBrief,
        armed: false,
      }),
    ).toBeNull();
    expect(
      resolveEvieDockState({
        phase: "ready",
        isPreparingWorktree: false,
        pendingApprovalCount: 1,
        childApprovalCount: 0,
        pendingUserInputCount: 0,
        runMeta: EMPTY_META,
        recentlyDone: null,
        smartBrief: sampleBrief,
        armed: false,
      })?.kind,
    ).toBe("approval");
  });

  it("formats elapsed durations cleanly and hides sub-second noise", () => {
    expect(formatDockElapsed(0)).toBeNull();
    expect(formatDockElapsed(999)).toBeNull();
    expect(formatDockElapsed(1_000)).toBe("1s");
    expect(formatDockElapsed(45_200)).toBe("45s");
    expect(formatDockElapsed(60_000)).toBe("1m");
    expect(formatDockElapsed(125_000)).toBe("2m 5s");
  });

  it("ignores a finished 4/4 task checklist from a previous run when a new run starts, and shows only the active run's tasks", () => {
    const run1 = RunId.make("run-prev");
    const run2 = RunId.make("run-next");
    const staleStructure = {
      runs: [
        {
          id: run1,
          ordinal: 1,
          status: "completed",
          startedAt: null,
          requestedAt: null,
          completedAt: null,
        },
        {
          id: run2,
          ordinal: 2,
          status: "running",
          startedAt: null,
          requestedAt: null,
          completedAt: null,
        },
      ],
      turnItems: [],
      plans: [
        {
          id: "plan-prev",
          runId: run1,
          reportedByRunId: run1,
          kind: "todo_list",
          status: "active",
          steps: [
            { id: "1", text: "Commit", status: "completed" },
            { id: "2", text: "Push", status: "completed" },
            { id: "3", text: "Build", status: "completed" },
            { id: "4", text: "Verify", status: "completed" },
          ],
        },
      ],
    };

    const metaNewRun = selectDockRunMeta(staleStructure as never);
    expect(metaNewRun.activeRunId).toBe(run2);
    expect(metaNewRun.activeTasks).toEqual([]);

    // Once the active run itself reports/updates a checklist, it appears immediately.
    const liveStructure = {
      ...staleStructure,
      plans: [
        {
          ...staleStructure.plans[0]!,
          reportedByRunId: run2,
          steps: [
            { id: "1", text: "Step 1", status: "completed" },
            { id: "2", text: "Step 2", status: "running" },
            { id: "3", text: "Step 3", status: "pending" },
          ],
        },
      ],
    };
    const metaLivePlan = selectDockRunMeta(liveStructure as never);
    expect(metaLivePlan.activeTasks).toHaveLength(3);
    expect(metaLivePlan.activeTasks[1]?.status).toBe("running");
  });
});

describe("evieSmartCapsule.logic", () => {
  it("prioritizes blocking explicit choices first, followed by local previews and deliverable docs while excluding source code files", () => {
    const brief = deriveSmartCapsuleBrief({
      sourceId: "msg-42",
      assistantText: [
        "已完成改版并通过验证，你可以在 `http://127.0.0.1:5733` 直接查看效果。",
        "详细方案已写入 [架构评审报告.md](file:///Users/demo/docs/%E6%9E%B6%E6%9E%84%E8%AF%84%E5%AE%A1%E6%8A%A5%E5%91%8A.md)。",
        "- **方案 A（推荐，原地展开胶囊）**：把审批收进胶囊",
        "- **方案 B（极简纯状态）**：保留原贴边卡片",
        "改动尚未提交，验收没问题后我可以提交。",
      ].join("\n\n"),
      changedFiles: ["apps/web/src/weft/EvieStatusDock.tsx", "docs/spec.pdf"],
      latestRunFailed: false,
      locale: "zh-CN",
    });

    expect(brief).not.toBeNull();
    expect(brief!.summary).toContain("已完成改版并通过验证");
    // Blocking 2-way choices lead so the collapsed capsule immediately surfaces the decision.
    expect(brief!.actions[0]).toMatchObject({
      kind: "reply-choice",
      label: "选方案 A",
      primary: true,
    });
    expect(brief!.actions[1]).toMatchObject({
      kind: "reply-choice",
      label: "选方案 B",
    });
    expect(
      brief!.actions.some(
        (a) =>
          a.kind === "open-url" &&
          a.label === "打开预览" &&
          a.detail === "127.0.0.1:5733" &&
          a.payload === "http://127.0.0.1:5733/",
      ),
    ).toBe(true);
    expect(
      brief!.actions.some(
        (a) => a.kind === "open-doc" && a.label === "架构评审报告.md" && a.tone === "markdown",
      ),
    ).toBe(true);
    // Strict 4-action cap keeps the capsule crisp.
    expect(brief!.actions.length).toBeLessThanOrEqual(4);
  });

  it("stays quiet for plain conversational replies and small routine code edits without deliverables", () => {
    expect(
      deriveSmartCapsuleBrief({
        sourceId: "msg-chat",
        assistantText: "好的，我已经明白了你的想法。",
        changedFiles: [],
        latestRunFailed: false,
        locale: "zh-CN",
      }),
    ).toBeNull();

    expect(
      deriveSmartCapsuleBrief({
        sourceId: "msg-small-edit",
        assistantText: "已修正 [EvieStatusDock.tsx](/tmp/EvieStatusDock.tsx) 的缩进。",
        changedFiles: ["apps/web/src/weft/EvieStatusDock.tsx"],
        latestRunFailed: false,
        locale: "zh-CN",
      }),
    ).toBeNull();

    // Real-world regression: quoted / unquoted / changelog / past-tense mentions of 方案 A / 方案 B must NEVER emit fake choices.
    const changelogBrief = deriveSmartCapsuleBrief({
      sourceId: "msg-changelog-regression",
      assistantText: [
        "本批已完成：",
        "- 修复从窄胶囊切到「选方案 A / 选方案 B」时首帧只显示「选方案」三个字的宽度测量 bug。",
        "- 也修复了无引号的选方案 A / 选方案 B 样式。",
        "- 测试覆盖了 `方案 A` 和 `方案 B` 的样式。",
        "- 之前我们对比过方案 A 和方案 B，最终落地了方案 A。",
      ].join("\n"),
      changedFiles: [],
      latestRunFailed: false,
      locale: "zh-CN",
    });
    expect(changelogBrief).toBeNull();
  });

  it("filters out incidental source files (.ts/.tsx) and generic wrap-up filler on finalized release replies", () => {
    const assistantText = [
      "Evie 0.1.19 夜间版已提交并发布，自动更新可用。",
      "包含 [BotSidebar.tsx](/repo/apps/web/BotSidebar.tsx) 改动与 [BotService.ts](/repo/apps/server/BotService.ts) 变更。",
      "Release: https://github.com/evie/app/releases/tag/v0.1.19-nightly.20270102.47510",
    ].join("\n");
    const changedFiles = ["apps/web/BotSidebar.tsx", "apps/server/BotService.ts"];

    const candidates = extractSmartCapsuleCandidates({
      assistantText,
      changedFiles,
      locale: "zh-CN",
    });
    // Incidental source code links (.tsx / .ts) must never enter candidates.
    expect(candidates.some((c) => c.kind === "open-file")).toBe(false);
    expect(candidates.map((c) => c.id)).toEqual(["U1", "D1"]);

    const baseBrief = deriveSmartCapsuleBrief({
      sourceId: "msg-release",
      assistantText,
      changedFiles,
      latestRunFailed: false,
      locale: "zh-CN",
    });
    // Finalized release distills down to 1 single deliverable: 查看 Release (no TSX, no stale diff).
    expect(baseBrief).not.toBeNull();
    expect(baseBrief!.actions).toHaveLength(1);
    expect(baseBrief!.actions[0]).toMatchObject({
      kind: "open-url",
      label: "查看 Release",
      primary: true,
    });

    const merged = mergeSmartCapsuleModelResult({
      sourceId: "msg-release",
      baseBrief,
      candidates,
      modelResult: {
        headline: "Evie 0.1.19 夜间版已发布",
        picks: [{ candidateId: "U1", label: "查看 Release" }],
        suggestions: [
          {
            kind: "fill-prompt",
            label: "讨论其余事情",
            detail: "发版完成，继续讨论接下来的事项",
            replyText: "发版完成，继续讨论接下来的事项",
            recommended: true,
          },
        ],
      },
    });
    expect(merged).not.toBeNull();
    expect(merged!.actions).toHaveLength(1);
    expect(merged!.actions[0]?.label).toBe("查看 Release");
  });

  it("grounds fast-model picks strictly against the verified candidate whitelist, leads with blocking choices, and preserves core deliverables", () => {
    const assistantText =
      "已完成调研，预览在 http://127.0.0.1:5733 ，详细文档见 [方案.md](/tmp/方案.md)。你要直接删旧接口还是保留兼容？";
    const changedFiles = ["apps/web/src/weft/EvieStatusDock.tsx"];
    const baseBrief = deriveSmartCapsuleBrief({
      sourceId: "msg-ai-1",
      assistantText,
      changedFiles,
      latestRunFailed: false,
      locale: "zh-CN",
    });
    const candidates = extractSmartCapsuleCandidates({
      assistantText,
      changedFiles,
      locale: "zh-CN",
    });

    expect(candidates.map((c) => c.id)).toEqual(["U1", "F1", "D1"]);

    const merged = mergeSmartCapsuleModelResult({
      sourceId: "msg-ai-1",
      baseBrief,
      candidates,
      modelResult: {
        headline: "方案与预览已就绪，待确认是否删除旧接口",
        picks: [
          { candidateId: "F1", label: "打开方案文档", detail: "方案.md" },
          { candidateId: "FAKE99", label: "伪造文件" },
        ],
        suggestions: [
          {
            kind: "reply-choice",
            label: "直接删旧接口",
            detail: "无兼容包袱",
            replyText: "直接删旧接口，不用留兼容层。",
            recommended: true,
          },
          {
            kind: "reply-choice",
            label: "保留一层兼容",
            replyText: "先保留一层兼容过渡。",
          },
        ],
      },
    });

    expect(merged).not.toBeNull();
    expect(merged!.refinedByModel).toBe(true);
    expect(merged!.summary).toBe("方案与预览已就绪，待确认是否删除旧接口");
    // Blocking 2-way decision leads ahead of secondary picks.
    expect(merged!.actions[0]).toMatchObject({
      kind: "reply-choice",
      label: "直接删旧接口",
      recommended: true,
      primary: true,
    });
    expect(merged!.actions[1]).toMatchObject({
      kind: "reply-choice",
      label: "保留一层兼容",
    });
    expect(merged!.actions.some((a) => a.label === "伪造文件")).toBe(false);
    expect(
      merged!.actions.some(
        (a) => a.kind === "open-doc" && a.label === "方案文档" && a.payload === "/tmp/方案.md",
      ),
    ).toBe(true);
    // Unpicked real local preview deliverable stays accessible, while unpicked diff is not forced back in.
    expect(
      merged!.actions.some((a) => a.kind === "open-url" && a.payload === "http://127.0.0.1:5733/"),
    ).toBe(true);
    expect(merged!.actions.some((a) => a.kind === "open-diff")).toBe(false);
  });

  it("preserves clean document extensions inline without noisy format tags and middle-truncates long stems", () => {
    const brief = deriveSmartCapsuleBrief({
      sourceId: "msg-docx",
      assistantText:
        "报告已生成 [sample-report-2027.docx](/tmp/sample-report-2027.docx) 与 [quarterly-financial-summary-final-2027.xlsx](/tmp/quarterly-financial-summary-final-2027.xlsx)。",
      changedFiles: [],
      latestRunFailed: false,
      locale: "zh-CN",
    });

    expect(brief).not.toBeNull();
    expect(brief!.actions[0]).toMatchObject({
      kind: "open-doc",
      label: "sample-report-2027.docx",
      tone: "word",
      payload: "/tmp/sample-report-2027.docx",
    });
    expect(brief!.actions[1]).toMatchObject({
      kind: "open-doc",
      tone: "sheet",
      payload: "/tmp/quarterly-financial-summary-final-2027.xlsx",
    });
    expect(brief!.actions[1]!.label).toContain("…");
    expect(brief!.actions[1]!.label.endsWith("2027.xlsx")).toBe(true);
    expect(formatMiddleTruncatedStem("short-doc", 24)).toBe("short-doc");
  });
});

describe("ditherCells", () => {
  it("builds a normalized 64-level 8x8 Bayer matrix and bounded organic field", () => {
    expect(BAYER_8X8).toHaveLength(8);
    const flat = BAYER_8X8.flat();
    expect(flat).toHaveLength(64);
    expect(new Set(flat).size).toBe(64);
    expect(Math.min(...flat)).toBeGreaterThan(0);
    expect(Math.max(...flat)).toBeLessThan(1);
    expect(bayerThreshold(9, 10)).toBe(bayerThreshold(1, 2));

    const near = bayerCellAlpha(0, 32, 0, 0);
    const far = bayerCellAlpha(32, 32, 0, 0);
    expect(near).toBeGreaterThan(far);

    for (let i = 0; i < 16; i += 1) {
      const value = sampleOrganicDitherField(i, i * 2, i * 0.3);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});
