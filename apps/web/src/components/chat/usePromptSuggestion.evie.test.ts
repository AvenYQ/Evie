import { describe, expect, it } from "vite-plus/test";

import { promptSuggestionRemainder, promptSuggestionToAccept } from "./usePromptSuggestion";

describe("promptSuggestionRemainder / promptSuggestionToAccept", () => {
  it("returns full suggestion for an empty draft and remaining suffix for matching prefixes", () => {
    expect(promptSuggestionRemainder("Animate my landing page", "")).toBe(
      "Animate my landing page",
    );
    expect(promptSuggestionRemainder("Animate my landing page", "animate my ")).toBe(
      "landing page",
    );
    expect(promptSuggestionRemainder("帮我把这套动效接进源码", "帮我把这套")).toBe("动效接进源码");
    expect(promptSuggestionToAccept("Run the tests", "run ")).toBe("the tests");
  });

  it("returns null when draft does not match, equals full suggestion, or contains newlines", () => {
    expect(promptSuggestionRemainder(null, "")).toBeNull();
    expect(promptSuggestionRemainder("Run the tests", "Fix")).toBeNull();
    expect(promptSuggestionRemainder("Run the tests", "Run the tests")).toBeNull();
    expect(promptSuggestionRemainder("Run the tests", "Run\n")).toBeNull();
  });
});
