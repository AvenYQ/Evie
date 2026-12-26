import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  BotRoomId,
  TaskAgentId,
  type Bot,
  type BotAppearance,
  type BotRoomDetail,
  type BotRoomSummary,
} from "@t3tools/tasks-contracts/v1";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import {
  BotRoomsWorkspace,
  type BotRoomsRpcClient,
} from "../../../../packages/tasks-web/src/bots/rooms/BotRoomsRoute";
import {
  replaceBotRoomsInStore,
  resetBotRoomsStoreForTests,
} from "../../../../packages/tasks-web/src/bots/rooms/botRoomsStore";
import { SidebarBotRoomRow } from "../../../../packages/tasks-web/src/bots/rooms/SidebarBotRoomRow";
import { evieBotRoomsRpc } from "../../../../packages/tasks-web/src/rpc/evieTasksRpc";
import {
  BotsSection,
  resetBotOrganizationCacheForTests,
  seedTasksWebEnvironmentForTests,
} from "@t3tools/tasks-web/bots";
import { act, render } from "../../test/render";
import { setSidebarCompactForTests } from "../adaptiveSidebar/adaptiveSidebar";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";

const ENV_ID = EnvironmentId.make("env-rooms-test");
const PROJECT_ID = ProjectId.make("proj-rooms-test");

