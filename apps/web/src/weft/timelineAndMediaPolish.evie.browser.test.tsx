import "~/index.css";
import "./timeline-motion.css";

import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { ChatMarkdownImage } from "../components/chat/ChatMarkdownMedia";
import { ExpandedImageDialog } from "../components/chat/ExpandedImageDialog";
import { render } from "../../test/render";
import { EvieStableActivity, resetEvieStableActivityCache } from "./EvieStableActivity";
import { createTimelineRevealer } from "./timelineReveal";
import { attachSmoothTimelineFollow } from "./timelineSmoothFollow";

function setupWeftRoot(): DisposableStack {
  const stack = new DisposableStack();
  document.documentElement.dataset.weft = "";
  resetEvieStableActivityCache();
  stack.defer(() => {
    delete document.documentElement.dataset.weft;
    resetEvieStableActivityCache();
  });
  return stack;
}

describe("Evie timeline motion & media polish (browser)", () => {
  it("reveals streaming assistant prose with zero-reflow CSS.highlights and clears cleanly on forget", async () => {
    using _root = setupWeftRoot();
    const scroller = document.createElement("div");
    scroller.style.cssText = "height: 300px; overflow: auto;";
    scroller.innerHTML = `
      <div data-timeline-row-id="msg-1" data-message-role="assistant">
        <div class="chat-markdown" data-streaming="true">
          <p>Zero-reflow streaming prose glides across text nodes without extra spans.</p>
        </div>
        <div data-assistant-meta="">Meta controls</div>
      </div>
    `;
    document.body.append(scroller);

    const revealer = createTimelineRevealer(scroller);
    try {
      const markdown = scroller.querySelector<HTMLElement>(".chat-markdown")!;
      const meta = scroller.querySelector<HTMLElement>("[data-assistant-meta]")!;

      revealer.sync({
        animate: true,
        revealEnabled: true,
        ids: new Set(["msg-1"]),
        arrivals: new Map([["msg-1", 1]]),
      });

      expect(markdown.hasAttribute("data-evie-reveal")).toBe(true);
      expect(scroller.hasAttribute("data-evie-revealing")).toBe(true);
      expect(getComputedStyle(meta).opacity).toBe("0");
      expect(CSS.highlights.has("evie-reveal-wait")).toBe(true);

      // Switching threads via forget() immediately drops highlights and exposes metadata.
      revealer.forget();
      expect(markdown.hasAttribute("data-evie-reveal")).toBe(false);
      expect(scroller.hasAttribute("data-evie-revealing")).toBe(false);
      expect(CSS.highlights.has("evie-reveal-wait")).toBe(false);
      expect(getComputedStyle(meta).opacity).toBe("1");
    } finally {
      revealer.stop();
      scroller.remove();
    }
  });

  it("keeps the timeline scroller opaque and mask-free, and never re-dims finished replies across virtualized remounts", async () => {
    using _root = setupWeftRoot();
    document.documentElement.classList.add("dark");

    await using screen = await render(
      <div data-assistant-citation-viewport="true" className="relative h-80">
        <div
          data-testid="timeline-scroller"
          className="messages-timeline-scroll topbar-scroll-fade h-full overflow-y-auto"
        >
          <div data-timeline-row-id="msg-settled" data-message-role="assistant">
            <div data-testid="assistant-prose" data-chat-prose="" className="chat-markdown">
              <p>Already completed reply that must never dim while scrolling.</p>
            </div>
          </div>
        </div>
      </div>,
      { router: false },
    );

    try {
      const scroller = screen.getByTestId("timeline-scroller").element() as HTMLElement;
      const prose = screen.getByTestId("assistant-prose").element() as HTMLElement;
      const scrollerStyle = getComputedStyle(scroller);
      expect(scrollerStyle.maskImage).toBe("none");
      expect(scrollerStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(scrollerStyle.contain).toBe("layout paint");
      expect(scrollerStyle.isolation).toBe("isolate");
      // Pre-blended prose color has no alpha channel so composited scrolling never shifts brightness.
      expect(getComputedStyle(prose).color).not.toContain(" / ");

      const revealer = createTimelineRevealer(scroller);
      try {
        // Simulate a streaming reply that finishes, snaps on scroll, unmounts, and remounts while
        // its id is still in state.arrivals.
        prose.setAttribute("data-streaming", "");
        revealer.sync({
          animate: true,
          revealEnabled: true,
          ids: new Set(["msg-settled"]),
          arrivals: new Map([["msg-settled", 1]]),
        });
        expect(prose.hasAttribute("data-evie-reveal")).toBe(true);

        prose.removeAttribute("data-streaming");
        revealer.sync({
          animate: true,
          revealEnabled: true,
          ids: new Set(["msg-settled"]),
          arrivals: new Map([["msg-settled", 1]]),
        });
        revealer.snapFinished();
        expect(prose.hasAttribute("data-evie-reveal")).toBe(false);
        expect(CSS.highlights.has("evie-reveal-wait")).toBe(false);

        // Virtualized unmount + remount must NOT re-apply reveal dimming.
        const row = prose.parentElement!;
        row.remove();
        revealer.sync({
          animate: true,
          revealEnabled: true,
          ids: new Set(["msg-settled"]),
          arrivals: new Map([["msg-settled", 1]]),
        });
        scroller.append(row);
        revealer.sync({
          animate: true,
          revealEnabled: true,
          ids: new Set(["msg-settled"]),
          arrivals: new Map([["msg-settled", 1]]),
        });
        expect(prose.hasAttribute("data-evie-reveal")).toBe(false);
        expect(CSS.highlights.has("evie-reveal-wait")).toBe(false);
      } finally {
        revealer.stop();
      }
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("glides smooth scrollTo calls via damped spring and yields immediately to user wheel input", async () => {
    using _root = setupWeftRoot();
    const scroller = document.createElement("div");
    scroller.style.cssText = "height: 200px; width: 400px; overflow: auto;";
    const content = document.createElement("div");
    content.style.height = "1200px";
    scroller.append(content);
    document.body.append(scroller);

    const follow = attachSmoothTimelineFollow(scroller, {
      isActive: () => true,
      wasPushed: () => false,
    });
    try {
      scroller.scrollTo({ top: 1000, behavior: "smooth" });
      expect(follow.isActive()).toBe(true);

      // Any user wheel gesture cancels the spring immediately so the reader stays in control.
      scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -40 }));
      expect(follow.isActive()).toBe(false);
    } finally {
      follow.dispose();
      scroller.remove();
    }
  });

  it("keeps rapid activity labels readable inside EvieStableActivity", async () => {
    using _root = setupWeftRoot();

    function ActivityHarness() {
      const [step, setStep] = useState<"read" | "think" | "edit">("read");
      return (
        <div>
          <button type="button" onClick={() => setStep("think")}>
            to-think
          </button>
          <button type="button" onClick={() => setStep("edit")}>
            to-edit
          </button>
          <EvieStableActivity
            threadKey="env:thread-1"
            scope="group-1"
            activityKey={step === "think" ? "reasoning" : step}
            isThinking={step === "think"}
          >
            <span data-testid="activity-label">
              {step === "read" ? "Reading file" : step === "think" ? "Thinking" : "Editing file"}
            </span>
          </EvieStableActivity>
        </div>
      );
    }

    await using screen = await render(<ActivityHarness />, { router: false });
    await expect.element(screen.getByTestId("activity-label")).toHaveTextContent("Reading file");

    // A transient Thinking update right after a tool must not immediately flash over the tool.
    await userEvent.click(screen.getByRole("button", { name: "to-think" }));
    await expect.element(screen.getByTestId("activity-label")).toHaveTextContent("Reading file");
  });

  it("slides between gallery images with boundary stops, filmstrip names, and shared-element flight", async () => {
    using _root = setupWeftRoot();
    const makeSvg = (fill: string) =>
      `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><rect width="400" height="240" fill="${fill}"/></svg>`)}`;
    const images = [
      { src: makeSvg("#2563eb"), name: "first.svg" },
      { src: makeSvg("#16a34a"), name: "second.svg" },
    ];
    const strip = document.createElement("div");
    for (const img of images) {
      const thumb = document.createElement("img");
      thumb.src = img.src;
      thumb.width = 72;
      thumb.height = 44;
      strip.append(thumb);
    }
    document.body.append(strip);

    const onClose = vi.fn();
    try {
      await using _screen = await render(
        <ExpandedImageDialog
          preview={{ images, index: 0 }}
          thumbnail={strip.querySelector("img")}
          onClose={onClose}
        />,
        { router: false },
      );

      const prevBtn = page.getByRole("button", { name: "Previous media" });
      const nextBtn = page.getByRole("button", { name: "Next media" });
      await expect.element(prevBtn).toHaveAttribute("aria-disabled", "true");
      await expect.element(page.getByRole("img", { name: "first.svg" })).toBeVisible();

      // Filmstrip capsule shows both filenames and lets the user jump directly to the second image.
      const secondPill = page.getByRole("button", { name: "second.svg" });
      await expect.element(secondPill).toBeVisible();
      await userEvent.click(secondPill);

      await expect.element(page.getByRole("img", { name: "second.svg" })).toBeVisible();
      await expect.element(nextBtn).toHaveAttribute("aria-disabled", "true");

      // Wait for departing ghost slide cleanup, then Escape closes cleanly.
      await vi.waitFor(() =>
        expect(document.querySelectorAll('[data-slot="media-dialog-popup"] img')).toHaveLength(1),
      );
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    } finally {
      strip.remove();
    }
  });

  it("hides deleted viewed images cleanly when hideUnavailable is set", async () => {
    using _root = setupWeftRoot();
    await using screen = await render(
      <div data-testid="thumb-host">
        <ChatMarkdownImage
          src={null}
          sourceFailed
          hideUnavailable
          alt="deleted.png"
          copyMarkdown={undefined}
          standalone
          actionsSource={{ kind: "image", name: "deleted.png", src: null }}
        />
      </div>,
      { router: false },
    );
    expect(screen.getByTestId("thumb-host").element().children).toHaveLength(0);
  });
});
