import { resolveVisibleRowShift } from "./timelineMotion.logic";
import { createTimelineRevealer } from "./timelineReveal";
import { attachSmoothTimelineFollow } from "./timelineSmoothFollow";

const SLIDE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const SLIDE_MS = 260;
const ENTER_MS = 220;
const EXIT_MS = 100;
/** A newly appended row can mount slightly after appearing in the data model. */
const MOUNT_GRACE_MS = 1_000;
const FOLD_SETTLE_MS = 300;
/** Suppress row FLIP/fade animations while the user is actively scrolling the timeline. */
const USER_SCROLL_QUIET_MS = 240;

interface RowSnapshot {
  readonly element: HTMLElement;
  /** Animated wrapper (LegendList wraps each row in an overflow-clipped contain box). */
  readonly movable: HTMLElement;
  readonly top: number;
  readonly height: number;
  readonly left: number;
  readonly width: number;
  readonly contentKey: string | undefined;
}

export interface TimelineMotionState {
  readonly animate: boolean;
  readonly revealEnabled: boolean;
  /** Thread just opened: rows are measuring into place and should stay calm. */
  readonly calm?: boolean;
  readonly ids: ReadonlySet<string>;
  readonly arrivals: ReadonlyMap<string, number>;
}

const activeSlides = new WeakMap<HTMLElement, { animation: Animation; fromPx: number }>();
const activeFades = new WeakMap<HTMLElement, { animation: Animation; fromOpacity: number }>();

function progressOf(animation: Animation): number {
  return animation.effect?.getComputedTiming().progress ?? 1;
}

function currentOffsetPx(element: HTMLElement): number {
  const slide = activeSlides.get(element);
  return slide ? slide.fromPx * (1 - progressOf(slide.animation)) : 0;
}

function currentOpacity(element: HTMLElement): number {
  const fade = activeFades.get(element);
  return fade ? fade.fromOpacity + (1 - fade.fromOpacity) * progressOf(fade.animation) : 1;
}

interface SlideTiming {
  readonly duration: number;
  readonly easing: string;
  readonly delay?: number;
}

function slideElement(
  element: HTMLElement,
  fromPx: number,
  timing: SlideTiming = { duration: SLIDE_MS, easing: SLIDE_EASE },
) {
  activeSlides.get(element)?.animation.cancel();
  activeSlides.delete(element);
  if (Math.abs(fromPx) < 0.5 || typeof element.animate !== "function") return;
  const animation = element.animate(
    [{ transform: `translateY(${fromPx}px)` }, { transform: "none" }],
    { id: "evie-timeline-slide", fill: "backwards", ...timing },
  );
  activeSlides.set(element, { animation, fromPx });
  return animation;
}

function fadeElement(element: HTMLElement, delay: number, fromOpacity = 0) {
  activeFades.get(element)?.animation.cancel();
  activeFades.delete(element);
  if (fromOpacity > 0.98 || typeof element.animate !== "function") return;
  const animation = element.animate([{ opacity: fromOpacity }, { opacity: 1 }], {
    id: "evie-timeline-enter",
    duration: ENTER_MS,
    delay,
    easing: "ease-out",
    fill: "backwards",
  });
  activeFades.set(element, { animation, fromOpacity });
}

function enterElement(element: HTMLElement, delay: number) {
  fadeElement(element, delay);
  slideElement(element, 6, { duration: ENTER_MS, delay, easing: SLIDE_EASE });
}

/**
 * Coordinates smooth row FLIP transitions, ghost fades on turn collapse, zero-reflow CSS
 * highlight text reveal, and critically damped continuous bottom-follow scrolling.
 */
