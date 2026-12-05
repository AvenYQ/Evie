import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "~/components/ComposerPromptEditorTiptap";
import "~/index.css";
import { fakeTimers, render } from "../../test/render";
import { startCometCaret } from "./cometCaret";
import {
  computeRimEnvelope,
  easePromptSuggestionGlide,
  PROMPT_SUGGESTION_GLIDE_MS,
  resolvePromptSuggestionStyle,
  startPromptSuggestionMotion,
  triggerWeftPromptSubmitVapor,
  triggerWeftPromptSuggestionAccept,
  type PromptSuggestionStyle,
} from "./promptSuggestionMotion";

function TestSuggestionComposer({
  initial = "",
  suggestion = "帮我把这套星尘补全动效接进 Evie 源码",
}: {
  readonly initial?: string;
  readonly suggestion?: string | null;
}) {
  const [value, setValue] = useState(initial);
  const [cursor, setCursor] = useState(initial.length);
  const editorRef = createRef<ComposerPromptEditorHandle>();
  const remainder =
    suggestion !== null &&
    (value.length === 0 ||
      (value.length < suggestion.length &&
        suggestion.toLowerCase().startsWith(value.toLowerCase())))
      ? suggestion.slice(value.length)
      : null;

  return (
    <div style={{ width: "520px", padding: "32px" }}>
      <div data-slot="composer-host" className="relative rounded-2xl">
        <div
          data-chat-composer-main-surface="true"
          className="relative rounded-2xl border border-border bg-card p-4"
        >
          <ComposerPromptEditorTiptap
            value={value}
            cursor={cursor}
            richTextEnabled
            contextRecords={new Map()}
            skills={[]}
            disabled={false}
            placeholder="Ask anything"
            inlineSuggestion={
              remainder !== null
                ? {
                    draft: value,
                    remainder,
                    suffix: <kbd>⇥ Tab</kbd>,
                  }
                : null
            }
            editorRef={editorRef}
            onChange={(nextValue, nextCursor) => {
              setValue(nextValue);
              setCursor(nextCursor);
            }}
            onPaste={() => {}}
          />
        </div>
      </div>
    </div>
  );
}

describe("promptSuggestionMotion math", () => {
  it("computes a monotonic S-curve for caret glide from 0 to 1", () => {
    expect(easePromptSuggestionGlide(0)).toBeCloseTo(0, 4);
    expect(easePromptSuggestionGlide(1)).toBeCloseTo(1, 4);
    let prev = 0;
    for (let i = 1; i <= 20; i += 1) {
      const val = easePromptSuggestionGlide(i / 20);
      expect(val).toBeGreaterThanOrEqual(prev);
      prev = val;
    }
    // Accelerates quickly through mid-flight and settles smoothly toward the end.
    expect(easePromptSuggestionGlide(0.5)).toBeGreaterThan(0.75);
  });

  it("computes a C1-smooth rim glow envelope with zero endpoints and smooth peak", () => {
    const glide = PROMPT_SUGGESTION_GLIDE_MS;
    const tail = Math.round(glide * 0.62);
    expect(computeRimEnvelope(0, glide, tail)).toBe(0);
    expect(computeRimEnvelope(glide + tail, glide, tail)).toBe(0);
    expect(computeRimEnvelope(glide * 0.44, glide, tail)).toBeCloseTo(1, 3);
    // Gentle zero-slope rise (not an abrupt jump at 5% elapsed).
    expect(computeRimEnvelope(glide * 0.05, glide, tail)).toBeLessThan(0.05);
    // Smooth lingering exhale past glide end.
    const atGlideEnd = computeRimEnvelope(glide, glide, tail);
    expect(atGlideEnd).toBeGreaterThan(0.25);
    expect(atGlideEnd).toBeLessThan(0.7);
  });
});

