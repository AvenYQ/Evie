import { useSyncExternalStore } from "react";

/**
 * A spot inside the composer footer (right of the attach button) where the new-thread project
 * picker mounts so the canvas below the composer stays completely clear on default local threads.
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
      className="flex min-w-0 shrink items-center gap-x-1.5 empty:hidden"
      ref={(element) => {
        setSlot(element);
        return () => {
          if (slot === element) setSlot(null);
        };
      }}
    />
  );
}
