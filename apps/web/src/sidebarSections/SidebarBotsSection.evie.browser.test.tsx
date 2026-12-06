/**
 * Evie Bots sidebar browser contract: verifies Grok-Bot-style Bots section with dual-engine
 * avatars, centered prominent Pinned Bots stage, custom collapsible groups, sectionOpenStore
 * persistence, and slim icon-rail compact visibility.
 */
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { setSidebarCompactForTests } from "../adaptiveSidebar/adaptiveSidebar";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import { useQuietThreadShell } from "../state/entities";
import { makeThreadFixture } from "../test-fixtures";
import {
  BOTS_ORGANIZATION_STORAGE_KEY,
  BotsSection,
  resetBotAvatarProximityForTests,
  resetBotOrganizationCacheForTests,
} from "@t3tools/tasks-web/bots";

vi.mock("../state/entities", { spy: true });

function makeBot(input: {
  readonly id: string;
  readonly name: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly engine?: "openbot-fluffy" | "openbot-glass" | "openbot-flat" | "grok";
  readonly icon?: string;
  readonly latestTaskRunStatus?: "running" | "failed" | "blocked";
}): Bot {
  const agentId = TaskAgentId.make(input.id);
  const projectId = ProjectId.make(input.projectId);
  return {
    agent: {
      id: agentId,
      projectId,
      name: input.name,
      enabled: true,
      startStatuses: ["todo"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: "VAVE specialist",
        instructions: "Help the user.",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.3-codex",
        },
        runtimeMode: "auto",
      },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make(input.threadId),
    projectId,
    allowedProjectIds: [projectId],
    appearance: {
      shape: "circle",
      color: "coral",
      accessory: "none",
      avatarEngine: input.engine ?? "grok",
      avatarIcon: input.icon ?? "cloud",
      avatarColor: "#D97757",
    },
    memoryMode: "evie",
    ...(input.latestTaskRunStatus
      ? {
          latestTaskRun: {
            threadId: ThreadId.make(`${input.threadId}-run`),
            status: input.latestTaskRunStatus,
            completedAt: null,
          },
        }
      : {}),
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

describe("Evie Grok-Bot sidebar section", () => {
  it("renders centered Pinned Bots stage, collapsible groups, dual-engine avatars, and sectionOpenStore persistence", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      window.localStorage.removeItem(BOTS_ORGANIZATION_STORAGE_KEY);
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
      resetBotOrganizationCacheForTests();
    });
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    const envId = EnvironmentId.make("local");
    const vave = makeBot({
      id: "bot:vave",
      name: "VAVE 降本专家",
      threadId: "thread-bot-vave",
      projectId: "proj-alpha",
      engine: "openbot-fluffy",
      icon: "shield",
      latestTaskRunStatus: "running",
    });
    const atlas = makeBot({
      id: "bot:atlas",
      name: "Atlas",
      threadId: "thread-bot-atlas",
      projectId: "proj-alpha",
      engine: "grok",
      icon: "cloud",
    });

    window.localStorage.setItem(
      BOTS_ORGANIZATION_STORAGE_KEY,
      JSON.stringify({
        pinnedKeys: [`${envId}:${vave.agent.id}`],
        groups: [
          {
            id: "grp-work",
            name: "核心工作",
            collapsed: false,
            botKeys: [`${envId}:${atlas.agent.id}`],
          },
        ],
      }),
    );
    resetBotOrganizationCacheForTests();

    await using screen = await render(
      <div style={{ width: 236 }}>
        <SidebarProvider>
          <TooltipProvider>
            <BotsSection lists={[{ environmentId: envId, bots: [vave, atlas], loaded: true }]} />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { router: `/bots?environment=${envId}&bot=${encodeURIComponent(vave.agent.id)}` },
    );

    const header = screen.getByTestId("sidebar-bots-header");
    await expect.element(header).toBeVisible();
    await expect.element(screen.getByTestId("sidebar-bots-new-button")).toBeVisible();

    // Pinned bot renders prominently in the centered stage with a larger live dual-engine avatar.
    const pinnedStage = screen.getByTestId("sidebar-bots-pinned-stage");
    await expect.element(pinnedStage).toBeVisible();
    expect(pinnedStage.element().getAttribute("data-pinned-count")).toBe("1");

    const pinnedTile = screen.getByTestId("sidebar-bot-pinned-tile");
    await expect.element(pinnedTile).toBeVisible();
    expect(pinnedTile.element().getAttribute("aria-current")).toBe("page");
    const heroAvatar = pinnedTile.element().querySelector<HTMLElement>("[data-evie-bot-avatar]");
    expect(heroAvatar).not.toBeNull();
    expect(heroAvatar?.dataset.avatarEngine).toBe("openbot-fluffy");
    expect(Number.parseInt(heroAvatar?.style.width ?? "0", 10)).toBeGreaterThanOrEqual(70);

    // Grouped bot renders inside its custom collapsible group with a smaller row avatar.
    const groupBlock = screen.getByTestId("sidebar-bot-group");
    await expect.element(groupBlock).toBeVisible();
    const row = screen.getByTestId("sidebar-bot-row");
    await expect.element(row).toBeVisible();
    const rowAvatar = row.element().querySelector<HTMLElement>("[data-evie-bot-avatar]");
    expect(rowAvatar?.dataset.avatarEngine).toBe("grok");
    expect(Number.parseInt(rowAvatar?.style.width ?? "0", 10)).toBeLessThan(40);

    // Collapsing Bots section removes real body, group rows, and group-level header actions synchronously
    // while animating the smooth iOS curtain, and persists `feature:bots`.
    await expect.element(screen.getByTestId("sidebar-bots-new-group-button")).toBeVisible();
    const toggle = screen.getByTestId("sidebar-bots-toggle");
    await act(() => {
      (toggle.element() as HTMLButtonElement).click();
    });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.container.querySelector('[data-testid="sidebar-bots-pinned-stage"]')).toBeNull();
    const curtainHost = screen.container.querySelector<HTMLElement>(
      "[data-evie-bots-disclosure-curtain]",
    )!;
    expect(curtainHost.getAnimations().length).toBeGreaterThan(0);
    expect(screen.container.querySelector('[data-testid="sidebar-bot-group"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid="sidebar-bot-row"]')).toBeNull();
    expect(
      screen.container.querySelector('[data-testid="sidebar-bots-new-group-button"]'),
    ).toBeNull();
    expect(
      header.element().querySelector('[data-testid*="group"]'),
      "RFP-07: collapsed Bots header must not expose sub-group action buttons",
    ).toBeNull();
    await expect.element(screen.getByTestId("sidebar-bots-new-button")).toBeVisible();
    expect(JSON.parse(window.localStorage.getItem("evie:sidebar:sections-open") ?? "{}")).toEqual({
      "feature:bots": false,
    });

    // Re-expanding Bots interrupts the curtain and restores live stage smoothly.
    await act(() => {
      (toggle.element() as HTMLButtonElement).click();
    });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByTestId("sidebar-bots-pinned-stage")).toBeVisible();
    const openDisclosure = screen.container.querySelector<HTMLElement>(
      '[data-evie-bots-disclosure="open"]',
    )!;
    expect(openDisclosure.getAnimations().length).toBeGreaterThan(0);
  });

  it("RFP-07: mounts with sub-groups and group-level header actions hidden when Bots section starts collapsed (open === false)", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
      window.localStorage.removeItem(BOTS_ORGANIZATION_STORAGE_KEY);
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
      resetBotOrganizationCacheForTests();
    });
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    const envId = EnvironmentId.make("local");
    const vave = makeBot({
      id: "bot:vave",
      name: "VAVE 降本专家",
      threadId: "thread-bot-vave",
      projectId: "proj-alpha",
    });
    const atlas = makeBot({
      id: "bot:atlas",
      name: "Atlas",
      threadId: "thread-bot-atlas",
      projectId: "proj-alpha",
    });

    window.localStorage.setItem(
      "evie:sidebar:sections-open",
      JSON.stringify({ "feature:bots": false }),
    );
    window.localStorage.setItem(
      BOTS_ORGANIZATION_STORAGE_KEY,
      JSON.stringify({
        pinnedKeys: [],
        groups: [
          {
            id: "grp-a",
            name: "研发组",
            collapsed: false,
            botKeys: [`${envId}:${vave.agent.id}`],
          },
          {
            id: "grp-b",
            name: "运营组",
            collapsed: false,
            botKeys: [`${envId}:${atlas.agent.id}`],
          },
        ],
      }),
    );
    resetBotOrganizationCacheForTests();

    await using screen = await render(
      <div style={{ width: 236 }}>
        <SidebarProvider>
          <TooltipProvider>
            <BotsSection lists={[{ environmentId: envId, bots: [vave, atlas], loaded: true }]} />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
    );

    const toggle = screen.getByTestId("sidebar-bots-toggle");
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.container.querySelector('[data-testid="sidebar-bot-group"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid="sidebar-bot-row"]')).toBeNull();
    expect(
      screen.container.querySelector('[data-testid="sidebar-bots-create-group-row"]'),
    ).toBeNull();
    expect(
      screen.container.querySelector('[data-testid="sidebar-bots-new-group-button"]'),
    ).toBeNull();
    expect(
      screen.getByTestId("sidebar-bots-header").element().querySelector('[data-testid*="group"]'),
    ).toBeNull();
  });

  it("keeps pinned and regular bots visible in the slim compact icon rail", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      window.localStorage.removeItem(BOTS_ORGANIZATION_STORAGE_KEY);
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
      resetBotOrganizationCacheForTests();
    });
    await page.viewport(1280, 800);

    const envId = EnvironmentId.make("local");
    const vave = makeBot({
      id: "bot:vave",
      name: "VAVE",
      threadId: "thread-bot-vave",
      projectId: "proj-alpha",
      engine: "openbot-fluffy",
      icon: "shield",
    });
    const atlas = makeBot({
      id: "bot:atlas",
      name: "Atlas",
      threadId: "thread-bot-atlas",
      projectId: "proj-alpha",
      engine: "grok",
      icon: "cloud",
    });

    setSidebarCompactForTests(true);
    window.localStorage.setItem(
      BOTS_ORGANIZATION_STORAGE_KEY,
      JSON.stringify({
        pinnedKeys: [`${envId}:${vave.agent.id}`],
        groups: [],
      }),
    );
    resetBotOrganizationCacheForTests();

    await using screen = await render(
      <SidebarProvider>
        <TooltipProvider>
          <BotsSection lists={[{ environmentId: envId, bots: [vave, atlas], loaded: true }]} />
        </TooltipProvider>
      </SidebarProvider>,
    );

    await expect.element(screen.getByTestId("sidebar-bots-compact-rail")).toBeVisible();
    await expect.element(screen.getByTestId("compact-rail-expand")).toBeVisible();
    await expect.element(screen.getByTestId("compact-bot-pinned-item")).toBeVisible();
    await expect.element(screen.getByTestId("compact-bot-item")).toBeVisible();

    // Moving the pointer near an unpinned compact rail bot wakes quiet proximity gaze, and moving far away settles back to static.
    resetBotAvatarProximityForTests();
    const compactItem = screen.getByTestId("compact-bot-item");
    const compactEl = compactItem.element() as HTMLElement;
    expect(compactEl.className).not.toContain("hover:scale-");
    const compactAvatar = compactEl.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
    expect(compactAvatar.dataset.avatarLive).toBe("false");
    expect(compactAvatar.dataset.avatarInteractive).toBe("true");
    expect(compactAvatar.dataset.avatarProximity).toBe("idle");

    const compactRect = compactAvatar.getBoundingClientRect();
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: compactRect.right + 36,
        clientY: compactRect.top + compactRect.height / 2,
        bubbles: true,
      }),
    );
    await vi.waitFor(() => {
      expect(compactAvatar.dataset.avatarProximity).toBe("active");
      expect(compactAvatar.dataset.avatarLive).toBe("true");
    });

    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: compactRect.right + 420,
        clientY: compactRect.bottom + 320,
        bubbles: true,
      }),
    );
    await vi.waitFor(() => {
      expect(compactAvatar.dataset.avatarProximity).toBe("idle");
      expect(compactAvatar.dataset.avatarLive).toBe("false");
    });
  });

  it("wakes unpinned rows on pointer proximity without hover jumps, bakes 3D static sprites, shows status glow & spinner, and hides idle model icons", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      resetBotAvatarProximityForTests();
      window.localStorage.removeItem(BOTS_ORGANIZATION_STORAGE_KEY);
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
      resetBotOrganizationCacheForTests();
    });
    resetBotAvatarProximityForTests();
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    const envId = EnvironmentId.make("local");
    const idleFluffy = makeBot({
      id: "bot:idle-fluffy",
      name: "吏部尚书·蹇义",
      threadId: "thread-bot-idle-fluffy",
      projectId: "proj-alpha",
      engine: "openbot-fluffy",
      icon: "cloud",
    });
    const busyFluffy = makeBot({
      id: "bot:busy-fluffy",
      name: "翰林院·唐寅",
      threadId: "thread-bot-busy-fluffy",
      projectId: "proj-alpha",
      engine: "openbot-fluffy",
      icon: "cloud",
    });

    const workingThreadShell = makeThreadFixture({
      id: busyFluffy.threadId,
      environmentId: envId,
      projectId: busyFluffy.projectId,
      runtime: {
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        status: "running",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const useQuietThreadShellSpy = vi
      .mocked(useQuietThreadShell)
      .mockImplementation((ref) =>
        ref?.threadId === busyFluffy.threadId ? workingThreadShell : null,
      );
    stack.defer(() => {
      useQuietThreadShellSpy.mockRestore();
    });

    window.localStorage.setItem(
      BOTS_ORGANIZATION_STORAGE_KEY,
      JSON.stringify({ pinnedKeys: [], groups: [] }),
    );
    resetBotOrganizationCacheForTests();

    await using screen = await render(
      <div style={{ width: 256 }}>
        <SidebarProvider>
          <TooltipProvider>
            <BotsSection
              lists={[{ environmentId: envId, bots: [idleFluffy, busyFluffy], loaded: true }]}
            />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { router: "/" },
    );

    const rows = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-testid="sidebar-bot-row"]'),
    );
    expect(rows).toHaveLength(2);
    const idleRow = rows.find((el) => el.dataset.botId === idleFluffy.agent.id)!;
    const busyRow = rows.find((el) => el.dataset.botId === busyFluffy.agent.id)!;
    const idleAvatar = idleRow.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
    const busyAvatar = busyRow.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;

    // 1. Idle unpinned row hides right-side provider/model icons completely.
    expect(idleRow.querySelector('[data-testid="sidebar-row-status"]')).toBeNull();
    expect(idleRow.querySelector("svg[data-provider-icon]")).toBeNull();
    expect(idleRow.querySelectorAll("svg").length).toBeLessThanOrEqual(1);

    // 2. Idle OpenBot row bakes a cached 3D static raster sprite instead of staying flat 2D SVG.
    await vi.waitFor(() => {
      const spriteImg = idleAvatar.querySelector<HTMLImageElement>(
        '[data-evie-static-sprite="true"] > img',
      );
      expect(spriteImg).not.toBeNull();
      expect(spriteImg?.getAttribute("src")).toMatch(/^data:image\/png/);
    });
    expect(idleAvatar.dataset.avatarLive).toBe("false");
    expect(idleAvatar.dataset.avatarInteractive).toBe("true");
    expect(idleAvatar.dataset.avatarProximity).toBe("idle");
    expect(idleAvatar.parentElement?.className ?? "").not.toContain("scale-");

    // 3. Pointer approaching near the avatar (even outside the 26x26 box) wakes quiet proximity gaze,
    // and moving far away gracefully settles back to the cached 3D static sprite.
    const idleRect = idleAvatar.getBoundingClientRect();
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: idleRect.right + 44,
        clientY: idleRect.top - 18,
        bubbles: true,
      }),
    );
    await vi.waitFor(() => {
      expect(idleAvatar.dataset.avatarProximity).toBe("active");
      expect(idleAvatar.dataset.avatarLive).toBe("true");
    });

    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: idleRect.right + 500,
        clientY: idleRect.bottom + 360,
        bubbles: true,
      }),
    );
    await vi.waitFor(() => {
      expect(idleAvatar.dataset.avatarProximity).toBe("settling");
    });
    await vi.waitFor(() => {
      expect(idleAvatar.dataset.avatarProximity).toBe("idle");
      expect(idleAvatar.dataset.avatarLive).toBe("false");
      expect(idleAvatar.querySelector('[data-evie-static-sprite="true"] > img')).not.toBeNull();
    });

    // 4. Working unpinned row runs live avatar animation with sky status glow, pulsing dot, and spinning icon.
    expect(busyAvatar.dataset.avatarLive).toBe("true");
    expect(busyAvatar.dataset.avatarState).toBe("working");
    const busyGlow = busyRow.querySelector<HTMLElement>("[data-evie-bot-glow]");
    expect(busyGlow?.dataset.evieBotGlow).toBe("working");
    expect(busyRow.querySelector('[data-evie-bot-row-dot="working"]')).not.toBeNull();
    expect(busyRow.querySelector('[data-status-icon-spinning="true"]')).not.toBeNull();
    expect(
      busyRow.querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("working");
  });
});
