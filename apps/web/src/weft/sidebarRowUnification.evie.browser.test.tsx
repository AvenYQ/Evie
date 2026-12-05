import "../index.css";
import "./sidebar-compact.css";
import "./weft.css";

import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { BotsSection } from "@t3tools/tasks-web/bots";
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
    ProductSidebarSections: (props?: { readonly placement?: "top" | "inline" }) =>
      props?.placement === "top" ? (
        <BotsSection
          lists={[{ environmentId: EnvironmentId.make("local"), bots: [], loaded: true }]}
        />
      ) : null,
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

function normalizeColor(color: string): string {
  const probe = document.createElement("span");
  probe.style.color = `color-mix(in srgb, ${color} 100%, transparent)`;
  document.body.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved;
}

describe("Evie sidebar row unification", () => {
  it("unifies row geometry, x24/x38 alignment, dividers, and sliding indicators in desktop wide mode", async () => {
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
      <div style={{ width: 236, height: 760 }}>
        <TooltipProvider>
          <SidebarProvider
            defaultOpen
            data-sidebar-compact="false"
            style={{ "--sidebar-width": "236px" } as React.CSSProperties}
          >
            <Sidebar side="left" collapsible="offcanvas" data-app-sidebar="">
              <ThreadSidebar routeReveal={{ observedKey: null, pendingKey: null }} />
            </Sidebar>
          </SidebarProvider>
        </TooltipProvider>
      </div>,
      { router: "/tasks" },
    );

    const sidebarInner = screen.container.querySelector<HTMLElement>('[data-sidebar="sidebar"]')!;
    const sidebarBox = sidebarInner.getBoundingClientRect();
    const relX = (x: number) => x - sidebarBox.left;
    const relRight = (right: number) => sidebarBox.right - right;

    const assertVisibleRowBox = (
      element: HTMLElement,
      label: string,
      options?: { checkRightInset?: boolean },
    ) => {
      const box = element.getBoundingClientRect();
      expect(box.height, `${label} height`).toBeCloseTo(36, 0);
      expect(getComputedStyle(element).borderRadius, `${label} radius`).toBe("8px");
      expect(Math.abs(relX(box.left) - 8), `${label} left inset`).toBeLessThanOrEqual(1);
      if (options?.checkRightInset !== false) {
        expect(Math.abs(relRight(box.right) - 8), `${label} right inset`).toBeLessThanOrEqual(1);
      }
    };

    const assertRowPitch = (element: HTMLElement, label: string) => {
      const box = element.getBoundingClientRect();
      expect(box.height, `${label} pitch height`).toBeCloseTo(40, 0);
    };

    // 1. Search box + New thread button (40px row pitch, 36px visible box, 36x36 button)
    const searchInput = screen
      .getByRole("combobox", { name: "Search threads" })
      .element() as HTMLElement;
    const searchBox = searchInput.closest<HTMLElement>("div.rounded-md")!;
    assertVisibleRowBox(searchBox, "search box", { checkRightInset: false });
    assertRowPitch(searchBox.parentElement!, "search row");
    expect(getComputedStyle(searchBox).boxShadow).toBe("none");

    const newThreadButton = screen
      .getByRole("button", { name: "New thread", exact: true })
      .element() as HTMLElement;
    const newThreadBox = newThreadButton.getBoundingClientRect();
    expect(newThreadBox.width).toBeCloseTo(36, 0);
    expect(newThreadBox.height).toBeCloseTo(36, 0);
    expect(getComputedStyle(newThreadButton).borderRadius).toBe("8px");
    expect(Math.abs(relRight(newThreadBox.right) - 8)).toBeLessThanOrEqual(1);

    // 2. Legacy Tasks/Workers sidebar nav rows stay hidden while Bots lives in the top rail
    //    without a duplicate bottom border above the Projects ::before divider.
    expect(screen.container.querySelector('[data-testid="sidebar-nav-section"]')).toBeNull();
    const botsSlot = screen.getByTestId("sidebar-bots-slot").element() as HTMLElement;
    expect(getComputedStyle(botsSlot).borderBottomWidth).toBe("0px");

    // 3. Section headers ("Bots", "Projects", "Chats"): same hierarchy level — 40px row,
    //    36px button, identical typography (14px/400/sidebar-foreground), left-aligned label
    //    (~x16) with trailing chevron, and single 1px top divider on Projects & Chats only.
    const botsHeader = screen.getByTestId("sidebar-bots-header").element() as HTMLElement;
    const projectsHeader = screen
      .getByTestId("sidebar-projects-group-header")
      .element() as HTMLElement;
    const chatsHeader = screen.getByTestId("sidebar-chats-header").element() as HTMLElement;
    const projectsLabelStyle = getComputedStyle(
      projectsHeader.querySelector<HTMLElement>("[data-sidebar-section-label]")!,
    );
    expect(projectsLabelStyle.fontWeight).toBe("400");
    for (const [header, name, expectTopDivider] of [
      [botsHeader, "Bots", false],
      [projectsHeader, "Projects", true],
      [chatsHeader, "Chats", true],
    ] as const) {
      assertRowPitch(header, `${name} header`);
      const headerButton = header.querySelector<HTMLElement>(":scope > button")!;
      assertVisibleRowBox(headerButton, `${name} header button`, { checkRightInset: false });

      const labelEl = header.querySelector<HTMLElement>("[data-sidebar-section-label]")!;
      const labelStyle = getComputedStyle(labelEl);
      expect(labelStyle.fontSize, `${name} fontSize`).toBe(projectsLabelStyle.fontSize);
      expect(labelStyle.fontWeight, `${name} fontWeight`).toBe(projectsLabelStyle.fontWeight);
      expect(normalizeColor(labelStyle.color), `${name} color`).toBe(
        normalizeColor(projectsLabelStyle.color),
      );
      // Label stays left-aligned (~x16), chevron stays to the right of the label.
      expect(Math.abs(relX(labelEl.getBoundingClientRect().left) - 16)).toBeLessThanOrEqual(2);
      const chevronEl = headerButton.querySelector("svg")!;
      expect(chevronEl.getBoundingClientRect().left).toBeGreaterThan(
        labelEl.getBoundingClientRect().left,
      );

      const headerStyle = getComputedStyle(header);
      expect(headerStyle.borderTopWidth, `${name} borderTopWidth`).toBe("0px");
      expect(headerStyle.paddingTop, `${name} paddingTop`).toBe("0px");
      const divider = getComputedStyle(header, "::before");
      if (expectTopDivider) {
        // Single continuous 1px top partition divider on Projects & Chats (no duplicate border-t).
        expect(divider.content).not.toBe("none");
        expect(divider.height).toBe("1px");
        expect(divider.left).toBe("0px");
        expect(divider.right).toBe("0px");
        expect(divider.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      } else {
        // Bots sits directly below the search bar with no top divider.
        expect(divider.display).toBe("none");
      }
    }

    // Bots card, Projects folder, and Chats row share consistent section divider spacing.
    const botsEmptyCta = screen.getByTestId("sidebar-bots-empty-cta").element() as HTMLElement;
    const botsHeaderButton = botsHeader.querySelector<HTMLElement>(":scope > button")!;
    const projectsHeaderButton = projectsHeader.querySelector<HTMLElement>(":scope > button")!;
    const chatsHeaderButton = chatsHeader.querySelector<HTMLElement>(":scope > button")!;
    const botsHeaderToCardGap =
      botsEmptyCta.getBoundingClientRect().top - botsHeaderButton.getBoundingClientRect().bottom;
    expect(Math.abs(botsHeaderToCardGap - 4)).toBeLessThanOrEqual(1);
    const botsDividerTop = projectsHeader.getBoundingClientRect().top - 5;
    const botsGapAboveDivider = botsDividerTop - botsEmptyCta.getBoundingClientRect().bottom;
    expect(Math.abs(botsGapAboveDivider - 10)).toBeLessThanOrEqual(2);
    const projectsGapBelowDivider =
      projectsHeaderButton.getBoundingClientRect().top - (botsDividerTop + 1);
    const chatsDividerTop = chatsHeader.getBoundingClientRect().top - 5;
    const chatsGapBelowDivider =
      chatsHeaderButton.getBoundingClientRect().top - (chatsDividerTop + 1);
    expect(Math.abs(projectsGapBelowDivider - chatsGapBelowDivider)).toBeLessThanOrEqual(1);

    // 4. Project folder row + thread rows + Show more row + Chats row (all 40px pitch, 0 gap)
    const folderLi = screen.container.querySelector<HTMLElement>(
      '[data-testid="sidebar-project-folder"]',
    )!;
    const folderButton = folderLi.querySelector<HTMLElement>(":scope > button")!;
    assertRowPitch(folderLi, "project folder li");
    assertVisibleRowBox(folderButton, "project folder row");
    expect(
      Math.abs(
        folderLi.getBoundingClientRect().top - projectsHeader.getBoundingClientRect().bottom,
      ),
    ).toBeLessThanOrEqual(1);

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
      assertRowPitch(row, label);
      expect(Math.abs(relX(row.getBoundingClientRect().left) - 8)).toBeLessThanOrEqual(1);
      expect(Math.abs(relRight(row.getBoundingClientRect().right) - 8)).toBeLessThanOrEqual(1);
      // No per-row ::before guide segment.
      expect(getComputedStyle(row, "::before").display).toBe("none");
    }
    expect(
      Math.abs(
        secondThreadRow.getBoundingClientRect().top -
          activeThreadRow.getBoundingClientRect().bottom,
      ),
    ).toBeLessThanOrEqual(1);

    const showMoreButton = screen.container.querySelector<HTMLElement>(
      'button[data-sidebar-row$=":more"]',
    )!;
    assertRowPitch(showMoreButton, "show more row");
    // The guide ends at the last thread so it never runs through the show-more chevron.
    await vi.waitFor(() => {
      const guide = screen.container.ownerDocument.querySelector<HTMLElement>("[data-weft-guide]");
      expect(guide).not.toBeNull();
      expect(guide!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        showMoreButton.getBoundingClientRect().top + 1,
      );
    });
    expect(Math.abs(relX(showMoreButton.getBoundingClientRect().left) - 8)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(relRight(showMoreButton.getBoundingClientRect().right) - 8),
    ).toBeLessThanOrEqual(1);

    // 5. Continuous vertical guide line: one single 1px element per folder spanning first row top to last row bottom
    const threadList = activeThreadRow.closest<HTMLUListElement>("ul[data-weft-motion]")!;
    const alphaFolderKey = activeThreadRow.dataset.sidebarParent!;
    const alphaGuides = threadList.querySelectorAll<HTMLElement>(
      `[data-weft-guide="${CSS.escape(alphaFolderKey)}"]`,
    );
    expect(alphaGuides).toHaveLength(1);
    const alphaGuide = alphaGuides[0]!;
    const alphaGuideBox = alphaGuide.getBoundingClientRect();
    const alphaFirstRowBox = activeThreadRow.closest("li")!.getBoundingClientRect();
    const alphaLastRowBox = showMoreButton
      .closest("li")!
      .previousElementSibling!.getBoundingClientRect();
    expect(alphaGuideBox.width).toBeCloseTo(1, 0);
    expect(Math.abs(relX(alphaGuideBox.left + alphaGuideBox.width / 2) - 24)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(alphaGuideBox.top - alphaFirstRowBox.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(alphaGuideBox.bottom - alphaLastRowBox.bottom)).toBeLessThanOrEqual(1);
    expect(getComputedStyle(alphaGuide).backgroundColor).toMatch(/0\.09\b|9%/);

    const chatsGuides = threadList.querySelectorAll<HTMLElement>(
      '[data-weft-guide="folder:chats"]',
    );
    expect(chatsGuides).toHaveLength(1);
    const chatsGuideBox = chatsGuides[0]!.getBoundingClientRect();
    const chatsLiBox = chatsThreadRow.closest("li")!.getBoundingClientRect();
    expect(Math.abs(chatsGuideBox.top - chatsLiBox.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(chatsGuideBox.bottom - chatsLiBox.bottom)).toBeLessThanOrEqual(1);

    // 6. Bottom Settled shelf row + single full-bleed top divider
    const settledHeader = screen.getByTestId("sidebar-settled-header").element() as HTMLElement;
    const settledButton = screen
      .getByTestId("sidebar-settled-shelf-toggle")
      .element() as HTMLElement;
    assertVisibleRowBox(settledButton, "settled row");
    const settledDivider = getComputedStyle(settledHeader, "::before");
    expect(settledDivider.content).not.toBe("none");
    expect(settledDivider.height).toBe("1px");
    expect(settledDivider.left).toBe("-8px");
    expect(settledDivider.right).toBe("-8px");
    expect(
      Math.abs(
        settledButton.getBoundingClientRect().top - settledHeader.getBoundingClientRect().top - 7,
      ),
    ).toBeLessThanOrEqual(1);

    // 7. Footer utility icon buttons: size unchanged, 8px radius preserved
    const settingsButton = screen
      .getByRole("button", { name: "Settings" })
      .element() as HTMLElement;
    expect(settingsButton.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(getComputedStyle(settingsButton).borderRadius).toBe("8px");

    // 8. Text start alignment at x38 (±1px) across every row type (excluding section headers)
    const textStarts: ReadonlyArray<readonly [string, number]> = [
      ["search input", relX(searchInput.getBoundingClientRect().left)],
      [
        "project name",
        relX(
          folderButton.querySelector<HTMLElement>("[data-project-name]")!.getBoundingClientRect()
            .left,
        ),
      ],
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
      [
        "settled",
        relX(
          settledButton.querySelector<HTMLElement>("span.truncate")!.getBoundingClientRect().left,
        ),
      ],
    ];
    for (const [label, startX] of textStarts) {
      expect(Math.abs(startX - 38), `${label} text start (${startX})`).toBeLessThanOrEqual(1);
    }

    // 9. Icon center alignment at x24 (±1px)
    const iconCenter = (svg: Element) => {
      const box = svg.getBoundingClientRect();
      return relX(box.left + box.width / 2);
    };
    const iconCenters: ReadonlyArray<readonly [string, number]> = [
      ["search icon", iconCenter(searchBox.querySelector("svg")!)],
      ["project chevron", iconCenter(folderButton.querySelector("svg")!)],
      ["show more chevron", iconCenter(showMoreButton.querySelector("svg")!)],
      ["settled chevron", iconCenter(settledButton.querySelector("svg")!)],
    ];
    for (const [label, centerX] of iconCenters) {
      expect(Math.abs(centerX - 24), `${label} icon center (${centerX})`).toBeLessThanOrEqual(1);
    }

    // 10. Selected sliding capsule (full width 36px centered in 40px row) and glowing tick (3x18 centered at x24)
    const capsule = threadList.querySelector<HTMLElement>(
      '[data-weft-indicator="selected-capsule"]',
    )!;
    const tick = threadList.querySelector<HTMLElement>('[data-weft-indicator="selected-tick"]')!;
    await vi.waitFor(() => {
      expect(tick.style.opacity).toBe("1");
    });
    const listBox = threadList.getBoundingClientRect();
    const activeRowBox = activeThreadRow.getBoundingClientRect();
    const capsuleBox = capsule.getBoundingClientRect();
    const tickBox = tick.getBoundingClientRect();
    expect(Math.abs(capsuleBox.left - activeRowBox.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(capsuleBox.width - activeRowBox.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(capsuleBox.height - 36)).toBeLessThanOrEqual(1);
    expect(Math.abs(capsuleBox.top - (activeRowBox.top + 2))).toBeLessThanOrEqual(1);
    expect(getComputedStyle(capsule).borderRadius).toBe("8px");
    // Guide line paints above capsule (-1) and below tick (+1).
    expect(Number(getComputedStyle(alphaGuide).zIndex)).toBeGreaterThan(
      Number(getComputedStyle(capsule).zIndex),
    );
    expect(Number(getComputedStyle(tick).zIndex)).toBeGreaterThan(
      Number(getComputedStyle(alphaGuide).zIndex),
    );
    expect(Math.abs(tickBox.width - 3)).toBeLessThanOrEqual(1);
    expect(Math.abs(tickBox.height - 18)).toBeLessThanOrEqual(1);
    expect(Math.abs(relX(tickBox.left + tickBox.width / 2) - 24)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(tickBox.top - listBox.top - (activeRowBox.top - listBox.top + (40 - 18) / 2)),
    ).toBeLessThanOrEqual(1);

    // 10. Selected read thread title returns to 100% sidebar foreground, while unselected read thread recedes.
    const activeTitle = activeThreadRow.querySelector<HTMLElement>("[data-thread-title]")!;
    const inactiveTitle = secondThreadRow.querySelector<HTMLElement>("[data-thread-title]")!;
    expect(getComputedStyle(activeTitle).color).not.toMatch(/\/\s*0\./);
    expect(getComputedStyle(inactiveTitle).color).toMatch(/0\.62/);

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
