import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "./evie-assist.css";

import { render } from "../../test/render";
import { EvieReadingFontRow } from "./EvieReadingFontRow";
import { ComposerAtmosphereSettings } from "../product/ComposerAtmosphereSettings";
import { EvieAssistSettings } from "../product/EvieAssistSettings";
import { TEXT_GENERATOR_PRESETS, textGeneratorBrand } from "../textGenerators";
import { ComposerAtmospherePreview } from "./ComposerAtmospherePreview";
import {
  getComposerAtmosphereConfig,
  resetComposerAtmosphereConfigForTests,
} from "./composerAtmosphereConfig";
import { ComposerPromptEnhancerButton, useComposerPromptEnhancer } from "./ComposerPromptEnhancer";
import {
  EvieTranslatedInlineLabel,
  EvieTranslatedThinkingEntry,
  splitThinkingBlocks,
} from "./EvieTranslatedContent";
import { DEFAULT_COMPOSER_ATMOSPHERE_CONFIG } from "./composerAtmosphereConfig";
import {
  clearEvieTranslationCache,
  type EvieAssistTransport,
  getEvieTranslationCacheCount,
  setEvieAssistTransportForTest,
} from "./evieAssistClient";
import {
  resetEvieAssistConfig,
  resolveDedicatedAssistModelSelectionForEnvironment,
  setDedicatedAssistModelSelection,
  updateEvieAssistConfig,
} from "./evieAssistConfig";

const envId = EnvironmentId.make("env-evie-assist-test");
const projectId = ProjectId.make("project-evie-assist-test");
const threadId = ThreadId.make("thread-evie-assist-test");

function createAssistScope(transport?: EvieAssistTransport): Disposable {
  clearEvieTranslationCache();
  resetEvieAssistConfig();
  setEvieAssistTransportForTest(transport ?? null);
  return {
    [Symbol.dispose]() {
      setEvieAssistTransportForTest(null);
      clearEvieTranslationCache();
      resetEvieAssistConfig();
    },
  };
}

function PromptEnhancerHarness({ initialDraft }: { readonly initialDraft: string }) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(draft);
  const formRef = useRef<HTMLFormElement>(null);

  const replacePrompt = (start: number, end: number, replacement: string) => {
    const next = `${draftRef.current.slice(0, start)}${replacement}${draftRef.current.slice(end)}`;
    draftRef.current = next;
    setDraft(next);
  };

  const controller = useComposerPromptEnhancer({
    environmentId: envId,
    projectId,
    threadId,
    sessionKey: "harness:1",
    prompt: draft,
    promptRef: draftRef,
    formRef,
    disabled: false,
    onReplacePrompt: replacePrompt,
  });

  return (
    <form ref={formRef} data-chat-composer-form="true" className="w-[520px] p-4">
      <div
        data-chat-composer-main-surface="true"
        className="rounded-xl border border-border bg-card p-3"
      >
        <textarea
          aria-label="Draft prompt"
          value={draft}
          onChange={(event) => {
            draftRef.current = event.currentTarget.value;
            setDraft(event.currentTarget.value);
          }}
          className="w-full bg-transparent text-sm outline-none"
        />
        <div className="mt-2 flex justify-end">
          <ComposerPromptEnhancerButton controller={controller} />
        </div>
      </div>
    </form>
  );
}

