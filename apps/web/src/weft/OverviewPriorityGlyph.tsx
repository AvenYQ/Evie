import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { CheckIcon, ListFilterIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { ProviderInstanceIcon, providerTextColor } from "../components/chat/ProviderInstanceIcon";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { cn } from "../lib/utils";
import { useWeftMessages, type WeftMessages } from "./i18n";
import type {
  OverviewAiPriorityLevel,
  OverviewPriorityLevel,
  ResolvedThreadPriority,
} from "./overviewTriage.logic";

const PRIORITY_ACTIVE_BARS: Readonly<Record<OverviewPriorityLevel, number>> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const PRIORITY_ORDER: ReadonlyArray<OverviewPriorityLevel> = ["urgent", "high", "medium", "low"];

export function priorityLevelLabel(level: OverviewPriorityLevel, t: WeftMessages): string {
  switch (level) {
    case "urgent":
      return t.overviewPriorityUrgent;
    case "high":
      return t.overviewPriorityHigh;
    case "medium":
      return t.overviewPriorityMedium;
    case "low":
      return t.overviewPriorityLow;
  }
}

/**
 * Dream / Linear-inspired 4-bar ascending signal glyph.
 * Urgent uses warm amber across all 4 bars (manual-only), while High / Medium / Low use
 * clean neutral theme tokens so rows stay crisp across evie-craft, evie, dune-*, and stock themes.
 */
export function OverviewPriorityGlyph(props: {
  readonly level: OverviewPriorityLevel;
  readonly className?: string;
}) {
  const activeBars = PRIORITY_ACTIVE_BARS[props.level];
  const activeClass =
    props.level === "urgent"
      ? "text-warning"
      : props.level === "high"
        ? "text-foreground/85"
        : props.level === "medium"
          ? "text-foreground/65"
          : "text-muted-foreground/75";

  const bars = [
    { x: 1.5, y: 9, height: 3.5 },
    { x: 4.5, y: 6.75, height: 5.75 },
    { x: 7.5, y: 4.5, height: 8 },
    { x: 10.5, y: 2, height: 10.5 },
  ] as const;

  return (
    <span
      data-weft-priority-glyph={props.level}
      aria-hidden
      className={cn("inline-flex size-3.5 shrink-0 items-center justify-center", props.className)}
    >
      <svg viewBox="0 0 14 14" className="size-3.5" fill="none">
        {bars.map((bar, index) => {
          const filled = index < activeBars;
          return (
            <rect
              key={bar.x}
              x={bar.x}
              y={bar.y}
              width="2"
              height={bar.height}
              rx="0.9"
              className={filled ? cn("fill-current", activeClass) : "fill-foreground/15"}
            />
          );
        })}
      </svg>
    </span>
  );
}

/** Maps a canonical overview provider id into Evie's `ProviderDriverKind` for real brand icons. */
export function resolveOverviewProviderDriverKind(providerId: string): ProviderDriverKind | null {
  switch (providerId) {
    case "claude":
      return ProviderDriverKind.make("claudeAgent");
    case "codex":
      return ProviderDriverKind.make("codex");
    case "antigravity":
      return ProviderDriverKind.make("antigravity");
    case "cursor":
      return ProviderDriverKind.make("cursor");
    case "opencode":
      return ProviderDriverKind.make("opencode");
    case "kiro":
      return ProviderDriverKind.make("kiro");
    case "grok":
      return ProviderDriverKind.make("grokBuild");
    case "pi":
      return ProviderDriverKind.make("pi");
    default:
      return null;
  }
}

export function OverviewProviderIcon(props: {
  readonly providerId: string;
  readonly label: string;
  readonly className?: string;
}) {
  const driverKind = resolveOverviewProviderDriverKind(props.providerId);
  if (!driverKind) {
    return (
      <span
        aria-hidden
        className={cn(
          "inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm bg-foreground/[0.08] text-4xs font-semibold text-muted-foreground",
          props.className,
        )}
      >
        {(props.label.trim()[0] ?? "?").toUpperCase()}
      </span>
    );
  }
  const color = providerTextColor(driverKind);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        color.className,
        props.className,
      )}
      style={color.style}
    >
      <ProviderInstanceIcon
        driverKind={driverKind}
        displayName={props.label}
        size="compact"
        showBadge={false}
        iconClassName="size-3.5"
      />
    </span>
  );
}

