import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import {
  type LimitPace,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import {
  nextPoolReset,
  resolveThreadDetailsLimits,
} from "../components/chat/ThreadDetailsUsage.logic";

export type WeftUsageTone = "ok" | "warning" | "error";

export interface WeftUsageWindow {
  readonly id: string;
  readonly kind: "session" | "weekly" | "monthly" | "other";
  readonly label: string;
  readonly remainingPercent: number;
  readonly tone: WeftUsageTone;
  readonly pace: LimitPace | null;
  readonly timeLeftPercent: number | null;
  readonly resetsAt: string | null;
  readonly resetMs: number | null;
  readonly accountsCount: number;
  readonly matchesCurrentModel: boolean;
}

export interface WeftAgentUsageCard {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ServerProvider["driver"];
  readonly usageProvider: UsageProviderKind | null;
  readonly displayName: string;
  readonly accentColor: string | undefined;
  readonly isCurrent: boolean;
  readonly windows: readonly WeftUsageWindow[];
  readonly primary: WeftUsageWindow | null;
  /** Top short arc of the Codex-style split ring (e.g. 5h session window or active model). */
  readonly shortWindow: WeftUsageWindow | null;
  /** Bottom long arc of the Codex-style split ring (e.g. weekly/monthly window). */
  readonly longWindow: WeftUsageWindow | null;
  readonly resetCreditsCount: number;
  readonly unavailableNotice: string | null;
}

function driverToUsageProvider(driver: ServerProvider["driver"]): UsageProviderKind | null {
  switch (driver) {
    case "codex":
      return "codex";
    case "claudeAgent":
      return "claude";
    case "antigravity":
      return "antigravity";
    case "pi":
      return "pi";
    case "opencode":
      return "opencode";
    case "grok":
      return "grok";
    case "cursor":
      return "cursor";
    case "muse":
      return "muse";
    default:
      return null;
  }
}

export function weftUsageTone(left: number): WeftUsageTone {
  if (left <= 10) return "error";
  if (left <= 20) return "warning";
  return "ok";
}

/** Matches `agy usage` bucket ids (`gemini-*`, `3p-*`) to the active thread model. */
function antigravityWindowLimitsModel(
  window: { readonly id: string },
  model: string | null,
): boolean {
  const base = model?.slice(model.lastIndexOf("/") + 1);
  if (base === undefined || !/^(gemini|claude|gpt)/.test(base)) return true;
  const windowIsGemini = window.id.startsWith("gemini");
  const modelIsGemini = base.startsWith("gemini");
  if (windowIsGemini !== modelIsGemini) return false;
  if (!windowIsGemini) return true;
  if (window.id.includes("argon")) return base.includes("argon");
  if (window.id.includes("carbon")) return base.includes("carbon");
  return true;
}

function resolveDisplayName(provider: ServerProvider): string {
  const custom = provider.displayName?.trim();
  if (custom) return custom;
  return PROVIDER_DISPLAY_NAMES[provider.driver] ?? String(provider.driver);
}

function parseResetMs(resetsAt: string | null | undefined, now: number): number | null {
  if (!resetsAt) return null;
  const parsed = Date.parse(resetsAt);
  if (!Number.isFinite(parsed) || parsed <= now) return null;
  return parsed - now;
}

function windowOrderRank(window: WeftUsageWindow): number {
  switch (window.kind) {
    case "session":
      return 0;
    case "weekly":
      return 1;
    case "monthly":
      return 2;
    default:
      return 3;
  }
}

function orderWindowsForDisplay(
  driver: ServerProvider["driver"],
  windows: readonly WeftUsageWindow[],
  isCurrent: boolean,
): readonly WeftUsageWindow[] {
  if (windows.length <= 1) return windows;
  const copy = [...windows];
  if (driver === "antigravity" && isCurrent) {
    copy.sort(
      (a, b) =>
        Number(b.matchesCurrentModel) - Number(a.matchesCurrentModel) ||
        windowOrderRank(a) - windowOrderRank(b),
    );
    return copy;
  }
  copy.sort((a, b) => windowOrderRank(a) - windowOrderRank(b));
  return copy;
}

function pickPrimaryWindow(
  driver: ServerProvider["driver"],
  windows: readonly WeftUsageWindow[],
  model: string | null,
  isCurrent: boolean,
): WeftUsageWindow | null {
  if (windows.length === 0) return null;
  if (driver === "antigravity" && isCurrent && model !== null) {
    const matching = windows.filter((window) => window.matchesCurrentModel);
    if (matching.length > 0) {
      return matching.reduce((lowest, candidate) =>
        candidate.remainingPercent < lowest.remainingPercent ? candidate : lowest,
      );
    }
  }
  // Surface the tightest bottleneck first so the user immediately sees if a 5h or 7d cap is low.
  return windows.reduce((lowest, candidate) =>
    candidate.remainingPercent < lowest.remainingPercent ? candidate : lowest,
  );
}

/**
 * Picks the two arcs for the Codex-style split ring:
 * - shortWindow (top short arc): 5h/session cap, or active model cap for Antigravity
 * - longWindow (bottom long arc): weekly/monthly cap, or tightest remaining window
 */
function pickRingWindows(
  driver: ServerProvider["driver"],
  windows: readonly WeftUsageWindow[],
  primary: WeftUsageWindow | null,
): { readonly shortWindow: WeftUsageWindow | null; readonly longWindow: WeftUsageWindow | null } {
  if (windows.length === 0) return { shortWindow: null, longWindow: null };
  if (windows.length === 1) return { shortWindow: null, longWindow: windows[0]! };

  if (driver === "antigravity") {
    const matching = windows.filter((w) => w.matchesCurrentModel);
    const scope = matching.length > 0 ? matching : windows;
    const session = scope.find((w) => w.kind === "session") ?? null;
    const weekly = scope.find((w) => w.kind === "weekly" && w.id !== session?.id) ?? null;
    if (session && weekly) {
      return { shortWindow: session, longWindow: weekly };
    }
    const active = matching[0] ?? primary ?? windows[0]!;
    const others = windows.filter((w) => w.id !== active.id);
    const tightestOther =
      others.length > 0
        ? others.reduce((lowest, candidate) =>
            candidate.remainingPercent < lowest.remainingPercent ? candidate : lowest,
          )
        : null;
    return { shortWindow: active, longWindow: tightestOther };
  }

  const session = windows.find((w) => w.kind === "session") ?? null;
  const longer =
    windows.find((w) => w.kind === "weekly" && w.id !== session?.id) ??
    windows.find((w) => w.kind === "monthly" && w.id !== session?.id) ??
    windows.find((w) => w.id !== session?.id) ??
    null;

  if (session && longer) {
    return { shortWindow: session, longWindow: longer };
  }
  return { shortWindow: windows[0]!, longWindow: windows[1]! };
}

/**
 * Resolves usage quota cards for every enabled provider that reports subscription limits,
 * pinning the current thread's active agent to the top so the user can compare all agents at a glance.
 */
export function resolveAllAgentUsageCards(input: {
  readonly providerInstanceId: ProviderInstanceId | null | undefined;
  readonly model: string | null | undefined;
  readonly providers: readonly ServerProvider[] | undefined;
  readonly sources: UsageLimitSourceSnapshots | undefined;
  readonly now: number;
  readonly resolve?: Parameters<typeof limitsNotice>[1];
}): readonly WeftAgentUsageCard[] {
  const { providerInstanceId = null, model = null, providers, sources = [], now, resolve } = input;
  if (!providers || providers.length === 0) return [];
  const readable: WeftAgentUsageCard[] = [];
  let currentUnavailable: WeftAgentUsageCard | null = null;
  // A read failure on the agent in use matters even when other agents read fine;
  // an account with no subscription limits does not.
  let currentFailed = false;

  for (const provider of providers) {
    if (!provider.enabled || !provider.installed) continue;
    const isCurrent = provider.instanceId === providerInstanceId;
    const resolved = resolveThreadDetailsLimits(
      provider.instanceId,
      isCurrent ? model : null,
      providers,
      sources,
      now,
    );
    if (!resolved) continue;

    let windows: WeftUsageWindow[] = [];
    let unavailableNotice: string | null = null;
    let resetCreditsCount = 0;

    if (resolved.kind === "pool") {
      windows = resolved.windows.map((window) => {
        const next = nextPoolReset(window, now);
        const resetsAt = next?.member.window.resetsAt ?? null;
        const resetMs = next && next.at > now ? next.at - now : null;
        const firstKind = window.members[0]?.window.kind ?? "other";
        return {
          id: window.id,
          kind: firstKind,
          label: window.label,
          remainingPercent: window.remainingPercent,
          tone: weftUsageTone(window.remainingPercent),
          pace: window.pace,
          timeLeftPercent:
            window.members.length === 1
              ? paceRemainingPercent(window.members[0]!.window, now)
              : null,
          resetsAt,
          resetMs,
          accountsCount: window.members.length,
          matchesCurrentModel:
            provider.driver === "antigravity" && isCurrent && model !== null
              ? antigravityWindowLimitsModel(window, model)
              : false,
        };
      });
      resetCreditsCount = provider.usageLimits?.resetCredits?.availableCount ?? 0;
    } else {
      resetCreditsCount = resolved.limits.resetCredits?.availableCount ?? 0;
      const notice = limitsNotice(resolved.limits, resolve);
      if (notice !== null) {
        const unavailable = resolved.limits.unavailable;
        const actionableUnsupported =
          unavailable?.reason === "unsupported" &&
          Boolean(unavailable.message?.trim()) &&
          !resolved.limits.externalUsage;
        // A bare unsupported means the account has no subscription limits.
        if (unavailable?.reason === "unsupported" && !actionableUnsupported) continue;
        unavailableNotice = notice;
        if (isCurrent && (unavailable?.reason === "probeFailed" || actionableUnsupported)) {
          currentFailed = true;
        }
      } else {
        windows = resolved.limits.windows.map((window) => {
          const left = remainingPercent(window);
          return {
            id: window.id,
            kind: window.kind,
            label: window.label,
            remainingPercent: left,
            tone: weftUsageTone(left),
            pace: paceOf(window, now),
            timeLeftPercent: paceRemainingPercent(window, now),
            resetsAt: window.resetsAt ?? null,
            resetMs: parseResetMs(window.resetsAt, now),
            accountsCount: 1,
            matchesCurrentModel:
              provider.driver === "antigravity" && isCurrent && model !== null
                ? antigravityWindowLimitsModel(window, model)
                : false,
          };
        });
      }
    }

    const orderedWindows = orderWindowsForDisplay(provider.driver, windows, isCurrent);
    const primary = pickPrimaryWindow(provider.driver, orderedWindows, model, isCurrent);
    const { shortWindow, longWindow } = pickRingWindows(provider.driver, orderedWindows, primary);
    const card: WeftAgentUsageCard = {
      instanceId: provider.instanceId,
      driver: provider.driver,
      usageProvider: driverToUsageProvider(provider.driver),
      displayName: resolveDisplayName(provider),
      accentColor: provider.accentColor,
      isCurrent,
      windows: orderedWindows,
      primary,
      shortWindow,
      longWindow,
      resetCreditsCount,
      unavailableNotice,
    };

    if (orderedWindows.length > 0 && card.primary !== null) {
      readable.push(card);
    } else if (isCurrent && unavailableNotice !== null) {
      currentUnavailable = card;
    }
  }

  if (readable.length === 0) {
    return currentUnavailable ? [currentUnavailable] : [];
  }

  // Keep current thread's agent first; preserve stable configured order for all others.
  readable.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
  return currentFailed && currentUnavailable ? [currentUnavailable, ...readable] : readable;
}

export interface WeftHeatmapCell {
  readonly day: string;
  readonly totalTokens: number;
  readonly costUsd: number;
  readonly dominantProvider: UsageProviderKind | null;
  readonly level: 0 | 1 | 2 | 3 | 4;
}

export interface WeftActivityHeatmap {
  readonly columns: readonly (readonly WeftHeatmapCell[])[];
  readonly activeProviders: readonly UsageProviderKind[];
  readonly hasAnyActivity: boolean;
}

function quantizeLevel(value: number, scaleMax: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || scaleMax <= 0) return 0;
  const ratio = Math.min(1, value / scaleMax);
  // Gamma-compressed scale keeps normal active days legible even if one day spikes hard.
  const curved = Math.pow(ratio, 0.62);
  if (curved >= 0.76) return 4;
  if (curved >= 0.5) return 3;
  if (curved >= 0.25) return 2;
  return 1;
}

