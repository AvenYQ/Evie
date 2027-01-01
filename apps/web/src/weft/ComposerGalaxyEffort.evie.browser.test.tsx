import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import { createModelCapabilities } from "@t3tools/shared/model";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "./weft.css";
import "./t3-unified.css";

import {
  ComposerEffortColumn,
  describeComposerEffort,
} from "../components/chat/ComposerModelEffort";
import type { TraitsSelectionInput } from "../components/chat/TraitsPicker";
import { render } from "../../test/render";
import {
  ComposerGalaxyEffortBadge,
  ComposerGalaxyEffortButton,
  ComposerGalaxyEffortInline,
  hasComposerGalaxyEffort,
} from "./ComposerGalaxyEffort";
import { ComposerModelQuotaGroup, ComposerUsageQuotaButton } from "./ComposerUsageQuotaButton";

const FIXED_NOW_MINUTE = "2026-12-05T13:50";
const FIXED_NOW_MS = Date.parse("2026-12-05T13:50:00Z");

const SAMPLE_DAILY_USAGE: ReadonlyArray<DailyTotals> = [
  {
    day: "2026-12-05",
    totalTokens: 128_000,
    costUsd: 1.42,
    byProvider: new Map([
      [
        "antigravity",
        {
          totalTokens: 128_000,
          costUsd: 1.42,
        },
      ],
    ]),
  },
  {
    day: "2026-12-04",
    totalTokens: 86_000,
    costUsd: 0.96,
    byProvider: new Map([
      [
        "antigravity",
        {
          totalTokens: 86_000,
          costUsd: 0.96,
        },
      ],
    ]),
  },
];

const EFFORT_MODELS: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "gemini-4-neon",
    name: "Gemini 4 Neon",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoning_effort",
          label: "Thinking Effort",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
            { id: "xhigh", label: "Max" },
          ],
        },
        {
          id: "fastMode",
          label: "Fast",
          type: "boolean",
          currentValue: true,
        },
      ],
    }),
  },
];

function makeTraitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("antigravity"),
    instanceId: ProviderInstanceId.make("antigravity"),
    models: EFFORT_MODELS,
    model: "gemini-4-neon",
    modelOptions,
    onModelOptionsChange,
  };
}

function GalaxyEffortHarness() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = makeTraitsInput(options, (next) => setOptions(next ?? []));
  const omitted = describeComposerEffort(traits, "label", "sm", undefined, { omitEffort: true });
  return (
    <div className="flex items-center gap-2 p-16">
      <div data-testid="model-suffix">{omitted.suffix}</div>
      <ComposerGalaxyEffortButton traits={traits} size="sm" />
    </div>
  );
}

const ENVIRONMENT_ID = EnvironmentId.make("env:test-composer-quota");
const ANTIGRAVITY_ID = ProviderInstanceId.make("antigravity");

function makeProviderWithQuota(): ServerProvider {
  const checkedAt = "2026-12-05T13:49:00.000Z";
  return {
    instanceId: ANTIGRAVITY_ID,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: EFFORT_MODELS,
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini Models · 5-hour",
          usedPercent: 24,
          windowDurationMins: 300,
          resetsAt: new Date(FIXED_NOW_MS + 93 * 60_000).toISOString(),
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Gemini Models · Weekly",
          usedPercent: 15,
          windowDurationMins: 7 * 24 * 60,
          resetsAt: new Date(FIXED_NOW_MS + (5 * 24 + 13) * 60 * 60_000).toISOString(),
        },
      ],
    },
  };
}

function makeProviderWithoutQuota(): ServerProvider {
  return {
    ...makeProviderWithQuota(),
    usageLimits: undefined,
  };
}

