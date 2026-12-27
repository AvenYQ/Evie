import "../index.css";
import "./weft.css";

import { RegistryContext } from "@effect/atom-react";
import { EMPTY_SHELL_STATE } from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ShellSnapshot } from "@t3tools/contracts/orchestrationV2";
import type { WorkspaceFolder } from "@t3tools/contracts/workspaceFolders";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { StrictMode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { BranchToolbar } from "../components/BranchToolbar";
import type { EnvMode, EnvironmentOption } from "../components/BranchToolbar.logic";
import { ChatCanvasContext } from "../components/chat/ChatCanvasContext";
import { resolveChatCanvasLayout } from "../components/chat/chatCanvasLayout";
import { ComposerSurface } from "../components/chat/ComposerSurface";
import { ThreadDetailsCard } from "../components/chat/ThreadDetailsCard";
import { PopoverCreateHandle } from "../components/ui/popover";
import { useComposerDraftStore } from "../composerDraftStore";
import { environmentCatalog } from "../connection/catalog";
import { useRightPanelStore } from "../rightPanelStore";
import { filesystemEnvironment } from "../state/filesystem";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../state/server";
import { environmentShell } from "../state/shell";
import { setWorktreeBaseBranch } from "../worktreeRepositoryChoiceStore";
import {
  type ComposerDetailsShortcutCommand,
  openComposerDetailsControl,
  shouldShowComposerWorkspaceControls,
  shouldShowEvieComposerContextStrip,
} from "./composerContextStrip";
import { EvieComposerProjectSlot, useEvieComposerProjectSlot } from "./evieComposerProjectSlot";

const ENV_PRIMARY = EnvironmentId.make("env-primary");
const ENV_STUDIO = EnvironmentId.make("env-studio");
const PROJECT_ID = ProjectId.make("project-evie");
const THREAD_ID = ThreadId.make("thread-draft");

const THREAD_REF: ScopedThreadRef = {
  environmentId: ENV_PRIMARY,
  threadId: THREAD_ID,
};

const ENVIRONMENTS: readonly EnvironmentOption[] = [
  {
    environmentId: ENV_PRIMARY,
    projectId: PROJECT_ID,
    label: "MacBook",
    machine: "laptop",
    isPrimary: true,
  },
  {
    environmentId: ENV_STUDIO,
    projectId: PROJECT_ID,
    label: "Studio",
    machine: "desktop",
    isPrimary: false,
  },
];

const TRACKED_FOLDERS: readonly WorkspaceFolder[] = [
  {
    path: "/workspace/web",
    name: "web",
    state: "git",
    hasCommits: true,
  },
  {
    path: "/workspace/api",
    name: "api",
    state: "git",
    hasCommits: true,
  },
];

function makeProjectShell(
  trackedFolders: readonly WorkspaceFolder[] = [],
): OrchestrationProjectShell {
  const timestamp = IsoDateTime.make("2026-12-27T00:00:00.000Z");
  return {
    id: PROJECT_ID,
    title: TrimmedNonEmptyString.make("Evie"),
    workspaceRoot: TrimmedNonEmptyString.make("/workspace"),
    defaultModelSelection: null,
    scripts: [],
    createdAt: timestamp,
    updatedAt: timestamp,
    ...(trackedFolders.length > 0
      ? {
          trackedFolders: trackedFolders.map((folder) => ({
            path: TrimmedNonEmptyString.make(folder.path),
            name: TrimmedNonEmptyString.make(folder.name),
          })),
        }
      : {}),
  };
}

function makeShellSnapshot(
  trackedFolders: readonly WorkspaceFolder[] = [],
): OrchestrationV2ShellSnapshot {
  return {
    snapshotSequence: 1,
    updatedAt: "2026-12-27T00:00:00.000Z",
    eventLogId: "log-1",
    projects: [makeProjectShell(trackedFolders)],
    threads: [],
  } as unknown as OrchestrationV2ShellSnapshot;
}

function createFixture(options?: { readonly trackedFolders?: readonly WorkspaceFolder[] }) {
  const trackedFolders = options?.trackedFolders ?? [];
  const snapshot = makeShellSnapshot(trackedFolders);
  useRightPanelStore.setState({ threadPanelVisibilityByThreadKey: {} });
  useComposerDraftStore.setState({ draftsByThreadKey: {} } as never);
  setWorktreeBaseBranch({ environmentId: ENV_PRIMARY, id: PROJECT_ID }, "");

  const registry = AtomRegistry.make({
    defaultIdleTTL: 60_000,
    initialValues: [
      Atom.initialValue(
        environmentShell.stateAtom(ENV_PRIMARY),
        AsyncResult.success({
          ...EMPTY_SHELL_STATE,
          status: "live",
          snapshot: Option.some(snapshot),
        }),
        { skipInitialRun: true },
      ),
      Atom.initialValue(serverEnvironment.configValueAtom(ENV_PRIMARY), null, {
        skipInitialRun: true,
      }),
      Atom.initialValue(primaryServerKeybindingsAtom, [], { skipInitialRun: true }),
      Atom.initialValue(
        environmentCatalog.catalogValueAtom,
        {
          isReady: true,
          entries: new Map(),
        },
        { skipInitialRun: true },
      ),
      ...(trackedFolders.length > 0
        ? [
            Atom.initialValue(
              filesystemEnvironment.listFolders({
                environmentId: ENV_PRIMARY,
                input: { projectId: PROJECT_ID },
              }),
              AsyncResult.success({ folders: trackedFolders }),
              { skipInitialRun: true },
            ),
          ]
        : []),
    ],
  });
  const anchor = document.createElement("div");
  document.body.append(anchor);
  const handle = PopoverCreateHandle();
  let triggerShortcut: (command: ComposerDetailsShortcutCommand) => void = () => {};

  return {
    registry,
    anchor: { current: anchor },
    handle,
    registerShortcutTrigger(fn: (command: ComposerDetailsShortcutCommand) => void) {
      triggerShortcut = fn;
    },
    triggerShortcut(command: ComposerDetailsShortcutCommand) {
      triggerShortcut(command);
    },
    [Symbol.dispose]() {
      anchor.remove();
      registry.dispose();
      useRightPanelStore.setState({ threadPanelVisibilityByThreadKey: {} });
      useComposerDraftStore.setState({ draftsByThreadKey: {} } as never);
      setWorktreeBaseBranch({ environmentId: ENV_PRIMARY, id: PROJECT_ID }, "");
    },
  };
}

function ProjectSlotPill() {
  const slot = useEvieComposerProjectSlot();
  if (!slot) return null;
  return createPortal(
    <button type="button" data-composer-context-control="">
      Evie 开发
    </button>,
    slot,
  );
}

const CANVAS_CONTAINER = { width: 1200, height: 800 };
const DETAILS_PLACEMENT = { x: 908, y: 0, right: 12, width: 280, height: 480 } as const;

function ComposerAndDetailsHarness(props: {
  readonly fixture: ReturnType<typeof createFixture>;
  readonly envMode: EnvMode;
  readonly worktreePath?: string | null;
  readonly showBranchControls?: boolean;
  readonly detailsWorkspaceVisible?: boolean;
  readonly detailsInline?: boolean;
  readonly onEnvModeChange?: (mode: EnvMode) => void;
  readonly onOpenComposerControl?: (command: string) => void;
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef({
    openControl: (command: string) => {
      props.onOpenComposerControl?.(command);
    },
  });

  useEffect(() => {
    props.fixture.registerShortcutTrigger((command) => {
      openComposerDetailsControl({
        command,
        doc: document,
        composerElement: overlayRef.current,
        composerRef: composerRef as never,
        detailsThreadRef: THREAD_REF,
        canOpenDetailsControl:
          command === "composer.host" ? true : props.detailsWorkspaceVisible !== false,
        openDetailsPanel: () =>
          useRightPanelStore
            .getState()
            .setThreadPanelOpen(
              THREAD_REF,
              props.detailsInline === false ? "popover" : "inline",
              true,
            ),
      });
    });
  }, [props.detailsInline, props.detailsWorkspaceVisible, props.fixture]);

  const sharedToolbarProps = {
    environmentId: ENV_PRIMARY,
    threadId: THREAD_ID,
    projectId: PROJECT_ID,
    worktreePath: props.worktreePath ?? null,
    isServerThread: false,
    showGitControls: true,
    showBranchControls: props.showBranchControls ?? true,
    envMode: props.envMode,
    onEnvModeChange: props.onEnvModeChange ?? (() => {}),
    startFromOrigin: false,
    onStartFromOriginChange: () => {},
    envLocked: false,
    availableEnvironments: ENVIRONMENTS,
    onEnvironmentChange: () => {},
  };

  return (
    <StrictMode>
      <RegistryContext.Provider value={props.fixture.registry}>
        <div style={{ width: 900 }}>
          <div ref={overlayRef} data-chat-composer-overlay="true">
            <ComposerSurface.Shell contextRow style={{ maxWidth: 680 }}>
              <ComposerSurface.Host>
                <div style={{ height: 40 }} />
                <div data-chat-composer-footer="true" className="flex items-center px-2.5 pb-2.5">
                  <div className="me-2">
                    <button type="button" aria-label="Attach">
                      Attach
                    </button>
                  </div>
                  <EvieComposerProjectSlot />
                </div>
              </ComposerSurface.Host>
              <BranchToolbar
                {...sharedToolbarProps}
                detailsWorkspaceVisible={props.detailsWorkspaceVisible ?? true}
              />
              <ProjectSlotPill />
            </ComposerSurface.Shell>
          </div>

          <ChatCanvasContext
            value={{
              container: CANVAS_CONTAINER,
              lane: { padding: 48, minChatWidth: 640 },
              layout: resolveChatCanvasLayout({ container: CANVAS_CONTAINER, preview: null }),
              previewKey: null,
              measureDetailsCard: () => {},
              detailsCardTopInset: 0,
              preferredDetailsCard: DETAILS_PLACEMENT,
              detailsCardPlacement: props.detailsInline === false ? null : DETAILS_PLACEMENT,
            }}
          >
            <ThreadDetailsCard
              threadRef={THREAD_REF}
              anchor={props.fixture.anchor}
              handle={props.fixture.handle}
              contentKey={`${props.envMode}:${props.showBranchControls ?? true}`}
            >
              {() => (
                <>
                  <BranchToolbar {...sharedToolbarProps} layout="panel" panelSection="machine" />
                  {props.detailsWorkspaceVisible === false ? (
                    <div data-testid="details-no-workspace">No workspace row</div>
                  ) : (
                    <BranchToolbar
                      {...sharedToolbarProps}
                      layout="panel"
                      panelSection="workspace"
                    />
                  )}
                </>
              )}
            </ThreadDetailsCard>
          </ChatCanvasContext>
        </div>
      </RegistryContext.Provider>
    </StrictMode>
  );
}

describe("shouldShowComposerWorkspaceControls & shouldShowEvieComposerContextStrip", () => {
  it("hides default local checkout when right panel shows workspace, and reveals worktree or fallback", () => {
    expect(
      shouldShowComposerWorkspaceControls({
        showGitControls: true,
        effectiveEnvMode: "local",
        activeWorktreePath: null,
        detailsWorkspaceVisible: true,
      }),
    ).toBe(false);

    expect(
      shouldShowComposerWorkspaceControls({
        showGitControls: true,
        effectiveEnvMode: "worktree",
        activeWorktreePath: null,
        detailsWorkspaceVisible: true,
      }),
    ).toBe(true);

    expect(
      shouldShowComposerWorkspaceControls({
        showGitControls: true,
        effectiveEnvMode: "local",
        activeWorktreePath: "/workspace-wt",
        detailsWorkspaceVisible: true,
      }),
    ).toBe(true);

    expect(
      shouldShowComposerWorkspaceControls({
        showGitControls: true,
        effectiveEnvMode: "local",
        activeWorktreePath: null,
        detailsWorkspaceVisible: false,
      }),
    ).toBe(true);

    expect(
      shouldShowEvieComposerContextStrip({
        isDraftHeroState: true,
        persistInActiveThreads: false,
        hasActiveProject: true,
        showWorkspaceControls: false,
      }),
    ).toBe(false);

    expect(
      shouldShowEvieComposerContextStrip({
        isDraftHeroState: true,
        persistInActiveThreads: false,
        hasActiveProject: true,
        showWorkspaceControls: true,
      }),
    ).toBe(true);

    expect(
      shouldShowEvieComposerContextStrip({
        isDraftHeroState: false,
        persistInActiveThreads: true,
        hasActiveProject: true,
        showWorkspaceControls: false,
      }),
    ).toBe(false);
  });
});

describe("composer footer project slot & stripped below-composer context", () => {
  it("places project inside composer footer left and renders nothing below composer on default local multi-machine drafts", async () => {
    using fixture = createFixture();
    await using screen = await render(
      <ComposerAndDetailsHarness fixture={fixture} envMode="local" />,
      { router: false },
    );

    const footer = screen.container.querySelector('[data-chat-composer-footer="true"]');
    expect(footer?.querySelector("[data-evie-project-slot]")?.textContent).toContain("Evie 开发");

    // Nothing renders below the composer (no machine pill, no local checkout pill, no separator).
    const strip = screen.container.querySelector('[data-slot="composer-context-strip"]');
    expect(strip).toBeNull();
    const shell = screen.container.querySelector('[data-slot="composer-shell"]');
    expect(shell?.querySelector('button[data-composer-shortcut~="composer.host"]')).toBeNull();
    expect(shell?.querySelector('button[data-composer-shortcut~="composer.workspace"]')).toBeNull();
  });

  it("surfaces only worktree + sub-repository controls below composer in worktree mode (still no machine pill)", async () => {
    using fixture = createFixture({ trackedFolders: TRACKED_FOLDERS });
    await using screen = await render(
      <ComposerAndDetailsHarness fixture={fixture} envMode="worktree" showBranchControls={false} />,
      { router: false },
    );

    const footer = screen.container.querySelector('[data-chat-composer-footer="true"]');
    expect(footer?.querySelector("[data-evie-project-slot]")?.textContent).toContain("Evie 开发");

    const strip = screen.container.querySelector('[data-slot="composer-context-strip"]');
    expect(strip).not.toBeNull();
    expect(strip?.textContent).toContain("New worktree");
    expect(strip?.textContent).not.toContain("MacBook");
    expect(strip?.querySelector('button[data-composer-shortcut~="composer.host"]')).toBeNull();
    expect(
      strip?.querySelector('[aria-label^="Repositories in the new worktree:"]'),
    ).not.toBeNull();

    const detailsPanel = screen.container.querySelector('[data-thread-details-panel="inline"]');
    const panelRepoTrigger = detailsPanel?.querySelector<HTMLButtonElement>(
      'button[aria-label^="Repositories in the new worktree:"]',
    );
    expect(panelRepoTrigger).not.toBeNull();
    expect(panelRepoTrigger?.querySelector('[data-slot="select-label"]')).not.toBeNull();

    panelRepoTrigger?.click();
    const apiItem = page.getByRole("menuitemcheckbox", { name: /api/i });
    await expect.element(apiItem).toBeVisible();
    await expect.element(page.getByLabelText("Base branch")).toBeVisible();
    await apiItem.click();
    await expect
      .poll(() =>
        strip
          ?.querySelector('[aria-label^="Repositories in the new worktree:"]')
          ?.getAttribute("aria-label"),
      )
      .toContain("1 repository");
  });

  it("keeps workspace picker below composer when the right details panel hides workspace", async () => {
    using fixture = createFixture();
    await using screen = await render(
      <ComposerAndDetailsHarness
        fixture={fixture}
        envMode="local"
        detailsWorkspaceVisible={false}
      />,
      { router: false },
    );

    const strip = screen.container.querySelector('[data-slot="composer-context-strip"]');
    expect(strip?.textContent).toContain("Current checkout");
    expect(strip?.textContent).not.toContain("MacBook");
    expect(
      strip?.querySelector('button[data-composer-shortcut~="composer.workspace"]'),
    ).not.toBeNull();
  });

  it("routes composer.workspace shortcut to composer when worktree pill is visible", async () => {
    using fixture = createFixture();
    const openComposerControl = vi.fn();
    await using _screen = await render(
      <ComposerAndDetailsHarness
        fixture={fixture}
        envMode="worktree"
        onOpenComposerControl={openComposerControl}
      />,
      { router: false },
    );

    await act(() => {
      fixture.triggerShortcut("composer.workspace");
    });
    expect(openComposerControl).toHaveBeenCalledWith("composer.workspace");
  });

  it("routes composer.host shortcut to a closed inline details panel and opens its machine menu", async () => {
    using fixture = createFixture();
    useRightPanelStore.getState().setThreadPanelOpen(THREAD_REF, "inline", false);

    await using screen = await render(
      <ComposerAndDetailsHarness fixture={fixture} envMode="local" detailsInline={true} />,
      { router: false },
    );

    expect(screen.container.querySelector('[data-thread-details-panel="inline"]')).toBeNull();

    await act(() => {
      fixture.triggerShortcut("composer.host");
    });

    expect(screen.container.querySelector('[data-thread-details-panel="inline"]')).not.toBeNull();
    await expect.element(page.getByRole("menuitemradio", { name: /Studio/i })).toBeVisible();
  });

  it("routes composer.workspace shortcut to a closed popover details panel and keeps the popover open", async () => {
    using fixture = createFixture();
    await using _screen = await render(
      <ComposerAndDetailsHarness fixture={fixture} envMode="local" detailsInline={false} />,
      { router: false },
    );

    expect(document.querySelector('[data-thread-details-panel="popover"]')).toBeNull();

    await act(() => {
      fixture.triggerShortcut("composer.workspace");
    });

    await expect.element(page.getByRole("menuitemradio", { name: "New worktree" })).toBeVisible();
    expect(document.querySelector('[data-thread-details-panel="popover"]')).not.toBeNull();

    await act(() => {
      fixture.triggerShortcut("composer.workspace");
    });
    await expect
      .element(page.getByRole("menuitemradio", { name: "New worktree" }))
      .not.toBeInTheDocument();
    expect(document.querySelector('[data-thread-details-panel="popover"]')).not.toBeNull();

    await act(() => {
      fixture.triggerShortcut("composer.workspace");
    });
    await expect.element(page.getByRole("menuitemradio", { name: "New worktree" })).toBeVisible();
    expect(document.querySelector('[data-thread-details-panel="popover"]')).not.toBeNull();
  });
});
