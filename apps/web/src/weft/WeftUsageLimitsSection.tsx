import { useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import {
  enumerateDays,
  formatDayShort,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { Link } from "@tanstack/react-router";
import { part, plural, useGT, useLocale, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useState, type MouseEvent } from "react";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { getDisplayModelName } from "../components/chat/providerIconUtils";
import { ThreadDetailsSection } from "../components/chat/ThreadDetailsSection";
import {
  ThreadDetailsUsage,
  type ThreadDetailsUsageInput,
} from "../components/chat/ThreadDetailsUsage";
import { resolveThreadDetailsLimits } from "../components/chat/ThreadDetailsUsage.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { PROVIDER_PRESENTATION } from "../components/usage/usageProviders";
import { useNowMinute } from "../hooks/useNowMinute";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../state/server";
import { useUsage } from "../state/usage";
import { useWeftMessages } from "./i18n";
import {
  buildActivityHeatmap,
  computeProviderWindowTotals,
  resolveAllAgentUsageCards,
  type WeftAgentUsageCard,
  type WeftHeatmapCell,
  type WeftUsageTone,
  type WeftUsageWindow,
} from "./usageLimitsPanel.logic";

const HEATMAP_WEEKS = 14;
const HEATMAP_DAYS = HEATMAP_WEEKS * 7;

// Stable identity caches so `useUsage` does not re-merge 14 weeks of usage on every re-render.
let cachedHeatmapDay = "";
let cachedHeatmapWindow: ReturnType<typeof makeWindow> | null = null;
function getHeatmapWindow(todayKey: string) {
  if (cachedHeatmapWindow !== null && cachedHeatmapDay === todayKey) {
    return cachedHeatmapWindow;
  }
  cachedHeatmapDay = todayKey;
  cachedHeatmapWindow = makeWindow(HEATMAP_DAYS, new Date(`${todayKey}T12:00:00Z`), "day");
  return cachedHeatmapWindow;
}

let cachedEnvId: EnvironmentId | null = null;
let cachedEnvFilter: ReadonlySet<EnvironmentId> | null = null;
function getSingleEnvFilter(environmentId: EnvironmentId): ReadonlySet<EnvironmentId> {
  if (cachedEnvFilter !== null && cachedEnvId === environmentId) {
    return cachedEnvFilter;
  }
  cachedEnvId = environmentId;
  cachedEnvFilter = new Set<EnvironmentId>([environmentId]);
  return cachedEnvFilter;
}

/** Per-provider fallback heatmap palettes (levels 1..4); themes may override via --weft-heat-*. */
const PROVIDER_HEAT_PALETTES: Readonly<
  Record<UsageProviderKind, readonly [string, string, string, string]>
> = {
  codex: ["#0f3042", "#176085", "#249cd4", "#4fd0ff"],
  antigravity: ["#211e4d", "#433ba3", "#6e62eb", "#a095ff"],
  claude: ["#422414", "#844621", "#c86c34", "#f59c5e"],
  pi: ["#0e342c", "#166b59", "#22a88b", "#40dfb8"],
  opencode: ["#152f3d", "#245d78", "#3a92b8", "#6bc4e8"],
  grok: ["#2a2b34", "#4f5263", "#7d8299", "#b5bacd"],
  cursor: ["#28282f", "#4c4c58", "#79798a", "#b0b0c2"],
  githubCopilot: ["#1b2b48", "#2d4c82", "#4778c7", "#79a8f5"],
  muse: ["#112752", "#1c4da6", "#2c78f2", "#66a6ff"],
};

function providerHeatColor(provider: UsageProviderKind, level: 1 | 2 | 3 | 4): string {
  return `var(--weft-heat-${provider}-${level}, ${PROVIDER_HEAT_PALETTES[provider][level - 1]})`;
}

const SHORT_PROVIDER_NAMES: Partial<Readonly<Record<UsageProviderKind, string>>> = {
  codex: "Codex",
  claude: "Claude",
  antigravity: "Gemini",
  pi: "Pi",
  opencode: "OpenCode",
  grok: "Grok",
  cursor: "Cursor",
  githubCopilot: "Copilot",
  muse: "Muse",
};

function shortCardName(card: WeftAgentUsageCard): string {
  const mapped = card.usageProvider ? SHORT_PROVIDER_NAMES[card.usageProvider] : undefined;
  if (mapped && card.displayName.length > 8) return mapped;
  return card.displayName;
}

function formatShortReset(
  window: WeftUsageWindow | null,
  messages: ReturnType<typeof useMessages>,
): string | null {
  if (!window || window.resetMs === null) return null;
  return formatDuration(window.resetMs, messages);
}

/** Polar-to-cartesian helper for SVG arc paths (0deg = 3 o'clock, clockwise positive). */
function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  clockwise: boolean,
): string {
  const [sx, sy] = polarToCartesian(cx, cy, r, startDeg);
  const [ex, ey] = polarToCartesian(cx, cy, r, endDeg);
  const delta = clockwise
    ? (((endDeg - startDeg) % 360) + 360) % 360
    : (((startDeg - endDeg) % 360) + 360) % 360;
  const largeArc = delta > 180 ? 1 : 0;
  const sweep = clockwise ? 1 : 0;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweep} ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

// Codex-style asymmetric split arcs:
// - Top short arc (100deg, -140deg -> -40deg clockwise): 5h / short-term window
// - Bottom long arc (200deg, 190deg -> -10deg counter-clockwise, left-to-right across bottom): weekly / long-term window
const TOP_SHORT_ARC = describeArc(18, 18, 15, -140, -40, true);
const BOTTOM_LONG_ARC = describeArc(18, 18, 15, 190, -10, false);
const FULL_RING_CIRCUMFERENCE = 2 * Math.PI * 15;

function ringToneVar(tone: WeftUsageTone): string {
  if (tone === "error") return "var(--lg-err)";
  if (tone === "warning") return "var(--lg-warn)";
  return "var(--lg-ok)";
}

export function QuotaSplitRing({
  card,
  size = 34,
}: {
  readonly card: WeftAgentUsageCard;
  readonly size?: number;
}) {
  const hasDual = card.shortWindow !== null && card.longWindow !== null;
  const single = card.longWindow ?? card.primary;
  const compact = size <= 24;

  return (
    <span
      data-weft-lg="ring-wrap"
      data-ring-compact={compact ? "true" : undefined}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg
        data-weft-lg="ring-svg"
        viewBox="0 0 36 36"
        width={size}
        height={size}
        style={{ width: size, height: size }}
      >
        {hasDual ? (
          <>
            <path d={TOP_SHORT_ARC} data-weft-lg="ring-track" pathLength={100} />
            {card.shortWindow!.remainingPercent > 0 ? (
              <path
                d={TOP_SHORT_ARC}
                data-weft-lg="ring-arc"
                pathLength={100}
                stroke={ringToneVar(card.shortWindow!.tone)}
                strokeDasharray={`${Math.max(card.shortWindow!.remainingPercent, 4)} 100`}
              />
            ) : null}

            <path d={BOTTOM_LONG_ARC} data-weft-lg="ring-track" pathLength={100} />
            {card.longWindow!.remainingPercent > 0 ? (
              <path
                d={BOTTOM_LONG_ARC}
                data-weft-lg="ring-arc"
                pathLength={100}
                stroke={ringToneVar(card.longWindow!.tone)}
                strokeDasharray={`${Math.max(card.longWindow!.remainingPercent, 4)} 100`}
              />
            ) : null}
          </>
        ) : single ? (
          <>
            <circle cx="18" cy="18" r="15" data-weft-lg="ring-track" />
            {single.remainingPercent > 0 ? (
              <circle
                cx="18"
                cy="18"
                r="15"
                data-weft-lg="ring-arc"
                transform="rotate(-90 18 18)"
                stroke={ringToneVar(single.tone)}
                strokeDasharray={FULL_RING_CIRCUMFERENCE.toFixed(2)}
                strokeDashoffset={(
                  FULL_RING_CIRCUMFERENCE *
                  (1 - single.remainingPercent / 100)
                ).toFixed(2)}
              />
            ) : null}
          </>
        ) : (
          <circle cx="18" cy="18" r="15" data-weft-lg="ring-track" />
        )}
      </svg>
      <span data-weft-lg="ring-core">
        <ProviderInstanceIcon
          driverKind={card.driver}
          displayName={card.displayName}
          accentColor={card.accentColor}
          size="compact"
          showBadge={false}
          {...(compact ? { iconClassName: "size-[11px]" } : {})}
        />
      </span>
    </span>
  );
}

function UsageBar({
  window,
  label,
  thin = false,
}: {
  readonly window: WeftUsageWindow;
  readonly label: string;
  readonly thin?: boolean;
}) {
  const gt = useGT();
  const timeLeft =
    window.timeLeftPercent === null
      ? null
      : gt`${{ timeLeft: window.timeLeftPercent }}% of the window left`;
  return (
    <div
      data-weft-lg="tube"
      data-thin={thin ? "true" : undefined}
      data-tone={window.tone}
      role="img"
      aria-label={timeLeft === null ? label : `${label} · ${timeLeft}`}
    >
      <span
        data-weft-lg="tube-fill"
        style={{
          transform: `scaleX(${window.remainingPercent > 0 ? Math.max(window.remainingPercent / 100, 0.03) : 0})`,
        }}
      />
      {window.timeLeftPercent !== null ? (
        <span
          data-weft-lg="tube-pin"
          style={{ left: `clamp(1px, ${window.timeLeftPercent}%, calc(100% - 1px))` }}
        />
      ) : null}
    </div>
  );
}

/**
 * Isolated heatmap card so high-frequency pointer hover across the 98 day cells only updates
 * this card instead of re-rendering the quota rings, tooltips, and usage subscription above.
 */
function UsageHeatmapCard({
  heatmapDays,
  daily,
  activeCard,
  locale,
}: {
  readonly heatmapDays: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly activeCard: WeftAgentUsageCard;
  readonly locale: string;
}) {
  const weftMessages = useWeftMessages();
  const [heatMode, setHeatMode] = useState<"all" | "current">("all");
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  const activeUsageProvider = activeCard.usageProvider ?? null;
  const heatmap = buildActivityHeatmap(
    heatmapDays,
    daily,
    heatMode === "current" ? activeUsageProvider : null,
  );
  if (!heatmap.hasAnyActivity) return null;

  const cellByDay = new Map<string, WeftHeatmapCell>();
  for (const column of heatmap.columns) {
    for (const cell of column) {
      cellByDay.set(cell.day, cell);
    }
  }
  const hoveredCell = hoveredDay !== null ? (cellByDay.get(hoveredDay) ?? null) : null;

  const handleGridMouseOver = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const day = target.dataset.heatDay ?? null;
    if (day !== null && day !== hoveredDay) {
      setHoveredDay(day);
    }
  };

  return (
    <div data-weft-lg="heat-card">
      <div data-weft-lg="heat-head">
        <span data-weft-lg="heat-title">{weftMessages.tokenActivity}</span>
        <div data-weft-lg="heat-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={heatMode === "all"}
            data-weft-lg="heat-tab"
            data-active={heatMode === "all" ? "true" : undefined}
            onClick={() => {
              setHeatMode("all");
              setHoveredDay(null);
            }}
          >
            {weftMessages.allDominant}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={heatMode === "current"}
            data-weft-lg="heat-tab"
            data-active={heatMode === "current" ? "true" : undefined}
            onClick={() => {
              setHeatMode("current");
              setHoveredDay(null);
            }}
          >
            {weftMessages.currentAgent}
          </button>
        </div>
      </div>

      <div
        data-weft-lg="heat-grid"
        style={{ gridTemplateColumns: `repeat(${heatmap.columns.length}, minmax(0, 1fr))` }}
        onMouseOver={handleGridMouseOver}
        onMouseLeave={() => setHoveredDay(null)}
      >
        {heatmap.columns.map((column, colIdx) => (
          <div key={column[0]?.day ?? colIdx} data-weft-lg="heat-col">
            {column.map((cell) => {
              const color =
                cell.level > 0 && cell.dominantProvider !== null
                  ? providerHeatColor(cell.dominantProvider, cell.level as 1 | 2 | 3 | 4)
                  : undefined;
              return (
                <span
                  key={cell.day}
                  data-weft-lg="heat-cell"
                  data-heat-day={cell.day}
                  data-level={cell.level}
                  style={color ? { backgroundColor: color } : undefined}
                />
              );
            })}
          </div>
        ))}
      </div>

      <div data-weft-lg="heat-foot">
        {hoveredCell !== null ? (
          <span data-weft-lg="heat-detail">
            <span>{formatDayShort(hoveredCell.day, locale)}</span>
            {hoveredCell.totalTokens > 0 && hoveredCell.dominantProvider !== null ? (
              <>
                <span>·</span>
                <strong
                  style={{
                    color: providerHeatColor(hoveredCell.dominantProvider, 4),
                  }}
                >
                  {weftMessages.dominantLabel(
                    SHORT_PROVIDER_NAMES[hoveredCell.dominantProvider] ??
                      PROVIDER_PRESENTATION[hoveredCell.dominantProvider].label,
                  )}
                </strong>
                <span>·</span>
                <span>{formatTokens(hoveredCell.totalTokens)}</span>
              </>
            ) : (
              <>
                <span>·</span>
                <span>{weftMessages.noActivity}</span>
              </>
            )}
          </span>
        ) : heatMode === "all" ? (
          <div data-weft-lg="heat-legend">
            {heatmap.activeProviders.slice(0, 4).map((provider) => (
              <span key={provider} data-weft-lg="heat-leg-item">
                <i
                  data-weft-lg="heat-leg-dot"
                  style={{ backgroundColor: providerHeatColor(provider, 4) }}
                />
                <span>
                  {SHORT_PROVIDER_NAMES[provider] ?? PROVIDER_PRESENTATION[provider].label}
                </span>
              </span>
            ))}
          </div>
        ) : (
          <span>
            {shortCardName(activeCard)} · {weftMessages.recentWeeks(HEATMAP_WEEKS)}
          </span>
        )}
      </div>
    </div>
  );
}

