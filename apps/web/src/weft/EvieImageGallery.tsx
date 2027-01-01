import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { MiddleTruncate } from "../components/ui/middle-truncate";

/** Floating header pinned directly above the fitted image: title, index counter, and actions. */
export function EvieImageHeader(props: {
  readonly name: string;
  readonly index: number;
  readonly count: number;
  /** False until the image finishes sizing so the header fades in at its settled position. */
  readonly ready: boolean;
  readonly hidden: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      data-media-chrome=""
      className={cn(
        "absolute bottom-full left-1/2 mb-2 flex w-max min-w-full max-w-[var(--media-width)] -translate-x-1/2 items-center justify-between gap-6 transition-opacity duration-150",
        !props.ready && "opacity-0",
        props.hidden && "invisible",
      )}
    >
      <p
        aria-hidden="true"
        className="flex min-w-0 items-baseline gap-2 whitespace-nowrap text-xs text-white/55 tabular-nums"
      >
        <span dir="auto" className="truncate text-sm font-medium text-white/92">
          {props.name}
        </span>
        {props.count > 1 ? `${props.index + 1} / ${props.count}` : null}
      </p>
      <div className="flex shrink-0 items-center gap-1">{props.children}</div>
    </div>
  );
}

/** Circular side navigation arrow; dims cleanly at gallery boundaries without dropping focus. */
export function EvieImageArrow(props: {
  readonly side: "left" | "right";
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  const Icon = props.side === "left" ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      data-media-chrome=""
      aria-label={props.label}
      aria-disabled={props.disabled}
      onClick={props.onClick}
      className={cn(
        "absolute top-1/2 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/45 text-white/90 outline-none backdrop-blur-sm transition-[background-color,opacity] hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white aria-disabled:cursor-default aria-disabled:opacity-30",
        props.side === "left" ? "left-0" : "right-0",
      )}
    >
      <Icon aria-hidden="true" className="size-4.5" />
    </button>
  );
}

/** Bottom frosted capsule filmstrip showing filenames for quick one-click jumping across a series. */
export function EvieImageNames(props: {
  readonly names: ReadonlyArray<string>;
  readonly index: number;
  readonly onSelect: (index: number) => void;
}) {
  const { names, index } = props;
  const hasDuplicates = new Set(names).size < names.length;
  return (
    <div
      data-media-chrome=""
      data-evie-image-names=""
      className="absolute bottom-0 left-1/2 z-20 flex max-w-full -translate-x-1/2 flex-col items-center gap-1.5"
    >
      <div className="flex max-w-full overflow-x-auto rounded-full border border-white/10 bg-black/40 p-0.5 backdrop-blur-md [scrollbar-width:none]">
        {names.map((name, position) => (
          <button
            // oxlint-disable-next-line react/no-array-index-key -- gallery image order is immutable while the dialog is open
            key={position}
            type="button"
            aria-current={position === index}
            ref={
              position === index
                ? (button) => button?.scrollIntoView({ block: "nearest", inline: "center" })
                : undefined
            }
            onClick={() => props.onSelect(position)}
            className={cn(
              "max-w-44 shrink-0 cursor-pointer rounded-full px-3 py-1 text-xs text-white/60 outline-none transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white",
              position === index && "bg-white/18 text-white",
            )}
          >
            {hasDuplicates ? `#${position + 1} · ${name}` : <MiddleTruncate value={name} />}
          </button>
        ))}
      </div>
    </div>
  );
}
