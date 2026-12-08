import { type ModelSelection, type ServerProvider } from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { Trash2Icon } from "lucide-react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../components/chat/TraitsPicker";
import { useOptionalSettingsScope } from "../components/settings/SettingsScopeContext";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingsRow,
  SettingsSection,
} from "../components/settings/settingsLayout";
import { useScopedModelDisabledReason } from "../components/settings/useScopedModelAvailability";
import { useScopedSettings } from "../components/settings/useScopedSettings";
import { Button } from "../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import { isMacPlatform } from "../lib/utils";
import {
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
} from "../modelSelection";
import { useEnvironmentProviders } from "../state/environments";
import { useTextGenerationTargets } from "../textGenerators";
import { clearEvieTranslationCache, useEvieTranslationCacheCount } from "../weft/evieAssistClient";
import {
  type EvieTranslationDisplayMode,
  type EvieTranslationTargetLocale,
  MAX_CUSTOM_REWRITE_PREFERENCE_CHARS,
  updateEvieAssistConfig,
  useEvieAssistConfig,
} from "../weft/evieAssistConfig";

const EMPTY_SERVER_PROVIDERS: ReadonlyArray<ServerProvider> = [];

const TARGET_LOCALE_OPTIONS: ReadonlyArray<{
  readonly id: EvieTranslationTargetLocale;
  readonly label: string | Msg;
}> = [
  { id: "follow", label: msg("Follow interface language") },
  { id: "zh", label: msg("Chinese (Simplified)") },
  { id: "en", label: msg("English") },
  { id: "ja", label: msg("Japanese") },
  { id: "ko", label: msg("Korean") },
];

const DISPLAY_MODE_OPTIONS: ReadonlyArray<readonly [EvieTranslationDisplayMode, string | Msg]> = [
  ["bilingual", msg("Bilingual (original + translation)")],
  ["translated-only", msg("Translated only (toggle original)")],
];

interface AssistDedicatedModelRowProps {
  readonly title: string;
  readonly description: string;
  readonly switchAriaLabel: string;
  readonly pickerAriaLabel: string;
  readonly selection: ModelSelection | null;
  readonly onChange: (next: ModelSelection | null) => void;
}

