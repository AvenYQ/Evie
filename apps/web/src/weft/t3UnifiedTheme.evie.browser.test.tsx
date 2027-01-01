import "~/index.css";
import "./sidebar-compact.css";
import "./weft.css";
import "./composer-atmosphere.css";
import "./t3-unified.css";
import evieSkinCss from "../../../../weft/themes/evie/skin.css?raw";
import duneShellCss from "../../../../weft/themes/partials/dune-shell.css?raw";

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModel } from "@t3tools/contracts/server";
import { createModelCapabilities } from "@t3tools/shared/model";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { Button } from "../components/ui/button";
import { ComposerControl } from "../components/chat/ComposerControl";
import { ComposerSurface, composerMainSurfaceClassName } from "../components/chat/ComposerSurface";
import type { TraitsSelectionInput } from "../components/chat/TraitsPicker";
import { ComposerGalaxyEffortInline } from "./ComposerGalaxyEffort";
import { render } from "../../test/render";

function setupT3DefaultRoot(dark = false): DisposableStack {
  const stack = new DisposableStack();
  document.documentElement.dataset.weft = "";
  document.documentElement.removeAttribute("data-theme-id");
  document.documentElement.classList.toggle("dark", dark);
  stack.defer(() => {
    delete document.documentElement.dataset.weft;
    document.documentElement.removeAttribute("data-theme-id");
    document.documentElement.classList.remove("dark");
  });
  return stack;
}

