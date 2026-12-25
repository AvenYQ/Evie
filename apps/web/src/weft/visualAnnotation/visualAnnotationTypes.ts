/* oxlint-disable t3code/no-untranslated-copy -- Provider-facing English prompt instructions and slide/page descriptors for the LLM, never rendered as UI copy. */
import type {
  PreviewAnnotationPayload,
  PreviewAnnotationRect,
  PreviewAnnotationRegionTarget,
  PreviewAnnotationStrokeTarget,
} from "@t3tools/contracts/ipc";

export type VisualAnnotationTool = "select" | "arrow" | "rect" | "brush";

export type VisualAnnotationColorId = "red" | "amber" | "blue" | "green";

export interface VisualAnnotationColorPreset {
  readonly id: VisualAnnotationColorId;
  readonly stroke: string;
  readonly fill: string;
  readonly brush: string;
  readonly badgeBg: string;
  readonly labelBorder: string;
}

export const VISUAL_ANNOTATION_COLORS: Readonly<
  Record<VisualAnnotationColorId, VisualAnnotationColorPreset>
> = {
  red: {
    id: "red",
    stroke: "#E11D48",
    fill: "rgba(225, 29, 72, 0.06)",
    brush: "rgba(225, 29, 72, 0.30)",
    badgeBg: "#E11D48",
    labelBorder: "rgba(15, 23, 42, 0.14)",
  },
  amber: {
    id: "amber",
    stroke: "#D97706",
    fill: "rgba(217, 119, 6, 0.07)",
    brush: "rgba(245, 158, 11, 0.34)",
    badgeBg: "#D97706",
    labelBorder: "rgba(15, 23, 42, 0.14)",
  },
  blue: {
    id: "blue",
    stroke: "#2563EB",
    fill: "rgba(37, 99, 235, 0.06)",
    brush: "rgba(37, 99, 235, 0.28)",
    badgeBg: "#2563EB",
    labelBorder: "rgba(15, 23, 42, 0.14)",
  },
  green: {
    id: "green",
    stroke: "#059669",
    fill: "rgba(5, 150, 105, 0.06)",
    brush: "rgba(16, 185, 129, 0.30)",
    badgeBg: "#059669",
    labelBorder: "rgba(15, 23, 42, 0.14)",
  },
};

export const VISUAL_ANNOTATION_COLOR_ORDER: ReadonlyArray<VisualAnnotationColorId> = [
  "red",
  "amber",
  "blue",
  "green",
];

/** Coordinates normalized to the page's [0..1] width and height so resizing/zooming never drifts. */
export interface NormalizedPoint {
  readonly x: number;
  readonly y: number;
}

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface VisualAnnotationBase {
  readonly id: string;
  readonly pageIndex: number;
  readonly color: VisualAnnotationColorId;
  readonly note: string;
  /** Optional user-dragged position for the floating note pill in normalized page coordinates. */
  readonly labelAnchor?: NormalizedPoint | null;
  readonly createdAt: string;
}

export interface ArrowAnnotation extends VisualAnnotationBase {
  readonly kind: "arrow";
  /** Tail (where the user starts dragging and where the note anchors). */
  readonly start: NormalizedPoint;
  /** Tip (where the arrowhead points to). */
  readonly end: NormalizedPoint;
}

export interface RectAnnotation extends VisualAnnotationBase {
  readonly kind: "rect";
  readonly rect: NormalizedRect;
}

export interface BrushAnnotation extends VisualAnnotationBase {
  readonly kind: "brush";
  readonly points: ReadonlyArray<NormalizedPoint>;
  /** Stroke thickness as a fraction of the page's shorter edge (e.g. 0.024). */
  readonly strokeWidth: number;
}

export type VisualAnnotationItem = ArrowAnnotation | RectAnnotation | BrushAnnotation;

export interface NumberedVisualAnnotation {
  readonly number: number;
  readonly item: VisualAnnotationItem;
}

export type VisualDocumentKind = "pptx" | "pdf" | "image" | "docx";

export interface VisualPageMetrics {
  readonly pageIndex: number;
  /** Layout width in CSS pixels (or natural pixels for images). */
  readonly widthPx: number;
  /** Layout height in CSS pixels (or natural pixels for images). */
  readonly heightPx: number;
  readonly physicalUnit: "in" | "pt" | "px";
  readonly physicalWidth: number;
  readonly physicalHeight: number;
}

