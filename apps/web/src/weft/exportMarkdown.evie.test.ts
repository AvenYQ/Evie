import { describe, expect, it } from "vite-plus/test";

import { buildAssistantReplyMarkdownFilename } from "./exportMarkdown";

describe("exportMarkdown", () => {
  const fixedDate = new Date(2026, 11, 9, 14, 25);

  it("preserves Chinese and English headings in sanitized Markdown filenames", () => {
    expect(
      buildAssistantReplyMarkdownFilename(
        "## 架构复核：更新器优化方案\n\n这里是详细正文内容。",
        fixedDate,
      ),
    ).toBe("架构复核：更新器优化方案-20261209-1425.md");

    expect(
      buildAssistantReplyMarkdownFilename(
        "# [Release Notes](https://example.com) / macOS *v2*\n\nBody text.",
        fixedDate,
      ),
    ).toBe("Release-Notes-macOS-v2-20261209-1425.md");
  });

  it("falls back cleanly when markdown only contains punctuation or fences", () => {
    expect(buildAssistantReplyMarkdownFilename('```\n```\n///:::*?"<>|', fixedDate)).toBe(
      "evie-reply-20261209-1425.md",
    );
    expect(buildAssistantReplyMarkdownFilename("...hidden .env config", fixedDate)).toBe(
      "hidden-.env-config-20261209-1425.md",
    );
  });
});
