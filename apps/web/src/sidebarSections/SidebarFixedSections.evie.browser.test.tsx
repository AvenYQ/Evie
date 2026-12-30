/**
 * Evie B6: verifies the redesigned sidebar structure (top navigation without duplicate Projects
 * list, in-list Projects & Chats section markers inside the single thread `<ul>`, project filter
 * Combobox moved to the Projects header, flat mode, search hiding, sectionOpenStore persistence,
 * weft attribute isolation, and live thread claims).
 */
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftHeroHeadline } from "../components/chat/DraftHeroHeadline";
import Sidebar from "../components/Sidebar";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import { DraftId } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useScratchProject } from "../hooks/useScratchProject";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { claimSidebarThreads } from "../product/sidebarThreadClaims";
import { useProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import {
  useEnvironmentIdentities,
  useEnvironmentMachines,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import { useUiStateStore } from "../uiStateStore";
import { resetThreadRecapStoreForTests, saveCachedThreadRecap } from "../weft/threadRecapStore";
import {
  getDeviceLastRoute,
  getSelectedSidebarDeviceId,
  recordDeviceLastRoute,
  resetSelectedSidebarDeviceIdForTests,
  setSelectedSidebarDeviceId,
} from "../weft/sidebarDeviceSplit";
import { SidebarDeviceSwitcher } from "../weft/SidebarDeviceSplitPane";
import WorkspaceDonePage from "../weft/WorkspaceDonePage";
import WorkspaceOverviewPage from "../weft/WorkspaceOverviewPage";

vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useScratchProject", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("../components/sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

function makeProject(id: string, title = id, options?: { isScratch?: true }): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title,
    workspaceRoot: `/projects/${id}`,
    ...(options?.isScratch ? { isScratch: true as const } : {}),
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("Evie sidebar sections", () => {
  it("renders single-device boring mode with 3 global nav rows, single Bots slot, workspace divider, in-place Projects header, Quick Chats, and search hiding", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    });
    useUiStateStore.setState({ projectExpandedById: {} });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const alpha = makeProject("alpha", "Alpha");
    const beta = makeProject("beta", "Beta");
    const scratch = makeProject("scratch", "Scratch", { isScratch: true });
    const envId = EnvironmentId.make("local");
    const threads = [
      makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("t-alpha"),
        projectId: alpha.id,
        title: "Alpha thread",
      }),
      makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("t-beta"),
        projectId: beta.id,
        title: "Beta thread",
      }),
      makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("t-scratch"),
        projectId: scratch.id,
        title: "Scratch chat",
      }),
      makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("t-settled"),
        projectId: alpha.id,
        title: "Old settled work",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ];
    vi.mocked(useProjects).mockReturnValue([alpha, beta, scratch]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: alpha.environmentId, projectId: alpha.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/tasks" },
    );

    // Top fixed section enforces 3-band order: Bots -> hairline -> In Progress/Todos -> workspace divider,
    // with zero persistent search input box above Bots.
    const fixed = screen.getByTestId("sidebar-fixed-sections");
    await expect.element(fixed).toBeInTheDocument();
    expect(screen.container.querySelector('input[type="search"][role="combobox"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid="sidebar-projects-section"]')).toBeNull();
    const botsSlot = screen.getByTestId("sidebar-bots-slot");
    const botsNavDivider = screen.getByTestId("sidebar-bots-nav-divider");
    const navSection = screen.getByTestId("sidebar-nav-section");
    const workspaceDivider = screen.getByTestId("sidebar-workspace-divider");
    await expect.element(botsSlot).toBeInTheDocument();
    await expect.element(botsNavDivider).toBeInTheDocument();
    await expect.element(navSection).toBeInTheDocument();
    await expect.element(workspaceDivider).toBeInTheDocument();
    expect(
      Boolean(
        botsSlot.element().compareDocumentPosition(botsNavDivider.element()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(
      Boolean(
        botsNavDivider.element().compareDocumentPosition(navSection.element()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(
      Boolean(
        navSection.element().compareDocumentPosition(workspaceDivider.element()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    const navTracks = Array.from(
      navSection.element().querySelectorAll<HTMLElement>("[data-track]"),
    ).map((el) => el.dataset.track);
    expect(navTracks).toEqual(["nav.overview", "nav.todos"]);

    // Single-device Projects header and Quick Chats folder sit inside the single thread `<ul>`.
    const projectsHeader = screen.getByTestId("sidebar-projects-group-header");
    const chatsHeader = screen.getByTestId("sidebar-chats-header");
    await expect.element(projectsHeader).toBeVisible();
    await expect.element(projectsHeader).toHaveAttribute("data-sidebar-device-header", "single");
    await expect.element(screen.getByTestId("sidebar-projects-add-button")).toBeVisible();
    await expect.element(chatsHeader).toBeVisible();
    expect(projectsHeader.element().parentElement).toBe(chatsHeader.element().parentElement);
    expect(projectsHeader.element().parentElement?.tagName).toBe("UL");
    expect(projectsHeader.element().parentElement?.dataset.sidebarDeviceMode).toBe("single");
    expect(
      projectsHeader.element().querySelectorAll('[data-sidebar-parent^="folder:"]'),
    ).toHaveLength(0);
    // Settled shelf is replaced by the top "Completed" nav view in boring mode.
    expect(screen.container.querySelector('[data-testid="sidebar-settled-header"]')).toBeNull();

    // Real projects show as folders under Projects; Scratch threads sit in the per-device Quick Chats folder.
    const folderHeaders = Array.from(
      screen.container.querySelectorAll<HTMLElement>(
        '[data-testid="sidebar-project-folder"] [data-project-name]',
      ),
    ).map((el) => el.textContent?.trim());
    expect(folderHeaders).toEqual(["Alpha", "Beta"]);
    await expect.element(screen.getByText("Alpha thread").first()).toBeVisible();
    await expect.element(screen.getByText("Beta thread").first()).toBeVisible();
    await expect.element(screen.getByText("Scratch chat").first()).toBeVisible();

    // Quick Chats rows share the folder row markup & weft parent contract with project folder rows.
    const scratchRow = screen
      .getByText("Scratch chat")
      .first()
      .element()
      .closest<HTMLElement>("[data-sidebar-row]");
    expect(scratchRow?.dataset.testid).toBe("sidebar-row-folder");
    expect(scratchRow?.dataset.sidebarParent).toBe("folder:chats");
    expect(scratchRow?.querySelector('[data-testid="project-favicon"]')).toBeNull();

    // Collapsing Quick Chats hides scratch threads and persists to sectionOpenStore.
    const chatsToggle = screen.getByTestId("sidebar-chats-toggle");
    await userEvent.click(chatsToggle);
    await expect.element(chatsToggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Scratch chat")).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem("evie:sidebar:sections-open") ?? "{}")).toEqual({
      chats: false,
    });

    // Persistent sidebar search combobox is removed in Evie's streamlined sidebar (Cmd+K handles search).
    expect(screen.container.querySelector('input[type="search"][role="combobox"]')).toBeNull();
  });

  it("renders flat mode with only a top Chats header, project filter before new chat, and no Projects header", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });

    const alpha = makeProject("alpha", "Alpha");
    const beta = makeProject("beta", "Beta");
    const scratch = makeProject("scratch", "Scratch", { isScratch: true });
    const envId = EnvironmentId.make("local");
    vi.mocked(useProjects).mockReturnValue([alpha, beta, scratch]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("t-alpha"),
        projectId: alpha.id,
        title: "Alpha flat thread",
      }),
      makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("t-beta"),
        projectId: beta.id,
        title: "Beta flat thread",
      }),
      makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("t-scratch"),
        projectId: scratch.id,
        title: "Scratch flat thread",
      }),
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: alpha.environmentId, projectId: alpha.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    expect(
      screen.container.querySelector('[data-testid="sidebar-projects-group-header"]'),
    ).toBeNull();
    const chatsHeader = screen.getByTestId("sidebar-chats-header");
    await expect.element(chatsHeader).toBeVisible();
    await expect.element(screen.getByText("Alpha flat thread").first()).toBeVisible();
    await expect.element(screen.getByText("Beta flat thread").first()).toBeVisible();
    await expect.element(screen.getByText("Scratch flat thread").first()).toBeVisible();

    // Filter icon comes before New chat icon on the flat-mode Chats header.
    const actionTestIds = Array.from(
      chatsHeader
        .element()
        .querySelectorAll<HTMLElement>(
          '[data-testid="sidebar-projects-filter-button"], [data-testid="sidebar-chats-new-button"]',
        ),
    ).map((el) => el.dataset.testid);
    expect(actionTestIds).toEqual(["sidebar-projects-filter-button", "sidebar-chats-new-button"]);

    // Filtering works in flat mode via the same project scope Combobox.
    await userEvent.click(screen.getByTestId("sidebar-projects-filter-button"));
    await userEvent.click(page.getByRole("option", { name: "Alpha" }));
    await expect.element(screen.getByText("Alpha flat thread").first()).toBeVisible();
    await expect.element(screen.getByText("Beta flat thread")).not.toBeInTheDocument();
  });

  it("hides claimed threads from the sidebar thread list immediately", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });

    const proj = makeProject("alpha", "Alpha");
    const envId = EnvironmentId.make("local");
    const regularThread = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("t-regular"),
      projectId: proj.id,
      title: "Regular thread",
    });
    const botThread = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("t-bot"),
      projectId: proj.id,
      title: "Bot permanent chat",
    });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([regularThread, botThread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("Regular thread").first()).toBeVisible();
    await expect.element(screen.getByText("Bot permanent chat").first()).toBeVisible();

    let release: (() => void) | undefined;
    try {
      await act(() => {
        release = claimSidebarThreads("test-bots", [`${envId}:${botThread.id}`]);
      });
      await expect.element(screen.getByText("Regular thread").first()).toBeVisible();
      await expect.element(screen.getByText("Bot permanent chat")).not.toBeInTheDocument();
    } finally {
      release?.();
    }
  });

  it("collapses project folders cleanly with zero leaked rows even for open, working, or pending threads", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.setState({ projectExpandedById: {} });
    });
    useUiStateStore.setState({ projectExpandedById: {} });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const mini = EnvironmentId.make("local");
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(mini);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: mini, label: "Mac mini" },
    ] as never);
    vi.mocked(useEnvironmentMachines).mockReturnValue(
      new Map<EnvironmentId, EnvironmentMachineKind>([[mini, "mac-mini"]]),
    );
    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      environments: [
        {
          environmentId: mini,
          label: "Mac mini",
          displayUrl: null,
          relayManaged: false,
          pinned: false,
          connection: { phase: "connected" },
          serverConfig: null,
          entry: { target: { label: "Mac mini" } },
        },
      ] as never,
      presentationById: new Map(),
    });

    const pane = makeProject("pane", "Pane");
    const openThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-open"),
      projectId: pane.id,
      title: "Currently open chat",
    });
    const workingThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-working"),
      projectId: pane.id,
      title: "Background build",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        status: "running",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
    });
    const approvalThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-approval"),
      projectId: pane.id,
      title: "Needs approval run",
      hasPendingApprovals: true,
    });

    vi.mocked(useProjects).mockReturnValue([pane]);
    vi.mocked(useQuietThreadShells).mockReturnValue([openThread, workingThread, approvalThread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId: mini, threadId: openThread.id },
    });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: mini, projectId: pane.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: { environmentId: mini, threadId: openThread.id },
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    // Empty Quick Chats stays hidden; no total folder counts clutter collapsed folders.
    expect(screen.container.querySelector('[data-testid="sidebar-chats-header"]')).toBeNull();
    await expect.element(screen.getByText("Currently open chat").first()).toBeVisible();
    await expect.element(screen.getByText("Background build").first()).toBeVisible();
    await expect.element(screen.getByText("Needs approval run").first()).toBeVisible();

    const folderButton = screen.container.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-project-folder"] > button',
    )!;
    await userEvent.click(folderButton);

    await expect.element(folderButton).toHaveAttribute("aria-expanded", "false");
    await expect.element(folderButton).toHaveAttribute("data-contains-active-thread", "true");
    await expect.element(screen.getByText("Currently open chat")).not.toBeInTheDocument();
    await expect.element(screen.getByText("Background build")).not.toBeInTheDocument();
    await expect.element(screen.getByText("Needs approval run")).not.toBeInTheDocument();
    // Raycast-style project row: unified folder icon at rest + quiet inline thread count when collapsed.
    expect(folderButton.querySelector("svg.lucide-folder")).not.toBeNull();
    expect(folderButton.querySelector("[data-folder-count]")?.textContent).toBe("3");
    expect(
      folderButton.parentElement?.querySelector('[data-folder-status-dot="attention"]'),
    ).not.toBeNull();
  });

  it("renders multi-device equal-peer sticky groups in one scroll list, keeps same-name folders separate, and populates Overview & Done", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.setState({ projectExpandedById: {} });
    });
    useUiStateStore.setState({ projectExpandedById: {} });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const mini = EnvironmentId.make("env-mini");
    const mbp = EnvironmentId.make("env-mbp");
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(mini);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: mini, label: "Mac mini" },
      { environmentId: mbp, label: "MacBook Pro" },
    ] as never);
    vi.mocked(useEnvironmentMachines).mockReturnValue(
      new Map<EnvironmentId, EnvironmentMachineKind>([
        [mini, "mac-mini"],
        [mbp, "laptop"],
      ]),
    );
    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      environments: [
        {
          environmentId: mini,
          label: "Mac mini",
          displayUrl: null,
          relayManaged: false,
          pinned: false,
          connection: { phase: "connected" },
          serverConfig: null,
          entry: { target: { label: "Mac mini" } },
        },
        {
          environmentId: mbp,
          label: "MacBook Pro",
          displayUrl: null,
          relayManaged: false,
          pinned: false,
          connection: { phase: "connected" },
          serverConfig: null,
          entry: { target: { label: "MacBook Pro" } },
        },
      ] as never,
      presentationById: new Map(),
    });

    const repoIdentity = {
      canonicalKey: "github.com/acme/pane",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/pane.git",
      },
      displayName: "acme/pane",
      provider: SourceControlProviderKind.make("github"),
      owner: "acme",
      name: "pane",
    };
    const miniPane: Project = {
      ...makeProject("pane-mini", "Pane"),
      environmentId: mini,
      repositoryIdentity: repoIdentity,
    };
    const mbpPane: Project = {
      ...makeProject("pane-mbp", "Pane"),
      environmentId: mbp,
      repositoryIdentity: repoIdentity,
    };
    const miniThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-mini"),
      projectId: miniPane.id,
      title: "Mini shader pass",
    });
    const mbpThread = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("t-mbp"),
      projectId: mbpPane.id,
      title: "Laptop UI tweak",
      hasPendingApprovals: true,
    });
    const mbpDoneThread = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("t-mbp-done"),
      projectId: mbpPane.id,
      title: "Finished laptop migration",
      settledOverride: "settled",
      settledAt: "2026-12-10T00:00:00.000Z",
    });

    const openScratchProject = vi.fn().mockResolvedValue(null);
    const startScratchThread = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useScratchProject).mockReturnValue({
      scratchWorkspaceRootFor: (environmentId) =>
        environmentId === mini
          ? "/Users/mini/.evie/scratch"
          : environmentId === mbp
            ? "/Users/mbp/.evie/scratch"
            : null,
      scratchEnvironmentId: () => mini,
      resolveScratchEnvironmentFor: (preferred) => preferred ?? mini,
      openScratchProject,
      startScratchThread,
    });
    vi.mocked(useProjects).mockReturnValue([miniPane, mbpPane]);
    vi.mocked(useQuietThreadShells).mockReturnValue([miniThread, mbpThread, mbpDoneThread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: mini, projectId: miniPane.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    resetSelectedSidebarDeviceIdForTests();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        <SidebarDeviceSwitcher />
      </SidebarProvider>,
    );

    // Multi-device sidebar stays pure and suffix-free: renders one "Projects" header scoped to active device (mini first).
    const projectsHeader = screen.getByTestId("sidebar-projects-group-header");
    await expect.element(projectsHeader).toBeVisible();
    await expect.element(screen.getByText("Mini shader pass").first()).toBeVisible();
    await expect.element(screen.getByText("Laptop UI tweak")).not.toBeInTheDocument();

    // Footer machine switcher exposes an activity dot for the inactive machine (MacBook Pro) and switches cleanly.
    const switcher = screen.getByTestId("sidebar-footer-device-switcher");
    await expect.element(switcher).toBeVisible();
    await expect.element(screen.getByTestId("sidebar-footer-other-device-dot")).toBeInTheDocument();
    await userEvent.click(switcher);
    await userEvent.click(screen.getByTestId(`sidebar-device-option-${mbp}`));

    await expect.element(screen.getByText("Laptop UI tweak").first()).toBeVisible();
    await expect.element(screen.getByText("Mini shader pass")).not.toBeInTheDocument();
    expect(screen.container.querySelector('[data-testid="sidebar-remote-dock"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid="sidebar-device-resizer"]')).toBeNull();
    resetSelectedSidebarDeviceIdForTests();

    // WorkspaceOverviewPage spotlights pending approval in Split Inbox and separates devices cleanly in All Projects.
    window.localStorage.removeItem("evie:overview-layout:v2");
    await using overview = await render(
      <SidebarProvider>
        <WorkspaceOverviewPage />
      </SidebarProvider>,
      { router: "/overview" },
    );
    await expect.element(overview.getByTestId("overview-split-layout")).toBeVisible();
    await expect.element(overview.getByText("Laptop UI tweak").first()).toBeVisible();
    await expect.element(overview.getByTestId(`overview-device-pill-${mbp}`)).toBeVisible();
    await userEvent.click(overview.getByTestId("overview-layout-projects"));
    await expect.element(overview.getByTestId(`overview-device-section-${mbp}`)).toBeVisible();
    window.localStorage.removeItem("evie:overview-layout:v2");

    // WorkspaceDonePage opens the unified Overview workbench directly on the Completed split-view tab,
    // previews cached session summaries in the rail, supports searching by summary keywords, and switches
    // back to Active tabs in-place without leaving the workbench.
    resetThreadRecapStoreForTests();
    saveCachedThreadRecap({
      environmentId: mbp,
      threadId: mbpDoneThread.id,
      locale: "en",
      recap: {
        summary: "Migrated deployment pipeline to zero-downtime blue-green rollouts.",
        bullets: ["Verified rollback health checks"],
        anchorMessageId: "msg-done-1",
        generatedAt: "2026-12-26T06:00:00.000Z",
        cached: false,
      },
    });
    try {
      await using donePage = await render(
        <SidebarProvider>
          <WorkspaceDonePage />
        </SidebarProvider>,
        { router: "/done" },
      );
      await expect
        .element(donePage.getByTestId("overview-bucket-done"))
        .toHaveAttribute("aria-selected", "true");
      await expect.element(donePage.getByTestId("overview-done-split-layout")).toBeVisible();
      await expect.element(donePage.getByTestId(`overview-device-pill-${mbp}`)).toBeVisible();
      await expect.element(donePage.getByText("Finished laptop migration").first()).toBeVisible();
      await expect.element(donePage.getByTestId("overview-done-stage-pane")).toBeVisible();
      await expect
        .element(
          donePage
            .getByText("Migrated deployment pipeline to zero-downtime blue-green rollouts.")
            .first(),
        )
        .toBeVisible();

      // Search matches cached summary keywords even when not present in the thread title.
      await userEvent.fill(donePage.getByTestId("done-search-input"), "blue-green");
      await expect.element(donePage.getByText("Finished laptop migration").first()).toBeVisible();
      await userEvent.fill(donePage.getByTestId("done-search-input"), "nonexistent-keyword");
      await expect.element(donePage.getByTestId("done-empty-state")).toBeVisible();

      // Switching back to the Active tab stays inside the same workbench.
      await userEvent.click(donePage.getByTestId("overview-bucket-all"));
      await expect.element(donePage.getByTestId("overview-split-layout")).toBeVisible();
    } finally {
      resetThreadRecapStoreForTests();
    }

    // DraftHeroHeadline on MacBook Pro scopes its dropdown strictly to MacBook Pro + No project + Add project.
    const mbpPrint: Project = {
      ...makeProject("print-mbp", "3D Print"),
      environmentId: mbp,
    };
    const miniOnly: Project = {
      ...makeProject("mini-only", "Mini Only"),
      environmentId: mini,
    };
    vi.mocked(useProjects).mockReturnValue([miniPane, miniOnly, mbpPane, mbpPrint]);
    vi.mocked(openCommandPalette).mockClear();
    const draftId = DraftId.make("draft-mbp-scoped");
    await using _hero = await render(
      <TooltipProvider>
        <DraftHeroHeadline
          draftId={draftId}
          activeProjectRef={scopeProjectRef(mbp, mbpPrint.id)}
          activeProjectTitle={mbpPrint.title}
        />
      </TooltipProvider>,
    );
    const pickerTrigger = page.getByRole("combobox", { name: "3D Print" });
    await expect.element(pickerTrigger).toBeVisible();
    await userEvent.click(pickerTrigger);
    await expect.element(page.getByRole("option", { name: "No project" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "3D Print" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Pane" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Add project" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Mini Only" })).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("option", { name: "No project" }));
    await vi.waitFor(() => {
      expect(openScratchProject).toHaveBeenCalledWith(mbp);
    });

    await userEvent.click(pickerTrigger);
    await userEvent.click(page.getByRole("option", { name: "Add project" }));
    expect(openCommandPalette).toHaveBeenCalledWith({
      open: "add-project",
      draftId,
      environmentId: mbp,
    });
  });

  it("keeps unpinned non-archived project folders visible after all their threads are settled while hiding empty archived projects", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.setState({ projectExpandedById: {} });
    });
    useUiStateStore.setState({ projectExpandedById: {} });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const mini = EnvironmentId.make("env-mini");
    const mbp = EnvironmentId.make("env-mbp");
    const miniActiveProject: Project = {
      ...makeProject("proj-keep-mini", "Pane"),
      environmentId: mini,
    };
    const mbpActiveProject: Project = {
      ...makeProject("proj-keep-mbp", "DeepSeek Harness"),
      environmentId: mbp,
    };
    const archivedProject: Project = {
      ...makeProject("proj-archived", "Old Archive"),
      environmentId: mini,
      archivedAt: "2026-12-01T00:00:00.000Z",
    };
    const settledThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-all-done"),
      projectId: miniActiveProject.id,
      title: "Already finished thread",
      settledOverride: "settled",
      settledAt: "2026-12-18T00:00:00.000Z",
    });

    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [mini, { cwd: "/Users/mini", providers: [] } as never],
        [mbp, { cwd: "/Users/mbp", providers: [] } as never],
      ]),
    );
    vi.mocked(useProjects).mockReturnValue([miniActiveProject, mbpActiveProject, archivedProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([settledThread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: mini, projectId: miniActiveProject.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    resetSelectedSidebarDeviceIdForTests();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/overview" },
    );

    const readFolderNames = () =>
      Array.from(
        screen.container.querySelectorAll<HTMLElement>(
          '[data-testid="sidebar-project-folder"] [data-project-name]',
        ),
      ).map((el) => el.textContent?.trim());
    // Unpinned non-archived projects stay visible for the active machine with zero settled threads listed;
    // explicitly archived projects with no active threads stay hidden.
    expect(readFolderNames()).toEqual(["Pane"]);
    await expect.element(screen.getByText("Already finished thread")).not.toBeInTheDocument();

    setSelectedSidebarDeviceId(mbp);
    await expect.element(screen.getByText("DeepSeek Harness").first()).toBeVisible();
    expect(readFolderNames()).toEqual(["DeepSeek Harness"]);
    resetSelectedSidebarDeviceIdForTests();
  });

  it("keeps pinned threads strictly inside their owning machine in multi-device mode without leaking above device headers", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.setState({ projectExpandedById: {} });
    });
    useUiStateStore.setState({ projectExpandedById: {} });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const mbp = EnvironmentId.make("env-mbp");
    const mini = EnvironmentId.make("env-mini");
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(mbp);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: mbp, label: "MacBook" },
      { environmentId: mini, label: "Mac mini" },
    ] as never);
    vi.mocked(useEnvironmentMachines).mockReturnValue(
      new Map<EnvironmentId, EnvironmentMachineKind>([
        [mbp, "laptop"],
        [mini, "mac-mini"],
      ]),
    );
    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      environments: [
        {
          environmentId: mbp,
          label: "MacBook",
          displayUrl: null,
          relayManaged: false,
          pinned: false,
          connection: { phase: "connected" },
          serverConfig: null,
          entry: { target: { label: "MacBook" } },
        },
        {
          environmentId: mini,
          label: "Mac mini",
          displayUrl: null,
          relayManaged: false,
          pinned: false,
          connection: { phase: "connected" },
          serverConfig: null,
          entry: { target: { label: "Mac mini" } },
        },
      ] as never,
      presentationById: new Map(),
    });
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [mbp, { cwd: "/Users/mbp", providers: [] } as never],
        [mini, { cwd: "/Users/mini", providers: [] } as never],
      ]),
    );

    const mbpProject: Project = {
      ...makeProject("proj-mbp", "Local App"),
      environmentId: mbp,
    };
    const miniDevProject: Project = {
      ...makeProject("proj-mini-dev", "Software Dev"),
      environmentId: mini,
    };
    const miniDesktopProject: Project = {
      ...makeProject("proj-mini-desktop", "Desktop"),
      environmentId: mini,
    };

    const mbpThread = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("t-mbp-regular"),
      projectId: mbpProject.id,
      title: "MacBook regular task",
    });
    const miniPinnedPrimary = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-mini-pinned-1"),
      projectId: miniDevProject.id,
      title: "Pinned benchmark automation",
      pinnedAt: "2026-12-19T10:00:00.000Z",
      hasPendingApprovals: true,
    });
    const miniPinnedSecondary = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-mini-pinned-2"),
      projectId: miniDesktopProject.id,
      title: "Pinned anime prompt",
      pinnedAt: "2026-12-19T09:00:00.000Z",
    });
    const miniRegularThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-mini-regular"),
      projectId: miniDevProject.id,
      title: "Regular mini task",
    });

    vi.mocked(useProjects).mockReturnValue([mbpProject, miniDevProject, miniDesktopProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      mbpThread,
      miniPinnedPrimary,
      miniPinnedSecondary,
      miniRegularThread,
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: mbp, projectId: mbpProject.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    resetSelectedSidebarDeviceIdForTests();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/overview" },
    );

    // Viewing MacBook Pro: Mac mini's pinned & regular threads stay strictly isolated out of the list,
    // and no Pinned header appears when the active machine has no pinned threads.
    await expect.element(screen.getByTestId("sidebar-projects-group-header")).toBeVisible();
    await expect.element(screen.getByText("MacBook regular task").first()).toBeVisible();
    await expect.element(screen.getByText("Pinned benchmark automation")).not.toBeInTheDocument();
    await expect.element(screen.getByText("Regular mini task")).not.toBeInTheDocument();
    expect(screen.container.querySelector('[data-testid="sidebar-pinned-header"]')).toBeNull();
    expect(
      screen.container.querySelector('[data-testid="sidebar-pinned-section-header"]'),
    ).toBeNull();

    // Switching sidebar to Mac mini shows a Pinned section ABOVE Projects with ONLY Mac mini's
    // single-line pinned thread titles (no card box, no project name, no redundant "Mac mini" subtitle).
    setSelectedSidebarDeviceId(mini);
    const pinnedHeader = screen.getByTestId("sidebar-pinned-section-header");
    await expect.element(pinnedHeader).toBeVisible();
    expect(pinnedHeader.element().textContent?.trim()).toBe("Pinned");
    await expect.element(screen.getByText("Pinned benchmark automation").first()).toBeVisible();
    await expect.element(screen.getByText("Pinned anime prompt").first()).toBeVisible();
    await expect.element(screen.getByText("Regular mini task").first()).toBeVisible();
    await expect.element(screen.getByText("MacBook regular task")).not.toBeInTheDocument();

    const list = screen.container.querySelector<HTMLUListElement>(
      'ul[data-sidebar-device-mode="multi"]',
    )!;
    const semanticRows = () =>
      Array.from(list.children).filter(
        (el): el is HTMLElement =>
          el instanceof HTMLElement && el.getAttribute("aria-hidden") !== "true",
      );
    const directChildren = semanticRows();
    expect(directChildren[0]?.dataset.testid).toBe("sidebar-pinned-section-header");
    const miniPinned1Index = directChildren.findIndex(
      (el) => el.dataset.threadItem === `${mini}:${miniPinnedPrimary.id}`,
    );
    const miniPinned2Index = directChildren.findIndex(
      (el) => el.dataset.threadItem === `${mini}:${miniPinnedSecondary.id}`,
    );
    const miniProjectsHeaderIndex = directChildren.findIndex(
      (el) => el.dataset.testid === "sidebar-projects-group-header",
    );
    const miniFirstFolderIndex = directChildren.findIndex(
      (el) => el.dataset.testid === "sidebar-project-folder",
    );
    expect(miniPinned1Index).toBe(1);
    expect(miniPinned2Index).toBe(2);
    expect(miniProjectsHeaderIndex).toBe(3);
    expect(miniFirstFolderIndex).toBeGreaterThan(miniProjectsHeaderIndex);
    expect(
      directChildren[miniPinned1Index]?.querySelector('[data-testid="sidebar-row-pinned"]'),
    ).not.toBeNull();
    expect(
      directChildren[miniPinned2Index]?.querySelector('[data-testid="sidebar-row-pinned"]'),
    ).not.toBeNull();
    expect(directChildren[miniPinned1Index]?.textContent).not.toContain("Mac mini");
    expect(directChildren[miniPinned1Index]?.textContent).not.toContain("Software Dev");
    expect(directChildren[miniPinned2Index]?.textContent).not.toContain("Mac mini");
    expect(directChildren[miniPinned2Index]?.textContent).not.toContain("Desktop");
    expect(directChildren[miniPinned1Index]?.querySelector("svg.lucide-pin")).toBeNull();
    expect(directChildren[miniPinned2Index]?.querySelector("svg.lucide-pin")).toBeNull();
    resetSelectedSidebarDeviceIdForTests();
  });

  it("synchronizes machine workspace on switch (per-machine route memory + global page preservation) and reverse-syncs sidebar on route change", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => {
      __setClientSettingsForTests(previousSettings);
      resetSelectedSidebarDeviceIdForTests();
    });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const mbp = EnvironmentId.make("env-mbp-sync");
    const mini = EnvironmentId.make("env-mini-sync");
    const mbpProject: Project = {
      ...makeProject("proj-mbp-sync", "Evie"),
      environmentId: mbp,
    };
    const miniProject: Project = {
      ...makeProject("proj-mini-sync", "Pane"),
      environmentId: mini,
    };
    const mbpThread = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("t-mbp-sync"),
      projectId: mbpProject.id,
      title: "MacBook chief thread",
    });
    const miniThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-mini-sync"),
      projectId: miniProject.id,
      title: "Mac mini whale thread",
    });

    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(mbp);
    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      environments: [
        {
          environmentId: mbp,
          label: "MacBook",
          connection: { phase: "connected" },
        } as never,
        {
          environmentId: mini,
          label: "Mac mini",
          connection: { phase: "connected" },
        } as never,
      ],
      hasEnvironments: true,
    } as never);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: mbp, label: "MacBook" },
      { environmentId: mini, label: "Mac mini" },
    ] as never);
    vi.mocked(useEnvironmentMachines).mockReturnValue(
      new Map<EnvironmentId, EnvironmentMachineKind>([
        [mbp, "laptop"],
        [mini, "mac-mini"],
      ]),
    );
    const startScratchThread = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useScratchProject).mockReturnValue({
      scratchWorkspaceRootFor: (environmentId) =>
        environmentId === mini
          ? "/Users/mini/.evie/scratch"
          : environmentId === mbp
            ? "/Users/mbp/.evie/scratch"
            : null,
      scratchEnvironmentId: () => mbp,
      resolveScratchEnvironmentFor: (preferred) => preferred ?? mbp,
      openScratchProject: vi.fn().mockResolvedValue(null),
      startScratchThread,
    });
    vi.mocked(useProjects).mockReturnValue([mbpProject, miniProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([mbpThread, miniThread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: mbp, projectId: mbpProject.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    resetSelectedSidebarDeviceIdForTests();
    // 1) Opening directly on a Mac mini route reverse-syncs sidebar machine to Mac mini (Rule 2).
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        <SidebarDeviceSwitcher />
      </SidebarProvider>,
      { router: `/${mini}/${miniThread.id}` },
    );

    await expect.element(screen.getByText("Mac mini whale thread").first()).toBeVisible();
    expect(getSelectedSidebarDeviceId()).toBe(mini);
    expect(getDeviceLastRoute(mini)).toEqual({
      pathname: `/${mini}/${miniThread.id}`,
      searchStr: "",
    });

    // 2) Switching Mac mini -> MacBook (with no saved route yet) opens a clean draft on MacBook (Rule 1).
    await userEvent.click(screen.getByTestId("sidebar-footer-device-switcher"));
    await userEvent.click(screen.getByTestId(`sidebar-device-option-${mbp}`));
    expect(startScratchThread).toHaveBeenCalledWith(mbp);
    await expect.element(screen.getByText("MacBook chief thread").first()).toBeVisible();

    // 3) Switching MacBook -> Mac mini restores Mac mini's remembered route cleanly without calling startScratchThread again.
    recordDeviceLastRoute(mbp, { pathname: `/${mbp}/bot-chat:chief`, searchStr: "" });
    startScratchThread.mockClear();
    await act(async () => {
      await screen.router?.navigate({ href: `/${mbp}/bot-chat:chief` });
    });
    expect(getSelectedSidebarDeviceId()).toBe(mbp);

    await userEvent.click(screen.getByTestId("sidebar-footer-device-switcher"));
    await userEvent.click(screen.getByTestId(`sidebar-device-option-${mini}`));
    expect(startScratchThread).not.toHaveBeenCalled();
    expect(screen.router?.state.location.pathname).toBe(`/${mini}/${miniThread.id}`);

    // 4) Switching back Mac mini -> MacBook restores MacBook's remembered Bot route.
    await userEvent.click(screen.getByTestId("sidebar-footer-device-switcher"));
    await userEvent.click(screen.getByTestId(`sidebar-device-option-${mbp}`));
    expect(screen.router?.state.location.pathname).toBe(`/${mbp}/bot-chat:chief`);

    // 5) On a global cross-machine page (/overview), switching machines keeps /overview intact.
    await act(async () => {
      await screen.router?.navigate({ href: "/overview" });
    });
    await userEvent.click(screen.getByTestId("sidebar-footer-device-switcher"));
    await userEvent.click(screen.getByTestId(`sidebar-device-option-${mini}`));
    expect(screen.router?.state.location.pathname).toBe("/overview");
    expect(getSelectedSidebarDeviceId()).toBe(mini);
  });

  it("refreshes list-motion snapshot on machine switch so the very first project folder expand has zero stale ghost clones or folder fade-in flicker", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => {
      __setClientSettingsForTests(previousSettings);
      resetSelectedSidebarDeviceIdForTests();
      useUiStateStore.setState({ projectExpandedById: {} });
    });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const mbp = EnvironmentId.make("env-mbp-motion");
    const mini = EnvironmentId.make("env-mini-motion");
    const mbpAlpha: Project = { ...makeProject("proj-mbp-a", "Evie"), environmentId: mbp };
    const mbpBeta: Project = { ...makeProject("proj-mbp-b", "Notes"), environmentId: mbp };
    const miniPane: Project = {
      ...makeProject("proj-mini-pane", "Pane"),
      environmentId: mini,
      projectIcon: { kind: "lucide", name: "camera", color: "blue" },
    };
    const miniDesktop: Project = {
      ...makeProject("proj-mini-desktop", "Desktop"),
      environmentId: mini,
    };

    const mbpThread = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("t-mbp-motion"),
      projectId: mbpAlpha.id,
      title: "MacBook task",
    });
    const miniPaneThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-mini-pane-1"),
      projectId: miniPane.id,
      title: "Pane shader pass",
    });
    const miniDesktopThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-mini-desktop-1"),
      projectId: miniDesktop.id,
      title: "Desktop build",
    });

    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(mbp);
    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      environments: [
        { environmentId: mbp, label: "MacBook", connection: { phase: "connected" } } as never,
        { environmentId: mini, label: "Mac mini", connection: { phase: "connected" } } as never,
      ],
      hasEnvironments: true,
    } as never);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: mbp, label: "MacBook" },
      { environmentId: mini, label: "Mac mini" },
    ] as never);
    vi.mocked(useEnvironmentMachines).mockReturnValue(
      new Map<EnvironmentId, EnvironmentMachineKind>([
        [mbp, "laptop"],
        [mini, "mac-mini"],
      ]),
    );
    vi.mocked(useProjects).mockReturnValue([mbpAlpha, mbpBeta, miniPane, miniDesktop]);
    vi.mocked(useQuietThreadShells).mockReturnValue([mbpThread, miniPaneThread, miniDesktopThread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: mbp, projectId: mbpAlpha.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    useUiStateStore.setState({ projectExpandedById: {} });
    resetSelectedSidebarDeviceIdForTests();

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        <SidebarDeviceSwitcher />
      </SidebarProvider>,
      { router: "/overview" },
    );

    const findFolderButton = (name: string) =>
      Array.from(
        screen.container.querySelectorAll<HTMLButtonElement>(
          '[data-testid="sidebar-project-folder"] > button',
        ),
      ).find((btn) => btn.textContent?.includes(name))!;

    // First visit Mac mini and collapse "Pane" so it starts collapsed when we switch back later.
    await userEvent.click(screen.getByTestId("sidebar-footer-device-switcher"));
    await userEvent.click(screen.getByTestId(`sidebar-device-option-${mini}`));
    await expect.element(screen.getByText("Pane").first()).toBeVisible();
    const initialPaneBtn = findFolderButton("Pane");
    if (initialPaneBtn.getAttribute("aria-expanded") === "true") {
      await userEvent.click(initialPaneBtn);
    }
    await expect.element(initialPaneBtn).toHaveAttribute("aria-expanded", "false");

    // Switch back to MacBook, then switch MacBook -> Mac mini on /overview (listMotionLayoutKey stays unchanged).
    await userEvent.click(screen.getByTestId("sidebar-footer-device-switcher"));
    await userEvent.click(screen.getByTestId(`sidebar-device-option-${mbp}`));
    await expect.element(screen.getByText("Evie").first()).toBeVisible();

    await userEvent.click(screen.getByTestId("sidebar-footer-device-switcher"));
    await userEvent.click(screen.getByTestId(`sidebar-device-option-${mini}`));
    await expect.element(screen.getByText("Pane").first()).toBeVisible();

    // Immediately expand the first Mac mini folder ("Pane") after switching machines.
    const list = screen.container.querySelector<HTMLUListElement>(
      'ul[data-sidebar-device-mode="multi"]',
    )!;
    const paneFolderToggle = findFolderButton("Pane");
    const desktopFolderToggle = findFolderButton("Desktop");
    const paneLi = paneFolderToggle.closest("li")!;
    const desktopLi = desktopFolderToggle.closest("li")!;

    // Custom project icon (Pane: camera/blue) renders instead of generic folder; default project (Desktop) keeps folder.
    expect(paneLi.querySelector("[data-project-custom-icon]")).not.toBeNull();
    expect(desktopLi.querySelector("[data-project-custom-icon]")).toBeNull();

    await expect.element(paneFolderToggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(paneFolderToggle);
    await expect.element(screen.getByText("Pane shader pass").first()).toBeVisible();

    // 1. Zero detached MacBook ghost exit clones or collapse curtains injected into <ul>.
    const ghostClones = Array.from(list.children).filter(
      (el) =>
        el instanceof HTMLElement &&
        el.getAttribute("aria-hidden") === "true" &&
        !el.hasAttribute("data-weft-layer"),
    );
    expect(ghostClones).toHaveLength(0);

    // 2. Neither the clicked folder nor the sibling below flashes with an opacity-0 fade-in animation.
    const hasOpacityFadeIn = (el: HTMLElement) =>
      el.getAnimations().some((anim) => {
        const effect = anim.effect;
        if (!(effect instanceof KeyframeEffect)) return false;
        return effect.getKeyframes().some((frame) => frame.opacity === "0" || frame.opacity === 0);
      });
    expect(hasOpacityFadeIn(paneLi)).toBe(false);
    expect(hasOpacityFadeIn(desktopLi)).toBe(false);
  });

  it("ignores sidebarHidden failed background worker threads when rendering footer device switcher dots", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => resetSelectedSidebarDeviceIdForTests());
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const mini = EnvironmentId.make("env-mini-hidden-dot");
    const mbp = EnvironmentId.make("env-mbp-hidden-dot");

    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      environments: [
        {
          environmentId: mini,
          label: "Mac mini",
          displayUrl: null,
          relayManaged: false,
          pinned: false,
          connection: { phase: "connected" },
          serverConfig: null,
          entry: { target: { label: "Mac mini" } },
        },
        {
          environmentId: mbp,
          label: "MacBook Pro",
          displayUrl: null,
          relayManaged: false,
          pinned: false,
          connection: { phase: "connected" },
          serverConfig: null,
          entry: { target: { label: "MacBook Pro" } },
        },
      ] as never,
      presentationById: new Map(),
    });
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: mini, label: "Mac mini" },
      { environmentId: mbp, label: "MacBook Pro" },
    ]);
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(mini);
    vi.mocked(useEnvironmentMachines).mockReturnValue(
      new Map<EnvironmentId, EnvironmentMachineKind>([
        [mini, "mac-mini"],
        [mbp, "laptop"],
      ]),
    );

    const miniProject: Project = {
      ...makeProject("mini-app", "Mini App"),
      environmentId: mini,
    };
    const mbpProject: Project = {
      ...makeProject("mbp-app", "MBP App"),
      environmentId: mbp,
    };
    const hiddenFailedWorker = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("task-agent-hidden-err"),
      projectId: mbpProject.id,
      title: "Hidden background worker failure",
      sidebarHidden: true,
      runtime: {
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        providerName: "antigravity",
        status: "failed",
        activeRunId: null,
        lastError: "Worker exited",
        lastErrorClass: null,
        updatedAt: "2026-12-28T02:06:00.000Z",
      },
    });
    const visibleWorking = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("t-mbp-working"),
      projectId: mbpProject.id,
      title: "MBP live run",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        providerName: "antigravity",
        status: "running",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-28T09:20:00.000Z",
      },
    });

    vi.mocked(useProjects).mockReturnValue([miniProject, mbpProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([hiddenFailedWorker, visibleWorking]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);

    resetSelectedSidebarDeviceIdForTests();
    await using screen = await render(
      <TooltipProvider>
        <SidebarProvider>
          <SidebarDeviceSwitcher />
        </SidebarProvider>
      </TooltipProvider>,
    );

    const otherDot = screen.getByTestId("sidebar-footer-other-device-dot");
    await expect.element(otherDot).toBeInTheDocument();
    // Must reflect the visible running thread (blue) rather than the hidden failed worker (yellow).
    expect(otherDot.element().className).toContain("bg-info");
    expect(otherDot.element().className).not.toContain("bg-warning");

    await userEvent.click(screen.getByTestId("sidebar-footer-device-switcher"));
    const mbpOption = screen.getByTestId(`sidebar-device-option-${mbp}`);
    await expect.element(mbpOption).toBeVisible();
    expect(mbpOption.element().querySelector(".bg-warning")).toBeNull();
    expect(mbpOption.element().querySelector(".bg-info")).not.toBeNull();
  });
});
