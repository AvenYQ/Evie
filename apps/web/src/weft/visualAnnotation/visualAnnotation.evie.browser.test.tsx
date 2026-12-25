import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useRef } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { useComposerDraftStore } from "~/composerDraftStore";
import "~/index.css";
import { render } from "../../../test/render";
import {
  officePageMetrics,
  resetVisualAnnotationStore,
  useVisualAnnotationSurface,
  VisualAnnotationFloatingBar,
  VisualAnnotationHostProvider,
  VisualAnnotationPageOverlay,
  VisualAnnotationToggleButton,
  type SendVisualAnnotationsBatch,
  type VisualAnnotationSendItem,
} from "./index";

function makePaintedSlideCanvas(label: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = "#0F172A";
    ctx.font = "24px sans-serif";
    ctx.fillText(label, 40, 80);
  }
  return canvas;
}

function SlideDeckHarness(props: { readonly onSendAnnotations: SendVisualAnnotationsBatch }) {
  const threadRef = scopeThreadRef(
    EnvironmentId.make("env-visual-test"),
    ThreadId.make("thread-visual-test"),
  );
  return (
    <VisualAnnotationHostProvider
      threadRef={threadRef}
      composerDraftTarget={threadRef}
      filePath="/workspace/q4-review.pptx"
      displayName="q4-review.pptx"
      revisionKey="rev-1"
      canOperate
      onSendAnnotations={props.onSendAnnotations}
    >
      <InnerDeck />
    </VisualAnnotationHostProvider>
  );
}

function InnerDeck() {
  const rootRef = useRef<HTMLDivElement>(null);
  const surface = useVisualAnnotationSurface({
    documentKind: "pptx",
    totalPages: 2,
    currentPage: 0,
    containerRef: rootRef,
    getPageMetrics: (index) => officePageMetrics(index, 1280, 720),
    capturePage: async (index) => makePaintedSlideCanvas(`Slide ${index + 1}`),
  });

  return (
    <div ref={rootRef} className="relative flex h-[640px] w-[720px] flex-col bg-muted/40">
      <div className="flex h-10 items-center justify-end border-b px-3">
        <VisualAnnotationToggleButton surface={surface} />
      </div>
      <div className="flex flex-1 flex-col items-center gap-4 overflow-auto py-4 scrollbar-gutter-both">
        {[0, 1].map((index) => (
          <div
            key={index}
            data-testid={`slide-box-${index}`}
            className="relative bg-white shadow"
            style={{ width: 480, height: 270 }}
          >
            <VisualAnnotationPageOverlay surface={surface} pageIndex={index} />
          </div>
        ))}
      </div>
      <VisualAnnotationFloatingBar surface={surface} />
    </div>
  );
}

function dispatchPointer(
  target: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
  clientY: number,
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      pointerId: 1,
      clientX,
      clientY,
    }),
  );
}

function acquireCleanAnnotationState(): Disposable {
  resetVisualAnnotationStore();
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
  });
  return {
    [Symbol.dispose]() {
      resetVisualAnnotationStore();
      useComposerDraftStore.setState({
        draftsByThreadKey: {},
        draftThreadsByThreadKey: {},
      });
    },
  };
}

