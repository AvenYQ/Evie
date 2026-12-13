import { describe, expect, it } from "vite-plus/test";

import { sanitizePromptSuggestion, sanitizeThreadTitle } from "./textGenerationUtils.ts";

describe("sanitizeThreadTitle", () => {
  it.each([{ raw: '"Fix login redirect"', expected: "Fix login redirect" }])(
    "unwraps only a quote pair around the whole title: $raw",
    ({ raw, expected }) => {
      expect(sanitizeThreadTitle(raw)).toBe(expected);
    },
  );

  it("does not split a flag at the truncation point", () => {
    const prefix = "a".repeat(115);
    expect(sanitizeThreadTitle(`${prefix}🇺🇸 and more words`)).toBe(`${prefix}...`);
  });
});

describe("sanitizePromptSuggestion", () => {
  it("normalizes whitespace and unwraps surrounding quotes", () => {
    expect(sanitizePromptSuggestion('  "帮我补一下\n单元测试"  ')).toBe("帮我补一下 单元测试");
    expect(sanitizePromptSuggestion("“Run the test suite”")).toBe("Run the test suite");
    expect(sanitizePromptSuggestion("`git diff --stat`")).toBe("git diff --stat");
  });

  it("drops empty, placeholder, delegated-notice, and overly long suggestions", () => {
    expect(sanitizePromptSuggestion(null)).toBeNull();
    expect(sanitizePromptSuggestion("   ")).toBeNull();
    expect(sanitizePromptSuggestion("null")).toBeNull();
    expect(sanitizePromptSuggestion("None")).toBeNull();
    expect(sanitizePromptSuggestion("Delegated task completed successfully")).toBeNull();
    expect(sanitizePromptSuggestion("a".repeat(201))).toBeNull();
  });
});
