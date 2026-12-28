import { threadKey } from "@t3tools/client-runtime/state/entities";
import { needsTranslationForLocale } from "@t3tools/shared/evieAssistContracts";
import { useEffect, useRef } from "react";

import { useClientSettings } from "../hooks/useSettings";
import { useQuietThreadShells } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { requestEvieTranslation } from "./evieAssistClient";
import {
  getDedicatedAssistModelSelection,
  resolveEffectiveTranslationLocale,
  useEvieAssistConfig,
} from "./evieAssistConfig";

const DEFAULT_UNTITLED_TITLES = new Set(["new thread", "新对话", "新线程"]);

function isPlaceholderTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase();
  return normalized.length === 0 || DEFAULT_UNTITLED_TITLES.has(normalized);
}

/**
 * Watches newly titled threads after the toggle is enabled and translates foreign-language
 * auto-generated titles into the user's target locale without touching existing historical threads.
 */
export function EvieAssistTitleCoordinator() {
  const config = useEvieAssistConfig();
  const uiLanguage = useClientSettings((s) => s.language);
  const enabled = config.autoTranslateNewThreadTitle;
  const allShells = useQuietThreadShells();
  const shells = enabled ? allShells.filter((shell) => shell.sidebarHidden !== true) : [];
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  // Track which threads existed when enabled (so historical threads are never renamed),
  // plus titles already translated/attempted so manual renames back to English never loop.
  const initializedRef = useRef(false);
  const seenHistoricalThreadsRef = useRef<Set<string>>(new Set());
  const handledTitleKeysRef = useRef<Set<string>>(new Set());
  const inFlightThreadsRef = useRef<Set<string>>(new Set());
  const latestTitlesRef = useRef<Map<string, string>>(new Map());

  const targetLocale = resolveEffectiveTranslationLocale(
    config.translationTargetLocale,
    uiLanguage,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to newly generated thread titles and dispatches external translation + rename commands
  useEffect(() => {
    if (!enabled) {
      initializedRef.current = false;
      seenHistoricalThreadsRef.current.clear();
      return;
    }

    const latestMap = new Map<string, string>();
    for (const shell of shells) {
      latestMap.set(
        threadKey({ environmentId: shell.environmentId, threadId: shell.id }),
        shell.title,
      );
    }
    latestTitlesRef.current = latestMap;

    if (!initializedRef.current) {
      initializedRef.current = true;
      for (const shell of shells) {
        const key = threadKey({ environmentId: shell.environmentId, threadId: shell.id });
        // Threads that already have a real title are treated as historical and skipped.
        // Threads still named "New thread" remain eligible once their auto-title lands.
        if (!isPlaceholderTitle(shell.title)) {
          seenHistoricalThreadsRef.current.add(key);
        }
      }
      return;
    }

    for (const shell of shells) {
      const key = threadKey({ environmentId: shell.environmentId, threadId: shell.id });
      if (seenHistoricalThreadsRef.current.has(key)) continue;
      if (inFlightThreadsRef.current.has(key)) continue;

      const currentTitle = shell.title.trim();
      if (isPlaceholderTitle(currentTitle)) continue;

      const titleToken = `${key}\0${targetLocale}\0${currentTitle}`;
      if (handledTitleKeysRef.current.has(titleToken)) continue;
      if (!needsTranslationForLocale(currentTitle, targetLocale)) {
        handledTitleKeysRef.current.add(titleToken);
        seenHistoricalThreadsRef.current.add(key);
        continue;
      }

      handledTitleKeysRef.current.add(titleToken);
      inFlightThreadsRef.current.add(key);

      const dedicatedTranslationSelection = getDedicatedAssistModelSelection(
        config,
        "translate",
        shell.environmentId,
      );

      void requestEvieTranslation(shell.environmentId, {
        kind: "title",
        text: currentTitle,
        targetLocale,
        projectId: shell.projectId,
        ...(dedicatedTranslationSelection ? { modelSelection: dedicatedTranslationSelection } : {}),
      })
        .then(async (translated) => {
          const nextTitle = translated.trim();
          if (!nextTitle || nextTitle === currentTitle) return;
          // Ensure the user did not manually edit the title while translation was in flight.
          if (latestTitlesRef.current.get(key)?.trim() !== currentTitle) return;
          handledTitleKeysRef.current.add(`${key}\0${targetLocale}\0${nextTitle}`);
          seenHistoricalThreadsRef.current.add(key);
          await updateThreadMetadata({
            environmentId: shell.environmentId,
            input: {
              threadId: shell.id,
              title: nextTitle,
            },
          });
        })
        .catch(() => {
          // Non-fatal: keep the original title quietly if translation fails.
        })
        .finally(() => {
          inFlightThreadsRef.current.delete(key);
        });
    }
  }, [config, enabled, shells, targetLocale, updateThreadMetadata]);

  return null;
}
