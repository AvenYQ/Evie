import {
  DURATION_COLLAPSE,
  DURATION_HOVER,
  DURATION_LAYOUT,
  EASE_DRAWER,
  EASE_OUT,
  EASE_STOCK,
} from "./motion";
import type { RowEnterMotion, RowShiftMotion, WeftSidebarIndicators } from "./sidebarIndicators";

// Weft: compositor-only sidebar list motion (iOS drawer-eased staggered cascade reveal + clipped
// collapse curtain + new-thread entry + lockstep indicator follow across sections, folders, shelves, and reveal rows).
const OPEN_DURATION = DURATION_LAYOUT;
const CLOSE_DURATION = DURATION_COLLAPSE;
const NEW_THREAD_DURATION = 300;
const NEW_THREAD_SHIFT_DURATION = 280;
const NEW_THREAD_TRAVEL = -10;
const OPEN_EASING = EASE_DRAWER;
const CLOSE_EASING = EASE_DRAWER;
const CASCADE_STAGGER = 22;
const CASCADE_MAX_DELAY = 132;
const CLOSE_ROW_DURATION = 160;
const CLOSE_ROW_STAGGER = 14;
const CLOSE_ROW_MAX_DELAY = 84;
const FRESH_INK_DURATION = 560;
const STOCK_TIMING = { duration: DURATION_HOVER, easing: EASE_STOCK } as const;
const MAX_FADED_ROWS_PER_UPDATE = 40;
const VIEWPORT_MARGIN = 120;
// Match EASE_DRAWER (`cubic-bezier(0.32, 0.72, 0, 1)`) so a collapsing folder's guide
// finishes retracting with its topmost row's text instead of lingering in the empty top inset.
const DRAWER_P1X = 0.32;
const DRAWER_P1Y = 0.72;
const GUIDE_FADE_START_RATIO = 0.85;
const GUIDE_FADE_END_RATIO = 0.3;
const GUIDE_MIN_FADE_MS = 16;

function drawerProgressAtTime(ms: number, duration: number): number {
  const x = duration <= 0 ? 1 : Math.min(1, Math.max(0, ms / duration));
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const u = (lo + hi) * 0.5;
    const inv = 1 - u;
    const sampleX = 3 * inv * inv * u * DRAWER_P1X + u * u * u;
    if (sampleX < x) lo = u;
    else hi = u;
  }
  const u = (lo + hi) * 0.5;
  const inv = 1 - u;
  return 3 * inv * inv * u * DRAWER_P1Y + 3 * inv * u * u + u * u * u;
}

function drawerTimeAtProgress(targetProgress: number, duration: number): number {
  if (targetProgress <= 0) return 0;
  if (targetProgress >= 1) return duration;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const u = (lo + hi) * 0.5;
    const inv = 1 - u;
    const sampleY = 3 * inv * inv * u * DRAWER_P1Y + 3 * inv * u * u + u * u * u;
    if (sampleY < targetProgress) lo = u;
    else hi = u;
  }
  const u = (lo + hi) * 0.5;
  const inv = 1 - u;
  return (3 * inv * inv * u * DRAWER_P1X + u * u * u) * duration;
}

const rowTravel = (height: number) => Math.min(height, 40);

type RemovedRow = { node: HTMLElement; position: RowSnapshot; visualTop: number; opacity: number };

type RowSnapshot = {
  top: number;
  left: number;
  width: number;
  height: number;
  folderKey: string | null;
  expanded: boolean;
  parentFolder: string | null;
};

function progress(animation: Animation) {
  return animation.playState === "finished"
    ? 1
    : Number(animation.effect?.getComputedTiming().progress ?? 0);
}

