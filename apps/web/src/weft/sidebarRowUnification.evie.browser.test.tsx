import "../index.css";
import "./sidebar-compact.css";
import "./weft.css";

import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import ThreadSidebar from "../components/Sidebar";
import { Sidebar, SidebarProvider } from "../components/ui/sidebar";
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
  it("unifies row geometry, x24/x38 alignment, dividers, and sliding indicators in desktop wide mode", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      useUiStateStore.getState().setSidebarProjectScopeKeys([]);
      document.documentElement.classList.remove("dark");
      document.documentElement.removeAttribute("data-theme-id");
    });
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
        <SidebarProvider defaultOpen style={{ "--sidebar-width": "236px" } as React.CSSProperties}>
          <Sidebar side="left" collapsible="offcanvas" data-app-sidebar="">
            <ThreadSidebar routeReveal={{ observedKey: null, pendingKey: null }} />
          </Sidebar>
        </SidebarProvider>
      </div>,
      { router: "/tasks" },
    );

    const sidebarInner = screen.container.querySelector<HTMLElement>('[data-sidebar="sidebar"]')!;
    const sidebarBox = sidebarInner.getBoundingClientRect();
    const relX = (x: number) => x - sidebarBox.left;
    const relRight = (right: number) => sidebarBox.right - right;

    const assertUnifiedRowBox = (
      element: HTMLElement,
      label: string,
      options?: { checkRightInset?: boolean },
    ) => {
      const box = element.getBoundingClientRect();
      expect(box.height, `${label} height`).toBeCloseTo(32, 0);
      expect(getComputedStyle(element).borderRadius, `${label} radius`).toBe("8px");
      expect(Math.abs(relX(box.left) - 8), `${label} left inset`).toBeLessThanOrEqual(1);
      if (options?.checkRightInset !== false) {
        expect(Math.abs(relRight(box.right) - 8), `${label} right inset`).toBeLessThanOrEqual(1);
      }
    };

    // 1. Search box + New thread button
    const searchInput = screen
      .getByRole("combobox", { name: "Search threads" })
      .element() as HTMLElement;
    const searchBox = searchInput.closest<HTMLElement>("div.rounded-md")!;
    assertUnifiedRowBox(searchBox, "search box", { checkRightInset: false });
    expect(getComputedStyle(searchBox).boxShadow).toBe("none");

    const newThreadButton = screen
      .getByRole("button", { name: "New thread", exact: true })
      .element() as HTMLElement;
    const newThreadBox = newThreadButton.getBoundingClientRect();
    expect(newThreadBox.width).toBeCloseTo(32, 0);
    expect(newThreadBox.height).toBeCloseTo(32, 0);
    expect(getComputedStyle(newThreadButton).borderRadius).toBe("8px");
    expect(Math.abs(relRight(newThreadBox.right) - 8)).toBeLessThanOrEqual(1);

    // 2. Nav rows (Tasks, Workers)
    const navSection = screen.getByTestId("sidebar-nav-section");
    const tasksButton = navSection.getByRole("button", { name: "Tasks" }).element() as HTMLElement;
    const workersButton = navSection
      .getByRole("button", { name: "Workers" })
      .element() as HTMLElement;
    assertUnifiedRowBox(tasksButton, "Tasks row");
    assertUnifiedRowBox(workersButton, "Workers row");
    expect(getComputedStyle(tasksButton).fontWeight).toBe("400");
    expect(
      Math.abs(
        workersButton.getBoundingClientRect().top - tasksButton.getBoundingClientRect().bottom - 2,
      ),
    ).toBeLessThanOrEqual(1);

    // 3. Section headers ("Projects", "Chats") + 2 partition lines
    const projectsHeader = screen
      .getByTestId("sidebar-projects-group-header")
      .element() as HTMLElement;
    const chatsHeader = screen.getByTestId("sidebar-chats-header").element() as HTMLElement;
    for (const [header, name] of [
      [projectsHeader, "Projects"],
      [chatsHeader, "Chats"],
    ] as const) {
      const box = header.getBoundingClientRect();
      expect(box.height, `${name} header height`).toBeCloseTo(24, 0);
      const labelEl = header.querySelector<HTMLElement>("[data-sidebar-section-label]")!;
      expect(Math.abs(relX(labelEl.getBoundingClientRect().left) - 16)).toBeLessThanOrEqual(1);
      expect(getComputedStyle(labelEl).fontSize).toBe("12px");
      expect(getComputedStyle(labelEl).fontWeight).toBe("500");

      const divider = getComputedStyle(header, "::before");
      expect(divider.content).not.toBe("none");
      expect(divider.height).toBe("1px");
      expect(divider.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    }

    // 4. Project folder row + thread rows + Show more row + Chats row
    const folderButton = screen.container.querySelector<HTMLElement>(
      '[data-testid="sidebar-project-folder"] > button',
    )!;
    assertUnifiedRowBox(folderButton, "project folder row");
    expect(
      Math.abs(
        folderButton.getBoundingClientRect().top -
          projectsHeader.getBoundingClientRect().bottom -
          4,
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
    assertUnifiedRowBox(activeThreadRow, "active project thread row");
    assertUnifiedRowBox(secondThreadRow, "second project thread row");
    assertUnifiedRowBox(chatsThreadRow, "chats thread row");
    expect(
      Math.abs(
        secondThreadRow.getBoundingClientRect().top -
          activeThreadRow.getBoundingClientRect().bottom -
          2,
      ),
    ).toBeLessThanOrEqual(1);

    const showMoreButton = screen.container.querySelector<HTMLElement>(
      'button[data-sidebar-row$=":more"]',
    )!;
    assertUnifiedRowBox(showMoreButton, "show more row");

    // 5. Bottom Settled shelf row + full-bleed top divider
    const settledHeader = screen.getByTestId("sidebar-settled-header").element() as HTMLElement;
    const settledButton = screen
      .getByTestId("sidebar-settled-shelf-toggle")
      .element() as HTMLElement;
    assertUnifiedRowBox(settledButton, "settled row");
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

    // 6. Footer utility icon buttons
    const settingsButton = screen
      .getByRole("button", { name: "Settings" })
      .element() as HTMLElement;
    expect(settingsButton.getBoundingClientRect().height).toBeCloseTo(32, 0);
    expect(getComputedStyle(settingsButton).borderRadius).toBe("8px");

    // 7. Text start alignment at x38 (±1px) across every row type
    const textStarts: ReadonlyArray<readonly [string, number]> = [
      ["search input", relX(searchInput.getBoundingClientRect().left)],
      [
        "Tasks",
        relX(tasksButton.querySelector<HTMLElement>("span.truncate")!.getBoundingClientRect().left),
      ],
      [
        "Workers",
        relX(
          workersButton.querySelector<HTMLElement>("span.truncate")!.getBoundingClientRect().left,
        ),
      ],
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

    // 8. Icon center alignment at x24 (±1px)
    const iconCenter = (svg: Element) => {
      const box = svg.getBoundingClientRect();
      return relX(box.left + box.width / 2);
    };
    const iconCenters: ReadonlyArray<readonly [string, number]> = [
      ["search icon", iconCenter(searchBox.querySelector("svg")!)],
      ["Tasks icon", iconCenter(tasksButton.querySelector("svg")!)],
      ["Workers icon", iconCenter(workersButton.querySelector("svg")!)],
      ["project chevron", iconCenter(folderButton.querySelector("svg")!)],
      ["show more chevron", iconCenter(showMoreButton.querySelector("svg")!)],
      ["settled chevron", iconCenter(settledButton.querySelector("svg")!)],
    ];
    for (const [label, centerX] of iconCenters) {
      expect(Math.abs(centerX - 24), `${label} icon center (${centerX})`).toBeLessThanOrEqual(1);
    }

    // 9. Selected sliding capsule (full width 32px) and glowing tick (3x18 centered at x24)
    const threadList = activeThreadRow.closest<HTMLUListElement>("ul[data-weft-motion]")!;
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
    expect(Math.abs(capsuleBox.height - 32)).toBeLessThanOrEqual(1);
    expect(Math.abs(tickBox.width - 3)).toBeLessThanOrEqual(1);
    expect(Math.abs(tickBox.height - 18)).toBeLessThanOrEqual(1);
    expect(Math.abs(relX(tickBox.left + tickBox.width / 2) - 24)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(tickBox.top - listBox.top - (activeRowBox.top - listBox.top + (32 - 18) / 2)),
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