type WeftUsageLimitsProps = Omit<ThreadDetailsUsageInput, "contextWindow"> & {
  readonly environmentId: EnvironmentId;
  readonly cwd?: string | null | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly dailyUsage?: ReadonlyArray<DailyTotals> | undefined;
  readonly nowMinute?: string | undefined;
};

type ResolvedWeftUsageLimitsProps = Omit<WeftUsageLimitsProps, "providers"> & {
  readonly providers: ReadonlyArray<ServerProvider>;
};

function WeftUsageLimitsContent({
  environmentId,
  providerInstanceId,
  model,
  providers,
  sources,
  dailyUsage: explicitDailyUsage,
  now,
  todayKey,
}: ResolvedWeftUsageLimitsProps & { readonly now: number; readonly todayKey: string }) {
  const gt = useGT();
  const locale = useLocale();
  const weftMessages = useWeftMessages();
  const messages = useMessages();

  const currentModel =
    model === null
      ? undefined
      : providers
          .find((provider) => provider.instanceId === providerInstanceId)
          ?.models.find((candidate) => candidate.slug === model);
  const modelName = currentModel ? getDisplayModelName(currentModel) : model;

  const cards = resolveAllAgentUsageCards({
    providerInstanceId,
    model,
    providers,
    sources,
    now,
    resolve: messages,
  });

  // Subscribe to 14-week daily usage for the active environment with stable references.
  const heatmapWindow = getHeatmapWindow(todayKey);
  const envFilter = getSingleEnvFilter(environmentId);
  const usage = useUsage(heatmapWindow, envFilter);
  const mergedUsage = usage.shown?.merged ?? usage.merged;
  const dailyTotals = explicitDailyUsage ?? mergedUsage.daily;
  const shownWindow = explicitDailyUsage ? heatmapWindow : (usage.shown?.window ?? heatmapWindow);
  const heatmapDays = enumerateDays(shownWindow.sinceDay, shownWindow.untilDay);

  // Selected provider tab, scoped to the current thread's agent so switching threads re-focuses it.
  const [selectedByScope, setSelectedByScope] = useState<Readonly<Record<string, string>>>({});
  const scope = providerInstanceId ?? "";
  const selectedId = selectedByScope[scope] ?? null;
  const activeCard =
    cards.find((card) => card.instanceId === selectedId) ??
    cards.find((card) => card.isCurrent) ??
    cards[0] ??
    null;

  if (cards.length === 0 || activeCard === null) return null;

  const activeProviderTotals = computeProviderWindowTotals(
    heatmapDays,
    dailyTotals,
    activeCard.usageProvider ?? null,
  );

  const primary = activeCard.primary;
  const primaryReset = formatShortReset(primary, messages);
  const secondaryWindows = primary
    ? activeCard.windows.filter((window) => window.id !== primary.id)
    : [];
  const hasKpiUsage =
    activeProviderTotals.lastDayTokens > 0 ||
    activeProviderTotals.last30DaysTokens > 0 ||
    activeCard.resetCreditsCount > 0;

  return (
    <ThreadDetailsSection
      headingId="weft-usage-heading"
      title={gt`Usage limits`}
      showHeading={false}
    >
      <div data-weft-usage="">
        <div data-weft-lg="head">
          <span data-weft-lg="title">{gt`Usage limits`}</span>
          <Link to="/usage" data-weft-lg="link">
            <span>{gt`Open usage`}</span>
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
        </div>

        {/* Codex-style asymmetric split quota ring switcher */}
        <div
          data-weft-lg="ring-bar"
          data-count={Math.min(cards.length, 4)}
          role="tablist"
          aria-label={gt`Usage limits`}
        >
          {cards.map((card) => {
            const isActive = card.instanceId === activeCard.instanceId;
            const tone = card.primary?.tone ?? "ok";
            const tooltipLines = [
              card.shortWindow
                ? `${card.shortWindow.label}: ${card.shortWindow.remainingPercent}%`
                : null,
              card.longWindow
                ? `${card.longWindow.label}: ${card.longWindow.remainingPercent}%`
                : null,
            ].filter((line): line is string => line !== null);

            const button = (
              <button
                key={card.instanceId}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-weft-lg="ring-btn"
                data-active={isActive ? "true" : undefined}
                data-tone={tone}
                onClick={() => {
                  setSelectedByScope((prev) => ({ ...prev, [scope]: card.instanceId }));
                }}
              >
                <QuotaSplitRing card={card} />
                <span data-weft-lg="ring-meta">
                  <span data-weft-lg="ring-name">{shortCardName(card)}</span>
                  <span data-weft-lg="ring-pct" data-tone={tone}>
                    {card.primary !== null ? `${card.primary.remainingPercent}%` : "--"}
                  </span>
                </span>
              </button>
            );

            if (tooltipLines.length === 0) return button;
            return (
              <Tooltip key={card.instanceId}>
                <TooltipTrigger render={button} />
                <TooltipPopup side="top" sideOffset={8}>
                  {`${card.displayName} · ${tooltipLines.join(" · ")}`}
                </TooltipPopup>
              </Tooltip>
            );
          })}
        </div>

        {/* Focused quota & KPI card */}
        <div data-weft-lg="focus-card" data-tone={primary?.tone ?? "ok"}>
          {primary !== null ? (
            <div data-weft-lg="hero">
              <div data-weft-lg="hero-top">
                <span data-weft-lg="hero-label">{primary.label}</span>
                {activeCard.isCurrent && modelName ? (
                  <span data-weft-lg="hero-tag">{modelName}</span>
                ) : null}
              </div>

              <div data-weft-lg="hero-num-row">
                <div data-weft-lg="hero-big">
                  <strong>{primary.remainingPercent}%</strong>
                  <span>{weftMessages.remaining}</span>
                </div>
                <div data-weft-lg="hero-meta">
                  {primaryReset ? (
                    <span data-weft-lg="hero-reset">{weftMessages.resetsIn(primaryReset)}</span>
                  ) : null}
                  <span data-weft-lg="hero-used">
                    {weftMessages.usedPercent(Math.max(0, 100 - primary.remainingPercent))}
                  </span>
                </div>
              </div>

              <UsageBar
                window={primary}
                label={gt`${{ label: primary.label }}: ${{ left: primary.remainingPercent }}% left`}
              />
            </div>
          ) : (
            <div data-weft-lg="unavailable">
              <span>{activeCard.unavailableNotice ?? "--"}</span>
            </div>
          )}

          {secondaryWindows.length > 0 ? (
            <div data-weft-lg="subwins">
              {secondaryWindows.map((window) => {
                const reset = formatShortReset(window, messages);
                const subMeta = [
                  reset ? weftMessages.resetsIn(reset) : null,
                  window.accountsCount > 1
                    ? gt`${plural(
                        { count: window.accountsCount },
                        {
                          one: part`${{ count: window.accountsCount }} account`,
                          other: part`${{ count: window.accountsCount }} accounts`,
                        },
                      )}`
                    : null,
                ].filter((entry): entry is string => entry !== null);
                const subMetaText = subMeta.join(" · ");

                const row = (
                  <div
                    key={window.id}
                    data-weft-lg="subwin"
                    data-tone={window.tone}
                    data-active-model={window.matchesCurrentModel ? "true" : undefined}
                  >
                    <div data-weft-lg="subhead">
                      <span>{window.label}</span>
                      <strong>{window.remainingPercent}%</strong>
                    </div>
                    {subMetaText.length > 0 ? (
                      <div data-weft-lg="submeta">{subMetaText}</div>
                    ) : null}
                    <UsageBar
                      window={window}
                      thin
                      label={gt`${{ label: window.label }}: ${{ left: window.remainingPercent }}% left`}
                    />
                  </div>
                );

                if (window.timeLeftPercent === null) return row;
                return (
                  <Tooltip key={window.id}>
                    <TooltipTrigger render={row} />
                    <TooltipPopup side="left" sideOffset={14}>
                      {gt`${{ timeLeft: window.timeLeftPercent }}% of the window left`}
                    </TooltipPopup>
                  </Tooltip>
                );
              })}
            </div>
          ) : null}

          {hasKpiUsage ? (
            <div data-weft-lg="kpi-strip">
              <div data-weft-lg="kpi-cell">
                <span data-weft-lg="kpi-label">{weftMessages.lastDay}</span>
                <span data-weft-lg="kpi-val">
                  {formatTokens(activeProviderTotals.lastDayTokens)}
                </span>
              </div>
              <div data-weft-lg="kpi-cell">
                <span data-weft-lg="kpi-label">{weftMessages.last30Days}</span>
                <span data-weft-lg="kpi-val">
                  {formatTokens(activeProviderTotals.last30DaysTokens)}
                </span>
              </div>
              <div data-weft-lg="kpi-cell">
                {activeCard.resetCreditsCount > 0 ? (
                  <>
                    <span data-weft-lg="kpi-label">{weftMessages.resetCredits}</span>
                    <span data-weft-lg="kpi-val">
                      {weftMessages.resetCreditsCount(activeCard.resetCreditsCount)}
                    </span>
                  </>
                ) : (
                  <>
                    <span data-weft-lg="kpi-label">{weftMessages.todayEst}</span>
                    <span data-weft-lg="kpi-val">
                      {formatUsd(activeProviderTotals.lastDayCostUsd, locale)}
                    </span>
                  </>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <UsageHeatmapCard
          heatmapDays={heatmapDays}
          daily={dailyTotals}
          activeCard={activeCard}
          locale={locale}
        />
      </div>
    </ThreadDetailsSection>
  );
}

/**
 * Weft: Theme-adaptive usage & quota panel for the right details sidebar.
 * Features Codex-style asymmetric split quota rings (top short 5h arc + bottom long weekly arc),
 * a focused quota & KPI card, and an isolated dual-mode (dominant multi-agent / current) calendar heatmap.
 */
export function WeftUsageLimitsSection({
  environmentId,
  cwd = null,
  providerInstanceId,
  model,
  providers: explicitProviders,
  sources,
  dailyUsage,
  nowMinute: explicitNowMinute,
}: WeftUsageLimitsProps) {
  const liveNowMinute = useNowMinute();
  const nowMinute = explicitNowMinute ?? liveNowMinute;
  const now = Date.parse(`${nowMinute}:00Z`);
  const todayKey = nowMinute.slice(0, 10);
  const environmentProviders =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const providers = explicitProviders ?? resolveProvidersForCwd(environmentProviders, cwd);

  const selectedLimits = resolveThreadDetailsLimits(
    providerInstanceId,
    model,
    providers,
    sources,
    now,
  );
  if (selectedLimits?.kind === "instance" && selectedLimits.limits.needsUsageAccess) {
    return (
      <ThreadDetailsUsage
        environmentId={environmentId}
        cwd={cwd}
        providerInstanceId={providerInstanceId}
        model={model}
        sources={sources}
      />
    );
  }

  return (
    <WeftUsageLimitsContent
      environmentId={environmentId}
      cwd={cwd}
      providerInstanceId={providerInstanceId}
      model={model}
      providers={providers}
      sources={sources}
      dailyUsage={dailyUsage}
      now={now}
      todayKey={todayKey}
    />
  );
}