function ScopedAssistDedicatedModelRow(
  props: AssistDedicatedModelRowProps & {
    readonly scope: NonNullable<ReturnType<typeof useOptionalSettingsScope>>;
  },
) {
  const gt = useGT();
  const settings = useScopedSettings();
  const providersByEnvironment = useEnvironmentProviders();
  const environment = props.scope.environment;
  const connectedCount = props.scope.connectedEnvironments.length;

  const providers =
    (environment?.serverConfig
      ? providersByEnvironment.get(environment.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const targets = useTextGenerationTargets({
    environmentId: environment?.environmentId ?? null,
    settings,
    providers: providers.filter((provider) => provider.supportsTextGeneration !== false),
    projectId: null,
    selections: [props.selection, settings.textGenerationModelSelection],
  });
  const textGenerationProviders = targets.providers;
  const instanceEntries = targets.entries;
  const hasProvider = instanceEntries.some((entry) => entry.enabled && entry.isAvailable);
  const dedicated = props.selection !== null;
  const resolved = resolveAppModelSelectionState(
    {
      ...settings,
      textGenerationModelSelection: props.selection ?? settings.textGenerationModelSelection,
    },
    textGenerationProviders,
  );
  const modelOptionsByInstance = getTextGenerationModelOptionsByInstance(
    settings,
    textGenerationProviders,
    resolved.instanceId,
    resolved.model,
  );
  const instanceEntry = instanceEntries.find((entry) => entry.instanceId === resolved.instanceId);
  const modelDisabledReason = useScopedModelDisabledReason(settings, instanceEntries, true);

  const applySelection = (next: ModelSelection) => {
    const reason = modelDisabledReason(next.instanceId, next.model);
    if (reason) {
      toastManager.add({
        type: "error",
        title: gt`Model not saved`,
        description: reason,
      });
      return;
    }
    props.onChange(next);
  };

  return (
    <SettingsRow
      devicePreference
      title={props.title}
      description={props.description}
      control={
        connectedCount === 0 ? (
          <span className="text-xs text-muted-foreground">
            {gt`Auto (prefers fast models such as Flash / Haiku / Mini)`}
          </span>
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-2 @min-[32rem]/settings-row:justify-end">
            {dedicated && hasProvider && instanceEntry ? (
              <>
                <ProviderModelPicker
                  environmentId={environment?.environmentId ?? null}
                  activeInstanceId={resolved.instanceId}
                  model={resolved.model}
                  lockedProvider={null}
                  instanceEntries={instanceEntries}
                  modelOptionsByInstance={modelOptionsByInstance}
                  triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                  triggerAriaLabel={props.pickerAriaLabel}
                  getModelDisabledReason={modelDisabledReason}
                  onInstanceModelChange={(instanceId, model) =>
                    applySelection(pickModelSelection(resolved, instanceId, model))
                  }
                />
                <TraitsPicker
                  provider={instanceEntry.driverKind}
                  models={instanceEntry.models}
                  model={resolved.model}
                  modelOptions={resolved.options ?? []}
                  allowPromptInjectedEffort={false}
                  triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                  onModelOptionsChange={(options) =>
                    applySelection(
                      createModelSelection(resolved.instanceId, resolved.model, options),
                    )
                  }
                />
              </>
            ) : !dedicated ? (
              <span className="text-xs text-muted-foreground">{gt`Auto (fast model)`}</span>
            ) : null}
            <Switch
              checked={dedicated}
              disabled={!dedicated && !hasProvider}
              onCheckedChange={(checked) =>
                props.onChange(
                  checked
                    ? createModelSelection(resolved.instanceId, resolved.model, resolved.options)
                    : null,
                )
              }
              aria-label={props.switchAriaLabel}
            />
          </div>
        )
      }
    />
  );
}

function AssistDedicatedModelRow(props: AssistDedicatedModelRowProps) {
  const gt = useGT();
  const scope = useOptionalSettingsScope();
  if (scope !== null) {
    return <ScopedAssistDedicatedModelRow {...props} scope={scope} />;
  }
  return (
    <SettingsRow
      devicePreference
      title={props.title}
      description={props.description}
      control={
        <span className="text-xs text-muted-foreground">
          {gt`Auto (prefers fast models such as Flash / Haiku / Mini)`}
        </span>
      }
    />
  );
}

export function EvieAssistSettings() {
  const gt = useGT();
  const m = useMessages();
  const config = useEvieAssistConfig();
  const cacheCount = useEvieTranslationCacheCount();

  const shortcutText = isMacPlatform(typeof navigator !== "undefined" ? navigator.platform : "")
    ? "Option+Shift+E"
    : "Alt+Shift+E";

  const activeLocaleEntry =
    TARGET_LOCALE_OPTIONS.find((option) => option.id === config.translationTargetLocale) ??
    TARGET_LOCALE_OPTIONS[0]!;
  const activeLocaleLabel = m(activeLocaleEntry.label);

  const activeDisplayEntry = DISPLAY_MODE_OPTIONS.find(
    ([value]) => value === config.translationDisplayMode,
  );
  const activeDisplayLabel = activeDisplayEntry
    ? m(activeDisplayEntry[1])
    : m(DISPLAY_MODE_OPTIONS[0]![1]);

  const anyTranslationEnabled =
    config.thinkingTranslationEnabled ||
    config.stepSummaryTranslationEnabled ||
    config.autoTranslateNewThreadTitle;

  return (
    <>
      <SettingsSection id="evie-prompt-enhancer" title={gt`Prompt enhancement`}>
        <SettingsRow
          devicePreference
          title={gt`One-click prompt enhancer`}
          description={gt`Show an enhance button beside Send and rewrite rough drafts in place using your configured text generation model, with one-click restore.`}
          control={
            <Switch
              checked={config.promptEnhancerEnabled}
              onCheckedChange={(checked) =>
                updateEvieAssistConfig({ promptEnhancerEnabled: Boolean(checked) })
              }
              aria-label={gt`One-click prompt enhancer`}
            />
          }
        />

        {config.promptEnhancerEnabled ? (
          <>
            <AssistDedicatedModelRow
              title={gt`Enhancer model`}
              description={gt`Automatically prefers a fast model (Flash / Haiku / Mini) when off. Toggle on to pin a specific provider or Text Generator model (such as Gemini Flash).`}
              switchAriaLabel={gt`Use a dedicated enhancer model`}
              pickerAriaLabel={gt`Enhancer model`}
              selection={config.promptEnhancerModelSelection}
              onChange={(promptEnhancerModelSelection) =>
                updateEvieAssistConfig({ promptEnhancerModelSelection })
              }
            />

            <SettingsRow
              devicePreference
              title={gt`Enhancer shortcut`}
              description={gt`Press ${{ shortcut: shortcutText }} while focused in the composer to rewrite the current draft.`}
              control={
                <Switch
                  checked={config.promptEnhancerShortcutEnabled}
                  onCheckedChange={(checked) =>
                    updateEvieAssistConfig({ promptEnhancerShortcutEnabled: Boolean(checked) })
                  }
                  aria-label={gt`Enhancer shortcut`}
                />
              }
            />

            <SettingsRow
              devicePreference
              title={gt`Inject project rules`}
              description={gt`Automatically read redacted excerpts from AGENTS.md, CLAUDE.md, or GEMINI.md in the workspace root.`}
              control={
                <Switch
                  checked={config.promptEnhancerIncludeProjectRules}
                  onCheckedChange={(checked) =>
                    updateEvieAssistConfig({ promptEnhancerIncludeProjectRules: Boolean(checked) })
                  }
                  aria-label={gt`Inject project rules`}
                />
              }
            />

            <SettingsRow
              devicePreference
              title={gt`Inject Git workspace changes`}
              description={gt`Include the current branch and changed file paths so rewrites reference the right files.`}
              control={
                <Switch
                  checked={config.promptEnhancerIncludeGitStatus}
                  onCheckedChange={(checked) =>
                    updateEvieAssistConfig({ promptEnhancerIncludeGitStatus: Boolean(checked) })
                  }
                  aria-label={gt`Inject Git workspace changes`}
                />
              }
            />

            <SettingsRow
              devicePreference
              title={gt`Include recent conversation context`}
              description={gt`Attach redacted summaries of the last 2 turns when rewriting follow-up prompts.`}
              control={
                <Switch
                  checked={config.promptEnhancerIncludeRecentTurns}
                  onCheckedChange={(checked) =>
                    updateEvieAssistConfig({ promptEnhancerIncludeRecentTurns: Boolean(checked) })
                  }
                  aria-label={gt`Include recent conversation context`}
                />
              }
            />

            <SettingsRow
              devicePreference
              title={gt`Custom rewrite preferences`}
              description={gt`Optional instructions such as keeping English technical terms or structuring complex tasks into goals and verification steps.`}
              control={
                <div className="flex w-full flex-col gap-1.5 sm:w-80">
                  <textarea
                    rows={3}
                    maxLength={MAX_CUSTOM_REWRITE_PREFERENCE_CHARS}
                    value={config.promptEnhancerCustomPreference}
                    onChange={(event) =>
                      updateEvieAssistConfig({
                        promptEnhancerCustomPreference: event.currentTarget.value,
                      })
                    }
                    placeholder={gt`Optional custom rewrite instructions…`}
                    aria-label={gt`Custom rewrite preferences`}
                    className="w-full resize-y rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs leading-relaxed text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 focus-visible:ring-inset"
                  />
                  <div className="flex items-center justify-between text-2xs text-muted-foreground tabular-nums">
                    <span>
                      {config.promptEnhancerCustomPreference.length} /{" "}
                      {MAX_CUSTOM_REWRITE_PREFERENCE_CHARS}
                    </span>
                    {config.promptEnhancerCustomPreference.length > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          updateEvieAssistConfig({ promptEnhancerCustomPreference: "" })
                        }
                        className="cursor-pointer text-muted-foreground hover:text-foreground"
                      >
                        {gt`Clear`}
                      </button>
                    ) : null}
                  </div>
                </div>
              }
            />
          </>
        ) : null}
      </SettingsSection>

      <SettingsSection id="evie-translation" title={gt`Thinking & title translation`}>
        <SettingsRow
          devicePreference
          title={gt`Translate thinking traces`}
          description={gt`Off by default. Automatically translates foreign-language reasoning blocks using your configured text generation model while preserving code, paths, and identifiers verbatim.`}
          control={
            <Switch
              checked={config.thinkingTranslationEnabled}
              onCheckedChange={(checked) =>
                updateEvieAssistConfig({ thinkingTranslationEnabled: Boolean(checked) })
              }
              aria-label={gt`Translate thinking traces`}
            />
          }
        />

        <SettingsRow
          devicePreference
          title={gt`Translate activity step summaries`}
          description={gt`Off by default. Translates single-line tool and step summaries in the work log; hover any translated step to inspect the original.`}
          control={
            <Switch
              checked={config.stepSummaryTranslationEnabled}
              onCheckedChange={(checked) =>
                updateEvieAssistConfig({ stepSummaryTranslationEnabled: Boolean(checked) })
              }
              aria-label={gt`Translate activity step summaries`}
            />
          }
        />

        <SettingsRow
          devicePreference
          title={gt`Auto-translate new thread titles`}
          description={gt`Off by default. Automatically localizes foreign-language titles generated for new threads without touching existing history.`}
          control={
            <Switch
              checked={config.autoTranslateNewThreadTitle}
              onCheckedChange={(checked) =>
                updateEvieAssistConfig({ autoTranslateNewThreadTitle: Boolean(checked) })
              }
              aria-label={gt`Auto-translate new thread titles`}
            />
          }
        />

        {anyTranslationEnabled || cacheCount > 0 ? (
          <>
            <AssistDedicatedModelRow
              title={gt`Translation model`}
              description={gt`Automatically prefers an ultra-fast model (Flash-Lite / Flash / Haiku / Mini) when off. Toggle on to pin a dedicated translation model.`}
              switchAriaLabel={gt`Use a dedicated translation model`}
              pickerAriaLabel={gt`Translation model`}
              selection={config.translationModelSelection}
              onChange={(translationModelSelection) =>
                updateEvieAssistConfig({ translationModelSelection })
              }
            />

            <SettingsRow
              devicePreference
              title={gt`Translation target language`}
              description={gt`Choose which language thinking traces, step summaries, and new thread titles translate into.`}
              control={
                <div className="w-full sm:w-48">
                  <Select
                    value={config.translationTargetLocale}
                    onValueChange={(value) => {
                      const match = TARGET_LOCALE_OPTIONS.find((option) => option.id === value);
                      if (match) updateEvieAssistConfig({ translationTargetLocale: match.id });
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      className="w-full min-w-0"
                      aria-label={gt`Translation target language`}
                    >
                      <SelectValue>{activeLocaleLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {TARGET_LOCALE_OPTIONS.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {m(option.label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              }
            />

            <SettingsRow
              devicePreference
              title={gt`Thinking translation layout`}
              description={gt`Show original and translated thinking side by side, or show translated text only with a one-click original toggle.`}
              control={
                <div className="w-full sm:w-56">
                  <Select
                    value={config.translationDisplayMode}
                    onValueChange={(value) => {
                      const match = DISPLAY_MODE_OPTIONS.find(([id]) => id === value);
                      if (match) updateEvieAssistConfig({ translationDisplayMode: match[0] });
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      className="w-full min-w-0"
                      aria-label={gt`Thinking translation layout`}
                    >
                      <SelectValue>{activeDisplayLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {DISPLAY_MODE_OPTIONS.map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {m(label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              }
            />

            <SettingsRow
              devicePreference
              title={gt`Local translation cache`}
              description={gt`Cached translations prevent repeated model calls when reopening threads (${{ count: cacheCount }} cached).`}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={cacheCount === 0}
                  onClick={() => clearEvieTranslationCache()}
                >
                  <Trash2Icon className="size-3.5" aria-hidden="true" />
                  <span>{gt`Clear cache`}</span>
                </Button>
              }
            />
          </>
        ) : null}
      </SettingsSection>
    </>
  );
}