describe("ComposerGalaxyEffortButton", () => {
  it("opens a single-layer unclipped 236x134 Galaxy Brain card and transitions smoothly to Peak via keyboard", async () => {
    expect(hasComposerGalaxyEffort(makeTraitsInput([], () => {}))).toBe(true);

    await using screen = await render(<GalaxyEffortHarness />, { router: false });

    // Model trigger suffix omits effort text/bars while keeping Fast bolt intact.
    const suffix = screen.getByTestId("model-suffix").element();
    expect(suffix.textContent?.trim()).toBe("");
    expect(suffix.querySelector("[data-composer-effort-glyph]")).toBeNull();
    expect(suffix.querySelector("svg")).not.toBeNull();

    const trigger = screen.getByTestId("composer-galaxy-effort-trigger");
    await expect.element(trigger).toHaveAttribute("data-galaxy-peak", "false");
    await expect.element(trigger).toHaveTextContent("Medium");

    await userEvent.click(trigger);

    const card = page.getByTestId("composer-galaxy-effort-card");
    await expect.element(card).toBeVisible();
    await expect.element(card).toHaveAttribute("data-galaxy-peak", "false");

    const cardEl = card.element() as HTMLElement;
    expect(cardEl.offsetWidth).toBe(236);
    expect(cardEl.offsetHeight).toBe(134);

    // Popover viewport must not clip the overflowing -52px particle burst canvas.
    const popoverViewport = document.querySelector<HTMLElement>(
      '[data-evie-galaxy-popover="true"] [data-slot="popover-viewport"]',
    );
    expect(popoverViewport).not.toBeNull();
    expect(getComputedStyle(popoverViewport!).overflow).toBe("visible");

    const slider = page.getByTestId("composer-galaxy-effort-slider");
    await expect.element(slider).toHaveAttribute("aria-valuenow", "1");
    await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");

    // Focus slider and jump to Peak ("Max")
    (slider.element() as HTMLElement).focus();
    await userEvent.keyboard("{End}");

    await expect.element(slider).toHaveAttribute("aria-valuenow", "3");
    await expect.element(slider).toHaveAttribute("aria-valuetext", "Max");
    await expect.element(card).toHaveAttribute("data-galaxy-peak", "true");
    await expect.element(trigger).toHaveAttribute("data-galaxy-peak", "true");
    await expect.element(trigger).toHaveTextContent("Max");

    // Step back down one notch -> leaves Peak
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(slider).toHaveAttribute("aria-valuenow", "2");
    await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
    await expect.element(card).toHaveAttribute("data-galaxy-peak", "false");
    await expect.element(trigger).toHaveAttribute("data-galaxy-peak", "false");
  });

  it("renders rising signal bars and a segmented level bar on stock T3 Default, evie-craft, and dune-* themes (zero cartoon brain)", async () => {
    document.documentElement.dataset.weft = "";
    document.documentElement.removeAttribute("data-theme-id");
    try {
      function T3UnifiedEffortHarness() {
        const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
        const traits = makeTraitsInput(options, (next) => setOptions(next ?? []));
        return (
          <div className="flex flex-col gap-4 p-8">
            <div data-testid="unified-trigger">
              <ComposerGalaxyEffortBadge traits={traits} />
            </div>
            <ComposerEffortColumn
              traits={traits}
              effortSlot={<ComposerGalaxyEffortInline traits={traits} />}
            />
          </div>
        );
      }

      await using screen = await render(<T3UnifiedEffortHarness />, { router: false });

      const badge = screen.getByTestId("composer-t3-effort-trigger");
      await expect.element(badge).toHaveTextContent("Medium");
      expect(screen.container.querySelector("[data-evie-galaxy-brain]")).toBeNull();
      expect(
        screen.container.querySelector('[data-testid="composer-galaxy-effort-card"]'),
      ).toBeNull();

      const readFilledBars = () =>
        Array.from(badge.element().querySelectorAll("[data-composer-effort-glyph] rect")).filter(
          (rect) => rect.getAttribute("opacity") === "1",
        ).length;
      const totalBars = badge
        .element()
        .querySelectorAll("[data-composer-effort-glyph] rect").length;
      expect(totalBars).toBe(4);
      expect(readFilledBars()).toBe(2);

      const rail = screen.getByTestId("composer-t3-effort-segmented");
      await expect.element(rail).toBeVisible();
      const maxButton = rail.getByRole("radio", { name: "Max" });
      await userEvent.click(maxButton);

      await expect.element(badge).toHaveTextContent("Max");
      await expect.element(maxButton).toHaveAttribute("aria-checked", "true");
      expect(readFilledBars()).toBe(4);

      (maxButton.element() as HTMLElement).focus();
      await userEvent.keyboard("{ArrowLeft}");

      const highButton = rail.getByRole("radio", { name: "High" });
      await expect.element(badge).toHaveTextContent("High");
      await expect.element(highButton).toHaveAttribute("aria-checked", "true");
      expect(readFilledBars()).toBe(3);

      // Self-made restrained themes (evie-craft, dune-dunes, dune-halftone) also stay restrained (zero Galaxy Brain).
      for (const restrainedThemeId of ["evie-craft", "dune-dunes", "dune-halftone"] as const) {
        document.documentElement.setAttribute("data-theme-id", restrainedThemeId);
        await expect.element(screen.getByTestId("composer-t3-effort-trigger")).toBeVisible();
        await expect.element(screen.getByTestId("composer-t3-effort-segmented")).toBeVisible();
        expect(screen.container.querySelector("[data-evie-galaxy-brain]")).toBeNull();
      }

      // Only the `evie` theme activates the sparkling Galaxy Brain badge & slider.
      document.documentElement.setAttribute("data-theme-id", "evie");
      await expect.element(screen.getByTestId("composer-galaxy-effort-trigger")).toBeVisible();
      await expect.element(screen.getByTestId("composer-galaxy-effort-card")).toBeVisible();
    } finally {
      document.documentElement.removeAttribute("data-theme-id");
      delete document.documentElement.dataset.weft;
    }
  });

  it("embeds the Galaxy Brain slider inside ComposerEffortColumn and syncs with ComposerGalaxyEffortBadge on the evie theme", async () => {
    document.documentElement.setAttribute("data-theme-id", "evie");
    try {
      function UnifiedModelEffortHarness() {
        const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
        const traits = makeTraitsInput(options, (next) => setOptions(next ?? []));
        return (
          <div className="flex flex-col gap-4 p-8">
            <div data-testid="unified-trigger">
              <ComposerGalaxyEffortBadge traits={traits} />
            </div>
            <ComposerEffortColumn
              traits={traits}
              effortSlot={<ComposerGalaxyEffortInline traits={traits} />}
            />
          </div>
        );
      }

      await using screen = await render(<UnifiedModelEffortHarness />, { router: false });

      const badge = screen.getByTestId("composer-galaxy-effort-trigger");
      await expect.element(badge).toHaveTextContent("Medium");
      await expect.element(badge).toHaveAttribute("data-galaxy-peak", "false");

      // Plain-text radio items and duplicate "Thinking Level" header are replaced by the embedded Galaxy Brain slider.
      expect(screen.container.querySelector('[role="menuitemradio"]')).toBeNull();
      expect(screen.container.textContent).not.toContain("Thinking Level");
      const inlineCard = screen.getByTestId("composer-galaxy-effort-card");
      await expect.element(inlineCard).toBeVisible();
      await expect.element(inlineCard).toHaveAttribute("data-galaxy-embedded", "true");
      expect(inlineCard.element().closest('[data-evie-galaxy-inline="true"]')).not.toBeNull();

      const slider = screen.getByTestId("composer-galaxy-effort-slider");
      expect((slider.element() as HTMLElement).offsetWidth).toBe(236);
      (slider.element() as HTMLElement).focus();
      await userEvent.keyboard("{End}");

      await expect.element(badge).toHaveTextContent("Max");
      await expect.element(badge).toHaveAttribute("data-galaxy-peak", "true");
      await expect.element(inlineCard).toHaveAttribute("data-galaxy-peak", "true");
    } finally {
      document.documentElement.removeAttribute("data-theme-id");
    }
  });
});

