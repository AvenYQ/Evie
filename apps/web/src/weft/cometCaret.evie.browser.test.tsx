import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "~/components/ComposerPromptEditorTiptap";
import "~/index.css";
import { applyThemeCss } from "~/themeCss";
import { fakeTimers, render } from "../../test/render";
import { setCometCaretEnabled, startCometCaret } from "./cometCaret";

interface DrawRecord {
  readonly fillRects: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    fillStyle: string;
    alpha: number;
  }>;
  readonly strokes: Array<{
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    lineWidth: number;
    strokeStyle: string;
    shadowBlur: number;
  }>;
}

function spyCanvas2d(): DrawRecord & Disposable {
  const record: DrawRecord = { fillRects: [], strokes: [] };
  let moveX = 0;
  let moveY = 0;
  let lineX = 0;
  let lineY = 0;

  const moveTo = vi
    .spyOn(CanvasRenderingContext2D.prototype, "moveTo")
    .mockImplementation(function (this: CanvasRenderingContext2D, x: number, y: number) {
      moveX = x;
      moveY = y;
    });
  const lineTo = vi
    .spyOn(CanvasRenderingContext2D.prototype, "lineTo")
    .mockImplementation(function (this: CanvasRenderingContext2D, x: number, y: number) {
      lineX = x;
      lineY = y;
    });
  const stroke = vi
    .spyOn(CanvasRenderingContext2D.prototype, "stroke")
    .mockImplementation(function (this: CanvasRenderingContext2D) {
      record.strokes.push({
        fromX: moveX,
        fromY: moveY,
        toX: lineX,
        toY: lineY,
        lineWidth: this.lineWidth,
        strokeStyle: String(this.strokeStyle),
        shadowBlur: this.shadowBlur,
      });
    });
  const fillRect = vi
    .spyOn(CanvasRenderingContext2D.prototype, "fillRect")
    .mockImplementation(function (
      this: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
    ) {
      record.fillRects.push({
        x,
        y,
        w,
        h,
        fillStyle: String(this.fillStyle),
        alpha: this.globalAlpha,
      });
    });

  return {
    ...record,
    [Symbol.dispose]() {
      fillRect.mockRestore();
      stroke.mockRestore();
      lineTo.mockRestore();
      moveTo.mockRestore();
    },
  };
}

function TestComposer({ initial = "" }: { readonly initial?: string }) {
  const [value, setValue] = useState(initial);
  const [cursor, setCursor] = useState(initial.length);
  const editorRef = createRef<ComposerPromptEditorHandle>();
  return (
    <div style={{ width: "420px", padding: "24px" }}>
      <ComposerPromptEditorTiptap
        value={value}
        cursor={cursor}
        richTextEnabled
        contextRecords={new Map()}
        skills={[]}
        disabled={false}
        placeholder="Ask anything"
        editorRef={editorRef}
        onChange={(nextValue, nextCursor) => {
          setValue(nextValue);
          setCursor(nextCursor);
        }}
        onPaste={() => {}}
      />
    </div>
  );
}

function startCaretDisposable(): Disposable {
  const stop = startCometCaret();
  return { [Symbol.dispose]: stop };
}

