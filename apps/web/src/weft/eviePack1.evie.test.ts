import { describe, expect, it } from "vite-plus/test";
import { RunId } from "@t3tools/contracts/baseSchemas";
import { BAYER_8X8, bayerCellAlpha, bayerThreshold, sampleOrganicDitherField } from "./ditherCells";
import { getDotMatrixCells, resolveDotMatrixPattern } from "./dotMatrixSignal.logic";
import {
  deriveSmartCapsuleBrief,
  extractSmartCapsuleCandidates,
  mergeSmartCapsuleModelResult,
} from "./evieSmartCapsule.logic";
import { formatDockElapsed, resolveEvieDockState, type DockRunMeta } from "./evieStatusDock.logic";

const EMPTY_META: DockRunMeta = {
  activeRunId: null,
  activeRunStartedAtMs: null,
  activeRunHasWork: false,
  activeRunIsWriting: false,
  latestRunFailed: false,
  latestRunId: null,
  latestUserMessageId: null,
  latestAssistantMessageId: null,
  latestRunChangedFiles: [],
  runningSubagents: [],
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
  });

  it("formats elapsed durations cleanly and hides sub-second noise", () => {
    expect(formatDockElapsed(0)).toBeNull();
    expect(formatDockElapsed(999)).toBeNull();
    expect(formatDockElapsed(1_000)).toBe("1s");
    expect(formatDockElapsed(45_200)).toBe("45s");
    expect(formatDockElapsed(60_000)).toBe("1m");
    expect(formatDockElapsed(125_000)).toBe("2m 5s");
  });
});

describe("evieSmartCapsule.logic", () => {
  it("prioritizes local preview URLs, user-facing documents, explicit choices, and diff actions", () => {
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
    expect(brief!.actions[0]).toMatchObject({
      kind: "open-url",
      label: "打开预览 :5733",
      payload: "http://127.0.0.1:5733/",
      primary: true,
    });
    expect(
      brief!.actions.some((a) => a.kind === "open-doc" && a.label.includes("架构评审报告.md")),
    ).toBe(true);
    expect(brief!.actions.some((a) => a.kind === "reply-choice" && a.label === "选方案 A")).toBe(
      true,
    );
    expect(brief!.actions.some((a) => a.kind === "reply-choice" && a.label === "选方案 B")).toBe(
      true,
    );
    expect(brief!.actions.some((a) => a.kind === "open-diff" && a.label === "查看改动 (2)")).toBe(
      true,
    );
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
  });

  it("grounds fast-model picks strictly against the verified candidate whitelist and preserves remaining deliverables", () => {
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
    expect(merged!.actions[0]).toMatchObject({
      kind: "open-doc",
      label: "打开方案文档",
      payload: "/tmp/方案.md",
      primary: true,
    });
    expect(merged!.actions.some((a) => a.label === "伪造文件")).toBe(false);
    expect(
      merged!.actions.some(
        (a) => a.kind === "reply-choice" && a.label === "直接删旧接口" && a.recommended === true,
      ),
    ).toBe(true);
    // Unpicked real local preview & diff deliverables stay accessible in the expanded drawer.
    expect(
      merged!.actions.some((a) => a.kind === "open-url" && a.payload === "http://127.0.0.1:5733/"),
    ).toBe(true);
    expect(merged!.actions.some((a) => a.kind === "open-diff")).toBe(true);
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
