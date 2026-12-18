import { cn } from "../lib/utils";
import type { OverviewThreadUrgency } from "./workspaceOverview.logic";

/**
 * 14px aligned semantic status glyph for Evie's Overview views.
 * Zero left stripes, zero tinted cards — uses strictly active theme semantic tokens.
 */
export function OverviewStatusGlyph(props: {
  readonly urgency: OverviewThreadUrgency;
  readonly className?: string;
}) {
  const { urgency, className } = props;

  if (urgency === "approval" || urgency === "input" || urgency === "request") {
    return (
      <span
        aria-hidden
        data-weft-overview-glyph="attention"
        className={cn(
          "inline-flex size-3.5 shrink-0 items-center justify-center text-warning",
          className,
        )}
      >
        <svg viewBox="0 0 16 16" fill="none" className="size-3">
          <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="8" cy="8" r="2.2" fill="currentColor" data-weft-overview-pulse="" />
        </svg>
      </span>
    );
  }

  if (urgency === "working") {
    return (
      <span
        aria-hidden
        data-weft-overview-glyph="working"
        className={cn(
          "inline-flex size-3.5 shrink-0 items-center justify-center text-info",
          className,
        )}
      >
        <svg viewBox="0 0 16 16" fill="none" data-weft-overview-spinner="" className="size-3">
          <circle
            cx="8"
            cy="8"
            r="5.6"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="2.4 2.4"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }

  if (urgency === "failed") {
    return (
      <span
        aria-hidden
        data-weft-overview-glyph="failed"
        className={cn(
          "inline-flex size-3.5 shrink-0 items-center justify-center text-destructive",
          className,
        )}
      >
        <svg viewBox="0 0 16 16" fill="none" className="size-3">
          <circle cx="8" cy="8" r="4.8" stroke="currentColor" strokeWidth="1.7" />
        </svg>
      </span>
    );
  }

  if (urgency === "unread") {
    return (
      <span
        aria-hidden
        data-weft-overview-glyph="unread"
        className={cn("inline-flex size-3.5 shrink-0 items-center justify-center", className)}
      >
        <span className="size-1.5 rounded-full bg-success" />
      </span>
    );
  }

  return (
    <span
      aria-hidden
      data-weft-overview-glyph="idle"
      className={cn("inline-flex size-3.5 shrink-0 items-center justify-center", className)}
    >
      <span className="size-1.5 rounded-full bg-muted-foreground/40" />
    </span>
  );
}
