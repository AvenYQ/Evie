import { observeResize } from "~/lib/observeResize";
import { EASE_OUT } from "./motion";

// Weft: hover/selection capsules and guide ticks that slide between project thread rows.
const THREAD_TITLE = "[data-thread-title]";
const ROW = '[data-sidebar-row][data-sidebar-parent^="folder:"]';
const SELECTED = `${ROW}[aria-current]:not([aria-current="false"])`;
const TICK_LENGTH = 18;
const CAPSULE_GAP = 2;
const STIFF = 900;
const STRETCH = 2.8;
const DAMPING = 0.72;
const ROW_GAP_TOLERANCE = 12;

type Span = { top: number; bottom: number; left: number; width: number; group: string | null };
type Sample = { top: number; bottom: number; vTop: number; vBottom: number };
export type RowShiftMotion = { deltaY: number; duration: number; easing: string };
export type RowEnterMotion = { travel: number; duration: number; delay: number; easing: string };

const CROSS_GROUP_OUT_MS = 110;
const CROSS_GROUP_IN_MS = 150;
const CROSS_GROUP_EASING = EASE_OUT;
const CROSS_GROUP_NUDGE = 4;

type RunningPath =
  | { kind: "spring"; samples: Sample[]; dt: number; animation: Animation }
  | { kind: "follow"; fromTop: number; toTop: number; height: number; animation: Animation };

// Step length of the spring simulation; matched to the display's frame interval so the
// motion is the same as when it was stepped once per frame.
let frameStep = 1 / 60;
function measureFrameStep(view: (Window & typeof globalThis) | null) {
  if (view === null) return;
  const stamps: number[] = [];
  const probe = (now: number) => {
    stamps.push(now);
    if (stamps.length < 12) {
      view.requestAnimationFrame(probe);
      return;
    }
    const gaps = stamps
      .slice(1)
      .map((stamp, index) => stamp - stamps[index]!)
      .sort((a, b) => a - b);
    const median = gaps[gaps.length >> 1]! / 1000;
    // Displays refresh at 60Hz or faster; a longer gap is start-up jank, and a step that long
    // makes the stiff spring overshoot every step (the tick trembles).
    if (median > 1 / 250 && median < 1 / 25) frameStep = Math.min(1 / 60, median);
  };
  view.requestAnimationFrame(probe);
}

// Two springs per element: the leading edge is stiff and the trailing edge soft, so a
// moving piece stretches toward its target and then recovers. The whole path is worked out
// up front and handed to the browser as a transform animation, so it keeps playing on the
// compositor while the main thread is busy (e.g. rendering a long conversation).
function simulate(from: Sample, target: Span, dt: number) {
  const spring = (x: number, v: number, to: number, k: number) => {
    const next = v + (k * (to - x) - 2 * DAMPING * Math.sqrt(k) * v) * dt;
    return [x + next * dt, next] as const;
  };
  const soft = STIFF / (STRETCH * STRETCH);
  const samples: Sample[] = [from];
  let state = from;
  // Which edge leads is re-decided every step; a downward move uses the mirror of the upward
  // rule so it settles the same way instead of snapping its trailing edge back and forth.
  const goingDown = target.top + target.bottom > from.top + from.bottom;
  for (let step = 0; step < 600; step++) {
    const down = goingDown
      ? !(target.top < state.top || target.bottom < state.bottom)
      : target.bottom > state.bottom || target.top > state.top;
    const [top, vTop] = spring(state.top, state.vTop, target.top, down ? soft : STIFF);
    const [bottom, vBottom] = spring(
      state.bottom,
      state.vBottom,
      target.bottom,
      down ? STIFF : soft,
    );
    state = { top, bottom, vTop, vBottom };
    const settled =
      Math.abs(target.top - top) +
        Math.abs(target.bottom - bottom) +
        Math.abs(vTop) +
        Math.abs(vBottom) <
      0.2;
    if (settled) break;
    samples.push(state);
  }
  samples.push({ top: target.top, bottom: target.bottom, vTop: 0, vBottom: 0 });
  return samples;
}

const sameSpan = (a: Span | null, b: Span) =>
  a !== null &&
  a.group === b.group &&
  Math.abs(a.top - b.top) < 0.5 &&
  Math.abs(a.bottom - b.bottom) < 0.5 &&
  Math.abs(a.left - b.left) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5;

