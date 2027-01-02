import { useEffect, useEffectEvent, type RefObject } from "react";
import { observeResize } from "~/lib/observeResize";

const DOCK_BODY_SELECTOR = '[data-evie-dock-body="true"]';
const DOCK_GHOST_LEAVE: KeyframeAnimationOptions = {
  duration: 230,
  easing: "cubic-bezier(0.32, 0.72, 0, 1)",
  fill: "forwards",
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function stripDuplicateIds(root: Element): void {
  if (root.hasAttribute("id")) root.removeAttribute("id");
  for (const el of root.querySelectorAll("[id]")) {
    el.removeAttribute("id");
  }
}

function spawnClosingGhost(
  frame: HTMLElement,
  nodes: ReadonlyArray<Element>,
  width: number,
  barHeight: number,
): void {
  frame.querySelector(":scope > [data-evie-dock-ghost]")?.remove();
  if (nodes.length === 0 || width <= 0 || prefersReducedMotion()) return;

  const ghost = frame.ownerDocument.createElement("div");
  ghost.dataset.evieDockGhost = "";
  ghost.inert = true;
  ghost.ariaHidden = "true";
  ghost.style.width = `${width}px`;
  ghost.style.paddingBottom = `${barHeight}px`;

  for (const node of nodes) {
    const clone = node.cloneNode(true) as HTMLElement;
    clone.removeAttribute("hidden");
    stripDuplicateIds(clone);
    ghost.append(clone);
  }

  frame.append(ghost);
  if (typeof ghost.animate === "function") {
    const anim = ghost.animate([{ opacity: 1 }, { opacity: 0 }], DOCK_GHOST_LEAVE);
    anim.onfinish = () => ghost.remove();
    anim.oncancel = () => ghost.remove();
  } else {
    ghost.remove();
  }
}

/** Measures an element's untruncated flex width even when its parent frame is currently narrower. */
function measureNaturalFlexElementWidth(el: HTMLElement): number {
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  const padX = style
    ? (Number.parseFloat(style.paddingLeft) || 0) +
      (Number.parseFloat(style.paddingRight) || 0) +
      (Number.parseFloat(style.borderLeftWidth) || 0) +
      (Number.parseFloat(style.borderRightWidth) || 0)
    : 0;
  const gap = style ? Number.parseFloat(style.columnGap || style.gap) || 0 : 0;

  let innerWidth = 0;
  let count = 0;
  for (const child of el.children) {
    if (!(child instanceof Element)) continue;
    count += 1;
    if (child instanceof HTMLElement) {
      // Truncated flex text spans (`overflow: hidden; white-space: nowrap`) report full text width via `scrollWidth`.
      innerWidth += Math.max(child.offsetWidth, child.scrollWidth);
    } else {
      innerWidth += child.getBoundingClientRect().width;
    }
  }
  const gaps = count > 1 ? (count - 1) * gap : 0;
  return Math.ceil(padX + innerWidth + gaps);
}

/** Measures the header's natural collapsed width independent of the frame's animated width. */
function measureNaturalHeaderWidth(header: HTMLElement, maxWidth: number): number {
  const style = header.ownerDocument.defaultView?.getComputedStyle(header);
  const padLeft = style ? Number.parseFloat(style.paddingLeft) || 0 : 4;
  const padRight = style ? Number.parseFloat(style.paddingRight) || 0 : 10;
  const gap = style ? Number.parseFloat(style.columnGap || style.gap) || 8 : 8;

  let contentWidth = 0;
  let visibleCount = 0;

  for (const child of header.children) {
    if (!(child instanceof HTMLElement)) continue;
    const part = child.dataset.evieDockPart;
    visibleCount += 1;

    if (part === "title") {
      const inner = child.querySelector<HTMLElement>('[data-evie-dock-measure="text"]');
      contentWidth += inner ? Math.max(inner.offsetWidth, inner.scrollWidth) : child.scrollWidth;
    } else if (part === "expanded-summary") {
      // Expanded bottom-bar summary flexes inside the opened drawer's width without inflating it.
      contentWidth += 0;
    } else if (part === "inline-actions") {
      const groupStyle = child.ownerDocument.defaultView?.getComputedStyle(child);
      const groupGap = groupStyle
        ? Number.parseFloat(groupStyle.columnGap || groupStyle.gap) || 4
        : 4;
      let actionsWidth = 0;
      let itemCount = 0;
      for (const item of child.children) {
        if (!(item instanceof HTMLElement)) continue;
        itemCount += 1;
        actionsWidth += Math.min(
          280,
          Math.max(item.offsetWidth, measureNaturalFlexElementWidth(item)),
        );
      }
      if (itemCount > 1) actionsWidth += (itemCount - 1) * groupGap;
      contentWidth += actionsWidth;
    } else if (part === "divider") {
      contentWidth += child.offsetWidth || 1;
    } else {
      contentWidth += Math.max(child.offsetWidth, child.scrollWidth);
    }
  }

  const totalGaps = visibleCount > 1 ? (visibleCount - 1) * gap : 0;
  // Add a 4px safety cushion so subpixel font rounding never triggers premature ellipsis.
  const natural = Math.ceil(padLeft + padRight + contentWidth + totalGaps + 4);
  return Math.min(maxWidth, Math.max(40, natural));
}

/**
 * Drives the persistent droplet `frame`'s exact width & height from the bottom bar + upper
 * `body-slot` via `observeResize`, spawns a 230ms ghost crossfade on collapse, and never mutates
 * the chat overlay's height so background messages stay 100% motionless.
 */
export function attachEvieDockPhysics(frame: HTMLDivElement | null): (() => void) | undefined {
  if (!frame) return undefined;

  const dock = frame.closest<HTMLElement>("[data-evie-status-dock]");
  let lastWidth = 0;
  let lastHeight = 0;
  let wasHidden = dock?.dataset.dockVisible !== "true";
  let rafId = 0;

  const readBarHeight = (): number => (dock?.dataset.dockCompact === "true" ? 34 : 40);

  const measure = () => {
    const visible = dock?.dataset.dockVisible === "true";
    const header = frame.querySelector<HTMLElement>(':scope > [data-evie-dock-part="header"]');
    const bodySlot = frame.querySelector<HTMLElement>(':scope > [data-evie-dock-part="body-slot"]');

    if (!visible || !header) {
      wasHidden = true;
      return;
    }

    const barHeight = readBarHeight();
    const containerMax = Math.max(240, dock?.clientWidth || 540);
    const isDecisionExpanded =
      dock?.dataset.dockDecision === "true" && dock?.dataset.dockExpanded === "true";
    const maxWidth = Math.min(isDecisionExpanded ? 600 : 540, containerMax);

    const collapsedWidth = measureNaturalHeaderWidth(header, Math.min(540, containerMax));
    const bodyHeight = bodySlot ? bodySlot.offsetHeight : 0;
    const hasOpenBody = bodyHeight > 0;
    const width = hasOpenBody
      ? Math.max(collapsedWidth, Math.min(maxWidth, bodySlot!.offsetWidth))
      : collapsedWidth;
    const height = barHeight + bodyHeight;

    const shouldSnapInitial = wasHidden || lastWidth === 0 || lastHeight === 0;
    if (!shouldSnapInitial && width === lastWidth && height === lastHeight) {
      return;
    }

    wasHidden = false;
    lastWidth = width;
    lastHeight = height;

    if (shouldSnapInitial) {
      delete frame.dataset.dockSized;
      frame.style.width = `${width}px`;
      frame.style.height = `${height}px`;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        frame.dataset.dockSized = "true";
      });
    } else {
      frame.style.width = `${width}px`;
      frame.style.height = `${height}px`;
    }
  };

  measure();

  const observedTargets: Element[] = [];
  if (dock) observedTargets.push(dock);
  const bodySlotEl = frame.querySelector<HTMLElement>(':scope > [data-evie-dock-part="body-slot"]');
  if (bodySlotEl) observedTargets.push(bodySlotEl);
  const stopResize =
    observedTargets.length > 0 ? observeResize(observedTargets, () => measure()) : () => {};

  const dockAttrObserver =
    dock && typeof MutationObserver === "function"
      ? new MutationObserver(() => {
          if (dock.dataset.dockVisible !== "true") {
            wasHidden = true;
          } else {
            measure();
          }
        })
      : null;
  if (dock && dockAttrObserver) {
    dockAttrObserver.observe(dock, {
      attributes: true,
      attributeFilter: [
        "data-dock-visible",
        "data-dock-decision",
        "data-dock-expanded",
        "data-dock-compact",
        "data-dock-kind",
      ],
    });
  }

  // Watch frame children so departing bodies crossfade smoothly and header text updates re-measure.
  const contentObserver =
    typeof MutationObserver === "function"
      ? new MutationObserver((records) => {
          const departed: Element[] = [];
          let openedBody = false;

          for (const record of records) {
            if (record.type === "attributes" && record.attributeName === "hidden") {
              const target = record.target;
              if (target instanceof HTMLElement && target.matches(DOCK_BODY_SELECTOR)) {
                if (target.hidden) {
                  departed.push(target);
                } else {
                  openedBody = true;
                }
              }
              continue;
            }
            if (record.type === "childList") {
              for (const node of record.removedNodes) {
                if (!(node instanceof Element)) continue;
                if (node.hasAttribute("data-evie-dock-ghost")) continue;
                if (node.matches(DOCK_BODY_SELECTOR) && !node.hasAttribute("hidden")) {
                  departed.push(node);
                } else {
                  for (const nested of node.querySelectorAll(
                    `${DOCK_BODY_SELECTOR}:not([hidden])`,
                  )) {
                    departed.push(nested);
                  }
                }
              }
              for (const node of record.addedNodes) {
                if (!(node instanceof Element)) continue;
                if (node.hasAttribute("data-evie-dock-ghost")) continue;
                if (
                  node.matches(`${DOCK_BODY_SELECTOR}:not([hidden])`) ||
                  node.querySelector(`${DOCK_BODY_SELECTOR}:not([hidden])`) !== null
                ) {
                  openedBody = true;
                }
              }
            }
          }

          if (departed.length > 0 && lastWidth > 0) {
            spawnClosingGhost(frame, departed, lastWidth, readBarHeight());
          } else if (openedBody) {
            frame.querySelector(":scope > [data-evie-dock-ghost]")?.remove();
          }
          measure();
        })
      : null;

  contentObserver?.observe(frame, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["hidden"],
  });

  return () => {
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    stopResize();
    dockAttrObserver?.disconnect();
    contentObserver?.disconnect();
    frame.querySelector(":scope > [data-evie-dock-ghost]")?.remove();
  };
}

/**
 * Closes a non-blocking expanded droplet drawer when the user clicks anywhere outside the frame,
 * ignoring Base UI portals/popovers/tooltips triggered from inside the capsule.
 */
export function useCloseOnOutsidePress(
  frameRef: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void,
): void {
  const onPointerDown = useEffectEvent((event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (frameRef.current?.contains(target)) return;
    if (target.closest("[data-base-ui-portal]")) return;
    close();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes non-blocking expanded capsule on outside pointer press
  useEffect(() => {
    const doc = frameRef.current?.ownerDocument;
    if (!open || !doc) return undefined;
    doc.addEventListener("pointerdown", onPointerDown, true);
    return () => doc.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, frameRef]);
}
