/** Catch-up horizon: long enough to blend consecutive lines into one continuous glide. */
const CATCH_UP_SEC = 0.16;
const RESIZE_SETTLE_MS = 150;

export interface SpringState {
  readonly position: number;
  readonly velocity: number;
}

/**
 * Critically damped spring without overshoot: preserves momentum when the scroll target keeps
 * moving downward during streaming, avoiding the stop-start jitter of native `behavior: "smooth"`.
 */
export function stepDampedSpring(
  current: SpringState,
  target: number,
  dtSec: number,
  durationSec = CATCH_UP_SEC,
): SpringState {
  const omega = 2 / durationSec;
  const delta = current.position - target;
  const impulse = current.velocity + omega * delta;
  const decay = Math.exp(-omega * dtSec);
  return {
    position: target + (delta + impulse * dtSec) * decay,
    velocity: (current.velocity - omega * impulse * dtSec) * decay,
  };
}

/**
 * Intercepts smooth bottom-follow scroll calls on the timeline scroller and replaces them with a
 * single continuous critically damped spring. Immediately yields on any user scroll/input gesture.
 */
export function attachSmoothTimelineFollow(
  scroller: HTMLElement,
  revealer: { readonly isActive: () => boolean; readonly wasPushed: () => boolean },
) {
  let rafId = 0;
  let targetTop = 0;
  let trackingBottom = false;
  let lastWrittenTop = 0;
  let lastFrameAt = 0;
  let viewportSizeKey = "";
  let resizedAt = Number.NEGATIVE_INFINITY;
  let spring: SpringState = { position: 0, velocity: 0 };

  const maxScrollTop = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const stopSpring = () => {
    cancelAnimationFrame(rafId);
    rafId = 0;
  };

  const readSizeKey = () => `${scroller.clientWidth}x${scroller.clientHeight}`;
  /** Virtualized rows re-measure right after a viewport resize; keep end snaps instant then. */
  const isResizing = () => {
    const next = readSizeKey();
    if (viewportSizeKey !== "" && viewportSizeKey !== next) {
      resizedAt = performance.now();
    }
    viewportSizeKey = next;
    return performance.now() - resizedAt < RESIZE_SETTLE_MS;
  };

  const tick = (now: number) => {
    // Rebase if LegendList adjusted scrollTop underneath us without discarding velocity.
    const externalShift = scroller.scrollTop - lastWrittenTop;
    if (Math.abs(externalShift) > 1) {
      spring = { ...spring, position: spring.position + externalShift };
    }
    const maxTop = maxScrollTop();
    const goal = trackingBottom ? maxTop : Math.min(targetTop, maxTop);
    const dtSec = Math.min(0.05, Math.max(0, now - lastFrameAt) / 1_000);
    lastFrameAt = now;
    spring = stepDampedSpring(spring, goal, dtSec);
    const settled = Math.abs(goal - spring.position) < 0.3 && Math.abs(spring.velocity) < 4;
    scroller.scrollTop = settled ? goal : spring.position;
    lastWrittenTop = scroller.scrollTop;
    isResizing();
    rafId = settled ? 0 : requestAnimationFrame(tick);
  };

  const aimAt = (goal: number, toBottom: boolean) => {
    targetTop = goal;
    trackingBottom = toBottom;
    if (rafId !== 0) return;
    lastWrittenTop = scroller.scrollTop;
    spring = { position: lastWrittenTop, velocity: 0 };
    lastFrameAt = performance.now();
    rafId = requestAnimationFrame(tick);
  };

  const nativeScrollTo = scroller.scrollTo;
  const nativeScrollBy = scroller.scrollBy;

  scroller.scrollTo = ((options?: ScrollToOptions | number, y?: number) => {
    const goal = typeof options === "object" && options !== null ? options.top : undefined;
    const toBottom = goal !== undefined && goal >= maxScrollTop() - 2;
    const keepGliding = toBottom && !isResizing() && (rafId !== 0 || revealer.isActive());
    if (
      typeof options !== "object" ||
      options === null ||
      goal === undefined ||
      (options.behavior !== "smooth" && !keepGliding)
    ) {
      stopSpring();
      Reflect.apply(
        nativeScrollTo,
        scroller,
        typeof options === "number" ? [options, y ?? 0] : [options],
      );
      return;
    }
    aimAt(goal, toBottom);
  }) as typeof scroller.scrollTo;

  scroller.scrollBy = ((options?: ScrollToOptions | number, y?: number) => {
    const delta = typeof options === "object" && options !== null ? (options.top ?? 0) : 0;
    const nearBottom = rafId !== 0 || maxScrollTop() - scroller.scrollTop <= 2 * delta + 2;
    if (delta > 0 && nearBottom && !isResizing() && revealer.isActive() && !revealer.wasPushed()) {
      aimAt(maxScrollTop(), true);
      return;
    }
    Reflect.apply(
      nativeScrollBy,
      scroller,
      typeof options === "number" ? [options, y ?? 0] : [options],
    );
  }) as typeof scroller.scrollBy;

  const userGestures = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
  for (const eventName of userGestures) {
    scroller.addEventListener(eventName, stopSpring, { passive: true });
  }

  return {
    isActive: () => rafId !== 0,
    stop: stopSpring,
    dispose: () => {
      stopSpring();
      Reflect.deleteProperty(scroller, "scrollTo");
      Reflect.deleteProperty(scroller, "scrollBy");
      for (const eventName of userGestures) {
        scroller.removeEventListener(eventName, stopSpring);
      }
    },
  };
}
