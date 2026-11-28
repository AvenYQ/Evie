/**
 * Evie B6: verifies the mounted fixed sidebar sections (navigation, Projects collapse/scope/overflow,
 * sectionOpenStore persistence, weft attribute isolation, and live thread claims).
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

function makeProject(id: string, title = id): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("Evie fixed sidebar sections", () => {
  it("renders navigation, collapsible Projects with overflow & scope filtering, without weft row attributes", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    });
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });

    const projects = [
      makeProject("alpha", "Alpha"),
      makeProject("beta", "Beta"),
      makeProject("gamma", "Gamma"),
      makeProject("delta", "Delta"),
    ];
    const threads = [
      makeThreadFixture({
        environmentId: EnvironmentId.make("local"),
        id: ThreadId.make("t-alpha"),
        projectId: projects[0]!.id,
        title: "Alpha thread",
      }),
      makeThreadFixture({
        environmentId: EnvironmentId.make("local"),
        id: ThreadId.make("t-beta"),
        projectId: projects[1]!.id,
        title: "Beta thread",
      }),
    ];
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: projects[0]!.environmentId, projectId: projects[0]!.id },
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

    const fixed = screen.getByTestId("sidebar-fixed-sections");
    await expect.element(fixed).toBeInTheDocument();

    // Navigation lists both Tasks (active on /tasks) and Workers.
    const nav = screen.getByTestId("sidebar-nav-section");
    await expect
      .element(nav.getByRole("button", { name: "Tasks" }))
      .toHaveAttribute("data-active", "true");
    await expect
      .element(nav.getByRole("button", { name: "Workers" }))
      .toHaveAttribute("data-active", "false");

    // Weft isolation: no fixed section element carries data-sidebar-row or data-sidebar-parent.
    expect(
      fixed.element().querySelectorAll("[data-sidebar-row], [data-sidebar-parent]"),
    ).toHaveLength(0);

    // Projects shows preview (All projects + 2 projects) and a More toggle for the remaining 2.
    const projectsSection = screen.getByTestId("sidebar-projects-section");
    await expect
      .element(projectsSection.getByRole("button", { name: "All projects" }))
      .toBeVisible();
    await expect.element(projectsSection.getByRole("button", { name: "Alpha" })).toBeVisible();
    const overflowToggle = screen.getByTestId("sidebar-projects-overflow-toggle");
    await expect.element(overflowToggle).toBeVisible();

    // Expanding overflow reveals hidden projects and swaps to Show less.
    await userEvent.click(overflowToggle);
    await expect.element(projectsSection.getByRole("button", { name: "Delta" })).toBeVisible();
    await expect.element(projectsSection.getByRole("button", { name: "Show less" })).toBeVisible();

    // Selecting Alpha filters threads to Alpha only.
    await userEvent.click(projectsSection.getByRole("button", { name: "Alpha" }));
    await expect.element(screen.getByText("Alpha thread").first()).toBeVisible();
    await expect.element(screen.getByText("Beta thread")).not.toBeInTheDocument();

    // Collapsing Projects hides its rows, shows selected project summary, and persists open=false.
    const projectsToggle = screen.getByTestId("sidebar-projects-section-toggle");
    await userEvent.click(projectsToggle);
    await expect.element(projectsToggle).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(projectsSection.getByRole("button", { name: "All projects" }))
      .not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem("evie:sidebar:sections-open") ?? "{}")).toEqual({
      projects: false,
    });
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
