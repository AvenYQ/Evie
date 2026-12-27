import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { PanelLeftCloseIcon, PanelLeftIcon, SearchIcon, SquarePenIcon } from "lucide-react";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from "react";

import { openCommandPalette } from "../commandPaletteBus";
import {
  THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
  resolveThreadSidebarMaximumWidth,
} from "../components/threadSidebarWidth";
import { Button } from "../components/ui/button";
import { useSidebar } from "../components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import {
  getLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "../hooks/useLocalStorage";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { observeResize } from "../lib/observeResize";
import { productSurface } from "../product/productFlags";
import { primaryServerKeybindingsAtom } from "../state/server";
import "./adaptiveSidebar.css";
import {
  SIDEBAR_COMPACT_THRESHOLD,
  SIDEBAR_COMPACT_WIDTH,
  isCompactSidebarWidth,
  moveSidebarWidthDrag,
  resolveInitialFullSidebarWidth,
  startSidebarWidthDrag,
} from "./sidebarWidthMode";

// The adaptive sidebar (surface `sidebarLayout`): compact, the wrapper carries `data-sidebar-compact`
// and `adaptiveSidebar.css` draws the same sidebar as icons from it. A drag sets that attribute
// itself as it crosses the threshold, so nothing renders mid-drag; React state follows at commit.

const SIDEBAR_COMPACT_STORAGE_KEY = "evie:sidebar-compact";
// The `max-md` breakpoint, under which the sidebar is upstream's sheet.
const MOBILE_QUERY = "(max-width: 767px)";

const isAdaptive = () => productSurface("sidebarLayout") === "evie";

function logStorageError(error: unknown) {
  console.error("Could not use the stored sidebar layout.", error);
}

/** The stored mode with the viewport, read once for every row rather than once per row. */
const compactStore = (() => {
  const listeners = new Set<() => void>();
  let snapshot: boolean | null = null;
  let livePreview: boolean | null = null;
  let detach: (() => void) | null = null;
  const notify = () => {
    snapshot = null;
    for (const listener of listeners) listener();
  };
  const readPreference = () => {
    try {
      return getLocalStorageItem(SIDEBAR_COMPACT_STORAGE_KEY, Schema.Boolean) ?? false;
    } catch (error) {
      logStorageError(error);
      return false;
    }
  };
  const attach = () => {
    const media = window.matchMedia(MOBILE_QUERY);
    const onStorage = (event: StorageEvent) => {
      if (event.key === SIDEBAR_COMPACT_STORAGE_KEY) notify();
    };
    media.addEventListener("change", notify);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", notify);
      window.removeEventListener("storage", onStorage);
    };
  };
  const set = (compact: boolean) => {
    livePreview = null;
    try {
      setLocalStorageItem(SIDEBAR_COMPACT_STORAGE_KEY, compact, Schema.Boolean);
    } catch (error) {
      logStorageError(error);
    }
    notify();
  };
  const setLivePreview = (compact: boolean | null) => {
    if (livePreview === compact) return;
    livePreview = compact;
    notify();
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      detach ??= attach();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        detach?.();
        detach = null;
      };
    },
    get: () => {
      snapshot ??= (livePreview ?? readPreference()) && !window.matchMedia(MOBILE_QUERY).matches;
      return snapshot;
    },
    set,
    setLivePreview,
    toggle: () => set(!readPreference()),
  };
})();

/** Whether the desktop sidebar is compact. Always false on phones and under upstream's surface. */
export function useSidebarCompact(): boolean {
  const compact = useSyncExternalStore(compactStore.subscribe, compactStore.get, () => false);
  return compact && isAdaptive();
}

/** Toggles between expanded sidebar and the slim Bot icon rail with the switch transition. */
export function toggleSidebarCompact() {
  if (!isAdaptive()) return;
  const nextCompact = !compactStore.get();
  const wrapper = document.querySelector<HTMLElement>(
    "[data-slot='sidebar-wrapper'][data-sidebar-compact]",
  );
  if (wrapper) markSidebarSwitching(wrapper, nextCompact ? "collapsing" : "expanding");
  compactStore.toggle();
}

export function setSidebarCompactForTests(compact: boolean) {
  compactStore.set(compact);
}

function writeFullSidebarWidth(width: number) {
  try {
    setLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, width, Schema.Finite);
  } catch (error) {
    logStorageError(error);
  }
}

function readInitialFullSidebarWidth() {
  try {
    return resolveInitialFullSidebarWidth(
      getLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, Schema.Finite),
    );
  } catch (error) {
    logStorageError(error);
    return resolveInitialFullSidebarWidth(null);
  }
}

function setCompactAttribute(wrapper: HTMLElement, compact: boolean) {
  wrapper.setAttribute("data-sidebar-compact", String(compact));
}

const switchTimers = new WeakMap<HTMLElement, number>();
const FALLBACK_SWITCH_DURATION_MS = 380;