function makeTestBot(id: string, name: string, color: BotAppearance["color"]): Bot {
  return {
    agent: {
      id: TaskAgentId.make(id),
      projectId: PROJECT_ID,
      name,
      enabled: true,
      startStatuses: ["To Do"],
      startTags: [`bot:${id}`],
      startRunStatuses: [],
      config: {
        instructions: `Act as ${name}`,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5",
        },
        readOnly: false,
      } as Bot["agent"]["config"],
      createdAt: "2026-12-26T00:00:00.000Z",
      updatedAt: "2026-12-26T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make(`bot-chat:${id}`),
    projectId: PROJECT_ID,
    allowedProjectIds: [PROJECT_ID],
    appearance: { shape: "circle", color, accessory: "none" },
    memoryMode: "evie",
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

const BOT_PENGUIN = makeTestBot("penguin", "材料把关·小企鹅", "blue");
const BOT_PANDA = makeTestBot("panda", "材料主笔·小熊猫", "gray");
const BOT_WHALE = makeTestBot("whale", "项目经理·小鲸鱼", "teal");

function makeRoomSummary(overrides?: Partial<BotRoomSummary>): BotRoomSummary {
  return {
    id: BotRoomId.make("room-doc"),
    title: TrimmedNonEmptyString.make("文档交付"),
    description: "协作交付高质量文档",
    leadBotId: BOT_PENGUIN.agent.id,
    moderatorWrapUp: false,
    contextRefs: [],
    maxChainTurns: 8,
    budgetUsd: null,
    spentUsd: 0,
    paused: false,
    pauseReason: null,
    members: [
      {
        botId: BOT_PENGUIN.agent.id,
        name: TrimmedNonEmptyString.make(BOT_PENGUIN.agent.name),
        slug: TrimmedNonEmptyString.make("penguin"),
        role: "lead",
        enabled: true,
        joinedAt: "2026-12-26T00:00:00.000Z",
      },
      {
        botId: BOT_PANDA.agent.id,
        name: TrimmedNonEmptyString.make(BOT_PANDA.agent.name),
        slug: TrimmedNonEmptyString.make("panda"),
        role: "member",
        enabled: true,
        joinedAt: "2026-12-26T00:00:01.000Z",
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
    createdAt: "2026-12-26T00:00:00.000Z",
    updatedAt: "2026-12-26T06:00:00.000Z",
    ...overrides,
  };
}

function makeMockRpc(overrides: Partial<BotRoomsRpcClient>): BotRoomsRpcClient {
  return {
    list: vi.fn(async () => []),
    get: vi.fn(async () => null),
    create: vi.fn(async () => ({ room: makeRoomSummary(), messages: [], decisions: [] })),
    update: vi.fn(async () => makeRoomSummary()),
    remove: vi.fn(async () => undefined),
    addMember: vi.fn(async () => makeRoomSummary()),
    removeMember: vi.fn(async () => makeRoomSummary()),
    sendMessage: vi.fn(async () => ({ room: makeRoomSummary(), messages: [], decisions: [] })),
    stop: vi.fn(async () => ({ stoppedCount: 0 })),
    pause: vi.fn(async () => makeRoomSummary({ paused: true })),
    resume: vi.fn(async () => makeRoomSummary({ paused: false })),
    pinDecision: vi.fn(async () => ({
      id: TrimmedNonEmptyString.make("dec-1"),
      roomId: BotRoomId.make("room-doc"),
      seq: 99,
      kind: "decision" as const,
      authorBotId: null,
      authorName: "Decision",
      authorSlug: null,
      text: "Pinned",
      createdAt: "2026-12-26T06:01:00.000Z",
    })),
    dispatchProposal: vi.fn(async () => {
      throw new Error("unexpected");
    }),
    dismissProposal: vi.fn(async () => {
      throw new Error("unexpected");
    }),
    ...overrides,
  };
}

describe("Evie Bot Rooms GrokBot-grade redesign (Chromium browser verification)", () => {
  it("renders full-bleed Roundtable Stage, real toggleable All/Bot pills, inline context popover, and zero USD budget UI", async () => {
    resetBotRoomsStoreForTests();
    const legacyRoom = makeRoomSummary({ budgetUsd: 1, spentUsd: 0.12 });
    const clearedRoom = makeRoomSummary({ budgetUsd: null, spentUsd: 0.12 });
    const updateSpy = vi.fn(async () => clearedRoom);
    const sendSpy = vi.fn<BotRoomsRpcClient["sendMessage"]>(async () => ({
      room: clearedRoom,
      messages: [],
      decisions: [],
    }));

    const rpc = makeMockRpc({
      list: vi.fn(async () => [legacyRoom]),
      get: vi.fn(async () => ({ room: legacyRoom, messages: [], decisions: [] })),
      update: updateSpy,
      sendMessage: sendSpy,
    });

    await using screen = await render(
      <BotRoomsWorkspace
        primaryEnvId={ENV_ID}
        activeComputerName="Mac mini"
        computers={[]}
        bots={[BOT_PENGUIN, BOT_PANDA, BOT_WHALE]}
        projects={[{ id: PROJECT_ID, title: "Evie" }]}
        threads={[]}
        rpc={rpc}
        onSelectEnvironment={() => {}}
      />,
    );

    await expect.element(screen.getByTestId("bot-room-roundtable-stage")).toBeVisible();
    // Single centered Group Pill header and zero nested room-list sidebar
    await expect.element(screen.getByTestId("bot-room-header-pill")).toBeVisible();
    expect(document.body.textContent).not.toContain("$1.00");
    expect(document.body.textContent).not.toContain("$0.120");
    expect(updateSpy).toHaveBeenCalledWith(ENV_ID, { roomId: legacyRoom.id, budgetUsd: null });

    // Real toggleable recipient buttons: All starts pressed; clicking a Bot on stage selects that Bot cleanly
    const allBtn = screen.getByTestId("bot-room-target-all");
    const penguinBtn = screen.getByTestId(`bot-room-quick-mention-${BOT_PENGUIN.agent.id}`);
    await expect.element(allBtn).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(screen.getByTestId(`bot-room-stage-member-${BOT_PENGUIN.agent.id}`));
    await expect.element(penguinBtn).toHaveAttribute("aria-pressed", "true");
    await expect.element(allBtn).toHaveAttribute("aria-pressed", "false");

    // Clicking All resets target back to broadcast
    await userEvent.click(allBtn);
    await expect.element(allBtn).toHaveAttribute("aria-pressed", "true");
    await expect.element(penguinBtn).toHaveAttribute("aria-pressed", "false");

    // Clicking composer context button opens inline popover WITHOUT opening the right roster drawer
    await userEvent.click(screen.getByTestId("bot-room-context-trigger"));
    await expect.element(screen.getByTestId("bot-room-context-popover")).toBeVisible();
    await expect.element(screen.getByTestId("bot-room-roster-panel")).not.toBeInTheDocument();

    // Selecting a Bot pill + sending routes via mentionedBotIds cleanly
    await userEvent.click(penguinBtn);
    await userEvent.type(screen.getByTestId("bot-room-composer"), "请帮我核对数据口径");
    await userEvent.click(screen.getByTestId("bot-room-send-btn"));
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy.mock.calls[0]?.[1].mentionedBotIds).toEqual([BOT_PENGUIN.agent.id]);
  });

  it("supports inline @ mention autocomplete, Reply-to-Bot targeting, live thinking bubbles, and member roster add/remove", async () => {
    resetBotRoomsStoreForTests();
    const activeRoom = makeRoomSummary({
      runtime: {
        active: true,
        phase: "fanout",
        thinkingBotIds: [BOT_PENGUIN.agent.id],
        queuedBotIds: [BOT_PANDA.agent.id],
        fanoutCompleted: 1,
        fanoutTotal: 2,
        chainTurns: 0,
      },
    });
    const detail: BotRoomDetail = {
      room: activeRoom,
      messages: [
        {
          id: TrimmedNonEmptyString.make("msg-bot-1"),
          roomId: activeRoom.id,
          seq: 1,
          kind: "bot",
          authorBotId: BOT_PANDA.agent.id,
          authorName: BOT_PANDA.agent.name,
          authorSlug: "panda",
          text: "初稿已经整理完毕，请 @材料把关·小企鹅 帮忙复核结构。",
          createdAt: "2026-12-26T06:00:00.000Z",
        },
      ],
      decisions: [],
    };

    const sendSpy = vi.fn<BotRoomsRpcClient["sendMessage"]>(async () => detail);
    const addMemberSpy = vi.fn(async () =>
      makeRoomSummary({
        members: [
          ...activeRoom.members,
          {
            botId: BOT_WHALE.agent.id,
            name: TrimmedNonEmptyString.make(BOT_WHALE.agent.name),
            slug: TrimmedNonEmptyString.make("whale"),
            role: "member",
            enabled: true,
            joinedAt: "2026-12-26T06:02:00.000Z",
          },
        ],
      }),
    );
    const removeMemberSpy = vi.fn(async () =>
      makeRoomSummary({
        members: [activeRoom.members[0]!],
      }),
    );

    const rpc = makeMockRpc({
      list: vi.fn(async () => [activeRoom]),
      get: vi.fn(async () => detail),
      sendMessage: sendSpy,
      addMember: addMemberSpy,
      removeMember: removeMemberSpy,
    });

    await using screen = await render(
      <BotRoomsWorkspace
        primaryEnvId={ENV_ID}
        activeComputerName="Mac mini"
        computers={[]}
        bots={[BOT_PENGUIN, BOT_PANDA, BOT_WHALE]}
        projects={[{ id: PROJECT_ID, title: "Evie" }]}
        threads={[]}
        rpc={rpc}
        onSelectEnvironment={() => {}}
      />,
    );

    await expect.element(screen.getByTestId("bot-room-thinking-bubble")).toBeVisible();
    await expect.element(screen.getByTestId("bot-room-queued-strip")).toBeVisible();
    await expect.element(screen.getByTestId("bot-room-status-capsule")).toBeVisible();

    // Typing @ opens the inline autocomplete popover and inserts the chosen Bot
    const composer = screen.getByTestId("bot-room-composer");
    await userEvent.type(composer, "@企鹅");
    await expect.element(screen.getByTestId("bot-room-mention-menu")).toBeVisible();
    await userEvent.click(screen.getByTestId(`bot-room-mention-option-${BOT_PENGUIN.agent.id}`));
    await expect.element(composer).toHaveValue("@材料把关·小企鹅 ");

    // Clicking Reply on a Bot message anchors the Reply banner and targets mentionedBotIds on send
    await userEvent.clear(composer);
    await userEvent.click(screen.getByTestId("bot-room-reply-btn-msg-bot-1"));
    await expect.element(screen.getByTestId("bot-room-reply-banner")).toBeVisible();
    await userEvent.type(composer, "帮我把第三段再精简一下");
    await userEvent.click(screen.getByTestId("bot-room-send-btn"));

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const firstCall = sendSpy.mock.calls[0];
    expect(firstCall).toBeDefined();
    const sentPayload = firstCall![1];
    expect(sentPayload.mentionedBotIds).toEqual([BOT_PANDA.agent.id]);
    expect(sentPayload.text).toContain("帮我把第三段再精简一下");

    // Opening the Room Details drawer via the single centered pill exposes live Add & Remove Member
    await userEvent.click(screen.getByTestId("bot-room-header-pill"));
    await expect.element(screen.getByTestId("bot-room-roster-panel")).toBeVisible();
    await userEvent.click(screen.getByTestId("bot-room-add-member-toggle"));
    await userEvent.click(screen.getByTestId(`bot-room-add-member-option-${BOT_WHALE.agent.id}`));
    expect(addMemberSpy).toHaveBeenCalledWith(ENV_ID, {
      roomId: activeRoom.id,
      botId: BOT_WHALE.agent.id,
      role: "member",
    });

    await userEvent.click(screen.getByTestId(`bot-room-remove-member-${BOT_PANDA.agent.id}`));
    expect(removeMemberSpy).toHaveBeenCalledWith(ENV_ID, {
      roomId: activeRoom.id,
      botId: BOT_PANDA.agent.id,
    });
  });

  it("opens Create Studio directly via requestedCreateMode with zero USD budget inputs", async () => {
    resetBotRoomsStoreForTests();
    const rpc = makeMockRpc({ list: vi.fn(async () => []) });

    await using screen = await render(
      <BotRoomsWorkspace
        primaryEnvId={ENV_ID}
        activeComputerName="Mac mini"
        computers={[]}
        bots={[BOT_PENGUIN, BOT_PANDA]}
        projects={[{ id: PROJECT_ID, title: "Evie" }]}
        threads={[]}
        requestedCreateMode
        rpc={rpc}
        onSelectEnvironment={() => {}}
      />,
    );

    await expect.element(screen.getByTestId("bot-room-create-studio")).toBeVisible();
    expect(document.body.textContent).not.toContain("USD");
    expect(document.body.textContent).not.toContain("预算上限");
  });

  it("renders first-class SidebarBotRoomRow in the main sidebar with live status and direct click navigation", async () => {
    const openSpy = vi.fn();
    const liveRoom = makeRoomSummary({
      runtime: {
        active: true,
        phase: "fanout",
        thinkingBotIds: [BOT_PENGUIN.agent.id],
        queuedBotIds: [],
        fanoutCompleted: 0,
        fanoutTotal: 2,
        chainTurns: 0,
      },
    });
    const botById = new Map<string, Bot>([
      [BOT_PENGUIN.agent.id, BOT_PENGUIN],
      [BOT_PANDA.agent.id, BOT_PANDA],
    ]);

    await using screen = await render(
      <ul>
        <SidebarBotRoomRow
          environmentId={ENV_ID}
          room={liveRoom}
          botById={botById}
          active
          onOpen={openSpy}
          onCreateRoom={() => {}}
          onTogglePause={() => {}}
          onArchive={() => {}}
        />
      </ul>,
    );

    const row = screen.getByTestId("sidebar-bot-room-row");
    await expect.element(row).toBeVisible();
    await expect.element(row).toHaveAttribute("aria-current", "page");
    await expect.element(screen.getByText("文档交付")).toBeVisible();
    await userEvent.click(row);
    expect(openSpy).toHaveBeenCalledTimes(1);
  });

  it("aligns 26x26 BotRoomSidebarTile pixel-for-pixel with single Bot rows and renders persistent per-device sub-headers for multi-device Bots", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      resetBotRoomsStoreForTests();
      resetBotOrganizationCacheForTests();
      window.localStorage.removeItem("evie:sidebar:bot-devices-open");
      window.localStorage.removeItem("evie:sidebar:sections-open");
      setSidebarCompactForTests(false);
    });
    setSidebarCompactForTests(false);
    resetBotRoomsStoreForTests();

    const macBookId = EnvironmentId.make("env-macbook-sidebar");
    const macMiniId = EnvironmentId.make("env-macmini-sidebar");
    const localCat = makeTestBot("local-cat", "本地助手·小猫咪", "teal");
    const threeMemberRoom = makeRoomSummary({
      id: BotRoomId.make("room-doc-delivery"),
      title: TrimmedNonEmptyString.make("文档交付组"),
      members: [
        {
          botId: BOT_PENGUIN.agent.id,
          name: TrimmedNonEmptyString.make(BOT_PENGUIN.agent.name),
          slug: TrimmedNonEmptyString.make("penguin"),
          role: "lead",
          enabled: true,
          joinedAt: "2026-12-26T00:00:00.000Z",
        },
        {
          botId: BOT_PANDA.agent.id,
          name: TrimmedNonEmptyString.make(BOT_PANDA.agent.name),
          slug: TrimmedNonEmptyString.make("panda"),
          role: "member",
          enabled: true,
          joinedAt: "2026-12-26T00:00:01.000Z",
        },
        {
          botId: BOT_WHALE.agent.id,
          name: TrimmedNonEmptyString.make(BOT_WHALE.agent.name),
          slug: TrimmedNonEmptyString.make("whale"),
          role: "member",
          enabled: true,
          joinedAt: "2026-12-26T00:00:02.000Z",
        },
      ],
    });

    replaceBotRoomsInStore(macBookId, []);
    replaceBotRoomsInStore(macMiniId, [threeMemberRoom]);

    // Case 1: MacBook has 0 Bots, Mac mini has 3 Bots + 1 Room — renders cleanly without jumping or empty sub-headers.
    await using screen = await render(
      <div style={{ width: 248 }}>
        <SidebarProvider>
          <TooltipProvider>
            <BotsSection
              lists={[
                { environmentId: macBookId, bots: [], loaded: true },
                {
                  environmentId: macMiniId,
                  bots: [BOT_PENGUIN, BOT_PANDA, BOT_WHALE],
                  loaded: true,
                },
              ]}
            />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { locale: "zh", router: "/" },
    );

    const roomRow = screen.getByTestId("sidebar-bot-room-row").element() as HTMLElement;
    const firstBotRow = screen.container.querySelector<HTMLElement>(
      '[data-testid="sidebar-bot-row"]',
    )!;
    const tile = roomRow.querySelector<HTMLElement>('[data-testid="bot-room-sidebar-tile"]')!;
    const tileRect = tile.getBoundingClientRect();
    expect(Math.round(tileRect.width)).toBe(26);
    expect(Math.round(tileRect.height)).toBe(26);
    // Zero `+1` text badge and zero bare idle `3` member count
    expect(roomRow.textContent?.trim()).toBe("文档交付组");

    // Room title left-edge aligns pixel-for-pixel with single Bot title left-edge
    const roomTitleEl = roomRow.querySelector<HTMLElement>("span.truncate")!;
    const botTitleEl = firstBotRow.querySelector<HTMLElement>("span.truncate")!;
    expect(
      Math.abs(roomTitleEl.getBoundingClientRect().left - botTitleEl.getBoundingClientRect().left),
    ).toBeLessThanOrEqual(1);
    expect(
      screen.container.querySelector(`[data-testid="sidebar-bots-device-section-${macBookId}"]`),
    ).toBeNull();

    // Case 2: Both MacBook and Mac mini have Bots — persistent collapsible per-device sub-headers appear.
    await screen.rerender(
      <div style={{ width: 248 }}>
        <SidebarProvider>
          <TooltipProvider>
            <BotsSection
              lists={[
                { environmentId: macBookId, bots: [localCat], loaded: true },
                {
                  environmentId: macMiniId,
                  bots: [BOT_PENGUIN, BOT_PANDA, BOT_WHALE],
                  loaded: true,
                },
              ]}
            />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
    );

    const mbSection = screen.getByTestId(`sidebar-bots-device-section-${macBookId}`);
    const miniSection = screen.getByTestId(`sidebar-bots-device-section-${macMiniId}`);
    await expect.element(mbSection).toBeVisible();
    await expect.element(miniSection).toBeVisible();

    const mbToggle = screen.getByTestId(`sidebar-bots-device-toggle-${macBookId}`);
    await expect.element(mbToggle).toHaveAttribute("aria-expanded", "true");
    await act(() => {
      (mbToggle.element() as HTMLButtonElement).click();
    });
    await expect.element(mbToggle).toHaveAttribute("aria-expanded", "false");
    expect(mbSection.element().querySelector('[data-testid="sidebar-bot-row"]')).toBeNull();
    // Mac mini stays expanded independently
    expect(
      miniSection.element().querySelector('[data-testid="sidebar-bot-room-row"]'),
    ).not.toBeNull();
    expect(
      JSON.parse(window.localStorage.getItem("evie:sidebar:bot-devices-open") ?? "{}"),
    ).toEqual({ [macBookId]: false });
  });

  it("retries botRoomsStore on focus after a transient RPC failure and reactively renders recovered rooms", async () => {
    using stack = new DisposableStack();
    const envId = EnvironmentId.make("env-transient-retry");
    stack.use(seedTasksWebEnvironmentForTests(envId, {} as never, "enabled"));
    stack.defer(() => {
      resetBotRoomsStoreForTests();
      vi.restoreAllMocks();
    });
    resetBotRoomsStoreForTests();

    const recoveredRoom = makeRoomSummary({
      id: BotRoomId.make("room-recovered"),
      title: TrimmedNonEmptyString.make("恢复后的群聊"),
    });

    const listSpy = vi
      .spyOn(evieBotRoomsRpc, "list")
      .mockRejectedValueOnce(new Error("transient remote disconnect"))
      .mockResolvedValueOnce([recoveredRoom]);

    await using screen = await render(
      <div style={{ width: 248 }}>
        <SidebarProvider>
          <TooltipProvider>
            <BotsSection lists={[{ environmentId: envId, bots: [BOT_PENGUIN], loaded: true }]} />
          </TooltipProvider>
        </SidebarProvider>
      </div>,
      { locale: "zh", router: "/" },
    );

    await vi.waitFor(() => {
      expect(listSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.container.querySelector('[data-testid="sidebar-bot-room-row"]')).toBeNull();

    // Window focus retries the unloaded environment immediately and reactively renders the room
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => {
      expect(listSpy).toHaveBeenCalledTimes(2);
    });
    await expect.element(screen.getByTestId("sidebar-bot-room-row")).toBeVisible();
    await expect.element(screen.getByText("恢复后的群聊")).toBeVisible();
  });
});
