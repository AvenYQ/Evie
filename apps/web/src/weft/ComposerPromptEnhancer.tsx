import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Spinner } from "../components/ui/spinner";
import { isMacPlatform } from "../lib/utils";
import { requestPromptEnhancement } from "./evieAssistClient";
import {
  getDedicatedAssistModelSelection,
  resolveEffectiveTranslationLocale,
  useEvieAssistConfig,
} from "./evieAssistConfig";

const keepFocus = (event: PointerEvent) => event.preventDefault();
const UNCHANGED_HINT_TTL_MS = 2_400;
const ERROR_HINT_TTL_MS = 5_000;

export interface ComposerPromptEnhancerController {
  readonly enabled: boolean;
  readonly shortcutLabel: string | null;
  readonly status: "idle" | "enhancing" | "enhanced" | "unchanged" | "error";
  readonly canEnhance: boolean;
  readonly contextTags: ReadonlyArray<string>;
  readonly errorMessage: string | null;
  readonly enhanceOrCancel: () => void;
  readonly restoreOriginal: () => void;
  readonly dismiss: () => void;
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return message.trim();
    }
  }
  return fallback;
}

export function useComposerPromptEnhancer(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly sessionKey: string;
  readonly prompt: string;
  readonly promptRef: RefObject<string>;
  readonly formRef: RefObject<HTMLFormElement | null>;
  readonly disabled: boolean;
  readonly onReplacePrompt: (start: number, end: number, replacement: string) => void;
}): ComposerPromptEnhancerController {
  const gt = useGT();
  const config = useEvieAssistConfig();
  const [status, setStatus] = useState<"idle" | "enhancing" | "enhanced" | "unchanged" | "error">(
    "idle",
  );
  const [originalDraft, setOriginalDraft] = useState<string | null>(null);
  const [enhancedDraft, setEnhancedDraft] = useState<string | null>(null);
  const [contextTags, setContextTags] = useState<ReadonlyArray<string>>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [trackedSessionKey, setTrackedSessionKey] = useState(input.sessionKey);

  const requestGenRef = useRef(0);
  const activeSessionRef = useRef(input.sessionKey);

  const dismiss = () => {
    requestGenRef.current += 1;
    setStatus("idle");
    setOriginalDraft(null);
    setEnhancedDraft(null);
    setContextTags([]);
    setErrorMessage(null);
  };

  // Reset cleanly during render when switching threads/draft targets or after sending clears the draft.
  if (trackedSessionKey !== input.sessionKey) {
    setTrackedSessionKey(input.sessionKey);
    if (status !== "idle") setStatus("idle");
    if (originalDraft !== null) setOriginalDraft(null);
    if (enhancedDraft !== null) setEnhancedDraft(null);
    if (contextTags.length > 0) setContextTags([]);
    if (errorMessage !== null) setErrorMessage(null);
  } else if (
    (status === "enhanced" || status === "unchanged" || status === "error") &&
    input.prompt.trim().length === 0
  ) {
    setStatus("idle");
    setOriginalDraft(null);
    setEnhancedDraft(null);
    setContextTags([]);
    setErrorMessage(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses transient unchanged/error hints in the bottom-right corner
  useEffect(() => {
    if (status !== "unchanged" && status !== "error") return;
    const ttl = status === "error" ? ERROR_HINT_TTL_MS : UNCHANGED_HINT_TTL_MS;
    const timer = window.setTimeout(() => {
      setStatus((current) => (current === status ? "idle" : current));
      if (status === "error") setErrorMessage(null);
    }, ttl);
    return () => {
      window.clearTimeout(timer);
    };
  }, [status]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks active session key for in-flight enhancement staleness checks
  useEffect(() => {
    activeSessionRef.current = input.sessionKey;
  }, [input.sessionKey]);

  const trimmedPrompt = input.prompt.trim();
  const canEnhance =
    config.promptEnhancerEnabled &&
    !input.disabled &&
    (status === "enhancing" || trimmedPrompt.length > 0);

  const enhanceOrCancel = () => {
    if (!config.promptEnhancerEnabled || input.disabled) return;
    if (status === "enhancing") {
      requestGenRef.current += 1;
      setStatus("idle");
      return;
    }

    const currentDraft = input.promptRef.current;
    if (currentDraft.trim().length === 0) return;

    const gen = ++requestGenRef.current;
    const capturedSessionKey = input.sessionKey;
    setStatus("enhancing");
    setErrorMessage(null);

    const baseOriginal =
      status === "enhanced" && originalDraft !== null && currentDraft === enhancedDraft
        ? originalDraft
        : currentDraft;

    const dedicatedModelSelection = getDedicatedAssistModelSelection(
      config,
      "enhance",
      input.environmentId,
    );

    void requestPromptEnhancement(input.environmentId, {
      draft: currentDraft,
      projectId: input.projectId,
      threadId: input.threadId,
      includeProjectRules: config.promptEnhancerIncludeProjectRules,
      includeGitStatus: config.promptEnhancerIncludeGitStatus,
      includeRecentTurns: config.promptEnhancerIncludeRecentTurns,
      customPreference: config.promptEnhancerCustomPreference,
      targetLocale: resolveEffectiveTranslationLocale(config.translationTargetLocale),
      ...(dedicatedModelSelection ? { modelSelection: dedicatedModelSelection } : {}),
    })
      .then((result) => {
        if (requestGenRef.current !== gen || activeSessionRef.current !== capturedSessionKey) {
          return;
        }
        const latestDraft = input.promptRef.current;
        if (latestDraft !== currentDraft) {
          setStatus("idle");
          return;
        }
        const rewritten = result.enhanced.trim();
        if (!rewritten || rewritten === currentDraft.trim()) {
          setContextTags(result.contextTags);
          setStatus("unchanged");
          return;
        }
        input.onReplacePrompt(0, latestDraft.length, rewritten);
        setOriginalDraft(baseOriginal);
        setEnhancedDraft(rewritten);
        setContextTags(result.contextTags);
        setStatus("enhanced");
      })
      .catch((error) => {
        if (requestGenRef.current !== gen || activeSessionRef.current !== capturedSessionKey) {
          return;
        }
        setErrorMessage(extractErrorMessage(error, gt`Prompt enhancement failed.`));
        setStatus("error");
      });
  };

  const restoreOriginal = () => {
    if (originalDraft === null) return;
    const current = input.promptRef.current;
    input.onReplacePrompt(0, current.length, originalDraft);
    dismiss();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a scoped Option+Shift+E / Escape keydown listener to the composer form element
  useEffect(() => {
    const form = input.formRef.current;
    if (!form || !config.promptEnhancerEnabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (status === "enhancing" && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        enhanceOrCancel();
        return;
      }
      if (
        config.promptEnhancerShortcutEnabled &&
        event.altKey &&
        event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        event.code === "KeyE"
      ) {
        if (
          input.disabled ||
          (status !== "enhancing" && input.promptRef.current.trim().length === 0)
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        enhanceOrCancel();
      }
    };
    form.addEventListener("keydown", handleKeyDown, true);
    return () => {
      form.removeEventListener("keydown", handleKeyDown, true);
    };
  });

  const shortcutLabel = config.promptEnhancerShortcutEnabled
    ? isMacPlatform(typeof navigator !== "undefined" ? navigator.platform : "")
      ? "⌥⇧E"
      : "Alt+Shift+E"
    : null;

  return {
    enabled: config.promptEnhancerEnabled,
    shortcutLabel,
    status,
    canEnhance,
    contextTags,
    errorMessage,
    enhanceOrCancel,
    restoreOriginal,
    dismiss,
  };
}

export function ComposerPromptEnhancerButton({
  controller,
}: {
  readonly controller: ComposerPromptEnhancerController;
}) {
  const gt = useGT();
  if (!controller.enabled) return null;

  const isEnhancing = controller.status === "enhancing";
  const baseLabel = isEnhancing ? gt`Cancel prompt enhancement` : gt`Enhance prompt`;
  const tooltipLabel = controller.shortcutLabel
    ? `${baseLabel} (${controller.shortcutLabel})`
    : baseLabel;

  const formatContextTag = (tag: string): string => {
    if (tag === "git") return gt`Git changes`;
    if (tag === "history") return gt`Recent turns`;
    return tag;
  };

  const restoreTooltip =
    controller.contextTags.length > 0
      ? `${gt`Restore original`} · ${controller.contextTags.map(formatContextTag).join(" · ")}`
      : gt`Restore original`;

  return (
    <div
      data-weft-prompt-enhance-controls="true"
      className="inline-flex shrink-0 items-center gap-1"
    >
      {controller.status === "error" ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-weft-prompt-enhance-pill="error"
              onPointerDown={keepFocus}
              onClick={controller.enhanceOrCancel}
              className="inline-flex h-6.5 max-w-44 shrink-0 cursor-pointer items-center truncate rounded-full border border-destructive/30 bg-destructive/8 px-2.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/15"
            />
          }
          label={controller.errorMessage ?? gt`Prompt enhancement failed.`}
        >
          <span className="truncate">{controller.errorMessage ?? gt`Retry`}</span>
        </SharedTooltipTrigger>
      ) : null}

      {controller.status === "unchanged" ? (
        <button
          type="button"
          data-weft-prompt-enhance-pill="unchanged"
          onPointerDown={keepFocus}
          onClick={controller.dismiss}
          className="inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-full border border-border/60 bg-secondary/60 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          {gt`No change`}
        </button>
      ) : null}

      {controller.status === "enhanced" ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-weft-prompt-enhance-restore="true"
              data-weft-prompt-enhance-pill="enhanced"
              onPointerDown={keepFocus}
              onClick={controller.restoreOriginal}
              className="inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-full border border-border/70 bg-secondary/75 px-2.5 text-xs font-medium whitespace-nowrap text-foreground/90 transition-colors hover:bg-secondary hover:text-foreground"
            />
          }
          label={restoreTooltip}
        >
          {gt`Restore original`}
        </SharedTooltipTrigger>
      ) : null}

      <SharedTooltipTrigger
        render={
          <button
            type="button"
            data-weft-prompt-enhance-button="true"
            data-weft-prompt-enhance-state={controller.status}
            aria-label={baseLabel}
            aria-busy={isEnhancing || undefined}
            disabled={!controller.canEnhance}
            onPointerDown={keepFocus}
            onClick={controller.enhanceOrCancel}
            className={
              isEnhancing
                ? "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-primary transition-[color,background-color,border-color,transform] duration-150 ease-out active:scale-[0.95] active:duration-65"
                : "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[color,background-color,border-color,transform] duration-150 ease-out hover:border-border/60 hover:bg-secondary/75 hover:text-foreground active:scale-[0.95] active:duration-65 disabled:cursor-not-allowed disabled:opacity-40"
            }
          />
        }
        label={tooltipLabel}
      >
        {isEnhancing ? (
          <Spinner size="sm" aria-hidden="true" />
        ) : (
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-[15px]"
            aria-hidden="true"
          >
            <path d="M7.5 1.75L9 5.5L12.75 7L9 8.5L7.5 12.25L6 8.5L2.25 7L6 5.5L7.5 1.75Z" />
            <path d="M12.5 10.5L13.1 12L14.5 12.6L13.1 13.2L12.5 14.6L11.9 13.2L10.5 12.6L11.9 12L12.5 10.5Z" />
          </svg>
        )}
      </SharedTooltipTrigger>
    </div>
  );
}