function stripCloneIdentifiers(root: HTMLElement) {
  for (const element of [root, ...root.querySelectorAll("*")]) {
    for (const attribute of Array.from(element.attributes)) {
      if (
        (attribute.name === "id" && element.namespaceURI !== "http://www.w3.org/2000/svg") ||
        attribute.name === "data-thread-item" ||
        attribute.name === "data-thread-selection-safe" ||
        attribute.name === "data-testid"
      ) {
        element.removeAttribute(attribute.name);
      }
    }
  }
}

// A collapsible section header (Projects, Chats) toggles every row under it like one big folder.
const SECTION_PREFIX = "section:";
const isSectionKey = (key: string | null) => key !== null && key.startsWith(SECTION_PREFIX);

function snapshotRow(node: HTMLElement): RowSnapshot {
  let folderKey: string | null = null;
  let expanded = false;
  if (node.dataset.weftSection !== undefined) {
    return {
      top: node.offsetTop,
      left: node.offsetLeft,
      width: node.offsetWidth,
      height: node.offsetHeight,
      folderKey: SECTION_PREFIX + node.dataset.weftSection,
      expanded: node.querySelector("[aria-expanded]")?.getAttribute("aria-expanded") === "true",
      parentFolder: null,
    };
  }
  if (node.dataset.testid === "sidebar-project-folder") {
    const headerRow = node.querySelector<HTMLElement>('[data-sidebar-row^="folder:"]');
    folderKey = headerRow?.dataset.sidebarRow ?? null;
    expanded = headerRow?.getAttribute("aria-expanded") === "true";
  } else {
    const shelfHeader = node.querySelector<HTMLElement>('[data-sidebar-row^="shelf:"]');
    if (shelfHeader !== null) {
      folderKey = shelfHeader.dataset.sidebarRow ?? null;
      expanded = shelfHeader.getAttribute("aria-expanded") === "true";
    }
  }
  const parentFolder =
    folderKey === null
      ? (node.querySelector<HTMLElement>(
          '[data-sidebar-parent^="folder:"], [data-sidebar-parent^="shelf:"]',
        )?.dataset.sidebarParent ?? null)
      : null;
  return {
    top: node.offsetTop,
    left: node.offsetLeft,
    width: node.offsetWidth,
    height: node.offsetHeight,
    folderKey,
    expanded,
    parentFolder,
  };
}

