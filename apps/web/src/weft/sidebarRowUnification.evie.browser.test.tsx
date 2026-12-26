import "../index.css";
import "./sidebar-compact.css";
import "./weft.css";

import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { setSidebarCompactForTests } from "../adaptiveSidebar/adaptiveSidebar";
import ThreadSidebar from "../components/Sidebar";
import { Sidebar, SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import { useUiStateStore } from "../uiStateStore";

vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("../product/FeatureRpc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../product/FeatureRpc")>();
  return {
    ...actual,
    useExperimentalFeatureRpcPermission: () => true,
  };
});
vi.mock("../product/ProductSlots", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../product/ProductSlots")>();
  return {
    ...actual,
    ProductSidebarSections: () => null,
  };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("../components/sidebar/SidebarChrome", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components/sidebar/SidebarChrome")>();
  return {
    ...actual,
    SidebarChromeHeader: () => null,
  };
});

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

function measureTextNodeLeft(element: HTMLElement): number {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node !== null) {
    if (node.textContent && node.textContent.trim().length > 0) {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().left;
    }
    node = walker.nextNode();
  }
  return element.getBoundingClientRect().left;
}

describe("Evie sidebar row unification", () => {
  it("unifies 3-tier typography, sole workspace divider, x24/x38 single-device grid, and sliding indicators", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
      useUiStateStore.getState().setSidebarProjectScopeKeys([]);
      document.documentElement.classList.remove("dark");
      document.documentElement.removeAttribute("data-theme-id");
    });
    setSidebarCompactForTests(false);
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });

    const envId = EnvironmentId.make("local");
    const alpha = makeProject("alpha", "Alpha");
    const scratch = makeProject("scratch", "Scratch", { isScratch: true });
    const activeThreadId = ThreadId.make("t-alpha-0");
    const projectThreads = Array.from({ length: 8 }, (_, index) =>
      makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make(`t-alpha-${index}`),
        projectId: alpha.id,
        title: `Alpha thread ${index}`,
        lastVisitedAt: "2026-01-10T00:00:00.000Z",
        updatedAt: `2026-01-0${9 - index}T00:00:00.000Z`,
      }),
    );
    const scratchThread = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("t-scratch"),
      projectId: scratch.id,
      title: "Scratch chat",
    });
    const settledThread = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("t-settled"),
      projectId: alpha.id,
      title: "Settled thread",
      settledOverride: "settled",
      settledAt: "2026-01-01T00:00:00.000Z",
    });

    vi.mocked(useProjects).mockReturnValue([alpha, scratch]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      ...projectThreads,
      scratchThread,
      settledThread,
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId: envId, threadId: activeThreadId },
    });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: alpha.environmentId, projectId: alpha.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: { environmentId: envId, threadId: activeThreadId },
    });

    await page.viewport(1280, 800);

    await using screen = await render(
      <div style={{ width: 244, height: 760 }}>
        <TooltipProvider>
          <SidebarProvider
            defaultOpen
            data-sidebar-compact="false"
            style={{ "--sidebar-width": "244px" } as React.CSSProperties}
          >
            <Sidebar side="left" collapsible="offcanvas" data-app-sidebar="">
              <ThreadSidebar routeReveal={{ observedKey: null, pendingKey: null }} />
            </Sidebar>
          </SidebarProvider>
        </TooltipProvider>
      </div>,
      { router: "/overview" },
    );

    const sidebarInner = screen.container.querySelector<HTMLElement>('[data-sidebar="sidebar"]')!;
    const sidebarBox = sidebarInner.getBoundingClientRect();
    const relX = (x: number) => x - sidebarBox.left;
    const relRight = (right: number) => sidebarBox.right - right;

    // 1. Search box + New thread button (36px pitch, 32px visible box, 8px radius)
    const searchInput = screen
      .getByRole("combobox", { name: "Search threads" })
      .element() as HTMLElement;
    const searchBox = searchInput.closest<HTMLElement>("div.rounded-md")!;
    expect(searchBox.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(searchBox.parentElement!.getBoundingClientRect().height).toBeCloseTo(36, 0);
    expect(getComputedStyle(searchBox).borderRadius).toBe("8px");
    expect(getComputedStyle(searchBox).boxShadow).toBe("none");

    const newThreadButton = screen
      .getByRole("button", { name: "New thread", exact: true })
      .element() as HTMLElement;
    const newThreadBox = newThreadButton.getBoundingClientRect();
    expect(newThreadBox.width).toBeCloseTo(32, 0);
    expect(newThreadBox.height).toBeCloseTo(32, 0);
    expect(getComputedStyle(newThreadButton).borderRadius).toBe("8px");
    expect(Math.abs(relRight(newThreadBox.right) - 8)).toBeLessThanOrEqual(1);

    // 2. Top 2 bold global status rows (In Progress [unified with Completed], Todos) + workspace divider
    const navSection = screen.getByTestId("sidebar-nav-section").element() as HTMLElement;
    const navItems = Array.from(
      navSection.querySelectorAll<HTMLElement>('[data-sidebar="menu-item"]'),
    );
    expect(navItems).toHaveLength(2);
    for (const [index, navItem] of navItems.entries()) {
      expect(navItem.getBoundingClientRect().height, `nav item ${index} height`).toBeCloseTo(32, 0);
      const button = navItem.querySelector<HTMLElement>('[data-sidebar="menu-button"]')!;
      expect(button.getBoundingClientRect().height, `nav button ${index} height`).toBeCloseTo(
        30,
        0,
      );
      expect(getComputedStyle(button).fontWeight, `nav button ${index} weight`).toBe("600");
      expect(getComputedStyle(button).fontSize, `nav button ${index} size`).toBe("13px");
    }

    const divider = screen.getByTestId("sidebar-workspace-divider").element() as HTMLElement;
    expect(divider.getBoundingClientRect().height).toBeCloseTo(1, 0);
    expect(Math.abs(relX(divider.getBoundingClientRect().left) - 16)).toBeLessThanOrEqual(1);
    expect(Math.abs(relRight(divider.getBoundingClientRect().right) - 16)).toBeLessThanOrEqual(1);

    // 3. Single-device in-place "Projects" container header: T1 13px/600, aligned at x16, zero stray ::before divider
    const projectsHeader = screen
      .getByTestId("sidebar-projects-group-header")
      .element() as HTMLElement;
    const projectsLabel = projectsHeader.querySelector<HTMLElement>(
      "[data-sidebar-section-label]",
    )!;
    expect(getComputedStyle(projectsLabel).fontSize).toBe("13px");
    expect(getComputedStyle(projectsLabel).fontWeight).toBe("600");
    expect(Math.abs(relX(projectsLabel.getBoundingClientRect().left) - 16)).toBeLessThanOrEqual(2);
    expect(getComputedStyle(projectsHeader, "::before").content).toBe("none");

    // 4. Project folder row, Quick Chats folder row, thread rows, and Show more row (32px pitch, T2 13px/400)
    const folderLi = screen.container.querySelector<HTMLElement>(
      '[data-testid="sidebar-project-folder"]',
    )!;
    const folderButton = folderLi.querySelector<HTMLElement>(":scope > button")!;
    const folderName = folderButton.querySelector<HTMLElement>("[data-project-name]")!;
    expect(folderLi.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(folderButton.getBoundingClientRect().height).toBeCloseTo(30, 0);
    expect(getComputedStyle(folderName).fontSize).toBe("13px");
    expect(getComputedStyle(folderName).fontWeight).toBe("400");

    const chatsHeader = screen.getByTestId("sidebar-chats-header").element() as HTMLElement;
    expect(chatsHeader.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(getComputedStyle(chatsHeader, "::before").content).toBe("none");

    const threadRows = Array.from(
      screen.container.querySelectorAll<HTMLElement>(
        '[data-testid="sidebar-row-folder"][data-sidebar-parent^="folder:"]',
      ),
    );
    expect(threadRows.length).toBeGreaterThanOrEqual(7);
    const activeThreadRow = threadRows.find(
      (row) => row.hasAttribute("aria-current") && row.getAttribute("aria-current") !== "false",
    )!;
    const secondThreadRow = threadRows[1]!;
    const chatsThreadRow = threadRows.find((row) => row.dataset.sidebarParent === "folder:chats")!;
    for (const [row, label] of [
      [activeThreadRow, "active project thread row"],
      [secondThreadRow, "second project thread row"],
      [chatsThreadRow, "chats thread row"],
    ] as const) {
      expect(row.getBoundingClientRect().height, `${label} pitch`).toBeCloseTo(32, 0);
      expect(Math.abs(relX(row.getBoundingClientRect().left) - 8)).toBeLessThanOrEqual(1);
      expect(Math.abs(relRight(row.getBoundingClientRect().right) - 8)).toBeLessThanOrEqual(1);
      expect(getComputedStyle(row, "::before").display).toBe("none");
    }

    const showMoreButton = screen.container.querySelector<HTMLElement>(
      'button[data-sidebar-row$=":more"]',
    )!;
    expect(showMoreButton.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(getComputedStyle(showMoreButton).fontSize).toBe("12px");

    // 5. Continuous 1px vertical guide line spans first thread to last thread (stops before Show more)
    const threadList = activeThreadRow.closest<HTMLUListElement>("ul[data-weft-motion]")!;
    const alphaFolderKey = activeThreadRow.dataset.sidebarParent!;
    await vi.waitFor(() => {
      const guide = threadList.querySelector<HTMLElement>(
        `[data-weft-guide="${CSS.escape(alphaFolderKey)}"]`,
      );
      expect(guide).not.toBeNull();
      expect(guide!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        showMoreButton.getBoundingClientRect().top + 1,
      );
    });
    const alphaGuide = threadList.querySelector<HTMLElement>(
      `[data-weft-guide="${CSS.escape(alphaFolderKey)}"]`,
    )!;
    const alphaGuideBox = alphaGuide.getBoundingClientRect();
    expect(alphaGuideBox.width).toBeCloseTo(1, 0);
    expect(Math.abs(relX(alphaGuideBox.left + alphaGuideBox.width / 2) - 24)).toBeLessThanOrEqual(
      1,
    );

    // 6. Boring mode suppresses the bottom Settled shelf (moved to top Completed nav row).
    expect(screen.container.querySelector('[data-testid="sidebar-settled-header"]')).toBeNull();

    // 7. Footer utility icon buttons keep 8px radius.
    const settingsButton = screen
      .getByRole("button", { name: "Settings" })
      .element() as HTMLElement;
    expect(settingsButton.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(getComputedStyle(settingsButton).borderRadius).toBe("8px");

    // 8. Text start alignment at x38 (±1px) and icon center alignment at x24 (±1px) in single-device mode
    const textStarts: ReadonlyArray<readonly [string, number]> = [
      ["search input", relX(searchInput.getBoundingClientRect().left)],
      ["project name", relX(folderName.getBoundingClientRect().left)],
      [
        "project thread title",
        relX(
          activeThreadRow.querySelector<HTMLElement>("[data-thread-title]")!.getBoundingClientRect()
            .left,
        ),
      ],
      [
        "chats thread title",
        relX(
          chatsThreadRow.querySelector<HTMLElement>("[data-thread-title]")!.getBoundingClientRect()
            .left,
        ),
      ],
      ["show more", relX(measureTextNodeLeft(showMoreButton))],
    ];
    for (const [label, startX] of textStarts) {
      expect(Math.abs(startX - 38), `${label} text start (${startX})`).toBeLessThanOrEqual(1);
    }

    const iconCenter = (svg: Element) => {
      const box = svg.getBoundingClientRect();
      return relX(box.left + box.width / 2);
    };
    const iconCenters: ReadonlyArray<readonly [string, number]> = [
      ["search icon", iconCenter(searchBox.querySelector("svg")!)],
      ["project chevron", iconCenter(folderButton.querySelector("svg")!)],
      ["show more chevron", iconCenter(showMoreButton.querySelector("svg")!)],
    ];
    for (const [label, centerX] of iconCenters) {
      expect(Math.abs(centerX - 24), `${label} icon center (${centerX})`).toBeLessThanOrEqual(1);
    }

    // 9. Selected sliding capsule & tick stay locked onto the active thread row
    const capsule = threadList.querySelector<HTMLElement>(
      '[data-weft-indicator="selected-capsule"]',
    )!;
    const tick = threadList.querySelector<HTMLElement>('[data-weft-indicator="selected-tick"]')!;
    await vi.waitFor(() => {
      expect(tick.style.opacity).toBe("1");
    });
    const activeRowBox = activeThreadRow.getBoundingClientRect();
    const capsuleBox = capsule.getBoundingClientRect();
    const tickBox = tick.getBoundingClientRect();
    expect(Math.abs(capsuleBox.height - 28)).toBeLessThanOrEqual(1);
    expect(Math.abs(capsuleBox.top - (activeRowBox.top + 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(relX(tickBox.left + tickBox.width / 2) - 24)).toBeLessThanOrEqual(1);

    // 10. Two-tone ink hierarchy: selected read thread uses foreground, unselected read thread recedes.
    const activeTitle = activeThreadRow.querySelector<HTMLElement>("[data-thread-title]")!;
    const inactiveTitle = secondThreadRow.querySelector<HTMLElement>("[data-thread-title]")!;
    expect(getComputedStyle(activeTitle).color).not.toBe(getComputedStyle(inactiveTitle).color);

    // 11. Unified color tokens in light, dark, and custom themes
    expect(getComputedStyle(capsule).backgroundColor).toMatch(/0\.08\b|8%/);
    expect(getComputedStyle(searchBox).backgroundColor).toMatch(/0\.04\b|4%/);

    document.documentElement.classList.add("dark");
    expect(getComputedStyle(capsule).backgroundColor).toMatch(/0\.1\b|10%/);
    expect(getComputedStyle(searchBox).backgroundColor).toMatch(/0\.06\b|6%/);

    document.documentElement.setAttribute("data-theme-id", "custom-test");
    document.documentElement.style.setProperty(
      "--app-theme-sidebar-foreground",
      "rgb(200, 210, 220)",
    );
    expect(getComputedStyle(capsule).backgroundColor).toMatch(/0\.1\b|10%/);
    document.documentElement.classList.remove("dark");
    expect(getComputedStyle(capsule).backgroundColor).toMatch(/0\.08\b|8%/);
    document.documentElement.style.removeProperty("--app-theme-sidebar-foreground");
  });
});
