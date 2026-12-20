import type { PDFDocumentProxy } from "pdfjs-dist";
import { computeItemBounds, type VisualAnnotationItem } from "./visualAnnotationTypes";

/** Renders a PDF page (even if currently scrolled offscreen) to a fresh 2D canvas for export. */
export async function renderPdfPageForExport(
  pdf: PDFDocumentProxy,
  pageIndex: number,
  signal: AbortSignal,
): Promise<HTMLCanvasElement | null> {
  if (signal.aborted || pageIndex < 0 || pageIndex >= pdf.numPages) return null;
  const page = await pdf.getPage(pageIndex + 1);
  try {
    if (signal.aborted) return null;
    const natural = page.getViewport({ scale: 1 });
    const targetScale = Math.min(2.2, 1600 / Math.max(1, natural.width));
    const viewport = page.getViewport({ scale: targetScale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const renderTask = page.render({ canvas, viewport, background: "white" });
    const onAbort = () => renderTask.cancel();
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      await renderTask.promise;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
    return signal.aborted ? null : canvas;
  } finally {
    page.cleanup();
  }
}

/** Extracts text spans from a PDF page that overlap each annotation's arrow tip or marked region. */
export async function extractPdfAnnotationTextHits(
  pdf: PDFDocumentProxy,
  pageIndex: number,
  items: ReadonlyArray<VisualAnnotationItem>,
): Promise<ReadonlyMap<string, string>> {
  const hits = new Map<string, string>();
  if (items.length === 0 || pageIndex < 0 || pageIndex >= pdf.numPages) return hits;

  const page = await pdf.getPage(pageIndex + 1);
  try {
    const viewport = page.getViewport({ scale: 1 });
    if (viewport.width <= 0 || viewport.height <= 0) return hits;
    const textContent = await page.getTextContent();

    const spans: Array<{
      readonly text: string;
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    }> = [];

    for (const raw of textContent.items) {
      if (!("str" in raw) || typeof raw.str !== "string" || !raw.str.trim()) continue;
      const transform = raw.transform;
      if (!Array.isArray(transform) || transform.length < 6) continue;
      const tx = Number(transform[4]) || 0;
      const ty = Number(transform[5]) || 0;
      const height = Math.max(6, Math.hypot(Number(transform[2]) || 0, Number(transform[3]) || 0));
      const width = Math.max(4, Number(raw.width) || height * raw.str.length * 0.5);
      const [vx1, vy1] = viewport.convertToViewportPoint(tx, ty);
      const [vx2, vy2] = viewport.convertToViewportPoint(tx + width, ty + height);
      spans.push({
        text: raw.str.trim(),
        x1: Math.min(vx1, vx2) / viewport.width,
        y1: Math.min(vy1, vy2) / viewport.height,
        x2: Math.max(vx1, vx2) / viewport.width,
        y2: Math.max(vy1, vy2) / viewport.height,
      });
    }

    for (const item of items) {
      const box =
        item.kind === "arrow"
          ? {
              x: Math.max(0, item.end.x - 0.04),
              y: Math.max(0, item.end.y - 0.03),
              width: 0.08,
              height: 0.06,
            }
          : computeItemBounds(item);
      const bx2 = box.x + box.width;
      const by2 = box.y + box.height;
      const matched = spans
        .filter((span) => span.x2 >= box.x && span.x1 <= bx2 && span.y2 >= box.y && span.y1 <= by2)
        .map((span) => span.text);
      if (matched.length > 0) {
        hits.set(item.id, matched.join(" "));
      }
    }
  } finally {
    page.cleanup();
  }
  return hits;
}
