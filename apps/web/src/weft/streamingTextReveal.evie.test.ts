import { describe, expect, it } from "vite-plus/test";

import {
  REVEAL_MAX_BOOST,
  REVEAL_RAMP_MS,
  REVEAL_RATE,
  classifyRevealBlock,
  computeRevealSpeed,
  splitStreamingRevealBlocks,
} from "./streamingTextReveal";

describe("splitStreamingRevealBlocks", () => {
  it("keeps closed prefixes monotonic and lossless at every streamed character", () => {
    const samples = [
      "# Title\n\nFirst paragraph with `code` and **bold**.\n\nSecond paragraph.",
      "Intro line\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nClosing prose.",
      "Before\n\n| Col A | Col B |\n| --- | --- |\n| 1 | 2 |\n\nAfter table.",
      "Header\n\n- item one\n- item two\n\nNext paragraph.",
      "Lead\n\n★ Insight ──────────\nLine 1\n\nLine 2\n──────────\n\nTail.",
      "Math intro\n\n$$\nx = 1\n\ny = 2\n$$\n\nMath outro.",
    ];

    for (const full of samples) {
      let previousClosed: ReadonlyArray<{ start: number; end: number; source: string }> = [];
      for (let len = 1; len <= full.length; len += 1) {
        const prefix = full.slice(0, len);
        const blocks = splitStreamingRevealBlocks(prefix);
        expect(blocks.map((block) => block.source).join("")).toBe(prefix);

        for (let i = 0; i < previousClosed.length; i += 1) {
          const prev = previousClosed[i]!;
          const curr = blocks[i]!;
          expect(curr.start).toBe(prev.start);
          expect(curr.end).toBe(prev.end);
          expect(curr.source).toBe(prev.source);
        }

        previousClosed = blocks.slice(0, -1).map(({ start, end, source }) => ({
          start,
          end,
          source,
        }));
      }
    }
  });

  it("splits fences adjacent to prose without requiring a blank line", () => {
    const blocks = splitStreamingRevealBlocks("Here is code:\n```ts\nconst x = 1;\n```\n\nDone.");
    expect(blocks.map((block) => ({ kind: block.kind, source: block.source }))).toEqual([
      { kind: "reveal", source: "Here is code:\n" },
      { kind: "markdown", source: "```ts\nconst x = 1;\n```\n\n" },
      { kind: "reveal", source: "Done." },
    ]);
  });

  it("keeps blank lines inside fenced code blocks and insight callouts intact", () => {
    const blocks = splitStreamingRevealBlocks("```js\na()\n\nb()\n```\n\nAfter");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.kind).toBe("markdown");
    expect(blocks[0]!.source).toBe("```js\na()\n\nb()\n```\n\n");
    expect(blocks[1]!.kind).toBe("reveal");
    expect(blocks[1]!.source).toBe("After");
  });

  it("returns empty array for empty text", () => {
    expect(splitStreamingRevealBlocks("")).toEqual([]);
  });
});

describe("classifyRevealBlock", () => {
  it.each([
    "Plain prose paragraph with **bold** and `inline code`.",
    "## Section heading",
    "- bullet one\n- bullet two",
    "Read [the guide](https://example.com/docs) for details.",
  ])("classifies simple prose block as reveal: %j", (source) => {
    expect(classifyRevealBlock(source)).toBe("reveal");
  });

  it.each([
    "```ts\nconst a = 1;\n```",
    "~~~\ncode\n~~~",
    "| a | b |\n| - | - |\n| 1 | 2 |",
    "> quoted line",
    "1. ordered item",
    "- [ ] unchecked task",
    "  - nested bullet",
    "---",
    "<details><summary>Open</summary></details>",
    "$$\nx^2\n$$",
    "![preview](image.png)",
    "★ Insight ─────\nnote\n─────",
    "    indented code block",
    "   \n\n  ",
  ])("classifies complex or blank block as markdown: %j", (source) => {
    expect(classifyRevealBlock(source)).toBe("markdown");
  });
});

describe("computeRevealSpeed", () => {
  it("starts at 35% of base rate at t=0 and ramps to 100% by 700ms", () => {
    expect(computeRevealSpeed({ elapsedMs: 0, pendingChars: 20, ended: true })).toBeCloseTo(
      REVEAL_RATE * 0.35,
      5,
    );
    expect(
      computeRevealSpeed({ elapsedMs: REVEAL_RAMP_MS, pendingChars: 20, ended: true }),
    ).toBeCloseTo(REVEAL_RATE, 5);
  });

  it("boosts speed when backlog exceeds 0.8s and caps at 6x", () => {
    const noBoost = computeRevealSpeed({
      elapsedMs: REVEAL_RAMP_MS,
      pendingChars: 32,
      ended: true,
    });
    expect(noBoost).toBeCloseTo(REVEAL_RATE, 5);

    const mediumBoost = computeRevealSpeed({
      elapsedMs: REVEAL_RAMP_MS,
      pendingChars: 112,
      ended: true,
    });
    // backlog = 112 / 40 = 2.8s -> 1 + (2.8 - 0.8) * 0.9 = 2.8x
    expect(mediumBoost).toBeCloseTo(REVEAL_RATE * 2.8, 5);

    const cappedBoost = computeRevealSpeed({
      elapsedMs: REVEAL_RAMP_MS,
      pendingChars: 2000,
      ended: true,
    });
    expect(cappedBoost).toBeCloseTo(REVEAL_RATE * REVEAL_MAX_BOOST, 5);
  });

  it("slows down below 6 remaining chars while streaming, but keeps full speed after stream end", () => {
    const liveTail = computeRevealSpeed({
      elapsedMs: REVEAL_RAMP_MS,
      pendingChars: 3,
      ended: false,
    });
    expect(liveTail).toBeCloseTo(REVEAL_RATE * (3 / 6 + 0.25), 5);

    const endedTail = computeRevealSpeed({
      elapsedMs: REVEAL_RAMP_MS,
      pendingChars: 3,
      ended: true,
    });
    expect(endedTail).toBeCloseTo(REVEAL_RATE, 5);
  });
});