function createMover(element: HTMLElement, reducedMotion: MediaQueryList | undefined) {
  let target: Span | null = null;
  let rest: Sample = { top: 0, bottom: 0, vTop: 0, vBottom: 0 };
  let path: RunningPath | null = null;
  let visible = false;
  const ghosts = new Set<HTMLElement>();

  const transform = (left: number, sample: Sample, height: number) =>
    `translate(${left}px, ${sample.top}px) scaleY(${Math.max(2, sample.bottom - sample.top) / height})`;

  // Where the element is right now, read from the running animation's clock.
  const current = (): Sample => {
    if (path === null) return rest;
    if (path.kind === "follow") {
      const progress =
        path.animation.playState === "finished"
          ? 1
          : Number(path.animation.effect?.getComputedTiming().progress ?? 0);
      const top = path.fromTop + (path.toTop - path.fromTop) * progress;
      return { top, bottom: top + path.height, vTop: 0, vBottom: 0 };
    }
    const { samples, dt, animation } = path;
    const elapsed = animation.currentTime === null ? 0 : Number(animation.currentTime) / 1000;
    const position = elapsed / dt;
    const index = Math.floor(position);
    if (index >= samples.length - 1) return samples[samples.length - 1]!;
    const a = samples[index]!;
    const b = samples[index + 1]!;
    const f = position - index;
    return {
      top: a.top + (b.top - a.top) * f,
      bottom: a.bottom + (b.bottom - a.bottom) * f,
      vTop: a.vTop + (b.vTop - a.vTop) * f,
      vBottom: a.vBottom + (b.vBottom - a.vBottom) * f,
    };
  };

  const stop = () => {
    path?.animation.cancel();
    path = null;
  };

  const place = (to: Span) => {
    const height = Math.max(2, to.bottom - to.top);
    rest = { top: to.top, bottom: to.bottom, vTop: 0, vBottom: 0 };
    element.style.width = `${to.width}px`;
    element.style.height = `${height}px`;
    element.style.transform = transform(to.left, rest, height);
  };

  const clearGhosts = () => {
    for (const ghost of ghosts) ghost.remove();
    ghosts.clear();
  };

  const spawnFadeOutGhost = (from: Sample, left: number, width: number, opacity: number) => {
    const parent = element.parentElement;
    if (parent === null) return;
    const height = Math.max(2, from.bottom - from.top);
    const ghost = element.cloneNode(false) as HTMLElement;
    ghost.dataset.weftGhost = "";
    ghost.style.width = `${width}px`;
    ghost.style.height = `${height}px`;
    ghost.style.transform = `translate(${left}px, ${from.top}px) scaleY(1)`;
    ghost.style.opacity = String(opacity);
    ghost.style.transition = "none";
    parent.append(ghost);
    ghosts.add(ghost);
    const animation = ghost.animate([{ opacity }, { opacity: 0 }], {
      duration: CROSS_GROUP_OUT_MS,
      easing: "ease-out",
      fill: "forwards",
    });
    animation.addEventListener(
      "finish",
      () => {
        ghost.remove();
        ghosts.delete(ghost);
      },
      { once: true },
    );
  };

  return {
    isTargeting(next: Span) {
      return visible && sameSpan(target, next);
    },
    // `hidden` keeps tracking the row while transparent, so the piece slides out of a row
    // where it was hidden instead of popping up at the next one.
    moveTo(next: Span | null, hidden = false) {
      if (next === null) {
        if (visible) element.style.opacity = "0";
        visible = false;
        return;
      }
      const opacity = hidden ? "0" : "1";
      if (visible && sameSpan(target, next)) {
        element.style.opacity = opacity;
        return;
      }
      const previous = target;
      target = next;
      if (!visible || reducedMotion?.matches) {
        stop();
        place(next);
        element.style.opacity = opacity;
        visible = true;
        return;
      }
      const from = current();
      const crossGroup =
        previous !== null &&
        previous.group !== null &&
        next.group !== null &&
        previous.group !== next.group;
      if (crossGroup) {
        // Leave from what is on screen now: a hidden piece leaves nothing behind.
        const shown = Number(getComputedStyle(element).opacity);
        if (shown > 0.01) spawnFadeOutGhost(from, previous.left, previous.width, shown);
        stop();
        place(next);
        if (hidden) {
          element.style.transition = "none";
          element.style.opacity = "0";
          void element.offsetWidth;
          element.style.transition = "";
          return;
        }
        element.style.opacity = "1";
        const height = Math.max(2, next.bottom - next.top);
        const dir = next.top >= from.top ? -1 : 1;
        const fromTop = next.top + dir * CROSS_GROUP_NUDGE;
        const animation = element.animate(
          [
            { opacity: 0, transform: `translate(${next.left}px, ${fromTop}px) scaleY(1)` },
            { opacity: 1, transform: `translate(${next.left}px, ${next.top}px) scaleY(1)` },
          ],
          { duration: CROSS_GROUP_IN_MS, easing: CROSS_GROUP_EASING },
        );
        path = { kind: "follow", fromTop, toTop: next.top, height, animation };
        animation.addEventListener(
          "finish",
          () => {
            if (path?.animation === animation) path = null;
          },
          { once: true },
        );
        return;
      }
      element.style.opacity = opacity;
      stop();
      place(next);
      const dt = frameStep;
      const samples = simulate(from, next, dt);
      if (samples.length < 3) return;
      const height = Math.max(2, next.bottom - next.top);
      const animation = element.animate(
        samples.map((sample) => ({ transform: transform(next.left, sample, height) })),
        { duration: (samples.length - 1) * dt * 1000, easing: "linear" },
      );
      path = { kind: "spring", samples, dt, animation };
      animation.addEventListener("finish", () => {
        if (path?.animation === animation) path = null;
      });
    },
    follow(next: Span, shift: RowShiftMotion, onFinish?: () => void) {
      target = next;
      stop();
      place(next);
      element.style.opacity = "1";
      visible = true;
      if (reducedMotion?.matches || Math.abs(shift.deltaY) < 0.5) {
        onFinish?.();
        return;
      }
      const height = Math.max(2, next.bottom - next.top);
      const fromTop = next.top + shift.deltaY;
      const animation = element.animate(
        [
          { transform: `translate(${next.left}px, ${fromTop}px) scaleY(1)` },
          { transform: `translate(${next.left}px, ${next.top}px) scaleY(1)` },
        ],
        { duration: shift.duration, easing: shift.easing },
      );
      path = { kind: "follow", fromTop, toTop: next.top, height, animation };
      animation.addEventListener(
        "finish",
        () => {
          if (path?.animation === animation) {
            path = null;
            onFinish?.();
          }
        },
        { once: true },
      );
    },
    enter(next: Span, motion: RowEnterMotion, onFinish?: () => void) {
      target = next;
      stop();
      place(next);
      element.style.opacity = "1";
      visible = true;
      if (reducedMotion?.matches) {
        onFinish?.();
        return;
      }
      const height = Math.max(2, next.bottom - next.top);
      const fromTop = next.top + motion.travel;
      const animation = element.animate(
        [
          { opacity: 0, transform: `translate(${next.left}px, ${fromTop}px) scaleY(1)` },
          { opacity: 1, transform: `translate(${next.left}px, ${next.top}px) scaleY(1)` },
        ],
        {
          duration: motion.duration,
          delay: motion.delay,
          easing: motion.easing,
          fill: "backwards",
        },
      );
      path = { kind: "follow", fromTop, toTop: next.top, height, animation };
      animation.addEventListener(
        "finish",
        () => {
          if (path?.animation === animation) {
            path = null;
            onFinish?.();
          }
        },
        { once: true },
      );
    },
    dispose() {
      stop();
      clearGhosts();
    },
  };
}