/**
 * Builds a compact 7-row calendar heatmap grouped by week columns from daily usage totals.
 * In "all" mode (filterProvider === null), each day is colored by whichever agent used the most tokens.
 */
export function buildActivityHeatmap(
  days: readonly string[],
  daily: readonly DailyTotals[],
  filterProvider: UsageProviderKind | null,
): WeftActivityHeatmap {
  const byDay = new Map<string, DailyTotals>();
  for (const entry of daily) {
    byDay.set(entry.day, entry);
  }

  const raw: {
    readonly day: string;
    readonly totalTokens: number;
    readonly costUsd: number;
    readonly dominantProvider: UsageProviderKind | null;
  }[] = [];
  const activeSet = new Set<UsageProviderKind>();

  for (const day of days) {
    const entry = byDay.get(day);
    if (!entry) {
      raw.push({ day, totalTokens: 0, costUsd: 0, dominantProvider: null });
      continue;
    }
    if (filterProvider !== null) {
      const slice = entry.byProvider.get(filterProvider);
      const tokens = slice?.totalTokens ?? 0;
      const cost = slice?.costUsd ?? 0;
      if (tokens > 0) activeSet.add(filterProvider);
      raw.push({
        day,
        totalTokens: tokens,
        costUsd: cost,
        dominantProvider: tokens > 0 ? filterProvider : null,
      });
    } else {
      let topProvider: UsageProviderKind | null = null;
      let topTokens = 0;
      for (const [provider, totals] of entry.byProvider) {
        if (totals.totalTokens > 0) activeSet.add(provider);
        if (totals.totalTokens > topTokens) {
          topTokens = totals.totalTokens;
          topProvider = provider;
        }
      }
      raw.push({
        day,
        totalTokens: entry.totalTokens,
        costUsd: entry.costUsd,
        dominantProvider: topProvider,
      });
    }
  }

  const nonZero = raw
    .map((item) => item.totalTokens)
    .filter((value) => value > 0)
    .toSorted((a, b) => a - b);
  const scaleMax =
    nonZero.length === 0
      ? 0
      : nonZero[Math.min(nonZero.length - 1, Math.floor(nonZero.length * 0.92))]!;

  const cells: WeftHeatmapCell[] = raw.map((item) => ({
    ...item,
    level: quantizeLevel(item.totalTokens, scaleMax),
  }));

  const columns: WeftHeatmapCell[][] = [];
  for (let index = 0; index < cells.length; index += 7) {
    columns.push(cells.slice(index, index + 7));
  }

  return {
    columns,
    activeProviders: [...activeSet],
    hasAnyActivity: nonZero.length > 0,
  };
}

