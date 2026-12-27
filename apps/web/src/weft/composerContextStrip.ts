import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { flushSync } from "react-dom";
import type { ComposerHandleRef } from "../composerHandleContext";
import { closeOpenPopups } from "../components/ui/open-popups";

const WORKSPACE_SHORTCUT_SELECTOR =
  'button[data-composer-shortcut~="composer.workspace"]:not(:disabled)';

/**
 * In the composer context strip, keep the default local checkout uncluttered (machine + project
 * only) and surface workspace controls when a non-default worktree is active or when the right
 * details card no longer exposes the workspace row.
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

function findVisibleWorkspaceTrigger(root: ParentNode | null): HTMLButtonElement | null {
  if (!root) return null;
  for (const button of root.querySelectorAll<HTMLButtonElement>(WORKSPACE_SHORTCUT_SELECTOR)) {
    if (!button.closest("[inert]") && button.checkVisibility({ visibilityProperty: true })) {
      return button;
    }
  }
  return null;
}

function findVisibleDetailsWorkspaceTrigger(
  doc: Document,
  threadRef: ScopedThreadRef,
): HTMLButtonElement | null {
  const detailsKey = `details:${threadRef.environmentId}:${threadRef.threadId}`;
  const panels = doc.querySelectorAll<HTMLElement>(
    `[data-workspace-focus-key="${CSS.escape(detailsKey)}"]`,
  );
  for (const panel of panels) {
    const trigger = findVisibleWorkspaceTrigger(panel);
    if (trigger) return trigger;
  }
  return null;
}

function activateDetailsWorkspaceTrigger(trigger: HTMLButtonElement): void {
  const insidePopover = trigger.closest('[data-thread-details-panel="popover"]') !== null;
  if (!insidePopover && trigger.getAttribute("aria-expanded") !== "true") {
    closeOpenPopups();
  }
  trigger.focus({ preventScroll: true });
  trigger.click();
}

/**
 * Routes `composer.workspace` to the composer strip when workspace controls are shown there,
 * otherwise to the active thread's details panel (opening it inline or as a popover if closed).
 */
export function openComposerWorkspaceControl(input: {
  readonly doc: Document;
  readonly composerElement: HTMLElement | null;
  readonly composerRef: ComposerHandleRef;
  readonly detailsThreadRef: ScopedThreadRef | null;
  readonly canOpenDetailsWorkspace: boolean;
  readonly openDetailsPanel: () => void;
}): boolean {
  const shell =
    input.composerElement?.querySelector<HTMLElement>('[data-slot="composer-shell"]') ?? null;
  if (findVisibleWorkspaceTrigger(shell) !== null) {
    input.composerRef.current?.openControl("composer.workspace");
    return true;
  }

  if (!input.detailsThreadRef) return false;

  const existingTrigger = findVisibleDetailsWorkspaceTrigger(input.doc, input.detailsThreadRef);
  if (existingTrigger !== null) {
    activateDetailsWorkspaceTrigger(existingTrigger);
    return true;
  }

  if (!input.canOpenDetailsWorkspace) return false;

  closeOpenPopups();
  flushSync(() => {
    input.openDetailsPanel();
  });

  const openedTrigger = findVisibleDetailsWorkspaceTrigger(input.doc, input.detailsThreadRef);
  if (openedTrigger !== null) {
    openedTrigger.focus({ preventScroll: true });
    openedTrigger.click();
    return true;
  }

  const targetRef = input.detailsThreadRef;
  const view = input.doc.defaultView;
  if (view) {
    view.requestAnimationFrame(() => {
      const deferredTrigger = findVisibleDetailsWorkspaceTrigger(input.doc, targetRef);
      if (!deferredTrigger) return;
      deferredTrigger.focus({ preventScroll: true });
      deferredTrigger.click();
    });
  }
  return true;
}