describe("startPromptSuggestionMotion", () => {
  it("mounts stardust layers on the composer surface, breathes in sync, and cleans up on dispose", async () => {
    using _timers = fakeTimers();
    await using screen = await render(<TestSuggestionComposer />, { router: false });

    const stopMotion = startPromptSuggestionMotion();
    try {
      const surface = screen.container.querySelector<HTMLElement>(
        '[data-chat-composer-main-surface="true"]',
      )!;
      const suggestionText = screen.container.querySelector<HTMLElement>(
        '[data-weft-suggestion-text="true"]',
      )!;
      const canvas = surface.querySelector<HTMLElement>(".weft-suggestion-canvas")!;
      const rim = surface.querySelector<HTMLElement>(".weft-suggestion-rim")!;
      const bloom = surface.querySelector<HTMLElement>(".weft-suggestion-bloom")!;
      expect(canvas).not.toBeNull();
      expect(rim).not.toBeNull();
      expect(bloom).not.toBeNull();

      // Glow canvas, rim sheen, and inner bloom must stay strictly contained inside the composer border.
      const surfaceRect = surface.getBoundingClientRect();
      for (const layer of [canvas, rim, bloom]) {
        const rect = layer.getBoundingClientRect();
        expect(rect.left).toBeGreaterThanOrEqual(surfaceRect.left - 0.5);
        expect(rect.right).toBeLessThanOrEqual(surfaceRect.right + 0.5);
        expect(rect.top).toBeGreaterThanOrEqual(surfaceRect.top - 0.5);
        expect(rect.bottom).toBeLessThanOrEqual(surfaceRect.bottom + 0.5);
      }

      vi.advanceTimersByTime(64);
      const breathBefore = Number.parseFloat(
        suggestionText.style.getPropertyValue("--weft-suggestion-breath"),
      );
      expect(breathBefore).toBeGreaterThan(0.5);
      expect(breathBefore).toBeLessThanOrEqual(1);

      // Hovering inside the surface keeps co-breathing running cleanly without errors.
      surface.dispatchEvent(
        new PointerEvent("pointerenter", { bubbles: true, clientX: 80, clientY: 60 }),
      );
      surface.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: 54, clientY: 62 }),
      );
      vi.advanceTimersByTime(1100);
      const breathAfter = Number.parseFloat(
        suggestionText.style.getPropertyValue("--weft-suggestion-breath"),
      );
      expect(breathAfter).toBeGreaterThan(0.5);
      expect(breathAfter).toBeLessThanOrEqual(1);
      surface.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
    } finally {
      stopMotion();
    }

    expect(screen.container.querySelector(".weft-suggestion-canvas")).toBeNull();
    expect(screen.container.querySelector(".weft-suggestion-rim")).toBeNull();
    expect(screen.container.querySelector(".weft-suggestion-bloom")).toBeNull();
  });

  it("glides over 820ms on Tab accept, coordinates with cometCaret, and cancels cleanly on input interrupt", async () => {
    using _timers = fakeTimers();
    await using screen = await render(<TestSuggestionComposer initial="帮我把这套" />, {
      router: false,
    });
    const stopCaret = startCometCaret();
    const stopMotion = startPromptSuggestionMotion();

    try {
      const surface = screen.container.querySelector<HTMLElement>(
        '[data-chat-composer-main-surface="true"]',
      )!;
      const stage = screen.container.querySelector<HTMLElement>('[data-weft-editor-stage="true"]')!;
      const editor = screen.container.querySelector<HTMLElement>(
        '[data-testid="composer-editor"]',
      )!;
      const rim = surface.querySelector<HTMLElement>(".weft-suggestion-rim")!;

      editor.focus();
      vi.advanceTimersByTime(32);

      triggerWeftPromptSuggestionAccept(surface, {
        draft: "帮我把这套",
        remainder: "星尘补全动效接进 Evie 源码",
      });

      expect(stage.dataset.weftSuggestionGliding).toBe("true");
      expect(stage.querySelector(".weft-suggestion-materialize")).not.toBeNull();

      // Mid-glide: rim highlight rises smoothly and tracks --weft-rim-x.
      vi.advanceTimersByTime(360);
      expect(Number.parseFloat(rim.style.opacity)).toBeGreaterThan(0.4);
      expect(rim.style.getPropertyValue("--weft-rim-x")).toMatch(/px$/);

      // After 820ms glide finishes, materialize overlay cleans up while rim gently exhales.
      vi.advanceTimersByTime(520);
      expect(stage.dataset.weftSuggestionGliding).toBeUndefined();
      expect(stage.querySelector(".weft-suggestion-materialize")).toBeNull();

      // After exhale tail finishes, rim settles back to 0.
      vi.advanceTimersByTime(650);
      expect(rim.style.opacity).toBe("0");

      // Trigger again and interrupt mid-flight via typing: must immediately restore editor state.
      triggerWeftPromptSuggestionAccept(surface, {
        draft: "",
        remainder: "Run tests",
      });
      expect(stage.dataset.weftSuggestionGliding).toBe("true");
      vi.advanceTimersByTime(100);
      await userEvent.type(editor, "x");
      expect(stage.dataset.weftSuggestionGliding).toBeUndefined();
      expect(stage.querySelector(".weft-suggestion-materialize")).toBeNull();
    } finally {
      stopMotion();
      stopCaret();
    }
  });

  it("renders and auto-cleans submit vaporize, and respects prefers-reduced-motion", async () => {
    using _timers = fakeTimers();
    let reduced = false;
    const listeners = new Set<() => void>();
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
      await using screen = await render(<TestSuggestionComposer />, { router: false });
      const stopMotion = startPromptSuggestionMotion();
      try {
        const surface = screen.container.querySelector<HTMLElement>(
          '[data-chat-composer-main-surface="true"]',
        )!;
        const stage = screen.container.querySelector<HTMLElement>(
          '[data-weft-editor-stage="true"]',
        )!;

        triggerWeftPromptSubmitVapor(surface, "Run the tests");
        expect(stage.querySelector(".weft-suggestion-vapor")?.textContent).toBe("Run the tests");
        vi.advanceTimersByTime(450);
        expect(stage.querySelector(".weft-suggestion-vapor")).toBeNull();

        // Enabling reduced motion disables glide and vapor creation cleanly.
        reduced = true;
        for (const listener of listeners) listener();
        triggerWeftPromptSuggestionAccept(surface, { draft: "", remainder: "Run tests" });
        expect(stage.dataset.weftSuggestionGliding).toBeUndefined();
        triggerWeftPromptSubmitVapor(surface, "Run tests");
        expect(stage.querySelector(".weft-suggestion-vapor")).toBeNull();
      } finally {
        stopMotion();
      }
    } finally {
      matchMediaSpy.mockRestore();
    }
  });

  it("resolves --weft-suggestion-accent / --weft-tick-color over --app-theme-accent and switches per-theme styles cleanly", async () => {
    using _timers = fakeTimers();
    const root = document.documentElement;
    const styleEl = document.createElement("style");
    document.head.appendChild(styleEl);

    const observedFills: string[] = [];
    const observedRectFills: string[] = [];
    const observedStrokes: string[] = [];
    const origFill = CanvasRenderingContext2D.prototype.fill;
    const origFillRect = CanvasRenderingContext2D.prototype.fillRect;
    const origStroke = CanvasRenderingContext2D.prototype.stroke;
    const fillSpy = vi
      .spyOn(CanvasRenderingContext2D.prototype, "fill")
      .mockImplementation(function (this: CanvasRenderingContext2D, ...args: unknown[]) {
        if (this.canvas.classList.contains("weft-suggestion-canvas")) {
          observedFills.push(String(this.fillStyle));
        }
        return origFill.apply(this, args as Parameters<CanvasRenderingContext2D["fill"]>);
      });
    const fillRectSpy = vi
      .spyOn(CanvasRenderingContext2D.prototype, "fillRect")
      .mockImplementation(function (
        this: CanvasRenderingContext2D,
        x: number,
        y: number,
        w: number,
        h: number,
      ) {
        if (this.canvas.classList.contains("weft-suggestion-canvas")) {
          observedRectFills.push(String(this.fillStyle));
        }
        return origFillRect.call(this, x, y, w, h);
      });
    const strokeSpy = vi
      .spyOn(CanvasRenderingContext2D.prototype, "stroke")
      .mockImplementation(function (this: CanvasRenderingContext2D, ...args: unknown[]) {
        if (this.canvas.classList.contains("weft-suggestion-canvas")) {
          observedStrokes.push(String(this.strokeStyle));
        }
        return origStroke.apply(this, args as Parameters<CanvasRenderingContext2D["stroke"]>);
      });

    try {
      await using screen = await render(<TestSuggestionComposer />, { router: false });
      const stopMotion = startPromptSuggestionMotion();
      try {
        const surface = screen.container.querySelector<HTMLElement>(
          '[data-chat-composer-main-surface="true"]',
        )!;
        const canvas = surface.querySelector<HTMLCanvasElement>(".weft-suggestion-canvas")!;

        // 1) dune-garden dark: botanical green (#a8c48e) must override coral --app-theme-accent (#EC8A6C).
        root.classList.add("dark");
        root.dataset.themeId = "dune-garden";
        root.style.setProperty("--app-theme-accent", "#EC8A6C");
        styleEl.textContent =
          ":root.dark { --weft-tick-color: #a8c48e; --weft-suggestion-style: botanical; --weft-suggestion-secondary: #e6d8a2; }";
        await Promise.resolve();
        observedFills.length = 0;
        vi.advanceTimersByTime(64);
        expect(resolvePromptSuggestionStyle()).toBe("botanical");
        expect(canvas.dataset.weftSuggestionStyle).toBe("botanical");
        // Drawn fills should contain lifted sage green or cream-gold, never coral rgb(236, 138, 108).
        expect(observedFills.length).toBeGreaterThan(0);
        expect(observedFills.some((c) => c.includes("236,138,108") || c.includes("#ec8a6c"))).toBe(
          false,
        );

        // 2) Verify all 6 per-theme styles render cleanly across light/dark + Tab glide and switch live.
        const styles: ReadonlyArray<{
          readonly themeId: string;
          readonly style: PromptSuggestionStyle;
          readonly tick: string;
          readonly dark: boolean;
        }> = [
          { themeId: "evie", style: "stardust", tick: "#6b2cf5", dark: false },
          { themeId: "dune-garden", style: "botanical", tick: "#5d7a4a", dark: false },
          { themeId: "dune-dunes", style: "dunes", tick: "#c8573a", dark: false },
          { themeId: "dune-halftone", style: "halftone", tick: "#3f62a0", dark: false },
          { themeId: "dune-plotter-tide", style: "blueprint", tick: "#5b6b8c", dark: false },
          { themeId: "evie-craft", style: "craft", tick: "#242426", dark: false },
          { themeId: "evie-craft", style: "craft", tick: "#d0cfcb", dark: true },
        ];

        for (const entry of styles) {
          root.classList.toggle("dark", entry.dark);
          root.dataset.themeId = entry.themeId;
          styleEl.textContent = `:root${entry.dark ? ".dark" : ""} { --weft-tick-color: ${entry.tick}; --weft-suggestion-style: ${entry.style}; }`;
          await Promise.resolve();
          observedFills.length = 0;
          observedRectFills.length = 0;
          observedStrokes.length = 0;

          vi.advanceTimersByTime(64);
          expect(resolvePromptSuggestionStyle()).toBe(entry.style);
          expect(canvas.dataset.weftSuggestionStyle).toBe(entry.style);

          if (entry.style === "dunes") {
            expect(observedRectFills.length).toBeGreaterThan(0);
          } else if (entry.style === "blueprint") {
            expect(observedStrokes.length).toBeGreaterThan(0);
          } else if (entry.style === "craft") {
            // Craft uses grazing paper sheen + subtle rect paper-grain dashes, never noisy starfield fills beyond the soft washes.
            expect(observedRectFills.length).toBeGreaterThan(0);
          } else {
            expect(observedFills.length).toBeGreaterThan(0);
          }

          // Exercise the 820ms Tab accept glide in each style without errors.
          triggerWeftPromptSuggestionAccept(surface, {
            draft: "test ",
            remainder: "completion glide",
          });
          vi.advanceTimersByTime(320);
          vi.advanceTimersByTime(600);
        }

        // 3) Fallback by data-theme-id when --weft-suggestion-style is omitted.
        styleEl.textContent = "";
        root.dataset.themeId = "dune-plotter-tide";
        await Promise.resolve();
        expect(resolvePromptSuggestionStyle()).toBe("blueprint");
        root.dataset.themeId = "unknown-custom-theme";
        await Promise.resolve();
        expect(resolvePromptSuggestionStyle()).toBe("stardust");
      } finally {
        stopMotion();
      }
    } finally {
      fillSpy.mockRestore();
      fillRectSpy.mockRestore();
      strokeSpy.mockRestore();
      styleEl.remove();
      root.classList.remove("dark");
      delete root.dataset.themeId;
      root.style.removeProperty("--app-theme-accent");
    }
  });
});
