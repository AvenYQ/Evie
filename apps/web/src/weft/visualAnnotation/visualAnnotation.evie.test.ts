import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
  mergeDirectPreviewAnnotation,
  normalizeDirectPreviewAnnotations,
} from "~/components/ChatView.logic";
import type { ComposerImageAttachment } from "~/composerDraftStore";
import { resolveWeftMessages } from "../i18n";
import {
  addVisualAnnotation,
  archiveSentVisualAnnotations,
  clearAllVisualAnnotations,
  clearPageVisualAnnotations,
  deleteVisualAnnotation,
  readDocumentAnnotationState,
  redoVisualAnnotation,
  resetVisualAnnotationStore,
  setAnnotationColor,
  setAnnotationTool,
  setEditingAnnotationId,
  setSelectedAnnotationId,
  toggleAnnotationActive,
  toggleShowLastSentAnnotations,
  undoVisualAnnotation,
  updateVisualAnnotation,
} from "./visualAnnotationStore";
import {
  buildPageAnnotationComment,
  buildPagePreviewAnnotationPayload,
  imagePageMetrics,
  numberAnnotations,
  officePageMetrics,
  pageFileUrl,
  pdfPageMetrics,
  resolveLabelAnchor,
  simplifyBrushPoints,
  type ArrowAnnotation,
  type BrushAnnotation,
  type RectAnnotation,
} from "./visualAnnotationTypes";

const NOW = "2026-12-20T12:00:00.000Z";

function makeArrow(overrides: Partial<ArrowAnnotation> = {}): ArrowAnnotation {
  return {
    id: overrides.id ?? "arr-1",
    pageIndex: overrides.pageIndex ?? 0,
    kind: "arrow",
    color: overrides.color ?? "red",
    start: overrides.start ?? { x: 0.25, y: 0.25 },
    end: overrides.end ?? { x: 0.5, y: 0.5 },
    note: overrides.note ?? "标题右对齐",
    createdAt: overrides.createdAt ?? NOW,
    ...(overrides.labelAnchor !== undefined ? { labelAnchor: overrides.labelAnchor } : {}),
  };
}

function makeRect(overrides: Partial<RectAnnotation> = {}): RectAnnotation {
  return {
    id: overrides.id ?? "rect-1",
    pageIndex: overrides.pageIndex ?? 0,
    kind: "rect",
    color: overrides.color ?? "blue",
    rect: overrides.rect ?? { x: 0.1, y: 0.5, width: 0.4, height: 0.25 },
    note: overrides.note ?? "换高清配图",
    createdAt: overrides.createdAt ?? NOW,
  };
}

function makeBrush(overrides: Partial<BrushAnnotation> = {}): BrushAnnotation {
  return {
    id: overrides.id ?? "brush-1",
    pageIndex: overrides.pageIndex ?? 0,
    kind: "brush",
    color: overrides.color ?? "amber",
    points: overrides.points ?? [
      { x: 0.2, y: 0.7 },
      { x: 0.3, y: 0.72 },
      { x: 0.4, y: 0.71 },
    ],
    strokeWidth: overrides.strokeWidth ?? 0.024,
    note: overrides.note ?? "淡化背景杂色",
    createdAt: overrides.createdAt ?? NOW,
  };
}

