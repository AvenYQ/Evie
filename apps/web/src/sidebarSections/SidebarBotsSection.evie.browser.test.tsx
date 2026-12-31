/**
 * Evie Bots sidebar browser contract: verifies Grok-Bot-style Bots section with dual-engine
 * avatars, centered prominent Pinned Bots stage, custom collapsible groups, sectionOpenStore
 * persistence, and slim icon-rail compact visibility.
 */
import {
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  BotRoomId,
  TaskAgentId,
  TaskId,
  type Bot,
  type BotRoomSummary,
} from "@t3tools/tasks-contracts/v1";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { setSidebarCompactForTests } from "../adaptiveSidebar/adaptiveSidebar";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import { useQuietThreadShell } from "../state/entities";
import { makeThreadFixture } from "../test-fixtures";
import {
  BOTS_MAX_HEIGHT_STORAGE_KEY,
  BOTS_ORDER_STORAGE_KEY,
  BOTS_ORGANIZATION_STORAGE_KEY,
  BotsSection,
  resetBotAvatarProximityForTests,
  resetBotOrganizationCacheForTests,
} from "@t3tools/tasks-web/bots";
import {
  replaceBotRoomsInStore,
  resetBotRoomsStoreForTests,
} from "../../../../packages/tasks-web/src/bots/rooms/botRoomsStore";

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
    // Legacy openbot-fluffy curated shapes seamlessly upgrade to Bloub brushable plush.
    expect(heroAvatar?.dataset.avatarEngine).toBe("bloub-plush");
    expect(heroAvatar?.dataset.avatarIcon).toBe("shield");
    expect(Number.parseInt(heroAvatar?.style.width ?? "0", 10)).toBeGreaterThanOrEqual(44);
    expect(Number.parseInt(heroAvatar?.style.width ?? "0", 10)).toBeLessThanOrEqual(52);

    // Grouped bot renders inside its custom collapsible group with a smaller row avatar.
    const groupBlock = screen.getByTestId("sidebar-bot-group");
    await expect.element(groupBlock).toBeVisible();
    const row = screen.getByTestId("sidebar-bot-row");
    await expect.element(row).toBeVisible();
    const rowAvatar = row.element().querySelector<HTMLElement>("[data-evie-bot-avatar]");
    expect(rowAvatar?.dataset.avatarEngine).toBe("grok");
    expect(Number.parseInt(rowAvatar?.style.width ?? "0", 10)).toBeLessThan(40);

    // Always-visible `+` menu exposes New Room, New Bot, and New Group without hover hide-and-seek.
    const plusBtn = screen.getByTestId("sidebar-bots-new-button");
    await expect.element(plusBtn).toBeVisible();
    await act(() => {
      (plusBtn.element() as HTMLButtonElement).click();
    });
    await expect.element(screen.getByTestId("sidebar-bots-menu-new-room")).toBeVisible();
    await expect.element(screen.getByTestId("sidebar-bots-menu-new-bot")).toBeVisible();
    await expect.element(screen.getByTestId("sidebar-bots-menu-new-group")).toBeVisible();
    // Dismiss menu before testing collapse
    await act(() => {
      (plusBtn.element() as HTMLButtonElement).click();
    });

    // Collapsing Bots section removes real body, group rows, and group-level header actions synchronously
    // while animating the smooth iOS curtain, and persists `feature:bots`.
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
    // Sidebar expand/collapse lives exclusively in the bottom footer (no duplicate top expand button).
    expect(screen.container.querySelector('[data-testid="compact-rail-expand"]')).toBeNull();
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

    // 2. Idle upgraded Bloub plush row renders a paused zero-rAF poster (WebGL2 canvas or SVG fallback).
    await vi.waitFor(() => {
      expect(idleAvatar.dataset.avatarEngine).toBe("bloub-plush");
      expect(idleAvatar.querySelector("canvas, svg")).not.toBeNull();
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
      expect(idleAvatar.querySelector("canvas, svg")).not.toBeNull();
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

  it("activates 3D working state + queue count badge for background runs, unread done dot for finished runs, and attention state for notStartedTask", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      resetBotAvatarProximityForTests();
      window.localStorage.removeItem(BOTS_ORGANIZATION_STORAGE_KEY);
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
      resetBotOrganizationCacheForTests();
    });
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    const envId = EnvironmentId.make("local");
    const workingBgBot: Bot = {
      ...makeBot({
        id: "bot:octo-bg",
        name: "八爪码农·小章鱼",
        threadId: "thread-octo-bg",
        projectId: "proj-alpha",
        engine: "openbot-fluffy",
        icon: "shield",
        latestTaskRunStatus: "running",
      }),
      openTaskCount: 3,
    };
    const doneBgBot: Bot = {
      ...makeBot({
        id: "bot:owl-done",
        name: "鹰眼挑刺·猫头鹰",
        threadId: "thread-owl-done",
        projectId: "proj-alpha",
        engine: "openbot-glass",
        icon: "cloud",
      }),
      latestTaskRun: {
        threadId: ThreadId.make("thread-owl-done-run"),
        status: "completed",
        completedAt: IsoDateTime.make("2026-12-21T02:35:00.000Z"),
      },
      openTaskCount: 0,
    };
    const refusedBot: Bot = {
      ...makeBot({
        id: "bot:dino-refused",
        name: "发版护航·小恐龙",
        threadId: "thread-dino-refused",
        projectId: "proj-alpha",
        engine: "openbot-fluffy",
        icon: "cat",
      }),
      openTaskCount: 1,
      notStartedTask: {
        taskId: TaskId.make("task-refused-1"),
        title: "夜间发版校验",
        reason:
          "This is a bot, and this task's project is not one of its projects. Add the project in the bot's settings.",
        at: IsoDateTime.make("2026-12-21T02:36:00.000Z"),
      },
    };

    const useQuietThreadShellSpy = vi.mocked(useQuietThreadShell).mockReturnValue(null);
    stack.defer(() => {
      useQuietThreadShellSpy.mockRestore();
    });

    window.localStorage.setItem(
      BOTS_ORGANIZATION_STORAGE_KEY,
      JSON.stringify({ pinnedKeys: [], groups: [] }),
    );
    resetBotOrganizationCacheForTests();

    await using screen = await render(
      <div style={{ width: 268 }}>
        <SidebarProvider>
          <TooltipProvider>
            <BotsSection
              lists={[
                {
                  environmentId: envId,
                  bots: [workingBgBot, doneBgBot, refusedBot],
                  loaded: true,
                },
              ]}
            />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { locale: "zh", router: "/" },
    );

    const rows = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-testid="sidebar-bot-row"]'),
    );
    const octoRow = rows.find((el) => el.dataset.botId === workingBgBot.agent.id)!;
    const owlRow = rows.find((el) => el.dataset.botId === doneBgBot.agent.id)!;
    const dinoRow = rows.find((el) => el.dataset.botId === refusedBot.agent.id)!;

    // 1. Background running task drives 3D working avatar + sky glow + spinning icon + `· +2` queue badge!
    const octoAvatar = octoRow.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
    expect(octoAvatar.dataset.avatarLive).toBe("true");
    expect(octoAvatar.dataset.avatarState).toBe("working");
    expect(octoRow.querySelector<HTMLElement>("[data-evie-bot-glow]")?.dataset.evieBotGlow).toBe(
      "working",
    );
    expect(octoRow.querySelector('[data-status-icon-spinning="true"]')).not.toBeNull();
    expect(octoRow.querySelector('[data-testid="sidebar-bot-queue-badge"]')?.textContent).toBe(
      "· +2",
    );

    // 2. Unread completed background task drives happy 3D done avatar + emerald dot!
    const owlAvatar = owlRow.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
    expect(owlAvatar.dataset.avatarLive).toBe("true");
    expect(owlAvatar.dataset.avatarState).toBe("done");
    expect(owlRow.querySelector('[data-evie-bot-row-dot="done"]')).not.toBeNull();
    expect(
      owlRow.querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("done");

    // 3. Refused unstarted task drives amber attention status (`input`) instead of silently idling!
    expect(dinoRow.querySelector('[data-evie-bot-row-dot="input"]')).not.toBeNull();
    expect(
      dinoRow.querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("input");
  });

  it("preserves unread done status with +N queue count, counts +2 on busy main chat, shows · 2 on waiting queue, and keeps BotRow, PinnedBotTile, and CompactBotRailItem consistent", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      resetBotAvatarProximityForTests();
      window.localStorage.removeItem(BOTS_ORGANIZATION_STORAGE_KEY);
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
      resetBotOrganizationCacheForTests();
    });
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    const envId = EnvironmentId.make("local");
    // Pinned Hero: unread completed background task + 2 queued tasks -> stays `done` (green dot) + `· +2`!
    const unreadDoneWithQueueBot: Bot = {
      ...makeBot({
        id: "bot:owl-done-queued",
        name: "鹰眼挑刺·猫头鹰",
        threadId: "thread-owl-done-queued",
        projectId: "proj-alpha",
        engine: "openbot-glass",
        icon: "cloud",
      }),
      latestTaskRun: {
        threadId: ThreadId.make("thread-owl-done-queued-run"),
        status: "completed",
        completedAt: IsoDateTime.make("2026-12-21T03:00:00.000Z"),
      },
      openTaskCount: 2,
    };
    // Unpinned row 1: main chat busy (no active background task) + 2 queued tasks -> `working` + `· +2` (NOT `+1`)!
    const busyChatWithQueueBot: Bot = {
      ...makeBot({
        id: "bot:whale-chat-busy",
        name: "项目经理·小鲸鱼",
        threadId: "thread-whale-chat-busy",
        projectId: "proj-alpha",
        engine: "openbot-fluffy",
        icon: "cloud",
      }),
      openTaskCount: 2,
    };
    // Unpinned row 2: idle chat + 2 queued tasks -> `waiting` + `· 2`!
    const waitingQueueBot: Bot = {
      ...makeBot({
        id: "bot:dino-waiting-queue",
        name: "发版护航·小恐龙",
        threadId: "thread-dino-waiting-queue",
        projectId: "proj-alpha",
        engine: "openbot-fluffy",
        icon: "cat",
      }),
      openTaskCount: 2,
    };

    const busyMainChatShell = makeThreadFixture({
      id: busyChatWithQueueBot.threadId,
      environmentId: envId,
      projectId: busyChatWithQueueBot.projectId,
      runtime: {
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        status: "running",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-21T03:01:00.000Z",
      },
    });

    const useQuietThreadShellSpy = vi
      .mocked(useQuietThreadShell)
      .mockImplementation((ref) =>
        ref?.threadId === busyChatWithQueueBot.threadId ? busyMainChatShell : null,
      );
    stack.defer(() => {
      useQuietThreadShellSpy.mockRestore();
    });

    window.localStorage.setItem(
      BOTS_ORGANIZATION_STORAGE_KEY,
      JSON.stringify({
        pinnedKeys: [`${envId}:${unreadDoneWithQueueBot.agent.id}`],
        groups: [],
      }),
    );
    resetBotOrganizationCacheForTests();

    await using screen = await render(
      <div style={{ width: 268 }}>
        <SidebarProvider>
          <TooltipProvider delay={0}>
            <BotsSection
              lists={[
                {
                  environmentId: envId,
                  bots: [unreadDoneWithQueueBot, busyChatWithQueueBot, waitingQueueBot],
                  loaded: true,
                },
              ]}
            />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { locale: "zh", router: "/" },
    );

    // 1. PinnedBotTile (Hero): unread completed run stays `done` (emerald dot) and shows `· +2`.
    const pinnedTile = screen.container.querySelector<HTMLElement>(
      '[data-testid="sidebar-bot-pinned-tile"]',
    )!;
    expect(pinnedTile).not.toBeNull();
    expect(
      pinnedTile.querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("done");
    expect(pinnedTile.querySelector(".bg-emerald-500")).not.toBeNull();
    expect(pinnedTile.querySelector('[data-testid="sidebar-bot-queue-badge"]')?.textContent).toBe(
      "· +2",
    );

    // 2. BotRow: busy main chat with 2 queued tasks shows `· +2`, and waiting queue shows `· 2`.
    const rows = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-testid="sidebar-bot-row"]'),
    );
    const whaleRow = rows.find((el) => el.dataset.botId === busyChatWithQueueBot.agent.id)!;
    const dinoWaitingRow = rows.find((el) => el.dataset.botId === waitingQueueBot.agent.id)!;

    expect(
      whaleRow.querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("working");
    expect(whaleRow.querySelector('[data-testid="sidebar-bot-queue-badge"]')?.textContent).toBe(
      "· +2",
    );

    expect(
      dinoWaitingRow
        .querySelector('[data-testid="sidebar-row-status"]')
        ?.getAttribute("data-status"),
    ).toBe("waiting");
    expect(
      dinoWaitingRow.querySelector('[data-testid="sidebar-bot-queue-badge"]')?.textContent,
    ).toBe("· 2");

    // 3. Switch to compact rail and verify CompactBotRailItem preserves status dot + tooltip queue badge.
    await act(() => {
      setSidebarCompactForTests(true);
    });
    const compactPinned = screen.container.querySelector<HTMLElement>(
      '[data-testid="compact-bot-pinned-item"]',
    )!;
    expect(compactPinned).not.toBeNull();
    expect(compactPinned.querySelector(".bg-emerald-500")).not.toBeNull();

    await page.elementLocator(compactPinned).hover();
    await vi.waitFor(() => {
      const badges = Array.from(
        document.body.querySelectorAll<HTMLElement>('[data-testid="sidebar-bot-queue-badge"]'),
      );
      expect(badges.some((el) => el.textContent === "· +2")).toBe(true);
    });
  });

  it("lights up 3D working animation + spinning blue halo during cross-project @Bot subagent runs and settles to done emerald dot on completion", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      resetBotAvatarProximityForTests();
      setSidebarCompactForTests(false);
    });
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    const envId = EnvironmentId.make("local");
    const subagentThreadId = ThreadId.make("subagent-thread-ppt-review");
    const runningSubagentBot: Bot = {
      ...makeBot({
        id: "bot:owl-subagent-live",
        name: "鹰眼挑刺·猫头鹰",
        threadId: "thread-owl-subagent-live",
        projectId: "proj-owl-private",
        engine: "openbot-glass",
        icon: "cloud",
      }),
      activeSubagentThreadIds: [subagentThreadId],
      activeTaskRunThreadIds: [subagentThreadId],
      latestTaskRun: {
        threadId: subagentThreadId,
        status: "running",
        completedAt: null,
      },
    };

    await using screen = await render(
      <div style={{ width: 268 }}>
        <SidebarProvider>
          <TooltipProvider delay={0}>
            <BotsSection
              lists={[
                {
                  environmentId: envId,
                  bots: [runningSubagentBot],
                  loaded: true,
                },
              ]}
            />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { locale: "zh", router: "/" },
    );

    const row = screen.container.querySelector<HTMLElement>('[data-testid="sidebar-bot-row"]')!;
    expect(row).not.toBeNull();
    const avatarRunning = row.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
    expect(avatarRunning.dataset.avatarLive).toBe("true");
    expect(avatarRunning.dataset.avatarState).toBe("working");
    expect(row.querySelector('[data-status-icon-spinning="true"]')).not.toBeNull();

    const settledSubagentBot: Bot = {
      ...runningSubagentBot,
      activeSubagentThreadIds: [],
      activeTaskRunThreadIds: [],
      latestTaskRun: {
        threadId: subagentThreadId,
        status: "completed",
        completedAt: IsoDateTime.make("2026-12-21T05:20:00.000Z"),
      },
    };

    await screen.rerender(
      <div style={{ width: 268 }}>
        <SidebarProvider>
          <TooltipProvider delay={0}>
            <BotsSection
              lists={[
                {
                  environmentId: envId,
                  bots: [settledSubagentBot],
                  loaded: true,
                },
              ]}
            />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
    );

    const rowDone = screen.container.querySelector<HTMLElement>('[data-testid="sidebar-bot-row"]')!;
    const avatarDone = rowDone.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
    expect(avatarDone.dataset.avatarState).toBe("done");
    expect(rowDone.querySelector('[data-evie-bot-row-dot="done"]')).not.toBeNull();
    expect(
      rowDone.querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("done");
  });

  it("caps multi-device vertical bots with smart active priority, independent scroll overflow, and resizable height persistence", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      resetBotAvatarProximityForTests();
      window.localStorage.removeItem(BOTS_ORGANIZATION_STORAGE_KEY);
      window.localStorage.removeItem(BOTS_MAX_HEIGHT_STORAGE_KEY);
      setSidebarCompactForTests(false);
      resetBotOrganizationCacheForTests();
    });
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    const localEnv = EnvironmentId.make("local");
    const miniEnv = EnvironmentId.make("mac-mini");
    const localBots = Array.from({ length: 8 }, (_, index) =>
      makeBot({
        id: `bot:local-${index}`,
        name: `本机助手 ${index + 1}`,
        threadId: `thread-local-${index}`,
        projectId: "proj-alpha",
        // Put a running bot at the tail of the active machine to verify priority visibility under the 4-bot cap!
        ...(index === 7 ? { latestTaskRunStatus: "running" as const } : {}),
      }),
    );
    const miniBots = Array.from({ length: 2 }, (_, index) =>
      makeBot({
        id: `bot:mini-${index}`,
        name: `Mini 助手 ${index + 1}`,
        threadId: `thread-mini-${index}`,
        projectId: "proj-beta",
      }),
    );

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
              lists={[
                { environmentId: localEnv, bots: localBots, loaded: true },
                { environmentId: miniEnv, bots: miniBots, loaded: true },
              ]}
            />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { router: "/" },
    );

    // 1. Default smart cap shows 4 bots from the active machine (prioritizing the running bot) + show-more button,
    //    while keeping the other machine's bots strictly isolated out of the list.
    const initialRows = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-testid="sidebar-bot-row"]'),
    );
    expect(initialRows).toHaveLength(4);
    expect(initialRows.some((el) => el.dataset.botId === "bot:local-7")).toBe(true);
    expect(initialRows.some((el) => el.dataset.botId?.startsWith("bot:mini-"))).toBe(false);

    const showMoreBtn = screen.getByTestId("sidebar-bots-show-more");
    await expect.element(showMoreBtn).toBeVisible();

    // 2. Expanding reveals all 8 vertical bots inside the bounded scroll pane while keeping
    // the collapse/show-more toggle outside the scroll pane so it is never clipped.
    await act(() => {
      (showMoreBtn.element() as HTMLButtonElement).click();
    });
    const expandedRows = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-testid="sidebar-bot-row"]'),
    );
    expect(expandedRows).toHaveLength(8);

    const scrollPane = screen.getByTestId("sidebar-bots-scroll-pane").element() as HTMLElement;
    expect(scrollPane.contains(showMoreBtn.element())).toBe(false);
    expect(scrollPane.style.maxHeight).toBe("224px");
    expect(scrollPane.getBoundingClientRect().height).toBeLessThanOrEqual(226);

    // Header `+` button sits inside SidebarRowTrail (matching device group headers) with an uncrushed 24x24 box.
    const plusBtn = screen.getByTestId("sidebar-bots-new-button").element() as HTMLElement;
    expect(plusBtn.closest("[data-sidebar-row-trail]")).not.toBeNull();
    const plusRect = plusBtn.getBoundingClientRect();
    expect(plusRect.width).toBeGreaterThanOrEqual(20);
    expect(plusRect.height).toBeGreaterThanOrEqual(20);

    // 3. Resizer handle adjusts maxHeight via keyboard and double-click resets back to default 224px.
    const resizer = screen.getByTestId("sidebar-bots-resizer").element() as HTMLElement;
    await act(() => {
      resizer.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(scrollPane.style.maxHeight).toBe("248px");
    expect(window.localStorage.getItem(BOTS_MAX_HEIGHT_STORAGE_KEY)).toBe("248");

    await act(() => {
      resizer.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(scrollPane.style.maxHeight).toBe("224px");
  });

  it("reorders even a single Bot Room freely up and down among Bots in the unified sidebar list", async () => {
    using stack = new DisposableStack();
    const envId = EnvironmentId.make("local");
    stack.defer(() => {
      setSidebarCompactForTests(false);
      window.localStorage.removeItem(BOTS_ORGANIZATION_STORAGE_KEY);
      window.localStorage.removeItem(BOTS_ORDER_STORAGE_KEY);
      resetBotOrganizationCacheForTests();
      resetBotAvatarProximityForTests();
      resetBotRoomsStoreForTests();
    });

    setSidebarCompactForTests(false);
    window.localStorage.setItem(
      BOTS_ORGANIZATION_STORAGE_KEY,
      JSON.stringify({ pinnedKeys: [], groups: [] }),
    );
    window.localStorage.removeItem(BOTS_ORDER_STORAGE_KEY);
    resetBotOrganizationCacheForTests();
    resetBotRoomsStoreForTests();

    const whale = makeBot({
      id: "bot:whale",
      name: "项目经理·小鲸鱼",
      threadId: "thread-whale",
      projectId: "proj-evie",
    });
    const fox = makeBot({
      id: "bot:fox",
      name: "超级人力·小狐狸",
      threadId: "thread-fox",
      projectId: "proj-evie",
    });
    const room: BotRoomSummary = {
      id: BotRoomId.make("room-doc"),
      title: TrimmedNonEmptyString.make("文档交付组"),
      description: "协作交付高质量文档",
      leadBotId: whale.agent.id,
      moderatorWrapUp: false,
      contextRefs: [],
      maxChainTurns: 8,
      budgetUsd: null,
      spentUsd: 0,
      paused: false,
      pauseReason: null,
      members: [
        {
          botId: whale.agent.id,
          name: TrimmedNonEmptyString.make(whale.agent.name),
          slug: TrimmedNonEmptyString.make("whale"),
          role: "lead",
          enabled: true,
          joinedAt: "2026-12-27T00:00:00.000Z",
        },
        {
          botId: fox.agent.id,
          name: TrimmedNonEmptyString.make(fox.agent.name),
          slug: TrimmedNonEmptyString.make("fox"),
          role: "member",
          enabled: true,
          joinedAt: "2026-12-27T00:00:01.000Z",
        },
      ],
      runtime: {
        active: false,
        phase: "idle",
        thinkingBotIds: [],
        queuedBotIds: [],
        fanoutCompleted: 0,
        fanoutTotal: 0,
        chainTurns: 0,
      },
      lastMessagePreview: null,
      createdAt: "2026-12-27T00:00:00.000Z",
      updatedAt: "2026-12-27T00:00:00.000Z",
    };
    replaceBotRoomsInStore(envId, [room]);

    await using screen = await render(
      <div style={{ width: 256 }}>
        <SidebarProvider>
          <TooltipProvider>
            <BotsSection lists={[{ environmentId: envId, bots: [whale, fox], loaded: true }]} />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { router: "/" },
    );

    const readRowOrder = () =>
      Array.from(
        screen.container.querySelectorAll<HTMLElement>(
          '[data-testid="sidebar-bot-rooms-and-list"] [data-testid="sidebar-bot-room-row"], [data-testid="sidebar-bot-rooms-and-list"] [data-testid="sidebar-bot-row"]',
        ),
      ).map((el) => el.dataset.roomId ?? el.dataset.botId ?? "");

    // Room defaults at the top before Bots.
    expect(readRowOrder()).toEqual(["room-doc", "bot:whale", "bot:fox"]);

    // Move the single room DOWN below 小鲸鱼 using Alt+ArrowDown (same unified reorder controller as long-press drag).
    const roomRow = screen.getByTestId("sidebar-bot-room-row").element() as HTMLElement;
    await act(() => {
      roomRow.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }),
      );
    });
    expect(readRowOrder()).toEqual(["bot:whale", "room-doc", "bot:fox"]);

    // Move it back UP above 小鲸鱼.
    const movedRoomRow = screen.getByTestId("sidebar-bot-room-row").element() as HTMLElement;
    await act(() => {
      movedRoomRow.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }),
      );
    });
    expect(readRowOrder()).toEqual(["room-doc", "bot:whale", "bot:fox"]);
  });
});
