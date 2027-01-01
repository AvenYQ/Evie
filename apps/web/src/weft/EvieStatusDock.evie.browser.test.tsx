import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { environmentThreadDetails } from "../state/threads";
import { fakeTimers, render } from "../../test/render";
import {
  clearEvieSmartCapsuleCacheForTest,
  setEvieAssistTransportForTest,
} from "./evieAssistClient";
import { EvieDitherWaitingSurface } from "./EvieDitherMedia";
import { deriveSmartCapsuleBrief } from "./evieSmartCapsule.logic";
import { EvieStatusDock } from "./EvieStatusDock";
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

    const collapsedWidth = Number.parseFloat(frame.style.width);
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

    // Expanding while running grows UPWARD above the bottom-pinned bar and does NOT jump timeline clearance.
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="toggle"]')!.click();
    await vi.waitFor(() => {
      expect(dock.dataset.dockExpanded).toBe("true");
      expect(dock.querySelector('[data-evie-dock-part="stop-button"]')).not.toBeNull();
      expect(Number.parseFloat(frame.style.width)).toBeGreaterThan(collapsedWidth);
      expect(Number.parseFloat(frame.style.height)).toBeGreaterThan(40);
    });
    const detailsEl = dock.querySelector<HTMLElement>('[data-evie-dock-part="details"]')!;
    expect(detailsEl.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      header.getBoundingClientRect().top + 1.5,
    );
    expect(overlay.getBoundingClientRect().height).toBe(baselineOverlayHeight);

    // Pressing anywhere outside the droplet closes the non-blocking drawer cleanly.
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await vi.waitFor(() => {
      expect(dock.dataset.dockExpanded).toBeUndefined();
      expect(Number.parseFloat(frame.style.height)).toBe(40);
    });

    // Re-expand and trigger Stop action.
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="toggle"]')!.click();
    await vi.waitFor(() => {
      expect(dock.querySelector('[data-evie-dock-part="stop-button"]')).not.toBeNull();
    });
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="stop-button"]')!.click();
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

  it("surfaces proactive preview/doc/choice shortcuts in Smart Assist mode, expands upward, prefills composer, and dismisses cleanly", async () => {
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
          onFillPrompt={onFillPrompt}
          smartBriefOverride={brief}
        />
      </div>,
      { router: false },
    );

    const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
    expect(dock.dataset.dockVisible).toBe("true");
    expect(dock.dataset.dockKind).toBe("assist");

    const inlineButtons = dock.querySelectorAll<HTMLButtonElement>("[data-evie-dock-action]");
    expect(inlineButtons.length).toBe(2);
    expect(inlineButtons[0]!.textContent).toContain("打开预览 :5733");
    expect(inlineButtons[1]!.textContent).toContain("设计方案.md");

    // Expand upward drawer to inspect takeaway summary and click a predicted choice chip.
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="toggle"]')!.click();
    await vi.waitFor(() => {
      expect(dock.querySelector('[data-evie-dock-part="smart-body"]')).not.toBeNull();
    });
    const smartBody = dock.querySelector<HTMLElement>('[data-evie-dock-part="smart-body"]')!;
    const header = dock.querySelector<HTMLElement>('[data-evie-dock-part="header"]')!;
    expect(smartBody.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      header.getBoundingClientRect().top + 1.5,
    );
    expect(dock.querySelector('[data-evie-dock-part="summary-text"]')?.textContent).toContain(
      "新版本已部署",
    );

    const choiceRow = Array.from(
      dock.querySelectorAll<HTMLButtonElement>('[data-evie-dock-part="action-row"]'),
    ).find((button) => button.textContent?.includes("选方案 A"));
    expect(choiceRow).toBeDefined();
    choiceRow!.click();
    expect(onFillPrompt).toHaveBeenCalledWith("选方案 A");

    // Dismiss hides the brief cleanly.
    dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="dismiss"]')!.click();
    await vi.waitFor(() => {
      expect(dock.dataset.dockVisible).toBeUndefined();
    });
  });

  it("auto-refines settled replies via fast model when a direct HTTP generator is available and displays unified numbered choices with droplet expansion", async () => {
    using _clock = fakeTimers();
    clearEvieSmartCapsuleCacheForTest();
    const onFillPrompt = vi.fn();
    const threadRef = {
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

    const mockProjection = {
      runs: [{ id: RunId.make("run-1"), status: "completed", startedAt: null, requestedAt: null }],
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

    const threadAtomSpy = vi
      .spyOn(environmentThreadDetails, "threadAtom")
      .mockReturnValue(Atom.make({ projection: mockProjection } as never) as never);
    const structureSpy = vi
      .spyOn(environmentThreadDetails, "structureValueAtom")
      .mockImplementation(((_ref: unknown, select: (s: unknown) => unknown) =>
        Atom.make(select(mockProjection))) as never);

    try {
      await using screen = await render(
        <div style={{ width: "640px" }}>
          <EvieStatusDock
            threadRef={threadRef}
            phase="ready"
            isPreparingWorktree={false}
            pendingApprovalCount={0}
            pendingUserInputCount={0}
            onFillPrompt={onFillPrompt}
          />
        </div>,
        { router: false },
      );

      // Layer 1 renders at 0ms before the fast model returns.
      const dock = screen.container.querySelector<HTMLElement>("[data-evie-status-dock]")!;
      expect(dock.dataset.dockVisible).toBe("true");
      expect(dock.dataset.dockRefined).toBeUndefined();
      expect(dock.textContent).toContain(":5733");

      // Advance past AUTO_SMART_SETTLE_MS so auto-smart fast model runs and upgrades seamlessly.
      await vi.advanceTimersByTimeAsync(350);
      await vi.waitFor(() => {
        expect(mockSmartCapsule).toHaveBeenCalledTimes(1);
        expect(dock.dataset.dockRefined).toBe("true");
      });

      expect(dock.textContent).toContain("打开本地预览");
      expect(dock.textContent).toContain("直接删除旧接口");

      // Expand droplet upward and verify unified numbered choices + recommended badge + prefill click.
      dock.querySelector<HTMLButtonElement>('[data-evie-dock-part="toggle"]')!.click();
      await vi.waitFor(() => {
        expect(dock.dataset.dockExpanded).toBe("true");
      });
      expect(dock.querySelector('[data-evie-dock-part="summary-text"]')?.textContent).toBe(
        "待你决定是否直接清理旧接口",
      );
      expect(dock.querySelector('[data-evie-dock-part="recommended-badge"]')).not.toBeNull();

      const recommendedRow = dock.querySelector<HTMLButtonElement>(
        '[data-evie-dock-part="action-row"][data-evie-dock-row-recommended="true"]',
      );
      expect(recommendedRow).not.toBeNull();
      recommendedRow!.click();
      expect(onFillPrompt).toHaveBeenCalledWith("直接删除旧接口，不留兼容层。");
    } finally {
      threadAtomSpy.mockRestore();
      structureSpy.mockRestore();
      setEvieAssistTransportForTest(null);
      clearEvieSmartCapsuleCacheForTest();
    }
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
});
