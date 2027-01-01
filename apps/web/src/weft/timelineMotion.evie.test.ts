import { RunId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import type { MessagesTimelineRow } from "../components/chat/MessagesTimeline.logic";
import type { TimelineEntry } from "../session-logic";
import { computeFlightKeyframe, createGallerySwipe } from "./evieImageFlight";
import { inlineViewedImageRows } from "./evieInlineViewedImages";
import {
  MIN_ACTIVITY_HOLD_MS,
  THINKING_DEBOUNCE_MS,
  transitionStableActivity,
} from "./stableActivity.logic";
import { findLiveRowArrivals, resolveVisibleRowShift } from "./timelineMotion.logic";
import { computeMaxDescentSpeed, computeRevealSpeed } from "./timelineReveal.logic";
import { stepDampedSpring } from "./timelineSmoothFollow";

describe("Evie timeline motion & media polish logic", () => {
  it("paces zero-reflow reveal speed smoothly across chunks and accelerates at completion", () => {
    const initial = computeRevealSpeed({ remainingChars: 240, gapMs: null, finished: false });
    const steady = computeRevealSpeed({ remainingChars: 240, gapMs: 1_000, finished: false });
    const finish = computeRevealSpeed({ remainingChars: 1_200, gapMs: 1_000, finished: true });

    expect(initial).toBeGreaterThan(steady);
    expect(steady).toBeGreaterThanOrEqual(120);
    expect(finish).toBeGreaterThan(1_000);
    expect(computeMaxDescentSpeed({ remainingHeightPx: 100, finished: false })).toBe(260);
    expect(computeMaxDescentSpeed({ remainingHeightPx: 1_800, finished: true })).toBe(2_000);
  });

  it("converges critically damped scroll spring monotonically without overshoot", () => {
    let state = { position: 0, velocity: 0 };
    const target = 400;
    for (let step = 0; step < 60; step += 1) {
      const next = stepDampedSpring(state, target, 1 / 60);
      expect(next.position).toBeGreaterThanOrEqual(state.position);
      expect(next.position).toBeLessThanOrEqual(target + 0.001);
      state = next;
    }
    expect(Math.abs(target - state.position)).toBeLessThan(0.5);
  });

  it("distinguishes fresh live arrivals from history hydration and filters pure scroll shifts", () => {
    expect(findLiveRowArrivals(new Set(), ["r1", "r2"], false)).toEqual([]);
    expect(findLiveRowArrivals(new Set(), ["r1"], true)).toEqual(["r1"]);
    expect(findLiveRowArrivals(new Set(["r1", "r2"]), ["r0", "r1", "r2", "r3"], false)).toEqual([
      "r3",
    ]);
    expect(
      resolveVisibleRowShift({ contentDeltaPx: 0, scrollDeltaPx: 48, contentShrank: false }),
    ).toBe(0);
    expect(
      resolveVisibleRowShift({ contentDeltaPx: 32, scrollDeltaPx: 12, contentShrank: false }),
    ).toBe(20);
  });

  it("holds each live activity for 1s and suppresses brief inter-tool Thinking flashes", () => {
    let now = 10_000;
    const clock = () => now;

    // First tool appears immediately.
    let state = transitionStableActivity<string>(
      null,
      {
        threadKey: "t1",
        scope: "g1",
        key: "tool-read",
        content: "Read file",
        isThinking: false,
        isTurnStart: false,
        holdExpired: false,
      },
      clock,
    );
    expect(state.content).toBe("Read file");
    expect(state.holdUntil).toBe(10_000 + MIN_ACTIVITY_HOLD_MS);

    // 200ms later a Thinking gap arrives: keep the tool visible and extend by THINKING_DEBOUNCE_MS.
    now = 10_200;
    state = transitionStableActivity(
      state,
      {
        threadKey: "t1",
        scope: "g1",
        key: "reasoning",
        content: "Thinking",
        isThinking: true,
        isTurnStart: false,
        holdExpired: false,
      },
      clock,
    );
    expect(state.content).toBe("Read file");
    expect(state.holdUntil).toBe(10_000 + MIN_ACTIVITY_HOLD_MS + THINKING_DEBOUNCE_MS);

    // 300ms later the next tool arrives before Thinking ever flickered: snap back to base hold.
    now = 10_500;
    state = transitionStableActivity(
      state,
      {
        threadKey: "t1",
        scope: "g1",
        key: "tool-edit",
        content: "Edit file",
        isThinking: false,
        isTurnStart: false,
        holdExpired: false,
      },
      clock,
    );
    expect(state.content).toBe("Read file");
    expect(state.holdUntil).toBe(10_000 + MIN_ACTIVITY_HOLD_MS);

    // Once the 1s hold expires, transition cleanly to the newest tool with previous handoff.
    now = 11_050;
    state = transitionStableActivity(
      state,
      {
        threadKey: "t1",
        scope: "g1",
        key: "tool-edit",
        content: "Edit file",
        isThinking: false,
        isTurnStart: false,
        holdExpired: true,
      },
      clock,
    );
    expect(state.content).toBe("Edit file");
    expect(state.previous?.content).toBe("Read file");

    // Switching threads resets immediately without retaining previous thread's activity.
    state = transitionStableActivity(
      state,
      {
        threadKey: "t2",
        scope: "g9",
        key: "tool-other",
        content: "Other thread",
        isThinking: false,
        isTurnStart: false,
        holdExpired: false,
      },
      clock,
    );
    expect(state.content).toBe("Other thread");
    expect(state.previous).toBeNull();
  });

  it("inlines viewed-images onto work headers and collapsed turn-folds while filtering pending images", () => {
    const runId = RunId.make("run-1");
    const rows: MessagesTimelineRow[] = [
      {
        kind: "work-toggle",
        id: "work-toggle:1",
        createdAt: "2027-01-01T00:00:00Z",
        groupId: "g1",
        hiddenCount: 2,
        summary: "Read 2 files",
        summaryKind: "read",
        expanded: true,
        hasFailure: false,
      },
      {
        kind: "work",
        id: "work:1",
        createdAt: "2027-01-01T00:00:00Z",
        groupedEntries: [],
        isExpandedToolGroup: true,
      },
      {
        kind: "viewed-images",
        id: "g1:viewed-images",
        createdAt: "2027-01-01T00:00:00Z",
        images: [
          { path: "/repo/shot-a.png", pending: false },
          { path: "/repo/loading.png", pending: true },
        ],
      },
      {
        kind: "turn-fold",
        id: `turn-fold:${runId}`,
        createdAt: "2027-01-01T00:00:05Z",
        runId,
        label: "Worked for 5s",
        expanded: false,
      },
    ];

    const timelineEntries: ReadonlyArray<TimelineEntry> = [
      {
        id: "w-read-img",
        kind: "work",
        createdAt: "2027-01-01T00:00:02Z",
        entry: {
          id: "w-read-img",
          runId,
          createdAt: "2027-01-01T00:00:02Z",
          label: "Read screenshot",
          tone: "tool",
          itemType: "dynamic_tool",
          toolLifecycleStatus: "completed",
          viewedImagePath: "/repo/folded-shot.png",
          changedFiles: ["/repo/folded-shot.png"],
          projectedItem: {
            sourceItemId: TurnItemId.make("ti-1"),
            runId,
            item: {
              id: TurnItemId.make("ti-1"),
              type: "file_read",
              status: "completed",
              path: "/repo/folded-shot.png",
              createdAt: "2027-01-01T00:00:02Z",
              updatedAt: "2027-01-01T00:00:02Z",
            },
          } as never,
        },
      },
    ];

    // Disabled mode passes rows straight through unchanged.
    const disabled = inlineViewedImageRows({ rows, timelineEntries, enabled: false });
    expect(disabled.rows).toBe(rows);
    expect(disabled.viewedImagesByRowId.size).toBe(0);

    // Enabled mode removes standalone viewed-images row and attaches ready thumbnails to header & fold.
    const inlined = inlineViewedImageRows({ rows, timelineEntries, enabled: true });
    expect(inlined.rows.map((r) => r.kind)).toEqual(["work-toggle", "work", "turn-fold"]);
    expect(inlined.viewedImagesByRowId.get("work-toggle:1")).toEqual([
      { path: "/repo/shot-a.png", pending: false },
    ]);
    expect(inlined.viewedImagesByRowId.get(`turn-fold:${runId}`)).toEqual([
      { path: "/repo/folded-shot.png", pending: false },
    ]);

    // Repeat calls with identical inputs must preserve referential stability so scroll-triggered
    // parent re-renders do not invalidate LegendList's data/extraData caches.
    const repeated = inlineViewedImageRows({ rows, timelineEntries, enabled: true });
    expect(repeated.rows).toBe(inlined.rows);
    expect(repeated.viewedImagesByRowId).toBe(inlined.viewedImagesByRowId);
  });

  it("computes shared-element flight keyframes and deduplicates momentum trackpad swipes", () => {
    const keyframe = computeFlightKeyframe(
      { x: 200, y: 100, width: 800, height: 600 },
      { x: 50, y: 400, width: 80, height: 40 },
      6,
      { x: 0.5, y: 0 },
    );
    expect(keyframe.transform).toContain("scale(0.1)");
    expect(keyframe.clipPath).toContain("round 60px");

    const onSwipe = vi.fn();
    const swipe = createGallerySwipe(onSwipe);
    swipe({ deltaX: 35, deltaY: 2, ctrlKey: false, timeStamp: 100 });
    swipe({ deltaX: 35, deltaY: 1, ctrlKey: false, timeStamp: 120 });
    // Further momentum events within the pause window must not double-advance.
    swipe({ deltaX: 80, deltaY: 0, ctrlKey: false, timeStamp: 140 });
    expect(onSwipe).toHaveBeenCalledTimes(1);
    expect(onSwipe).toHaveBeenCalledWith(1);
    // After a pause, a swipe in the opposite direction fires once.
    swipe({ deltaX: -70, deltaY: 0, ctrlKey: false, timeStamp: 500 });
    expect(onSwipe).toHaveBeenCalledTimes(2);
    expect(onSwipe).toHaveBeenLastCalledWith(-1);
  });
});