export interface WeftProviderUsageTotals {
  readonly lastDayTokens: number;
  readonly last30DaysTokens: number;
  readonly lastDayCostUsd: number;
  readonly last30DaysCostUsd: number;
}

export function computeProviderWindowTotals(
  days: readonly string[],
  daily: readonly DailyTotals[],
  provider: UsageProviderKind | null,
): WeftProviderUsageTotals {
  if (days.length === 0 || daily.length === 0) {
    return { lastDayTokens: 0, last30DaysTokens: 0, lastDayCostUsd: 0, last30DaysCostUsd: 0 };
  }
  const byDay = new Map<string, DailyTotals>();
  for (const entry of daily) {
    byDay.set(entry.day, entry);
  }
  const lastDay = days[days.length - 1]!;
  const recent30 = new Set(days.slice(-30));

  let lastDayTokens = 0;
  let lastDayCostUsd = 0;
  let last30DaysTokens = 0;
  let last30DaysCostUsd = 0;

  for (const day of recent30) {
    const entry = byDay.get(day);
    if (!entry) continue;
    const tokens =
      provider === null ? entry.totalTokens : (entry.byProvider.get(provider)?.totalTokens ?? 0);
    const cost = provider === null ? entry.costUsd : (entry.byProvider.get(provider)?.costUsd ?? 0);
    last30DaysTokens += tokens;
    last30DaysCostUsd += cost;
    if (day === lastDay) {
      lastDayTokens = tokens;
      lastDayCostUsd = cost;
    }
  }

  return { lastDayTokens, last30DaysTokens, lastDayCostUsd, last30DaysCostUsd };
}
