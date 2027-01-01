import { useLayoutEffect, useRef } from "react";

import { useMediaQuery } from "../hooks/useMediaQuery";
import { useClientSettings } from "../hooks/useSettings";
import { attachTimelineMotion, type TimelineMotionState } from "./timelineMotion";
import { findLiveRowArrivals } from "./timelineMotion.logic";
import { supportsCssHighlightReveal } from "./timelineReveal";

/** Trailing grace period so end-of-turn fold transitions still animate smoothly. */
const TURN_TRAIL_MS = 1_200;
const FRESH_SEND_WINDOW_MS = 5_000;
/** Settling window right after opening a thread so hydrated history rows do not animate as new. */
const OPEN_CALM_MS = 400;

export function isWeftMotionSurfaceActive(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute("data-weft");
}

/**
 * When Evie's zero-reflow CSS Highlight revealer is active on a `data-weft` surface, disable
 * ChatMarkdown's heavier DOM-span character reveal so both mechanisms never stack.
 */
export function shouldUseDomCharacterReveal(blurInTextEnabled: boolean): boolean {
  if (!blurInTextEnabled) return false;
  if (!isWeftMotionSurfaceActive()) return true;
  return !supportsCssHighlightReveal();
}

export function useEvieTimelineMotion(input: {
  readonly scroller: HTMLElement | null;
  readonly identity: string;
  readonly rows: ReadonlyArray<{ readonly id: string }>;
  readonly isWorking: boolean;
  readonly suspended: boolean;
  readonly synced: boolean;
  readonly firstSendCreatedAt: string | null;
}) {
  const { scroller, identity, rows, isWorking, suspended, synced, firstSendCreatedAt } = input;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const revealEnabled = useClientSettings((settings) => settings.blurInTextEnabled);

  const trackerRef = useRef({
    identity: null as string | null,
    ids: new Set<string>() as ReadonlySet<string>,
    arrivals: new Map<string, number>(),
    animateUntil: 0,
    opening: false,
    calmUntil: 0,
    isWorking: false,
    suspended: false,
    revealEnabled: true,
  });

  const controllerRef = useRef<ReturnType<typeof attachTimelineMotion> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records live row arrivals synchronously before the DOM MutationObserver runs on the same commit
  useLayoutEffect(() => {
    const tracker = trackerRef.current;
    const now = performance.now();
    const nextIds = rows.map((row) => row.id);

    if (tracker.identity !== identity) {
      tracker.identity = identity;
      tracker.ids = new Set();
      tracker.arrivals.clear();
      tracker.animateUntil = 0;
      tracker.isWorking = false;
      tracker.opening = true;
      controllerRef.current?.forget();
    }

    const isFreshFirstSend =
      firstSendCreatedAt !== null &&
      Date.now() - Date.parse(firstSendCreatedAt) < FRESH_SEND_WINDOW_MS;
    if (isFreshFirstSend) {
      tracker.opening = false;
      tracker.calmUntil = 0;
    }
    if (tracker.opening) tracker.calmUntil = now + OPEN_CALM_MS;
    if (synced) tracker.opening = false;

    const calm = tracker.opening || now < tracker.calmUntil;
    const arrivals = calm ? [] : findLiveRowArrivals(tracker.ids, nextIds, isFreshFirstSend);
    for (const id of arrivals) tracker.arrivals.set(id, now);
    if (isWorking || tracker.isWorking || arrivals.length > 0) {
      tracker.animateUntil = now + TURN_TRAIL_MS;
    }
    tracker.ids = new Set(nextIds);
    tracker.isWorking = isWorking;
    tracker.suspended = suspended;
    tracker.revealEnabled = revealEnabled;
  }, [firstSendCreatedAt, identity, isWorking, revealEnabled, rows, suspended, synced]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches imperative DOM MutationObserver, CSS.highlights revealer, and damped scroll controller to the timeline scroller
  useLayoutEffect(() => {
    if (!scroller || reducedMotion || !isWeftMotionSurfaceActive()) return;
    const readState = (): TimelineMotionState => {
      const tracker = trackerRef.current;
      const now = performance.now();
      const calm = tracker.opening || now < tracker.calmUntil;
      return {
        animate: !calm && !tracker.suspended && (tracker.isWorking || now < tracker.animateUntil),
        revealEnabled: tracker.revealEnabled,
        calm,
        ids: tracker.ids,
        arrivals: tracker.arrivals,
      };
    };
    const controller = attachTimelineMotion(scroller, readState);
    controllerRef.current = controller;
    return () => {
      controllerRef.current = null;
      controller.stop();
    };
  }, [reducedMotion, scroller]);
}
