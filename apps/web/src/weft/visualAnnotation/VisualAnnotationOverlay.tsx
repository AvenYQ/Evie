import { CheckIcon, Trash2Icon, XIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { cn, randomUUID } from "~/lib/utils";
import { useWeftMessages } from "../i18n";
import type { VisualAnnotationSurfaceController } from "./VisualAnnotationHost";
import { readDocumentAnnotationState } from "./visualAnnotationStore";
import {
  clampNormalizedPoint,
  clampNormalizedRect,
  computeItemBounds,
  normalizeRectFromPoints,
  resolveCalloutPlacement,
  simplifyBrushPoints,
  VISUAL_ANNOTATION_COLORS,
  type ArrowAnnotation,
  type BrushAnnotation,
  type NormalizedPoint,
  type NumberedVisualAnnotation,
  type RectAnnotation,
  type VisualAnnotationItem,
} from "./visualAnnotationTypes";
import "./visualAnnotation.css";

type DrawingDraft =
  | {
      readonly kind: "arrow";
      readonly start: NormalizedPoint;
      readonly end: NormalizedPoint;
    }
  | {
      readonly kind: "rect";
      readonly start: NormalizedPoint;
      readonly end: NormalizedPoint;
    }
  | {
      readonly kind: "brush";
      readonly points: ReadonlyArray<NormalizedPoint>;
    };

type DragOperation =
  | { readonly kind: "arrow-start"; readonly id: string; readonly recorded: boolean }
  | { readonly kind: "arrow-end"; readonly id: string; readonly recorded: boolean }
  | {
      readonly kind: "move";
      readonly id: string;
      readonly origin: NormalizedPoint;
      readonly snapshot: VisualAnnotationItem;
      readonly recorded: boolean;
    }
  | {
      readonly kind: "label";
      readonly id: string;
      readonly recorded: boolean;
    };

const MIN_ARROW_DISTANCE = 0.014;
const MIN_RECT_SIDE = 0.012;
const DEFAULT_BRUSH_WIDTH_RATIO = 0.024;

function safeSetPointerCapture(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // Synthetic or already-released pointer events may reject capture; drawing still works cleanly.
  }
}

