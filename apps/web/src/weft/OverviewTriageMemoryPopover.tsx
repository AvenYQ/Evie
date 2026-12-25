import type { ServerProvider } from "@t3tools/contracts/server";
import { pickModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { Switch } from "../components/ui/switch";
import { usePrimarySettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import {
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
} from "../modelSelection";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { useTextGenerationTargets } from "../textGenerators";
import {
  resolveDedicatedAssistModelSelectionForEnvironment,
  setDedicatedAssistModelSelection,
  useEvieAssistConfig,
} from "./evieAssistConfig";
import { useWeftMessages } from "./i18n";
import { OverviewPriorityGlyph, priorityLevelLabel } from "./OverviewPriorityGlyph";
import type { OverviewAiPriorityLevel, OverviewTriageState } from "./overviewTriage.logic";
import {
  addOverviewTriageRule,
  clearLearnedTriageMemory,
  removeOverviewTriageRule,
  removeTriageCorrection,
  setAiAutoTriageEnabled,
  toggleOverviewTriageRule,
} from "./overviewTriageStore";

const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];

function shortModelDisplay(model: string): string {
  return model.replace(/^models\//, "");
}

export function OverviewTriageMemoryPopover(props: {
  readonly state: OverviewTriageState;
  readonly hasFastModel: boolean;
  readonly scoringCount: number;
  readonly onRescore: () => void;
}) {
  const { state, hasFastModel, scoringCount, onRescore } = props;
  const t = useWeftMessages();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [ruleKind, setRuleKind] = useState<"custom" | "keyword">("custom");
  const [targetLevel, setTargetLevel] = useState<OverviewAiPriorityLevel>("high");
  const [draft, setDraft] = useState("");

  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primarySettings = usePrimarySettings();
  const providersByEnvironment = useEnvironmentProviders();
  const assistConfig = useEvieAssistConfig();

  const rawProviders =
    (primaryEnvironmentId ? providersByEnvironment.get(primaryEnvironmentId) : undefined) ??
    EMPTY_PROVIDERS;
  const dedicatedSelection = resolveDedicatedAssistModelSelectionForEnvironment({
    config: assistConfig,
    purpose: "triage",
    environmentId: primaryEnvironmentId,
    serverSettings: primarySettings,
    providers: rawProviders,
  });

  const targets = useTextGenerationTargets({
    environmentId: primaryEnvironmentId,
    settings: primarySettings,
    providers: rawProviders.filter((provider) => provider.supportsTextGeneration !== false),
    projectId: null,
    selections: [dedicatedSelection, primarySettings.textGenerationModelSelection],
  });
  const textGenerationProviders = targets.providers;
  const instanceEntries = targets.entries;
  const hasAnyProvider = instanceEntries.some((entry) => entry.enabled && entry.isAvailable);
  const resolved = resolveAppModelSelectionState(
    {
      ...primarySettings,
      textGenerationModelSelection:
        dedicatedSelection ?? primarySettings.textGenerationModelSelection,
    },
    textGenerationProviders,
  );
  const modelOptionsByInstance = getTextGenerationModelOptionsByInstance(
    primarySettings,
    textGenerationProviders,
    resolved.instanceId,
    resolved.model,
  );

  const enabledDirectGenerator = Object.values(primarySettings.textGenerators ?? {}).find(
    (entry) => entry.enabled,
  );
  const enabledDirectGeneratorLabel = enabledDirectGenerator?.label?.trim() || null;

  const autoTriggerLabel = enabledDirectGeneratorLabel
    ? t.overviewTriageModelAutoWithProvider(enabledDirectGeneratorLabel)
    : t.overviewTriageModelAuto;

  const statusDescription = dedicatedSelection
    ? t.overviewTriageAiPinnedDesc(shortModelDisplay(dedicatedSelection.model))
    : hasFastModel
      ? t.overviewTriageAiReadyDesc
      : t.overviewTriageAiOfflineDesc;

  const enabledRuleCount = state.rules.filter((rule) => rule.enabled).length;
  const memoryBadgeCount = enabledRuleCount + state.corrections.length;

  const handleAddRule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    addOverviewTriageRule({
      kind: ruleKind,
      label: trimmed,
      ...(ruleKind === "keyword" ? { pattern: trimmed } : {}),
      targetLevel,
    });
    setDraft("");
  };

  const handleOpenTextGeneratorSettings = () => {
    setOpen(false);
    void navigate({ to: "/settings/providers", hash: "text-generators" });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-testid="overview-triage-memory-trigger"
            aria-label={t.overviewTriageMemoryTitle}
            className={cn(
              "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors [-webkit-app-region:no-drag]",
              open
                ? "bg-foreground/[0.08] text-foreground"
                : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
            )}
          />
        }
      >
        <SlidersHorizontalIcon className="size-3.5" aria-hidden />
        <span className="hidden md:inline">{t.overviewTriageMemoryButton}</span>
        {scoringCount > 0 ? (
          <span aria-hidden className="size-1.5 rounded-full bg-info animate-pulse" />
        ) : memoryBadgeCount > 0 ? (
          <span className="font-mono text-2xs tabular-nums opacity-65">{memoryBadgeCount}</span>
        ) : null}
      </PopoverTrigger>

      <PopoverPopup
        width="lg"
        padding="default"
        align="end"
        sideOffset={6}
        data-testid="overview-triage-memory-popover"
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontalIcon className="size-3.5 text-muted-foreground" aria-hidden />
              <h3 className="text-sm font-semibold text-foreground">
                {t.overviewTriageMemoryTitle}
              </h3>
            </div>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              data-testid="overview-triage-rescore"
              disabled={scoringCount > 0}
              onClick={onRescore}
            >
              <RefreshCwIcon
                className={cn("size-3", scoringCount > 0 && "animate-spin")}
                aria-hidden
              />
              {scoringCount > 0 ? t.overviewTriageScoringBadge : t.overviewTriageRescoreAction}
            </Button>
          </div>

          <div className="flex flex-col gap-2.5 rounded-lg border border-border/65 bg-card/70 px-3 py-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-xs font-medium text-foreground">
                  {t.overviewTriageAiToggleLabel}
                </span>
                <span className="text-2xs leading-relaxed text-muted-foreground">
                  {statusDescription}
                </span>
              </div>
              <Switch
                size="sm"
                checked={state.aiAutoTriageEnabled}
                onCheckedChange={(checked) => setAiAutoTriageEnabled(checked)}
                aria-label={t.overviewTriageAiToggleLabel}
              />
            </div>

            {/* Inline model picker + direct link to Settings -> Text generators */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2">
              <span className="shrink-0 text-2xs font-medium text-muted-foreground">
                {t.overviewTriageModelLabel}
              </span>
              <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                {hasAnyProvider ? (
                  <>
                    <ProviderModelPicker
                      environmentId={primaryEnvironmentId}
                      activeInstanceId={resolved.instanceId}
                      model={resolved.model}
                      lockedProvider={null}
                      instanceEntries={instanceEntries}
                      modelOptionsByInstance={modelOptionsByInstance}
                      popupAlign="end"
                      {...(dedicatedSelection ? {} : { triggerLabel: autoTriggerLabel })}
                      triggerAriaLabel={t.overviewTriageModelLabel}
                      size="xs"
                      triggerClassName="h-6.5 max-w-48 rounded-md border border-border/75 bg-background px-2 text-2xs font-medium text-foreground hover:bg-muted/60"
                      onAddProvider={handleOpenTextGeneratorSettings}
                      onInstanceModelChange={(instanceId, model) => {
                        const nextSelection = pickModelSelection(resolved, instanceId, model);
                        setDedicatedAssistModelSelection(
                          "triage",
                          primaryEnvironmentId,
                          nextSelection,
                        );
                        if (state.aiAutoTriageEnabled) {
                          onRescore();
                        }
                      }}
                    />
                    {dedicatedSelection ? (
                      <button
                        type="button"
                        data-testid="overview-triage-model-reset-auto"
                        onClick={() => {
                          setDedicatedAssistModelSelection("triage", primaryEnvironmentId, null);
                          if (state.aiAutoTriageEnabled) {
                            onRescore();
                          }
                        }}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-2xs text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
                      >
                        <RotateCcwIcon className="size-3" aria-hidden />
                        <span>{t.overviewTriageModelResetAuto}</span>
                      </button>
                    ) : null}
                  </>
                ) : (
                  <span className="text-2xs text-muted-foreground/80">
                    {t.overviewTriageModelNoProviders}
                  </span>
                )}
              </div>
            </div>

            {!enabledDirectGenerator ? (
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  data-testid="overview-triage-open-model-settings"
                  onClick={handleOpenTextGeneratorSettings}
                  className="inline-flex cursor-pointer items-center gap-1 text-2xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span>{t.overviewTriageModelSettingsLink}</span>
                  <ArrowUpRightIcon className="size-3" aria-hidden />
                </button>
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">
                {t.overviewTriageRulesHeading}
              </span>
              <div className="flex items-center gap-1 rounded-md bg-foreground/[0.05] p-0.5 text-2xs">
                <button
                  type="button"
                  onClick={() => setRuleKind("custom")}
                  className={cn(
                    "cursor-pointer rounded px-1.5 py-0.5 transition-colors",
                    ruleKind === "custom"
                      ? "bg-card font-medium text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t.overviewTriageRuleKindCustom}
                </button>
                <button
                  type="button"
                  onClick={() => setRuleKind("keyword")}
                  className={cn(
                    "cursor-pointer rounded px-1.5 py-0.5 transition-colors",
                    ruleKind === "keyword"
                      ? "bg-card font-medium text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t.overviewTriageRuleKindKeyword}
                </button>
              </div>
            </div>

            <form onSubmit={handleAddRule} className="flex items-center gap-1.5">
              <select
                aria-label={t.overviewPriorityLabel}
                data-testid="overview-triage-rule-level"
                value={targetLevel}
                onChange={(event) => setTargetLevel(event.target.value as OverviewAiPriorityLevel)}
                className="h-7 shrink-0 cursor-pointer rounded-md border border-border/80 bg-background px-1.5 text-xs text-foreground outline-none focus-visible:border-ring"
              >
                <option value="high">{t.overviewPriorityHigh}</option>
                <option value="medium">{t.overviewPriorityMedium}</option>
                <option value="low">{t.overviewPriorityLow}</option>
              </select>
              <input
                type="text"
                data-testid="overview-triage-rule-input"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={
                  ruleKind === "keyword"
                    ? t.overviewTriageRulePlaceholderKeyword
                    : t.overviewTriageRulePlaceholderCustom
                }
                className="h-7 min-w-0 flex-1 rounded-md border border-border/80 bg-background px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring"
              />
              <Button
                type="submit"
                size="xs"
                data-testid="overview-triage-rule-submit"
                disabled={draft.trim().length === 0}
              >
                {t.overviewTriageRuleAddAction}
              </Button>
            </form>

            {state.rules.length > 0 ? (
              <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto pr-0.5">
                {state.rules.map((rule) => {
                  const displayLabel =
                    rule.kind === "project"
                      ? t.overviewTriageProjectRuleLabel(
                          rule.projectTitle ?? rule.label,
                          priorityLevelLabel(rule.targetLevel, t),
                        )
                      : rule.label;
                  return (
                    <li
                      key={rule.id}
                      data-testid={`overview-triage-rule-${rule.id}`}
                      className="flex items-center gap-2 rounded-md border border-border/55 bg-card/50 px-2 py-1.5 text-xs"
                    >
                      <Switch
                        size="sm"
                        checked={rule.enabled}
                        onCheckedChange={() => toggleOverviewTriageRule(rule.id)}
                        aria-label={displayLabel}
                      />
                      <OverviewPriorityGlyph level={rule.targetLevel} />
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate",
                          rule.enabled ? "text-foreground" : "text-muted-foreground line-through",
                        )}
                      >
                        {displayLabel}
                      </span>
                      <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-3xs text-muted-foreground">
                        {rule.source === "learned"
                          ? t.overviewTriageRuleLearnedTag
                          : rule.kind === "keyword"
                            ? t.overviewTriageRuleKindKeyword
                            : t.overviewTriageRuleKindCustom}
                      </span>
                      <button
                        type="button"
                        aria-label={t.todosDelete}
                        onClick={() => removeOverviewTriageRule(rule.id)}
                        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
                      >
                        <XIcon className="size-3" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-2xs leading-relaxed text-muted-foreground/80">
                {t.overviewTriageRuleEmpty}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5 border-t border-border/50 pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">
                {t.overviewTriageFeedbackHeading}
              </span>
              {state.corrections.length > 0 ||
              state.rules.some((rule) => rule.source === "learned") ? (
                <button
                  type="button"
                  data-testid="overview-triage-clear-learned"
                  onClick={() => clearLearnedTriageMemory()}
                  className="inline-flex cursor-pointer items-center gap-1 text-2xs text-muted-foreground transition-colors hover:text-destructive"
                >
                  <Trash2Icon className="size-3" aria-hidden />
                  {t.overviewTriageFeedbackClear}
                </button>
              ) : null}
            </div>
            {state.corrections.length > 0 ? (
              <ul className="flex max-h-28 flex-col gap-1 overflow-y-auto pr-0.5">
                {state.corrections.slice(0, 6).map((event) => (
                  <li
                    key={event.id}
                    className="flex items-center gap-1.5 text-2xs text-muted-foreground"
                  >
                    <OverviewPriorityGlyph level={event.toLevel} className="size-3" />
                    <span className="min-w-0 flex-1 truncate text-foreground/85">
                      {event.projectTitle ? `${event.projectTitle} · ` : ""}
                      {event.threadTitle}
                    </span>
                    <span className="shrink-0 font-mono opacity-75">
                      {priorityLevelLabel(event.fromLevel, t)} →{" "}
                      {priorityLevelLabel(event.toLevel, t)}
                    </span>
                    <button
                      type="button"
                      aria-label={t.todosDelete}
                      onClick={() => removeTriageCorrection(event.id)}
                      className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded opacity-60 transition-opacity hover:opacity-100"
                    >
                      <XIcon className="size-2.5" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-2xs leading-relaxed text-muted-foreground/80">
                {t.overviewTriageFeedbackEmpty}
              </p>
            )}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
