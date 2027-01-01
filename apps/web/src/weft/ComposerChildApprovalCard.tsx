import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  type ChildThreadApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon, CornerDownRightIcon, TriangleAlertIcon } from "lucide-react";
import { memo, use, useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "~/lib/utils";
import { ApprovalText } from "../components/chat/ApprovalText";
import { BackgroundThreadContext } from "../components/chat/backgroundThread";
import { ComposerBanner } from "../components/chat/ComposerBanner";
import { PushHooksApprovalDetails } from "../components/chat/PushHooksApprovalDetails";
import { InlineButton } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  isAtomCommandResult,
  isEventInSideChatPane,
  orderApprovalChoices,
  SHORTCUT_BLOCKERS,
  useApprovalMessages,
} from "./ComposerApprovalCard";

// Evie: subagent approvals share the numbered ComposerApprovalCard interaction model on the
// theme's own calm surface, distinguished by a detached card, inset delegation header bar,
// theme-accent approval dot, and outlined keycap badge.
export const ComposerChildApprovalCard = memo(function ComposerChildApprovalCard({
  entry,
  remainingCount,
  disabled,
  suppressShortcuts = false,
  onRespondToApproval,
  onOpenThread,
  switcher,
  embeddedInDock = false,
}: {
  entry: ChildThreadApproval;
  remainingCount: number;
  disabled: boolean;
  suppressShortcuts?: boolean;
  onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  onOpenThread?: (threadId: ThreadId, environmentId: EnvironmentId) => void;
  switcher?: {
    readonly entries: ReadonlyArray<ChildThreadApproval>;
    readonly activeIndex: number;
    readonly onSelect: (index: number) => void;
  };
  embeddedInDock?: boolean;
}) {
  const t = useApprovalMessages();
  const m = useMessages();
  const backgroundThread = use(BackgroundThreadContext);
  const listRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(0);
  const [submitted, setSubmitted] = useState<ProviderApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;
  const live = approval.responseCapability === "live";
  const isResponding = submitted !== null;
  const locked = !live || disabled || isResponding;
  const { choices } = orderApprovalChoices(approval.options, t, "direct");

  const respond = async (decision: ProviderApprovalDecision) => {
    if (locked) return;
    setError(null);
    setSubmitted(decision);
    const result = await onRespondToApproval(approval.requestId, decision);
    if (
      isAtomCommandResult(result) &&
      result._tag === "Failure" &&
      !isAtomCommandInterrupted(result)
    ) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error && failure.message ? failure.message : t.failed);
    }
    setSubmitted(null);
  };

  const choose = (index: number) => {
    const choice = choices[index];
    if (!choice || locked) return;
    setSelected(index);
    void respond(choice.decision);
  };
  const chooseFromShortcut = useEffectEvent(choose);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a document keydown listener for digit shortcuts when no parent prompt owns them
  useEffect(() => {
    if (locked || backgroundThread || suppressShortcuts) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (isEventInSideChatPane(target)) return;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if (target instanceof HTMLElement && target.closest(SHORTCUT_BLOCKERS)) return;
      const digit = Number.parseInt(event.key, 10);
      if (Number.isNaN(digit) || digit < 1 || digit > Math.min(9, choices.length)) return;
      event.preventDefault();
      chooseFromShortcut(digit - 1);
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [backgroundThread, choices.length, locked, suppressShortcuts]);

  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (locked || event.nativeEvent.isComposing) return;
    const count = choices.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (selected + (event.key === "ArrowDown" ? 1 : count - 1)) % count;
      setSelected(next);
      listRef.current?.querySelector<HTMLButtonElement>(`[data-choice-index="${next}"]`)?.focus();
    } else if (event.key === "Escape" && choices.at(-1)?.decision === "decline") {
      event.preventDefault();
      choose(count - 1);
    }
  };

  const kindLabel = approval.appName
    ? `${approval.appName} · ${t.kind[approval.requestKind]}`
    : t.kind[approval.requestKind];
  const heading = approval.pushHooks
    ? m(PUSH_HOOKS_APPROVAL_QUESTION)
    : t.subagentQuestion[approval.requestKind];

  const cardInner = (
    <div className="flex min-w-0 flex-col text-sm">
      {/* Inset delegation header bar: distinguishes subagent approvals from main-thread approvals */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border/60 pb-2 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span data-weft-child-approval-dot="" aria-hidden="true" className="ml-0.5 flex-none" />
          <span className="inline-flex flex-none items-center gap-1 rounded-md border border-border/80 bg-foreground/[0.04] px-1.5 py-0.5 text-2xs font-medium text-foreground/90">
            <CornerDownRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
            {t.subagentBadge}
          </span>
          <span className="min-w-0 truncate font-medium text-foreground/90">{entry.title}</span>
        </div>
        <div className="flex flex-none items-center gap-2 text-muted-foreground">
          <span className="truncate">{kindLabel}</span>
          {remainingCount > 0 ? (
            <span className="tabular-nums text-foreground/75">{t.remaining(remainingCount)}</span>
          ) : null}
          {onOpenThread ? (
            <button
              type="button"
              onClick={() => onOpenThread(entry.thread.threadId, entry.thread.environmentId)}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-foreground/25"
            >
              <span>{t.openSubagent}</span>
              <ArrowUpRightIcon aria-hidden className="size-3 shrink-0" />
            </button>
          ) : null}
        </div>
      </div>

      <p className="font-semibold text-foreground">{heading}</p>

      {approval.reason ? (
        <p className="mt-0.5 text-xs text-muted-foreground select-text wrap-anywhere">
          {approval.reason}
        </p>
      ) : null}

      {approval.pushHooks ? (
        <div className="mt-2 rounded-lg bg-muted/70 px-2.5 py-1.5 text-xs">
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </div>
      ) : approval.detail ? (
        <ApprovalText
          text={approval.detail}
          className="mt-2 rounded-lg bg-muted/70 px-2.5 py-1.5"
        />
      ) : null}

      {live ? (
        <div
          ref={listRef}
          aria-label={t.choices}
          className="mt-2 grid gap-px"
          onKeyDown={onListKeyDown}
        >
          {choices.map((choice, index) => {
            const isSelected = index === selected;
            const isDecline = choice.decision === "decline";
            const displayLabel = submitted === choice.decision ? t.submitting : choice.label;
            return (
              <button
                key={choice.decision}
                type="button"
                aria-label={choice.label}
                aria-description={choice.warning}
                data-choice-index={index}
                disabled={locked}
                onClick={() => choose(index)}
                onFocus={() => setSelected(index)}
                onMouseEnter={() => setSelected(index)}
                className={cn(
                  "group/choice flex min-h-8 min-w-0 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-start text-sm text-foreground outline-none transition-colors",
                  "hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-foreground/20",
                  "disabled:cursor-default disabled:opacity-60",
                  isSelected && "bg-foreground/[0.07] hover:bg-foreground/[0.07]",
                )}
              >
                {index < 9 ? (
                  <kbd
                    aria-hidden="true"
                    className={cn(
                      "inline-flex size-5 flex-none items-center justify-center rounded-md border font-sans text-xs tabular-nums transition-colors",
                      isSelected
                        ? "border-primary/70 bg-primary/12 font-semibold text-foreground"
                        : "border-border text-muted-foreground",
                    )}
                  >
                    {index + 1}
                  </kbd>
                ) : null}
                {choice.warning ? (
                  <TriangleAlertIcon aria-hidden className="size-3.5 flex-none text-warning" />
                ) : null}
                <span className="min-w-0 flex-1 wrap-break-word">{displayLabel}</span>
                {isDecline ? (
                  <span aria-hidden="true" className="flex-none text-xs text-muted-foreground">
                    Esc
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">{t.subagentExpired}</p>
      )}

      {error !== null ? (
        <p role="alert" className="mt-1.5 px-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {approval.fullAccessOverride ? (
        <Popover>
          <PopoverTrigger
            openOnHover
            render={<InlineButton tone="muted" className="mt-1.5 self-start" />}
          >
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </PopoverTrigger>
          <PopoverPopup
            aria-label={m(FULL_ACCESS_OVERRIDE_QUESTION)}
            tooltipStyle
            side="top"
            className="max-w-[min(22rem,calc(100vw-2rem))] whitespace-normal"
          >
            {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
          </PopoverPopup>
        </Popover>
      ) : null}

      {switcher && switcher.entries.length > 1 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
          {switcher.entries.map((item, idx) => {
            const active = idx === switcher.activeIndex;
            return (
              <button
                key={`${item.thread.environmentId}:${item.thread.threadId}:${item.approval.requestId}`}
                type="button"
                onClick={() => switcher.onSelect(idx)}
                className={cn(
                  "inline-flex max-w-52 items-center gap-1 rounded-md px-2 py-0.5 text-2xs transition-colors",
                  active
                    ? "bg-foreground/[0.08] font-medium text-foreground ring-1 ring-inset ring-border"
                    : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                )}
              >
                <span className="tabular-nums opacity-70">{idx + 1}.</span>
                <span className="truncate">{item.title}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );

  if (embeddedInDock) {
    return (
      <div
        data-weft-child-approval-card={live ? "live" : "expired"}
        role="region"
        aria-label={t.subagentAriaLabel(entry.title)}
        aria-busy={isResponding}
      >
        {cardInner}
      </div>
    );
  }

  return (
    <ComposerBanner.Root
      variant="info"
      detached
      density="spacious"
      data-weft-child-approval-card={live ? "live" : "expired"}
      role="region"
      aria-label={t.subagentAriaLabel(entry.title)}
      aria-busy={isResponding}
    >
      {cardInner}
    </ComposerBanner.Root>
  );
});