function safeReleasePointerCapture(element: Element, pointerId: number): void {
  try {
    if (element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore already-released pointer capture.
  }
}

function pointFromPointerEvent(
  event: ReactPointerEvent<Element>,
  container: HTMLElement,
): NormalizedPoint {
  const rect = container.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return clampNormalizedPoint({
    x: (event.clientX - rect.left) / rect.width,
    y: (event.clientY - rect.top) / rect.height,
  });
}

function arrowHeadPoints(
  start: NormalizedPoint,
  end: NormalizedPoint,
  vbW: number,
  vbH: number,
): string | null {
  const dx = (end.x - start.x) * vbW;
  const dy = (end.y - start.y) * vbH;
  const len = Math.hypot(dx, dy);
  if (len < 3) return null;
  const angle = Math.atan2(dy, dx);
  const headLen = Math.min(len * 0.42, 34);
  const headWidth = headLen * 0.6;
  const notchLen = headLen * 0.74;
  const ex = end.x * vbW;
  const ey = end.y * vbH;
  const p1x = ex - headLen * Math.cos(angle) + (headWidth / 2) * Math.sin(angle);
  const p1y = ey - headLen * Math.sin(angle) - (headWidth / 2) * Math.cos(angle);
  const nx = ex - notchLen * Math.cos(angle);
  const ny = ey - notchLen * Math.sin(angle);
  const p2x = ex - headLen * Math.cos(angle) - (headWidth / 2) * Math.sin(angle);
  const p2y = ey - headLen * Math.sin(angle) + (headWidth / 2) * Math.cos(angle);
  return `${ex.toFixed(1)},${ey.toFixed(1)} ${p1x.toFixed(1)},${p1y.toFixed(1)} ${nx.toFixed(1)},${ny.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
}

function arrowShaftEnd(
  start: NormalizedPoint,
  end: NormalizedPoint,
  vbW: number,
  vbH: number,
): { x: number; y: number } {
  const dx = (end.x - start.x) * vbW;
  const dy = (end.y - start.y) * vbH;
  const len = Math.hypot(dx, dy);
  if (len < 3) return { x: end.x * vbW, y: end.y * vbH };
  const angle = Math.atan2(dy, dx);
  const headLen = Math.min(len * 0.42, 34);
  const notchLen = headLen * 0.74;
  return {
    x: end.x * vbW - Math.cos(angle) * (notchLen * 0.92),
    y: end.y * vbH - Math.sin(angle) * (notchLen * 0.92),
  };
}

function brushSvgPath(points: ReadonlyArray<NormalizedPoint>, vbW: number, vbH: number): string {
  if (points.length === 0) return "";
  const first = points[0]!;
  if (points.length === 1) {
    return `M ${(first.x * vbW).toFixed(1)} ${(first.y * vbH).toFixed(1)} l 0.5 0.5`;
  }
  return points
    .map(
      (pt, index) =>
        `${index === 0 ? "M" : "L"} ${(pt.x * vbW).toFixed(1)} ${(pt.y * vbH).toFixed(1)}`,
    )
    .join(" ");
}

function badgePosition(item: VisualAnnotationItem): NormalizedPoint {
  if (item.kind === "rect") return { x: item.rect.x, y: item.rect.y };
  if (item.kind === "arrow") return item.start;
  const bounds = computeItemBounds(item);
  return { x: bounds.x, y: bounds.y };
}

function moveAnnotation(
  snapshot: VisualAnnotationItem,
  dx: number,
  dy: number,
): VisualAnnotationItem {
  if (snapshot.kind === "arrow") {
    const start = clampNormalizedPoint({ x: snapshot.start.x + dx, y: snapshot.start.y + dy });
    const end = clampNormalizedPoint({ x: snapshot.end.x + dx, y: snapshot.end.y + dy });
    return {
      ...snapshot,
      start,
      end,
      ...(snapshot.labelAnchor
        ? {
            labelAnchor: clampNormalizedPoint({
              x: snapshot.labelAnchor.x + dx,
              y: snapshot.labelAnchor.y + dy,
            }),
          }
        : {}),
    };
  }
  if (snapshot.kind === "rect") {
    const rect = clampNormalizedRect({
      ...snapshot.rect,
      x: snapshot.rect.x + dx,
      y: snapshot.rect.y + dy,
    });
    return {
      ...snapshot,
      rect,
      ...(snapshot.labelAnchor
        ? {
            labelAnchor: clampNormalizedPoint({
              x: snapshot.labelAnchor.x + dx,
              y: snapshot.labelAnchor.y + dy,
            }),
          }
        : {}),
    };
  }
  return {
    ...snapshot,
    points: snapshot.points.map((pt) => clampNormalizedPoint({ x: pt.x + dx, y: pt.y + dy })),
    ...(snapshot.labelAnchor
      ? {
          labelAnchor: clampNormalizedPoint({
            x: snapshot.labelAnchor.x + dx,
            y: snapshot.labelAnchor.y + dy,
          }),
        }
      : {}),
  };
}

function labelPlacementStyle(item: VisualAnnotationItem): {
  readonly left: string;
  readonly top: string;
  readonly transform: string;
} {
  const { anchor, alignX, alignY } = resolveCalloutPlacement(item);
  return {
    left: `${(anchor.x * 100).toFixed(2)}%`,
    top: `${(anchor.y * 100).toFixed(2)}%`,
    transform: `translate(${alignX === "right" ? "-100%" : "0%"}, ${alignY === "bottom" ? "-100%" : "0%"})`,
  };
}

function InlineNoteEditor(props: {
  readonly number: number;
  readonly item: VisualAnnotationItem;
  readonly onChange: (text: string) => void;
  readonly onCommit: () => void;
  readonly onCommitAndSend: () => void;
  readonly onDelete: () => void;
}) {
  const t = useWeftMessages();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preset = VISUAL_ANNOTATION_COLORS[props.item.color];
  const placement = labelPlacementStyle(props.item);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-focuses the newly opened Pane-style callout input so the user can type immediately after drawing an arrow or box
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      props.onCommit();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      props.onCommitAndSend();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      props.onCommit();
    }
  };

  return (
    <div
      data-weft-visual-annotation-editor
      data-testid="visual-annotation-note-editor"
      style={placement}
      className="pointer-events-auto absolute z-30 w-64 max-w-[85%] rounded-xl border border-border/80 px-2.5 pt-2 pb-1.5"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex items-start gap-2">
        <span
          className="mt-0.5 inline-flex size-4.5 shrink-0 items-center justify-center rounded-full text-3xs font-bold text-white"
          style={{ backgroundColor: preset.badgeBg }}
        >
          {props.number}
        </span>
        <textarea
          ref={textareaRef}
          rows={2}
          value={props.item.note}
          placeholder={t.vaNotePlaceholder}
          aria-label={t.vaNotePlaceholder}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          className="min-h-10 w-full resize-none bg-transparent p-0 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-border/50 pt-1.5">
        <span className="text-3xs text-muted-foreground/85">{t.vaNoteHint}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t.vaDeleteAnnotation}
            onClick={props.onDelete}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
          >
            <Trash2Icon className="size-3" />
          </button>
          <button
            type="button"
            onClick={props.onCommit}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-3xs font-medium text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: preset.badgeBg }}
          >
            <CheckIcon className="size-3" />
            {t.vaNoteConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}

function AnnotationShapesSvg(props: {
  readonly items: ReadonlyArray<NumberedVisualAnnotation>;
  readonly draft: DrawingDraft | null;
  readonly draftColor: ArrowAnnotation["color"];
  readonly selectedId: string | null;
  readonly interactive: boolean;
  readonly pageAspect: number;
  readonly muted?: boolean;
  readonly onSelectAndMove: (
    event: ReactPointerEvent<SVGElement>,
    item: VisualAnnotationItem,
  ) => void;
  readonly onDragHandle: (
    event: ReactPointerEvent<SVGCircleElement>,
    id: string,
    kind: "arrow-start" | "arrow-end",
  ) => void;
  readonly onDoubleClickItem: (id: string) => void;
}) {
  const vbH = 1000;
  const vbW = Math.max(200, Math.round(vbH * props.pageAspect));
  return (
    <svg
      viewBox={`0 0 ${vbW} ${vbH}`}
      preserveAspectRatio="none"
      className={cn(
        "pointer-events-none absolute inset-0 size-full overflow-visible text-white",
        props.muted && "opacity-45",
      )}
    >
      {props.items.map(({ item }) => {
        const preset = VISUAL_ANNOTATION_COLORS[item.color];
        const isSelected = !props.muted && props.selectedId === item.id;
        const hitClass = props.interactive
          ? "pointer-events-auto cursor-move"
          : "pointer-events-none";

        if (item.kind === "brush") {
          const d = brushSvgPath(item.points, vbW, vbH);
          return (
            <g
              key={item.id}
              className={hitClass}
              onPointerDown={(event) => props.onSelectAndMove(event, item)}
              onDoubleClick={() => props.onDoubleClickItem(item.id)}
            >
              <path
                d={d}
                fill="none"
                stroke={preset.brush}
                strokeWidth={Math.max(14, item.strokeWidth * vbH)}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={props.muted ? "14 10" : undefined}
              />
              {isSelected ? (
                <path
                  d={d}
                  fill="none"
                  stroke={preset.stroke}
                  strokeWidth={2.5}
                  strokeDasharray="6 4"
                  strokeLinecap="round"
                />
              ) : null}
            </g>
          );
        }

        if (item.kind === "rect") {
          const x = item.rect.x * vbW;
          const y = item.rect.y * vbH;
          const w = Math.max(2, item.rect.width * vbW);
          const h = Math.max(2, item.rect.height * vbH);
          return (
            <g
              key={item.id}
              className={hitClass}
              onPointerDown={(event) => props.onSelectAndMove(event, item)}
              onDoubleClick={() => props.onDoubleClickItem(item.id)}
            >
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={10}
                fill={preset.fill}
                stroke="currentColor"
                strokeOpacity={0.68}
                strokeWidth={isSelected ? 6 : 4.6}
                vectorEffect="non-scaling-stroke"
              />
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={10}
                fill="none"
                stroke={preset.stroke}
                strokeWidth={isSelected ? 3 : 2.2}
                strokeDasharray={props.muted ? "6 4" : undefined}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        }

        const head = arrowHeadPoints(item.start, item.end, vbW, vbH);
        const shaftEnd = arrowShaftEnd(item.start, item.end, vbW, vbH);
        return (
          <g
            key={item.id}
            className={hitClass}
            onPointerDown={(event) => props.onSelectAndMove(event, item)}
            onDoubleClick={() => props.onDoubleClickItem(item.id)}
          >
            {/* Wider invisible hit target for easy selection */}
            {props.interactive ? (
              <line
                x1={item.start.x * vbW}
                y1={item.start.y * vbH}
                x2={item.end.x * vbW}
                y2={item.end.y * vbH}
                stroke="transparent"
                strokeWidth={18}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            <line
              x1={item.start.x * vbW}
              y1={item.start.y * vbH}
              x2={shaftEnd.x}
              y2={shaftEnd.y}
              stroke="currentColor"
              strokeOpacity={0.78}
              strokeWidth={5.2}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={item.start.x * vbW}
              y1={item.start.y * vbH}
              x2={shaftEnd.x}
              y2={shaftEnd.y}
              stroke={preset.stroke}
              strokeWidth={isSelected ? 3.4 : 2.6}
              strokeLinecap="round"
              strokeDasharray={props.muted ? "6 4" : undefined}
              vectorEffect="non-scaling-stroke"
            />
            {head ? (
              <>
                <polygon
                  points={head}
                  fill="currentColor"
                  fillOpacity={0.78}
                  stroke="currentColor"
                  strokeOpacity={0.78}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                <polygon points={head} fill={preset.stroke} />
              </>
            ) : null}
            {isSelected && props.interactive ? (
              <>
                <circle
                  cx={item.start.x * vbW}
                  cy={item.start.y * vbH}
                  r={11}
                  fill="currentColor"
                  stroke={preset.stroke}
                  strokeWidth={2.5}
                  vectorEffect="non-scaling-stroke"
                  className="pointer-events-auto cursor-grab"
                  onPointerDown={(event) => props.onDragHandle(event, item.id, "arrow-start")}
                />
                <circle
                  cx={item.end.x * vbW}
                  cy={item.end.y * vbH}
                  r={11}
                  fill="currentColor"
                  stroke={preset.stroke}
                  strokeWidth={2.5}
                  vectorEffect="non-scaling-stroke"
                  className="pointer-events-auto cursor-grab"
                  onPointerDown={(event) => props.onDragHandle(event, item.id, "arrow-end")}
                />
              </>
            ) : null}
          </g>
        );
      })}

      {/* Live drawing preview */}
      {props.draft ? (
        <g className="pointer-events-none">
          {props.draft.kind === "arrow" ? (
            (() => {
              const preset = VISUAL_ANNOTATION_COLORS[props.draftColor];
              const head = arrowHeadPoints(props.draft.start, props.draft.end, vbW, vbH);
              const shaftEnd = arrowShaftEnd(props.draft.start, props.draft.end, vbW, vbH);
              return (
                <>
                  <line
                    x1={props.draft.start.x * vbW}
                    y1={props.draft.start.y * vbH}
                    x2={shaftEnd.x}
                    y2={shaftEnd.y}
                    stroke="currentColor"
                    strokeOpacity={0.78}
                    strokeWidth={5.2}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                  <line
                    x1={props.draft.start.x * vbW}
                    y1={props.draft.start.y * vbH}
                    x2={shaftEnd.x}
                    y2={shaftEnd.y}
                    stroke={preset.stroke}
                    strokeWidth={2.6}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                  {head ? <polygon points={head} fill={preset.stroke} /> : null}
                </>
              );
            })()
          ) : props.draft.kind === "rect" ? (
            (() => {
              const preset = VISUAL_ANNOTATION_COLORS[props.draftColor];
              const rect = normalizeRectFromPoints(props.draft.start, props.draft.end);
              return (
                <rect
                  x={rect.x * vbW}
                  y={rect.y * vbH}
                  width={Math.max(2, rect.width * vbW)}
                  height={Math.max(2, rect.height * vbH)}
                  rx={10}
                  fill={preset.fill}
                  stroke={preset.stroke}
                  strokeWidth={2.2}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })()
          ) : (
            <path
              d={brushSvgPath(props.draft.points, vbW, vbH)}
              fill="none"
              stroke={VISUAL_ANNOTATION_COLORS[props.draftColor].brush}
              strokeWidth={DEFAULT_BRUSH_WIDTH_RATIO * vbH}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </g>
      ) : null}
    </svg>
  );
}

/**
 * Per-page Pane-style interactive visual annotation layer.
 * Mounts inside any positioned page container (PPTX slide, PDF page, Word page, or Image).
 */
export function VisualAnnotationPageOverlay(props: {
  readonly surface: VisualAnnotationSurfaceController | null;
  readonly pageIndex: number;
  readonly onCaptureSnapshot?: () => void;
}) {
  const { surface, pageIndex } = props;
  const t = useWeftMessages();
  const containerRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<DrawingDraft | null>(null);
  const draftRef = useRef<DrawingDraft | null>(null);
  const dragRef = useRef<DragOperation | null>(null);

  const updateDraft = (next: DrawingDraft | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  if (!surface) return null;

  const { state } = surface;
  const pageItems = surface.numberedItems.filter((entry) => entry.item.pageIndex === pageIndex);
  const lastSentItems = state.showLastSent
    ? surface.numberedLastSent.filter((entry) => entry.item.pageIndex === pageIndex)
    : [];

  if (!state.active && pageItems.length === 0 && lastSentItems.length === 0) {
    return null;
  }

  const drawingEnabled = state.active && state.tool !== "select";

  const handleSurfacePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const liveState = readDocumentAnnotationState(surface.docKey);
    if (!liveState.active || event.button !== 0) return;
    const container = containerRef.current;
    if (!container) return;

    // Clicking empty canvas closes inline note editing first.
    if (liveState.editingId !== null) {
      surface.editItem(null);
      if (liveState.tool === "select") {
        surface.selectItem(null);
        return;
      }
    }

    if (liveState.tool === "select") {
      surface.selectItem(null);
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    safeSetPointerCapture(event.currentTarget, event.pointerId);
    props.onCaptureSnapshot?.();

    const point = pointFromPointerEvent(event, container);
    if (liveState.tool === "arrow") {
      updateDraft({ kind: "arrow", start: point, end: point });
    } else if (liveState.tool === "rect") {
      updateDraft({ kind: "rect", start: point, end: point });
    } else {
      updateDraft({ kind: "brush", points: [point] });
    }
  };

  const handleSurfacePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!container) return;

    const drag = dragRef.current;
    if (drag) {
      event.preventDefault();
      event.stopPropagation();
      const point = pointFromPointerEvent(event, container);
      if (!drag.recorded) {
        surface.snapshotHistory();
        dragRef.current = { ...drag, recorded: true };
      }
      if (drag.kind === "arrow-start") {
        surface.updateItem(drag.id, (item) =>
          item.kind === "arrow" ? { ...item, start: point } : item,
        );
      } else if (drag.kind === "arrow-end") {
        surface.updateItem(drag.id, (item) =>
          item.kind === "arrow" ? { ...item, end: point } : item,
        );
      } else if (drag.kind === "label") {
        surface.updateItem(drag.id, (item) => ({ ...item, labelAnchor: point }));
      } else {
        const dx = point.x - drag.origin.x;
        const dy = point.y - drag.origin.y;
        surface.updateItem(drag.id, () => moveAnnotation(drag.snapshot, dx, dy));
      }
      return;
    }

    const activeDraft = draftRef.current;
    if (!activeDraft) return;
    event.preventDefault();
    const point = pointFromPointerEvent(event, container);
    if (activeDraft.kind === "arrow" || activeDraft.kind === "rect") {
      updateDraft({ ...activeDraft, end: point });
    } else {
      updateDraft({ ...activeDraft, points: [...activeDraft.points, point] });
    }
  };

  const handleSurfacePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      dragRef.current = null;
      safeReleasePointerCapture(event.currentTarget, event.pointerId);
      return;
    }

    const currentDraft = draftRef.current;
    if (!currentDraft) return;
    safeReleasePointerCapture(event.currentTarget, event.pointerId);

    const createdAt = new Date().toISOString();
    const id = `va-${randomUUID()}`;
    updateDraft(null);

    if (currentDraft.kind === "arrow") {
      const dist = Math.hypot(
        currentDraft.end.x - currentDraft.start.x,
        currentDraft.end.y - currentDraft.start.y,
      );
      if (dist < MIN_ARROW_DISTANCE) return;
      const item: ArrowAnnotation = {
        id,
        pageIndex,
        kind: "arrow",
        color: state.color,
        start: currentDraft.start,
        end: currentDraft.end,
        note: "",
        createdAt,
      };
      surface.addItem(item, true);
      return;
    }

    if (currentDraft.kind === "rect") {
      const rect = normalizeRectFromPoints(currentDraft.start, currentDraft.end);
      if (rect.width < MIN_RECT_SIDE && rect.height < MIN_RECT_SIDE) return;
      const item: RectAnnotation = {
        id,
        pageIndex,
        kind: "rect",
        color: state.color,
        rect,
        note: "",
        createdAt,
      };
      surface.addItem(item, true);
      return;
    }

    const simplified = simplifyBrushPoints(currentDraft.points);
    if (simplified.length === 0) return;
    const item: BrushAnnotation = {
      id,
      pageIndex,
      kind: "brush",
      color: state.color,
      points: simplified,
      strokeWidth: DEFAULT_BRUSH_WIDTH_RATIO,
      note: "",
      createdAt,
    };
    surface.addItem(item, true);
  };

  const handleSelectAndMove = (
    event: ReactPointerEvent<SVGElement>,
    item: VisualAnnotationItem,
  ) => {
    if (!state.active || state.tool !== "select" || event.button !== 0) return;
    const container = containerRef.current;
    if (!container) return;
    event.preventDefault();
    event.stopPropagation();
    surface.selectItem(item.id);
    surface.editItem(null);
    dragRef.current = {
      kind: "move",
      id: item.id,
      origin: pointFromPointerEvent(event, container),
      snapshot: item,
      recorded: false,
    };
    safeSetPointerCapture(container, event.pointerId);
  };

  const handleDragArrowHandle = (
    event: ReactPointerEvent<SVGCircleElement>,
    id: string,
    kind: "arrow-start" | "arrow-end",
  ) => {
    const container = containerRef.current;
    if (!container || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = { kind, id, recorded: false };
    safeSetPointerCapture(container, event.pointerId);
  };

  const handleDragNotePill = (event: ReactPointerEvent<HTMLDivElement>, id: string) => {
    if (!state.active || event.button !== 0) return;
    const container = containerRef.current;
    if (!container) return;
    event.stopPropagation();
    surface.selectItem(id);
    dragRef.current = { kind: "label", id, recorded: false };
    safeSetPointerCapture(container, event.pointerId);
  };

  return (
    <div
      ref={containerRef}
      data-weft-visual-annotation-overlay
      data-page-index={pageIndex}
      data-active={state.active ? "true" : "false"}
      className={cn(
        "absolute inset-0 z-20 select-none",
        state.active ? "pointer-events-auto" : "pointer-events-none",
        drawingEnabled ? "cursor-crosshair" : state.active ? "cursor-default" : "",
      )}
      style={state.active ? { touchAction: "none" } : undefined}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={handleSurfacePointerMove}
      onPointerUp={handleSurfacePointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
        updateDraft(null);
      }}
    >
      {/* Previous round comparison ghost layer */}
      {lastSentItems.length > 0 ? (
        <AnnotationShapesSvg
          items={lastSentItems}
          draft={null}
          draftColor={state.color}
          selectedId={null}
          interactive={false}
          pageAspect={surface.getPageAspect(pageIndex)}
          muted
          onSelectAndMove={() => undefined}
          onDragHandle={() => undefined}
          onDoubleClickItem={() => undefined}
        />
      ) : null}

      {/* Active annotations SVG layer */}
      <AnnotationShapesSvg
        items={pageItems}
        draft={draft}
        draftColor={state.color}
        selectedId={state.selectedId}
        interactive={state.active && state.tool === "select"}
        pageAspect={surface.getPageAspect(pageIndex)}
        onSelectAndMove={handleSelectAndMove}
        onDragHandle={handleDragArrowHandle}
        onDoubleClickItem={(id) => {
          if (state.active) surface.editItem(id);
        }}
      />

      {/* Single-badge rule: standalone badge only when no note pill or inline editor is shown */}
      {pageItems.map(({ number, item }) => {
        const preset = VISUAL_ANNOTATION_COLORS[item.color];
        const badgePos = badgePosition(item);
        const isSelected = state.selectedId === item.id;
        const isEditing = state.editingId === item.id;
        const noteText = item.note.trim();
        const showStandaloneBadge = !isEditing && !noteText;
        const placement = labelPlacementStyle(item);

        return (
          <div key={item.id} className="pointer-events-none absolute inset-0">
            {/* Standalone numbered marker badge (only for pure shapes without a note pill) */}
            {showStandaloneBadge ? (
              <button
                type="button"
                data-testid={`visual-annotation-badge-${number}`}
                aria-label={`#${number}`}
                style={{
                  left: `${(badgePos.x * 100).toFixed(2)}%`,
                  top: `${(badgePos.y * 100).toFixed(2)}%`,
                  backgroundColor: preset.badgeBg,
                }}
                onPointerDown={(event) => {
                  if (!state.active) return;
                  event.stopPropagation();
                  surface.selectItem(item.id);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if (!state.active) surface.setActive(true);
                  surface.editItem(item.id);
                }}
                className={cn(
                  "pointer-events-auto absolute z-20 inline-flex size-5 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-2 border-white text-3xs font-bold text-white shadow-sm transition-transform hover:scale-110",
                  isSelected && "ring-2 ring-white/90 ring-offset-1 ring-offset-black/25",
                )}
              >
                {number}
              </button>
            ) : null}

            {/* Quick delete button when selected and no note pill is shown */}
            {state.active && isSelected && showStandaloneBadge ? (
              <button
                type="button"
                aria-label={t.vaDeleteAnnotation}
                style={{
                  left: `calc(${(badgePos.x * 100).toFixed(2)}% + 14px)`,
                  top: `${(badgePos.y * 100).toFixed(2)}%`,
                }}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  surface.deleteItem(item.id);
                }}
                className="pointer-events-auto absolute z-30 inline-flex size-4.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-foreground/85 text-background shadow hover:bg-destructive hover:text-white"
              >
                <XIcon className="size-2.5" />
              </button>
            ) : null}

            {/* Pane-style note callout pill (carries the single numbered badge) */}
            {!isEditing && noteText ? (
              <div
                data-weft-visual-annotation-pill
                data-testid={`visual-annotation-pill-${number}`}
                style={placement}
                onPointerDown={(event) => handleDragNotePill(event, item.id)}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if (!state.active) surface.setActive(true);
                  surface.editItem(item.id);
                }}
                className={cn(
                  "pointer-events-auto absolute z-20 flex max-w-[65%] items-start gap-1.5 rounded-xl border border-border/80 px-2.5 py-1.5 text-2xs font-medium leading-snug",
                  state.active ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                  isSelected && "border-foreground/30 ring-2 ring-foreground/10",
                )}
              >
                <span
                  className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs font-bold text-white"
                  style={{ backgroundColor: preset.badgeBg }}
                >
                  {number}
                </span>
                <span className="max-w-52 whitespace-pre-wrap break-words text-foreground">
                  {noteText}
                </span>
                {state.active && isSelected ? (
                  <button
                    type="button"
                    aria-label={t.vaDeleteAnnotation}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      surface.deleteItem(item.id);
                    }}
                    className="ml-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  >
                    <XIcon className="size-3" />
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Inline note editor popover */}
            {isEditing ? (
              <InlineNoteEditor
                number={number}
                item={item}
                onChange={(note) =>
                  surface.updateItem(item.id, (current) => ({ ...current, note }))
                }
                onCommit={() => surface.editItem(null)}
                onCommitAndSend={() => {
                  surface.editItem(null);
                  void surface.sendToModel();
                }}
                onDelete={() => surface.deleteItem(item.id)}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