describe("T3 Code default theme unification (Plan A)", () => {
  it("renders a single-layer 16px composer with unified 8px/28px footer controls and locked 28px send/stop buttons in light and dark modes", async () => {
    using _root = setupT3DefaultRoot(false);
    await page.viewport(1024, 720);

    await using screen = await render(
      <div className="p-10">
        <ComposerSurface.Shell>
          <ComposerSurface.Host>
            <form data-chat-composer-form="true">
              <div
                data-chat-composer-main-surface="true"
                className={composerMainSurfaceClassName()}
              >
                <div data-chat-composer-surface="true">
                  <div data-chat-composer-body="true" className="px-4 pt-4 pb-2">
                    <input type="text" aria-label="Message" />
                  </div>
                  <div
                    data-chat-composer-footer="true"
                    className="flex items-center justify-between gap-2 px-2.5 pt-0.5 pb-2.5"
                  >
                    <div className="flex items-center gap-1">
                      <Button
                        data-testid="attach-btn"
                        variant="ghost"
                        size="icon-sm-pill"
                        aria-label="Attach"
                      >
                        +
                      </Button>
                      <span data-evie-project-slot="">
                        <span data-draft-project-chip="">
                          <ComposerControl
                            size="xs"
                            data-testid="project-btn"
                            data-draft-project-trigger=""
                            data-composer-context-control=""
                          >
                            杂七杂八
                          </ComposerControl>
                        </span>
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <ComposerControl size="sm" data-testid="model-btn">
                        Claude Opus
                      </ComposerControl>
                      <button
                        type="button"
                        data-testid="quota-btn"
                        data-weft-composer-quota="true"
                        className="inline-flex size-7 items-center justify-center rounded-full"
                      >
                        Q
                      </button>
                      <button
                        type="button"
                        data-testid="enhance-btn"
                        data-weft-prompt-enhance-button="true"
                        data-weft-prompt-enhance-state="idle"
                        className="inline-flex size-7 items-center justify-center rounded-full border border-transparent hover:border-border/60"
                      >
                        ✦
                      </button>
                      <button
                        type="submit"
                        data-testid="send-btn"
                        data-composer-action="send"
                        className="relative isolate flex size-8 items-center justify-center rounded-full bg-transparent text-white sm:h-7.5 sm:w-7.5"
                      >
                        <span
                          data-testid="stage-art-wrap"
                          className="pointer-events-none absolute inset-0 -z-10"
                          aria-hidden="true"
                        >
                          <svg data-stage-art="blueprint" />
                        </span>
                        ↑
                      </button>
                      <button
                        type="button"
                        data-testid="stop-btn"
                        data-composer-action="stop"
                        className="flex size-8 items-center justify-center rounded-full sm:h-8 sm:w-8"
                      >
                        ■
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </form>
          </ComposerSurface.Host>
        </ComposerSurface.Shell>
      </div>,
      { router: false },
    );

    const mainSurface = screen.container.querySelector<HTMLElement>(
      '[data-chat-composer-main-surface="true"]',
    )!;
    const attachBtn = screen.getByTestId("attach-btn").element() as HTMLElement;
    const projectChip = screen.container.querySelector<HTMLElement>("[data-draft-project-chip]")!;
    const projectBtn = screen.getByTestId("project-btn").element() as HTMLElement;
    const modelBtn = screen.getByTestId("model-btn").element() as HTMLElement;
    const quotaBtn = screen.getByTestId("quota-btn").element() as HTMLElement;
    const enhanceBtn = screen.getByTestId("enhance-btn").element() as HTMLElement;
    const sendBtn = screen.getByTestId("send-btn").element() as HTMLElement;
    const stopBtn = screen.getByTestId("stop-btn").element() as HTMLElement;

    // 1. Single-layer 16px card with crisp 1px border (no 22px double-bezel).
    const surfaceStyle = getComputedStyle(mainSurface);
    expect(surfaceStyle.borderTopLeftRadius).toBe("16px");
    expect(surfaceStyle.borderTopWidth).toBe("1px");
    expect(surfaceStyle.backgroundColor).toBe("rgb(255, 255, 255)");

    // 2. Plan A unified 8px radius, 28px height, and 13px/450 typography across all footer controls.
    for (const [el, label] of [
      [attachBtn, "attach"],
      [projectChip, "project-chip"],
      [projectBtn, "project-btn"],
      [modelBtn, "model-btn"],
      [quotaBtn, "quota-btn"],
      [enhanceBtn, "enhance-btn"],
    ] as const) {
      expect(getComputedStyle(el).borderTopLeftRadius, `${label} radius`).toBe("8px");
      expect(el.getBoundingClientRect().height, `${label} height`).toBeCloseTo(28, 0);
    }
    expect(getComputedStyle(projectBtn).fontSize).toBe("13px");
    expect(getComputedStyle(modelBtn).fontSize).toBe("13px");
    expect(getComputedStyle(projectBtn).fontWeight).toBe("450");
    expect(getComputedStyle(modelBtn).fontWeight).toBe("450");

    // 3. Send & Stop share locked 28x28 circular geometry, hide dev/nightly stage art, and stay monochrome.
    const stageArtWrap = screen.getByTestId("stage-art-wrap").element() as HTMLElement;
    expect(getComputedStyle(stageArtWrap).display).toBe("none");
    expect(sendBtn.getBoundingClientRect().width).toBeCloseTo(28, 0);
    expect(sendBtn.getBoundingClientRect().height).toBeCloseTo(28, 0);
    expect(stopBtn.getBoundingClientRect().width).toBeCloseTo(28, 0);
    expect(stopBtn.getBoundingClientRect().height).toBeCloseTo(28, 0);
    expect(getComputedStyle(sendBtn).backgroundColor).toBe("rgb(24, 24, 27)");
    expect(getComputedStyle(stopBtn).backgroundColor).toBe("rgb(24, 24, 27)");
    expect(getComputedStyle(sendBtn).boxShadow).toBe("none");

    // 4. Dark mode flips composer surface to obsidian charcoal (#16161b on #0e0e11 canvas) & monochrome send/stop cleanly.
    document.documentElement.classList.add("dark");
    expect(getComputedStyle(mainSurface).backgroundColor).toBe("rgb(22, 22, 27)");
    expect(getComputedStyle(sendBtn).backgroundColor).toBe("rgb(244, 244, 245)");
    expect(getComputedStyle(stopBtn).backgroundColor).toBe("rgb(244, 244, 245)");

    // 5. Self-made restrained themes (evie-craft, dune-dunes) inherit the exact same restrained 16px/8px/28px grammar.
    document.documentElement.classList.remove("dark");
    for (const restrainedId of ["evie-craft", "dune-dunes"] as const) {
      document.documentElement.setAttribute("data-theme-id", restrainedId);
      expect(getComputedStyle(mainSurface).borderTopLeftRadius, `${restrainedId} card`).toBe(
        "16px",
      );
      expect(getComputedStyle(modelBtn).borderTopLeftRadius, `${restrainedId} control`).toBe("8px");
      expect(sendBtn.getBoundingClientRect().width, `${restrainedId} send width`).toBeCloseTo(
        28,
        0,
      );
      expect(getComputedStyle(sendBtn).borderTopLeftRadius, `${restrainedId} send pill`).toBe(
        "9999px",
      );
    }

    // 6. Strict differentiation: switching to `evie` activates playful 22px double-bezel, pill controls,
    //    and bold 30px rounded-square jelly sticker with lime beak corner.
    const evieStyleEl = document.createElement("style");
    evieStyleEl.textContent = evieSkinCss;
    document.head.appendChild(evieStyleEl);
    try {
      document.documentElement.setAttribute("data-theme-id", "evie");
      expect(getComputedStyle(mainSurface).borderTopLeftRadius).toBe("22px");
      expect(getComputedStyle(modelBtn).borderTopLeftRadius).toBe("9999px");
      expect(sendBtn.getBoundingClientRect().width).toBeCloseTo(30, 0);
      expect(getComputedStyle(sendBtn).borderTopLeftRadius).toBe("11px");
      expect(getComputedStyle(sendBtn, "::after").backgroundColor).toBe("rgb(189, 247, 43)");
    } finally {
      evieStyleEl.remove();
    }
  });

  it("unifies menu, select, combobox, and project popovers onto 12px shell and 32px/8px/13px rows", async () => {
    using _root = setupT3DefaultRoot(false);

    await using screen = await render(
      <div className="flex gap-4 p-8">
        <div data-slot="menu-popup" data-testid="menu-pop" className="dropdown-glass rounded-lg">
          <div data-slot="menu-item" data-testid="menu-row" className="rounded-sm">
            Menu row
          </div>
        </div>
        <div data-slot="select-popup">
          <div className="dropdown-glass rounded-lg" data-testid="select-pop">
            <div data-slot="select-item" data-testid="select-row" className="rounded-sm">
              Select row
            </div>
          </div>
        </div>
        <span data-testid="combo-pop" className="dropdown-glass rounded-lg">
          <div data-slot="combobox-popup" data-draft-project-popup="">
            <div data-slot="combobox-item" data-testid="combo-row" className="rounded-sm">
              Project row
            </div>
          </div>
        </span>
      </div>,
      { router: false },
    );

    for (const testId of ["menu-pop", "select-pop", "combo-pop"] as const) {
      const popup = screen.getByTestId(testId).element() as HTMLElement;
      expect(getComputedStyle(popup).borderTopLeftRadius, `${testId} radius`).toBe("12px");
    }

    for (const testId of ["menu-row", "select-row", "combo-row"] as const) {
      const row = screen.getByTestId(testId).element() as HTMLElement;
      const style = getComputedStyle(row);
      expect(style.minHeight, `${testId} minHeight`).toBe("32px");
      expect(style.borderTopLeftRadius, `${testId} radius`).toBe("8px");
      expect(style.fontSize, `${testId} fontSize`).toBe("13px");
      expect(style.fontWeight, `${testId} fontWeight`).toBe("450");
    }
    // Verify Dune themes inherit unified 12px/32px/8px popovers and segmented effort rail without losing frosted details.
    const duneStyleEl = document.createElement("style");
    duneStyleEl.textContent = duneShellCss;
    document.head.appendChild(duneStyleEl);
    try {
      document.documentElement.setAttribute("data-theme-id", "dune-dunes");
      for (const testId of ["menu-pop", "select-pop", "combo-pop"] as const) {
        const popup = screen.getByTestId(testId).element() as HTMLElement;
        expect(getComputedStyle(popup).borderTopLeftRadius, `dune ${testId} radius`).toBe("12px");
      }
      for (const testId of ["menu-row", "select-row", "combo-row"] as const) {
        const row = screen.getByTestId(testId).element() as HTMLElement;
        expect(getComputedStyle(row).minHeight, `dune ${testId} minHeight`).toBe("32px");
        expect(getComputedStyle(row).borderTopLeftRadius, `dune ${testId} radius`).toBe("8px");
      }
    } finally {
      duneStyleEl.remove();
    }
  });

  it("wraps 7-tier reasoning levels cleanly within 360px and unifies Model Picker speed rail thumbs", async () => {
    using _root = setupT3DefaultRoot(false);
    await page.viewport(1024, 720);

    const sevenTierModels: ReadonlyArray<ServerProviderModel> = [
      {
        slug: "gpt-6-3-astra",
        name: "GPT-6.3-Astra",
        isCustom: false,
        capabilities: createModelCapabilities({
          optionDescriptors: [
            {
              id: "reasoning_effort",
              label: "Reasoning Effort",
              type: "select",
              role: "reasoning",
              currentValue: "high",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
                { id: "persistent", label: "Persistent" },
              ],
            },
          ],
        }),
      },
    ];

    const sevenTierTraits: TraitsSelectionInput = {
      provider: ProviderDriverKind.make("codex"),
      instanceId: ProviderInstanceId.make("codex"),
      models: sevenTierModels,
      model: "gpt-6-3-astra",
      modelOptions: [{ id: "reasoning_effort", value: "high" }],
      onModelOptionsChange: () => {},
    };

    await using screen = await render(
      <div className="inline-flex flex-col">
        <div data-model-picker-effort="" className="flex flex-col px-3 py-2.5">
          <ComposerGalaxyEffortInline traits={sevenTierTraits} />
        </div>
        <div className="flex items-center gap-2 border-t px-3 py-2">
          <div
            role="radiogroup"
            aria-label="Speed"
            data-testid="speed-rail"
            className="flex rounded-lg p-0.5"
          >
            <button
              type="button"
              role="radio"
              aria-checked="true"
              data-checked=""
              data-testid="speed-std"
              className="flex h-6 items-center px-2 first:rounded-l-md last:rounded-r-md"
            >
              Standard
            </button>
            <button
              type="button"
              role="radio"
              aria-checked="false"
              data-testid="speed-fast"
              className="flex h-6 items-center px-2 first:rounded-l-md last:rounded-r-md"
            >
              Fast
            </button>
          </div>
        </div>
      </div>,
      { router: false },
    );

    const effortDeck = screen.container.querySelector<HTMLElement>("[data-model-picker-effort]")!;
    const effortRail = screen.getByTestId("composer-t3-effort-segmented").element() as HTMLElement;
    const speedStd = screen.getByTestId("speed-std").element() as HTMLElement;
    const speedFast = screen.getByTestId("speed-fast").element() as HTMLElement;

    expect(effortRail.getAttribute("data-t3-effort-columns")).toBe("4");
    expect(effortDeck.getBoundingClientRect().width).toBeLessThanOrEqual(360);
    expect(effortRail.scrollWidth).toBeLessThanOrEqual(effortRail.clientWidth + 1);
    expect(getComputedStyle(speedStd).borderTopLeftRadius).toBe("6px");
    expect(getComputedStyle(speedStd).borderTopRightRadius).toBe("6px");
    expect(getComputedStyle(speedStd).backgroundColor).toBe("rgb(255, 255, 255)");
    expect(getComputedStyle(speedFast).borderTopLeftRadius).toBe("6px");
  });
});