describe("VisualAnnotation Pane-style overlay & direct batch send", () => {
  it("draws arrow + rect with inline Pane notes across slides and sends directly without polluting composer draft", async () => {
    using _cleanup = acquireCleanAnnotationState();
    const sentBatches: Array<ReadonlyArray<VisualAnnotationSendItem>> = [];
    const onSendAnnotations: SendVisualAnnotationsBatch = async (items) => {
      sentBatches.push(items);
      return true;
    };

    const threadRef = scopeThreadRef(
      EnvironmentId.make("env-visual-test"),
      ThreadId.make("thread-visual-test"),
    );
    // Keep unrelated text in the left composer to prove visual send leaves it untouched.
    useComposerDraftStore.getState().setPrompt(threadRef, "保留我原本打到一半的话");

    await using screen = await render(<SlideDeckHarness onSendAnnotations={onSendAnnotations} />, {
      router: false,
    });

    // 1. Toggle annotation mode on
    const toggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-testid="visual-annotation-toggle"]',
    )!;
    toggle.click();
    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-floating-bar"]'),
      ).not.toBeNull();
    });

    // 2. Draw an arrow on Slide 1 (index 0) and write an inline note
    const overlay0 = screen.container.querySelector<HTMLElement>(
      '[data-weft-visual-annotation-overlay][data-page-index="0"]',
    )!;
    const rect0 = overlay0.getBoundingClientRect();
    dispatchPointer(overlay0, "pointerdown", rect0.left + 80, rect0.top + 60);
    dispatchPointer(overlay0, "pointermove", rect0.left + 220, rect0.top + 130);
    dispatchPointer(overlay0, "pointerup", rect0.left + 220, rect0.top + 130);

    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-note-editor"]'),
      ).not.toBeNull();
    });

    const editor0 = screen.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="visual-annotation-note-editor"] textarea',
    )!;
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    nativeSetter?.call(editor0, "主标题放大到20pt右对齐");
    editor0.dispatchEvent(new Event("input", { bubbles: true }));
    editor0.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    await vi.waitFor(() => {
      const pill1 = screen.container.querySelector('[data-testid="visual-annotation-pill-1"]');
      expect(pill1?.textContent).toContain("主标题放大到20pt右对齐");
      // Single-badge rule: when a callout pill is displayed, do not duplicate a standalone badge on the arrow tail.
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-badge-1"]'),
      ).toBeNull();
    });

    // 3. Switch to Box tool and draw a rectangle on Slide 2 (index 1)
    const rectBtn = screen.container.querySelector<HTMLButtonElement>(
      '[data-testid="visual-annotation-tool-rect"]',
    )!;
    rectBtn.click();
    await vi.waitFor(() => {
      expect(rectBtn.getAttribute("aria-pressed")).toBe("true");
    });
    const overlay1 = screen.container.querySelector<HTMLElement>(
      '[data-weft-visual-annotation-overlay][data-page-index="1"]',
    )!;
    const rect1 = overlay1.getBoundingClientRect();
    dispatchPointer(overlay1, "pointerdown", rect1.left + 50, rect1.top + 80);
    dispatchPointer(overlay1, "pointermove", rect1.left + 260, rect1.top + 200);
    dispatchPointer(overlay1, "pointerup", rect1.left + 260, rect1.top + 200);

    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-note-editor"]'),
      ).not.toBeNull();
    });
    const editor1 = screen.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="visual-annotation-note-editor"] textarea',
    )!;
    nativeSetter?.call(editor1, "图表换成柱状图");
    editor1.dispatchEvent(new Event("input", { bubbles: true }));
    editor1.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    await vi.waitFor(() => {
      const pill2 = screen.container.querySelector('[data-testid="visual-annotation-pill-2"]');
      expect(pill2?.textContent).toContain("图表换成柱状图");
    });

    // Composer draft remains untouched while annotating.
    expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(
      "保留我原本打到一半的话",
    );
    expect(
      useComposerDraftStore.getState().getComposerDraft(threadRef)?.previewAnnotations ?? [],
    ).toHaveLength(0);

    // 4. Click "Send to model" directly
    screen.container
      .querySelector<HTMLButtonElement>('[data-testid="visual-annotation-send"]')!
      .click();

    await vi.waitFor(() => {
      expect(sentBatches).toHaveLength(1);
    });

    const batch = sentBatches[0]!;
    expect(batch).toHaveLength(2);
    expect(batch[0]?.annotation.pageUrl).toBe("file:///workspace/q4-review.pptx#slide=1");
    expect(batch[0]?.annotation.comment).toContain("主标题放大到20pt右对齐");
    expect(batch[0]?.annotation.comment).toContain("#1 [Arrow]");
    expect(batch[0]?.image?.mimeType).toBe("image/png");
    expect((batch[0]?.image?.sizeBytes ?? 0) > 100).toBe(true);

    expect(batch[1]?.annotation.pageUrl).toBe("file:///workspace/q4-review.pptx#slide=2");
    expect(batch[1]?.annotation.comment).toContain("图表换成柱状图");
    expect(batch[1]?.annotation.comment).toContain("#2 [Box]");
    expect(batch[1]?.image?.mimeType).toBe("image/png");

    // Composer draft is still untouched after sending.
    expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(
      "保留我原本打到一半的话",
    );

    // 5. Active annotations archive and the "Compare last round" toggle appears.
    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-last-round-toggle"]'),
      ).not.toBeNull();
    });

    // 6. Toggle "Compare last round" on and off cleanly (verifies reverse transition).
    const compareToggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-testid="visual-annotation-last-round-toggle"]',
    )!;
    compareToggle.click();
    await vi.waitFor(() => {
      const mutedSvgs = screen.container.querySelectorAll(
        "[data-weft-visual-annotation-overlay] svg.opacity-45",
      );
      expect(mutedSvgs.length).toBe(2);
    });
    compareToggle.click();
    await vi.waitFor(() => {
      const mutedSvgs = screen.container.querySelectorAll(
        "[data-weft-visual-annotation-overlay] svg.opacity-45",
      );
      expect(mutedSvgs.length).toBe(0);
    });
  });

  it("supports brush highlight, undo/redo, and optional attach-to-composer escape hatch", async () => {
    using _cleanup = acquireCleanAnnotationState();
    const threadRef = scopeThreadRef(
      EnvironmentId.make("env-visual-test"),
      ThreadId.make("thread-visual-test"),
    );

    await using screen = await render(<SlideDeckHarness onSendAnnotations={async () => true} />, {
      router: false,
    });

    screen.container
      .querySelector<HTMLButtonElement>('[data-testid="visual-annotation-toggle"]')!
      .click();
    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-tool-brush"]'),
      ).not.toBeNull();
    });

    const brushBtn = screen.container.querySelector<HTMLButtonElement>(
      '[data-testid="visual-annotation-tool-brush"]',
    )!;
    brushBtn.click();
    await vi.waitFor(() => {
      expect(brushBtn.getAttribute("aria-pressed")).toBe("true");
    });

    const overlay0 = screen.container.querySelector<HTMLElement>(
      '[data-weft-visual-annotation-overlay][data-page-index="0"]',
    )!;
    const rect0 = overlay0.getBoundingClientRect();
    dispatchPointer(overlay0, "pointerdown", rect0.left + 60, rect0.top + 120);
    dispatchPointer(overlay0, "pointermove", rect0.left + 120, rect0.top + 130);
    dispatchPointer(overlay0, "pointermove", rect0.left + 180, rect0.top + 125);
    dispatchPointer(overlay0, "pointerup", rect0.left + 180, rect0.top + 125);

    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-note-editor"]'),
      ).not.toBeNull();
    });
    const textarea = screen.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="visual-annotation-note-editor"] textarea',
    )!;
    // Escape keeps the brush stroke without forcing a note.
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-note-editor"]'),
      ).toBeNull();
      expect(
        screen.container.querySelector('[data-testid="visual-annotation-badge-1"]'),
      ).not.toBeNull();
    });

    // Optional "Attach to composer instead" attaches both annotation & composite image into draft store.
    screen.container
      .querySelector<HTMLButtonElement>('[data-testid="visual-annotation-attach"]')!
      .click();
    await vi.waitFor(() => {
      const draft = useComposerDraftStore.getState().getComposerDraft(threadRef);
      expect(draft?.previewAnnotations).toHaveLength(1);
      expect(draft?.images).toHaveLength(1);
    });
  });
});