describe("visualAnnotationTypes", () => {
  it("numbers annotations stably across pages in ascending page order", () => {
    const a5 = makeArrow({ id: "a5", pageIndex: 4 });
    const a2 = makeArrow({ id: "a2", pageIndex: 1 });
    const r2 = makeRect({ id: "r2", pageIndex: 1 });
    const numbered = numberAnnotations([a5, a2, r2]);
    expect(numbered.map((entry) => [entry.number, entry.item.id])).toEqual([
      [1, "a2"],
      [2, "r2"],
      [3, "a5"],
    ]);
  });

  it("converts PPTX 16:9 slide coordinates into exact inches and formats model comment cleanly", () => {
    const metrics = officePageMetrics(2, 1280, 720);
    expect(metrics.physicalUnit).toBe("in");
    expect(metrics.physicalWidth).toBeCloseTo(13.3333, 3);
    expect(metrics.physicalHeight).toBeCloseTo(7.5, 3);

    const arrow = makeArrow({
      id: "a1",
      pageIndex: 2,
      start: { x: 0.25, y: 0.2 },
      end: { x: 0.5, y: 0.4 },
      note: "放大字号到 20pt",
    });
    const rect = makeRect({
      id: "r1",
      pageIndex: 2,
      rect: { x: 0.1, y: 0.5, width: 0.5, height: 0.3 },
      note: "去掉底部装饰线",
    });
    const numbered = numberAnnotations([arrow, rect]);
    const comment = buildPageAnnotationComment({
      filePath: "/repo/slides/review.pptx",
      displayName: "review.pptx",
      documentKind: "pptx",
      pageIndex: 2,
      totalPages: 12,
      metrics,
      numberedItems: numbered,
      extractedTextById: new Map([["a1", "Q4 规划总览"]]),
    });

    expect(comment).toContain(
      '[Visual Annotations on review.pptx - Slide 3 of 12 (13.33" × 7.50")]',
    );
    expect(comment).toContain("File: /repo/slides/review.pptx");
    expect(comment).toContain('#1 [Arrow] points to (6.67", 3.00")');
    expect(comment).toContain("放大字号到 20pt");
    expect(comment).toContain('nearby text: "Q4 规划总览"');
    expect(comment).toContain('#2 [Box] region (x=1.33", y=3.75", w=6.67", h=2.25"');
    expect(comment).toContain("去掉底部装饰线");
  });

  it("builds valid PreviewAnnotationPayload for PDF and Image documents with regions & strokes", () => {
    const pdfMetrics = pdfPageMetrics(1, 612, 792);
    const numbered = numberAnnotations([
      makeArrow({ pageIndex: 1 }),
      makeRect({ pageIndex: 1 }),
      makeBrush({ pageIndex: 1 }),
    ]);
    const payload = buildPagePreviewAnnotationPayload({
      id: "ann-pdf-2",
      filePath: "/docs/spec.pdf",
      displayName: "spec.pdf",
      documentKind: "pdf",
      pageIndex: 1,
      totalPages: 6,
      metrics: pdfMetrics,
      numberedItems: numbered,
      screenshot: { dataUrl: "data:image/png;base64,AAA", width: 1224, height: 1584 },
      createdAt: NOW,
    });

    expect(payload.pageUrl).toBe("file:///docs/spec.pdf#page=2");
    expect(payload.pageTitle).toBe("spec.pdf · Page 2 of 6 (3)");
    expect(payload.regions).toHaveLength(1);
    expect(payload.strokes).toHaveLength(2);
    expect(payload.screenshot?.width).toBe(1224);

    const imgMetrics = imagePageMetrics(1920, 1080);
    expect(pageFileUrl("/assets/hero.png", "image", 0)).toBe("file:///assets/hero.png");
    expect(imgMetrics.physicalUnit).toBe("px");
  });

  it("simplifies dense brush points and computes clamped label anchors", () => {
    const raw = [
      { x: 0.1, y: 0.1 },
      { x: 0.1005, y: 0.1005 },
      { x: 0.101, y: 0.101 },
      { x: 0.2, y: 0.2 },
    ];
    const simplified = simplifyBrushPoints(raw, 0.01);
    expect(simplified).toEqual([
      { x: 0.1, y: 0.1 },
      { x: 0.2, y: 0.2 },
    ]);

    const bottomRect = makeRect({ rect: { x: 0.1, y: 0.85, width: 0.3, height: 0.12 } });
    const anchor = resolveLabelAnchor(bottomRect);
    expect(anchor.y).toBeLessThan(0.85);
  });
});

describe("visualAnnotationStore", () => {
  beforeEach(() => {
    resetVisualAnnotationStore();
  });

  it("supports full edit lifecycle with undo, redo, page clear, archive, and last-round comparison", () => {
    const key = "env:thread::/repo/deck.pptx";
    toggleAnnotationActive(key);
    expect(readDocumentAnnotationState(key).active).toBe(true);

    setAnnotationTool(key, "rect");
    addVisualAnnotation(key, makeArrow({ id: "a1", pageIndex: 0 }));
    addVisualAnnotation(key, makeRect({ id: "r2", pageIndex: 1 }));
    expect(readDocumentAnnotationState(key).items).toHaveLength(2);

    // Changing color while actively editing updates that item and records undo history.
    setAnnotationColor(key, "green");
    expect(readDocumentAnnotationState(key).items[1]?.color).toBe("green");

    undoVisualAnnotation(key);
    expect(readDocumentAnnotationState(key).items[1]?.color).toBe("blue");

    redoVisualAnnotation(key);
    expect(readDocumentAnnotationState(key).items[1]?.color).toBe("green");

    // Closing the inline editor in drawing mode leaves subsequent color changes for the next shape,
    // without mutating the previously finished annotation.
    setEditingAnnotationId(key, null);
    setAnnotationColor(key, "amber");
    expect(readDocumentAnnotationState(key).color).toBe("amber");
    expect(readDocumentAnnotationState(key).items[1]?.color).toBe("green");

    // In Select mode, clicking a color swatch explicitly recolors the selected annotation.
    setAnnotationTool(key, "select");
    setSelectedAnnotationId(key, "r2");
    setAnnotationColor(key, "amber");
    expect(readDocumentAnnotationState(key).items[1]?.color).toBe("amber");
    undoVisualAnnotation(key);
    expect(readDocumentAnnotationState(key).items[1]?.color).toBe("green");

    updateVisualAnnotation(key, "a1", (item) => ({ ...item, note: "修改后的意见" }), {
      recordHistory: true,
    });
    expect(readDocumentAnnotationState(key).items[0]?.note).toBe("修改后的意见");

    clearPageVisualAnnotations(key, 0);
    expect(readDocumentAnnotationState(key).items.map((item) => item.id)).toEqual(["r2"]);

    undoVisualAnnotation(key);
    expect(readDocumentAnnotationState(key).items).toHaveLength(2);

    archiveSentVisualAnnotations(key);
    const archived = readDocumentAnnotationState(key);
    expect(archived.items).toHaveLength(0);
    expect(archived.lastSent).toHaveLength(2);
    expect(archived.showLastSent).toBe(false);

    toggleShowLastSentAnnotations(key);
    expect(readDocumentAnnotationState(key).showLastSent).toBe(true);
    toggleShowLastSentAnnotations(key);
    expect(readDocumentAnnotationState(key).showLastSent).toBe(false);

    addVisualAnnotation(key, makeArrow({ id: "a3", pageIndex: 2 }));
    deleteVisualAnnotation(key, "a3");
    expect(readDocumentAnnotationState(key).items).toHaveLength(0);

    addVisualAnnotation(key, makeArrow({ id: "a4", pageIndex: 0 }));
    clearAllVisualAnnotations(key);
    expect(readDocumentAnnotationState(key).items).toHaveLength(0);
  });
});

