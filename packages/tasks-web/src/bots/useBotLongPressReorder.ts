import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

export type BotReorderAxis = "y" | "grid";
export type BotReorderVisualState = "idle" | "pressing" | "dragging" | "settling" | "sibling";

export interface BotReorderItemBinding {
  readonly ref: (node: HTMLElement | null) => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  readonly style: CSSProperties | undefined;
  readonly visualState: BotReorderVisualState;
}

export interface UseBotLongPressReorderOptions {
  readonly keys: ReadonlyArray<string>;
  readonly axis?: BotReorderAxis | undefined;
  readonly disabled?: boolean | undefined;
  /** Milliseconds to hold before lifting into drag mode (default 180ms). */
  readonly holdDelayMs?: number | undefined;
  /** Optional scroll container for edge auto-scroll & scroll-compensated cursor tracking. */
  readonly scrollContainerRef?: RefObject<HTMLElement | null> | undefined;
  readonly onReorder: (activeKey: string, overKey: string) => void;
}

interface SlotRect {
  readonly key: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
}

interface ActiveDragState {
  readonly phase: "dragging" | "settling";
  readonly activeKey: string;
  readonly originIndex: number;
  readonly targetIndex: number;
  readonly dx: number;
  readonly dy: number;
  readonly rects: ReadonlyArray<SlotRect>;
  readonly scrollDeltaY: number;
  readonly cancelled: boolean;
}

const DEFAULT_HOLD_DELAY_MS = 180;
const PRESS_CUE_DELAY_MS = 50;
const PRESS_MOVE_TOLERANCE_PX = 8;
const SETTLE_DURATION_MS = 190;
const TARGET_HYSTERESIS_PX = 8;
const AUTO_SCROLL_EDGE_PX = 28;
const AUTO_SCROLL_MAX_STEP_PX = 7;

export function resolveReorderTargetIndex(input: {
  readonly rects: ReadonlyArray<SlotRect>;
  readonly originIndex: number;
  readonly currentTargetIndex: number;
  readonly pointerCenterX: number;
  readonly pointerCenterY: number;
  readonly axis: BotReorderAxis;
}): number {
  const { rects, currentTargetIndex, pointerCenterX, pointerCenterY, axis } = input;
  if (rects.length <= 1) return currentTargetIndex;

  if (axis === "y") {
    let bestIndex = currentTargetIndex;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < rects.length; i += 1) {
      const dist = Math.abs(pointerCenterY - rects[i]!.cy);
      const effectiveDist =
        i === currentTargetIndex ? Math.max(0, dist - TARGET_HYSTERESIS_PX) : dist;
      if (effectiveDist < bestDist) {
        bestDist = effectiveDist;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  let bestIndex = currentTargetIndex;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i]!;
    const dist = Math.hypot(pointerCenterX - rect.cx, pointerCenterY - rect.cy);
    const effectiveDist =
      i === currentTargetIndex ? Math.max(0, dist - TARGET_HYSTERESIS_PX) : dist;
    if (effectiveDist < bestDist) {
      bestDist = effectiveDist;
      bestIndex = i;
    }
  }
  return bestIndex;
}

export function shiftedSlotIndexFor(
  index: number,
  originIndex: number,
  targetIndex: number,
): number {
  if (index === originIndex) return targetIndex;
  if (originIndex < targetIndex && index > originIndex && index <= targetIndex) {
    return index - 1;
  }
  if (originIndex > targetIndex && index >= targetIndex && index < originIndex) {
    return index + 1;
  }
  return index;
}

