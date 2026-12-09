import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import {
  type EvieTranslateKind,
  needsTranslationForLocale,
} from "@t3tools/shared/evieAssistContracts";
import { useGT } from "gt-react";
import { LanguagesIcon } from "lucide-react";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { getCachedEvieTranslation, requestEvieTranslation } from "./evieAssistClient";
import {
  getDedicatedAssistModelSelection,
  resolveEffectiveTranslationLocale,
  useEvieAssistConfig,
} from "./evieAssistConfig";

const STREAMING_TRANSLATE_DEBOUNCE_MS = 2_200;

function useEvieTextTranslation(input: {
  readonly enabled: boolean;
  readonly environmentId: EnvironmentId | null | undefined;
  readonly projectId?: ProjectId | null | undefined;
  readonly kind: Extract<EvieTranslateKind, "thinking" | "step">;
  readonly text: string;
  readonly isStreaming?: boolean | undefined;
}): {
  readonly status: "skipped" | "loading" | "ready" | "error";
  readonly translated: string | null;
  readonly targetLocale: string;
} {
  const config = useEvieAssistConfig();
  const uiLanguage = useClientSettings((s) => s.language);
  const targetLocale = resolveEffectiveTranslationLocale(
    config.translationTargetLocale,
    uiLanguage,
  );
  const trimmed = input.text.trim();
  const shouldTranslate =
    input.enabled &&
    Boolean(input.environmentId) &&
    trimmed.length > 0 &&
    needsTranslationForLocale(trimmed, targetLocale);

  const cachedHit = shouldTranslate
    ? getCachedEvieTranslation({ kind: input.kind, targetLocale, text: trimmed })
    : null;

  const [fetched, setFetched] = useState<{
    readonly sourceKey: string;
    readonly text: string | null;
    readonly failed: boolean;
  } | null>(null);

  const sourceKey = `${input.kind}:${targetLocale}:${trimmed}`;

  const dedicatedTranslationSelection = getDedicatedAssistModelSelection(
    config,
    "translate",
    input.environmentId,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- performs debounced external translation RPC with cancellation cleanup
  useEffect(() => {
    if (!shouldTranslate || cachedHit !== null || !input.environmentId) return;
    let cancelled = false;
    const delayMs = input.isStreaming ? STREAMING_TRANSLATE_DEBOUNCE_MS : 0;

    const timer = window.setTimeout(() => {
      void requestEvieTranslation(input.environmentId!, {
        kind: input.kind,
        text: trimmed,
        targetLocale,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(dedicatedTranslationSelection ? { modelSelection: dedicatedTranslationSelection } : {}),
      })
        .then((translated) => {
          if (cancelled) return;
          setFetched({ sourceKey, text: translated, failed: false });
        })
        .catch(() => {
          if (cancelled) return;
          setFetched({ sourceKey, text: null, failed: true });
        });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    cachedHit,
    dedicatedTranslationSelection,
    input.environmentId,
    input.isStreaming,
    input.kind,
    input.projectId,
    shouldTranslate,
    sourceKey,
    targetLocale,
    trimmed,
  ]);

  if (!shouldTranslate) {
    return { status: "skipped", translated: null, targetLocale };
  }
  if (cachedHit !== null) {
    return { status: "ready", translated: cachedHit, targetLocale };
  }
  if (fetched && fetched.sourceKey === sourceKey) {
    if (fetched.failed) {
      return { status: "error", translated: null, targetLocale };
    }
    if (fetched.text !== null) {
      return { status: "ready", translated: fetched.text, targetLocale };
    }
  }
  return { status: "loading", translated: null, targetLocale };
}

export function EvieTranslatedThinkingEntry(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId | null | undefined;
  readonly text: string;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly skills: ComponentProps<typeof ChatMarkdown>["skills"] | undefined;
  readonly isStreaming: boolean;
  readonly streamingId: string;
  readonly headingLevelOffset: number;
  readonly onUseArtifactTemplate: ComponentProps<typeof ChatMarkdown>["onUseArtifactTemplate"];
  readonly onImageExpand: ComponentProps<typeof ChatMarkdown>["onImageExpand"];
}) {
  const gt = useGT();
  const config = useEvieAssistConfig();
  const [peekOriginal, setPeekOriginal] = useState(false);

  const translation = useEvieTextTranslation({
    enabled: config.thinkingTranslationEnabled,
    environmentId: props.environmentId,
    projectId: props.projectId,
    kind: "thinking",
    text: props.text,
    isStreaming: props.isStreaming,
  });

  const renderMarkdown = (markdownText: string, streaming: boolean, className?: string) => (
    <ChatMarkdown
      className={cn("text-foreground", className)}
      text={markdownText}
      cwd={props.cwd}
      threadRef={props.threadRef}
      {...(props.skills !== undefined ? { skills: props.skills } : {})}
      isStreaming={streaming}
      streamingId={props.streamingId}
      headingLevelOffset={props.headingLevelOffset}
      onUseArtifactTemplate={props.onUseArtifactTemplate}
      onImageExpand={props.onImageExpand}
      lineBreaks
    />
  );

  if (!config.thinkingTranslationEnabled || translation.status === "skipped") {
    return renderMarkdown(props.text, props.isStreaming);
  }

  if (config.translationDisplayMode === "translated-only") {
    const showingTranslated =
      translation.status === "ready" && translation.translated && !peekOriginal;
    return (
      <div className="space-y-1.5" data-weft-thinking-translation="translated-only">
        <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground/80">
          <span className="inline-flex items-center gap-1">
            <LanguagesIcon className="size-3" aria-hidden="true" />
            <span>
              {translation.status === "loading"
                ? gt`Translating…`
                : peekOriginal
                  ? gt`Original`
                  : gt`Translated`}
            </span>
          </span>
          {translation.status === "ready" && translation.translated ? (
            <button
              type="button"
              data-weft-toggle-original="true"
              onClick={(event) => {
                event.stopPropagation();
                setPeekOriginal((prev) => !prev);
              }}
              className="cursor-pointer rounded px-1.5 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {peekOriginal ? gt`Show translation` : gt`Show original`}
            </button>
          ) : null}
        </div>
        {showingTranslated
          ? renderMarkdown(translation.translated!, false)
          : renderMarkdown(props.text, props.isStreaming)}
      </div>
    );
  }

  // Bilingual mode: original prose + serene hairline-accented translated block below.
  return (
    <div className="space-y-2" data-weft-thinking-translation="bilingual">
      {renderMarkdown(props.text, props.isStreaming)}
      {translation.status === "loading" ? (
        <div
          data-weft-thinking-translation-box="true"
          className="flex items-center gap-1.5 text-xs text-muted-foreground/80"
        >
          <LanguagesIcon className="size-3 shrink-0" aria-hidden="true" />
          <span>{gt`Translating thinking…`}</span>
        </div>
      ) : translation.status === "ready" && translation.translated ? (
        <div data-weft-thinking-translation-box="true" className="space-y-1">
          <div className="flex items-center gap-1 text-2xs font-medium text-muted-foreground/75">
            <LanguagesIcon className="size-3 shrink-0" aria-hidden="true" />
            <span>{gt`Translation`}</span>
          </div>
          {renderMarkdown(translation.translated, false, "text-foreground/90")}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Translates a single-line thinking preview or activity step summary inline.
 * Hovering reveals the exact original text in a shared tooltip.
 */
export function EvieTranslatedInlineLabel(props: {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly kind: Extract<EvieTranslateKind, "thinking" | "step">;
  readonly text: string;
  readonly isStreaming?: boolean | undefined;
  readonly render: (displayText: string, originalText: string | null) => ReactNode;
}) {
  const config = useEvieAssistConfig();
  const enabled =
    props.kind === "thinking"
      ? config.thinkingTranslationEnabled
      : config.stepSummaryTranslationEnabled;

  const translation = useEvieTextTranslation({
    enabled,
    environmentId: props.environmentId,
    kind: props.kind,
    text: props.text,
    isStreaming: props.isStreaming,
  });

  if (translation.status === "ready" && translation.translated) {
    return (
      <SharedTooltipTrigger
        label={props.text}
        render={
          <span
            data-weft-inline-translated={props.kind}
            data-weft-original-text={props.text}
            className="inline"
          />
        }
      >
        {props.render(translation.translated, props.text)}
      </SharedTooltipTrigger>
    );
  }
  return <>{props.render(props.text, null)}</>;
}
