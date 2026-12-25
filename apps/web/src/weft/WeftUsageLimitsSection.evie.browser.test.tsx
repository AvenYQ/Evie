import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import "./weft.css";
import { render } from "../../test/render";
import { WeftUsageLimitsSection } from "./WeftUsageLimitsSection";

const EMPTY_USAGE = {
  merged: { daily: [] },
  shown: null,
};

const ZH_I18N_SNAPSHOT = { locale: "zh", formattingLocale: "zh-CN" };

vi.mock("../hooks/useNowMinute", () => ({
  useNowMinute: () => "2026-12-05T13:50",
}));

vi.mock("../state/usage", () => ({
  useUsage: () => EMPTY_USAGE,
}));

vi.mock("../i18n/runtime", () => ({
  getI18nSnapshot: () => ZH_I18N_SNAPSHOT,
  subscribeI18n: () => () => {},
}));

const ENVIRONMENT_ID = EnvironmentId.make("env:test-usage-card");
const ANTIGRAVITY_ID = ProviderInstanceId.make("antigravity");

function makeAntigravityProvider(): ServerProvider {
  const now = Date.parse("2026-12-05T13:50:00Z");
  return {
    instanceId: ANTIGRAVITY_ID,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-05T13:49:00.000Z",
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        isCustom: false,
        capabilities: null,
      },
    ],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-12-05T13:49:00.000Z",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini Models · 5-hour",
          usedPercent: 24,
          windowDurationMins: 300,
          resetsAt: new Date(now + (1 * 60 + 33) * 60_000).toISOString(),
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Gemini Models · Weekly",
          usedPercent: 15,
          windowDurationMins: 7 * 24 * 60,
          resetsAt: new Date(now + (5 * 24 + 13) * 60 * 60_000).toISOString(),
        },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT models · 5-hour",
          usedPercent: 0,
          windowDurationMins: 300,
        },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude and GPT models · Weekly",
          usedPercent: 0,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

describe("WeftUsageLimitsSection narrow sidebar layout", () => {
  it("keeps the hero header single-line with an untruncated model pill and stacks reset time cleanly beside the percentage", async () => {
    const container = document.createElement("div");
    container.style.width = "248px";
    container.style.padding = "8px";
    container.style.boxSizing = "border-box";

    await using screen = await render(
      <WeftUsageLimitsSection
        environmentId={ENVIRONMENT_ID}
        providerInstanceId={ANTIGRAVITY_ID}
        model="gemini-4-neon"
        providers={[makeAntigravityProvider()]}
        sources={[]}
      />,
      { container, locale: "zh" },
    );

    const heroTop = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-top"]')!;
    const heroLabel = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-label"]')!;
    const heroTag = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-tag"]')!;
    const heroBig = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-big"]')!;
    const heroMeta = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-meta"]')!;
    const heroReset = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-reset"]')!;
    const heroUsed = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-used"]')!;

    expect(heroLabel.textContent).toBe("Gemini Models · 5-hour");
    expect(heroTag.textContent).toBe("Gemini 4 Neon");
    expect(heroReset.textContent).toContain("后重置");
    expect(heroUsed.textContent).toBe("已用 24%");

    // Hero top row stays single-line (never wraps the window title into 2-3 lines).
    const topRect = heroTop.getBoundingClientRect();
    const labelRect = heroLabel.getBoundingClientRect();
    const tagRect = heroTag.getBoundingClientRect();
    expect(topRect.height).toBeLessThan(26);
    expect(labelRect.height).toBeLessThan(20);
    expect(labelRect.right).toBeLessThanOrEqual(tagRect.left);
    expect(
      Math.abs(labelRect.top + labelRect.height / 2 - (tagRect.top + tagRect.height / 2)),
    ).toBeLessThan(3);

    // Model pill fits its full text without truncating to "Gemini...".
    expect(heroTag.scrollWidth).toBeLessThanOrEqual(heroTag.clientWidth + 1);

    // Reset countdown sits in hero-meta directly above "已用 24%", aligned right of "76% 剩余".
    const bigRect = heroBig.getBoundingClientRect();
    const metaRect = heroMeta.getBoundingClientRect();
    const resetRect = heroReset.getBoundingClientRect();
    const usedRect = heroUsed.getBoundingClientRect();
    expect(bigRect.right).toBeLessThan(metaRect.left);
    expect(resetRect.bottom).toBeLessThanOrEqual(usedRect.top + 1);
    expect(heroReset.scrollWidth).toBeLessThanOrEqual(heroReset.clientWidth + 1);

    // Secondary window splits label and reset time so neither gets ellipsized.
    const subheadLabel = screen.container.querySelector<HTMLElement>(
      '[data-weft-lg="subwin"][data-active-model="true"] [data-weft-lg="subhead"] > span',
    )!;
    const submeta = screen.container.querySelector<HTMLElement>(
      '[data-weft-lg="subwin"][data-active-model="true"] [data-weft-lg="submeta"]',
    )!;
    expect(subheadLabel.textContent).toBe("Gemini Models · Weekly");
    expect(subheadLabel.scrollWidth).toBeLessThanOrEqual(subheadLabel.clientWidth + 1);
    expect(submeta.textContent).toContain("后重置");
    expect(submeta.scrollWidth).toBeLessThanOrEqual(submeta.clientWidth + 1);

    // Rows without reset info do not render an empty submeta line.
    expect(screen.container.querySelectorAll('[data-weft-lg="submeta"]').length).toBe(1);
  });

  it("stays single-line and collision-free under a wider serif font and tighter 232px column", async () => {
    const container = document.createElement("div");
    container.style.width = "232px";
    container.style.padding = "8px";
    container.style.boxSizing = "border-box";
    container.style.fontFamily = "Georgia, serif";

    await using screen = await render(
      <WeftUsageLimitsSection
        environmentId={ENVIRONMENT_ID}
        providerInstanceId={ANTIGRAVITY_ID}
        model="gemini-4-neon"
        providers={[makeAntigravityProvider()]}
        sources={[]}
      />,
      { container, locale: "zh" },
    );

    const heroTop = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-top"]')!;
    const heroLabel = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-label"]')!;
    const heroTag = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-tag"]')!;
    const heroBig = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-big"]')!;
    const heroMeta = screen.container.querySelector<HTMLElement>('[data-weft-lg="hero-meta"]')!;

    expect(heroTop.getBoundingClientRect().height).toBeLessThan(26);
    expect(heroLabel.getBoundingClientRect().height).toBeLessThan(20);
    expect(heroLabel.getBoundingClientRect().right).toBeLessThanOrEqual(
      heroTag.getBoundingClientRect().left,
    );
    expect(heroTag.scrollWidth).toBeLessThanOrEqual(heroTag.clientWidth + 1);
    expect(heroBig.getBoundingClientRect().right).toBeLessThan(
      heroMeta.getBoundingClientRect().left,
    );
  });
});
