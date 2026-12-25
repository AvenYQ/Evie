import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";
import {
  buildActivityHeatmap,
  computeProviderWindowTotals,
  resolveAllAgentUsageCards,
  weftUsageTone,
} from "./usageLimitsPanel.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";

function makeProvider(input: {
  id: string;
  driver: "codex" | "claudeAgent" | "antigravity" | "pi";
  displayName?: string;
  enabled?: boolean;
  installed?: boolean;
  endpoint?: string;
  usageLimits?: ServerProviderUsageLimits;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.id),
    driver: ProviderDriverKind.make(input.driver),
    ...(input.displayName ? { displayName: input.displayName } : {}),
    enabled: input.enabled ?? true,
    installed: input.installed ?? true,
    version: null,
    status: "ready",
    auth: input.endpoint
      ? {
          status: "authenticated",
          type: "customEndpoint",
          label: "Custom API endpoint",
          endpoint: input.endpoint,
        }
      : { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    ...(input.usageLimits ? { usageLimits: input.usageLimits } : {}),
  };
}

describe("weftUsageTone", () => {
  it("classifies remaining percent into error, warning, and ok tones", () => {
    expect(weftUsageTone(0)).toBe("error");
    expect(weftUsageTone(10)).toBe("error");
    expect(weftUsageTone(11)).toBe("warning");
    expect(weftUsageTone(20)).toBe("warning");
    expect(weftUsageTone(21)).toBe("ok");
    expect(weftUsageTone(100)).toBe("ok");
  });
});