export function OverviewPriorityPicker(props: {
  readonly priority: ResolvedThreadPriority;
  readonly variant?: "icon" | "pill";
  readonly projectTitle?: string | null;
  readonly scoring?: boolean;
  readonly testId?: string;
  readonly onSelectLevel: (level: OverviewPriorityLevel) => void;
  readonly onResetAuto?: () => void;
  readonly onRememberProjectLevel?: (level: OverviewAiPriorityLevel) => void;
}) {
  const {
    priority,
    variant = "icon",
    projectTitle,
    scoring = false,
    testId,
    onSelectLevel,
    onResetAuto,
    onRememberProjectLevel,
  } = props;
  const t = useWeftMessages();
  const [open, setOpen] = useState(false);

  const levelText = priorityLevelLabel(priority.level, t);
  const sourceText =
    priority.source === "user"
      ? t.overviewPrioritySourceUser
      : priority.source === "ai"
        ? t.overviewPrioritySourceAi
        : priority.source === "rule"
          ? t.overviewPrioritySourceRule
          : t.overviewPrioritySourceDefault;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-testid={testId}
            aria-label={`${t.overviewPriorityLabel}: ${levelText}`}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.stopPropagation();
              }
            }}
            className={cn(
              "inline-flex shrink-0 cursor-pointer items-center justify-center transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
              variant === "pill"
                ? cn(
                    "gap-1.5 rounded-full border border-border/75 bg-card/80 px-2.5 py-0.5 text-xs font-medium text-foreground/90 hover:border-border hover:bg-card",
                    priority.level === "urgent" && "border-warning/40 text-warning",
                  )
                : "size-6 rounded-md hover:bg-foreground/[0.08]",
              scoring && "animate-pulse",
            )}
          />
        }
      >
        <OverviewPriorityGlyph level={priority.level} />
        {variant === "pill" ? <span>{levelText}</span> : null}
      </PopoverTrigger>

      <PopoverPopup
        width="auto"
        padding="compact"
        align="end"
        sideOffset={6}
        className="min-w-52"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2 px-2 py-1 text-2xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 font-medium">
              {priority.source === "ai" ? (
                <ListFilterIcon className="size-3 opacity-75" aria-hidden />
              ) : null}
              {sourceText}
            </span>
            {priority.reason ? (
              <span className="max-w-36 truncate opacity-80">{priority.reason}</span>
            ) : null}
          </div>

          <div className="flex flex-col gap-0.5">
            {PRIORITY_ORDER.map((level) => {
              const selected = priority.level === level;
              return (
                <button
                  key={level}
                  type="button"
                  data-testid={`priority-option-${level}`}
                  onClick={() => {
                    onSelectLevel(level);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                    selected
                      ? "bg-foreground/[0.08] font-medium text-foreground"
                      : "text-foreground/85 hover:bg-foreground/[0.045]",
                  )}
                >
                  <OverviewPriorityGlyph level={level} />
                  <span className="flex-1">{priorityLevelLabel(level, t)}</span>
                  {level === "urgent" ? (
                    <span className="text-2xs text-muted-foreground/75">
                      {t.overviewPriorityUrgentHint}
                    </span>
                  ) : null}
                  {selected ? (
                    <CheckIcon className="size-3.5 text-foreground/80" aria-hidden />
                  ) : null}
                </button>
              );
            })}
          </div>

          {priority.source === "user" && onResetAuto ? (
            <div className="mt-0.5 border-t border-border/50 pt-1">
              <button
                type="button"
                data-testid="priority-option-reset"
                onClick={() => {
                  onResetAuto();
                  setOpen(false);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.045] hover:text-foreground"
              >
                <RotateCcwIcon className="size-3" aria-hidden />
                <span>{t.overviewPriorityResetAuto}</span>
              </button>
            </div>
          ) : null}

          {projectTitle && onRememberProjectLevel ? (
            <div className="mt-0.5 flex flex-col gap-0.5 border-t border-border/50 pt-1">
              <button
                type="button"
                data-testid="priority-remember-project-high"
                onClick={() => {
                  onRememberProjectLevel("high");
                  setOpen(false);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-2xs text-muted-foreground transition-colors hover:bg-foreground/[0.045] hover:text-foreground"
              >
                <OverviewPriorityGlyph level="high" className="size-3" />
                <span className="truncate">
                  {t.overviewPriorityRememberProjectHigh(projectTitle)}
                </span>
              </button>
              <button
                type="button"
                data-testid="priority-remember-project-low"
                onClick={() => {
                  onRememberProjectLevel("low");
                  setOpen(false);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-2xs text-muted-foreground transition-colors hover:bg-foreground/[0.045] hover:text-foreground"
              >
                <OverviewPriorityGlyph level="low" className="size-3" />
                <span className="truncate">
                  {t.overviewPriorityRememberProjectLow(projectTitle)}
                </span>
              </button>
            </div>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
