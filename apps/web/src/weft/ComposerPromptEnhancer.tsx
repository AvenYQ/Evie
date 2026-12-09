import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { RotateCcwIcon, Wand2Icon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

import { Button } from "../components/ui/button";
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
  const flashTimerRef = useRef<number | null>(null);

  const clearFlash = () => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    input.formRef.current?.removeAttribute("data-weft-enhanced-flash");
  };

  const setFormEnhancing = (active: boolean) => {
    const form = input.formRef.current;
    if (!form) return;
    if (active) form.setAttribute("data-weft-enhancing", "true");
    else form.removeAttribute("data-weft-enhancing");
  };

  const triggerEnhancedFlash = () => {
    clearFlash();
    const form = input.formRef.current;
    if (!form) return;
    form.setAttribute("data-weft-enhanced-flash", "true");
    flashTimerRef.current = window.setTimeout(() => {
      form.removeAttribute("data-weft-enhanced-flash");
      flashTimerRef.current = null;
    }, 660);
  };

  const dismiss = () => {
    requestGenRef.current += 1;
    setFormEnhancing(false);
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
    (status === "enhanced" || status === "unchanged") &&
    input.prompt.trim().length === 0
  ) {
    setStatus("idle");
    setOriginalDraft(null);
    setEnhancedDraft(null);
    setContextTags([]);
    setErrorMessage(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes composer DOM sheen attributes with enhancement status and cleans up on unmount
  useEffect(() => {
    const form = input.formRef.current;
    if (form) {
      if (status === "enhancing") form.setAttribute("data-weft-enhancing", "true");
      else form.removeAttribute("data-weft-enhancing");
    }
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      form?.removeAttribute("data-weft-enhanced-flash");
      form?.removeAttribute("data-weft-enhancing");
    };
  }, [input.formRef, status]);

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
      setFormEnhancing(false);
      setStatus("idle");
      return;
    }

    const currentDraft = input.promptRef.current;
    if (currentDraft.trim().length === 0) return;

    const gen = ++requestGenRef.current;
    const capturedSessionKey = input.sessionKey;
    setStatus("enhancing");
    setErrorMessage(null);
    setFormEnhancing(true);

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
        setFormEnhancing(false);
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
        triggerEnhancedFlash();
      })
      .catch((error) => {
        if (requestGenRef.current !== gen || activeSessionRef.current !== capturedSessionKey) {
          return;
        }
        setFormEnhancing(false);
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

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          data-weft-prompt-enhance-button="true"
          data-weft-prompt-enhance-state={controller.status}
          aria-label={baseLabel}
          aria-busy={isEnhancing || undefined}
          disabled={!controller.canEnhance}
          onPointerDown={keepFocus}
          onClick={controller.enhanceOrCancel}
          className="shrink-0"
        />
      }
      label={tooltipLabel}
    >
      {isEnhancing ? (
        <Spinner size="sm" aria-hidden="true" />
      ) : (
        <Wand2Icon className="size-4" aria-hidden="true" />
      )}
    </SharedTooltipTrigger>
  );
}

export function ComposerPromptEnhancerBanner({
  controller,
}: {
  readonly controller: ComposerPromptEnhancerController;
}) {
  const gt = useGT();
  if (!controller.enabled) return null;
  if (
    controller.status !== "enhanced" &&
    controller.status !== "unchanged" &&
    controller.status !== "error"
  ) {
    return null;
  }

  const formatContextTag = (tag: string): string => {
    if (tag === "git") return gt`Git changes`;
    if (tag === "history") return gt`Recent turns`;
    return tag;
  };

  if (controller.status === "error") {
    return (
      <div
        data-weft-prompt-enhance-banner="error"
        role="status"
        className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive sm:mx-4"
      >
        <span className="min-w-0 flex-1 truncate">{controller.errorMessage}</span>
        <button
          type="button"
          onPointerDown={keepFocus}
          onClick={controller.enhanceOrCancel}
          className="shrink-0 cursor-pointer font-medium underline underline-offset-2 hover:opacity-80"
        >
          {gt`Retry`}
        </button>
        <button
          type="button"
          aria-label={gt`Dismiss`}
          onPointerDown={keepFocus}
          onClick={controller.dismiss}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-destructive/10"
        >
          <XIcon className="size-3" />
        </button>
      </div>
    );
  }

  if (controller.status === "unchanged") {
    return (
      <div
        data-weft-prompt-enhance-banner="unchanged"
        role="status"
        className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground sm:mx-4"
      >
        <span className="min-w-0 flex-1 truncate">
          {gt`Prompt is already clear. No rewrite was needed.`}
        </span>
        <button
          type="button"
          onPointerDown={keepFocus}
          onClick={controller.enhanceOrCancel}
          className="shrink-0 cursor-pointer font-medium text-foreground/85 underline underline-offset-2 hover:text-foreground"
        >
          {gt`Retry`}
        </button>
        <button
          type="button"
          aria-label={gt`Dismiss`}
          onPointerDown={keepFocus}
          onClick={controller.dismiss}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3" />
        </button>
      </div>
    );
  }

  return (
    <div
      data-weft-prompt-enhance-banner="enhanced"
      role="status"
      className="mx-3 mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground sm:mx-4"
    >
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground/90">
        <Wand2Icon className="size-3 text-primary" aria-hidden="true" />
        <span>{gt`Prompt enhanced`}</span>
      </span>
      {controller.contextTags.length > 0 ? (
        <span className="min-w-0 truncate text-2xs text-muted-foreground/85">
          {controller.contextTags.map(formatContextTag).join(" · ")}
        </span>
      ) : null}
      <div className="ml-auto flex items-center gap-1">
        <button
          type="button"
          data-weft-prompt-enhance-restore="true"
          onPointerDown={keepFocus}
          onClick={controller.restoreOriginal}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium text-foreground/85 transition-colors hover:bg-accent hover:text-foreground"
        >
          <RotateCcwIcon className="size-3" aria-hidden="true" />
          <span>{gt`Restore original`}</span>
        </button>
        <button
          type="button"
          aria-label={gt`Dismiss`}
          onPointerDown={keepFocus}
          onClick={controller.dismiss}
          className="flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3" />
        </button>
      </div>
    </div>
  );
}
