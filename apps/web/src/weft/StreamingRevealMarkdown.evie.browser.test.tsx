import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import "./evie-streaming-reveal.css";
import ChatMarkdown from "../components/ChatMarkdown";
import { act, fakeTimers, render } from "../../test/render";
import { createMarkdownStream, createRevealer } from "./streamingTextReveal";

function finishRevealAnimations(container: ParentNode) {
  for (const span of container.querySelectorAll<HTMLSpanElement>(".dsr_tk")) {
    span.dispatchEvent(new AnimationEvent("animationend", { animationName: "dsrFade" }));
  }
}

async function advanceFrames(ms: number, stepMs = 16) {
  const steps = Math.ceil(ms / stepMs);
  for (let i = 0; i < steps; i += 1) {
    await act(async () => {
      vi.advanceTimersByTime(stepMs);
    });
  }
}

describe("createRevealer and createMarkdownStream", () => {
  it("wraps non-whitespace chars in .dsr_tk spans with staggered negative delays and unwraps on dsrFade end", async () => {
    using _timers = fakeTimers();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const frames: Array<{ active: number; revealed: number; done: boolean }> = [];
    const revealer = createRevealer(host, {
      decoder: createMarkdownStream(host),
      onFrame(frame) {
        frames.push({ active: frame.active, revealed: frame.revealed, done: frame.done });
      },
    });

    try {
      revealer.push("Hi there");
      revealer.end();
      await advanceFrames(450);

      const spans = [...host.querySelectorAll<HTMLSpanElement>(".dsr_tk")];
      expect(spans.map((span) => span.textContent).join("")).toBe("Hithere");
      expect(host.textContent).toBe("Hi there");
      for (const span of spans) {
        expect(span.style.animationDelay).toMatch(/^-\d+ms, -\d+ms$|^0ms, 0ms$/);
      }
      expect(frames.at(-1)?.done).toBe(false);

      finishRevealAnimations(host);
      await advanceFrames(32);

      expect(host.querySelectorAll(".dsr_tk")).toHaveLength(0);
      expect(host.textContent).toBe("Hi there");
      const paragraph = host.querySelector("p");
      expect(paragraph?.childNodes).toHaveLength(1);
      expect(frames.at(-1)?.done).toBe(true);
    } finally {
      revealer.dispose();
      host.remove();
    }
  });

  it("holds incomplete markdown markers and streams inline code, bold, bullets, and link labels cleanly", async () => {
    using _timers = fakeTimers();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const revealer = createRevealer(host, {
      decoder: createMarkdownStream(host, { lineBreaks: true, headingLevelOffset: 3 }),
    });

    try {
      // Feed half markers first so strict mode holds them until completed.
      revealer.push("##");
      await advanceFrames(200);
      expect(host.textContent).toBe("");

      revealer.push(
        " Heading\n- first **bold** and `code` with [guide](https://example.com/long/path)\n- second",
      );
      revealer.end();
      await advanceFrames(3500);
      finishRevealAnimations(host);
      await advanceFrames(32);

      const heading = host.querySelector("h2");
      expect(heading?.textContent).toBe("Heading");
      expect(heading?.getAttribute("aria-level")).toBe("5");
      expect(host.querySelector("strong")?.textContent).toBe("bold");
      expect(host.querySelector("code")?.textContent).toBe("code");
      expect(host.querySelector("[data-evie-reveal-link]")?.textContent).toBe("guide");
      expect(host.textContent).not.toContain("https://example.com/long/path");

      const items = [...host.querySelectorAll("ul > li")];
      expect(items).toHaveLength(2);
      expect(items[0]!.querySelector("br")).toBeNull();
      expect(items[1]!.textContent).toBe("second");
    } finally {
      revealer.dispose();
      host.remove();
    }
  });

  it("flushes mounted prefix as plain text without creating spans, then animates only appended delta", async () => {
    using _timers = fakeTimers();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const revealer = createRevealer(host, {
      decoder: createMarkdownStream(host),
    });

    try {
      revealer.push("Already visible ");
      revealer.flush();
      expect(host.querySelectorAll(".dsr_tk")).toHaveLength(0);
      expect(host.textContent).toBe("Already visible ");

      revealer.push("new!");
      revealer.end();
      await advanceFrames(350);

      const spans = [...host.querySelectorAll<HTMLSpanElement>(".dsr_tk")];
      expect(spans.map((span) => span.textContent).join("")).toBe("new!");
      expect(host.textContent).toBe("Already visible new!");
    } finally {
      revealer.dispose();
      host.remove();
    }
  });
});