export const OFFICE_CSS_PX_PER_INCH = 96;

export function officePageMetrics(
  pageIndex: number,
  widthCssPx: number,
  heightCssPx: number,
): VisualPageMetrics {
  const safeW = Math.max(1, widthCssPx);
  const safeH = Math.max(1, heightCssPx);
  return {
    pageIndex,
    widthPx: safeW,
    heightPx: safeH,
    physicalUnit: "in",
    physicalWidth: safeW / OFFICE_CSS_PX_PER_INCH,
    physicalHeight: safeH / OFFICE_CSS_PX_PER_INCH,
  };
}

export function pdfPageMetrics(
  pageIndex: number,
  widthPt: number,
  heightPt: number,
): VisualPageMetrics {
  const safeW = Math.max(1, widthPt);
  const safeH = Math.max(1, heightPt);
  return {
    pageIndex,
    widthPx: safeW,
    heightPx: safeH,
    physicalUnit: "pt",
    physicalWidth: safeW,
    physicalHeight: safeH,
  };
}

export function imagePageMetrics(naturalWidth: number, naturalHeight: number): VisualPageMetrics {
  const safeW = Math.max(1, naturalWidth);
  const safeH = Math.max(1, naturalHeight);
  return {
    pageIndex: 0,
    widthPx: safeW,
    heightPx: safeH,
    physicalUnit: "px",
    physicalWidth: safeW,
    physicalHeight: safeH,
  };
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function clampNormalizedPoint(point: NormalizedPoint): NormalizedPoint {
  return { x: clamp01(point.x), y: clamp01(point.y) };
}

export function normalizeRectFromPoints(a: NormalizedPoint, b: NormalizedPoint): NormalizedRect {
  const x1 = clamp01(Math.min(a.x, b.x));
  const y1 = clamp01(Math.min(a.y, b.y));
  const x2 = clamp01(Math.max(a.x, b.x));
  const y2 = clamp01(Math.max(a.y, b.y));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export function clampNormalizedRect(rect: NormalizedRect): NormalizedRect {
  const width = clamp01(rect.width);
  const height = clamp01(rect.height);
  const x = Math.min(1 - width, Math.max(0, Number.isFinite(rect.x) ? rect.x : 0));
  const y = Math.min(1 - height, Math.max(0, Number.isFinite(rect.y) ? rect.y : 0));
  return { x, y, width, height };
}

/** Filters dense pointer move samples while preserving shape fidelity. */
export function simplifyBrushPoints(
  points: ReadonlyArray<NormalizedPoint>,
  minDistance = 0.004,
): ReadonlyArray<NormalizedPoint> {
  if (points.length <= 2) return points.map(clampNormalizedPoint);
  const minDistSq = minDistance * minDistance;
  const result: NormalizedPoint[] = [clampNormalizedPoint(points[0]!)];
  for (let index = 1; index < points.length - 1; index += 1) {
    const candidate = clampNormalizedPoint(points[index]!);
    const previous = result[result.length - 1]!;
    const dx = candidate.x - previous.x;
    const dy = candidate.y - previous.y;
    if (dx * dx + dy * dy >= minDistSq) {
      result.push(candidate);
    }
  }
  const last = clampNormalizedPoint(points[points.length - 1]!);
  const prev = result[result.length - 1]!;
  if (last.x !== prev.x || last.y !== prev.y) {
    result.push(last);
  }
  return result;
}

export function computeItemBounds(item: VisualAnnotationItem): NormalizedRect {
  if (item.kind === "rect") return clampNormalizedRect(item.rect);
  if (item.kind === "arrow") return normalizeRectFromPoints(item.start, item.end);
  if (item.points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const point of item.points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  const pad = Math.min(0.03, item.strokeWidth * 0.6);
  return normalizeRectFromPoints(
    { x: minX - pad, y: minY - pad },
    { x: maxX + pad, y: maxY + pad },
  );
}

export interface VisualCalloutPlacement {
  readonly anchor: NormalizedPoint;
  readonly alignX: "left" | "right";
  readonly alignY: "top" | "bottom";
}

/**
 * Single source of truth for Pane-style callout pill placement across both live DOM overlay
 * and offscreen high-res PNG export, so what the user sees matches what the model receives 1:1.
 */
export function resolveCalloutPlacement(item: VisualAnnotationItem): VisualCalloutPlacement {
  if (item.labelAnchor) {
    const anchor = clampNormalizedPoint(item.labelAnchor);
    return {
      anchor,
      alignX: anchor.x > 0.65 ? "right" : "left",
      alignY: anchor.y > 0.84 ? "bottom" : "top",
    };
  }
  if (item.kind === "arrow") {
    const dx = item.start.x - item.end.x;
    const dy = item.start.y - item.end.y;
    const len = Math.hypot(dx, dy) || 1;
    // Tuck tightly behind the arrow tail so the callout and arrow read as one connected object.
    const offset = 0.01;
    const anchor = clampNormalizedPoint({
      x: item.start.x + (dx / len) * offset,
      y: item.start.y + (dy / len) * offset,
    });
    const pointsRight = item.end.x >= item.start.x;
    const alignX: "left" | "right" =
      pointsRight && anchor.x > 0.28
        ? "right"
        : !pointsRight && anchor.x < 0.72
          ? "left"
          : anchor.x > 0.62
            ? "right"
            : "left";
    const pointsUp = item.end.y < item.start.y - 0.04;
    const pointsDown = item.end.y > item.start.y + 0.04;
    const alignY: "top" | "bottom" = pointsUp
      ? "top"
      : pointsDown
        ? "bottom"
        : anchor.y > 0.8
          ? "bottom"
          : "top";
    return { anchor, alignX, alignY };
  }

  const bounds = computeItemBounds(item);
  // Dock tightly outside the top or bottom edge — never covering box content or highlighted text.
  const placeAbove = bounds.y + bounds.height > 0.84 && bounds.y > 0.14;
  const dockRight = bounds.x > 0.72;
  const anchor = clampNormalizedPoint({
    x: dockRight ? bounds.x + bounds.width : bounds.x,
    y: placeAbove
      ? Math.max(0.015, bounds.y - 0.014)
      : Math.min(0.98, bounds.y + bounds.height + 0.014),
  });
  return {
    anchor,
    alignX: dockRight ? "right" : "left",
    alignY: placeAbove ? "bottom" : "top",
  };
}

/**
 * Computes the default normalized anchor point for an annotation's Pane-style note pill.
 * Keeps the pill adjacent to the arrow tail / box edge while staying inside the canvas.
 */
export function resolveLabelAnchor(item: VisualAnnotationItem): NormalizedPoint {
  return resolveCalloutPlacement(item).anchor;
}

/** Stable global 1-based numbering sorted by page ascending, preserving creation order per page. */
export function numberAnnotations(
  items: ReadonlyArray<VisualAnnotationItem>,
): ReadonlyArray<NumberedVisualAnnotation> {
  const indexed = items.map((item, order) => ({ item, order }));
  indexed.sort((a, b) => a.item.pageIndex - b.item.pageIndex || a.order - b.order);
  return indexed.map(({ item }, index) => ({ number: index + 1, item }));
}

export function groupNumberedByPage(
  numbered: ReadonlyArray<NumberedVisualAnnotation>,
): ReadonlyMap<number, ReadonlyArray<NumberedVisualAnnotation>> {
  const grouped = new Map<number, Array<NumberedVisualAnnotation>>();
  for (const entry of numbered) {
    const bucket = grouped.get(entry.item.pageIndex);
    if (bucket) bucket.push(entry);
    else grouped.set(entry.item.pageIndex, [entry]);
  }
  return grouped;
}

function fmtPct(value: number): string {
  return `${(clamp01(value) * 100).toFixed(1)}%`;
}

function fmtPhysical(value: number, unit: VisualPageMetrics["physicalUnit"]): string {
  if (unit === "in") return `${value.toFixed(2)}"`;
  if (unit === "pt") return `${Math.round(value)}pt`;
  return `${Math.round(value)}px`;
}

export function formatPhysicalDimensions(metrics: VisualPageMetrics): string {
  return `${fmtPhysical(metrics.physicalWidth, metrics.physicalUnit)} × ${fmtPhysical(metrics.physicalHeight, metrics.physicalUnit)}`;
}

export function formatPhysicalPoint(point: NormalizedPoint, metrics: VisualPageMetrics): string {
  const px = clamp01(point.x) * metrics.physicalWidth;
  const py = clamp01(point.y) * metrics.physicalHeight;
  return `(${fmtPhysical(px, metrics.physicalUnit)}, ${fmtPhysical(py, metrics.physicalUnit)})`;
}

export function formatPhysicalRect(rect: NormalizedRect, metrics: VisualPageMetrics): string {
  const x = clamp01(rect.x) * metrics.physicalWidth;
  const y = clamp01(rect.y) * metrics.physicalHeight;
  const w = clamp01(rect.width) * metrics.physicalWidth;
  const h = clamp01(rect.height) * metrics.physicalHeight;
  return `x=${fmtPhysical(x, metrics.physicalUnit)}, y=${fmtPhysical(y, metrics.physicalUnit)}, w=${fmtPhysical(w, metrics.physicalUnit)}, h=${fmtPhysical(h, metrics.physicalUnit)}`;
}

function pageHeadingLabel(
  documentKind: VisualDocumentKind,
  pageIndex: number,
  totalPages: number,
): string {
  if (documentKind === "image") return "Image";
  const noun = documentKind === "pptx" ? "Slide" : "Page";
  return totalPages > 0 ? `${noun} ${pageIndex + 1} of ${totalPages}` : `${noun} ${pageIndex + 1}`;
}

export function pageFileUrl(
  filePath: string,
  documentKind: VisualDocumentKind,
  pageIndex: number,
): string {
  const normalized = filePath.startsWith("file://")
    ? filePath
    : `file://${filePath.startsWith("/") ? "" : "/"}${filePath}`;
  if (documentKind === "image") return normalized;
  const fragment = documentKind === "pptx" ? `slide=${pageIndex + 1}` : `page=${pageIndex + 1}`;
  return `${normalized}#${fragment}`;
}

/**
 * Builds the concise, structured comment carried inside `PreviewAnnotationPayload.comment`
 * for the LLM. The user never sees this text dumped into their composer input box.
 */
export function buildPageAnnotationComment(input: {
  readonly filePath: string;
  readonly displayName: string;
  readonly documentKind: VisualDocumentKind;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly metrics: VisualPageMetrics;
  readonly numberedItems: ReadonlyArray<NumberedVisualAnnotation>;
  readonly extractedTextById?: ReadonlyMap<string, string>;
}): string {
  const heading = pageHeadingLabel(input.documentKind, input.pageIndex, input.totalPages);
  const dims = formatPhysicalDimensions(input.metrics);
  const lines: string[] = [
    `[Visual Annotations on ${input.displayName} - ${heading} (${dims})]`,
    `File: ${input.filePath}`,
    "Inspect the attached annotated image and apply each numbered visual edit below:",
  ];

  for (const { number, item } of input.numberedItems) {
    const note = item.note.trim();
    const hitText = input.extractedTextById?.get(item.id)?.trim();
    if (item.kind === "arrow") {
      const tipPos = formatPhysicalPoint(item.end, input.metrics);
      const tailPos = formatPhysicalPoint(item.start, input.metrics);
      const pct = `tail (${fmtPct(item.start.x)}, ${fmtPct(item.start.y)}) -> tip (${fmtPct(item.end.x)}, ${fmtPct(item.end.y)})`;
      lines.push(
        `#${number} [Arrow] points to ${tipPos} (from ${tailPos}; ${pct})${note ? `: ${note}` : " (see marked location in image)"}`,
      );
    } else if (item.kind === "rect") {
      const box = formatPhysicalRect(item.rect, input.metrics);
      const pct = `${fmtPct(item.rect.x)}, ${fmtPct(item.rect.y)}, w=${fmtPct(item.rect.width)}, h=${fmtPct(item.rect.height)}`;
      lines.push(
        `#${number} [Box] region (${box}; ${pct})${note ? `: ${note}` : " (see marked region in image)"}`,
      );
    } else {
      const bounds = computeItemBounds(item);
      const box = formatPhysicalRect(bounds, input.metrics);
      const pct = `${fmtPct(bounds.x)}, ${fmtPct(bounds.y)}, w=${fmtPct(bounds.width)}, h=${fmtPct(bounds.height)}`;
      lines.push(
        `#${number} [Brush] highlighted area (${box}; ${pct})${note ? `: ${note}` : " (see brushed area in image)"}`,
      );
    }
    if (hitText) {
      const clipped = hitText.length > 200 ? `${hitText.slice(0, 199)}…` : hitText;
      lines.push(`   nearby text: "${clipped}"`);
    }
  }

  return lines.join("\n");
}

function toPixelRect(rect: NormalizedRect, width: number, height: number): PreviewAnnotationRect {
  return {
    x: Math.round(clamp01(rect.x) * width),
    y: Math.round(clamp01(rect.y) * height),
    width: Math.max(1, Math.round(clamp01(rect.width) * width)),
    height: Math.max(1, Math.round(clamp01(rect.height) * height)),
  };
}

/** Converts one annotated page + composite screenshot into Evie's native `PreviewAnnotationPayload`. */
export function buildPagePreviewAnnotationPayload(input: {
  readonly id: string;
  readonly filePath: string;
  readonly displayName: string;
  readonly documentKind: VisualDocumentKind;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly metrics: VisualPageMetrics;
  readonly numberedItems: ReadonlyArray<NumberedVisualAnnotation>;
  readonly extractedTextById?: ReadonlyMap<string, string>;
  readonly screenshot: {
    readonly dataUrl: string;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly createdAt: string;
}): PreviewAnnotationPayload {
  const width = input.screenshot?.width ?? Math.round(input.metrics.widthPx);
  const height = input.screenshot?.height ?? Math.round(input.metrics.heightPx);
  const regions: PreviewAnnotationRegionTarget[] = [];
  const strokes: PreviewAnnotationStrokeTarget[] = [];

  for (const { item } of input.numberedItems) {
    const color = VISUAL_ANNOTATION_COLORS[item.color].stroke;
    if (item.kind === "rect") {
      regions.push({
        id: item.id,
        rect: toPixelRect(item.rect, width, height),
      });
    } else if (item.kind === "arrow") {
      const bounds = computeItemBounds(item);
      strokes.push({
        id: item.id,
        color,
        width: 3,
        points: [
          { x: Math.round(item.start.x * width), y: Math.round(item.start.y * height) },
          { x: Math.round(item.end.x * width), y: Math.round(item.end.y * height) },
        ],
        bounds: toPixelRect(bounds, width, height),
      });
    } else {
      const bounds = computeItemBounds(item);
      strokes.push({
        id: item.id,
        color,
        width: Math.max(4, Math.round(item.strokeWidth * Math.min(width, height))),
        points: item.points.map((point) => ({
          x: Math.round(point.x * width),
          y: Math.round(point.y * height),
        })),
        bounds: toPixelRect(bounds, width, height),
      });
    }
  }

  const heading = pageHeadingLabel(input.documentKind, input.pageIndex, input.totalPages);
  const count = input.numberedItems.length;
  const pageTitle =
    input.documentKind === "image"
      ? `${input.displayName} (${count})`
      : `${input.displayName} · ${heading} (${count})`;

  return {
    id: input.id,
    pageUrl: pageFileUrl(input.filePath, input.documentKind, input.pageIndex),
    pageTitle,
    comment: buildPageAnnotationComment({
      filePath: input.filePath,
      displayName: input.displayName,
      documentKind: input.documentKind,
      pageIndex: input.pageIndex,
      totalPages: input.totalPages,
      metrics: input.metrics,
      numberedItems: input.numberedItems,
      ...(input.extractedTextById ? { extractedTextById: input.extractedTextById } : {}),
    }),
    elements: [],
    regions,
    strokes,
    styleChanges: [],
    screenshot: input.screenshot
      ? {
          dataUrl: input.screenshot.dataUrl,
          width: input.screenshot.width,
          height: input.screenshot.height,
          cropRect: { x: 0, y: 0, width: input.screenshot.width, height: input.screenshot.height },
        }
      : null,
    createdAt: input.createdAt,
  };
}