export function attachTimelineMotion(scroller: HTMLElement, readState: () => TimelineMotionState) {
  let snapshots = new Map<string, RowSnapshot>();
  let lastScrollTop = scroller.scrollTop;
  let lastContentHeight = scroller.scrollHeight;
  let lastFoldAt = Number.NEGATIVE_INFINITY;
  let userScrollingUntil = Number.NEGATIVE_INFINITY;
  let stale = false;

  const cancelTransientRowAnimations = () => {
    for (const { movable } of snapshots.values()) {
      slideElement(movable, 0);
      fadeElement(movable, 0, 1);
    }
  };

  const measureRows = () => {
    const next = new Map<string, RowSnapshot>();
    const viewport = scroller.getBoundingClientRect();
    const flowOrigin = viewport.top - scroller.scrollTop;

    for (const row of scroller.querySelectorAll<HTMLElement>("[data-timeline-row-id]")) {
      const id = row.dataset.timelineRowId;
      const box = row.getBoundingClientRect();
      if (id === undefined || box.width === 0) continue;
      const movable = row.closest<HTMLElement>('[style*="contain"]') ?? row;
      const top = box.top - currentOffsetPx(movable);
      next.set(id, {
        element: row,
        movable,
        top: top - flowOrigin,
        height: box.height,
        left: box.left - viewport.left,
        width: box.width,
        contentKey: undefined,
      });

      for (const block of row.querySelectorAll<HTMLElement>("[data-evie-motion]")) {
        const inner = block.getBoundingClientRect();
        next.set(`${id}\0${block.dataset.evieMotion}`, {
          element: block,
          movable: block,
          top: inner.top - currentOffsetPx(block) - box.top,
          height: inner.height,
          left: inner.left - viewport.left,
          width: inner.width,
          contentKey: block.dataset.evieMotionKey,
        });
      }
    }
    return next;
  };

  const spawnExitGhost = (snapshot: RowSnapshot, topPx: number, opacity: number) => {
    const host = scroller.parentElement;
    if (!host || opacity < 0.05 || typeof HTMLElement.prototype.animate !== "function") return;
    const ghost = snapshot.element.cloneNode(true) as HTMLElement;
    for (const node of [ghost, ...ghost.querySelectorAll("*")]) {
      node.removeAttribute("id");
      node.removeAttribute("data-timeline-row-id");
      node.removeAttribute("data-message-id");
    }
    ghost.ariaHidden = "true";
    ghost.inert = true;

    const scrollerBox = scroller.getBoundingClientRect();
    const hostBox = host.getBoundingClientRect();
    const composerOverlay = document.querySelector("[data-chat-composer-overlay]");
    const clipBottom = Math.min(
      scrollerBox.bottom,
      composerOverlay?.getBoundingClientRect().top ?? scrollerBox.bottom,
    );

    const layer = document.createElement("div");
    layer.className = "pointer-events-none absolute overflow-clip";
    layer.style.cssText = `top:${scrollerBox.top - hostBox.top}px;left:0;width:${scroller.clientWidth}px;height:${Math.max(0, clipBottom - scrollerBox.top)}px`;
    ghost.style.cssText = `position:absolute;left:${snapshot.left}px;width:${snapshot.width}px;top:${topPx - lastScrollTop}px;height:${snapshot.height}px`;
    layer.dataset.evieTimelineGhost = "";
    layer.append(ghost);
    host.append(layer);

    const exit = ghost.animate(
      [
        { opacity, transform: "none" },
        { opacity: 0, transform: "translateY(-4px)" },
      ],
      { duration: EXIT_MS, easing: "ease-out", fill: "forwards" },
    );
    const cleanup = () => layer.remove();
    exit.finished.then(cleanup, cleanup);
  };

  const recapture = () => {
    stale = false;
    snapshots = measureRows();
    lastScrollTop = scroller.scrollTop;
    lastContentHeight = scroller.scrollHeight;
  };

  const revealer = createTimelineRevealer(scroller);
  const smoothFollow = attachSmoothTimelineFollow(scroller, revealer);

  const observeTick = (mutations: ReadonlyArray<MutationRecord>) => {
    if (mutations.length > 0 && mutations.every(revealer.isOwnMutation)) return;
    const state = readState();
    const now = performance.now();
    revealer.sync(state);

    if (!state.animate) {
      stale = true;
      return;
    }
    if (now < userScrollingUntil) {
      stale = true;
      return;
    }
    if (stale) {
      recapture();
      return;
    }

    const nextSnapshots = measureRows();
    const currentScrollTop = scroller.scrollTop;
    const currentContentHeight = scroller.scrollHeight;
    const viewHeight = scroller.clientHeight;
    const isVisible = (top: number, height: number, baseScroll: number) =>
      top + height > baseScroll && top < baseScroll + viewHeight;

    let exitCount = 0;
    for (const [key, prev] of snapshots) {
      if (key.includes("\0") || nextSnapshots.has(key) || state.ids.has(key)) continue;
      if (!isVisible(prev.top, prev.height, lastScrollTop)) continue;
      const top = prev.top + currentOffsetPx(prev.movable);
      spawnExitGhost(prev, top, currentOpacity(prev.movable));
      exitCount += 1;
    }
    if (exitCount > 0) lastFoldAt = now;

    const pendingEntrances: HTMLElement[] = [];
    const handedOff = new Set<string>();
    const replaced = new Set<string>();
    let pushedDown = false;

    for (const [key, prev] of snapshots) {
      const sep = key.indexOf("\0");
      if (sep === -1) continue;
      const rowKey = key.slice(0, sep);
      const prevRow = snapshots.get(rowKey);
      const next = nextSnapshots.get(key);
      if (!prevRow || !nextSnapshots.has(rowKey) || next?.element === prev.element) continue;

      const top =
        prevRow.top + currentOffsetPx(prevRow.movable) + prev.top + currentOffsetPx(prev.movable);
      const opacity = currentOpacity(prev.movable);

      const promoted =
        prev.contentKey === undefined ? undefined : nextSnapshots.get(prev.contentKey);
      if (!next && promoted && prev.contentKey !== undefined && !snapshots.has(prev.contentKey)) {
        const fromPx = prevRow.top + currentOffsetPx(prevRow.movable) - promoted.top;
        slideElement(promoted.movable, fromPx + currentOffsetPx(prev.movable));
        fadeElement(promoted.movable, 0, opacity);
        handedOff.add(prev.contentKey);
        continue;
      }
      if (next && next.contentKey === prev.contentKey) {
        slideElement(next.movable, prev.top + currentOffsetPx(prev.movable) - next.top);
        fadeElement(next.movable, 0, opacity);
        continue;
      }
      spawnExitGhost(prev, top, opacity);
      if (!next) continue;
      if (prev.element.dataset.evieMotion === "activity") replaced.add(rowKey);
      enterElement(next.movable, 60);
    }

    for (const [key, next] of nextSnapshots) {
      const prev = snapshots.get(key);
      const sep = key.indexOf("\0");
      if (sep !== -1) {
        if (!snapshots.has(key.slice(0, sep))) continue;
        if (!prev) {
          pendingEntrances.push(next.movable);
        } else if (prev.element === next.element && Math.abs(next.top - prev.top) >= 0.5) {
          pushedDown ||= next.top > prev.top;
          slideElement(next.movable, prev.top - next.top + currentOffsetPx(prev.movable));
        }
        continue;
      }

      if (!prev) {
        const arrivedAt = state.arrivals.get(key);
        if (handedOff.has(key) || arrivedAt === undefined) continue;
        if (now - arrivedAt >= MOUNT_GRACE_MS) continue;
        pendingEntrances.push(next.movable);
        continue;
      }

      const shift = resolveVisibleRowShift({
        contentDeltaPx: next.top - prev.top,
        scrollDeltaPx: currentScrollTop - lastScrollTop,
        contentShrank: currentContentHeight < lastContentHeight - 0.5,
      });
      if (replaced.has(key)) {
        slideElement(next.movable, 0);
        continue;
      }
      if (Math.abs(shift) < 0.5 || Math.abs(shift) > viewHeight) continue;
      if (
        !isVisible(prev.top, prev.height, lastScrollTop) &&
        !isVisible(next.top, next.height, currentScrollTop)
      ) {
        continue;
      }
      pushedDown ||= shift > 0;
      const delay = shift < 0 && exitCount > 0 ? 80 : 0;
      slideElement(next.movable, currentOffsetPx(prev.movable) - shift, {
        duration: SLIDE_MS,
        easing: SLIDE_EASE,
        delay,
      });
    }

    const entranceDelay = pushedDown ? 90 : exitCount > 0 ? 60 : 0;
    for (const el of pendingEntrances) enterElement(el, entranceDelay);

    snapshots = nextSnapshots;
    lastScrollTop = currentScrollTop;
    lastContentHeight = currentContentHeight;
  };

  let lastGestureAt = Number.NEGATIVE_INFINITY;
  const recordGesture = (event: Event) => {
    if (event instanceof PointerEvent && event.buttons === 0) return;
    const now = performance.now();
    lastGestureAt = now;
    if (event.type === "wheel" || event.type === "touchmove") {
      userScrollingUntil = now + USER_SCROLL_QUIET_MS;
      cancelTransientRowAnimations();
      revealer.snapFinished();
      stale = true;
    }
  };

  const onScroll = () => {
    const jump = scroller.scrollTop - lastScrollTop;
    lastScrollTop = scroller.scrollTop;
    const now = performance.now();
    if (smoothFollow.isActive()) return;
    if (Math.abs(jump) >= 0.5) {
      if (now - lastGestureAt < 500 || now - lastFoldAt > FOLD_SETTLE_MS) {
        userScrollingUntil = now + USER_SCROLL_QUIET_MS;
        cancelTransientRowAnimations();
        revealer.snapFinished();
        stale = true;
        return;
      }
    }
    if (now - lastFoldAt > FOLD_SETTLE_MS || now - lastGestureAt < 500) return;
    const viewHeight = scroller.clientHeight;
    if (Math.abs(jump) < 0.5 || Math.abs(jump) > viewHeight) return;
    for (const [key, { movable, top, height }] of snapshots) {
      if (
        key.includes("\0") ||
        top + height < lastScrollTop - viewHeight ||
        top > lastScrollTop + 2 * viewHeight
      ) {
        continue;
      }
      slideElement(movable, currentOffsetPx(movable) + jump);
    }
  };

  const gestures = ["wheel", "touchmove", "pointerdown", "pointermove", "keydown"] as const;
  for (const gesture of gestures) {
    window.addEventListener(gesture, recordGesture, { capture: true, passive: true });
  }

  const observer = new MutationObserver(observeTick);
  observer.observe(scroller, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["style", "data-timeline-row-id"],
  });
  scroller.addEventListener("scroll", onScroll, { passive: true });
  observeTick([]);

  /** Resets all state across thread switches so the previous thread leaves zero ghosts or flicker. */
  const forget = () => {
    for (const { movable } of snapshots.values()) {
      slideElement(movable, 0);
      fadeElement(movable, 0, 1);
    }
    for (const ghost of scroller.parentElement?.querySelectorAll("[data-evie-timeline-ghost]") ??
      []) {
      ghost.remove();
    }
    smoothFollow.stop();
    revealer.forget();
    snapshots = new Map();
    lastFoldAt = Number.NEGATIVE_INFINITY;
    stale = true;
  };

  const stop = () => {
    smoothFollow.dispose();
    revealer.stop();
    observer.disconnect();
    scroller.removeEventListener("scroll", onScroll);
    for (const gesture of gestures) {
      window.removeEventListener(gesture, recordGesture, { capture: true });
    }
  };

  return { stop, forget };
}