describe("mergeDirectPreviewAnnotation batch support", () => {
  const makePayload = (id: string): PreviewAnnotationPayload => ({
    id,
    pageUrl: `file:///deck.pptx#${id}`,
    pageTitle: id,
    comment: `edit ${id}`,
    elements: [],
    regions: [],
    strokes: [],
    styleChanges: [],
    screenshot: {
      dataUrl: "data:image/png;base64,abc",
      width: 100,
      height: 100,
      cropRect: { x: 0, y: 0, width: 100, height: 100 },
    },
    createdAt: NOW,
  });

  const makeImage = (id: string): ComposerImageAttachment => ({
    type: "image",
    id,
    name: `${id}.png`,
    mimeType: "image/png",
    sizeBytes: 12,
    previewUrl: "data:image/png;base64,abc",
    file: new File([new Uint8Array([1, 2, 3])], `${id}.png`, { type: "image/png" }),
  });

  it("normalizes both legacy single direct annotation and isolated multi-page batch", () => {
    const single = { annotation: makePayload("s1"), image: makeImage("s1") };
    expect(normalizeDirectPreviewAnnotations(single)).toEqual({
      items: [single],
      isolateDraft: false,
    });

    const batch = {
      items: [
        { annotation: makePayload("p1"), image: makeImage("p1") },
        { annotation: makePayload("p2"), image: makeImage("p2") },
      ],
      isolateDraft: true,
    };
    expect(normalizeDirectPreviewAnnotations(batch)).toEqual(batch);

    const merged = mergeDirectPreviewAnnotation({
      images: [],
      fileCount: 0,
      previewAnnotations: [],
      direct: batch,
    });
    expect(merged.images.map((img) => img.id)).toEqual(["p1", "p2"]);
    expect(merged.previewAnnotations.map((ann) => ann.id)).toEqual(["p1", "p2"]);
    expect(merged.previewAnnotations.every((ann) => ann.screenshot?.dataUrl === "")).toBe(true);
  });

  it("respects PROVIDER_SEND_TURN_MAX_ATTACHMENTS across batch items", () => {
    const count = PROVIDER_SEND_TURN_MAX_ATTACHMENTS + 2;
    const items = Array.from({ length: count }, (_, idx) => ({
      annotation: makePayload(`p-${idx}`),
      image: makeImage(`p-${idx}`),
    }));
    const merged = mergeDirectPreviewAnnotation({
      images: [],
      fileCount: 0,
      previewAnnotations: [],
      direct: { items, isolateDraft: true },
    });
    expect(merged.images).toHaveLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS);
    expect(merged.previewAnnotations).toHaveLength(count);
    expect(merged.previewAnnotations[PROVIDER_SEND_TURN_MAX_ATTACHMENTS]?.screenshot).toBeNull();
  });

  it("provides complete zh and en visual annotation copy in weft i18n", () => {
    const zh = resolveWeftMessages("zh");
    const en = resolveWeftMessages("en");
    expect(zh.vaSendToModel).toBe("发给模型修改");
    expect(zh.vaCountSummary(3, 2)).toBe("已标 3 处 · 2 页");
    expect(en.vaSendToModel).toBe("Send to model");
    expect(en.vaCountSummary(3, 2)).toBe("3 marked · 2 pages");
  });
});
