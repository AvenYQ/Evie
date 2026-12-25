import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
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
import {
  getCachedEvieTranslation,
  requestEvieTranslation,
  useEvieTranslationCacheCount,
} from "./evieAssistClient";
import {
  getDedicatedAssistModelSelection,
  resolveEffectiveTranslationLocale,
  useEvieAssistConfig,
} from "./evieAssistConfig";

const STREAMING_INLINE_DEBOUNCE_MS = 850;
const STREAMING_TAIL_DEBOUNCE_MS = 650;
const STREAMING_TAIL_PUNCTUATION_DEBOUNCE_MS = 420;
const STREAMING_TAIL_MIN_CHARS = 16;

const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/;
const SENTENCE_END_RE = /[.!?。！？:：)"”'’\]]$/;

/**
 * Splits markdown thinking text into logical paragraph/block units on blank lines
 * while keeping fenced code blocks (` ``` ` / `~~~`) intact as single units.
 */
export function splitThinkingBlocks(text: string): ReadonlyArray<string> {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  const flush = () => {
    const joined = current.join("\n").trim();
    if (joined.length > 0) {
      blocks.push(joined);
    }
    current = [];
  };

  for (const line of lines) {
    if (fenceChar === null) {
      const openMatch = FENCE_OPEN_RE.exec(line);
      if (openMatch) {
        const marker = openMatch[1]!;
        fenceChar = marker[0] as "`" | "~";
        fenceLen = marker.length;
        current.push(line);
        continue;
      }
      if (line.trim().length === 0) {
        flush();
        continue;
      }
      current.push(line);
    } else {
      current.push(line);
      const trimmed = line.trim();
      if (
        trimmed.length >= fenceLen &&
        trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
        /^[`~]+$/.test(trimmed) &&
        trimmed[0] === fenceChar
      ) {
        fenceChar = null;
        fenceLen = 0;
      }
    }
  }
  flush();
  return blocks;
}

function isPureFencedCodeBlock(block: string): boolean {
  const lines = block.trim().split("\n");
  if (lines.length < 2) return false;
  const openMatch = FENCE_OPEN_RE.exec(lines[0]!);
  if (!openMatch) return false;
  const marker = openMatch[1]!;
  const ch = marker[0]!;
  const last = lines[lines.length - 1]!.trim();
  return (
    last.length >= marker.length &&
    last.startsWith(ch.repeat(marker.length)) &&
    /^[`~]+$/.test(last) &&
    last[0] === ch
  );
}

function isTranslatableThinkingBlock(block: string, targetLocale: string): boolean {
  if (isPureFencedCodeBlock(block)) return false;
  return needsTranslationForLocale(block, targetLocale);
}

function useEvieIncrementalThinkingTranslation(input: {
  readonly enabled: boolean;
  readonly environmentId: EnvironmentId | null | undefined;
  readonly projectId?: ProjectId | null | undefined;
  readonly text: string;
  readonly isStreaming: boolean;
}): {
  readonly status: "skipped" | "loading" | "ready" | "error";
  readonly translated: string | null;
  readonly translatedWithFallback: string | null;
  readonly isTranslatingMore: boolean;
  readonly targetLocale: string;
} {
  const config = useEvieAssistConfig();
  const uiLanguage = useClientSettings((s) => s.language);
  // Subscribe to cache updates so completed paragraph translations render automatically without setState churn.
  useEvieTranslationCacheCount();

  const targetLocale = resolveEffectiveTranslationLocale(
    config.translationTargetLocale,
    uiLanguage,
  );
  const trimmed = input.text.trim();
  const blocks = trimmed.length > 0 ? splitThinkingBlocks(trimmed) : [];
  const translatableFlags = blocks.map((block) =>
    input.enabled && Boolean(input.environmentId)
      ? isTranslatableThinkingBlock(block, targetLocale)
      : false,
  );
  const hasAnyTranslatable = translatableFlags.some(Boolean);

  // Backward-compatible fast path when an already-completed multi-paragraph entry has a legacy full-text cache hit.
  const legacyFullHit =
    hasAnyTranslatable && !input.isStreaming && blocks.length > 1
      ? getCachedEvieTranslation({ kind: "thinking", targetLocale, text: trimmed })
      : null;

  const [failedKeys, setFailedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [tailSnapshots, setTailSnapshots] = useState<{
    readonly scopeKey: string;
    readonly byIndex: Readonly<Record<number, string>>;
  }>(() => ({ scopeKey: "", byIndex: {} }));

  const dedicatedTranslationSelection = getDedicatedAssistModelSelection(
    config,
    "translate",
    input.environmentId,
  );

  // Scope key groups streaming tail snapshots per locale & first-block prefix so switching entries resets cleanly.
  const scopeKey = `${input.environmentId ?? ""}:${targetLocale}:${blocks[0]?.slice(0, 48) ?? ""}`;
  const activeTailSnapshots = tailSnapshots.scopeKey === scopeKey ? tailSnapshots.byIndex : {};

  // Build settled block signature & active tail for effect dependencies.
  const settledEndIndex = input.isStreaming ? Math.max(0, blocks.length - 1) : blocks.length;
  const settledBlocks = blocks.slice(0, settledEndIndex);
  const settledSignature = settledBlocks.join("\u0000");
  const streamingTailIndex = input.isStreaming && blocks.length > 0 ? blocks.length - 1 : -1;
  const streamingTail = streamingTailIndex >= 0 ? (blocks[streamingTailIndex] ?? "") : "";

  // 1. Translate all settled (immutable) paragraphs immediately with 0ms delay.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dispatches deduplicated RPC translations for settled thinking paragraphs
  useEffect(() => {
    if (!input.enabled || !input.environmentId || legacyFullHit !== null) return;
    if (!settledSignature) return;

    const settledList = settledSignature.split("\u0000");
    let cancelled = false;
    for (const block of settledList) {
      if (!isTranslatableThinkingBlock(block, targetLocale)) continue;
      if (getCachedEvieTranslation({ kind: "thinking", targetLocale, text: block }) !== null) {
        continue;
      }
      const failKey = `${targetLocale}:${block}`;
      if (failedKeys.has(failKey)) continue;

      void requestEvieTranslation(input.environmentId, {
        kind: "thinking",
        text: block,
        targetLocale,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(dedicatedTranslationSelection ? { modelSelection: dedicatedTranslationSelection } : {}),
      }).catch(() => {
        if (cancelled) return;
        setFailedKeys((prev) => {
          if (prev.has(failKey)) return prev;
          const next = new Set(prev);
          next.add(failKey);
          return next;
        });
      });
    }

    return () => {
      cancelled = true;
    };
  }, [
    dedicatedTranslationSelection,
    failedKeys,
    input.enabled,
    input.environmentId,
    input.projectId,
    legacyFullHit,
    settledSignature,
    targetLocale,
  ]);

  // 2. Translate the live streaming tail paragraph after a short adaptive debounce, keeping previous snapshot visible.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces live tail paragraph translation while streaming tokens arrive
  useEffect(() => {
    if (
      !input.enabled ||
      !input.environmentId ||
      streamingTailIndex < 0 ||
      streamingTail.length < STREAMING_TAIL_MIN_CHARS ||
      !isTranslatableThinkingBlock(streamingTail, targetLocale)
    ) {
      return;
    }
    if (
      getCachedEvieTranslation({ kind: "thinking", targetLocale, text: streamingTail }) !== null
    ) {
      return;
    }
    const failKey = `${targetLocale}:${streamingTail}`;
    if (failedKeys.has(failKey)) return;

    let cancelled = false;
    const delayMs = SENTENCE_END_RE.test(streamingTail)
      ? STREAMING_TAIL_PUNCTUATION_DEBOUNCE_MS
      : STREAMING_TAIL_DEBOUNCE_MS;

    const timer = window.setTimeout(() => {
      void requestEvieTranslation(input.environmentId!, {
        kind: "thinking",
        text: streamingTail,
        targetLocale,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(dedicatedTranslationSelection ? { modelSelection: dedicatedTranslationSelection } : {}),
      })
        .then((translated) => {
          if (cancelled) return;
          setTailSnapshots((prev) => ({
            scopeKey,
            byIndex: {
              ...(prev.scopeKey === scopeKey ? prev.byIndex : {}),
              [streamingTailIndex]: translated,
            },
          }));
        })
        .catch(() => {
          if (cancelled) return;
          setFailedKeys((prev) => {
            if (prev.has(failKey)) return prev;
            const next = new Set(prev);
            next.add(failKey);
            return next;
          });
        });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    dedicatedTranslationSelection,
    failedKeys,
    input.enabled,
    input.environmentId,
    input.projectId,
    scopeKey,
    streamingTail,
    streamingTailIndex,
    targetLocale,
  ]);

  if (!hasAnyTranslatable) {
    return {
      status: "skipped",
      translated: null,
      translatedWithFallback: null,
      isTranslatingMore: false,
      targetLocale,
    };
  }

  if (legacyFullHit !== null) {
    return {
      status: "ready",
      translated: legacyFullHit,
      translatedWithFallback: legacyFullHit,
      isTranslatingMore: false,
      targetLocale,
    };
  }

  const readyParts: string[] = [];
  const fallbackParts: string[] = [];
  let translatedBlockCount = 0;
  let pendingTranslatableCount = 0;
  let failedTranslatableCount = 0;
  let totalTranslatableCount = 0;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    const translatable = translatableFlags[i] ?? false;
    if (!translatable) {
      readyParts.push(block);
      fallbackParts.push(block);
      continue;
    }
    totalTranslatableCount += 1;
    const cached = getCachedEvieTranslation({ kind: "thinking", targetLocale, text: block });
    if (cached !== null) {
      readyParts.push(cached);
      fallbackParts.push(cached);
      translatedBlockCount += 1;
      continue;
    }
    const isLiveTail = i === streamingTailIndex;
    const tailSnapshot = isLiveTail ? activeTailSnapshots[i] : undefined;
    if (tailSnapshot) {
      readyParts.push(tailSnapshot);
      fallbackParts.push(tailSnapshot);
      translatedBlockCount += 1;
      pendingTranslatableCount += 1;
      continue;
    }
    const failKey = `${targetLocale}:${block}`;
    if (failedKeys.has(failKey)) {
      failedTranslatableCount += 1;
      fallbackParts.push(block);
    } else {
      pendingTranslatableCount += 1;
      fallbackParts.push(block);
    }
  }

  if (translatedBlockCount > 0) {
    return {
      status: "ready",
      translated: readyParts.join("\n\n"),
      translatedWithFallback: fallbackParts.join("\n\n"),
      isTranslatingMore: pendingTranslatableCount > 0 || input.isStreaming,
      targetLocale,
    };
  }
  if (failedTranslatableCount >= totalTranslatableCount && totalTranslatableCount > 0) {
    return {
      status: "error",
      translated: null,
      translatedWithFallback: null,
      isTranslatingMore: false,
      targetLocale,
    };
  }
  return {
    status: "loading",
    translated: null,
    translatedWithFallback: null,
    isTranslatingMore: true,
    targetLocale,
  };
}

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
    const delayMs = input.isStreaming ? STREAMING_INLINE_DEBOUNCE_MS : 0;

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

  const translation = useEvieIncrementalThinkingTranslation({
    enabled: config.thinkingTranslationEnabled,
    environmentId: props.environmentId,
    projectId: props.projectId,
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
      translation.status === "ready" &&
      (translation.translatedWithFallback ?? translation.translated) &&
      !peekOriginal;
    return (
      <div className="space-y-1.5" data-weft-thinking-translation="translated-only">
        <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground/80">
          <span className="inline-flex items-center gap-1">
            <LanguagesIcon className="size-3" aria-hidden="true" />
            <span>
              {translation.status === "loading" || (translation.isTranslatingMore && !peekOriginal)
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
          ? renderMarkdown(
              translation.translatedWithFallback ?? translation.translated!,
              props.isStreaming,
            )
          : renderMarkdown(props.text, props.isStreaming)}
      </div>
    );
  }

  // Bilingual mode: original prose + serene hairline-accented incremental translated block below.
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
          <div className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground/75">
            <LanguagesIcon className="size-3 shrink-0" aria-hidden="true" />
            <span>{gt`Translation`}</span>
            {translation.isTranslatingMore ? (
              <span className="font-normal text-muted-foreground/60">{gt`Translating…`}</span>
            ) : null}
          </div>
          {renderMarkdown(translation.translated, props.isStreaming, "text-foreground/90")}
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