describe("ChatMarkdown characterReveal integration", () => {
  it("applies exact dsrFade 440ms + dsrBlur 260ms animations without transform and binds CJK closing punctuation", async () => {
    using _timers = fakeTimers();
    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text=""
        isStreaming
        streamingId="css-anim-check"
        characterReveal
      />,
    );

    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text="好的，开始。"
        isStreaming
        streamingId="css-anim-check"
        characterReveal
      />,
    );
    await advanceFrames(400);

    const spans = [...screen.container.querySelectorAll<HTMLSpanElement>(".dsr_tk")];
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.map((node) => node.textContent)).toEqual(["好", "的，", "开", "始。"]);
    const style = getComputedStyle(spans[0]!);
    expect(style.animationName).toBe("dsrFade, dsrBlur");
    expect(style.animationDuration).toBe("0.44s, 0.26s");
    expect(style.transform).toBe("none");
  });

  it("reveals multi-paragraph streams sequentially without parallel typing and settles via timeout fallback", async () => {
    using _timers = fakeTimers();
    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text=""
        isStreaming
        streamingId="sequential-blocks"
        characterReveal
      />,
    );

    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text={"First paragraph text here.\n\nSecond paragraph follows."}
        isStreaming={false}
        streamingId="sequential-blocks"
        characterReveal
      />,
    );

    // Midway through the first paragraph, the second paragraph has not started revealing yet.
    await advanceFrames(350);
    expect(screen.container.querySelectorAll("[data-evie-reveal-block]")).toHaveLength(1);
    expect(screen.container.textContent).not.toContain("Second");

    // Advance past all characters and blur settle grace without dispatching animationend:
    // the frame-clock fallback guarantees settlement back to formal Markdown.
    await advanceFrames(4500);
    expect(screen.container.querySelector("[data-evie-reveal-block]")).toBeNull();
    expect(screen.container.querySelectorAll(".dsr_tk")).toHaveLength(0);
    const paragraphs = [...screen.container.querySelectorAll("p")].map((node) => node.textContent);
    expect(paragraphs).toEqual(["First paragraph text here.", "Second paragraph follows."]);
  });

  it("does not replay or spawn reveal spans for completed history messages", async () => {
    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text={"# Title\n\nHistory **message**."}
        isStreaming={false}
        streamingId="history-msg"
        characterReveal
      />,
    );

    expect(screen.container.querySelectorAll(".dsr_tk")).toHaveLength(0);
    expect(screen.container.querySelector("[data-evie-reveal-block]")).toBeNull();
    expect(screen.container.querySelector("h1")?.textContent).toBe("Title");
    expect(screen.container.querySelector("strong")?.textContent).toBe("message");
  });

  it("animates a new reply that arrives in one chunk, but never replays it on remount", async () => {
    using _timers = fakeTimers();
    // Providers often deliver a whole paragraph at once, so the row's first mount already has text.
    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Whole chunk"
        isStreaming
        streamingId="one-chunk-stream"
        characterReveal
      />,
    );
    await advanceFrames(120);
    const spans = [...screen.container.querySelectorAll<HTMLSpanElement>(".dsr_tk")];
    expect(spans.length).toBeGreaterThan(0);
    expect(spans[0]?.textContent).toBe("W");

    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Whole chunk delta"
        isStreaming
        streamingId="one-chunk-stream"
        characterReveal
      />,
    );
    await advanceFrames(1500);

    // A thread switch or virtualized scroll remounts the row: what was shown stays still.
    await using remounted = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Whole chunk delta"
        isStreaming
        streamingId="one-chunk-stream"
        characterReveal
      />,
    );
    await advanceFrames(200);
    expect(remounted.container.querySelectorAll(".dsr_tk")).toHaveLength(0);
    expect(remounted.container.textContent).toContain("Whole chunk delta");

    await remounted.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Whole chunk delta more"
        isStreaming
        streamingId="one-chunk-stream"
        characterReveal
      />,
    );
    await advanceFrames(1500);
    const later = [...remounted.container.querySelectorAll<HTMLSpanElement>(".dsr_tk")];
    expect(later.map((span) => span.textContent).join("")).toBe("more");
  });

  it("renders complex blocks formally while streaming and settles back to full Markdown when done", async () => {
    using _timers = fakeTimers();
    const initial = "";
    const mid =
      "## Setup\n\nRead [docs][ref].\n\n```ts\nconst answer = 42;\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n";
    const final = `${mid}## Setup\n\nClosing **summary**.\n\n[ref]: https://example.com/docs`;

    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text={initial}
        isStreaming
        streamingId="mixed-stream"
        characterReveal
      />,
    );

    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text={mid}
        isStreaming
        streamingId="mixed-stream"
        characterReveal
      />,
    );
    await advanceFrames(2500);
    finishRevealAnimations(screen.container);
    await advanceFrames(64);

    // Code block and table stay rendered as formal Markdown elements during streaming.
    expect(screen.container.querySelector("table")).not.toBeNull();
    expect(screen.container.querySelector(".chat-markdown-codeblock, pre")).not.toBeNull();

    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text={final}
        isStreaming={false}
        streamingId="mixed-stream"
        characterReveal
      />,
    );
    await advanceFrames(2500);
    finishRevealAnimations(screen.container);
    await advanceFrames(64);

    expect(screen.container.querySelector("[data-evie-reveal-block]")).toBeNull();
    expect(screen.container.querySelectorAll(".dsr_tk")).toHaveLength(0);

    // Final DOM matches stock ChatMarkdown without characterReveal, including duplicate heading slugs and reference links.
    const headings = [...screen.container.querySelectorAll("h2")].map((node) => node.id);
    expect(headings).toEqual(["user-content-setup", "user-content-setup-1"]);
    const link = screen.container.querySelector<HTMLAnchorElement>(
      'a[href="https://example.com/docs"]',
    );
    expect(link?.textContent).toBe("docs");
    expect(screen.container.querySelector("strong")?.textContent).toBe("summary");
    expect(screen.container.querySelector("table")).not.toBeNull();
  });

  it("bypasses character reveal completely when prefers-reduced-motion is reduce", async () => {
    using _timers = fakeTimers();
    const originalMatchMedia = window.matchMedia.bind(window);
    using _matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
      if (query === "(prefers-reduced-motion: reduce)") {
        return {
          matches: true,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        } as unknown as MediaQueryList;
      }
      return originalMatchMedia(query);
    });

    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text=""
        isStreaming
        streamingId="reduced-stream"
        characterReveal
      />,
    );

    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Instant text without blur"
        isStreaming
        streamingId="reduced-stream"
        characterReveal
      />,
    );
    await advanceFrames(200);

    expect(screen.container.querySelector("[data-evie-reveal-block]")).toBeNull();
    expect(screen.container.querySelectorAll(".dsr_tk")).toHaveLength(0);
    expect(screen.container.textContent).toContain("Instant text without blur");
  });

  it("adapts --dsr-from across light and dark themes and disables prose block fade under data-streaming-reveal", async () => {
    using _timers = fakeTimers();
    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text={"Hello"}
        isStreaming
        streamingId="theme-stream"
        characterReveal
      />,
    );
    await advanceFrames(60);

    const root = screen.container.querySelector<HTMLElement>(".chat-markdown")!;
    expect(root.hasAttribute("data-streaming-reveal")).toBe(true);
    const lightFrom = getComputedStyle(document.documentElement)
      .getPropertyValue("--dsr-from")
      .trim();
    expect(lightFrom).not.toBe("");

    document.documentElement.classList.add("dark");
    try {
      const darkFrom = getComputedStyle(document.documentElement)
        .getPropertyValue("--dsr-from")
        .trim();
      expect(darkFrom).not.toBe("");
      expect(darkFrom).not.toBe(lightFrom);

      const proseBlock = root.firstElementChild;
      expect(proseBlock).not.toBeNull();
      expect(getComputedStyle(proseBlock!).transitionProperty).toBe("none");
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("renders standard markdown without .dsr_tk when characterReveal is disabled and switches cleanly mid-stream", async () => {
    using _timers = fakeTimers();
    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Disabled from start"
        isStreaming
        streamingId="toggle-off-start"
        characterReveal={false}
      />,
    );
    await advanceFrames(300);

    expect(
      screen.container.querySelector(".chat-markdown")?.hasAttribute("data-streaming-reveal"),
    ).toBe(false);
    expect(screen.container.querySelector("[data-evie-reveal-block]")).toBeNull();
    expect(screen.container.querySelectorAll(".dsr_tk")).toHaveLength(0);
    expect(screen.container.textContent).toContain("Disabled from start");

    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text=""
        isStreaming
        streamingId="toggle-mid-stream"
        characterReveal
      />,
    );
    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Streaming **bold** words"
        isStreaming
        streamingId="toggle-mid-stream"
        characterReveal
      />,
    );
    await advanceFrames(300);
    expect(screen.container.querySelectorAll(".dsr_tk").length).toBeGreaterThan(0);

    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Streaming **bold** words"
        isStreaming
        streamingId="toggle-mid-stream"
        characterReveal={false}
      />,
    );
    await advanceFrames(100);

    expect(
      screen.container.querySelector(".chat-markdown")?.hasAttribute("data-streaming-reveal"),
    ).toBe(false);
    expect(screen.container.querySelector("[data-evie-reveal-block]")).toBeNull();
    expect(screen.container.querySelectorAll(".dsr_tk")).toHaveLength(0);
    expect(screen.container.querySelector("strong")?.textContent).toBe("bold");
    expect(screen.container.textContent).toContain("Streaming bold words");

    // Re-enabling after the stream has finished should not replay blur spans on settled text.
    await screen.rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Streaming **bold** words"
        isStreaming={false}
        streamingId="toggle-mid-stream"
        characterReveal
      />,
    );
    await advanceFrames(200);
    expect(screen.container.querySelectorAll(".dsr_tk")).toHaveLength(0);
    expect(screen.container.textContent).toContain("Streaming bold words");
  });
});