/** Position the list so all direct children's offsetTop share an origin. */
export function createWeftSidebarListMotion(
  parent: HTMLUListElement,
  indicators?: WeftSidebarIndicators,
) {
  let positions: Map<HTMLElement, RowSnapshot> | null = null;
  let disposed = false;
  const reducedMotion = parent.ownerDocument.defaultView?.matchMedia(
    "(prefers-reduced-motion: reduce)",
  );
  const running = new Map<HTMLElement, { animation: Animation; offset: number }>();
  const entering = new Map<HTMLElement, { animation: Animation; travel: number }>();
  const exiting = new Map<HTMLElement, Animation>();
  const curtains = new Map<HTMLElement, Animation>();
  const freshTimers = new Map<HTMLElement, number>();
  let released: Map<HTMLElement, number> | null = null;

  const scroller = parent.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
  let scrollTop = scroller?.scrollTop ?? 0;
  const trackScroll = () => {
    scrollTop = scroller?.scrollTop ?? 0;
  };
  scroller?.addEventListener("scroll", trackScroll, { passive: true });

  const isRealListChild = (node: Element): node is HTMLElement =>
    node instanceof HTMLElement &&
    !exiting.has(node) &&
    !curtains.has(node) &&
    !node.hasAttribute("data-weft-layer") &&
    !node.hasAttribute("data-weft-curtain");

  const isNearViewport = (top: number, height: number) => {
    if (scroller === null || scroller.clientHeight === 0) return true;
    const viewTop = scroller.scrollTop - VIEWPORT_MARGIN;
    const viewBottom = scroller.scrollTop + scroller.clientHeight + VIEWPORT_MARGIN;
    return top + height >= viewTop && top <= viewBottom;
  };

  const remainingOffset = (node: HTMLElement) => {
    const current = running.get(node);
    const run = current ? current.offset * (1 - progress(current.animation)) : 0;
    const entry = entering.get(node);
    const enter = entry ? entry.travel * (1 - progress(entry.animation)) : 0;
    return run + enter;
  };

  const clearCurtains = () => {
    for (const animation of curtains.values()) animation.cancel();
    for (const curtain of curtains.keys()) curtain.remove();
    curtains.clear();
  };

  const clearFades = () => {
    for (const entry of entering.values()) entry.animation.cancel();
    for (const animation of exiting.values()) animation.cancel();
    for (const node of exiting.keys()) node.remove();
    entering.clear();
    exiting.clear();
    clearCurtains();
  };

  const clearFreshTimers = () => {
    for (const [row, timer] of freshTimers) {
      clearTimeout(timer);
      delete row.dataset.weftFresh;
    }
    freshTimers.clear();
  };

  const markFresh = (node: HTMLElement) => {
    const row = node.querySelector<HTMLElement>("[data-sidebar-row]");
    if (row === null) return;
    const existing = freshTimers.get(row);
    if (existing !== undefined) clearTimeout(existing);
    row.dataset.weftFresh = "true";
    const timer = window.setTimeout(() => {
      delete row.dataset.weftFresh;
      freshTimers.delete(row);
    }, FRESH_INK_DURATION);
    freshTimers.set(row, timer);
  };

  const fadeOutStock = (
    node: HTMLElement,
    position: RowSnapshot,
    travel: number,
    shift: number,
  ) => {
    if (position.height === 0) return;
    const clone = node.cloneNode(true) as HTMLElement;
    stripCloneIdentifiers(clone);
    clone.setAttribute("aria-hidden", "true");
    clone.inert = true;
    Object.assign(clone.style, {
      position: "absolute",
      top: `${position.top + remainingOffset(node) + shift}px`,
      left: `${position.left}px`,
      width: `${position.width}px`,
      height: `${position.height}px`,
      margin: "0",
      boxSizing: "border-box",
      contentVisibility: "visible",
      transform: "none",
      transition: "none",
      pointerEvents: "none",
    });
    parent.append(clone);
    const entry = entering.get(node);
    const entryProgress = entry ? progress(entry.animation) : 1;
    const animation = clone.animate(
      [
        { opacity: entryProgress, transform: "translateY(0px)" },
        { opacity: 0, transform: `translateY(${travel}px)` },
      ],
      STOCK_TIMING,
    );
    exiting.set(clone, animation);
    animation.addEventListener(
      "finish",
      () => {
        clone.remove();
        exiting.delete(clone);
      },
      { once: true },
    );
  };

  const collapseFolderCurtain = (
    items: Array<RemovedRow>,
    topAnchor: number,
    isFolderClose: boolean,
  ) => {
    const visibleItems = items.filter((item) =>
      isNearViewport(item.visualTop, item.position.height),
    );
    if (visibleItems.length === 0) return;
    const last = visibleItems[visibleItems.length - 1]!;
    const totalH = Math.max(0, last.visualTop + last.position.height - topAnchor);
    if (totalH <= 0) return;

    const curtain = parent.ownerDocument.createElement("li");
    curtain.dataset.weftCurtain = "";
    curtain.setAttribute("aria-hidden", "true");
    curtain.inert = true;
    Object.assign(curtain.style, {
      position: "absolute",
      top: `${topAnchor}px`,
      left: "0",
      right: "0",
      height: `${totalH}px`,
      margin: "0",
      padding: "0",
      listStyle: "none",
      pointerEvents: "none",
      overflow: "hidden",
      zIndex: "0",
    });

    const guideGroups = new Map<
      string,
      { first: RemovedRow; last: RemovedRow; firstClone: HTMLElement; firstEndMs: number }
    >();
    visibleItems.forEach((item, index) => {
      const { node, position, visualTop, opacity } = item;
      const clone = node.cloneNode(true) as HTMLElement;
      stripCloneIdentifiers(clone);
      clone.setAttribute("aria-hidden", "true");
      clone.inert = true;
      Object.assign(clone.style, {
        position: "absolute",
        top: `${visualTop - topAnchor}px`,
        left: `${position.left}px`,
        width: `${position.width}px`,
        height: `${position.height}px`,
        margin: "0",
        boxSizing: "border-box",
        contentVisibility: "visible",
        transform: "none",
        transition: "none",
        pointerEvents: "none",
      });
      curtain.append(clone);
      const rev = visibleItems.length - 1 - index;
      const shouldStagger = isFolderClose || visibleItems.length > 1;
      const delay = shouldStagger ? Math.min(rev * CLOSE_ROW_STAGGER, CLOSE_ROW_MAX_DELAY) : 0;
      const duration = shouldStagger ? CLOSE_ROW_DURATION : 180;
      if (position.parentFolder !== null && clone.querySelector("[data-thread-title]") !== null) {
        const existing = guideGroups.get(position.parentFolder);
        if (existing === undefined) {
          guideGroups.set(position.parentFolder, {
            first: item,
            last: item,
            firstClone: clone,
            firstEndMs: delay + duration,
          });
        } else {
          existing.last = item;
        }
      }
      clone.animate(
        [
          { opacity, transform: "translate3d(0px, 0px, 0px) scale(1)" },
          { opacity: 0, transform: "translate3d(0px, -8px, 0px) scale(0.985)" },
        ],
        { duration, delay, easing: CLOSE_EASING, fill: "both" },
      );
    });

    parent.append(curtain);
    for (const [folderKey, { first, last, firstClone, firstEndMs }] of guideGroups) {
      const guideTop = first.visualTop - topAnchor;
      const guideBottom = last.visualTop + last.position.height - topAnchor;
      const guideHeight = Math.max(0, guideBottom - guideTop);
      const visibleGuideTop = Math.max(0, guideTop);
      const visibleGuideBottom = Math.min(totalH, guideBottom);
      const visibleGuideHeight = visibleGuideBottom - visibleGuideTop;
      if (guideHeight <= 0 || visibleGuideHeight <= 0) continue;
      const row = firstClone.querySelector<HTMLElement>("[data-sidebar-row]");
      const guideToken = row
        ? parseFloat(getComputedStyle(row).getPropertyValue("--weft-guide-x"))
        : NaN;
      const guideLeft = first.position.left + (Number.isFinite(guideToken) ? guideToken : 15.5);
      const guide = parent.ownerDocument.createElement("div");
      guide.dataset.weftGuideCurtain = folderKey;
      Object.assign(guide.style, {
        top: `${guideTop}px`,
        left: `${guideLeft}px`,
        height: `${guideHeight}px`,
        opacity: String(first.opacity),
      });
      curtain.append(guide);

      const rowHeight = first.position.height;
      const endRemain = Math.min(
        visibleGuideHeight * GUIDE_FADE_END_RATIO,
        rowHeight * GUIDE_FADE_END_RATIO,
      );
      const startRemain = Math.min(visibleGuideHeight, rowHeight * GUIDE_FADE_START_RATIO);
      const clipEndMs = drawerTimeAtProgress(
        1 - (visibleGuideTop + endRemain) / totalH,
        CLOSE_DURATION,
      );
      const clipStartMs = drawerTimeAtProgress(
        1 - (visibleGuideTop + startRemain) / totalH,
        CLOSE_DURATION,
      );
      const endMs = Math.max(1, Math.min(clipEndMs, firstEndMs));
      const startMs = Math.max(0, Math.min(clipStartMs, Math.max(0, endMs - GUIDE_MIN_FADE_MS)));
      const curtainBottomAtStart = totalH * (1 - drawerProgressAtTime(startMs, CLOSE_DURATION));
      const startClipBottom = Math.max(
        0,
        guideBottom - Math.min(guideBottom, curtainBottomAtStart),
      );
      guide.animate(
        [
          {
            opacity: first.opacity,
            transform: "translateY(0px)",
            clipPath: `inset(0px 0px ${startClipBottom}px 0px)`,
          },
          {
            opacity: 0,
            transform: "translateY(-6px)",
            clipPath: `inset(0px 0px ${guideHeight}px 0px)`,
          },
        ],
        {
          delay: startMs,
          duration: Math.max(1, endMs - startMs),
          easing: CLOSE_EASING,
          fill: "forwards",
        },
      );
    }
    const clipAnim = curtain.animate(
      [{ clipPath: "inset(0px 0px 0px 0px)" }, { clipPath: `inset(0px 0px ${totalH}px 0px)` }],
      { duration: CLOSE_DURATION, easing: CLOSE_EASING, fill: "forwards" },
    );
    curtains.set(curtain, clipAnim);
    clipAnim.addEventListener(
      "finish",
      () => {
        curtain.remove();
        curtains.delete(curtain);
      },
      { once: true },
    );
  };

  const cancel = (node: HTMLElement) => {
    running.get(node)?.animation.cancel();
    running.delete(node);
  };

  const suspend = () => {
    for (const node of running.keys()) cancel(node);
    clearFades();
    positions = null;
    released = null;
  };

  const move = (node: HTMLElement, offset: number, duration: number, easing: string) => {
    cancel(node);
    const entry = entering.get(node);
    if (entry) entry.travel = 0;
    if (offset === 0 && !entry) return;
    const animation = node.animate(
      [{ transform: `translateY(${offset}px)` }, { transform: "translateY(0px)" }],
      { duration, easing },
    );
    running.set(node, { animation, offset });
    animation.addEventListener(
      "finish",
      () => {
        if (running.get(node)?.animation === animation) running.delete(node);
      },
      { once: true },
    );
  };

  return {
    update(animate: boolean) {
      if (disposed) return;
      // A hidden list (the closed narrow sheet stays mounted) reports zero
      // offsets, which would make the first pass after it opens animate every row.
      if (parent.getClientRects().length === 0) {
        suspend();
        return;
      }

      const next = new Map<HTMLElement, RowSnapshot>(
        Array.from(parent.children)
          .filter(isRealListChild)
          .map((node) => [node, snapshotRow(node)]),
      );

      const nextOrder = [...next.keys()];
      const oldOrder = positions === null ? [] : [...positions.keys()];
      const isProjectFolder = (snapshot: RowSnapshot | undefined) =>
        snapshot !== undefined && snapshot.folderKey !== null && !isSectionKey(snapshot.folderKey);
      const hasSections = nextOrder.some((node) => isSectionKey(next.get(node)!.folderKey));
      const hasFolders =
        nextOrder.some((node) => isProjectFolder(next.get(node))) ||
        oldOrder.some((node) => isProjectFolder(positions?.get(node)));

      const openedFolders = new Set<string>();
      const closedFolders = new Set<string>();
      const headerAfterByFolder = new Map<string, RowSnapshot>();
      if ((hasFolders || hasSections) && positions !== null) {
        const prevExpanded = new Map<string, boolean>();
        for (const snapshot of positions.values()) {
          if (snapshot.folderKey !== null) prevExpanded.set(snapshot.folderKey, snapshot.expanded);
        }
        for (const snapshot of next.values()) {
          if (snapshot.folderKey === null) continue;
          headerAfterByFolder.set(snapshot.folderKey, snapshot);
          const beforeExpanded = prevExpanded.get(snapshot.folderKey);
          if (beforeExpanded === false && snapshot.expanded) openedFolders.add(snapshot.folderKey);
          if (beforeExpanded === true && !snapshot.expanded) closedFolders.add(snapshot.folderKey);
        }
      }

      let fadeCount = 0;
      if (positions !== null) {
        for (const [node, position] of positions) {
          if (!next.has(node) && position.height > 0) fadeCount++;
        }
        for (const [node, position] of next) {
          if (!positions.has(node) && position.height > 0) fadeCount++;
        }
      }

      const isFolderToggle = openedFolders.size > 0 || closedFolders.size > 0;

      // Rows under a section that just opened or closed move as that section's group.
      const sectionOf = (
        order: readonly HTMLElement[],
        snapshots: Map<HTMLElement, RowSnapshot>,
      ) => {
        const owner = new Map<HTMLElement, string>();
        let current: string | null = null;
        for (const node of order) {
          const key = snapshots.get(node)!.folderKey;
          if (isSectionKey(key)) {
            current = key;
            continue;
          }
          if (current !== null && (openedFolders.has(current) || closedFolders.has(current))) {
            owner.set(node, current);
          }
        }
        return owner;
      };
      const nextSection = sectionOf(nextOrder, next);
      const prevSection =
        positions === null ? new Map<HTMLElement, string>() : sectionOf(oldOrder, positions);
      const shouldAnimate =
        animate &&
        positions !== null &&
        !reducedMotion?.matches &&
        (isFolderToggle || fadeCount <= MAX_FADED_ROWS_PER_UPDATE);

      // A removal near the bottom shrinks the list and the browser clamps scrollTop, moving
      // every row on screen; offsets include that shift so those rows slide instead of jump.
      let shift = 0;
      if (scroller !== null) {
        const max = scroller.scrollHeight - scroller.clientHeight;
        if (scrollTop > max && scroller.scrollTop >= max - 1) {
          shift = scroller.scrollTop - scrollTop;
        }
      }

      const movedDelta = new Map<HTMLElement, number>();
      const ridingDelta = (
        order: readonly HTMLElement[],
        index: number,
        retained: (node: HTMLElement) => boolean,
      ) => {
        for (let cursor = index - 1; cursor >= 0; cursor--) {
          const node = order[cursor]!;
          const delta = movedDelta.get(node);
          if (delta !== undefined) return delta;
          if (retained(node)) return remainingOffset(node);
        }
        return undefined;
      };

      const enteredByFolder = new Map<string, HTMLElement[]>();
      const removedByFolder = new Map<string, Array<RemovedRow>>();
      let hasNewThreadInOpenFolder = false;

      if (!shouldAnimate) {
        clearFades();
      } else {
        clearCurtains();
        for (const [node, position] of next) {
          const previousTop = positions!.get(node)?.top;
          if (previousTop === undefined || previousTop + shift === position.top) continue;
          movedDelta.set(node, previousTop + remainingOffset(node) - position.top + shift);
        }

        for (const [node, position] of next) {
          const groupKey = nextSection.get(node) ?? position.parentFolder;
          if (positions!.has(node) || position.height === 0 || groupKey === null) continue;
          const group = enteredByFolder.get(groupKey) ?? [];
          group.push(node);
          enteredByFolder.set(groupKey, group);
          if (!openedFolders.has(groupKey)) hasNewThreadInOpenFolder = true;
        }

        for (const [node, position] of positions!) {
          if (next.has(node) || position.height === 0) continue;
          const sectionKey = prevSection.get(node);
          const groupKey = sectionKey ?? (hasFolders ? position.parentFolder : null);
          if (groupKey !== null) {
            const listForFolder = removedByFolder.get(groupKey) ?? [];
            listForFolder.push({
              node,
              position,
              visualTop: position.top + remainingOffset(node) + shift,
              // A row still fading in (expand interrupted by collapse) leaves from where it is.
              opacity: entering.has(node) ? progress(entering.get(node)!.animation) : 1,
            });
            removedByFolder.set(groupKey, listForFolder);
          } else {
            const delta = ridingDelta(oldOrder, oldOrder.indexOf(node), (n) => next.has(n));
            fadeOutStock(
              node,
              position,
              delta === undefined ? rowTravel(position.height) : -delta,
              shift,
            );
          }
        }
      }

      for (const [node, entry] of entering) {
        if (!next.has(node)) {
          entry.animation.cancel();
          entering.delete(node);
        }
      }
      for (const node of running.keys()) {
        if (!shouldAnimate || !next.has(node)) cancel(node);
      }
      if (!shouldAnimate && positions !== null && indicators !== undefined) {
        indicators.followShift(new Map());
      }

      let shiftDuration: number = STOCK_TIMING.duration;
      let shiftEasing: string = STOCK_TIMING.easing;
      if (hasFolders || isFolderToggle) {
        if (closedFolders.size > 0 && openedFolders.size === 0) {
          shiftDuration = CLOSE_DURATION;
          shiftEasing = CLOSE_EASING;
        } else if (openedFolders.size > 0) {
          shiftDuration = OPEN_DURATION;
          shiftEasing = OPEN_EASING;
        } else if (hasNewThreadInOpenFolder) {
          shiftDuration = NEW_THREAD_SHIFT_DURATION;
          shiftEasing = OPEN_EASING;
        } else {
          shiftDuration = CLOSE_DURATION;
          shiftEasing = CLOSE_EASING;
        }
      }

      if (shouldAnimate) {
        // Compute planned folder-expand & reveal-more enter timings up front so indicators for a
        // selected row revealed inside an expanding folder/shelf enter together with that row.
        const plannedFolderEnters = new Map<HTMLElement, RowEnterMotion>();
        for (const [folderKey, group] of enteredByFolder) {
          const isCascade = openedFolders.has(folderKey) || group.length > 1;
          if (!isCascade) {
            for (const node of group) {
              const pos = next.get(node)!;
              if (!isNearViewport(pos.top, pos.height)) continue;
              plannedFolderEnters.set(node, {
                travel: NEW_THREAD_TRAVEL,
                duration: NEW_THREAD_DURATION,
                delay: 0,
                easing: EASE_OUT,
              });
            }
            continue;
          }
          const visibleGroup = group.filter((node) => {
            const pos = next.get(node)!;
            return isNearViewport(pos.top, pos.height);
          });
          visibleGroup.forEach((node, index) => {
            const delay = Math.min(index * CASCADE_STAGGER, CASCADE_MAX_DELAY);
            const duration = Math.max(160, OPEN_DURATION - Math.round(delay * 0.55) + 40);
            const travel = -Math.min(14, 9 + index * 1.5);
            plannedFolderEnters.set(node, { travel, duration, delay, easing: OPEN_EASING });
          });
        }

        // Cancel surviving transforms before asking indicators to measure resting layout spans,
        // so selected tick/capsule animate in exact 1:1 lockstep with their shifted <li>.
        for (const node of movedDelta.keys()) cancel(node);
        if (indicators !== undefined) {
          const shiftMap = new Map<HTMLElement, RowShiftMotion>();
          for (const [node, deltaY] of movedDelta) {
            shiftMap.set(node, { deltaY, duration: shiftDuration, easing: shiftEasing });
          }
          indicators.followShift(shiftMap, plannedFolderEnters);
        }

        // 1. Animate folder collapse / thread removal curtains (clipped, zero bleed).
        for (const [folderKey, removedItems] of removedByFolder) {
          const headerAfter = headerAfterByFolder.get(folderKey);
          const isClose = closedFolders.has(folderKey);
          const topAnchor =
            isClose && headerAfter !== undefined
              ? headerAfter.top + headerAfter.height
              : removedItems[0]!.visualTop;
          collapseFolderCurtain(removedItems, topAnchor, isClose);
        }

        // 2. Animate folder/section/shelf expand & Show-more cascade + single new-thread entry.
        const animatedFolderEnters = new Set<HTMLElement>();
        for (const [folderKey, group] of enteredByFolder) {
          const isCascade = openedFolders.has(folderKey) || group.length > 1;
          if (isCascade) {
            for (const node of group) {
              const plan = plannedFolderEnters.get(node);
              if (plan === undefined) continue;
              animatedFolderEnters.add(node);
              const animation = node.animate(
                [
                  {
                    opacity: 0,
                    transform: `translate3d(0px, ${plan.travel}px, 0px) scale(0.985)`,
                    clipPath: "inset(0px 0px 100% 0px)",
                  },
                  {
                    opacity: 1,
                    transform: "translate3d(0px, 0px, 0px) scale(1)",
                    clipPath: "inset(0px 0px 0px 0px)",
                  },
                ],
                {
                  duration: plan.duration,
                  delay: plan.delay,
                  easing: plan.easing,
                  fill: "backwards",
                },
              );
              entering.set(node, { animation, travel: plan.travel });
              animation.addEventListener(
                "finish",
                () => {
                  if (entering.get(node)?.animation === animation) entering.delete(node);
                },
                { once: true },
              );
            }
          } else {
            for (const node of group) {
              animatedFolderEnters.add(node);
              const pos = next.get(node)!;
              if (!isNearViewport(pos.top, pos.height)) continue;
              markFresh(node);
              const animation = node.animate(
                [
                  {
                    opacity: 0,
                    transform: `translate3d(0px, ${NEW_THREAD_TRAVEL}px, 0px) scale(0.985)`,
                  },
                  { opacity: 1, transform: "translate3d(0px, 0px, 0px) scale(1)" },
                ],
                { duration: NEW_THREAD_DURATION, easing: EASE_OUT },
              );
              entering.set(node, { animation, travel: NEW_THREAD_TRAVEL });
              animation.addEventListener(
                "finish",
                () => {
                  if (entering.get(node)?.animation === animation) entering.delete(node);
                },
                { once: true },
              );
            }
          }
        }

        // 3. Animate non-folder entering rows & all shifted surviving rows.
        for (const [index, node] of nextOrder.entries()) {
          const position = next.get(node)!;
          const previousTop = positions!.get(node)?.top;
          if (previousTop === undefined) {
            if (
              !animatedFolderEnters.has(node) &&
              position.height > 0 &&
              position.parentFolder === null
            ) {
              const delta = ridingDelta(nextOrder, index, (n) => positions!.has(n));
              const travel = delta === undefined ? -rowTravel(position.height) : delta;
              const animation = node.animate(
                [
                  { opacity: 0, transform: `translateY(${travel}px)` },
                  { opacity: 1, transform: "translateY(0px)" },
                ],
                STOCK_TIMING,
              );
              entering.set(node, { animation, travel });
              animation.addEventListener(
                "finish",
                () => {
                  if (entering.get(node)?.animation === animation) entering.delete(node);
                },
                { once: true },
              );
            }
            continue;
          }
          const delta = movedDelta.get(node);
          if (delta !== undefined) move(node, delta, shiftDuration, shiftEasing);
        }
      }

      if (released !== null) {
        if (!reducedMotion?.matches) {
          for (const [node, position] of next) {
            const top = released.get(node);
            if (top !== undefined)
              move(node, top - position.top, STOCK_TIMING.duration, STOCK_TIMING.easing);
          }
        }
        released = null;
      }

      positions = next;
      if (scroller !== null) scrollTop = scroller.scrollTop;
    },
    release() {
      suspend();
      const origin = parent.getBoundingClientRect().top;
      released = new Map(
        Array.from(parent.children)
          .filter(isRealListChild)
          .map((node) => [node, node.getBoundingClientRect().top - origin]),
      );
    },
    suspend,
    dispose() {
      suspend();
      clearFreshTimers();
      scroller?.removeEventListener("scroll", trackScroll);
      disposed = true;
    },
  };
}
