import { useSyncExternalStore } from "react";

/**
 * A spot in the composer's context strip, beside the machine, where the Evie theme's empty
 * thread puts its project picker instead of under the greeting.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function setSlot(element: HTMLElement | null) {
  if (slot === element) return;
  slot = element;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useEvieComposerProjectSlot() {
  return useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  );
}

export function EvieComposerProjectSlot() {
  return (
    <span
      data-evie-project-slot=""
      className="flex min-w-0 items-center gap-x-2 empty:hidden"
      ref={(element) => {
        setSlot(element);
        return () => setSlot(null);
      }}
    />
  );
}
