/**
 * The sidebar sections' collapse state, one object under one key: `{ [sectionId]: open }`. Only
 * the sections someone toggled are stored; the plan keeps the defaults for the rest.
 *
 * Reads and writes never throw: no storage, a hand-edited value and a full quota keep the defaults.
 */

import type { SidebarSectionId } from "./plan";

const SIDEBAR_SECTIONS_OPEN_STORAGE_KEY = "evie:sidebar:sections-open";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Every stored toggle, by section id. Unknown and non-boolean entries are dropped. */
export function readSidebarSectionsOpen(): Readonly<Record<string, boolean>> {
  const store = storage();
  if (store === null) return {};
  try {
    const raw = store.getItem(SIDEBAR_SECTIONS_OPEN_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
      ),
    );
  } catch {
    return {};
  }
}

export function writeSidebarSectionsOpen(state: Readonly<Record<string, boolean>>): void {
  const store = storage();
  if (store === null) return;
  try {
    store.setItem(SIDEBAR_SECTIONS_OPEN_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage is full or blocked; the section keeps the state this render asked for.
  }
}

/** Toggles one section and returns the state to render with. */
export function setSidebarSectionOpen(
  sectionId: SidebarSectionId,
  open: boolean,
): Readonly<Record<string, boolean>> {
  const next = { ...readSidebarSectionsOpen(), [sectionId]: open };
  writeSidebarSectionsOpen(next);
  return next;
}
