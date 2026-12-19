import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef, useState } from "react";

import { useServerConfigs } from "../state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerSettingsAtom } from "../state/server";
import { hasFastDirectAssistGenerator, requestEvieTriage } from "./evieAssistClient";
import {
  resolveDedicatedAssistModelSelectionForEnvironment,
  resolveEffectiveTranslationLocale,
  useEvieAssistConfig,
} from "./evieAssistConfig";
import { useWeftMessages } from "./i18n";
import {
  buildTriageFingerprint,
  buildTriagePromptMemory,
  type OverviewTriageState,
} from "./overviewTriage.logic";
import { saveAiTriageResult } from "./overviewTriageStore";
import {
  extractShellActivityLine,
  resolveOverviewProvider,
  type OverviewThreadItem,
} from "./workspaceOverview.logic";

const MAX_AUTO_TRIAGE_PER_PASS = 8;
const TRIAGE_CONCURRENCY = 2;

export interface OverviewAutoTriageController {
  readonly scoringKeys: ReadonlySet<string>;
  readonly hasFastModel: boolean;
  readonly triggerManualRescore: () => void;
}

/** Enriches active Overview rows via fast-model triage using a direct generator or user-pinned model. */
export function useOverviewAutoTriage(input: {
  readonly items: ReadonlyArray<OverviewThreadItem>;
  readonly triageState: OverviewTriageState;
}): OverviewAutoTriageController {
  const { items, triageState } = input;
  const t = useWeftMessages();
  const assistConfig = useEvieAssistConfig();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primarySettings = useAtomValue(primaryServerSettingsAtom);
  const providersByEnvironment = useEnvironmentProviders();
  const serverConfigs = useServerConfigs();

  const [scoringKeys, setScoringKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [manualRunToken, setManualRunToken] = useState(0);
  const handledManualTokenRef = useRef(0);
  const inFlightFingerprintsRef = useRef<Set<string>>(new Set());
  const failedFingerprintsRef = useRef<Set<string>>(new Set());

  const primaryProviders = primaryEnvironmentId
    ? providersByEnvironment.get(primaryEnvironmentId)
    : undefined;
  const primaryDedicatedModel = resolveDedicatedAssistModelSelectionForEnvironment({
    config: assistConfig,
    purpose: "triage",
    environmentId: primaryEnvironmentId,
    serverSettings: primarySettings,
    providers: primaryProviders,
  });

  const hasEnabledDirectGenerator =
    Object.values(primarySettings.textGenerators ?? {}).some((config) => config.enabled) ||
    [...serverConfigs.values()].some((config) =>
      Object.values(config.settings.textGenerators ?? {}).some((entry) => entry.enabled),
    ) ||
    (primaryEnvironmentId !== null && hasFastDirectAssistGenerator(primaryEnvironmentId)) ||
    items.some((item) => hasFastDirectAssistGenerator(item.thread.environmentId));

  const hasFastModel = hasEnabledDirectGenerator || primaryDedicatedModel !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs bounded async fast-model triage RPCs and mirrors active scoring keys
  useEffect(() => {
    const isManualPass = manualRunToken !== handledManualTokenRef.current;
    if (isManualPass) {
      handledManualTokenRef.current = manualRunToken;
    }
    if (!triageState.aiAutoTriageEnabled && !isManualPass) return;

    const candidates: Array<{
      readonly item: OverviewThreadItem;
      readonly fingerprint: string;
      readonly modelSelection: ReturnType<
        typeof resolveDedicatedAssistModelSelectionForEnvironment
      >;
    }> = [];

    for (const item of items) {
      if (candidates.length >= MAX_AUTO_TRIAGE_PER_PASS) break;
      if (item.urgency === "idle") continue;

      const envServerConfig = serverConfigs.get(item.thread.environmentId);
      const envProviders = providersByEnvironment.get(item.thread.environmentId);
      const envDedicated = resolveDedicatedAssistModelSelectionForEnvironment({
        config: assistConfig,
        purpose: "triage",
        environmentId: item.thread.environmentId,
        serverSettings: envServerConfig?.settings,
        providers: envProviders,
      });
      const effectiveSelection = envDedicated ?? primaryDedicatedModel;

      // In automatic mode (no explicit model pinned), require a fast direct HTTP generator so we
      // never spawn slow background CLI subprocesses unasked.
      if (
        !isManualPass &&
        effectiveSelection === null &&
        !hasEnabledDirectGenerator &&
        !hasFastDirectAssistGenerator(item.thread.environmentId)
      ) {
        continue;
      }

      const modelKey = effectiveSelection
        ? `${effectiveSelection.instanceId}:${effectiveSelection.model}`
        : undefined;
      const fingerprint = buildTriageFingerprint({
        urgency: item.urgency,
        latestRunId: item.thread.latestRun?.runId ?? null,
        updatedAt: item.thread.updatedAt,
        rulesRevision: triageState.rulesRevision,
        ...(modelKey ? { modelKey } : {}),
      });

      const cached = triageState.aiByThreadKey[item.key];
      if (!isManualPass && cached?.fingerprint === fingerprint) continue;
      const inFlightId = `${item.key}@${fingerprint}`;
      if (inFlightFingerprintsRef.current.has(inFlightId)) continue;
      if (!isManualPass && failedFingerprintsRef.current.has(inFlightId)) continue;

      candidates.push({ item, fingerprint, modelSelection: effectiveSelection });
    }

    if (candidates.length === 0) return;

    let cancelled = false;
    const { learnedRules, recentCorrections } = buildTriagePromptMemory(triageState);
    const targetLocale = resolveEffectiveTranslationLocale(assistConfig.translationTargetLocale);

    let cursor = 0;
    const runNext = async (): Promise<void> => {
      while (!cancelled) {
        const next = candidates[cursor];
        cursor += 1;
        if (!next) return;

        const { item, fingerprint, modelSelection } = next;
        const inFlightId = `${item.key}@${fingerprint}`;
        inFlightFingerprintsRef.current.add(inFlightId);
        setScoringKeys((prev) => {
          const copy = new Set(prev);
          copy.add(item.key);
          return copy;
        });

        try {
          const provider = resolveOverviewProvider(item.thread, t.overviewOtherProvider);
          const projectTitle = item.project
            ? item.project.isScratch
              ? t.overviewScratchProject
              : item.project.title
            : t.overviewScratchProject;
          const activitySummary = extractShellActivityLine(item.thread, item.urgency, t);

          const result = await requestEvieTriage(item.thread.environmentId, {
            threadTitle: item.thread.title,
            projectTitle,
            providerLabel: provider.label,
            urgency: item.urgency,
            activitySummary: activitySummary || undefined,
            learnedRules: learnedRules.length > 0 ? [...learnedRules] : undefined,
            recentCorrections: recentCorrections.length > 0 ? [...recentCorrections] : undefined,
            targetLocale,
            projectId: item.thread.projectId,
            ...(modelSelection ? { modelSelection } : {}),
          });

          if (!cancelled) {
            failedFingerprintsRef.current.delete(inFlightId);
            saveAiTriageResult({
              threadKey: item.key,
              level: result.priority,
              headline: result.headline,
              reason: result.reason,
              fingerprint,
              ...(result.decisionKind ? { decisionKind: result.decisionKind } : {}),
              ...(result.question ? { question: result.question } : {}),
              ...(result.options && result.options.length >= 2 ? { options: result.options } : {}),
            });
          }
        } catch {
          failedFingerprintsRef.current.add(inFlightId);
        } finally {
          inFlightFingerprintsRef.current.delete(inFlightId);
          if (!cancelled) {
            setScoringKeys((prev) => {
              if (!prev.has(item.key)) return prev;
              const copy = new Set(prev);
              copy.delete(item.key);
              return copy;
            });
          }
        }
      }
    };

    const workers = Array.from({ length: Math.min(TRIAGE_CONCURRENCY, candidates.length) }, () =>
      runNext(),
    );
    void Promise.all(workers);

    return () => {
      cancelled = true;
    };
  }, [
    assistConfig,
    hasEnabledDirectGenerator,
    items,
    manualRunToken,
    primaryDedicatedModel,
    providersByEnvironment,
    serverConfigs,
    t,
    triageState,
  ]);

  return {
    scoringKeys,
    hasFastModel,
    triggerManualRescore: () => {
      failedFingerprintsRef.current.clear();
      setManualRunToken((value) => value + 1);
    },
  };
}