function clearSnapTransition(wrapper: HTMLElement) {
  const container = wrapper.querySelector<HTMLElement>("[data-app-sidebar]");
  const gap = container?.parentElement?.querySelector<HTMLElement>("[data-slot='sidebar-gap']");
  for (const element of [container, gap]) {
    element?.style.removeProperty("transition-duration");
  }
}

/** Marks a directional switch between full and compact for the full iOS transition duration. */
function markSidebarSwitching(wrapper: HTMLElement, direction: "collapsing" | "expanding") {
  clearSnapTransition(wrapper);
  wrapper.setAttribute("data-sidebar-switching", direction);
  const duration = Number.parseFloat(
    getComputedStyle(wrapper).getPropertyValue("--sidebar-switch-duration"),
  );
  const cleanupMs =
    Number.isFinite(duration) && duration > 0 ? duration + 40 : FALLBACK_SWITCH_DURATION_MS;
  window.clearTimeout(switchTimers.get(wrapper));
  switchTimers.set(
    wrapper,
    window.setTimeout(() => wrapper.removeAttribute("data-sidebar-switching"), cleanupMs),
  );
}

/**
 * The rail moves the sidebar without a transition. A snap across the threshold
 * eases like a switch by mod+b instead, then the edge follows the pointer again.
 */
function setSnapTransition(wrapper: HTMLElement, eased: boolean) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const container = wrapper.querySelector<HTMLElement>("[data-app-sidebar]");
  const gap = container?.parentElement?.querySelector<HTMLElement>("[data-slot='sidebar-gap']");
  for (const element of [container, gap]) {
    element?.style.setProperty(
      "transition-duration",
      eased ? "var(--sidebar-switch-duration)" : "0ms",
    );
  }
}

/**
 * The app layout's sidebar width, resize options and reset under the adaptive
 * surface; null under upstream's. The full sidebar's width stays in upstream's
 * width key, also while compact, so leaving compact restores it.
 */
export function useAdaptiveSidebar(viewportWidth: number) {
  const compact = useSidebarCompact();
  const [fullWidth, setFullWidth] = useState(readInitialFullSidebarWidth);
  if (!isAdaptive()) return null;
  const maxWidth = resolveThreadSidebarMaximumWidth(viewportWidth, SIDEBAR_COMPACT_THRESHOLD);
  const shownFullWidth = Math.min(maxWidth, Math.max(SIDEBAR_COMPACT_THRESHOLD, fullWidth));
  return {
    compact,
    cssWidth: `${compact ? SIDEBAR_COMPACT_WIDTH : shownFullWidth}px`,
    resizable: {
      // The pointer may go down to the column's width; `dragWidth` snaps what lies between.
      minWidth: SIDEBAR_COMPACT_WIDTH,
      maxWidth,
      dragWidth: (wrapper: HTMLElement) => {
        let drag = startSidebarWidthDrag({ compact, width: shownFullWidth });
        return {
          resolve: (pointerWidth: number) => {
            const previous = drag;
            drag = moveSidebarWidthDrag(drag, pointerWidth);
            if (drag.compact !== previous.compact) {
              setCompactAttribute(wrapper, drag.compact);
              compactStore.setLivePreview(drag.compact);
              markSidebarSwitching(wrapper, drag.compact ? "collapsing" : "expanding");
              setSnapTransition(wrapper, true);
            } else if (previous.holding && !drag.holding) {
              setSnapTransition(wrapper, false);
            }
            return drag.width;
          },
          end: (committed: boolean) => {
            clearSnapTransition(wrapper);
            if (!committed) {
              compactStore.setLivePreview(null);
              setCompactAttribute(wrapper, compact);
            }
          },
        };
      },
      onResize: (width: number) => {
        if (isCompactSidebarWidth(width)) {
          // The rail stored the column's width; the full width is the one to come back to.
          writeFullSidebarWidth(shownFullWidth);
          compactStore.set(true);
          return;
        }
        setFullWidth(width);
        compactStore.set(false);
      },
    },
    reset: () => {
      try {
        removeLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY);
      } catch (error) {
        logStorageError(error);
      }
      setFullWidth(resolveInitialFullSidebarWidth(null));
      compactStore.set(false);
    },
  };
}

/**
 * What `sidebar.toggle` runs: under the adaptive surface it switches the
 * desktop sidebar between full and compact, and phones keep their sheet.
 */
export function useSidebarToggle(toggleSidebar: () => void): () => void {
  const [toggle] = useState(() =>
    isAdaptive()
      ? () => {
          if (window.matchMedia(MOBILE_QUERY).matches) return toggleSidebar();
          const nextCompact = !compactStore.get();
          const wrapper = document.querySelector<HTMLElement>(
            "[data-slot='sidebar-wrapper'][data-sidebar-compact]",
          );
          if (wrapper) markSidebarSwitching(wrapper, nextCompact ? "collapsing" : "expanding");
          compactStore.toggle();
        }
      : toggleSidebar,
  );
  return toggle;
}

/** Whether the layout shows upstream's sidebar toggle: always on phones, never on desktop here. */
export function sidebarTriggerShown(isMobile: boolean): boolean {
  return isMobile || !isAdaptive();
}

