import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";

import { composerTargetKey, DraftId } from "../../composerDraftStore";
import { composerCommandKeyHandler } from "./composerCommandKey";

function setup(prompt: string, composerRichTextEnabled: boolean) {
  const applyPromptReplacement = vi.fn(() => true);
  const submitComposer = vi.fn();
  const input: Parameters<typeof composerCommandKeyHandler>[0] = {
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
    }),
    sendShortcut: "enter",
    composerRichTextEnabled,
    routeKind: "draft",
    phase: "ready",
    canSteer: true,
    followUpBehavior: "queue",
    isSoftwareKeyboardOpen: false,
    isLiteralPendingAnswer: false,
    readPromptHistory: () => ({ entries: [], earlier: null }),
    canRecallPromptHistory: () => false,
    pendingPromptHistoryRef: { current: null },
    promptHistoryPositionRef: { current: null },
    composerDraftTarget: DraftId.make("draft"),
    promptRef: { current: prompt },
    composerEditorRef: {
      current: {
        focus: vi.fn(),
        focusAt: vi.fn(),
        focusAtEnd: vi.fn(),
        pasteAtCodeBlockEnd: () => false,
        readSelectionRange: () => ({ start: prompt.length, end: prompt.length }),
        captureAttachmentInsertion: () => undefined,
        requestCitationComment: vi.fn(),
        readSnapshot: () => ({
          value: prompt,
          cursor: prompt.length,
          expandedCursor: prompt.length,
          contextIds: [],
        }),
        isCaretOnVisualEdge: () => false,
      },
    },
    composerMenuItemsRef: { current: [] },
    activeComposerMenuItemRef: { current: null },
    setComposerDraftPrompt: vi.fn(),
    setComposerDraftThreadContexts: vi.fn(),
    setComposerDraftEnvironmentContexts: vi.fn(),
    setComposerCursor: vi.fn(),
    setComposerTrigger: vi.fn(),
    setComposerHighlightedItemId: vi.fn(),
    dismissComposerTrigger: vi.fn(),
    nudgeComposerMenuHighlight: vi.fn(),
    onSelectComposerItem: vi.fn(),
    resolveActiveComposerTrigger: () => ({ trigger: null }),
    readComposerSnapshot: () => ({ value: prompt }),
    applyPromptReplacement,
    submitComposer,
    promptSuggestion: null,
    dismissPromptSuggestion: vi.fn(),
  };
  return {
    input,
    onKey: composerCommandKeyHandler(input),
    applyPromptReplacement,
    submitComposer,
  };
}

function keyEvent(key: string, shiftKey: boolean) {
  return { key, shiftKey, ctrlKey: false, metaKey: false, altKey: false } as KeyboardEvent;
}

describe.each([false, true])("composer list keys (rich text: %s)", (richText) => {
  it.each([
    { prompt: "1. item", key: "Enter", shift: true },
    { prompt: "1. item", key: "Tab", shift: false },
    { prompt: "  1. item", key: "Tab", shift: true },
  ])("edits lists only in rich text for $key on $prompt", ({ prompt, key, shift }) => {
    const { onKey, applyPromptReplacement, submitComposer } = setup(prompt, richText);
    onKey(key, keyEvent(key, shift));
    expect(applyPromptReplacement).toHaveBeenCalledTimes(richText ? 1 : 0);
    expect(submitComposer).not.toHaveBeenCalled();
  });
});

it("keeps ArrowUp in the editor after a recalled prompt changes outside the editor", () => {
  const { input } = setup("Edited prompt", true);
  const load = vi.fn(() => Promise.resolve());
  const onKey = composerCommandKeyHandler({
    ...input,
    canRecallPromptHistory: () => true,
    readPromptHistory: () => ({ entries: [], earlier: { cursor: "older", load } }),
    promptHistoryPositionRef: {
      current: {
        targetKey: composerTargetKey(input.composerDraftTarget),
        position: { entryId: "last-loaded-prompt", recalled: "Original prompt" },
      },
    },
  });

  const handled = onKey("ArrowUp", keyEvent("ArrowUp", false));
  input.pendingPromptHistoryRef.current = null;

  expect(load).not.toHaveBeenCalled();
  expect(handled).toBe(false);
});

describe("prompt suggestion Tab and Escape handling", () => {
  it("accepts an empty-box suggestion and notifies the accept callback", () => {
    const { input, applyPromptReplacement } = setup("", true);
    const onAcceptPromptSuggestion = vi.fn();
    const onKey = composerCommandKeyHandler({
      ...input,
      promptSuggestion: "Run the test suite",
      onAcceptPromptSuggestion,
    });

    const handled = onKey("Tab", keyEvent("Tab", false));
    expect(handled).toBe(true);
    expect(onAcceptPromptSuggestion).toHaveBeenCalledWith({
      draft: "",
      remainder: "Run the test suite",
    });
    expect(applyPromptReplacement).toHaveBeenCalledWith(0, 0, "Run the test suite");
  });

  it("appends only the remaining suffix when draft matches the suggestion prefix and caret is at end", () => {
    const { input, applyPromptReplacement } = setup("run ", true);
    const onAcceptPromptSuggestion = vi.fn();
    const onKey = composerCommandKeyHandler({
      ...input,
      promptSuggestion: "Run the test suite",
      onAcceptPromptSuggestion,
    });

    const handled = onKey("Tab", keyEvent("Tab", false));
    expect(handled).toBe(true);
    expect(onAcceptPromptSuggestion).toHaveBeenCalledWith({
      draft: "run ",
      remainder: "the test suite",
    });
    expect(applyPromptReplacement).toHaveBeenCalledWith(4, 4, "the test suite");
  });

  it("does not accept prefix continuation when caret is in the middle of the draft", () => {
    const { input, applyPromptReplacement } = setup("run ", true);
    const onKey = composerCommandKeyHandler({
      ...input,
      promptSuggestion: "Run the test suite",
      composerEditorRef: {
        current: {
          ...input.composerEditorRef.current!,
          readSelectionRange: () => ({ start: 2, end: 2 }),
        },
      },
    });

    const handled = onKey("Tab", keyEvent("Tab", false));
    expect(handled).toBe(false);
    expect(applyPromptReplacement).not.toHaveBeenCalled();
  });

  it("dismisses a prefix-matching suggestion on Escape", () => {
    const { input } = setup("run ", true);
    const dismissPromptSuggestion = vi.fn();
    const onKey = composerCommandKeyHandler({
      ...input,
      promptSuggestion: "Run the test suite",
      dismissPromptSuggestion,
    });

    expect(onKey("Escape", keyEvent("Escape", false))).toBe(true);
    expect(dismissPromptSuggestion).toHaveBeenCalledOnce();
  });
});