describe("startCometCaret", () => {
  it("creates a single overlay canvas, hides native caret on Tiptap composer, and cleans up on dispose", async () => {
    await using screen = await render(<TestComposer />, { router: false });
    const editor = screen.container.querySelector<HTMLElement>('[data-testid="composer-editor"]')!;

    {
      using _first = startCaretDisposable();
      using _second = startCaretDisposable();

      const overlays = document.querySelectorAll("#weft-comet-caret-overlay");
      expect(overlays).toHaveLength(1);
      const overlay = overlays[0] as HTMLCanvasElement;
      expect(overlay.dataset.active).toBe("true");
      expect(getComputedStyle(overlay).pointerEvents).toBe("none");
      expect(getComputedStyle(overlay).zIndex).toBe("30");
      expect(document.documentElement.classList.contains("weft-comet-caret-active")).toBe(true);
      expect(getComputedStyle(editor).caretColor).toBe("rgba(0, 0, 0, 0)");
    }

    expect(document.getElementById("weft-comet-caret-overlay")).toBeNull();
    expect(document.documentElement.classList.contains("weft-comet-caret-active")).toBe(false);
  });

  it("renders thin top-endpoint comet trail, breathing alpha, selection hiding, multiline, IME, scroll, and blur", async () => {
    using draw = spyCanvas2d();
    using _timers = fakeTimers();
    await using screen = await render(<TestComposer />, { router: false });
    using _caret = startCaretDisposable();

    const editor = screen.container.querySelector<HTMLElement>('[data-testid="composer-editor"]')!;
    editor.focus();
    vi.advanceTimersByTime(32);

    // Focused empty editor draws the 2px medium comet head wearing the built-in --primary color.
    expect(draw.fillRects.length).toBeGreaterThan(0);
    const initialHead = draw.fillRects.at(-1)!;
    expect(initialHead.w).toBe(2);
    expect(initialHead.fillStyle).toBe("#1b4ed8");
    expect(initialHead.h).toBeGreaterThan(10);

    // After 400ms idle, breathing dims alpha below 1.
    draw.fillRects.length = 0;
    vi.advanceTimersByTime(750);
    expect(draw.fillRects.some((rect) => rect.alpha < 0.9)).toBe(true);

    // Typing moves the caret and emits thin connected trail segments along the top endpoint.
    draw.strokes.length = 0;
    draw.fillRects.length = 0;
    await userEvent.type(editor, "Hello Evie");
    vi.advanceTimersByTime(160);
    expect(draw.strokes.length).toBeGreaterThan(0);
    const stroke = draw.strokes.at(-1)!;
    expect(stroke.shadowBlur).toBe(8);
    expect(stroke.lineWidth).toBeGreaterThanOrEqual(2);
    expect(stroke.lineWidth).toBeLessThan(4);
    const afterTypeHead = draw.fillRects.at(-1)!;
    expect(afterTypeHead.x).toBeGreaterThan(initialHead.x);

    // Once settled, trail stops drawing immediately.
    vi.advanceTimersByTime(1000);
    draw.strokes.length = 0;
    vi.advanceTimersByTime(64);
    expect(draw.strokes).toHaveLength(0);

    // Non-collapsed selection hides the comet head completely.
    const textNode = editor.querySelector("p")?.firstChild;
    expect(textNode).not.toBeNull();
    const selRange = document.createRange();
    selRange.setStart(textNode!, 0);
    selRange.setEnd(textNode!, 5);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(selRange);
    draw.fillRects.length = 0;
    vi.advanceTimersByTime(64);
    expect(draw.fillRects).toHaveLength(0);

    // Collapsing selection snaps cleanly back without drawing a flying trail.
    selRange.collapse(false);
    selection.removeAllRanges();
    selection.addRange(selRange);
    draw.strokes.length = 0;
    vi.advanceTimersByTime(32);
    expect(draw.fillRects.length).toBeGreaterThan(0);
    expect(draw.strokes).toHaveLength(0);

    // Multiline: Enter creates a new empty paragraph and moves caret down to line 2.
    const line1Y = draw.fillRects.at(-1)!.y;
    await userEvent.keyboard("{Enter}");
    vi.advanceTimersByTime(500);
    const line2EmptyY = draw.fillRects.at(-1)!.y;
    expect(line2EmptyY).toBeGreaterThan(line1Y + 10);

    // IME composition keeps tracking cleanly.
    editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "ni" }));
    await userEvent.type(editor, "你好");
    editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "你好" }));
    vi.advanceTimersByTime(300);
    const afterImeHead = draw.fillRects.at(-1)!;
    expect(afterImeHead.x).toBeGreaterThan(initialHead.x);
    expect(afterImeHead.y).toBeGreaterThan(line1Y + 10);

    // Scroll inside a tall multiline composer moves the drawn caret with the viewport coordinates.
    for (let i = 0; i < 12; i += 1) {
      await userEvent.keyboard("{Enter}");
      await userEvent.type(editor, `line ${i}`);
    }
    vi.advanceTimersByTime(400);
    expect(editor.scrollHeight).toBeGreaterThan(editor.clientHeight);
    const beforeScrollY = draw.fillRects.at(-1)!.y;
    editor.scrollTop = Math.max(0, editor.scrollTop - 40);
    vi.advanceTimersByTime(400);
    expect(draw.fillRects.at(-1)!.y).toBeGreaterThan(beforeScrollY + 20);

    // Window blur clears and pauses rendering; focus resumes.
    window.dispatchEvent(new Event("blur"));
    draw.fillRects.length = 0;
    vi.advanceTimersByTime(200);
    expect(draw.fillRects).toHaveLength(0);
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(32);
    expect(draw.fillRects.length).toBeGreaterThan(0);
  });

  it("tracks theme accent color and disables itself under prefers-reduced-motion", async () => {
    using draw = spyCanvas2d();
    using _timers = fakeTimers();
    const listeners = new Set<() => void>();
    let reduced = false;
    const matchMediaSpy = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      get matches() {
        return query === "(prefers-reduced-motion: reduce)" ? reduced : false;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
        if (typeof cb === "function") listeners.add(cb as () => void);
      },
      removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
        if (typeof cb === "function") listeners.delete(cb as () => void);
      },
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));

    try {
      await using screen = await render(<TestComposer />, { router: false });
      using _caret = startCaretDisposable();
      const editor = screen.container.querySelector<HTMLElement>(
        '[data-testid="composer-editor"]',
      )!;

      document.documentElement.style.setProperty("--app-theme-accent", "#9E7CF8");
      await Promise.resolve();
      editor.focus();
      vi.advanceTimersByTime(32);
      expect(draw.fillRects.at(-1)?.fillStyle).toBe("#9e7cf8");

      reduced = true;
      for (const listener of listeners) listener();
      expect(document.documentElement.classList.contains("weft-comet-caret-active")).toBe(false);
      expect(document.getElementById("weft-comet-caret-overlay")?.dataset.active).toBe("false");
      expect(getComputedStyle(editor).caretColor).not.toBe("rgba(0, 0, 0, 0)");

      reduced = false;
      for (const listener of listeners) listener();
      expect(document.documentElement.classList.contains("weft-comet-caret-active")).toBe(true);
      expect(document.getElementById("weft-comet-caret-overlay")?.dataset.active).toBe("true");
    } finally {
      document.documentElement.style.removeProperty("--app-theme-accent");
      matchMediaSpy.mockRestore();
    }
  });

  it("stops drawing and restores native caret when disabled, and resumes when re-enabled", async () => {
    using draw = spyCanvas2d();
    using _timers = fakeTimers();
    await using screen = await render(<TestComposer initial="hello" />, { router: false });
    const stop = startCometCaret({ enabled: false });
    try {
      const editor = screen.container.querySelector<HTMLElement>(
        '[data-testid="composer-editor"]',
      )!;
      const overlay = document.getElementById("weft-comet-caret-overlay") as HTMLCanvasElement;
      expect(document.documentElement.classList.contains("weft-comet-caret-active")).toBe(false);
      expect(overlay.dataset.active).toBe("false");

      editor.focus();
      vi.advanceTimersByTime(100);
      expect(draw.fillRects).toHaveLength(0);
      expect(getComputedStyle(editor).caretColor).not.toBe("rgba(0, 0, 0, 0)");

      setCometCaretEnabled(true);
      expect(document.documentElement.classList.contains("weft-comet-caret-active")).toBe(true);
      expect(overlay.dataset.active).toBe("true");
      vi.advanceTimersByTime(64);
      expect(draw.fillRects.length).toBeGreaterThan(0);

      setCometCaretEnabled(false);
      expect(document.documentElement.classList.contains("weft-comet-caret-active")).toBe(false);
      expect(overlay.dataset.active).toBe("false");
      expect(overlay.width).toBe(0);
      expect(overlay.height).toBe(0);
      draw.fillRects.length = 0;
      vi.advanceTimersByTime(120);
      expect(draw.fillRects).toHaveLength(0);
      expect(getComputedStyle(editor).caretColor).not.toBe("rgba(0, 0, 0, 0)");

      setCometCaretEnabled(true);
      expect(document.documentElement.classList.contains("weft-comet-caret-active")).toBe(true);
      expect(overlay.dataset.active).toBe("true");
      vi.advanceTimersByTime(64);
      expect(draw.fillRects.length).toBeGreaterThan(0);
    } finally {
      stop();
    }
  });

  it("prioritizes --weft-caret-color and --weft-tick-color over --app-theme-accent and updates live on theme CSS changes", async () => {
    using draw = spyCanvas2d();
    using _timers = fakeTimers();
    const root = document.documentElement;
    const styleEl = document.createElement("style");
    document.head.appendChild(styleEl);

    try {
      await using screen = await render(<TestComposer />, { router: false });
      using _caret = startCaretDisposable();
      const editor = screen.container.querySelector<HTMLElement>(
        '[data-testid="composer-editor"]',
      )!;

      // Simulate dune-garden dark mode: theme.json accent is coral (#EC8A6C), skin sets --weft-tick-color to botanical green (#a8c48e).
      root.classList.add("dark");
      root.dataset.themeId = "dune-garden";
      root.style.setProperty("--app-theme-accent", "#EC8A6C");
      styleEl.textContent = ":root.dark { --weft-tick-color: #a8c48e; }";
      await Promise.resolve();

      editor.focus();
      vi.advanceTimersByTime(32);
      expect(draw.fillRects.at(-1)?.fillStyle).toBe("#a8c48e");

      // Live <style> edit switching to dune-halftone twilight indigo immediately updates the focused caret.
      draw.fillRects.length = 0;
      root.dataset.themeId = "dune-halftone";
      styleEl.textContent = ":root.dark { --weft-tick-color: #9fb0da; }";
      await Promise.resolve();
      vi.advanceTimersByTime(32);
      expect(draw.fillRects.at(-1)?.fillStyle).toBe("#9fb0da");

      // Explicit --weft-caret-color takes highest precedence, including nested var() + color-mix().
      draw.fillRects.length = 0;
      styleEl.textContent =
        ":root.dark { --weft-tick-color: #9fb0da; --custom-caret: #5d7a4a; --weft-caret-color: var(--custom-caret); }";
      await Promise.resolve();
      vi.advanceTimersByTime(32);
      expect(draw.fillRects.at(-1)?.fillStyle).toBe("#5d7a4a");

      // Adopted stylesheet update (how applyThemeCss mounts bundled theme skins) updates on next frame.
      draw.fillRects.length = 0;
      styleEl.textContent = "";
      applyThemeCss(":root.dark { --weft-tick-color: #aab6d0; }");
      vi.advanceTimersByTime(32);
      expect(draw.fillRects.at(-1)?.fillStyle).toBe("#aab6d0");
    } finally {
      applyThemeCss(undefined);
      styleEl.remove();
      root.classList.remove("dark");
      delete root.dataset.themeId;
      root.style.removeProperty("--app-theme-accent");
    }
  });

  it("snaps immediately with zero drag trail when the composer relocates in the viewport", async () => {
    using draw = spyCanvas2d();
    using _timers = fakeTimers();
    await using screen = await render(<TestComposer />, { router: false });
    using _caret = startCaretDisposable();

    const wrapper = screen.container.firstElementChild as HTMLElement;
    const editor = screen.container.querySelector<HTMLElement>('[data-testid="composer-editor"]')!;
    editor.focus();
    vi.advanceTimersByTime(32);

    const beforeHead = draw.fillRects.at(-1)!;
    const beforeBox = editor.getBoundingClientRect();

    // Simulate centered draft hero composer docking to the bottom without firing input/scroll events.
    draw.fillRects.length = 0;
    draw.strokes.length = 0;
    wrapper.style.transform = "translate3d(0px, 320px, 0px)";
    const afterBox = editor.getBoundingClientRect();
    expect(Math.round(afterBox.top - beforeBox.top)).toBe(320);

    // Must land on the very next frame (no 250ms stale wait, no dragging comet tail).
    vi.advanceTimersByTime(20);
    expect(draw.fillRects.length).toBeGreaterThan(0);
    const landedHead = draw.fillRects.at(-1)!;
    expect(Math.abs(landedHead.y - (beforeHead.y + 320))).toBeLessThan(2);
    expect(draw.strokes).toHaveLength(0);

    // Horizontal relocation (e.g. sidebar / right panel slide) also snaps cleanly with no trail.
    draw.fillRects.length = 0;
    draw.strokes.length = 0;
    wrapper.style.transform = "translate3d(140px, 320px, 0px)";
    vi.advanceTimersByTime(20);
    const shiftedHead = draw.fillRects.at(-1)!;
    expect(Math.abs(shiftedHead.x - (beforeHead.x + 140))).toBeLessThan(2);
    expect(draw.strokes).toHaveLength(0);
  });
});
