import type { EnvironmentId, UsageProviderKind } from "@t3tools/contracts";
import {
  enumerateDays,
  formatDayShort,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useEffect, useState } from "react";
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

/** Per-provider low-saturation luxury palettes (levels 1..4) for dark/light glass heatmaps. */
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
  muse: ["#112752", "#1c4da6", "#2c78f2", "#66a6ff"],
};

const SHORT_PROVIDER_NAMES: Partial<Readonly<Record<UsageProviderKind, string>>> = {
  codex: "Codex",
  claude: "Claude",
  antigravity: "Gemini",
  pi: "Pi",
  opencode: "OpenCode",
  grok: "Grok",
  cursor: "Cursor",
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

function QuotaSplitRing({ card }: { readonly card: WeftAgentUsageCard }) {
  const hasDual = card.shortWindow !== null && card.longWindow !== null;
  const single = card.longWindow ?? card.primary;

  return (
    <span data-weft-lg="ring-wrap" aria-hidden>
      <svg data-weft-lg="ring-svg" viewBox="0 0 36 36" width="34" height="34">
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
      : gt("{timeLeft}% of the window left", { timeLeft: window.timeLeftPercent });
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
          width: window.remainingPercent > 0 ? `max(${window.remainingPercent}%, 5px)` : "0%",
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
 * Weft: Smoked Liquid Glass usage & quota panel for the right details sidebar.
 * Features Codex-style asymmetric split quota rings (top short 5h arc + bottom long weekly arc),
 * a focused smoked-glass quota & KPI card, and a dual-mode (dominant multi-agent / current) calendar heatmap.
 */
export function WeftUsageLimitsSection({
  environmentId,
  providerInstanceId = null,
  model = null,
  providers = [],
  sources = [],
}: Omit<ThreadDetailsUsageInput, "contextWindow"> & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const locale = useLocale();
  const weftMessages = useWeftMessages();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const todayKey = nowMinute.slice(0, 10);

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

  // Subscribe to 14-week daily usage for the active environment to power the KPI strip & calendar heatmap.
  const heatmapWindow = makeWindow(HEATMAP_DAYS, new Date(`${todayKey}T12:00:00Z`), "day");
  const envFilter = new Set<EnvironmentId>([environmentId]);
  const usage = useUsage(heatmapWindow, envFilter);
  const mergedUsage = usage.shown?.merged ?? usage.merged;
  const shownWindow = usage.shown?.window ?? heatmapWindow;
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

  const [heatMode, setHeatMode] = useState<"all" | "current">("all");
  const [hoveredCell, setHoveredCell] = useState<WeftHeatmapCell | null>(null);
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null);

  // Upgrade the enclosing floating right card into Smoked Liquid Glass with subtle hover sheen.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds pointermove/pointerleave caustic variables onto the enclosing details card DOM node
  useEffect(() => {
    const card = hostEl?.closest<HTMLElement>("[data-thread-details-card]");
    if (!card) return;
    card.dataset.weftGlassCard = "";
    const view = card.ownerDocument.defaultView;
    let frame = 0;
    let pointer: { x: number; y: number } | null = null;
    const clearHover = () => {
      if (frame) view?.cancelAnimationFrame(frame);
      frame = 0;
      delete card.dataset.weftHover;
    };
    const paint = () => {
      frame = 0;
      if (pointer === null) return;
      const rect = card.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const x = ((pointer.x - rect.left) / rect.width) * 100;
      const y = ((pointer.y - rect.top) / rect.height) * 100;
      card.style.setProperty("--weft-mx", `${x.toFixed(1)}%`);
      card.style.setProperty("--weft-my", `${y.toFixed(1)}%`);
      card.dataset.weftHover = "true";
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      if (view?.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      pointer = { x: event.clientX, y: event.clientY };
      if (!frame && view) frame = view.requestAnimationFrame(paint);
    };
    card.addEventListener("pointermove", onPointerMove, { passive: true });
    card.addEventListener("pointerleave", clearHover, { passive: true });
    card.addEventListener("pointercancel", clearHover, { passive: true });
    window.addEventListener("blur", clearHover);
    return () => {
      card.removeEventListener("pointermove", onPointerMove);
      card.removeEventListener("pointerleave", clearHover);
      card.removeEventListener("pointercancel", clearHover);
      window.removeEventListener("blur", clearHover);
      clearHover();
      delete card.dataset.weftGlassCard;
      card.style.removeProperty("--weft-mx");
      card.style.removeProperty("--weft-my");
    };
  }, [hostEl]);

  const activeUsageProvider = activeCard?.usageProvider ?? null;
  const activeProviderTotals = computeProviderWindowTotals(
    heatmapDays,
    mergedUsage.daily,
    activeUsageProvider,
  );

  const heatmap = buildActivityHeatmap(
    heatmapDays,
    mergedUsage.daily,
    heatMode === "current" ? activeUsageProvider : null,
  );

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
        providerInstanceId={providerInstanceId}
        model={model}
        providers={providers}
        sources={sources}
      />
    );
  }
  if (cards.length === 0 || activeCard === null) return null;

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
      title={gt("Usage limits")}
      showHeading={false}
    >
      <div ref={setHostEl} data-weft-usage="">
        <div data-weft-lg="head">
          <span data-weft-lg="title">{gt("Usage limits")}</span>
          <Link to="/usage" data-weft-lg="link">
            <span>{gt("Open usage")}</span>
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
        </div>

        {/* Codex-style asymmetric split quota ring switcher */}
        <div
          data-weft-lg="ring-bar"
          data-count={Math.min(cards.length, 4)}
          role="tablist"
          aria-label={gt("Usage limits")}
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
                  setHoveredCell(null);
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

        {/* Focused smoked-glass quota & KPI card */}
        <div data-weft-lg="focus-card" data-tone={primary?.tone ?? "ok"}>
          {primary !== null ? (
            <div data-weft-lg="hero">
              <div data-weft-lg="hero-top">
                <span data-weft-lg="hero-label">
                  <span>{primary.label}</span>
                  {activeCard.isCurrent && modelName ? (
                    <span data-weft-lg="hero-tag">{modelName}</span>
                  ) : null}
                </span>
                {primaryReset ? (
                  <span data-weft-lg="hero-reset">{weftMessages.resetsIn(primaryReset)}</span>
                ) : null}
              </div>

              <div data-weft-lg="hero-num-row">
                <div data-weft-lg="hero-big">
                  <strong>{primary.remainingPercent}%</strong>
                  <span>{weftMessages.remaining}</span>
                </div>
                <span data-weft-lg="hero-used">
                  {weftMessages.usedPercent(Math.max(0, 100 - primary.remainingPercent))}
                </span>
              </div>

              <UsageBar
                window={primary}
                label={gt("{label}: {left}% left", {
                  label: primary.label,
                  left: primary.remainingPercent,
                })}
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
                const details = [
                  window.label,
                  reset ? weftMessages.resetsIn(reset) : null,
                  window.accountsCount > 1
                    ? gt("{count, plural, one {{count} account} other {{count} accounts}}", {
                        count: window.accountsCount,
                      })
                    : null,
                ].filter((part): part is string => part !== null);

                const row = (
                  <div
                    key={window.id}
                    data-weft-lg="subwin"
                    data-tone={window.tone}
                    data-active-model={window.matchesCurrentModel ? "true" : undefined}
                  >
                    <div data-weft-lg="subhead">
                      <span>{details.join(" · ")}</span>
                      <strong>{window.remainingPercent}%</strong>
                    </div>
                    <UsageBar
                      window={window}
                      thin
                      label={gt("{label}: {left}% left", {
                        label: window.label,
                        left: window.remainingPercent,
                      })}
                    />
                  </div>
                );

                if (window.timeLeftPercent === null) return row;
                return (
                  <Tooltip key={window.id}>
                    <TooltipTrigger render={row} />
                    <TooltipPopup side="left" sideOffset={14}>
                      {gt("{timeLeft}% of the window left", {
                        timeLeft: window.timeLeftPercent,
                      })}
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

        {/* Compact multi-agent dominant / current calendar heatmap */}
        {heatmap.hasAnyActivity ? (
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
                    setHoveredCell(null);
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
                    setHoveredCell(null);
                  }}
                >
                  {weftMessages.currentAgent}
                </button>
              </div>
            </div>

            <div
              data-weft-lg="heat-grid"
              style={{ gridTemplateColumns: `repeat(${heatmap.columns.length}, minmax(0, 1fr))` }}
              onMouseLeave={() => setHoveredCell(null)}
            >
              {heatmap.columns.map((column, colIdx) => (
                <div key={column[0]?.day ?? colIdx} data-weft-lg="heat-col">
                  {column.map((cell) => {
                    const palette =
                      cell.dominantProvider !== null
                        ? PROVIDER_HEAT_PALETTES[cell.dominantProvider]
                        : null;
                    const color =
                      cell.level > 0 && palette !== null ? palette[cell.level - 1] : undefined;
                    return (
                      <span
                        key={cell.day}
                        data-weft-lg="heat-cell"
                        data-level={cell.level}
                        style={
                          color
                            ? {
                                backgroundColor: color,
                                boxShadow: cell.level === 4 ? `0 0 5px ${color}88` : undefined,
                              }
                            : undefined
                        }
                        onMouseEnter={() => setHoveredCell(cell)}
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
                          color: PROVIDER_HEAT_PALETTES[hoveredCell.dominantProvider][3],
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
                        style={{ backgroundColor: PROVIDER_HEAT_PALETTES[provider][3] }}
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
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}