describe("resolveAllAgentUsageCards", () => {
  it("aggregates all enabled providers with readable limits and pins the current agent first", () => {
    const codex = makeProvider({
      id: "codex",
      driver: "codex",
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "5h",
            usedPercent: 18,
            windowDurationMins: 300,
            resetsAt: "2026-10-30T15:00:00.000Z",
          },
          {
            id: "seven_day",
            kind: "weekly",
            label: "7d",
            usedPercent: 46,
            windowDurationMins: 10080,
            resetsAt: "2026-11-04T12:00:00.000Z",
          },
        ],
      },
    });
    const claude = makeProvider({
      id: "claudeAgent",
      driver: "claudeAgent",
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "5h",
            usedPercent: 85,
            windowDurationMins: 300,
            resetsAt: "2026-10-30T13:30:00.000Z",
          },
          {
            id: "seven_day",
            kind: "weekly",
            label: "7d",
            usedPercent: 40,
            windowDurationMins: 10080,
            resetsAt: "2026-11-02T12:00:00.000Z",
          },
        ],
      },
    });
    const antigravity = makeProvider({
      id: "antigravity",
      driver: "antigravity",
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "gemini",
            kind: "other",
            label: "Gemini 3.1",
            usedPercent: 92,
            resetsAt: "2026-10-30T14:00:00.000Z",
          },
        ],
      },
    });
    const disabled = makeProvider({
      id: "codex-disabled",
      driver: "codex",
      enabled: false,
      usageLimits: {
        checkedAt,
        windows: [{ id: "five_hour", kind: "session", label: "5h", usedPercent: 10 }],
      },
    });
    const piUnsupported = makeProvider({
      id: "pi",
      driver: "pi",
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
    });

    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-4-6",
      providers: [codex, claude, antigravity, disabled, piUnsupported],
      sources: [],
      now,
    });

    expect(cards.map((card) => card.instanceId)).toEqual(["claudeAgent", "codex", "antigravity"]);
    expect(cards[0]?.isCurrent).toBe(true);
    expect(cards[0]?.primary?.id).toBe("five_hour");
    expect(cards[0]?.primary?.remainingPercent).toBe(15);
    expect(cards[0]?.primary?.tone).toBe("warning");
    // Codex has 5h at 82% left and 7d at 54% left -> bottleneck 7d surfaces as primary.
    expect(cards[1]?.primary?.id).toBe("seven_day");
    expect(cards[1]?.primary?.remainingPercent).toBe(54);
    // Antigravity at 8% left -> error tone.
    expect(cards[2]?.primary?.remainingPercent).toBe(8);
    expect(cards[2]?.primary?.tone).toBe("error");
  });

  it("matches the active Antigravity model window when Antigravity is the current provider", () => {
    const antigravity = makeProvider({
      id: "antigravity",
      driver: "antigravity",
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "claude-gpt",
            kind: "other",
            label: "Claude / GPT",
            usedPercent: 95,
          },
          {
            id: "gemini-pro",
            kind: "other",
            label: "Gemini 3.1 Pro",
            usedPercent: 30,
          },
        ],
      },
    });

    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-3.1-pro-high",
      providers: [antigravity],
      sources: [],
      now,
    });

    expect(cards).toHaveLength(1);
    expect(cards[0]?.primary?.id).toBe("gemini-pro");
    expect(cards[0]?.primary?.remainingPercent).toBe(70);
    expect(cards[0]?.windows.map((window) => window.id)).toEqual(["gemini-pro", "claude-gpt"]);
    expect(cards[0]?.windows[0]?.matchesCurrentModel).toBe(true);
    expect(cards[0]?.windows[1]?.matchesCurrentModel).toBe(false);
  });

  it("orders session (5h) before weekly (7d) even when the provider returns weekly first", () => {
    const codex = makeProvider({
      id: "codex",
      driver: "codex",
      usageLimits: {
        checkedAt,
        windows: [
          { id: "seven_day", kind: "weekly", label: "7d", usedPercent: 46 },
          { id: "five_hour", kind: "session", label: "5h", usedPercent: 18 },
        ],
      },
    });

    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
      providers: [codex],
      sources: [],
      now,
    });

    expect(cards[0]?.windows.map((window) => window.id)).toEqual(["five_hour", "seven_day"]);
  });

  it("falls back to the current unavailable agent only when no enabled agent has readable limits", () => {
    const failed = makeProvider({
      id: "claudeAgent",
      driver: "claudeAgent",
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "probeFailed" } },
    });

    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      model: null,
      providers: [failed],
      sources: [],
      now,
    });

    expect(cards).toHaveLength(1);
    expect(cards[0]?.primary).toBeNull();
    expect(cards[0]?.unavailableNotice).not.toBeNull();
  });

  it("keeps a read failure on the current agent visible next to readable agents", () => {
    const readable = makeProvider({
      id: "codex",
      driver: "codex",
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "5h",
            usedPercent: 10,
            windowDurationMins: 300,
            resetsAt: "2026-10-30T15:00:00.000Z",
          },
        ],
      },
    });
    const cardsFor = (reason: "probeFailed" | "unsupported") =>
      resolveAllAgentUsageCards({
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        model: null,
        providers: [
          readable,
          makeProvider({
            id: "claudeAgent",
            driver: "claudeAgent",
            usageLimits: { checkedAt, windows: [], unavailable: { reason } },
          }),
        ],
        sources: [],
        now,
      });

    const failed = cardsFor("probeFailed");
    expect(failed.map((card) => card.instanceId)).toEqual(["claudeAgent", "codex"]);
    expect(failed[0]?.unavailableNotice).not.toBeNull();
    expect(cardsFor("unsupported").map((card) => card.instanceId)).toEqual(["codex"]);
  });

  it("shows nothing for a current account that has no subscription limits", () => {
    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      model: null,
      providers: [
        makeProvider({
          id: "claudeAgent",
          driver: "claudeAgent",
          usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
        }),
      ],
      sources: [],
      now,
    });
    expect(cards).toEqual([]);
  });

  it("keeps actionable unsupported notices (like Antigravity re-sign-in) visible for the current agent", () => {
    const codex = makeProvider({
      id: "codex",
      driver: "codex",
      usageLimits: {
        checkedAt,
        windows: [{ id: "five_hour", kind: "session", label: "5h", usedPercent: 10 }],
      },
    });
    const antigravity = makeProvider({
      id: "antigravity",
      driver: "antigravity",
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: {
          reason: "unsupported",
          message: "Sign in with Google to see Antigravity limits.",
        },
      },
    });

    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
      providers: [codex, antigravity],
      sources: [],
      now,
    });

    expect(cards.map((card) => card.instanceId)).toEqual(["antigravity", "codex"]);
    expect(cards[0]?.unavailableNotice).toBe("Sign in with Google to see Antigravity limits.");
  });

  it("matches agy usage gemini-* buckets to all Gemini 4 models and splits 5h/weekly onto the ring", () => {
    const antigravity = makeProvider({
      id: "antigravity",
      driver: "antigravity",
      usageLimits: {
        checkedAt,
        windows: [
          { id: "3p-5h", kind: "session", label: "Claude and GPT models · 5-hour", usedPercent: 5 },
          { id: "gemini-5h", kind: "session", label: "Gemini Models · 5-hour", usedPercent: 20 },
          { id: "gemini-weekly", kind: "weekly", label: "Gemini Models · Weekly", usedPercent: 55 },
        ],
      },
    });

    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-carbon",
      providers: [antigravity],
      sources: [],
      now,
    });

    expect(cards).toHaveLength(1);
    expect(cards[0]?.windows.map((window) => window.id)).toEqual([
      "gemini-5h",
      "gemini-weekly",
      "3p-5h",
    ]);
    expect(cards[0]?.windows[0]?.matchesCurrentModel).toBe(true);
    expect(cards[0]?.windows[1]?.matchesCurrentModel).toBe(true);
    expect(cards[0]?.windows[2]?.matchesCurrentModel).toBe(false);
    expect(cards[0]?.shortWindow?.id).toBe("gemini-5h");
    expect(cards[0]?.longWindow?.id).toBe("gemini-weekly");
    expect(cards[0]?.primary?.id).toBe("gemini-weekly");
  });

  it("resolves pooled hub limits for a custom-endpoint provider", () => {
    const pooledClaude = makeProvider({
      id: "claudeAgent",
      driver: "claudeAgent",
      endpoint: "http://127.0.0.1:8317",
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
    });
    const source: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("Hub"),
      kind: "cliproxy",
      label: "Hub",
      origin: "http://127.0.0.1:8317",
      checkedAt,
      accounts: [
        {
          id: "a.json",
          driver: ProviderDriverKind.make("claudeAgent"),
          usageLimits: {
            checkedAt,
            windows: [
              {
                id: "five_hour",
                kind: "session",
                label: "Session",
                usedPercent: 25,
                windowDurationMins: 300,
                resetsAt: "2026-10-30T14:00:00.000Z",
              },
            ],
          },
        },
      ],
    };

    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      model: null,
      providers: [pooledClaude],
      sources: [source],
      now,
    });

    expect(cards).toHaveLength(1);
    expect(cards[0]?.primary?.remainingPercent).toBe(75);
    expect(cards[0]?.primary?.accountsCount).toBe(1);
  });

  it("handles undefined providers safely", () => {
    expect(
      resolveAllAgentUsageCards({
        providerInstanceId: undefined,
        model: undefined,
        providers: undefined,
        sources: undefined,
        now,
      }),
    ).toEqual([]);
  });

  it("splits session and weekly windows into shortWindow (top arc) and longWindow (bottom arc)", () => {
    const codex = makeProvider({
      id: "codex",
      driver: "codex",
      usageLimits: {
        checkedAt,
        resetCredits: { availableCount: 2 },
        windows: [
          { id: "five_hour", kind: "session", label: "5h", usedPercent: 12 },
          { id: "seven_day", kind: "weekly", label: "7d", usedPercent: 3 },
        ],
      },
    });
    const cards = resolveAllAgentUsageCards({
      providerInstanceId: ProviderInstanceId.make("codex"),
      model: null,
      providers: [codex],
      sources: [],
      now,
    });
    expect(cards[0]?.shortWindow?.id).toBe("five_hour");
    expect(cards[0]?.shortWindow?.remainingPercent).toBe(88);
    expect(cards[0]?.longWindow?.id).toBe("seven_day");
    expect(cards[0]?.longWindow?.remainingPercent).toBe(97);
    expect(cards[0]?.resetCreditsCount).toBe(2);
  });
});