function isReducedMotionPreferred(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function shouldIgnorePointerDown(event: ReactPointerEvent<HTMLElement>): boolean {
  if (event.button !== 0 || !event.isPrimary) return true;
  const target = event.target;
  if (!(target instanceof Element)) return false;
  // Never steal focus/clicks from inline rename inputs or nested action/menu buttons.
  if (target.closest("input, textarea, select, [data-no-reorder]")) return true;
  const closestButton = target.closest("button");
  if (closestButton && closestButton !== event.currentTarget) return true;
  return false;
}

/**
 * Long-press drag-to-reorder controller with GPU spring displacement, edge auto-scroll,
 * cushioned settle, and Alt+Arrow keyboard reorder fallback.
 */
export function useBotLongPressReorder(options: UseBotLongPressReorderOptions) {
  const {
    keys,
    axis = "y",
    disabled = false,
    holdDelayMs = DEFAULT_HOLD_DELAY_MS,
    scrollContainerRef,
    onReorder,
  } = options;

  const nodesRef = useRef<Map<string, HTMLElement>>(new Map());
  const [pressingKey, setPressingKey] = useState<string | null>(null);
  const [drag, setDrag] = useState<ActiveDragState | null>(null);

  const keysRef = useRef(keys);
  const onReorderRef = useRef(onReorder);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps active window pointer listeners aligned with latest item keys and callback
  useLayoutEffect(() => {
    keysRef.current = keys;
    onReorderRef.current = onReorder;
  }, [keys, onReorder]);

  const sessionCleanupRef = useRef<(() => void) | null>(null);
  const settleTimerRef = useRef<number | null>(null);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const stopSession = useCallback(() => {
    sessionCleanupRef.current?.();
    sessionCleanupRef.current = null;
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cleans up window listeners and timers on unmount
  useEffect(() => {
    return () => {
      stopSession();
      clearSettleTimer();
    };
  }, [stopSession, clearSettleTimer]);

  const suppressNextClick = useCallback((doc: Document) => {
    let done = false;
    const clear = () => {
      if (done) return;
      done = true;
      doc.removeEventListener("click", onClick, { capture: true });
      window.clearTimeout(timer);
    };
    const onClick = (clickEvent: Event) => {
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
      clear();
    };
    doc.addEventListener("click", onClick, { capture: true });
    const timer = window.setTimeout(clear, 320);
  }, []);

  const startPointerTracking = useCallback(
    (key: string, event: ReactPointerEvent<HTMLElement>) => {
      if (disabled || keysRef.current.length < 2) return;
      if (shouldIgnorePointerDown(event)) return;

      stopSession();
      clearSettleTimer();

      const originEl = event.currentTarget;
      const doc = originEl.ownerDocument;
      const pointerId = event.pointerId;
      const startClientX = event.clientX;
      const startClientY = event.clientY;
      let latestClientX = startClientX;
      let latestClientY = startClientY;
      let lifted = false;
      let startScrollTop = scrollContainerRef?.current?.scrollTop ?? 0;
      let activeSnapshot: {
        readonly originIndex: number;
        readonly rects: ReadonlyArray<SlotRect>;
        targetIndex: number;
      } | null = null;
      let autoScrollRaf: number | null = null;

      const cancelAutoScroll = () => {
        if (autoScrollRaf !== null) {
          window.cancelAnimationFrame(autoScrollRaf);
          autoScrollRaf = null;
        }
      };

      const pressCueTimer = window.setTimeout(
        () => {
          if (!lifted) setPressingKey(key);
        },
        Math.min(PRESS_CUE_DELAY_MS, Math.max(0, holdDelayMs - 20)),
      );

      const updateDragGeometry = () => {
        if (!activeSnapshot) return;
        const scroller = scrollContainerRef?.current ?? null;
        const scrollDeltaY = scroller ? scroller.scrollTop - startScrollTop : 0;
        const dx = axis === "y" ? 0 : latestClientX - startClientX;
        const dy = latestClientY - startClientY + scrollDeltaY;
        const originRect = activeSnapshot.rects[activeSnapshot.originIndex]!;
        const pointerCenterX = originRect.cx + (latestClientX - startClientX);
        const pointerCenterY = originRect.cy + dy;
        const nextTarget = resolveReorderTargetIndex({
          rects: activeSnapshot.rects,
          originIndex: activeSnapshot.originIndex,
          currentTargetIndex: activeSnapshot.targetIndex,
          pointerCenterX,
          pointerCenterY,
          axis,
        });
        activeSnapshot.targetIndex = nextTarget;
        setDrag({
          phase: "dragging",
          activeKey: key,
          originIndex: activeSnapshot.originIndex,
          targetIndex: nextTarget,
          dx,
          dy,
          rects: activeSnapshot.rects,
          scrollDeltaY,
          cancelled: false,
        });
      };

      const tickAutoScroll = () => {
        autoScrollRaf = null;
        if (!lifted || axis !== "y") return;
        const scroller = scrollContainerRef?.current;
        if (!scroller) return;
        const bounds = scroller.getBoundingClientRect();
        let delta = 0;
        if (latestClientY < bounds.top + AUTO_SCROLL_EDGE_PX) {
          const ratio = Math.min(
            1,
            (bounds.top + AUTO_SCROLL_EDGE_PX - latestClientY) / AUTO_SCROLL_EDGE_PX,
          );
          delta = -Math.ceil(ratio * AUTO_SCROLL_MAX_STEP_PX);
        } else if (latestClientY > bounds.bottom - AUTO_SCROLL_EDGE_PX) {
          const ratio = Math.min(
            1,
            (latestClientY - (bounds.bottom - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX,
          );
          delta = Math.ceil(ratio * AUTO_SCROLL_MAX_STEP_PX);
        }
        if (delta !== 0) {
          const before = scroller.scrollTop;
          scroller.scrollTop = before + delta;
          if (scroller.scrollTop !== before) {
            updateDragGeometry();
            autoScrollRaf = window.requestAnimationFrame(tickAutoScroll);
          }
        }
      };

      const ensureAutoScroll = () => {
        if (autoScrollRaf === null && lifted && axis === "y" && scrollContainerRef?.current) {
          autoScrollRaf = window.requestAnimationFrame(tickAutoScroll);
        }
      };

      const lift = () => {
        const currentKeys = keysRef.current;
        const originIndex = currentKeys.indexOf(key);
        if (originIndex < 0) return;

        const rects: SlotRect[] = [];
        for (const itemKey of currentKeys) {
          const node = nodesRef.current.get(itemKey);
          if (!node) return;
          const r = node.getBoundingClientRect();
          rects.push({
            key: itemKey,
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            cx: r.left + r.width / 2,
            cy: r.top + r.height / 2,
          });
        }

        lifted = true;
        startScrollTop = scrollContainerRef?.current?.scrollTop ?? 0;
        activeSnapshot = { originIndex, rects, targetIndex: originIndex };
        setPressingKey(null);
        doc.getSelection()?.removeAllRanges();
        updateDragGeometry();
      };

      const holdTimer = window.setTimeout(lift, holdDelayMs);

      const finish = (cancelled: boolean) => {
        window.clearTimeout(pressCueTimer);
        window.clearTimeout(holdTimer);
        cancelAutoScroll();
        detachListeners();
        sessionCleanupRef.current = null;
        setPressingKey(null);

        if (!lifted || !activeSnapshot) {
          setDrag(null);
          return;
        }

        suppressNextClick(doc);

        const snap = activeSnapshot;
        const finalTargetIndex = cancelled ? snap.originIndex : snap.targetIndex;
        const originRect = snap.rects[snap.originIndex]!;
        const targetRect = snap.rects[finalTargetIndex]!;
        const scroller = scrollContainerRef?.current ?? null;
        const scrollDeltaY = scroller ? scroller.scrollTop - startScrollTop : 0;
        const settleDx = axis === "y" ? 0 : targetRect.left - originRect.left;
        const settleDy = targetRect.top - originRect.top;
        const activeKeyToMove = snap.rects[snap.originIndex]!.key;
        const overKeyToLand = snap.rects[finalTargetIndex]!.key;
        const shouldCommit = !cancelled && finalTargetIndex !== snap.originIndex;

        if (isReducedMotionPreferred()) {
          setDrag(null);
          if (shouldCommit) onReorderRef.current(activeKeyToMove, overKeyToLand);
          return;
        }

        setDrag({
          phase: "settling",
          activeKey: activeKeyToMove,
          originIndex: snap.originIndex,
          targetIndex: finalTargetIndex,
          dx: settleDx,
          dy: settleDy,
          rects: snap.rects,
          scrollDeltaY,
          cancelled,
        });

        settleTimerRef.current = window.setTimeout(() => {
          settleTimerRef.current = null;
          setDrag(null);
          if (shouldCommit) {
            onReorderRef.current(activeKeyToMove, overKeyToLand);
          }
        }, SETTLE_DURATION_MS);
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        latestClientX = moveEvent.clientX;
        latestClientY = moveEvent.clientY;

        if (!lifted) {
          const moved = Math.hypot(latestClientX - startClientX, latestClientY - startClientY);
          if (moved > PRESS_MOVE_TOLERANCE_PX) {
            finish(true);
          }
          return;
        }

        if ((moveEvent.buttons & 1) === 0 && moveEvent.pointerType === "mouse") {
          finish(false);
          return;
        }

        if (moveEvent.cancelable) moveEvent.preventDefault();
        updateDragGeometry();
        ensureAutoScroll();
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return;
        if (lifted) {
          latestClientX = upEvent.clientX;
          latestClientY = upEvent.clientY;
          updateDragGeometry();
        }
        finish(false);
      };

      const onPointerCancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== pointerId) return;
        finish(true);
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== "Escape") return;
        if (lifted) keyEvent.preventDefault();
        finish(true);
      };

      const onContextMenu = (ctxEvent: Event) => {
        if (lifted) {
          ctxEvent.preventDefault();
        } else {
          finish(true);
        }
      };

      const onBlur = () => finish(true);

      const detachListeners = () => {
        doc.removeEventListener("pointermove", onPointerMove, { capture: true });
        doc.removeEventListener("pointerup", onPointerUp, { capture: true });
        doc.removeEventListener("pointercancel", onPointerCancel, { capture: true });
        doc.removeEventListener("keydown", onKeyDown, { capture: true });
        doc.removeEventListener("contextmenu", onContextMenu, { capture: true });
        window.removeEventListener("blur", onBlur);
      };

      doc.addEventListener("pointermove", onPointerMove, { capture: true, passive: false });
      doc.addEventListener("pointerup", onPointerUp, { capture: true });
      doc.addEventListener("pointercancel", onPointerCancel, { capture: true });
      doc.addEventListener("keydown", onKeyDown, { capture: true });
      doc.addEventListener("contextmenu", onContextMenu, { capture: true });
      window.addEventListener("blur", onBlur);

      sessionCleanupRef.current = () => {
        window.clearTimeout(pressCueTimer);
        window.clearTimeout(holdTimer);
        cancelAutoScroll();
        detachListeners();
        setPressingKey(null);
      };
    },
    [
      axis,
      clearSettleTimer,
      disabled,
      holdDelayMs,
      scrollContainerRef,
      stopSession,
      suppressNextClick,
    ],
  );

  const bindItem = useCallback(
    (key: string): BotReorderItemBinding => {
      const ref = (node: HTMLElement | null) => {
        if (node) nodesRef.current.set(key, node);
        else nodesRef.current.delete(key);
      };

      const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
        startPointerTracking(key, event);
      };

      const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
        if (disabled || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
        const currentKeys = keysRef.current;
        const index = currentKeys.indexOf(key);
        if (index < 0 || currentKeys.length < 2) return;
        const isPrev = event.key === "ArrowUp" || (axis === "grid" && event.key === "ArrowLeft");
        const isNext = event.key === "ArrowDown" || (axis === "grid" && event.key === "ArrowRight");
        if (!isPrev && !isNext) return;
        const targetIndex = isPrev ? index - 1 : index + 1;
        if (targetIndex < 0 || targetIndex >= currentKeys.length) return;
        event.preventDefault();
        event.stopPropagation();
        onReorderRef.current(key, currentKeys[targetIndex]!);
      };

      if (!drag) {
        const isPressing = pressingKey === key;
        return {
          ref,
          onPointerDown,
          onKeyDown,
          style: undefined,
          visualState: isPressing ? "pressing" : "idle",
        };
      }

      if (drag.activeKey === key) {
        const scale = drag.phase === "dragging" ? (axis === "grid" ? 1.035 : 1) : 1;
        return {
          ref,
          onPointerDown,
          onKeyDown,
          visualState: drag.phase,
          style: {
            transform:
              scale === 1
                ? `translate3d(${drag.dx.toFixed(1)}px, ${drag.dy.toFixed(1)}px, 0)`
                : `translate3d(${drag.dx.toFixed(1)}px, ${drag.dy.toFixed(1)}px, 0) scale(${scale})`,
            zIndex: 30,
          },
        };
      }

      const itemIndex = drag.rects.findIndex((r) => r.key === key);
      if (itemIndex < 0) {
        return { ref, onPointerDown, onKeyDown, style: undefined, visualState: "sibling" };
      }

      const shiftedIndex = shiftedSlotIndexFor(itemIndex, drag.originIndex, drag.targetIndex);
      const fromRect = drag.rects[itemIndex]!;
      const toRect = drag.rects[shiftedIndex]!;
      const shiftX = axis === "y" ? 0 : toRect.left - fromRect.left;
      const shiftY = toRect.top - fromRect.top;

      return {
        ref,
        onPointerDown,
        onKeyDown,
        visualState: "sibling",
        style: {
          transform:
            shiftX === 0 && shiftY === 0
              ? "translate3d(0px, 0px, 0)"
              : `translate3d(${shiftX.toFixed(1)}px, ${shiftY.toFixed(1)}px, 0)`,
        },
      };
    },
    [axis, disabled, drag, pressingKey, startPointerTracking],
  );

  return {
    isReordering: drag !== null,
    activeKey: drag?.activeKey ?? null,
    bindItem,
  };
}