describe("ComposerUsageQuotaButton", () => {
  it("renders a pure dual-arc icon with zero percentage text underneath and opens live quota + heatmap popover on click", async () => {
    await using screen = await render(
      <div className="flex justify-end p-16">
        <ComposerUsageQuotaButton
          environmentId={ENVIRONMENT_ID}
          cwd={null}
          providerInstanceId={ANTIGRAVITY_ID}
          model="gemini-4-neon"
          providers={[makeProviderWithQuota()]}
          sources={[]}
          dailyUsage={SAMPLE_DAILY_USAGE}
          nowMinute={FIXED_NOW_MINUTE}
        />
      </div>,
      { locale: "zh" },
    );

    const btn = screen.getByTestId("composer-usage-quota-button");
    await expect.element(btn).toBeVisible();
    // Strictly pure icon: no percentage number or text label inside the button.
    expect(btn.element().textContent?.trim()).toBe("");
    expect(btn.element().querySelectorAll('[data-weft-lg="ring-arc"]').length).toBe(2);

    await userEvent.click(btn);

    const popover = page.getByTestId("composer-usage-quota-popover");
    await expect.element(popover).toBeVisible();
    expect(popover.element().querySelector("[data-weft-usage]")).not.toBeNull();
    expect(popover.element().querySelector('[data-weft-lg="heat-grid"]')).not.toBeNull();
  });

  it("renders nothing when no provider reports quota windows", async () => {
    await using screen = await render(
      <ComposerUsageQuotaButton
        environmentId={ENVIRONMENT_ID}
        cwd={null}
        providerInstanceId={ANTIGRAVITY_ID}
        model="gemini-4-neon"
        providers={[makeProviderWithoutQuota()]}
        sources={[]}
        nowMinute={FIXED_NOW_MINUTE}
      />,
      { locale: "zh" },
    );

    expect(
      screen.container.querySelector('[data-testid="composer-usage-quota-button"]'),
    ).toBeNull();
  });

  it("fuses the dual-arc quota ring onto the matching model picker icon and keeps fallback icons intact", async () => {
    const OTHER_PROVIDER_ID = ProviderInstanceId.make("replay-fallback");

    await using matching = await render(
      <div className="flex justify-end p-16">
        <ComposerModelQuotaGroup
          environmentId={ENVIRONMENT_ID}
          cwd={null}
          providerInstanceId={ANTIGRAVITY_ID}
          model="gemini-4-neon"
          providers={[makeProviderWithQuota()]}
          sources={[]}
          dailyUsage={SAMPLE_DAILY_USAGE}
          nowMinute={FIXED_NOW_MINUTE}
        >
          <button type="button" data-chat-provider-model-picker="true">
            <span data-chat-provider-model-picker-icon data-testid="picker-icon">
              A
            </span>
            <span>Neon</span>
          </button>
        </ComposerModelQuotaGroup>
      </div>,
      { locale: "zh" },
    );

    const fusedBtn = matching.getByTestId("composer-usage-quota-button");
    await expect.element(fusedBtn).toHaveAttribute("data-weft-quota-matches-active", "true");
    expect(
      getComputedStyle(matching.getByTestId("picker-icon").element() as HTMLElement).display,
    ).toBe("none");

    // Clicking the fused ring still opens the live usage + 98-day heatmap popover.
    await userEvent.click(fusedBtn);
    await expect.element(page.getByTestId("composer-usage-quota-popover")).toBeVisible();

    await using fallback = await render(
      <div className="flex justify-end p-16">
        <ComposerModelQuotaGroup
          environmentId={ENVIRONMENT_ID}
          cwd={null}
          providerInstanceId={OTHER_PROVIDER_ID}
          model="replay-showcase"
          providers={[makeProviderWithQuota()]}
          sources={[]}
          dailyUsage={SAMPLE_DAILY_USAGE}
          nowMinute={FIXED_NOW_MINUTE}
        >
          <button type="button" data-chat-provider-model-picker="true">
            <span data-chat-provider-model-picker-icon data-testid="fallback-picker-icon">
              R
            </span>
            <span>Showcase</span>
          </button>
        </ComposerModelQuotaGroup>
      </div>,
      { locale: "zh" },
    );

    const fallbackBtn = fallback.getByTestId("composer-usage-quota-button");
    await expect.element(fallbackBtn).toHaveAttribute("data-weft-quota-matches-active", "false");
    expect(
      getComputedStyle(fallback.getByTestId("fallback-picker-icon").element() as HTMLElement)
        .display,
    ).not.toBe("none");
  });
});
