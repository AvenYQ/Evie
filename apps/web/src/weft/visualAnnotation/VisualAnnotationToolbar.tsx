import {
  ArrowUpRightIcon,
  EyeIcon,
  EyeOffIcon,
  HighlighterIcon,
  Loader2Icon,
  MousePointer2Icon,
  PaperclipIcon,
  PenToolIcon,
  Redo2Icon,
  SendHorizontalIcon,
  SquareIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { useWeftMessages } from "../i18n";
import type { VisualAnnotationSurfaceController } from "./VisualAnnotationHost";
import {
  VISUAL_ANNOTATION_COLORS,
  VISUAL_ANNOTATION_COLOR_ORDER,
  type VisualAnnotationTool,
} from "./visualAnnotationTypes";
import "./visualAnnotation.css";

/** Compact toggle button mounted inside each file viewer's top action strip. */
export function VisualAnnotationToggleButton(props: {
  readonly surface: VisualAnnotationSurfaceController | null;
}) {
  const { surface } = props;
  const t = useWeftMessages();
  if (!surface) return null;

  const { active, items } = surface.state;
  const count = items.length;

  return (
    <Button
      type="button"
      size="xs"
      variant={active ? "default" : "ghost"}
      aria-pressed={active}
      data-testid="visual-annotation-toggle"
      onClick={surface.toggleActive}
      className="shrink-0"
    >
      <PenToolIcon className="size-3.5" />
      <span>{active ? t.vaToggleActiveLabel : t.vaToggleLabel}</span>
      {count > 0 ? (
        <span
          className={cn(
            "inline-flex min-w-4 items-center justify-center rounded-full px-1 text-3xs font-semibold tabular-nums",
            active ? "bg-white/20 text-current" : "bg-primary/15 text-primary",
          )}
        >
          {count}
        </span>
      ) : null}
    </Button>
  );
}

/**
 * Pane-inspired floating frosted glass annotation dock at the bottom-center of the viewer.
 * Lets the user switch Arrow / Box / Brush / Select, pick color, undo/redo, inspect cross-page
 * annotations, and send the entire annotated deck directly to the model without touching the composer.
 */
export function VisualAnnotationFloatingBar(props: {
  readonly surface: VisualAnnotationSurfaceController | null;
}) {
  const { surface } = props;
  const t = useWeftMessages();
  const [listOpen, setListOpen] = useState(false);

  if (!surface) return null;

  const { state, numberedItems, annotatedPageCount, sending, canSend } = surface;
  const hasItems = numberedItems.length > 0;
  const hasLastSent = state.lastSent.length > 0;

  if (!state.active && !hasItems && !hasLastSent) return null;

  // Quiet comparison pill after a round has been sent and annotation mode is closed.
  if (!state.active && !hasItems && hasLastSent) {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-end px-4">
        <button
          type="button"
          data-weft-visual-annotation-bar
          data-testid="visual-annotation-last-round-toggle"
          onClick={surface.toggleLastSent}
          className="pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-xs font-medium text-foreground/90 transition-colors hover:text-foreground"
        >
          {state.showLastSent ? (
            <>
              <EyeOffIcon className="size-3.5 text-muted-foreground" />
              <span>{t.vaLastRoundHide}</span>
            </>
          ) : (
            <>
              <EyeIcon className="size-3.5 text-muted-foreground" />
              <span>{t.vaLastRoundToggle(state.lastSent.length)}</span>
            </>
          )}
        </button>
      </div>
    );
  }

  const tools: ReadonlyArray<{
    readonly id: VisualAnnotationTool;
    readonly label: string;
    readonly icon: typeof ArrowUpRightIcon;
  }> = [
    { id: "arrow", label: t.vaToolArrow, icon: ArrowUpRightIcon },
    { id: "rect", label: t.vaToolRect, icon: SquareIcon },
    { id: "brush", label: t.vaToolBrush, icon: HighlighterIcon },
    { id: "select", label: t.vaToolSelect, icon: MousePointer2Icon },
  ];

  const pageKind =
    surface.documentKind === "pptx" ? "slide" : surface.documentKind === "image" ? "image" : "page";

  const summaryLabel =
    annotatedPageCount > 1
      ? t.vaCountSummary(numberedItems.length, annotatedPageCount)
      : t.vaCountSinglePage(numberedItems.length);

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex flex-col items-center gap-2 px-3">
      {/* Cross-page jump list popover */}
      {listOpen && hasItems ? (
        <div
          data-weft-visual-annotation-bar
          data-testid="visual-annotation-list"
          className="pointer-events-auto max-h-56 w-[min(22rem,calc(100%-1rem))] overflow-y-auto rounded-2xl border border-border/75 p-2 text-xs"
        >
          <div className="flex flex-col gap-1">
            {numberedItems.map(({ number, item }) => {
              const preset = VISUAL_ANNOTATION_COLORS[item.color];
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent/60"
                >
                  <button
                    type="button"
                    onClick={() => {
                      surface.jumpToPage(item.pageIndex);
                      surface.selectItem(item.id);
                      setListOpen(false);
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                  >
                    <span
                      className="inline-flex size-4.5 shrink-0 items-center justify-center rounded-full text-3xs font-bold text-white"
                      style={{ backgroundColor: preset.badgeBg }}
                    >
                      {number}
                    </span>
                    {surface.documentKind !== "image" ? (
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground tabular-nums">
                        {t.vaPageBadge(pageKind, item.pageIndex + 1)}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1 truncate text-foreground">
                      {item.note.trim() ||
                        (item.kind === "arrow"
                          ? t.vaToolArrow
                          : item.kind === "rect"
                            ? t.vaToolRect
                            : t.vaToolBrush)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={t.vaDeleteAnnotation}
                    onClick={() => surface.deleteItem(item.id)}
                    className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  >
                    <Trash2Icon className="size-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Empty hint banner while active with zero marks */}
      {state.active && !hasItems ? (
        <div
          data-weft-visual-annotation-bar
          className="pointer-events-none rounded-full border border-border/60 px-3 py-1 text-2xs text-muted-foreground"
        >
          {t.vaEmptyHint}
        </div>
      ) : null}

      {/* Main Pane-inspired floating glass dock */}
      <div
        data-weft-visual-annotation-bar
        data-testid="visual-annotation-floating-bar"
        className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 rounded-2xl border border-border/75 px-2 py-1.5"
      >
        {/* Tool selector */}
        <div className="flex items-center gap-0.5">
          {tools.map((tool) => {
            const Icon = tool.icon;
            const active = state.active && state.tool === tool.id;
            return (
              <Tooltip key={tool.id}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      data-testid={`visual-annotation-tool-${tool.id}`}
                      aria-label={tool.label}
                      aria-pressed={active}
                      onClick={() => {
                        if (!state.active) surface.setActive(true);
                        surface.setTool(tool.id);
                      }}
                      className={cn(
                        "inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors",
                        active
                          ? "bg-foreground/10 text-foreground"
                          : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3.5" />
                    </button>
                  }
                />
                <TooltipPopup side="top">{tool.label}</TooltipPopup>
              </Tooltip>
            );
          })}
        </div>

        <span aria-hidden className="mx-0.5 h-4 w-px bg-border/70" />

        {/* Color palette */}
        <div className="flex items-center gap-1 px-0.5">
          {VISUAL_ANNOTATION_COLOR_ORDER.map((colorId) => {
            const preset = VISUAL_ANNOTATION_COLORS[colorId];
            const selected = state.color === colorId;
            return (
              <button
                key={colorId}
                type="button"
                aria-label={colorId}
                aria-pressed={selected}
                onClick={() => surface.setColor(colorId)}
                className={cn(
                  "inline-flex size-3.5 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-115",
                  selected && "ring-2 ring-foreground/45 ring-offset-1 ring-offset-popover",
                )}
                style={{ backgroundColor: preset.stroke }}
              />
            );
          })}
        </div>

        <span aria-hidden className="mx-0.5 h-4 w-px bg-border/70" />

        {/* Undo / Redo / Clear */}
        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={t.vaUndo}
                  disabled={state.past.length === 0}
                  onClick={surface.undo}
                  className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Undo2Icon className="size-3.5" />
                </button>
              }
            />
            <TooltipPopup side="top">{t.vaUndo}</TooltipPopup>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={t.vaRedo}
                  disabled={state.future.length === 0}
                  onClick={surface.redo}
                  className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Redo2Icon className="size-3.5" />
                </button>
              }
            />
            <TooltipPopup side="top">{t.vaRedo}</TooltipPopup>
          </Tooltip>
          {hasItems ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={t.vaClearAll}
                    onClick={() => {
                      surface.clearAll();
                      setListOpen(false);
                    }}
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                  >
                    <Trash2Icon className="size-3.5" />
                  </button>
                }
              />
              <TooltipPopup side="top">{t.vaClearAll}</TooltipPopup>
            </Tooltip>
          ) : null}
        </div>

        {hasItems ? (
          <>
            <span aria-hidden className="mx-0.5 h-4 w-px bg-border/70" />
            <button
              type="button"
              data-testid="visual-annotation-count"
              onClick={() => setListOpen((prev) => !prev)}
              className="inline-flex h-7 cursor-pointer items-center rounded-lg px-2 text-xs font-medium text-foreground/90 tabular-nums transition-colors hover:bg-accent/70"
            >
              {summaryLabel}
            </button>

            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    data-testid="visual-annotation-attach"
                    aria-label={t.vaAttachToInput}
                    disabled={sending}
                    onClick={() => void surface.attachToComposer()}
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <PaperclipIcon className="size-3.5" />
                  </button>
                }
              />
              <TooltipPopup side="top">{t.vaAttachToInput}</TooltipPopup>
            </Tooltip>

            <Button
              type="button"
              size="xs-pill"
              data-testid="visual-annotation-send"
              disabled={sending || !canSend}
              onClick={() => void surface.sendToModel()}
            >
              {sending ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <SendHorizontalIcon className="size-3.5" />
              )}
              <span>{sending ? t.vaSending : t.vaSendToModel}</span>
            </Button>
          </>
        ) : null}

        {state.active ? (
          <button
            type="button"
            aria-label={t.vaToggleLabel}
            onClick={() => {
              setListOpen(false);
              surface.setActive(false);
            }}
            className="ml-0.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