describe("buildActivityHeatmap and computeProviderWindowTotals", () => {
  const days = [
    "2026-10-24",
    "2026-10-25",
    "2026-10-26",
    "2026-10-27",
    "2026-10-28",
    "2026-10-29",
    "2026-10-30",
  ];
  const daily = [
    {
      day: "2026-10-28",
      costUsd: 4,
      totalTokens: 1000,
      byProvider: new Map([
        ["codex" as const, { costUsd: 1, totalTokens: 200 }],
        ["claude" as const, { costUsd: 3, totalTokens: 800 }],
      ]),
    },
    {
      day: "2026-10-30",
      costUsd: 6,
      totalTokens: 2000,
      byProvider: new Map([["antigravity" as const, { costUsd: 6, totalTokens: 2000 }]]),
    },
  ];

  it("attributes each day to its dominant provider in all-agent mode and filters cleanly in current mode", () => {
    const all = buildActivityHeatmap(days, daily, null);
    expect(all.hasAnyActivity).toBe(true);
    expect(all.columns).toHaveLength(1);
    const day28 = all.columns[0]?.find((cell) => cell.day === "2026-10-28");
    const day30 = all.columns[0]?.find((cell) => cell.day === "2026-10-30");
    expect(day28?.dominantProvider).toBe("claude");
    expect(day28?.level).toBeGreaterThan(0);
    expect(day30?.dominantProvider).toBe("antigravity");
    expect(day30?.level).toBe(4);

    const onlyCodex = buildActivityHeatmap(days, daily, "codex");
    const codex28 = onlyCodex.columns[0]?.find((cell) => cell.day === "2026-10-28");
    const codex30 = onlyCodex.columns[0]?.find((cell) => cell.day === "2026-10-30");
    expect(codex28?.dominantProvider).toBe("codex");
    expect(codex28?.totalTokens).toBe(200);
    expect(codex30?.level).toBe(0);
  });

  it("computes last-day and 30-day provider totals accurately", () => {
    const agyTotals = computeProviderWindowTotals(days, daily, "antigravity");
    expect(agyTotals.lastDayTokens).toBe(2000);
    expect(agyTotals.last30DaysTokens).toBe(2000);
    expect(agyTotals.lastDayCostUsd).toBe(6);

    const claudeTotals = computeProviderWindowTotals(days, daily, "claude");
    expect(claudeTotals.lastDayTokens).toBe(0);
    expect(claudeTotals.last30DaysTokens).toBe(800);
  });
});
