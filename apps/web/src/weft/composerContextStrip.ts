import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { flushSync } from "react-dom";
import type { ComposerHandleRef } from "../composerHandleContext";
import { closeOpenPopups } from "../components/ui/open-popups";

export type ComposerDetailsShortcutCommand = "composer.workspace" | "composer.host";

function shortcutSelector(command: ComposerDetailsShortcutCommand): string {
  return `button[data-composer-shortcut~="${command}"]:not(:disabled)`;
}

/**
 * In the composer context strip, keep default local checkouts completely clean (project lives in
 * the composer footer; machine lives in the sidebar switcher and top-right details card) and only
 * surface workspace controls when a non-default worktree is active or when the right details card
 * hides its workspace row.
 */
export function shouldShowComposerWorkspaceControls(input: {
  readonly showGitControls: boolean;
  readonly effectiveEnvMode: "local" | "worktree";
  readonly activeWorktreePath: string | null;
  readonly detailsWorkspaceVisible?: boolean;
}): boolean {
  if (!input.showGitControls) return false;
  return (
    input.effectiveEnvMode === "worktree" ||
    input.activeWorktreePath !== null ||
    input.detailsWorkspaceVisible === false
  );
}

/**
 * The strip beneath the composer only renders when non-default workspace controls need to surface;
 * default local new chats and active local chats leave the area below the composer completely empty.
 */
export function shouldShowEvieComposerContextStrip(input: {
  readonly isDraftHeroState: boolean;
  readonly persistInActiveThreads: boolean;
  readonly hasActiveProject: boolean;
  readonly showWorkspaceControls: boolean;
}): boolean {
  return (
    input.hasActiveProject &&
    input.showWorkspaceControls &&
    (input.isDraftHeroState || input.persistInActiveThreads)
  );
}

function findVisibleShortcutTrigger(
  root: ParentNode | null,
  command: ComposerDetailsShortcutCommand,
): HTMLButtonElement | null {
  if (!root) return null;
  for (const button of root.querySelectorAll<HTMLButtonElement>(shortcutSelector(command))) {
    if (!button.closest("[inert]") && button.checkVisibility({ visibilityProperty: true })) {
      return button;
    }
  }
  return null;
}

function findVisibleDetailsShortcutTrigger(
  doc: Document,
  threadRef: ScopedThreadRef,
  command: ComposerDetailsShortcutCommand,
): HTMLButtonElement | null {
  const detailsKey = `details:${threadRef.environmentId}:${threadRef.threadId}`;
  const panels = doc.querySelectorAll<HTMLElement>(
    `[data-workspace-focus-key="${CSS.escape(detailsKey)}"]`,
  );
  for (const panel of panels) {
    const trigger = findVisibleShortcutTrigger(panel, command);
    if (trigger) return trigger;
  }
  return null;
}

function activateDetailsTrigger(trigger: HTMLButtonElement): void {
  const insidePopover = trigger.closest('[data-thread-details-panel="popover"]') !== null;
  if (!insidePopover && trigger.getAttribute("aria-expanded") !== "true") {
    closeOpenPopups();
  }
  trigger.focus({ preventScroll: true });
  trigger.click();
}

/**
 * Routes `composer.workspace` and `composer.host` to the composer shell when a control is visible
 * there, otherwise to the active thread's details panel (opening it inline or as a popover first
 * when closed).
 */
export function openComposerDetailsControl(input: {
  readonly command: ComposerDetailsShortcutCommand;
  readonly doc: Document;
  readonly composerElement: HTMLElement | null;
  readonly composerRef: ComposerHandleRef;
  readonly detailsThreadRef: ScopedThreadRef | null;
  readonly canOpenDetailsControl: boolean;
  readonly openDetailsPanel: () => void;
}): boolean {
  const shell =
    input.composerElement?.querySelector<HTMLElement>('[data-slot="composer-shell"]') ?? null;
  if (findVisibleShortcutTrigger(shell, input.command) !== null) {
    input.composerRef.current?.openControl(input.command);
    return true;
  }

  if (!input.detailsThreadRef) return false;

  const existingTrigger = findVisibleDetailsShortcutTrigger(
    input.doc,
    input.detailsThreadRef,
    input.command,
  );
  if (existingTrigger !== null) {
    activateDetailsTrigger(existingTrigger);
    return true;
  }

  if (!input.canOpenDetailsControl) return false;

  closeOpenPopups();
  flushSync(() => {
    input.openDetailsPanel();
  });

  const openedTrigger = findVisibleDetailsShortcutTrigger(
    input.doc,
    input.detailsThreadRef,
    input.command,
  );
  if (openedTrigger !== null) {
    openedTrigger.focus({ preventScroll: true });
    openedTrigger.click();
    return true;
  }

  const targetRef = input.detailsThreadRef;
  const view = input.doc.defaultView;
  if (view) {
    view.requestAnimationFrame(() => {
      const deferredTrigger = findVisibleDetailsShortcutTrigger(
        input.doc,
        targetRef,
        input.command,
      );
      if (!deferredTrigger) return;
      deferredTrigger.focus({ preventScroll: true });
      deferredTrigger.click();
    });
  }
  return true;
}

export function openComposerWorkspaceControl(input: {
  readonly doc: Document;
  readonly composerElement: HTMLElement | null;
  readonly composerRef: ComposerHandleRef;
  readonly detailsThreadRef: ScopedThreadRef | null;
  readonly canOpenDetailsWorkspace: boolean;
  readonly openDetailsPanel: () => void;
}): boolean {
  return openComposerDetailsControl({
    command: "composer.workspace",
    doc: input.doc,
    composerElement: input.composerElement,
    composerRef: input.composerRef,
    detailsThreadRef: input.detailsThreadRef,
    canOpenDetailsControl: input.canOpenDetailsWorkspace,
    openDetailsPanel: input.openDetailsPanel,
  });
}