/**
 * Ensures desktop users upgrading from offcanvas collapse land in the slim icon rail
 * rather than an unreachable hidden sidebar.
 */
export function useSyncAdaptiveDesktopSidebarOpen() {
  const { isMobile, open, setOpen } = useSidebar();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- migrates persisted offcanvas-hidden desktop sidebar into the visible compact icon rail
  useEffect(() => {
    if (!isAdaptive() || isMobile || open) return;
    compactStore.set(true);
    setOpen(true);
  }, [isMobile, open, setOpen]);
}

/** Desktop toggle button that switches between full sidebar and the slim Bot icon rail. */
export function AdaptiveSidebarToggleButton({
  variant,
  className,
  onToggle,
  onClick,
  ...rest
}: Omit<ComponentProps<typeof Button>, "children" | "size" | "variant"> & {
  readonly variant: "ghost" | "media-navigation";
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const compact = useSidebarCompact();
  return (
    <Button
      size="icon"
      variant={variant}
      aria-label={gt`Toggle main sidebar`}
      aria-pressed={!compact}
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      onClick={(event) => {
        onClick?.(event);
        onToggle();
      }}
      className={cn(
        "size-[var(--workspace-titlebar-control-size)]! [-webkit-app-region:no-drag]",
        className,
      )}
      {...rest}
    >
      {compact ? <PanelLeftIcon className="size-4" /> : <PanelLeftCloseIcon className="size-4" />}
    </Button>
  );
}

/**
 * The full sidebar's footer overlays its scroll, which pads its end and fades out
 * under the footer by this height (`adaptiveSidebar.css`). A footer ref.
 */
export function observeSidebarFooterHeight(footer: HTMLElement | null) {
  const sidebar = footer?.closest<HTMLElement>('[data-sidebar="sidebar"]');
  if (!footer || !sidebar) return;
  const stop = observeResize(footer, ([entry]) => {
    const height = entry?.borderBoxSize[0]?.blockSize ?? footer.offsetHeight;
    sidebar.style.setProperty("--sidebar-footer-height", `${height}px`);
  });
  return () => {
    stop();
    sidebar.style.removeProperty("--sidebar-footer-height");
  };
}

/** Footer buttons stack in the compact sidebar, so their tooltips move beside them. */
export function useSidebarFooterTooltipSide(): "top" | "right" {
  return useSidebarCompact() ? "right" : "top";
}

/**
 * Gives a sidebar row its name as a tooltip while the sidebar is compact,
 * where the row shows only its icon. `children` is the row element.
 */
export function SidebarCompactTooltip(props: {
  readonly label: string;
  readonly children: ReactElement<Record<string, unknown>>;
  readonly disabled?: boolean;
}) {
  const compact = useSidebarCompact();
  return (
    <Tooltip disabled={!compact || props.disabled === true}>
      {/* The tooltip names nothing, and compact rows hide their text. A row's own aria-label wins. */}
      <TooltipTrigger render={props.children} aria-label={compact ? props.label : undefined} />
      <TooltipPopup side="right">{props.label}</TooltipPopup>
    </Tooltip>
  );
}

const COMPACT_BUTTON_CLASS =
  "hidden cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/**
 * The search row of the compact sidebar, rendered beside the search field and
 * shown in its place by `adaptiveSidebar.css`: the field needs the full width,
 * and the command palette searches without it, as upstream's compact sidebar did.
 */
export function SidebarCompactSearch() {
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  if (!isAdaptive()) return null;
  const shortcutLabel = shortcutLabelForCommand(keybindings, "commandPalette.toggle");
  return (
    <SidebarCompactTooltip
      label={shortcutLabel ? gt`Search (${{ shortcut: shortcutLabel }})` : gt`Search`}
    >
      <button
        type="button"
        aria-label={gt`Search`}
        data-sidebar-compact-search=""
        data-track="sidebar.search"
        onClick={() => openCommandPalette()}
        className={COMPACT_BUTTON_CLASS}
      >
        <SearchIcon className="size-4 text-(--sidebar-icon-color)" />
      </button>
    </SidebarCompactTooltip>
  );
}

/**
 * New thread in the compact sidebar, which leaves the thread list out: rendered
 * in the Threads header and shown in its place by `adaptiveSidebar.css`.
 */
export function SidebarCompactNewThread(props: {
  readonly tooltip: string;
  readonly onClick: (event: ReactMouseEvent) => void;
}) {
  const gt = useGT();
  if (!isAdaptive()) return null;
  return (
    <SidebarCompactTooltip label={props.tooltip}>
      <button
        type="button"
        aria-label={gt`New thread`}
        data-sidebar-compact-new-thread=""
        data-track="sidebar.new_thread"
        onClick={props.onClick}
        className={COMPACT_BUTTON_CLASS}
      >
        <SquarePenIcon className="size-4 text-(--sidebar-icon-color)" />
      </button>
    </SidebarCompactTooltip>
  );
}
