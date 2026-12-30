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
  it("unifies 3-band order, removed top search/brand chrome, bottom-left collapse button, airy 12px x29/x54 grid, and sliding indicators", async () => {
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
      <div style={{ width: 266, height: 760 }}>
        <TooltipProvider>
          <SidebarProvider
            defaultOpen
            data-sidebar-compact="false"
            style={{ "--sidebar-width": "266px" } as React.CSSProperties}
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

    // 1. Persistent top search box and isolated new-thread button are removed.
    expect(screen.container.querySelector('input[type="search"][role="combobox"]')).toBeNull();
    expect(screen.container.querySelector('button[aria-label="New thread"]')).toBeNull();

    // 2. 3-band order: Bots -> hairline -> In Progress/Todos (34px airy rows, 12px gap, calm 450/550 weight) -> workspace divider.
    const botsSlot = screen.getByTestId("sidebar-bots-slot").element() as HTMLElement;
    const botsNavDivider = screen.getByTestId("sidebar-bots-nav-divider").element() as HTMLElement;
    const navSection = screen.getByTestId("sidebar-nav-section").element() as HTMLElement;
    const divider = screen.getByTestId("sidebar-workspace-divider").element() as HTMLElement;
    expect(
      Boolean(botsSlot.compareDocumentPosition(botsNavDivider) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    expect(
      Boolean(
        botsNavDivider.compareDocumentPosition(navSection) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(
      Boolean(navSection.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    const navItems = Array.from(
      navSection.querySelectorAll<HTMLElement>('[data-sidebar="menu-item"]'),
    );
    expect(navItems).toHaveLength(2);
    for (const [index, navItem] of navItems.entries()) {
      expect(navItem.getBoundingClientRect().height, `nav item ${index} height`).toBeCloseTo(36, 0);
      const button = navItem.querySelector<HTMLElement>('[data-sidebar="menu-button"]')!;
      expect(button.getBoundingClientRect().height, `nav button ${index} height`).toBeCloseTo(
        34,
        0,
      );
      expect(getComputedStyle(button).columnGap || getComputedStyle(button).gap).toContain("12px");
      expect(getComputedStyle(button).fontWeight, `nav button ${index} weight`).toBe(
        index === 0 ? "550" : "450",
      );
      expect(getComputedStyle(button).fontSize, `nav button ${index} size`).toBe("13px");
    }

    expect(divider.getBoundingClientRect().height).toBeCloseTo(1, 0);
    expect(Math.abs(relX(divider.getBoundingClientRect().left) - 16)).toBeLessThanOrEqual(1);
    expect(Math.abs(relRight(divider.getBoundingClientRect().right) - 16)).toBeLessThanOrEqual(1);

    // 3. Single-device in-place "Projects" container header: calm 12px/500 muted label, aligned at x16, zero stray ::before divider,
    // and no Pinned section header when nothing is pinned.
    expect(
      screen.container.querySelector('[data-testid="sidebar-pinned-section-header"]'),
    ).toBeNull();
    const projectsHeader = screen
      .getByTestId("sidebar-projects-group-header")
      .element() as HTMLElement;
    const projectsLabel = projectsHeader.querySelector<HTMLElement>(
      "[data-sidebar-section-label]",
    )!;
    expect(getComputedStyle(projectsLabel).fontSize).toBe("12px");
    expect(getComputedStyle(projectsLabel).fontWeight).toBe("500");
    expect(Math.abs(relX(projectsLabel.getBoundingClientRect().left) - 16)).toBeLessThanOrEqual(2);
    expect(getComputedStyle(projectsHeader, "::before").content).toBe("none");

    // 4. Project folder row, Quick Chats folder row (36px pitch, 34px button, 12px gap, 450 weight), thread rows, and Show more row
    const folderLi = screen.container.querySelector<HTMLElement>(
      '[data-testid="sidebar-project-folder"]',
    )!;
    const folderButton = folderLi.querySelector<HTMLElement>(":scope > button")!;
    const folderName = folderButton.querySelector<HTMLElement>("[data-project-name]")!;
    expect(folderLi.getBoundingClientRect().height).toBeCloseTo(36, 0);
    expect(folderButton.getBoundingClientRect().height).toBeCloseTo(34, 0);
    expect(getComputedStyle(folderName).fontSize).toBe("13px");
    expect(getComputedStyle(folderName).fontWeight).toBe("450");

    const chatsHeader = screen.getByTestId("sidebar-chats-header").element() as HTMLElement;
    expect(chatsHeader.getBoundingClientRect().height).toBeCloseTo(36, 0);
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

    // 5. Continuous 1px vertical guide line spans first thread to last thread centered at x29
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
    expect(Math.abs(relX(alphaGuideBox.left + alphaGuideBox.width / 2) - 29)).toBeLessThanOrEqual(
      1,
    );

    // 6. Boring mode suppresses the bottom Settled shelf.
    expect(screen.container.querySelector('[data-testid="sidebar-settled-header"]')).toBeNull();

    // 7. Footer utility row keeps clean Settings -> Usage -> Collapse order without PR/Issues/Wrapped clutter.
    const collapseButton = screen
      .getByTestId("sidebar-footer-collapse-button")
      .element() as HTMLElement;
    const settingsButton = screen
      .getByRole("button", { name: "Settings" })
      .element() as HTMLElement;
    const usageButton = screen.getByRole("button", { name: "Usage" }).element() as HTMLElement;
    expect(collapseButton.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(getComputedStyle(collapseButton).borderRadius).toBe("8px");
    expect(settingsButton.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(getComputedStyle(settingsButton).borderRadius).toBe("8px");
    expect(settingsButton.getBoundingClientRect().left).toBeLessThan(
      usageButton.getBoundingClientRect().left,
    );
    expect(usageButton.getBoundingClientRect().left).toBeLessThan(
      collapseButton.getBoundingClientRect().left,
    );

    // 8. Unified airy optical vertical axes: icon center at x29 (±1px) and text start at x54 (±1px)
    const navButton0 = navItems[0]!.querySelector<HTMLElement>('[data-sidebar="menu-button"]')!;
    const navLabel0 = navButton0.querySelector<HTMLElement>("span.flex-1")!;
    const textStarts: ReadonlyArray<readonly [string, number]> = [
      ["nav label", relX(navLabel0.getBoundingClientRect().left)],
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
      expect(Math.abs(startX - 54), `${label} text start (${startX})`).toBeLessThanOrEqual(1);
    }

    const iconCenter = (svg: Element) => {
      const box = svg.getBoundingClientRect();
      return relX(box.left + box.width / 2);
    };
    const iconCenters: ReadonlyArray<readonly [string, number]> = [
      ["nav icon", iconCenter(navButton0.querySelector("svg")!)],
      ["project chevron", iconCenter(folderButton.querySelector("svg")!)],
      ["show more chevron", iconCenter(showMoreButton.querySelector("svg")!)],
    ];
    for (const [label, centerX] of iconCenters) {
      expect(Math.abs(centerX - 29), `${label} icon center (${centerX})`).toBeLessThanOrEqual(1);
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
    expect(Math.abs(relX(tickBox.left + tickBox.width / 2) - 29)).toBeLessThanOrEqual(1);

    // 10. Two-tone ink hierarchy: selected read thread uses foreground, unselected read thread recedes.
    const activeTitle = activeThreadRow.querySelector<HTMLElement>("[data-thread-title]")!;
    const inactiveTitle = secondThreadRow.querySelector<HTMLElement>("[data-thread-title]")!;
    expect(getComputedStyle(activeTitle).color).not.toBe(getComputedStyle(inactiveTitle).color);

    // 11. Unified color tokens in light, dark, and custom themes
    expect(getComputedStyle(capsule).backgroundColor).toMatch(/0\.08\b|8%/);

    document.documentElement.classList.add("dark");
    expect(getComputedStyle(capsule).backgroundColor).toMatch(/0\.1\b|10%/);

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

  it("renders a Raycast-unified Pinned section above Projects only when pinned threads exist, with clean single-line title-only rows", async () => {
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
    const alpha = makeProject("alpha", "Evie 开发");
    const beta = makeProject("beta", "Desktop");
    const pinnedActiveId = ThreadId.make("t-pinned-active");
    const pinnedActive = makeThreadFixture({
      environmentId: envId,
      id: pinnedActiveId,
      projectId: alpha.id,
      title: "手机与 Mac 快速互联",
      pinnedAt: "2026-01-10T10:00:00.000Z",
      lastVisitedAt: "2026-01-10T10:00:00.000Z",
      updatedAt: "2026-01-10T09:00:00.000Z",
    });
    const pinnedIdle = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("t-pinned-idle"),
      projectId: beta.id,
      title: "你好",
      pinnedAt: "2026-01-10T09:00:00.000Z",
      lastVisitedAt: "2026-01-10T09:00:00.000Z",
      updatedAt: "2026-01-10T08:00:00.000Z",
    });
    const regularAlpha = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("t-alpha-regular"),
      projectId: alpha.id,
      title: "Alpha regular work",
      lastVisitedAt: "2026-01-10T08:00:00.000Z",
      updatedAt: "2026-01-10T07:00:00.000Z",
    });

    vi.mocked(useProjects).mockReturnValue([alpha, beta]);
    vi.mocked(useQuietThreadShells).mockReturnValue([pinnedActive, pinnedIdle, regularAlpha]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId: envId, threadId: pinnedActiveId },
    });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: alpha.environmentId, projectId: alpha.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: { environmentId: envId, threadId: pinnedActiveId },
    });

    await page.viewport(1280, 800);

    await using screen = await render(
      <div style={{ width: 266, height: 760 }}>
        <TooltipProvider>
          <SidebarProvider
            defaultOpen
            data-sidebar-compact="false"
            style={{ "--sidebar-width": "266px" } as React.CSSProperties}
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

    // 1. Pinned section header appears ABOVE Projects with identical 12px/500 muted styling at x16.
    const pinnedHeader = screen
      .getByTestId("sidebar-pinned-section-header")
      .element() as HTMLElement;
    const projectsHeader = screen
      .getByTestId("sidebar-projects-group-header")
      .element() as HTMLElement;
    expect(
      Boolean(
        pinnedHeader.compareDocumentPosition(projectsHeader) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    const pinnedLabel = pinnedHeader.querySelector<HTMLElement>("[data-sidebar-section-label]")!;
    const projectsLabel = projectsHeader.querySelector<HTMLElement>(
      "[data-sidebar-section-label]",
    )!;
    expect(pinnedLabel.textContent?.trim()).toBe("Pinned");
    expect(pinnedHeader.getBoundingClientRect().height).toBeCloseTo(30, 0);
    expect(getComputedStyle(pinnedLabel).fontSize).toBe(getComputedStyle(projectsLabel).fontSize);
    expect(getComputedStyle(pinnedLabel).fontWeight).toBe(
      getComputedStyle(projectsLabel).fontWeight,
    );
    expect(getComputedStyle(pinnedLabel).color).toBe(getComputedStyle(projectsLabel).color);
    expect(Math.abs(relX(pinnedLabel.getBoundingClientRect().left) - 16)).toBeLessThanOrEqual(2);
    expect(getComputedStyle(projectsHeader).position).toBe("relative");

    // 2. Pinned rows render as clean single-line pills (zero card boxes, zero project icons/names, zero static PinIcon).
    expect(screen.container.querySelector('[data-testid="sidebar-row-card"]')).toBeNull();
    const pinnedRows = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-testid="sidebar-row-pinned"]'),
    );
    expect(pinnedRows).toHaveLength(2);

    const activePinnedRow = pinnedRows[0]!;
    const idlePinnedRow = pinnedRows[1]!;
    expect(
      Boolean(
        activePinnedRow.compareDocumentPosition(projectsHeader) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(
      Boolean(
        idlePinnedRow.compareDocumentPosition(projectsHeader) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // Breathing gap between the last pinned row and the Projects heading (~12px + 1px list gap).
    const lastPinnedLi = idlePinnedRow.closest("li")!;
    const sectionGap =
      projectsHeader.getBoundingClientRect().top - lastPinnedLi.getBoundingClientRect().bottom;
    expect(sectionGap).toBeGreaterThanOrEqual(11);
    expect(sectionGap).toBeLessThanOrEqual(15);

    for (const [row, label] of [
      [activePinnedRow, "active pinned row"],
      [idlePinnedRow, "idle pinned row"],
    ] as const) {
      const li = row.closest("li")!;
      const title = row.querySelector<HTMLElement>("[data-thread-title]")!;
      expect(li.getBoundingClientRect().height, `${label} pitch`).toBeCloseTo(36, 0);
      expect(row.getBoundingClientRect().height, `${label} pill height`).toBeCloseTo(34, 0);
      expect(getComputedStyle(row).borderRadius, `${label} radius`).toBe("9px");
      expect(getComputedStyle(title).fontSize, `${label} font size`).toBe("13px");
      expect(getComputedStyle(title).fontWeight, `${label} font weight`).toBe("450");
      // Flush left with Pinned & Projects labels (x16).
      expect(
        Math.abs(relX(title.getBoundingClientRect().left) - 16),
        `${label} title left`,
      ).toBeLessThanOrEqual(2);
      // Strictly title-only at rest: no project favicon, no project name, no static pin icon, no idle timestamp.
      expect(row.querySelector('[data-testid="project-favicon"]')).toBeNull();
      expect(row.querySelector("svg.lucide-pin")).toBeNull();
      expect(row.textContent).not.toContain("Evie 开发");
      expect(row.textContent).not.toContain("Desktop");
      const idleTimestamp = row.querySelector<HTMLElement>(
        "span.min-w-8 > span.tabular-nums > span.text-xs:not(.inline-flex)",
      );
      if (idleTimestamp) {
        expect(getComputedStyle(idleTimestamp).display).toBe("none");
      }
    }

    // 3. Active pinned row uses unified flat surface with zero light-mode box-shadow ring and distinct two-tone ink.
    expect(getComputedStyle(activePinnedRow).boxShadow).toBe("none");
    expect(getComputedStyle(activePinnedRow).backgroundColor).toMatch(/0\.08\b|8%/);
    const activeTitle = activePinnedRow.querySelector<HTMLElement>("[data-thread-title]")!;
    const idleTitle = idlePinnedRow.querySelector<HTMLElement>("[data-thread-title]")!;
    expect(getComputedStyle(activeTitle).color).not.toBe(getComputedStyle(idleTitle).color);
  });
});
