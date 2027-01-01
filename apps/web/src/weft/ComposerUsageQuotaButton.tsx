import { useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useNowMinute } from "../hooks/useNowMinute";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../state/server";
import { cn } from "~/lib/utils";
import { resolveAllAgentUsageCards } from "./usageLimitsPanel.logic";
import { QuotaSplitRing, WeftUsageLimitsSection } from "./WeftUsageLimitsSection";

const EMPTY_USAGE_LIMIT_SOURCES: UsageLimitSourceSnapshots = [];

export interface ComposerUsageQuotaButtonProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly providerInstanceId: ProviderInstanceId | null | undefined;
  readonly model: string | null | undefined;
  /** `"fused"` places the ring flush beside the model picker so matching providers share one icon. */
  readonly variant?: "standalone" | "fused";
  /** Disable icon fusion (e.g. while multi-model selection renders stacked provider icons). */
  readonly allowFusion?: boolean;
  /** Optional explicit provider list (primarily for isolated tests). */
  readonly providers?: ReadonlyArray<ServerProvider>;
  /** Optional explicit usage limit source snapshots (primarily for isolated tests). */
  readonly sources?: UsageLimitSourceSnapshots;
  /** Optional explicit daily usage totals (primarily for isolated tests). */
  readonly dailyUsage?: ReadonlyArray<DailyTotals>;
  /** Optional explicit UTC minute timestamp `YYYY-MM-DDTHH:mm` (primarily for isolated tests). */
  readonly nowMinute?: string;
}

/**
 * Pure dual-arc quota ring icon with zero numeric percentage underneath. When rendered inside
 * `ComposerModelQuotaGroup` (`variant="fused"`), it fuses directly onto the active provider's
 * model picker icon so the same provider logo is never duplicated. Clicking opens the live usage
 * & 98-day activity heatmap popover.
 */
export function ComposerUsageQuotaButton({
  environmentId,
  cwd,
  providerInstanceId,
  model,
  variant = "standalone",
  allowFusion = true,
  providers: explicitProviders,
  sources: explicitSources,
  dailyUsage,
  nowMinute: explicitNowMinute,
}: ComposerUsageQuotaButtonProps) {
  const [open, setOpen] = useState(false);
  const gt = useGT();
  const messages = useMessages();
  const liveNowMinute = useNowMinute();
  const nowMinute = explicitNowMinute ?? liveNowMinute;
  const now = Date.parse(`${nowMinute}:00Z`);
  const environmentProviders =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = explicitProviders ?? resolveProvidersForCwd(environmentProviders, cwd);
  const sources = explicitSources ?? serverConfig?.usageLimitSources ?? EMPTY_USAGE_LIMIT_SOURCES;
  const normalizedInstanceId = providerInstanceId ?? null;
  const normalizedModel = model ?? null;

  const cards = resolveAllAgentUsageCards({
    providerInstanceId: normalizedInstanceId,
    model: normalizedModel,
    providers,
    sources,
    now,
    resolve: messages,
  });
  const anyHasWindow = cards.some(
    (card) => card.shortWindow !== null || card.longWindow !== null || card.primary !== null,
  );
  const activeCard =
    !anyHasWindow || cards.length === 0
      ? null
      : ((normalizedInstanceId
          ? cards.find((card) => card.instanceId === normalizedInstanceId)
          : undefined) ??
        cards.find(
          (card) => card.shortWindow !== null || card.longWindow !== null || card.primary !== null,
        ) ??
        cards[0] ??
        null);

  if (!activeCard) return null;

  const matchesActiveProvider =
    variant === "fused" &&
    allowFusion &&
    normalizedInstanceId !== null &&
    activeCard.instanceId === normalizedInstanceId;

  const pct =
    activeCard.longWindow?.remainingPercent ?? activeCard.primary?.remainingPercent ?? null;
  const usageLabel = gt`Usage limits`;
  const titleText =
    pct !== null
      ? `${activeCard.displayName} · ${usageLabel} (${pct}%)`
      : `${activeCard.displayName} · ${usageLabel}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  data-testid="composer-usage-quota-button"
                  data-weft-composer-quota="true"
                  data-weft-quota-variant={variant}
                  data-weft-quota-matches-active={matchesActiveProvider ? "true" : "false"}
                  aria-label={gt`Usage limits and activity heatmap`}
                  className={cn(
                    "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-[background-color,transform] duration-150 ease-out hover:bg-accent/70 hover:text-foreground active:scale-[0.95] active:duration-65 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-accent",
                  )}
                />
              }
            />
          }
        >
          <QuotaSplitRing card={activeCard} size={20} />
        </TooltipTrigger>
        <TooltipPopup side="top">{titleText}</TooltipPopup>
      </Tooltip>
      <PopoverPopup
        side="top"
        align="end"
        sideOffset={10}
        padding="none"
        data-testid="composer-usage-quota-popover"
        className="w-79 max-w-[calc(100vw-2rem)]"
        {...composerFloatingLayerProps}
      >
        <div className="p-3">
          <WeftUsageLimitsSection
            environmentId={environmentId}
            cwd={cwd}
            providerInstanceId={normalizedInstanceId}
            model={normalizedModel}
            sources={sources}
            {...(explicitProviders ? { providers: explicitProviders } : {})}
            {...(dailyUsage ? { dailyUsage } : {})}
            {...(explicitNowMinute ? { nowMinute: explicitNowMinute } : {})}
          />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/**
 * Combines the dual-arc quota ring with the model/effort picker trigger so matching providers
 * render `[QuotaRing(ProviderIcon)] Model · Effort` instead of duplicating the provider logo.
 * In collapsed narrow resting mode, passes the picker through unmodified to keep layout math exact.
 */
export function ComposerModelQuotaGroup({
  environmentId,
  cwd,
  providerInstanceId,
  model,
  collapsed = false,
  multiModel = false,
  providers,
  sources,
  dailyUsage,
  nowMinute,
  children,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly providerInstanceId: ProviderInstanceId | null | undefined;
  readonly model: string | null | undefined;
  readonly collapsed?: boolean;
  readonly multiModel?: boolean;
  readonly providers?: ReadonlyArray<ServerProvider>;
  readonly sources?: UsageLimitSourceSnapshots;
  readonly dailyUsage?: ReadonlyArray<DailyTotals>;
  readonly nowMinute?: string;
  readonly children: ReactNode;
}) {
  if (collapsed) return <>{children}</>;
  return (
    <span data-weft-model-quota-group="true" className="inline-flex min-w-0 shrink items-center">
      <ComposerUsageQuotaButton
        environmentId={environmentId}
        cwd={cwd}
        providerInstanceId={providerInstanceId}
        model={model}
        variant="fused"
        allowFusion={!multiModel}
        {...(providers ? { providers } : {})}
        {...(sources ? { sources } : {})}
        {...(dailyUsage ? { dailyUsage } : {})}
        {...(nowMinute ? { nowMinute } : {})}
      />
      {children}
    </span>
  );
}