export function createWeftSidebarIndicators(list: HTMLUListElement) {
  const doc = list.ownerDocument;
  const reducedMotion = doc.defaultView?.matchMedia("(prefers-reduced-motion: reduce)");
  list.dataset.weftMotion = "";
  measureFrameStep(doc.defaultView);

  const layer = doc.createElement("li");
  layer.dataset.weftLayer = "";
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  const make = (slot: string) => {
    const element = doc.createElement("div");
    element.dataset.weftIndicator = slot;
    layer.append(element);
    return createMover(element, reducedMotion);
  };
  const hoverCapsule = make("hover-capsule");
  const selectedCapsule = make("selected-capsule");
  const hoverTick = make("hover-tick");
  const selectedTick = make("selected-tick");
  list.append(layer);

  const guides = new Map<
    string,
    { element: HTMLElement; animation: Animation | null; left: number; top: number; height: number }
  >();

  // Read resting geometry in `list`'s layout coordinate space so WAAPI/CSS transforms on `<li>`
  // or `row` (such as the -10px new-thread entrance or scale) never poison indicator placement.
  const layoutBoxInList = (row: HTMLElement) => {
    let top = 0;
    let left = 0;
    let el: HTMLElement | null = row;
    let reachedList = false;
    while (el !== null) {
      if (el === list) {
        reachedList = true;
        break;
      }
      top += el.offsetTop;
      left += el.offsetLeft;
      const parent: Element | null = el.offsetParent;
      if (!(parent instanceof HTMLElement)) break;
      if (parent !== list) {
        top += parent.clientTop;
        left += parent.clientLeft;
      }
      el = parent;
    }
    if (reachedList) {
      const width = row.offsetWidth;
      const height = row.offsetHeight;
      if (height === 0) return null;
      return { top, left, width, height };
    }
    const box = row.getBoundingClientRect();
    if (box.height === 0) return null;
    const origin = list.getBoundingClientRect();
    return {
      top: box.top - origin.top,
      left: box.left - origin.left,
      width: box.width,
      height: box.height,
    };
  };

  const resolveGuideX = (row: HTMLElement) => {
    const rowStyle = getComputedStyle(row);
    const guideToken = parseFloat(rowStyle.getPropertyValue("--weft-guide-x"));
    const layout = layoutBoxInList(row);
    const rowLeft = layout
      ? layout.left
      : row.getBoundingClientRect().left - list.getBoundingClientRect().left;
    if (Number.isFinite(guideToken)) return rowLeft + guideToken;
    const guide = getComputedStyle(row, "::before");
    if (guide.content !== "none" && guide.position === "absolute") {
      return rowLeft + parseFloat(guide.left);
    }
    return rowLeft + 15.5;
  };

  const syncGuides = (
    shifts?: ReadonlyMap<HTMLElement, RowShiftMotion>,
    enters?: ReadonlyMap<HTMLElement, RowEnterMotion>,
  ) => {
    const groups = new Map<string, { items: HTMLElement[]; firstRow: HTMLElement }>();
    for (const child of list.children) {
      if (
        !(child instanceof HTMLElement) ||
        child.hasAttribute("data-weft-layer") ||
        child.hasAttribute("data-weft-curtain")
      ) {
        continue;
      }
      const row = child.querySelector<HTMLElement>(ROW);
      const folderKey = row?.dataset.sidebarParent;
      if (!row || !folderKey) continue;
      let group = groups.get(folderKey);
      if (group === undefined) {
        group = { items: [], firstRow: row };
        groups.set(folderKey, group);
      }
      group.items.push(child);
    }

    // Phase 1 (READ ONLY): measure all guide boxes before writing styles to avoid N× forced reflows.
    let cachedListBox: DOMRect | null = null;
    const readListBox = () => {
      if (cachedListBox === null) cachedListBox = list.getBoundingClientRect();
      return cachedListBox;
    };
    const plans: Array<{
      readonly folderKey: string;
      readonly firstLi: HTMLElement;
      readonly lastLi: HTMLElement;
      readonly top: number;
      readonly height: number;
      readonly left: number;
    }> = [];
    for (const [folderKey, { items, firstRow }] of groups) {
      const firstLi = items[0]!;
      // The "show N more" row carries its own chevron in the guide column; stop at the last thread.
      const lastLi =
        items.findLast((item) => item.querySelector("[data-thread-title]") !== null) ??
        items[items.length - 1]!;
      const useOffsets = firstLi.offsetParent === list && lastLi.offsetParent === list;
      const top = useOffsets
        ? firstLi.offsetTop
        : firstLi.getBoundingClientRect().top - readListBox().top;
      const bottom = useOffsets
        ? lastLi.offsetTop + lastLi.offsetHeight
        : lastLi.getBoundingClientRect().bottom - readListBox().top;
      const height = Math.max(0, bottom - top);
      const left = resolveGuideX(firstRow);
      plans.push({ folderKey, firstLi, lastLi, top, height, left });
    }

    // Phase 2 (WRITE ONLY): mutate guide DOM & styles only when geometry actually changed.
    for (const [folderKey, entry] of guides) {
      if (!groups.has(folderKey)) {
        entry.animation?.cancel();
        entry.element.remove();
        guides.delete(folderKey);
      }
    }

    for (const { folderKey, firstLi, lastLi, top, height, left } of plans) {
      let entry = guides.get(folderKey);
      const isNew = entry === undefined;
      if (entry === undefined) {
        const element = doc.createElement("div");
        element.dataset.weftGuide = folderKey;
        layer.append(element);
        entry = {
          element,
          animation: null,
          left: Number.NaN,
          top: Number.NaN,
          height: Number.NaN,
        };
        guides.set(folderKey, entry);
      }
      if (entry.left !== left) {
        entry.element.style.left = `${left}px`;
        entry.left = left;
      }
      if (entry.top !== top) {
        entry.element.style.top = `${top}px`;
        entry.top = top;
      }
      const previousHeight = Number.isFinite(entry.height) ? entry.height : 0;
      if (entry.height !== height) {
        entry.element.style.height = `${height}px`;
        entry.height = height;
      }

      if (reducedMotion?.matches || height <= 0) continue;

      const shift = shifts?.get(firstLi);
      if (shift !== undefined && Math.abs(shift.deltaY) >= 0.5) {
        entry.animation?.cancel();
        const anim = entry.element.animate(
          [{ transform: `translateY(${shift.deltaY}px)` }, { transform: "translateY(0px)" }],
          { duration: shift.duration, easing: shift.easing },
        );
        entry.animation = anim;
        anim.addEventListener(
          "finish",
          () => {
            if (entry.animation === anim) entry.animation = null;
          },
          { once: true },
        );
      } else if (!isNew && enters !== undefined && height > previousHeight + 0.5) {
        // Rows revealed under an existing guide ("show more"): grow from the old end with them.
        const lastEnter = enters.get(lastLi);
        if (lastEnter !== undefined) {
          entry.animation?.cancel();
          const anim = entry.element.animate(
            [
              { clipPath: `inset(0px 0px ${height - previousHeight}px 0px)` },
              { clipPath: "inset(0px 0px 0px 0px)" },
            ],
            {
              duration: lastEnter.delay + lastEnter.duration,
              easing: lastEnter.easing,
              fill: "backwards",
            },
          );
          entry.animation = anim;
          anim.addEventListener(
            "finish",
            () => {
              if (entry.animation === anim) entry.animation = null;
            },
            { once: true },
          );
        }
      } else if (isNew && enters !== undefined) {
        const lastEnter = enters.get(lastLi) ?? enters.get(firstLi);
        if (lastEnter !== undefined) {
          entry.animation?.cancel();
          const anim = entry.element.animate(
            [{ clipPath: "inset(0px 0px 100% 0px)" }, { clipPath: "inset(0px 0px 0px 0px)" }],
            {
              duration: lastEnter.delay + lastEnter.duration,
              easing: lastEnter.easing,
              fill: "backwards",
            },
          );
          entry.animation = anim;
          anim.addEventListener(
            "finish",
            () => {
              if (entry.animation === anim) entry.animation = null;
            },
            { once: true },
          );
        }
      }
    }
  };

  let hovered: HTMLElement | null = null;
  let lastSelectedRow: HTMLElement | null = null;
  let followingSelected = false;
  // A row just clicked, treated as selected before the app commits the selection, so the
  // selected pieces start moving before the (possibly heavy) conversation render begins.
  let pending: HTMLElement | null = null;
  let pendingTimer = 0;

  const resolveSelectedRow = () => {
    // Collapse curtains hold copies of the leaving rows, selection included; they are not rows.
    const committed =
      Array.from(list.querySelectorAll<HTMLElement>(SELECTED)).find(
        (row) => row.closest("[data-weft-curtain]") === null,
      ) ?? null;
    if (pending !== null && (pending === committed || !pending.isConnected)) pending = null;
    return pending ?? committed;
  };

  const measure = (row: HTMLElement | null) => {
    if (row === null || !row.isConnected) return null;
    const box = layoutBoxInList(row);
    if (box === null) return null;
    const rowLeft = box.left;
    const top = box.top;
    const rowStyle = getComputedStyle(row);
    const guideToken = parseFloat(rowStyle.getPropertyValue("--weft-guide-x"));
    const guide = getComputedStyle(row, "::before");
    const hasGuide =
      Number.isFinite(guideToken) || (guide.content !== "none" && guide.position === "absolute");
    const guideOffset = Number.isFinite(guideToken)
      ? guideToken + 0.5
      : hasGuide
        ? parseFloat(guide.left) + parseFloat(guide.width) / 2
        : 10;
    const guideX = rowLeft + guideOffset;
    const group = row.dataset.sidebarParent ?? null;
    return {
      // Only thread rows sit on the guide; "show more" and other buttons get no tick.
      thread: row.querySelector(THREAD_TITLE) !== null,
      capsule: {
        top: top + CAPSULE_GAP,
        bottom: top + box.height - CAPSULE_GAP,
        left: rowLeft,
        width: box.width,
        group,
      },
      tick: {
        top: top + (box.height - TICK_LENGTH) / 2,
        bottom: top + (box.height + TICK_LENGTH) / 2,
        left: guideX - 1.5,
        width: 3,
        group,
      },
    };
  };

  // Over the selected row the hover pieces stay on that row but transparent.
  const moveHover = (selectedRow: HTMLElement | null) => {
    // Mid-shift the row's box is still at its old spot; re-measuring it would pull the
    // riding pieces back there and they'd jump once the shift settles.
    if (hovered !== null && hovered === followingHover) return;
    const hover = measure(hovered);
    const hidden = hovered !== null && hovered === selectedRow;
    hoverCapsule.moveTo(hover?.capsule ?? null, hidden);
    hoverTick.moveTo(hover?.thread ? hover.tick : null, hidden);
  };

  // Re-sync once the row's own finite entrance/shift motion finishes. Never inspect `{ subtree: true }`
  // or infinite animations: a working thread's spinning status icon (`animate-spin`) has infinite
  // duration and would otherwise keep `Promise.allSettled(...finished)` pending forever.
  let awaitedRow: HTMLElement | null = null;
  const resyncAfterMotion = (row: HTMLElement | null) => {
    if (row === null || row === awaitedRow) return;
    const li = row.closest("li");
    const targets = li !== null && li !== row ? [li, row] : [row];
    const motion = targets
      .flatMap((el) => el.getAnimations())
      .filter((animation) => {
        if (animation.playState !== "running") return false;
        const activeDuration = animation.effect?.getComputedTiming().activeDuration;
        return typeof activeDuration === "number" && Number.isFinite(activeDuration);
      });
    if (motion.length === 0) return;
    awaitedRow = row;
    void Promise.allSettled(motion.map((animation) => animation.finished)).then(() => {
      if (awaitedRow !== row) return;
      awaitedRow = null;
      if (!layer.isConnected || followingSelected || resolveSelectedRow() !== row) return;
      sync();
    });
  };

  // Hover marks the row under the pointer. When rows shift under a still pointer (show more,
  // collapse) it stays at the pointer on whichever row now rests there; re-measuring mid-shift
  // would read the old spot, so later syncs leave it alone until the shift is over.
  let followingHover: HTMLElement | null = null;
  let followingHoverTimer = 0;
  const followHover = (
    selectedRow: HTMLElement | null,
    shifts?: ReadonlyMap<HTMLElement, RowShiftMotion>,
  ) => {
    if (shifts === undefined || shifts.size === 0 || lastPointer === null) {
      moveHover(selectedRow);
      return;
    }
    const pointerY = lastPointer.y;
    hovered =
      Array.from(list.querySelectorAll<HTMLElement>(ROW)).find((row) => {
        if (row.closest("[data-weft-curtain]") !== null) return false;
        const box = row.getBoundingClientRect();
        return (
          pointerY >= box.top - ROW_GAP_TOLERANCE / 3 &&
          pointerY <= box.bottom + ROW_GAP_TOLERANCE / 3
        );
      }) ?? null;
    const hover = hovered === selectedRow ? null : measure(hovered);
    if (hover === null) {
      followingHover = null;
      hoverCapsule.moveTo(null);
      hoverTick.moveTo(null);
      return;
    }
    const still = { deltaY: 0, duration: 0, easing: "linear" };
    hoverCapsule.follow(hover.capsule, still);
    if (hover.thread) hoverTick.follow(hover.tick, still);
    else hoverTick.moveTo(null);
    const row = hovered;
    followingHover = row;
    clearTimeout(followingHoverTimer);
    const longest = Math.max(...Array.from(shifts.values(), (shift) => shift.duration));
    followingHoverTimer = window.setTimeout(() => {
      if (followingHover === row) followingHover = null;
    }, longest + 50);
  };

  const sync = (shifts?: ReadonlyMap<HTMLElement, RowShiftMotion>) => {
    if (!layer.isConnected) list.append(layer);
    syncGuides();
    const selectedRow = resolveSelectedRow();
    lastSelectedRow = selectedRow;
    followingSelected = false;
    const selected = measure(selectedRow);
    selectedCapsule.moveTo(selected?.capsule ?? null);
    selectedTick.moveTo(selected?.thread ? selected.tick : null);
    followHover(selectedRow, shifts);
    resyncAfterMotion(selectedRow);
  };

  // Called synchronously by sidebarListMotion before starting row FLIP transforms, so an
  // unchanged selected row's tick and capsule ride in 1:1 lockstep instead of lagging behind.
  const followShift = (
    shifts: ReadonlyMap<HTMLElement, RowShiftMotion>,
    enters?: ReadonlyMap<HTMLElement, RowEnterMotion>,
  ) => {
    if (!layer.isConnected) list.append(layer);
    if (mutationFrame) {
      window.cancelAnimationFrame(mutationFrame);
      mutationFrame = 0;
    }
    syncGuides(shifts, enters);
    clearTimeout(settleTimer);
    const selectedRow = resolveSelectedRow();
    const selectedLi = selectedRow?.closest("li") ?? null;
    const selectedShift = selectedLi ? shifts.get(selectedLi) : undefined;
    if (selectedRow !== null && selectedRow === lastSelectedRow && selectedShift !== undefined) {
      const selected = measure(selectedRow);
      if (selected !== null) {
        followingSelected = true;
        selectedCapsule.follow(selected.capsule, selectedShift);
        selectedTick.follow(selected.tick, selectedShift, () => {
          followingSelected = false;
          sync();
        });
      }
      followHover(selectedRow, shifts);
      return;
    }
    const selectedEnter = selectedLi ? enters?.get(selectedLi) : undefined;
    // The row itself jumped without motion (e.g. the scroller clamped after a collapse at the
    // bottom); its pieces land with it instead of springing after it. If an active enter/shift
    // follow animation is already targeting this exact resting span (e.g. a second React commit
    // right after a new thread enters), let that smooth animation finish instead of cancelling it.
    if (selectedRow !== null && selectedRow === lastSelectedRow && selectedEnter === undefined) {
      const selected = measure(selectedRow);
      if (selected !== null) {
        if (followingSelected && selectedCapsule.isTargeting(selected.capsule)) {
          followHover(selectedRow, shifts);
          return;
        }
        const still = { deltaY: 0, duration: 0, easing: "linear" };
        selectedCapsule.follow(selected.capsule, still);
        if (selected.thread) selectedTick.follow(selected.tick, still);
        else selectedTick.moveTo(null);
        followHover(selectedRow, shifts);
        return;
      }
    }
    if (selectedRow !== null && selectedRow !== lastSelectedRow && selectedEnter !== undefined) {
      const selected = measure(selectedRow);
      if (selected !== null) {
        lastSelectedRow = selectedRow;
        followingSelected = true;
        selectedCapsule.enter(selected.capsule, selectedEnter);
        selectedTick.enter(selected.tick, selectedEnter, () => {
          followingSelected = false;
          sync();
        });
        followHover(selectedRow, shifts);
        return;
      }
    }
    sync(shifts);
  };

  // Rows move with the native list motion for a moment after a change; follow them once it settles.
  let settleTimer = 0;
  let mutationFrame = 0;
  const syncSoon = () => {
    if (followingSelected && resolveSelectedRow() === lastSelectedRow) return;
    sync();
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      if (followingSelected && resolveSelectedRow() === lastSelectedRow) return;
      sync();
    }, 180);
  };

  let lastPointer: { x: number; y: number } | null = null;
  const onPointerMove = (event: PointerEvent) => {
    // A tap is not a hover; touch would leave the hover pieces stuck on the tapped row.
    if (event.pointerType === "touch") return;
    lastPointer = { x: event.clientX, y: event.clientY };
    const target = event.target instanceof Element ? event.target : null;
    const anyRow = target?.closest<HTMLElement>("[data-sidebar-row]") ?? null;
    // In the gap between two rows the pointer is still "on" the row it came from; dropping
    // the hover there would hide the tick and make it reappear on the next row instead of sliding.
    if (anyRow === null && hovered !== null && hovered.isConnected) {
      const box = hovered.getBoundingClientRect();
      const nearby =
        event.clientY >= box.top - ROW_GAP_TOLERANCE &&
        event.clientY <= box.bottom + ROW_GAP_TOLERANCE;
      if (nearby) return;
    }
    const row = anyRow?.matches(ROW) ? anyRow : null;
    if (row === hovered) return;
    hovered = row;
    followingHover = null;
    if (!layer.isConnected) list.append(layer);
    const selectedRow =
      followingSelected && resolveSelectedRow() === lastSelectedRow
        ? lastSelectedRow
        : resolveSelectedRow();
    moveHover(selectedRow);
  };
  const onPointerLeave = () => {
    hovered = null;
    followingHover = null;
    lastPointer = null;
    hoverCapsule.moveTo(null);
    hoverTick.moveTo(null);
  };
  const onClick = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    if (!(event.target instanceof Element)) return;
    const row = event.target.closest<HTMLElement>(ROW);
    // Clicks on a row's own buttons or inputs don't select it.
    if (row === null || event.target.closest("button, a, input, textarea, [role='button']") !== row)
      return;
    // Only a thread click changes the selection; "show more" / "collapse" only expand the list.
    if (row.querySelector(THREAD_TITLE) === null) return;
    pending = row;
    clearTimeout(pendingTimer);
    pendingTimer = window.setTimeout(() => {
      pending = null;
      sync();
    }, 1500);
    sync();
  };
  // Wheel scrolling moves rows under a still pointer without any pointermove.
  const scroller = list.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
  let scrollFrame = 0;
  const onScroll = () => {
    if (lastPointer === null || scrollFrame) return;
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      if (lastPointer === null) return;
      const under = doc.elementFromPoint(lastPointer.x, lastPointer.y);
      const row = under?.closest<HTMLElement>(ROW) ?? null;
      if (row === hovered || (row !== null && !list.contains(row))) return;
      hovered = row;
      followingHover = null;
      if (!layer.isConnected) list.append(layer);
      const selectedRow =
        followingSelected && resolveSelectedRow() === lastSelectedRow
          ? lastSelectedRow
          : resolveSelectedRow();
      moveHover(selectedRow);
    });
  };
  scroller?.addEventListener("scroll", onScroll, { passive: true });
  list.addEventListener("click", onClick);
  list.addEventListener("pointermove", onPointerMove, { passive: true });
  list.addEventListener("pointerleave", onPointerLeave);

  const isWeftInternal = (node: Node) =>
    node === layer ||
    layer.contains(node) ||
    (node instanceof Element && node.closest("[data-weft-layer], [data-weft-curtain]") !== null);

  const mutations = new MutationObserver((records) => {
    let hasRelevant = false;
    let hasCurrentChange = false;
    for (const record of records) {
      if (isWeftInternal(record.target)) continue;
      hasRelevant = true;
      if (record.type === "attributes" && record.attributeName === "aria-current") {
        hasCurrentChange = true;
      }
    }
    if (!hasRelevant) return;
    if (hovered !== null && !hovered.isConnected) {
      hovered = null;
      followingHover = null;
    }
    if (hasCurrentChange) {
      if (mutationFrame) {
        window.cancelAnimationFrame(mutationFrame);
        mutationFrame = 0;
      }
      syncSoon();
      return;
    }
    if (!mutationFrame) {
      mutationFrame = window.requestAnimationFrame(() => {
        mutationFrame = 0;
        syncSoon();
      });
    }
  });
  mutations.observe(list, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-current"],
  });
  const stopResize = observeResize(list, syncSoon);

  sync();

  return {
    followShift,
    dispose() {
      awaitedRow = null;
      clearTimeout(settleTimer);
      clearTimeout(pendingTimer);
      clearTimeout(followingHoverTimer);
      window.cancelAnimationFrame(scrollFrame);
      window.cancelAnimationFrame(mutationFrame);
      scroller?.removeEventListener("scroll", onScroll);
      list.removeEventListener("click", onClick);
      mutations.disconnect();
      stopResize();
      list.removeEventListener("pointermove", onPointerMove);
      list.removeEventListener("pointerleave", onPointerLeave);
      for (const mover of [hoverCapsule, selectedCapsule, hoverTick, selectedTick]) mover.dispose();
      for (const entry of guides.values()) {
        entry.animation?.cancel();
        entry.element.remove();
      }
      guides.clear();
      layer.remove();
      delete list.dataset.weftMotion;
    },
  };
}

export type WeftSidebarIndicators = ReturnType<typeof createWeftSidebarIndicators>;