describe("Evie assist browser suite", () => {
  it("enhances prompts in place via button or Option+Shift+E and restores original losslessly", async () => {
    const enhanceMock = vi.fn(async () => ({
      enhanced:
        "Refactor `sidebarRadar.ts` to keep the sidebar borderless and run Chromium verification.",
      contextTags: ["AGENTS.md", "git", "history"],
    }));
    using _scope = createAssistScope({
      enhancePrompt: enhanceMock,
      translate: vi.fn(async () => ({ translated: "" })),
    });

    await using _screen = await render(<PromptEnhancerHarness initialDraft="fix sidebar glow" />);

    const textarea = page.getByLabelText("Draft prompt");
    const button = page.getByRole("button", { name: "Enhance prompt" });
    await expect.element(button).toBeVisible();

    await userEvent.click(button);

    await expect
      .element(textarea)
      .toHaveValue(
        "Refactor `sidebarRadar.ts` to keep the sidebar borderless and run Chromium verification.",
      );
    // All enhancer controls stay inline in the bottom-right corner — no full-width banner row.
    expect(document.querySelector("[data-weft-prompt-enhance-banner]")).toBeNull();
    const restoreBtn = page.getByRole("button", { name: "Restore original" });
    await expect.element(restoreBtn).toBeVisible();
    expect(enhanceMock).toHaveBeenCalledTimes(1);

    // Reverse path: restore exact original draft.
    await userEvent.click(restoreBtn);
    await expect.element(textarea).toHaveValue("fix sidebar glow");
    await expect.element(restoreBtn).not.toBeInTheDocument();

    // Keyboard shortcut Option+Shift+E (Alt+Shift+E with KeyE code).
    const textareaEl = textarea.element() as HTMLTextAreaElement;
    textareaEl.focus();
    textareaEl.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "´",
        code: "KeyE",
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    await expect
      .element(textarea)
      .toHaveValue(
        "Refactor `sidebarRadar.ts` to keep the sidebar borderless and run Chromium verification.",
      );
    expect(enhanceMock).toHaveBeenCalledTimes(2);
  });

  it("shows a compact inline unchanged pill beside the enhance button instead of failing silently", async () => {
    const unchangedMock = vi.fn(async () => ({
      enhanced: "fix sidebar glow",
      contextTags: ["AGENTS.md"],
    }));
    using _scope = createAssistScope({
      enhancePrompt: unchangedMock,
      translate: vi.fn(async () => ({ translated: "" })),
    });

    await using _screen = await render(<PromptEnhancerHarness initialDraft="fix sidebar glow" />);

    await userEvent.click(page.getByRole("button", { name: "Enhance prompt" }));
    expect(unchangedMock).toHaveBeenCalledTimes(1);
    const unchangedPill = page.getByRole("button", { name: "No change" });
    await expect.element(unchangedPill).toBeVisible();
    await userEvent.click(unchangedPill);
    await expect.element(unchangedPill).not.toBeInTheDocument();
  });

  it("translates thinking traces in bilingual and translated-only modes with local cache and step hover original", async () => {
    const translateMock = vi.fn(async (_env, input) => ({
      translated:
        input.kind === "step"
          ? "正在检查 `ComposerAtmosphere.ts` 中的接缝坐标"
          : "正在检查 `ComposerAtmosphere.ts` 中的审批弧光坐标，确保与抽屉接缝对齐。",
    }));
    using _scope = createAssistScope({
      enhancePrompt: vi.fn(async () => ({ enhanced: "", contextTags: [] })),
      translate: translateMock,
    });

    // Disabled by default -> 0 RPC calls.
    {
      await using _off = await render(
        <EvieTranslatedThinkingEntry
          environmentId={envId}
          text="Inspecting `ComposerAtmosphere.ts` seam coordinates to align the approval arc."
          cwd={undefined}
          threadRef={undefined}
          skills={undefined}
          isStreaming={false}
          streamingId="think-1"
          headingLevelOffset={2}
          onUseArtifactTemplate={undefined}
          onImageExpand={undefined}
        />,
      );
      await expect.element(page.getByText(/Inspecting/)).toBeVisible();
      expect(translateMock).toHaveBeenCalledTimes(0);
    }

    // Enabled in bilingual mode.
    updateEvieAssistConfig({
      thinkingTranslationEnabled: true,
      stepSummaryTranslationEnabled: true,
      translationDisplayMode: "bilingual",
      translationTargetLocale: "zh",
    });

    {
      await using _bilingual = await render(
        <div className="space-y-3 p-4">
          <EvieTranslatedThinkingEntry
            environmentId={envId}
            text="Inspecting `ComposerAtmosphere.ts` seam coordinates to align the approval arc."
            cwd={undefined}
            threadRef={undefined}
            skills={undefined}
            isStreaming={false}
            streamingId="think-2"
            headingLevelOffset={2}
            onUseArtifactTemplate={undefined}
            onImageExpand={undefined}
          />
          <EvieTranslatedInlineLabel
            environmentId={envId}
            kind="step"
            text="Checking seam coordinates in ComposerAtmosphere.ts"
            render={(displayText) => <span>{displayText}</span>}
          />
        </div>,
      );
      await expect.element(page.getByText(/审批弧光坐标/)).toBeVisible();
      await expect.element(page.getByText(/Inspecting/)).toBeVisible();
      await expect
        .element(page.getByText(/正在检查 `ComposerAtmosphere.ts` 中的接缝坐标/))
        .toBeVisible();

      const inlineEl = document.querySelector('[data-weft-inline-translated="step"]');
      expect(inlineEl?.getAttribute("data-weft-original-text")).toBe(
        "Checking seam coordinates in ComposerAtmosphere.ts",
      );
      expect(translateMock).toHaveBeenCalledTimes(2);
      expect(getEvieTranslationCacheCount()).toBe(2);
    }

    // Translated-only mode uses cached translation (still 2 calls) and supports Show original toggle.
    updateEvieAssistConfig({ translationDisplayMode: "translated-only" });
    {
      await using _only = await render(
        <EvieTranslatedThinkingEntry
          environmentId={envId}
          text="Inspecting `ComposerAtmosphere.ts` seam coordinates to align the approval arc."
          cwd={undefined}
          threadRef={undefined}
          skills={undefined}
          isStreaming={false}
          streamingId="think-3"
          headingLevelOffset={2}
          onUseArtifactTemplate={undefined}
          onImageExpand={undefined}
        />,
      );
      await expect.element(page.getByText(/审批弧光坐标/)).toBeVisible();
      expect(translateMock).toHaveBeenCalledTimes(2);

      await userEvent.click(page.getByRole("button", { name: "Show original" }));
      await expect.element(page.getByText(/Inspecting/)).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Show translation" }));
      await expect.element(page.getByText(/审批弧光坐标/)).toBeVisible();
    }
  });

  it("renders interactive live atmosphere studio preview, Gemini preset recognition, and Evie Assist latency probe", async () => {
    const benchmarkMock = vi.fn(async () => ({
      enhance: {
        instanceId: "gemini",
        model: "models/gemini-3.8-flash",
        durationMs: 1580,
        ok: true,
      },
      translate: {
        instanceId: "gemini",
        model: "models/gemini-3.5-flash-lite",
        durationMs: 510,
        ok: true,
      },
    }));
    using _scope = createAssistScope({
      enhancePrompt: vi.fn(async () => ({ enhanced: "", contextTags: [] })),
      translate: vi.fn(async () => ({ translated: "" })),
      benchmark: benchmarkMock,
    });
    expect(
      TEXT_GENERATOR_PRESETS.some(
        (preset) =>
          preset.id === "gemini" &&
          preset.baseUrl === "https://generativelanguage.googleapis.com/v1beta/openai",
      ),
    ).toBe(true);
    expect(
      textGeneratorBrand({
        kind: "openaiCompatible",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      }),
    ).toBe("gemini");

    updateEvieAssistConfig({ thinkingTranslationEnabled: true });
    await using _screen = await render(
      <div className="space-y-6 p-4">
        <ComposerAtmospherePreview config={DEFAULT_COMPOSER_ATMOSPHERE_CONFIG} />
        <EvieAssistSettings environmentId={envId} />
      </div>,
    );

    await expect.element(page.getByText("Live interactive preview")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Approval" }));
    await expect.element(page.getByText("Allow running verification script?")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Complete" }));
    await expect
      .element(page.getByText("1.38s pearlescent bloom settles softly to idle…"))
      .toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Audit auth middleware" }));
    await expect.element(page.getByRole("button", { name: "Reset unread" })).toBeVisible();

    await expect.element(page.getByText("Prompt enhancement")).toBeVisible();
    await expect.element(page.getByText("Thinking & title translation")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Test speed" }));
    expect(benchmarkMock).toHaveBeenCalledTimes(1);
    await expect.element(page.getByText(/gemini-3\.8-flash · 1580 ms/)).toBeVisible();
    await expect.element(page.getByText(/gemini-3\.5-flash-lite · 510 ms/)).toBeVisible();
  });

  it("isolates dedicated Assist model selections per environment and drops stale unregistered ids like 'custom'", () => {
    using _scope = createAssistScope();
    const envMacMini = EnvironmentId.make("env-mac-mini");
    const envAven = EnvironmentId.make("env-aven");
    const customId = ProviderInstanceId.make("custom");
    const geminiId = ProviderInstanceId.make("gemini");

    // Simulate legacy global selection pointing to "custom".
    const legacyConfig = updateEvieAssistConfig({
      promptEnhancerModelSelection: {
        instanceId: customId,
        model: "models/gemini-3.5-flash-lite",
      },
    });

    const macMiniSettings = {
      providerInstances: {},
      textGenerators: {
        [customId]: {
          kind: "openaiCompatible" as const,
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKey: "redacted",
          enabled: true,
        },
      },
    };
    const avenSettings = {
      providerInstances: {},
      textGenerators: {
        [geminiId]: {
          kind: "openaiCompatible" as const,
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKey: "redacted",
          enabled: true,
        },
      },
    };

    // Valid on Mac mini where "custom" exists, ignored on Aven where "custom" is absent.
    expect(
      resolveDedicatedAssistModelSelectionForEnvironment({
        config: legacyConfig,
        purpose: "enhance",
        environmentId: envMacMini,
        serverSettings: macMiniSettings,
        providers: [],
      }),
    ).toEqual({ instanceId: customId, model: "models/gemini-3.5-flash-lite" });

    expect(
      resolveDedicatedAssistModelSelectionForEnvironment({
        config: legacyConfig,
        purpose: "enhance",
        environmentId: envAven,
        serverSettings: avenSettings,
        providers: [],
      }),
    ).toBeNull();

    // Pinning a dedicated model on Aven stays scoped to Aven without overwriting Mac mini.
    const updated = setDedicatedAssistModelSelection("enhance", envAven, {
      instanceId: geminiId,
      model: "models/gemini-3.8-flash",
    });
    expect(
      resolveDedicatedAssistModelSelectionForEnvironment({
        config: updated,
        purpose: "enhance",
        environmentId: envAven,
        serverSettings: avenSettings,
        providers: [],
      }),
    ).toEqual({ instanceId: geminiId, model: "models/gemini-3.8-flash" });
    expect(
      resolveDedicatedAssistModelSelectionForEnvironment({
        config: updated,
        purpose: "enhance",
        environmentId: envMacMini,
        serverSettings: macMiniSettings,
        providers: [],
      }),
    ).toEqual({ instanceId: customId, model: "models/gemini-3.5-flash-lite" });
  });

  it("translates settled thinking paragraphs immediately during streaming without re-translating earlier blocks or code fences", async () => {
    expect(
      splitThinkingBlocks(
        "First paragraph.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nSecond paragraph.",
      ),
    ).toEqual([
      "First paragraph.",
      "```ts\nconst a = 1;\n\nconst b = 2;\n```",
      "Second paragraph.",
    ]);

    const translatedTexts: string[] = [];
    const translateMock = vi.fn(async (_env, input) => {
      translatedTexts.push(input.text);
      if (input.text.includes("First")) {
        return { translated: "第一段：检查架构边界与渲染层级。" };
      }
      if (input.text.includes("Second")) {
        return { translated: "第二段：确认融合审批条不被背景遮挡。" };
      }
      return { translated: `译文：${input.text}` };
    });

    using _scope = createAssistScope({
      enhancePrompt: vi.fn(async () => ({ enhanced: "", contextTags: [] })),
      translate: translateMock,
    });
    updateEvieAssistConfig({
      thinkingTranslationEnabled: true,
      translationDisplayMode: "bilingual",
      translationTargetLocale: "zh",
    });

    function StreamingThinkingHarness() {
      const [stage, setStage] = useState<1 | 2>(1);
      const text =
        stage === 1
          ? "First paragraph inspecting architecture boundaries.\n\n```ts\nconst x = 1;\n\nconst y = 2;\n```\n\nSec"
          : "First paragraph inspecting architecture boundaries.\n\n```ts\nconst x = 1;\n\nconst y = 2;\n```\n\nSecond paragraph confirming fused approval seam visibility.";
      return (
        <div className="space-y-2 p-4">
          <button type="button" onClick={() => setStage(2)}>
            Finish stream
          </button>
          <EvieTranslatedThinkingEntry
            environmentId={envId}
            text={text}
            cwd={undefined}
            threadRef={undefined}
            skills={undefined}
            isStreaming={stage === 1}
            streamingId="think-inc"
            headingLevelOffset={2}
            onUseArtifactTemplate={undefined}
            onImageExpand={undefined}
          />
        </div>
      );
    }

    await using _screen = await render(<StreamingThinkingHarness />);

    // Settled paragraph 1 translates immediately while paragraph 2 ("Sec") is still streaming;
    // the fenced code block is kept verbatim and never sent to the translator.
    await expect.element(page.getByText(/第一段：检查架构边界与渲染层级。/)).toBeVisible();
    expect(translatedTexts).toEqual(["First paragraph inspecting architecture boundaries."]);

    // Finishing the stream only translates paragraph 2 and reuses cached paragraph 1 (zero duplicate RPC).
    await userEvent.click(page.getByRole("button", { name: "Finish stream" }));
    await expect.element(page.getByText(/第二段：确认融合审批条不被背景遮挡。/)).toBeVisible();
    expect(translatedTexts).toEqual([
      "First paragraph inspecting architecture boundaries.",
      "Second paragraph confirming fused approval seam visibility.",
    ]);
  });

  it("lets users freely pick a weather city from popular presets or search without relying on auto-location", async () => {
    resetComposerAtmosphereConfigForTests();
    try {
      await using _screen = await render(<ComposerAtmosphereSettings />);
      const pickerTrigger = page.getByRole("button", { name: "Choose weather city" });
      await expect.element(pickerTrigger).toBeVisible();
      await userEvent.click(pickerTrigger);

      await expect.element(page.getByText("Popular cities")).toBeVisible();
      const searchInput = page.getByLabelText("Search weather city");
      await userEvent.fill(searchInput, "hangzhou");
      await userEvent.click(page.getByRole("button", { name: /杭州/ }).first());

      await expect.element(pickerTrigger).toHaveTextContent("杭州");
      expect(getComposerAtmosphereConfig().city).toMatchObject({
        name: "杭州",
        source: "manual",
      });
    } finally {
      resetComposerAtmosphereConfigForTests();
    }
  });

  it("omits sunlight time-of-day presets in ComposerAtmosphereSettings and toggles reading font preset in EvieReadingFontRow", async () => {
    resetComposerAtmosphereConfigForTests();
    try {
      await using screen = await render(
        <div>
          <ComposerAtmosphereSettings />
          <EvieReadingFontRow />
        </div>,
      );
      expect(screen.container.textContent).not.toContain("Window sunlight time");
      expect(screen.container.querySelector('[aria-label="Preview time of day"]')).toBeNull();

      const editorialBtn = page.getByTestId("evie-reading-font-editorial");
      const workbenchBtn = page.getByTestId("evie-reading-font-workbench");
      await expect.element(workbenchBtn).toHaveAttribute("aria-checked", "true");
      expect(screen.container.querySelector('[data-testid="evie-claude-serif-select"]')).toBeNull();
      await userEvent.click(editorialBtn);
      await expect.element(editorialBtn).toHaveAttribute("aria-checked", "true");
      expect(getComposerAtmosphereConfig().readingFontStyle).toBe("editorial");
      await expect.element(page.getByTestId("evie-claude-serif-select")).toBeVisible();

      await userEvent.click(workbenchBtn);
      await expect.element(workbenchBtn).toHaveAttribute("aria-checked", "true");
      expect(getComposerAtmosphereConfig().readingFontStyle).toBe("workbench");
      expect(screen.container.querySelector('[data-testid="evie-claude-serif-select"]')).toBeNull();
    } finally {
      resetComposerAtmosphereConfigForTests();
    }
  });
});
