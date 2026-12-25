import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import type { ComposerImageAttachment } from "~/composerDraftStore";
import { randomUUID } from "~/lib/utils";
import {
  buildPagePreviewAnnotationPayload,
  computeItemBounds,
  groupNumberedByPage,
  numberAnnotations,
  resolveCalloutPlacement,
  VISUAL_ANNOTATION_COLORS,
  type NumberedVisualAnnotation,
  type VisualAnnotationItem,
  type VisualDocumentKind,
  type VisualPageMetrics,
} from "./visualAnnotationTypes";

export interface ExportedVisualAnnotationPage {
  readonly pageIndex: number;
  readonly annotation: PreviewAnnotationPayload;
  readonly image: ComposerImageAttachment | null;
}

export interface ExportVisualAnnotationBatchResult {
  readonly items: ReadonlyArray<ExportedVisualAnnotationPage>;
  readonly totalAnnotatedPages: number;
  readonly truncatedPages: number;
  readonly annotationCount: number;
}

const MAX_COMPOSITE_SIDE_PX = 2048;
const CALLOUT_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif';

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function wrapCalloutText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 5,
): string[] {
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    if (paragraph.trim() === "") {
      if (lines.length < maxLines) lines.push("");
      continue;
    }
    let current = "";
    for (const char of Array.from(paragraph)) {
      const candidate = current + char;
      if (current.length > 0 && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = char;
        if (lines.length >= maxLines) break;
      } else {
        current = candidate;
      }
    }
    if (lines.length < maxLines && current.length > 0) {
      lines.push(current);
    }
    if (lines.length >= maxLines) break;
  }

  if (lines.length === maxLines) {
    const last = lines[maxLines - 1] ?? "";
    const rawJoined = paragraphs.join("\n");
    if (lines.join("").length < rawJoined.replace(/\n/g, "").length && last.length > 1) {
      lines[maxLines - 1] = `${last.slice(0, -1)}…`;
    }
  }
  return lines;
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  number: number,
  bgColor: string,
): void {
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = Math.max(3, radius * 0.45);
  ctx.shadowOffsetY = Math.max(1, radius * 0.12);
  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = Math.max(1.5, radius * 0.16);
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = `700 ${Math.round(radius * 1.15)}px ${CALLOUT_FONT_FAMILY}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(number), x, y + 0.5);
  ctx.restore();
}

/**
 * Renders Pane-style visual annotations (brush highlights, boxes, crisp arrows with white halo,
 * numbered badges, and readable callout note cards clamped inside bounds) onto a 2D canvas.
 */
export function drawVisualAnnotationsOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  numberedItems: ReadonlyArray<NumberedVisualAnnotation>,
): void {
  if (width <= 0 || height <= 0 || numberedItems.length === 0) return;

  const minSide = Math.min(width, height);
  const scale = Math.max(0.75, minSide / 720);
  const badgeRadius = Math.max(11, Math.round(13 * scale));
  const strokeUnit = Math.max(2.5, 3.2 * scale);

  // Layer 1: translucent brush strokes (ChatGPT image-edit highlighter feel).
  for (const { item } of numberedItems) {
    if (item.kind !== "brush" || item.points.length === 0) continue;
    const preset = VISUAL_ANNOTATION_COLORS[item.color];
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = preset.brush;
    ctx.lineWidth = Math.max(8, item.strokeWidth * minSide);
    ctx.beginPath();
    const first = item.points[0]!;
    ctx.moveTo(first.x * width, first.y * height);
    if (item.points.length === 1) {
      ctx.lineTo(first.x * width + 0.5, first.y * height + 0.5);
    } else {
      for (let i = 1; i < item.points.length; i += 1) {
        const pt = item.points[i]!;
        ctx.lineTo(pt.x * width, pt.y * height);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // Layer 2: rounded rectangles with refined subtle tint & crisp contrast halo.
  for (const { item } of numberedItems) {
    if (item.kind !== "rect") continue;
    const preset = VISUAL_ANNOTATION_COLORS[item.color];
    const rx = item.rect.x * width;
    const ry = item.rect.y * height;
    const rw = Math.max(4, item.rect.width * width);
    const rh = Math.max(4, item.rect.height * height);
    const cornerRadius = Math.max(5, 8 * scale);

    ctx.save();
    drawRoundedRectPath(ctx, rx, ry, rw, rh, cornerRadius);
    ctx.fillStyle = preset.fill;
    ctx.fill();

    // Subtle white halo ensures visibility over dark slides without looking chalky.
    ctx.strokeStyle = "rgba(255, 255, 255, 0.65)";
    ctx.lineWidth = strokeUnit + 1.8;
    ctx.stroke();

    ctx.strokeStyle = preset.stroke;
    ctx.lineWidth = Math.max(2, strokeUnit * 0.9);
    ctx.stroke();
    ctx.restore();
  }

  // Layer 3: sleek Pane-style dart arrows with subtle contrast halo.
  for (const { item } of numberedItems) {
    if (item.kind !== "arrow") continue;
    const preset = VISUAL_ANNOTATION_COLORS[item.color];
    const sx = item.start.x * width;
    const sy = item.start.y * height;
    const ex = item.end.x * width;
    const ey = item.end.y * height;
    const dx = ex - sx;
    const dy = ey - sy;
    const len = Math.hypot(dx, dy);
    if (len < 2) continue;

    const angle = Math.atan2(dy, dx);
    const headLen = Math.min(len * 0.42, Math.max(15, 19 * scale));
    const headWidth = headLen * 0.6;
    const notchLen = headLen * 0.74;
    const shaftEndX = ex - Math.cos(angle) * (notchLen * 0.92);
    const shaftEndY = ey - Math.sin(angle) * (notchLen * 0.92);
    const notchX = ex - Math.cos(angle) * notchLen;
    const notchY = ey - Math.sin(angle) * notchLen;

    const drawArrowGeometry = (outline: boolean) => {
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.lineCap = "round";
      ctx.lineWidth = outline ? strokeUnit * 1.05 + 2.2 : strokeUnit * 1.05;
      ctx.strokeStyle = outline ? "rgba(255, 255, 255, 0.78)" : preset.stroke;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(
        ex - headLen * Math.cos(angle) + (headWidth / 2) * Math.sin(angle),
        ey - headLen * Math.sin(angle) - (headWidth / 2) * Math.cos(angle),
      );
      ctx.lineTo(notchX, notchY);
      ctx.lineTo(
        ex - headLen * Math.cos(angle) - (headWidth / 2) * Math.sin(angle),
        ey - headLen * Math.sin(angle) + (headWidth / 2) * Math.cos(angle),
      );
      ctx.closePath();
      if (outline) {
        ctx.lineJoin = "round";
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
        ctx.stroke();
      } else {
        ctx.fillStyle = preset.stroke;
        ctx.fill();
      }
    };

    ctx.save();
    ctx.shadowColor = "rgba(15, 23, 42, 0.16)";
    ctx.shadowBlur = Math.round(6 * scale);
    ctx.shadowOffsetY = Math.round(1.5 * scale);
    drawArrowGeometry(true);
    ctx.shadowColor = "transparent";
    drawArrowGeometry(false);
    ctx.restore();
  }

  // Layer 4: single-badge rule — standalone numbered badge ONLY for pure shapes without notes;
  // annotations with notes display their single number cleanly inside the Pane-style callout card.
  const fontSize = Math.max(13, Math.round(14.5 * scale));
  const lineHeight = Math.round(fontSize * 1.42);
  const padX = Math.round(11 * scale);
  const padY = Math.round(7.5 * scale);
  const margin = Math.round(10 * scale);
  const maxCardWidth = Math.min(Math.round(width * 0.44), Math.round(360 * scale));
  const placedCards: Array<{ x: number; y: number; w: number; h: number }> = [];

  for (const { number, item } of numberedItems) {
    const preset = VISUAL_ANNOTATION_COLORS[item.color];
    const note = item.note.trim();

    if (!note) {
      if (item.kind === "rect") {
        const bx = Math.max(
          badgeRadius + 2,
          Math.min(width - badgeRadius - 2, item.rect.x * width),
        );
        const by = Math.max(
          badgeRadius + 2,
          Math.min(height - badgeRadius - 2, item.rect.y * height),
        );
        drawBadge(ctx, bx, by, badgeRadius, number, preset.badgeBg);
      } else if (item.kind === "arrow") {
        const bx = Math.max(
          badgeRadius + 2,
          Math.min(width - badgeRadius - 2, item.start.x * width),
        );
        const by = Math.max(
          badgeRadius + 2,
          Math.min(height - badgeRadius - 2, item.start.y * height),
        );
        drawBadge(ctx, bx, by, badgeRadius, number, preset.badgeBg);
      } else {
        const bounds = computeItemBounds(item);
        const bx = Math.max(badgeRadius + 2, Math.min(width - badgeRadius - 2, bounds.x * width));
        const by = Math.max(badgeRadius + 2, Math.min(height - badgeRadius - 2, bounds.y * height));
        drawBadge(ctx, bx, by, badgeRadius, number, preset.badgeBg);
      }
      continue;
    }

    ctx.save();
    ctx.font = `500 ${fontSize}px ${CALLOUT_FONT_FAMILY}`;
    const miniR = Math.max(8, Math.round(9 * scale));
    const badgeColWidth = miniR * 2 + Math.round(8 * scale);
    const textMaxWidth = Math.max(80, maxCardWidth - padX * 2 - badgeColWidth);
    const wrapped = wrapCalloutText(ctx, note, textMaxWidth);
    const measuredTextWidth = wrapped.reduce(
      (widest, line) => Math.max(widest, ctx.measureText(line).width),
      0,
    );
    const cardW = Math.min(
      maxCardWidth,
      Math.ceil(padX * 2 + badgeColWidth + Math.max(24, measuredTextWidth)),
    );
    const cardH = Math.ceil(padY * 2 + Math.max(miniR * 2, wrapped.length * lineHeight));

    const placement = resolveCalloutPlacement(item);
    let cardX = placement.anchor.x * width - (placement.alignX === "right" ? cardW : 0);
    let cardY = placement.anchor.y * height - (placement.alignY === "bottom" ? cardH : 0);

    cardX = Math.max(margin, Math.min(width - cardW - margin, cardX));
    cardY = Math.max(margin, Math.min(height - cardH - margin, cardY));

    // Gently nudge vertically if overlapping an earlier callout card.
    for (const prev of placedCards) {
      const overlapsX = cardX < prev.x + prev.w + 6 && cardX + cardW + 6 > prev.x;
      const overlapsY = cardY < prev.y + prev.h + 6 && cardY + cardH + 6 > prev.y;
      if (overlapsX && overlapsY) {
        const below = prev.y + prev.h + 8;
        const above = prev.y - cardH - 8;
        if (below + cardH <= height - margin) cardY = below;
        else if (above >= margin) cardY = above;
      }
    }
    placedCards.push({ x: cardX, y: cardY, w: cardW, h: cardH });

    // Clean elevated callout card: hairline neutral border + refined ambient shadow.
    ctx.shadowColor = "rgba(15, 23, 42, 0.16)";
    ctx.shadowBlur = Math.round(16 * scale);
    ctx.shadowOffsetY = Math.round(4 * scale);
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, Math.round(10 * scale));
    ctx.fillStyle = "rgba(255, 255, 255, 0.97)";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = Math.max(1, 1.1 * scale);
    ctx.strokeStyle = preset.labelBorder;
    ctx.stroke();

    // Single crisp inline number dot inside the card
    const miniCx = cardX + padX + miniR;
    const miniCy = cardY + padY + Math.round(lineHeight * 0.5);
    ctx.fillStyle = preset.badgeBg;
    ctx.beginPath();
    ctx.arc(miniCx, miniCy, miniR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `700 ${Math.round(miniR * 1.18)}px ${CALLOUT_FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(number), miniCx, miniCy + 0.5);

    // Wrapped note text
    ctx.fillStyle = "#0F172A";
    ctx.font = `500 ${fontSize}px ${CALLOUT_FONT_FAMILY}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const textStartX = cardX + padX + badgeColWidth;
    wrapped.forEach((line, lineIdx) => {
      ctx.fillText(line, textStartX, cardY + padY + lineIdx * lineHeight);
    });
    ctx.restore();
  }
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode annotated canvas to PNG."));
    }, "image/png");
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read PNG blob."));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read PNG blob."));
    reader.readAsDataURL(blob);
  });
}

export type CapturePageSource = (
  pageIndex: number,
  signal: AbortSignal,
) => Promise<HTMLCanvasElement | HTMLImageElement | null>;

export type ExtractPageText = (
  pageIndex: number,
  items: ReadonlyArray<VisualAnnotationItem>,
) => Promise<ReadonlyMap<string, string>>;

function sanitizedFileStem(name: string): string {
  const stem = name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, "-");
  return stem.replace(/^-+|-+$/g, "").slice(0, 48) || "annotated";
}

/**
 * Exports all annotated pages of a document into a ready-to-send batch of
 * `{ annotation: PreviewAnnotationPayload, image: ComposerImageAttachment }`.
 */
export async function exportAnnotatedDocumentBatch(input: {
  readonly filePath: string;
  readonly displayName: string;
  readonly documentKind: VisualDocumentKind;
  readonly totalPages: number;
  readonly items: ReadonlyArray<VisualAnnotationItem>;
  readonly getPageMetrics: (pageIndex: number) => VisualPageMetrics;
  readonly capturePage: CapturePageSource;
  readonly extractPageText?: ExtractPageText;
  readonly signal: AbortSignal;
}): Promise<ExportVisualAnnotationBatchResult> {
  const numbered = numberAnnotations(input.items);
  const grouped = groupNumberedByPage(numbered);
  const pageIndices = [...grouped.keys()].sort((a, b) => a - b);
  const maxPages = PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
  const selectedPages = pageIndices.slice(0, maxPages);
  const truncatedPages = Math.max(0, pageIndices.length - selectedPages.length);
  const createdAt = new Date().toISOString();
  const stem = sanitizedFileStem(input.displayName);

  const exported: ExportedVisualAnnotationPage[] = [];

  for (const pageIndex of selectedPages) {
    if (input.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const pageItems = grouped.get(pageIndex) ?? [];
    if (pageItems.length === 0) continue;
    const metrics = input.getPageMetrics(pageIndex);

    const extractedTextById = input.extractPageText
      ? await input
          .extractPageText(
            pageIndex,
            pageItems.map((entry) => entry.item),
          )
          .catch(() => new Map<string, string>())
      : undefined;

    const source = await input.capturePage(pageIndex, input.signal).catch(() => null);
    let image: ComposerImageAttachment | null = null;
    let screenshot: {
      readonly dataUrl: string;
      readonly width: number;
      readonly height: number;
    } | null = null;
    const annotationId = `visual-ann-${randomUUID()}`;

    if (source) {
      const sourceW = source instanceof HTMLCanvasElement ? source.width : source.naturalWidth;
      const sourceH = source instanceof HTMLCanvasElement ? source.height : source.naturalHeight;
      if (sourceW > 0 && sourceH > 0) {
        const scale = Math.min(1, MAX_COMPOSITE_SIDE_PX / Math.max(sourceW, sourceH));
        const width = Math.max(1, Math.round(sourceW * scale));
        const height = Math.max(1, Math.round(sourceH * scale));
        const composite = document.createElement("canvas");
        composite.width = width;
        composite.height = height;
        const ctx = composite.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(source, 0, 0, width, height);
          drawVisualAnnotationsOnCanvas(ctx, width, height, pageItems);

          const blob = await canvasToPngBlob(composite);
          const dataUrl = await blobToDataUrl(blob);
          const pageSuffix =
            input.documentKind === "image"
              ? "annotated"
              : input.documentKind === "pptx"
                ? `slide-${pageIndex + 1}`
                : `page-${pageIndex + 1}`;
          const fileName = `${stem}-${pageSuffix}.png`;
          const file = new File([blob], fileName, { type: "image/png" });
          screenshot = { dataUrl, width, height };
          image = {
            type: "image",
            id: annotationId,
            name: fileName,
            mimeType: "image/png",
            sizeBytes: file.size,
            previewUrl: dataUrl,
            file,
          };
        }
        composite.width = 0;
        composite.height = 0;
      }
    }

    const annotation = buildPagePreviewAnnotationPayload({
      id: annotationId,
      filePath: input.filePath,
      displayName: input.displayName,
      documentKind: input.documentKind,
      pageIndex,
      totalPages: input.totalPages,
      metrics,
      numberedItems: pageItems,
      ...(extractedTextById ? { extractedTextById } : {}),
      screenshot,
      createdAt,
    });

    exported.push({ pageIndex, annotation, image });
  }

  return {
    items: exported,
    totalAnnotatedPages: pageIndices.length,
    truncatedPages,
    annotationCount: selectedPages.reduce((sum, idx) => sum + (grouped.get(idx)?.length ?? 0), 0),
  };
}
