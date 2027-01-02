import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import {
  resetBotAvatarProximityForTests,
  resetBotsStoreForTests,
  seedTasksWebEnvironmentForTests,
} from "@t3tools/tasks-web/bots";
import type { TasksWebRpcClient } from "@t3tools/tasks-web/rpc";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { useState } from "react";
import { createPortal } from "react-dom";
import { environmentThreadDetails } from "../state/threads";
import { fakeTimers, render } from "../../test/render";
import {
  clearEvieSmartCapsuleCacheForTest,
  setEvieAssistTransportForTest,
} from "./evieAssistClient";
import { EvieDitherWaitingSurface } from "./EvieDitherMedia";
import { EvieDockUserInputFooter } from "./EvieDockUserInputFooter";
import { deriveSmartCapsuleBrief } from "./evieSmartCapsule.logic";
import { EvieStatusDock, resetEvieDockSessionForTest } from "./EvieStatusDock";
import { EVIE_DOCK_DONE_HOLD_MS } from "./evieStatusDock.logic";

describe("EvieStatusDock Smart Capsule droplet physics and Bayer dither media surfaces", () => {
  it("keeps one persistent droplet frame, morphs width/height upward from the pinned bar, clears blocking approvals, closes on outside press, and hides cleanly when idle", async () => {
    using _clock = fakeTimers();
    const onStop = vi.fn();
    let capturedDecisionHost: HTMLDivElement | null = null;

    await using screen = await render(
      <div style={{ width: "640px", position: "relative", paddingTop: "260px" }}>
        <div data-chat-composer-overlay="true" style={{ position: "relative" }}>
          <div style={{ position: "relative" }}>
            <EvieStatusDock
              threadRef={null}
              phase="ready"
              isPreparingWorktree={false}
              pendingApprovalCount={0}
              pendingUserInputCount={0}
              smartBriefOverride={null}
            />
            <div style={{ height: "96px" }} />
          </div>
        </div>
      </div>,
      { router: false },
    );

    const overlay = screen.container.querySelector<HTMLElement>(
      '[data-chat-composer-overlay="true"]',
    )!;
    const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
    const frame = dock.querySelector<HTMLElement>('[data-evie-dock-part="frame"]')!;
    const baselineOverlayHeight = overlay.getBoundingClientRect().height;
    expect(dock).not.toBeNull();
    expect(dock.dataset.dockVisible).toBeUndefined();
    expect(dock.inert).toBe(true);

    // Active thinking phase reveals the SAME persistent frame with 32px centered Bloub avatar & stage 1/3.
    await screen.rerender(
      <div style={{ width: "640px", position: "relative", paddingTop: "260px" }}>
        <div data-chat-composer-overlay="true" style={{ position: "relative" }}>
          <div style={{ position: "relative" }}>
            <EvieStatusDock
              threadRef={null}
              phase="running"
              isPreparingWorktree={false}
              pendingApprovalCount={0}
              pendingUserInputCount={0}
              onStop={onStop}
              smartBriefOverride={null}
            />
            <div style={{ height: "96px" }} />
          </div>
        </div>
      </div>,
    );

    expect(dock.dataset.dockVisible).toBe("true");
    expect(dock.dataset.dockKind).toBe("thinking");
    expect(dock.dataset.dockAvatarState).toBe("thinking");
    expect(
      dock.querySelector<HTMLElement>('[data-evie-dock-part="progress"]')?.dataset.dockStage,
    ).toBe("1");

    const header = dock.querySelector<HTMLElement>('[data-evie-dock-part="header"]')!;
    const avatar = dock.querySelector<HTMLElement>('[data-evie-dock-part="avatar"]')!;
    const title = dock.querySelector<HTMLElement>('[data-evie-dock-part="title"]')!;
    const robot = dock.querySelector<HTMLElement>("[data-evie-robot]")!;

    expect(robot.dataset.evieEngine).toBe("bloub-matrix");
    expect(robot.style.width).toBe("32px");
    expect(robot.style.height).toBe("32px");
    expect(frame.querySelector("svg[data-evie-dot-matrix]")).toBeNull();

    // Wait for ResizeObserver / MutationObserver to apply exact measured pixel width & height.
    await vi.waitFor(() => {
      expect(Number.parseFloat(frame.style.width)).toBeGreaterThan(80);
      expect(Number.parseFloat(frame.style.height)).toBe(40);
    });
    // Overlay height NEVER mutates when the capsule appears (zero background timeline shift).
    expect(overlay.getBoundingClientRect().height).toBe(baselineOverlayHeight);

    const dockRect = dock.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const avatarRect = avatar.getBoundingClientRect();
    const titleRect = title.getBoundingClientRect();

    // Strict geometric centering inside the 40px standalone droplet bar.
    expect(
      Math.abs(avatarRect.top + avatarRect.height / 2 - (headerRect.top + headerRect.height / 2)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(titleRect.top + titleRect.height / 2 - (headerRect.top + headerRect.height / 2)),
    ).toBeLessThanOrEqual(1.5);
    expect(
      Math.abs(frameRect.left + frameRect.width / 2 - (dockRect.left + dockRect.width / 2)),
    ).toBeLessThanOrEqual(1.5);

    // With no tasks or subagents, never show an empty expandable drawer — expose inline Stop directly.
    expect(dock.querySelector('[data-evie-dock-part="toggle"]')).toBeNull();
    const inlineStop = dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="inline-stop"]');
    expect(inlineStop).not.toBeNull();
    inlineStop!.click();
    expect(onStop).toHaveBeenCalledTimes(1);

    // Blocking approval expands in-place, raises overlay clearance to protect last message, and ignores outside clicks.
    await screen.rerender(
      <div style={{ width: "640px", position: "relative", paddingTop: "260px" }}>
        <div data-chat-composer-overlay="true" style={{ position: "relative" }}>
          <div style={{ position: "relative" }}>
            <EvieStatusDock
              threadRef={null}
              phase="running"
              isPreparingWorktree={false}
              pendingApprovalCount={2}
              pendingUserInputCount={0}
              decisionHostRef={(node) => {
                capturedDecisionHost = node;
                if (node && node.childElementCount === 0) {
                  const stub = node.ownerDocument.createElement("div");
                  stub.style.height = "120px";
                  node.append(stub);
                }
              }}
              smartBriefOverride={null}
            />
            <div style={{ height: "96px" }} />
          </div>
        </div>
      </div>,
    );
    expect(dock.dataset.dockKind).toBe("approval");
    expect(dock.dataset.dockAvatarState).toBe("waiting");
    expect(dock.dataset.dockDecision).toBe("true");
    expect(dock.dataset.dockExpanded).toBe("true");
    expect(capturedDecisionHost).not.toBeNull();

    await vi.waitFor(() => {
      expect(Number.parseFloat(frame.style.height)).toBeGreaterThan(120);
    });
    // Even blocking approvals float without mutating overlay height (zero background text jump/drop).
    expect(overlay.getBoundingClientRect().height).toBe(baselineOverlayHeight);

    // Outside click does NOT dismiss a blocking approval card.
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(dock.dataset.dockExpanded).toBe("true");

    // User can explicitly collapse the decision panel without unmounting its portal host.
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="toggle"]')!.click();
    await vi.waitFor(() => {
      expect(dock.dataset.dockExpanded).toBeUndefined();
    });
    expect(dock.querySelector<HTMLElement>('[data-evie-dock-part="decision-body"]')?.hidden).toBe(
      true,
    );
    expect(dock.querySelector('[data-evie-dock-part="decision-portal"]')).not.toBeNull();

    // Transitioning back to ready without smart brief triggers done celebration then hides cleanly on the same frame.
    await screen.rerender(
      <div style={{ width: "640px", position: "relative", paddingTop: "260px" }}>
        <div data-chat-composer-overlay="true" style={{ position: "relative" }}>
          <div style={{ position: "relative" }}>
            <EvieStatusDock
              threadRef={null}
              phase="ready"
              isPreparingWorktree={false}
              pendingApprovalCount={0}
              pendingUserInputCount={0}
              smartBriefOverride={null}
            />
            <div style={{ height: "96px" }} />
          </div>
        </div>
      </div>,
    );
    expect(dock.dataset.dockKind).toBe("done");
    expect(dock.dataset.dockAvatarState).toBe("done");

    vi.advanceTimersByTime(EVIE_DOCK_DONE_HOLD_MS + 100);
    await vi.waitFor(() => {
      expect(dock.dataset.dockVisible).toBeUndefined();
      expect(overlay.getBoundingClientRect().height).toBe(baselineOverlayHeight);
    });
    // Same persistent frame element stayed mounted throughout the entire lifecycle.
    expect(screen.container.querySelector('[data-evie-dock-part="frame"]')).toBe(frame);
  });

  it("displays live 3/5 task progress ratio while running and expands upward into the full checklist + Stop control (closing on outside press)", async () => {
    const onStop = vi.fn();
    const threadRef = {
      environmentId: EnvironmentId.make("env-task-dock"),
      threadId: ThreadId.make("thread-task-dock"),
    };
    const activeRunId = RunId.make("run-tasks");
    const mockStructure = {
      runs: [
        {
          id: activeRunId,
          ordinal: 1,
          status: "running",
          startedAt: null,
          requestedAt: null,
        },
      ],
      turnItems: [
        {
          id: "tool-1",
          runId: activeRunId,
          type: "command_execution",
          status: "running",
        },
      ],
      plans: [
        {
          id: "plan-1",
          runId: activeRunId,
          reportedByRunId: activeRunId,
          kind: "todo_list",
          status: "active",
          steps: [
            { id: "s1", text: "第一步已完成", status: "completed" },
            { id: "s2", text: "第二步已完成", status: "completed" },
            { id: "s3", text: "第三步已完成", status: "completed" },
            { id: "s4", text: "第四步进行中", status: "running" },
            { id: "s5", text: "第五步待处理", status: "pending" },
          ],
        },
      ],
    };

    const structureSpy = vi
      .spyOn(environmentThreadDetails, "structureValueAtom")
      .mockImplementation(((_ref: unknown, select: (s: unknown) => unknown) =>
        Atom.make(select(mockStructure))) as never);

    try {
      await using screen = await render(
        <div style={{ width: "640px", position: "relative", paddingTop: "260px" }}>
          <EvieStatusDock
            threadRef={threadRef}
            phase="running"
            isPreparingWorktree={false}
            pendingApprovalCount={0}
            pendingUserInputCount={0}
            onStop={onStop}
            smartBriefOverride={null}
          />
        </div>,
        { router: false },
      );

      const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
      const frame = dock.querySelector<HTMLElement>('[data-evie-dock-part="frame"]')!;
      const header = dock.querySelector<HTMLElement>('[data-evie-dock-part="header"]')!;

      expect(dock.dataset.dockKind).toBe("working");
      expect(header.querySelector('[data-evie-dock-part="task-ratio"]')?.textContent).toBe("3/5");

      await vi.waitFor(() => {
        expect(Number.parseFloat(frame.style.height)).toBe(40);
      });
      const collapsedWidth = Number.parseFloat(frame.style.width);

      // Expand droplet upward to reveal full 5-step task checklist + header Stop button.
      dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="toggle"]')!.click();
      await vi.waitFor(() => {
        expect(dock.dataset.dockExpanded).toBe("true");
        expect(Number.parseFloat(frame.style.width)).toBeGreaterThan(collapsedWidth);
        expect(Number.parseFloat(frame.style.height)).toBeGreaterThan(100);
      });

      const detailsEl = dock.querySelector<HTMLElement>('[data-evie-dock-part="details"]')!;
      expect(detailsEl.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        header.getBoundingClientRect().top + 1.5,
      );
      const taskRows = detailsEl.querySelectorAll<HTMLElement>('[data-evie-dock-part="task-row"]');
      expect(taskRows.length).toBe(5);
      expect(taskRows[3]!.dataset.evieDockTaskStatus).toBe("running");
      expect(taskRows[3]!.textContent).toContain("第四步进行中");

      // Outside pointer press closes the task drawer cleanly.
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      await vi.waitFor(() => {
        expect(dock.dataset.dockExpanded).toBeUndefined();
        expect(Number.parseFloat(frame.style.height)).toBe(40);
      });

      // Re-open and verify Stop button triggers onStop.
      dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="toggle"]')!.click();
      await vi.waitFor(() => {
        expect(dock.querySelector('[data-evie-dock-part="stop-button"]')).not.toBeNull();
      });
      dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="stop-button"]')!.click();
      expect(onStop).toHaveBeenCalledTimes(1);
    } finally {
      structureSpy.mockRestore();
    }
  });

  it("surfaces minimalist Smart Assist actions with unified expand pill, moves summary into the expanded bottom bar without duplication, sends directly on click (or prefills on Shift+click), and dismisses cleanly", async () => {
    const onSendPrompt = vi.fn();
    const onFillPrompt = vi.fn();
    const brief = deriveSmartCapsuleBrief({
      sourceId: "msg-smart",
      assistantText: [
        "新版本已部署在 http://127.0.0.1:5733 ，说明文档见 [设计方案.md](/tmp/设计方案.md)。",
        "请选择 **方案 A（原地展开）** 还是 **方案 B（极简模式）**。",
      ].join("\n\n"),
      changedFiles: ["apps/web/src/weft/EvieStatusDock.tsx"],
      latestRunFailed: false,
      locale: "zh-CN",
    })!;

    await using screen = await render(
      <div style={{ width: "640px" }}>
        <EvieStatusDock
          threadRef={null}
          phase="ready"
          isPreparingWorktree={false}
          pendingApprovalCount={0}
          pendingUserInputCount={0}
          onSendPrompt={onSendPrompt}
          onFillPrompt={onFillPrompt}
          smartBriefOverride={brief}
        />
      </div>,
      { router: false },
    );

    const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
    expect(dock.dataset.dockVisible).toBe("true");
    expect(dock.dataset.dockKind).toBe("assist");

    // Blocking choices lead inline; unified expand-pill (+2) replaces redundant +N + | + chevron.
    const inlineButtons = dock.querySelectorAll<HTMLButtonElement>("[data-evie-dock-action]");
    expect(inlineButtons.length).toBe(2);
    expect(inlineButtons[0]!.textContent).toBe("选方案 A");
    expect(inlineButtons[1]!.textContent).toBe("选方案 B");
    expect(dock.querySelector('[data-evie-dock-part="expand-pill"]')?.textContent).toBe("+2");
    expect(dock.querySelector('[data-evie-dock-part="divider"]')).toBeNull();
    expect(dock.querySelector('[data-evie-dock-part="toggle"]')).toBeNull();
    expect(dock.querySelector('[data-evie-dock-part="format-tag"]')).toBeNull();

    // Expand upward via the unified pill: bottom bar morphs into 1-line summary (zero duplication, zero top summary box).
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="expand-pill"]')!.click();
    await vi.waitFor(() => {
      expect(dock.querySelector('[data-evie-dock-part="smart-body"]')).not.toBeNull();
    });
    const smartBody = dock.querySelector<HTMLElement>('[data-evie-dock-part="smart-body"]')!;
    const header = dock.querySelector<HTMLElement>('[data-evie-dock-part="header"]')!;
    expect(smartBody.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      header.getBoundingClientRect().top + 1.5,
    );
    expect(dock.querySelector('[data-evie-dock-part="summary"]')).toBeNull();
    expect(dock.querySelector('[data-evie-dock-part="expanded-summary"]')?.textContent).toContain(
      "新版本已部署",
    );
    // Expanded bar never duplicates inline actions or shows stale +N count.
    expect(header.querySelector("[data-evie-dock-action]")).toBeNull();
    expect(header.querySelector('[data-evie-dock-part="expand-pill"]')).toBeNull();
    // Hairline divider separates reply choices from open deliverables cleanly without boxed headings.
    expect(dock.querySelector('[data-evie-dock-part="action-divider"]')).not.toBeNull();

    const choiceRow = Array.from(
      dock.querySelectorAll<HTMLButtonElement>('[data-evie-dock-part="action-row"]'),
    ).find((button) => button.textContent?.includes("选方案 A"));
    expect(choiceRow).toBeDefined();
    choiceRow!.click();
    expect(onSendPrompt).toHaveBeenCalledWith("选方案 A");
    expect(onFillPrompt).not.toHaveBeenCalled();

    // Re-open and verify Shift+click still allows prefilling the composer without immediate send.
    await vi.waitFor(() => {
      expect(dock.querySelector('[data-evie-dock-part="expand-pill"]')).not.toBeNull();
    });
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="expand-pill"]')!.click();
    await vi.waitFor(() => {
      expect(dock.querySelector('[data-evie-dock-part="smart-body"]')).not.toBeNull();
    });
    const choiceRowB = Array.from(
      dock.querySelectorAll<HTMLButtonElement>('[data-evie-dock-part="action-row"]'),
    ).find((button) => button.textContent?.includes("选方案 B"));
    choiceRowB!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    expect(onFillPrompt).toHaveBeenCalledWith("选方案 B");

    // Dismiss hides the brief cleanly.
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="dismiss"]')!.click();
    await vi.waitFor(() => {
      expect(dock.dataset.dockVisible).toBeUndefined();
    });
  });

  it("widens immediately from a narrow working pill to untruncated choice buttons and keeps single deliverable pills drawer-free", async () => {
    const onSendPrompt = vi.fn();
    const choiceBrief = deriveSmartCapsuleBrief({
      sourceId: "msg-choices",
      assistantText: "请选择 **方案 A（融合式）** 或 **方案 B（微胶囊）**。",
      changedFiles: [],
      latestRunFailed: false,
      locale: "zh-CN",
    })!;
    const docxBrief = deriveSmartCapsuleBrief({
      sourceId: "msg-docx",
      assistantText: "文档已就绪：[sample-report-2027.docx](/tmp/sample-report-2027.docx)",
      changedFiles: [],
      latestRunFailed: false,
      locale: "zh-CN",
    })!;

    await using screen = await render(
      <div style={{ width: "640px" }}>
        <EvieStatusDock
          threadRef={null}
          phase="running"
          isPreparingWorktree={false}
          pendingApprovalCount={0}
          pendingUserInputCount={0}
          onSendPrompt={onSendPrompt}
          smartBriefOverride={null}
        />
      </div>,
      { router: false },
    );

    const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
    const frame = dock.querySelector<HTMLElement>('[data-evie-dock-part="frame"]')!;
    await vi.waitFor(() => {
      expect(Number.parseFloat(frame.style.width)).toBeGreaterThan(80);
    });
    const narrowWidth = Number.parseFloat(frame.style.width);

    // Transition directly from narrow working pill to 2 inline choice buttons (regression for initial "选方案..." clipping).
    await screen.rerender(
      <div style={{ width: "640px" }}>
        <EvieStatusDock
          threadRef={null}
          phase="ready"
          isPreparingWorktree={false}
          pendingApprovalCount={0}
          pendingUserInputCount={0}
          onSendPrompt={onSendPrompt}
          smartBriefOverride={choiceBrief}
        />
      </div>,
    );

    await vi.waitFor(() => {
      expect(Number.parseFloat(frame.style.width)).toBeGreaterThan(narrowWidth);
    });
    const choiceButtons = dock.querySelectorAll<HTMLButtonElement>("[data-evie-dock-action]");
    expect(choiceButtons.length).toBe(2);
    expect(choiceButtons[0]!.querySelector("svg")).toBeNull();
    expect(choiceButtons[1]!.querySelector("svg")).toBeNull();
    expect(choiceButtons[0]!.textContent).toBe("选方案 A");
    expect(choiceButtons[1]!.textContent).toBe("选方案 B");
    // Choices with details offer a compact Compare expand pill.
    expect(dock.querySelector('[data-evie-dock-part="expand-pill"]')?.textContent).toBe("Compare");

    const label0 = choiceButtons[0]!.querySelector<HTMLElement>(
      '[data-evie-dock-part="action-label"]',
    )!;
    const label1 = choiceButtons[1]!.querySelector<HTMLElement>(
      '[data-evie-dock-part="action-label"]',
    )!;
    await vi.waitFor(() => {
      expect(label0.scrollWidth).toBeLessThanOrEqual(label0.clientWidth + 1);
      expect(label1.scrollWidth).toBeLessThanOrEqual(label1.clientWidth + 1);
    });

    choiceButtons[0]!.click();
    expect(onSendPrompt).toHaveBeenCalledWith("选方案 A");

    // Single deliverable brief renders as a calm single-action pill with zero drawer, zero format-tag, and zero expand chrome.
    await screen.rerender(
      <div style={{ width: "640px" }}>
        <EvieStatusDock
          threadRef={null}
          phase="ready"
          isPreparingWorktree={false}
          pendingApprovalCount={0}
          pendingUserInputCount={0}
          onSendPrompt={onSendPrompt}
          smartBriefOverride={docxBrief}
        />
      </div>,
    );
    const docButton = dock.querySelector<HTMLButtonElement>("[data-evie-dock-action]")!;
    const docLabel = docButton.querySelector<HTMLElement>('[data-evie-dock-part="action-label"]')!;
    const docIcon = docButton.querySelector<SVGElement>('[data-evie-dock-tone="word"]')!;
    expect(docLabel.textContent).toBe("sample-report-2027.docx");
    expect(docIcon).not.toBeNull();
    expect(dock.querySelector('[data-evie-dock-part="format-tag"]')).toBeNull();
    expect(dock.querySelector('[data-evie-dock-part="expand-pill"]')).toBeNull();
    expect(dock.querySelector('[data-evie-dock-part="toggle"]')).toBeNull();
    const labelRect = docLabel.getBoundingClientRect();
    const iconRect = docIcon.getBoundingClientRect();
    expect(
      Math.abs(labelRect.top + labelRect.height / 2 - (iconRect.top + iconRect.height / 2)),
    ).toBeLessThanOrEqual(1.5);
  });

  it("stays quiet on historical idle threads with zero fast-model calls, and auto-refines freshly completed live runs", async () => {
    using _clock = fakeTimers();
    clearEvieSmartCapsuleCacheForTest();
    const bootMs = Date.UTC(2027, 0, 1, 12, 0, 0);
    resetEvieDockSessionForTest(bootMs);
    const onFillPrompt = vi.fn();
    const oldThreadRef = {
      environmentId: EnvironmentId.make("env-smart-dock"),
      threadId: ThreadId.make("thread-old-idle"),
    };
    const liveThreadRef = {
      environmentId: EnvironmentId.make("env-smart-dock"),
      threadId: ThreadId.make("thread-smart-dock"),
    };
    const mockSmartCapsule = vi.fn(async () => ({
      headline: "待你决定是否直接清理旧接口",
      picks: [{ candidateId: "U1", label: "打开本地预览" }],
      suggestions: [
        {
          kind: "reply-choice" as const,
          label: "直接删除旧接口",
          detail: "保持实现最简洁",
          replyText: "直接删除旧接口，不留兼容层。",
          recommended: true,
        },
        {
          kind: "reply-choice" as const,
          label: "先保留过渡兼容",
          replyText: "先保留一层兼容过渡。",
        },
      ],
    }));

    setEvieAssistTransportForTest({
      enhancePrompt: async () => ({ enhanced: "", contextTags: [] }),
      translate: async () => ({ translated: "" }),
      smartCapsule: mockSmartCapsule,
    });

    const oldProjection = {
      runs: [
        {
          id: RunId.make("run-old"),
          status: "completed",
          startedAt: null,
          requestedAt: null,
          completedAt: DateTime.makeUnsafe(bootMs - 60_000),
        },
      ],
      turnItems: [
        {
          id: MessageId.make("asst-old"),
          runId: RunId.make("run-old"),
          type: "assistant_message",
          status: "completed",
          text: "昨天的预览在 http://127.0.0.1:5733 ，旧文档 [old.docx](/tmp/old.docx)。",
        },
      ],
    };

    const liveProjection = {
      runs: [
        {
          id: RunId.make("run-1"),
          status: "completed",
          startedAt: null,
          requestedAt: null,
          completedAt: DateTime.makeUnsafe(bootMs + 1_000),
        },
      ],
      turnItems: [
        {
          id: MessageId.make("user-1"),
          runId: RunId.make("run-1"),
          type: "user_message",
          status: "completed",
          text: "旧接口要留着吗？",
        },
        {
          id: MessageId.make("asst-1"),
          runId: RunId.make("run-1"),
          type: "assistant_message",
          status: "completed",
          text: "预览已就绪 http://127.0.0.1:5733 ，你是想直接删掉旧接口，还是先留一层兼容过渡？",
        },
      ],
    };

    const projectionForRef = (ref: { readonly threadId: string } | null) =>
      ref?.threadId === oldThreadRef.threadId ? oldProjection : liveProjection;

    const threadAtomSpy = vi
      .spyOn(environmentThreadDetails, "threadAtom")
      .mockImplementation(((ref: { readonly threadId: string }) =>
        Atom.make({ projection: projectionForRef(ref) } as never)) as never);
    const structureSpy = vi
      .spyOn(environmentThreadDetails, "structureValueAtom")
      .mockImplementation(((ref: { readonly threadId: string }, select: (s: unknown) => unknown) =>
        Atom.make(select(projectionForRef(ref)))) as never);

    try {
      await using screen = await render(
        <div style={{ width: "640px" }}>
          <EvieStatusDock
            threadRef={oldThreadRef}
            phase="ready"
            isPreparingWorktree={false}
            pendingApprovalCount={0}
            pendingUserInputCount={0}
            onFillPrompt={onFillPrompt}
          />
        </div>,
        { router: false },
      );

      // Historical idle thread stays completely silent and never triggers fast-model RPCs.
      const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
      expect(dock.dataset.dockVisible).toBeUndefined();
      await vi.advanceTimersByTimeAsync(400);
      expect(mockSmartCapsule).toHaveBeenCalledTimes(0);

      // Switching to a freshly completed background run activates Layer 1 immediately & auto-refines.
      await screen.rerender(
        <div style={{ width: "640px" }}>
          <EvieStatusDock
            threadRef={liveThreadRef}
            phase="ready"
            isPreparingWorktree={false}
            pendingApprovalCount={0}
            pendingUserInputCount={0}
            onFillPrompt={onFillPrompt}
          />
        </div>,
      );

      expect(dock.dataset.dockVisible).toBe("true");
      expect(dock.dataset.dockRefined).toBeUndefined();
      expect(dock.textContent).toContain("Open preview");

      // Advance past AUTO_SMART_SETTLE_MS so auto-smart fast model runs and upgrades seamlessly.
      await vi.advanceTimersByTimeAsync(350);
      await vi.waitFor(() => {
        expect(mockSmartCapsule).toHaveBeenCalledTimes(1);
        expect(dock.dataset.dockRefined).toBe("true");
      });

      // Blocking 2-way choices lead inline with +1 overflow for the preview link.
      expect(dock.textContent).toContain("直接删除旧接口");
      expect(dock.textContent).toContain("先保留过渡兼容");
      expect(dock.querySelector('[data-evie-dock-part="expand-pill"]')?.textContent).toBe("+1");

      // Expand droplet upward via unified pill: summary lives cleanly in the expanded bottom bar.
      dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="expand-pill"]')!.click();
      await vi.waitFor(() => {
        expect(dock.dataset.dockExpanded).toBe("true");
      });
      expect(dock.querySelector('[data-evie-dock-part="expanded-summary"]')?.textContent).toBe(
        "待你决定是否直接清理旧接口",
      );
      expect(dock.querySelector('[data-evie-dock-part="recommended-badge"]')).not.toBeNull();

      const recommendedRow = dock.querySelector<HTMLButtonElement>(
        '[data-evie-dock-part="action-row"][data-evie-dock-row-recommended="true"]',
      );
      expect(recommendedRow).not.toBeNull();
      recommendedRow!.click();
      expect(onFillPrompt).toHaveBeenCalledWith("直接删除旧接口，不留兼容层。");

      // Once user leaves that finished thread and returns later, it stays settled and silent.
      await screen.rerender(
        <div style={{ width: "640px" }}>
          <EvieStatusDock
            threadRef={oldThreadRef}
            phase="ready"
            isPreparingWorktree={false}
            pendingApprovalCount={0}
            pendingUserInputCount={0}
            onFillPrompt={onFillPrompt}
          />
        </div>,
      );
      await screen.rerender(
        <div style={{ width: "640px" }}>
          <EvieStatusDock
            threadRef={liveThreadRef}
            phase="ready"
            isPreparingWorktree={false}
            pendingApprovalCount={0}
            pendingUserInputCount={0}
            onFillPrompt={onFillPrompt}
          />
        </div>,
      );
      expect(dock.dataset.dockVisible).toBeUndefined();
    } finally {
      threadAtomSpy.mockRestore();
      structureSpy.mockRestore();
      setEvieAssistTransportForTest(null);
      clearEvieSmartCapsuleCacheForTest();
      resetEvieDockSessionForTest();
    }
  });

  it("synchronizes Smart Capsule surface color with active light and dark themes instead of staying hardcoded black", async () => {
    const html = document.documentElement;
    const prevThemeId = html.dataset.themeId;
    const prevDark = html.classList.contains("dark");
    const prevRaised = html.style.getPropertyValue("--app-theme-surface-raised");
    const prevBorder = html.style.getPropertyValue("--app-theme-toolbar-border");
    const prevInput = html.style.getPropertyValue("--app-theme-input");

    try {
      // Evie Light theme surface (#f6f5f9).
      html.classList.remove("dark");
      html.dataset.themeId = "evie";
      html.style.setProperty("--app-theme-surface-raised", "#f6f5f9");
      html.style.setProperty("--app-theme-toolbar-border", "#e9e7f0");
      html.style.setProperty("--app-theme-input", "#dcd8e6");

      await using screen = await render(
        <div style={{ width: "640px" }}>
          <EvieStatusDock
            threadRef={null}
            phase="running"
            isPreparingWorktree={false}
            pendingApprovalCount={0}
            pendingUserInputCount={0}
            smartBriefOverride={null}
          />
        </div>,
        { router: false },
      );

      const frame = screen.container.querySelector<HTMLElement>('[data-evie-dock-part="frame"]')!;
      expect(getComputedStyle(frame).backgroundColor).toBe("rgb(246, 245, 249)");

      // Switch to Evie Dark theme surface (#22202c) — must follow theme, never hardcoded #131316 (rgb(19, 19, 22)).
      html.classList.add("dark");
      html.style.setProperty("--app-theme-surface-raised", "#22202c");
      html.style.setProperty("--app-theme-toolbar-border", "#2a2738");
      html.style.setProperty("--app-theme-input", "#38344a");

      expect(getComputedStyle(frame).backgroundColor).toBe("rgb(34, 32, 44)");
    } finally {
      if (prevThemeId === undefined) {
        delete html.dataset.themeId;
      } else {
        html.dataset.themeId = prevThemeId;
      }
      html.classList.toggle("dark", prevDark);
      if (prevRaised) html.style.setProperty("--app-theme-surface-raised", prevRaised);
      else html.style.removeProperty("--app-theme-surface-raised");
      if (prevBorder) html.style.setProperty("--app-theme-toolbar-border", prevBorder);
      else html.style.removeProperty("--app-theme-toolbar-border");
      if (prevInput) html.style.setProperty("--app-theme-input", prevInput);
      else html.style.removeProperty("--app-theme-input");
    }
  });

  it("renders question custom input, Previous, and Submit right inside the Smart Capsule so selection and submission never split", async () => {
    const onSubmit = vi.fn();
    const onPrevious = vi.fn();

    function QuestionDockHarness() {
      const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null);
      const [answer, setAnswer] = useState("");
      const [picked, setPicked] = useState(false);

      return (
        <div style={{ width: "640px", position: "relative", paddingTop: "260px" }}>
          <EvieStatusDock
            threadRef={null}
            phase="running"
            isPreparingWorktree={false}
            pendingApprovalCount={0}
            pendingUserInputCount={1}
            decisionHostRef={setPortalHost}
            smartBriefOverride={null}
          />
          {portalHost
            ? createPortal(
                <div>
                  <button type="button" data-test-option="a" onClick={() => setPicked(true)}>
                    选项 A
                  </button>
                  <EvieDockUserInputFooter
                    allowCustomAnswer
                    hasOptions
                    customAnswer={answer}
                    selectedCount={picked ? 1 : 0}
                    multiSelect
                    pendingAction={{
                      questionIndex: 1,
                      isLastQuestion: true,
                      canAdvance: picked || answer.trim().length > 0,
                      isResponding: false,
                      isComplete: picked || answer.trim().length > 0,
                    }}
                    disabled={false}
                    voiceInputActive={false}
                    onChangeCustomAnswer={setAnswer}
                    onPrevious={onPrevious}
                    onSubmit={onSubmit}
                  />
                </div>,
                portalHost,
              )
            : null}
        </div>
      );
    }

    await using screen = await render(<QuestionDockHarness />, { router: false });

    const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
    expect(dock.dataset.dockKind).toBe("input");
    expect(dock.dataset.dockExpanded).toBe("true");

    await vi.waitFor(() => {
      expect(dock.querySelector('[data-evie-dock-part="input-footer"]')).not.toBeNull();
    });

    const prevBtn = dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="input-prev"]')!;
    const submitBtn = dock.querySelector<HTMLButtonElement>(
      '[data-evie-dock-part="input-submit"]',
    )!;
    const customInput = dock.querySelector<HTMLInputElement>(
      '[data-evie-dock-part="input-custom"]',
    )!;

    // Submit starts disabled until an option or custom answer is provided.
    expect(submitBtn.disabled).toBe(true);
    prevBtn.click();
    expect(onPrevious).toHaveBeenCalledTimes(1);

    // Selecting an option inside the capsule enables the in-capsule Submit button immediately.
    dock.querySelector<HTMLButtonElement>('[data-test-option="a"]')!.click();
    await vi.waitFor(() => {
      expect(submitBtn.disabled).toBe(false);
    });
    submitBtn.click();
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Pressing Enter inside the in-capsule custom input submits directly too.
    customInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("mounts a crisp static Bayer waiting canvas immediately for failed frames and delays live frames", async () => {
    using _clock = fakeTimers();
    await using still = await render(
      <div className="relative h-24 w-32">
        <EvieDitherWaitingSurface staticOnly />
      </div>,
      { router: false },
    );
    expect(still.container.querySelector("canvas[data-evie-dither-wait='still']")).not.toBeNull();

    await using live = await render(
      <div className="relative h-24 w-32">
        <EvieDitherWaitingSurface />
      </div>,
      { router: false },
    );
    expect(live.container.querySelector("canvas[data-evie-dither-wait]")).toBeNull();
    vi.advanceTimersByTime(200);
    await vi.waitFor(() => {
      expect(live.container.querySelector("canvas[data-evie-dither-wait='live']")).not.toBeNull();
    });
  });

  it("uses the owning Bot's animated avatar inside the Smart Capsule on Bot chats and restores EvieRobot on ordinary chats", async () => {
    const envId = EnvironmentId.make("env-dock-bot-avatar");
    const projectId = ProjectId.make("proj-dock-bot-avatar");
    const botThreadId = ThreadId.make("bot-chat:chief-of-staff");
    const plainThreadId = ThreadId.make("thread-plain-chat");

    const chiefBot: Bot = {
      agent: {
        id: TaskAgentId.make("chief-of-staff"),
        projectId,
        name: "首席幕僚",
        enabled: true,
        startStatuses: ["To Do"],
        startTags: ["bot:chief-of-staff"],
        startRunStatuses: [],
        config: {
          instructions: "Act as Chief of Staff",
          modelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5",
          },
          readOnly: false,
        } as Bot["agent"]["config"],
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
        archivedAt: null,
      },
      threadId: botThreadId,
      projectId,
      allowedProjectIds: [projectId],
      appearance: {
        avatarEngine: "bloub-plush",
        avatarIcon: TrimmedNonEmptyString.make("cloud"),
        avatarColor: TrimmedNonEmptyString.make("#E09F3E"),
        shape: "cloud",
        color: "yellow",
        accessory: "none",
      },
      memoryMode: "evie",
      chatHasTasks: false,
      activeTaskRunThreadIds: [],
    };

    const client = {
      bots: {
        list: async () => [chiefBot],
        privateWorkspaces: async () => [],
        listMentionOrigins: async () => ({ origins: [] }),
      },
      tasks: {
        subscribe: (_onChange: unknown, onReady?: () => void) => {
          onReady?.();
          return () => undefined;
        },
      },
    } as unknown as TasksWebRpcClient;

    using stack = new DisposableStack();
    stack.use(seedTasksWebEnvironmentForTests(envId, client, "enabled"));
    stack.defer(() => {
      resetBotAvatarProximityForTests();
      resetBotsStoreForTests();
    });

    await using screen = await render(
      <div style={{ width: "640px", position: "relative", paddingTop: "120px" }}>
        <EvieStatusDock
          threadRef={{ environmentId: envId, threadId: botThreadId }}
          phase="running"
          isPreparingWorktree={false}
          pendingApprovalCount={0}
          pendingUserInputCount={0}
          smartBriefOverride={null}
        />
      </div>,
      { router: false },
    );

    const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
    const avatarSlot = dock.querySelector<HTMLElement>('[data-evie-dock-part="avatar"]')!;

    // Bot chat swaps EvieRobot out for the owning Bot's own animated BotAvatar.
    await vi.waitFor(() => {
      expect(avatarSlot.dataset.evieDockAvatarKind).toBe("bot");
      expect(avatarSlot.dataset.evieDockBotId).toBe("chief-of-staff");
      const botAvatar = avatarSlot.querySelector<HTMLElement>("[data-evie-bot-avatar]");
      expect(botAvatar).not.toBeNull();
      expect(botAvatar?.dataset.avatarEngine).toBe("bloub-plush");
      expect(botAvatar?.dataset.avatarState).toBe("thinking");
      expect(botAvatar?.dataset.avatarLive).toBe("true");
    });
    expect(avatarSlot.querySelector("[data-evie-robot]")).toBeNull();

    // Verify centered geometry inside the 40px pill frame with zero vertical overflow.
    const frameRect = dock
      .querySelector<HTMLElement>('[data-evie-dock-part="frame"]')!
      .getBoundingClientRect();
    const botAvatarRect = avatarSlot
      .querySelector<HTMLElement>("[data-evie-bot-avatar]")!
      .getBoundingClientRect();
    expect(botAvatarRect.width).toBe(30);
    expect(botAvatarRect.height).toBe(30);
    expect(
      Math.abs(
        botAvatarRect.top + botAvatarRect.height / 2 - (frameRect.top + frameRect.height / 2),
      ),
    ).toBeLessThanOrEqual(1.5);

    // Switching to an ordinary project thread cleanly restores EvieRobot.
    await screen.rerender(
      <div style={{ width: "640px", position: "relative", paddingTop: "120px" }}>
        <EvieStatusDock
          threadRef={{ environmentId: envId, threadId: plainThreadId }}
          phase="running"
          isPreparingWorktree={false}
          pendingApprovalCount={0}
          pendingUserInputCount={0}
          smartBriefOverride={null}
        />
      </div>,
    );

    await vi.waitFor(() => {
      expect(avatarSlot.dataset.evieDockAvatarKind).toBe("evie");
      expect(avatarSlot.dataset.evieDockBotId).toBeUndefined();
      expect(avatarSlot.querySelector("[data-evie-robot]")).not.toBeNull();
    });
  });
});
