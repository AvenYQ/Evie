/**
 * Evie B6: verifies the redesigned sidebar structure (top navigation without duplicate Projects
 * list, in-list Projects & Chats section markers inside the single thread `<ul>`, project filter
 * Combobox moved to the Projects header, flat mode, search hiding, sectionOpenStore persistence,
 * weft attribute isolation, and live thread claims).
 */
import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import Sidebar from "../components/Sidebar";
import { SidebarProvider } from "../components/ui/sidebar";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { claimSidebarThreads } from "../product/sidebarThreadClaims";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import { useUiStateStore } from "../uiStateStore";

vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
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
  it("renders boring mode with top navigation, in-list Projects & Chats markers, scope filter, collapse persistence, and search hiding", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    });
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

    // Top fixed section contains navigation only (no duplicate Projects filter list).
    const fixed = screen.getByTestId("sidebar-fixed-sections");
    await expect.element(fixed).toBeInTheDocument();
    expect(screen.container.querySelector('[data-testid="sidebar-projects-section"]')).toBeNull();

    const nav = screen.getByTestId("sidebar-nav-section");
    const tasksButton = nav.getByRole("button", { name: "Tasks" });
    await expect.element(tasksButton).toHaveAttribute("data-active", "true");
    // Neutral active styling: no text-primary on active nav icon.
    expect(tasksButton.element().querySelector(".text-primary")).toBeNull();
    await expect
      .element(nav.getByRole("button", { name: "Workers" }))
      .toHaveAttribute("data-active", "false");

    // In-list Projects and Chats headers live inside the same thread `<ul>` without folder parent attributes.
    const projectsHeader = screen.getByTestId("sidebar-projects-group-header");
    const chatsHeader = screen.getByTestId("sidebar-chats-header");
    await expect.element(projectsHeader).toBeVisible();
    await expect.element(chatsHeader).toBeVisible();
    expect(projectsHeader.element().parentElement).toBe(chatsHeader.element().parentElement);
    expect(projectsHeader.element().parentElement?.tagName).toBe("UL");
    expect(
      projectsHeader.element().querySelectorAll('[data-sidebar-parent^="folder:"]'),
    ).toHaveLength(0);
    expect(chatsHeader.element().querySelectorAll('[data-sidebar-parent^="folder:"]')).toHaveLength(
      0,
    );

    // Real projects show as folders under Projects; Scratch is NOT a folder and its thread renders flat under Chats.
    const folderHeaders = Array.from(
      screen.container.querySelectorAll<HTMLElement>(
        '[data-testid="sidebar-project-folder"] span.truncate',
      ),
    ).map((el) => el.textContent?.trim());
    expect(folderHeaders).toEqual(["Alpha", "Beta"]);
    await expect.element(screen.getByText("Alpha thread").first()).toBeVisible();
    await expect.element(screen.getByText("Beta thread").first()).toBeVisible();
    await expect.element(screen.getByText("Scratch chat").first()).toBeVisible();

    // Chats rows share the exact folder row markup & weft parent contract with project folder rows.
    const scratchRow = screen
      .getByText("Scratch chat")
      .first()
      .element()
      .closest<HTMLElement>("[data-sidebar-row]");
    expect(scratchRow?.dataset.testid).toBe("sidebar-row-folder");
    expect(scratchRow?.dataset.sidebarParent).toBe("folder:chats");
    expect(scratchRow?.querySelector('[data-testid="project-favicon"]')).toBeNull();

    // Projects and Chats headers both hide their collapse chevron by default (hover-only).
    const projectsChevronClass =
      projectsHeader.element().querySelector("svg.lucide-chevron-down")?.getAttribute("class") ??
      "";
    const chatsChevronClass =
      chatsHeader.element().querySelector("svg.lucide-chevron-down")?.getAttribute("class") ?? "";
    expect(projectsChevronClass).toContain("opacity-0");
    expect(chatsChevronClass).toContain("opacity-0");
    expect(projectsChevronClass).not.toContain("group-focus-within");
    expect(chatsChevronClass).not.toContain("group-focus-within");

    // Filter icon on Projects header opens the project scope Combobox and filters threads.
    await userEvent.click(screen.getByTestId("sidebar-projects-filter-button"));
    await userEvent.click(screen.getByRole("option", { name: "Alpha" }));
    await expect.element(screen.getByText("Alpha thread").first()).toBeVisible();
    await expect.element(screen.getByText("Beta thread")).not.toBeInTheDocument();

    // Reset filter to All projects.
    await userEvent.click(screen.getByTestId("sidebar-projects-filter-button"));
    await userEvent.click(screen.getByRole("option", { name: "All projects" }));
    await expect.element(screen.getByText("Beta thread").first()).toBeVisible();
    await expect.element(screen.getByText("Scratch chat").first()).toBeVisible();

    // Collapsing Chats hides scratch threads and persists to sectionOpenStore.
    const chatsToggle = screen.getByTestId("sidebar-chats-toggle");
    await userEvent.click(chatsToggle);
    await expect.element(chatsToggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Scratch chat")).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem("evie:sidebar:sections-open") ?? "{}")).toEqual({
      chats: false,
    });

    // Collapsing Projects hides project folders and persists.
    const projectsToggle = screen.getByTestId("sidebar-projects-group-toggle");
    await userEvent.click(projectsToggle);
    await expect.element(projectsToggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Alpha thread")).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem("evie:sidebar:sections-open") ?? "{}")).toEqual({
      chats: false,
      "projects-group": false,
    });

    // Searching hides top navigation and section headers so results start at the top.
    await userEvent.fill(screen.getByRole("combobox", { name: "Search threads" }), "Alpha");
    await expect.element(screen.getByTestId("sidebar-fixed-sections")).not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId("sidebar-projects-group-header"))
      .not.toBeInTheDocument();
    await expect.element(screen.getByTestId("sidebar-chats-header")).not.toBeInTheDocument();
    await expect.element(screen.getByRole("option", { name: /Alpha thread/ })).toBeVisible();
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
    await userEvent.click(screen.getByRole("option", { name: "Alpha" }));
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
});
