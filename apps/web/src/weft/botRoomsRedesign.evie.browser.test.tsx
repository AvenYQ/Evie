import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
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
import "./weft.css";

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
import {
  resetSelectedSidebarDeviceIdForTests,
  setSelectedSidebarDeviceId,
} from "./sidebarDeviceSplit";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import { startComposerAtmosphere } from "./composerAtmosphere";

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
    dispatch: vi.fn(async () => {
      throw new Error("unexpected");
    }),
    actOnWork: vi.fn(async () => {
      throw new Error("unexpected");
    }),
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
        computers={[
          {
            environmentId: ENV_ID,
            name: "Mac mini",
            machine: "mac-mini",
            status: "online",
            unsupported: false,
            stale: false,
            serverVersion: null,
            description: "Online",
            counts: { working: 0, approval: 0, input: 0, failed: 0 },
            presentation: {} as never,
          },
          {
            environmentId: EnvironmentId.make("env-mbp-room"),
            name: "MacBook",
            machine: "laptop",
            status: "online",
            unsupported: false,
            stale: false,
            serverVersion: null,
            description: "Online",
            counts: { working: 0, approval: 0, input: 0, failed: 0 },
            presentation: {} as never,
          },
        ]}
        bots={[BOT_PENGUIN, BOT_PANDA, BOT_WHALE]}
        projects={[{ id: PROJECT_ID, title: "Evie" }]}
        threads={[]}
        rpc={rpc}
        onSelectEnvironment={() => {}}
      />,
    );

    await expect.element(screen.getByTestId("bot-room-roundtable-stage")).toBeVisible();
    // Single centered Group Pill header stays pure at rest (no permanent machine suffix) and reveals machine on hover.
    const headerPill = screen.getByTestId("bot-room-header-pill");
    await expect.element(headerPill).toBeVisible();
    expect(headerPill.element().textContent).not.toContain("Mac mini");
    await userEvent.hover(headerPill);
    await expect.element(screen.getByText("Mac mini").first()).toBeVisible();
    expect(document.body.textContent).not.toContain("$1.00");
    expect(document.body.textContent).not.toContain("$0.120");
    expect(updateSpy).toHaveBeenCalledWith(ENV_ID, { roomId: legacyRoom.id, budgetUsd: null });

    // Composer omits permanent All/per-Bot pills at rest; clicking a Bot on stage adds a removable target chip.
    expect(screen.container.querySelector('[data-testid="bot-room-target-all"]')).toBeNull();
    expect(
      screen.container.querySelector(
        `[data-testid="bot-room-quick-mention-${BOT_PENGUIN.agent.id}"]`,
      ),
    ).toBeNull();

    await userEvent.click(screen.getByTestId(`bot-room-stage-member-${BOT_PENGUIN.agent.id}`));
    const penguinChip = screen.getByTestId(`bot-room-quick-mention-${BOT_PENGUIN.agent.id}`);
    await expect.element(penguinChip).toBeVisible();

    // Clicking composer context button opens inline popover WITHOUT opening the right roster drawer
    await userEvent.click(screen.getByTestId("bot-room-context-trigger"));
    await expect.element(screen.getByTestId("bot-room-context-popover")).toBeVisible();
    await expect.element(screen.getByTestId("bot-room-roster-panel")).not.toBeInTheDocument();

    // Sending while target chip is active routes via mentionedBotIds cleanly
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
    expect(
      screen.container.querySelector('[data-testid="bot-room-create-require-approval"]'),
    ).toBeNull();
    expect(document.body.textContent).not.toContain("派活前先问我");
    expect(document.body.textContent).not.toContain("Ask before starting tasks");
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
      resetSelectedSidebarDeviceIdForTests();
      window.localStorage.removeItem("evie:sidebar:sections-open");
      setSidebarCompactForTests(false);
    });
    setSidebarCompactForTests(false);
    resetBotRoomsStoreForTests();
    resetSelectedSidebarDeviceIdForTests();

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

    // Select Mac mini in sidebar machine switcher: displays Mac mini's 3 Bots + 1 Room with zero device suffix/sub-headers.
    setSelectedSidebarDeviceId(macMiniId);
    await using screen = await render(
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
    expect(roomRow.textContent?.trim()).toBe("文档交付组");

    const roomTitleEl = roomRow.querySelector<HTMLElement>("span.truncate")!;
    const botTitleEl = firstBotRow.querySelector<HTMLElement>("span.truncate")!;
    expect(
      Math.abs(roomTitleEl.getBoundingClientRect().left - botTitleEl.getBoundingClientRect().left),
    ).toBeLessThanOrEqual(1);
    expect(screen.container.querySelector('[data-testid="sidebar-bots-device-tag"]')).toBeNull();
    expect(screen.container.textContent).not.toContain("本地助手·小猫咪");

    // Switching sidebar machine to MacBook isolates strictly to MacBook's Bots with zero Mac mini rows leaking.
    await act(() => {
      setSelectedSidebarDeviceId(macBookId);
    });
    await expect.element(screen.getByText("本地助手·小猫咪")).toBeVisible();
    expect(screen.container.querySelector('[data-testid="sidebar-bot-room-row"]')).toBeNull();
    expect(screen.container.textContent).not.toContain("项目经理·小鲸鱼");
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

  it("unifies Bot Room human bubble & frameless Bot prose typography 1:1 with regular chat in both workbench and Claude classic modes", async () => {
    resetBotRoomsStoreForTests();
    const room = makeRoomSummary();
    const detail: BotRoomDetail = {
      room,
      decisions: [],
      messages: [
        {
          id: TrimmedNonEmptyString.make("msg-bot-1"),
          roomId: room.id,
          seq: 1,
          kind: "bot",
          authorBotId: BOT_WHALE.agent.id,
          authorName: BOT_WHALE.agent.name,
          authorSlug: "whale",
          text: "- **全员分工已对齐**：小柴犬采证，小熊猫主笔。",
          createdAt: "2026-12-27T01:50:00.000Z",
        },
        {
          id: TrimmedNonEmptyString.make("msg-human-1"),
          roomId: room.id,
          seq: 2,
          kind: "human",
          authorBotId: null,
          authorName: "You",
          authorSlug: null,
          mentionedBotIds: [BOT_WHALE.agent.id],
          text: "最新版开关年度规划的 ppt 按照流程重新精细打磨一番。",
          createdAt: "2026-12-27T01:51:00.000Z",
        },
      ],
    };
    const rpc = makeMockRpc({
      list: vi.fn(async () => [room]),
      get: vi.fn(async () => detail),
    });

    const html = document.documentElement;
    const prevWeft = html.getAttribute("data-weft");
    const prevReadingFont = html.getAttribute("data-evie-reading-font");
    html.setAttribute("data-weft", "");
    html.setAttribute("data-evie-reading-font", "workbench");

    try {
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

      await expect.element(screen.getByTestId("bot-room-bot-message")).toBeVisible();

      const stream = screen.getByTestId("bot-room-message-stream").element();
      expect(stream.querySelector(".chat-content-lane")).not.toBeNull();

      const userBubble = stream.querySelector<HTMLElement>("[data-user-message-bubble]")!;
      expect(userBubble).not.toBeNull();
      expect(getComputedStyle(userBubble).borderTopWidth).toBe("0px");

      // Targeted human message displays concise @ + Bot avatar + short name pill for history traceback.
      const mentionChip = screen.getByTestId(`bot-room-human-mention-${BOT_WHALE.agent.id}`);
      await expect.element(mentionChip).toBeVisible();
      expect(mentionChip.element().textContent).toContain("@");
      expect(mentionChip.element().textContent).toContain("小鲸鱼");
      expect(mentionChip.element().querySelector("[data-evie-bot-avatar]")).not.toBeNull();

      const userProse = userBubble.querySelector<HTMLElement>(
        ".chat-markdown.user-message-markdown[data-chat-prose]",
      )!;
      const botMessage = screen.getByTestId("bot-room-bot-message").element() as HTMLElement;
      expect(botMessage.getAttribute("data-message-role")).toBe("assistant");
      const botProse = botMessage.querySelector<HTMLElement>(".chat-markdown[data-chat-prose]")!;
      expect(userProse).not.toBeNull();
      expect(botProse).not.toBeNull();

      // Unified modern mode: identical font-family, font-size, and line-height between human bubble and Bot prose.
      const userWorkbenchStyle = getComputedStyle(userProse);
      const botWorkbenchStyle = getComputedStyle(botProse);
      expect(userWorkbenchStyle.fontFamily).toBe(botWorkbenchStyle.fontFamily);
      expect(userWorkbenchStyle.fontSize).toBe(botWorkbenchStyle.fontSize);
      expect(userWorkbenchStyle.lineHeight).toBe(botWorkbenchStyle.lineHeight);

      // Claude classic 1:1 mode: Bot prose switches to literary serif with lining-nums; human bubble stays sans.
      html.setAttribute("data-evie-reading-font", "editorial");
      const userEditorialStyle = getComputedStyle(userProse);
      const botEditorialStyle = getComputedStyle(botProse);
      expect(userEditorialStyle.fontFamily).toBe(userWorkbenchStyle.fontFamily);
      expect(botEditorialStyle.fontFamily).toContain("serif");
      expect(botEditorialStyle.fontVariantNumeric).toContain("lining-nums");
    } finally {
      if (prevWeft === null) html.removeAttribute("data-weft");
      else html.setAttribute("data-weft", prevWeft);
      if (prevReadingFont === null) html.removeAttribute("data-evie-reading-font");
      else html.setAttribute("data-evie-reading-font", prevReadingFont);
    }
  });

  it("enforces 100% pure-dialogue stream: omits all legacy proposal/work_card/work banners, delivery badges, and inspect buttons while rendering full structured Markdown reports", async () => {
    resetBotRoomsStoreForTests();
    const room = makeRoomSummary();
    const taskId = "task-ppt-demo" as BotRoomDetail["messages"][number]["workTaskId"];
    const workThreadId = ThreadId.make("room-turn-ppt-run");
    const detail: BotRoomDetail = {
      room,
      decisions: [],
      messages: [
        {
          id: TrimmedNonEmptyString.make("msg-prop-1"),
          roomId: room.id,
          seq: 1,
          kind: "proposal",
          authorBotId: BOT_WHALE.agent.id,
          authorName: BOT_WHALE.agent.name,
          authorSlug: "whale",
          text: "拉取开关年度规划打样",
          workTaskId: taskId,
          proposal: {
            proposalId: TrimmedNonEmptyString.make("prop-ppt-1"),
            kind: "research",
            targetBotId: BOT_WHALE.agent.id,
            targetBotName: TrimmedNonEmptyString.make(BOT_WHALE.agent.name),
            title: TrimmedNonEmptyString.make("拉取开关年度规划打样"),
            task: TrimmedNonEmptyString.make("输出三页对比图与交付清单"),
            projectId: PROJECT_ID,
            status: "pending",
            autoDispatched: false,
            readOnlyFallbackReason: null,
          },
          createdAt: "2026-12-27T01:50:00.000Z",
        },
        {
          id: TrimmedNonEmptyString.make("msg-work-1"),
          roomId: room.id,
          seq: 2,
          kind: "work_card",
          authorBotId: BOT_WHALE.agent.id,
          authorName: BOT_WHALE.agent.name,
          authorSlug: "whale",
          text: "拉取开关年度规划打样",
          workTaskId: taskId,
          workTitle: "拉取开关年度规划打样",
          workThreadId,
          workStatus: "Completed",
          createdAt: "2026-12-27T01:50:00.000Z",
        },
        {
          id: TrimmedNonEmptyString.make("msg-work-row-legacy"),
          roomId: room.id,
          seq: 3,
          kind: "work",
          authorBotId: BOT_PENGUIN.agent.id,
          authorName: BOT_PENGUIN.agent.name,
          authorSlug: "penguin",
          text: "专项复查v3版口号与数字排比套话",
          workId: TrimmedNonEmptyString.make("rwork-1"),
          createdAt: "2026-12-27T01:50:30.000Z",
        },
        {
          id: TrimmedNonEmptyString.make("msg-delivery-1"),
          roomId: room.id,
          seq: 4,
          kind: "bot",
          authorBotId: BOT_PENGUIN.agent.id,
          authorName: BOT_PENGUIN.agent.name,
          authorSlug: "penguin",
          workTaskId: taskId,
          workTitle: "专项复查v3版口号与数字排比套话",
          workThreadId,
          workStatus: "Completed",
          text: [
            "### 一、专项复查核心结论（FAIL）",
            "",
            "- **P02 开篇总纲**：已将排比口号替换为具体平台化复用率指标",
            "- **P18 电气架构**：改为朴素工程拓扑表述",
            "",
            "### 二、逐页核验结论",
            "",
            "共 28 行结构化审查意见直接完整展示，无需点进任何二次弹窗。",
          ].join("\n"),
          createdAt: "2026-12-27T01:51:20.000Z",
        },
      ],
    };
    const rpc = makeMockRpc({
      list: vi.fn(async () => [room]),
      get: vi.fn(async () => detail),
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
      { locale: "zh" },
    );

    await expect.element(screen.getByTestId("bot-room-bot-message")).toBeVisible();
    // Zero card soup: no proposal boxes, no work_cards, no grey work banners, no 任务交付 badge, no 查看过程 button!
    expect(
      screen.container.querySelector('[data-testid="bot-room-proposal-prop-ppt-1"]'),
    ).toBeNull();
    expect(screen.container.querySelector('[data-testid="bot-room-work-card"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid^="bot-room-work-row-"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid="evie-delivery-receipt"]')).toBeNull();
    expect(document.body.textContent).not.toContain("任务交付");
    expect(document.body.textContent).not.toContain("查看过程");
    expect(document.body.textContent).not.toContain("代码/文件变更建议");

    // Full Markdown report renders real headings & lists directly in dialogue without premature collapse.
    const botMsg = screen.getByTestId("bot-room-bot-message").element();
    expect(botMsg.querySelectorAll("h3, h4, h5").length).toBeGreaterThanOrEqual(2);
    expect(botMsg.querySelectorAll("li").length).toBe(2);
    expect(botMsg.textContent).not.toContain("###");
    expect(screen.container.querySelector('[data-testid="bot-room-expand-prose"]')).toBeNull();
  });

  it("places fast-chat shallow-reasoning toggle in Room Details settings (never in composer) and round-trips it cleanly", async () => {
    resetBotRoomsStoreForTests();
    let activeRoom = makeRoomSummary({ fastChat: true });
    const updateSpy = vi.fn(
      async (_env: EnvironmentId, input: { readonly fastChat?: boolean | undefined }) => {
        activeRoom = {
          ...activeRoom,
          ...(input.fastChat !== undefined ? { fastChat: input.fastChat } : {}),
        };
        return activeRoom;
      },
    );
    const rpc = makeMockRpc({
      list: vi.fn(async () => [activeRoom]),
      get: vi.fn(async () => ({ room: activeRoom, messages: [], decisions: [] })),
      update: updateSpy,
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

    await expect.element(screen.getByTestId("bot-room-composer")).toBeVisible();
    // Composer stays clean: fast-chat toggle is NOT rendered before opening Room Details.
    expect(screen.container.querySelector('[data-testid="bot-room-roster-fast-chat"]')).toBeNull();

    // Open Room Details drawer -> fast-chat toggle is visible and checked by default.
    await userEvent.click(screen.getByTestId("bot-room-header-pill"));
    const fastChatToggle = screen.getByTestId("bot-room-roster-fast-chat");
    await expect.element(fastChatToggle).toBeVisible();
    await expect.element(fastChatToggle).toBeChecked();

    // Toggle OFF -> persists fastChat: false
    await userEvent.click(fastChatToggle);
    expect(updateSpy).toHaveBeenCalledWith(ENV_ID, {
      roomId: activeRoom.id,
      fastChat: false,
    });
    await expect.element(fastChatToggle).not.toBeChecked();

    // Reverse path: toggle ON -> persists fastChat: true
    await userEvent.click(fastChatToggle);
    expect(updateSpy).toHaveBeenCalledWith(ENV_ID, {
      roomId: activeRoom.id,
      fastChat: true,
    });
    await expect.element(fastChatToggle).toBeChecked();
  });

  it("keeps composer & Room Details free of task-ticket clutter while offering reversible expand/collapse on ultra-long (>72 line) prose", async () => {
    resetBotRoomsStoreForTests();
    const room = makeRoomSummary({ fastChat: false });
    const ultraLongBotReply = Array.from(
      { length: 80 },
      (_, idx) => `第 ${idx + 1} 页逐页工程核查明细：所有口号化表述均已替换为实测参数与公差口径。`,
    ).join("\n");

    const detail: BotRoomDetail = {
      room,
      decisions: [],
      messages: [
        {
          id: TrimmedNonEmptyString.make("msg-lead-1"),
          roomId: room.id,
          seq: 1,
          kind: "bot",
          authorBotId: BOT_PENGUIN.agent.id,
          authorName: BOT_PENGUIN.agent.name,
          authorSlug: "penguin",
          text: ultraLongBotReply,
          createdAt: "2026-12-28T01:14:55.000Z",
        },
      ],
    };

    const rpc = makeMockRpc({
      list: vi.fn(async () => [room]),
      get: vi.fn(async () => detail),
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
      { locale: "zh" },
    );

    // Composer stays clean: zero jargon toggle pills.
    expect(screen.container.querySelector('[data-testid="bot-room-lead-first-toggle"]')).toBeNull();
    expect(
      screen.container.querySelector('[data-testid="bot-room-auto-continue-toggle"]'),
    ).toBeNull();

    // Ultra-long (>72 line) Bot message folds gracefully with reversible 展开全文 / 收起 toggle.
    const expandBtn = screen.getByTestId("bot-room-expand-prose");
    await expect.element(expandBtn).toBeVisible();
    expect(expandBtn.element().textContent).toContain("展开全文");
    await userEvent.click(expandBtn);
    expect(expandBtn.element().textContent).toContain("收起");
    await userEvent.click(expandBtn);
    expect(expandBtn.element().textContent).toContain("展开全文");

    // Room Details omits retired "本群任务" and "派活前先问我" clutter.
    await userEvent.click(screen.getByTestId("bot-room-header-pill"));
    const roster = screen.getByTestId("bot-room-roster-panel");
    await expect.element(roster).toBeVisible();
    expect(
      screen.container.querySelector('[data-testid="bot-room-roster-require-approval"]'),
    ).toBeNull();
    expect(screen.container.querySelector('[data-testid="bot-room-roster-tasks"]')).toBeNull();
  });

  it("floats a compact max-3 dynamic avatar ensemble with frosted name capsule over full-bleed messages and converges avatar size to Room Details", async () => {
    resetBotRoomsStoreForTests();
    const botFox = makeTestBot("fox", "超级人力·小狐狸", "coral");
    const botOwl = makeTestBot("owl", "鹰眼挑刺·猫头鹰", "purple");
    const fiveBotRoom = makeRoomSummary({
      title: TrimmedNonEmptyString.make("五人攻坚组"),
      leadBotId: BOT_PENGUIN.agent.id,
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
        {
          botId: botFox.agent.id,
          name: TrimmedNonEmptyString.make(botFox.agent.name),
          slug: TrimmedNonEmptyString.make("fox"),
          role: "member",
          enabled: true,
          joinedAt: "2026-12-26T00:00:03.000Z",
        },
        {
          botId: botOwl.agent.id,
          name: TrimmedNonEmptyString.make(botOwl.agent.name),
          slug: TrimmedNonEmptyString.make("owl"),
          role: "member",
          enabled: true,
          joinedAt: "2026-12-26T00:00:04.000Z",
        },
      ],
      runtime: {
        active: true,
        phase: "fanout",
        thinkingBotIds: [botOwl.agent.id],
        queuedBotIds: [BOT_WHALE.agent.id],
        fanoutCompleted: 0,
        fanoutTotal: 2,
        chainTurns: 0,
      },
    });
    const detail: BotRoomDetail = {
      room: fiveBotRoom,
      decisions: [],
      messages: [
        {
          id: TrimmedNonEmptyString.make("msg-five-1"),
          roomId: fiveBotRoom.id,
          seq: 1,
          kind: "bot",
          authorBotId: BOT_PENGUIN.agent.id,
          authorName: BOT_PENGUIN.agent.name,
          authorSlug: "penguin",
          text: "这是群聊正文，可以流畅延伸至悬浮头像与磨砂胶囊下方。",
          createdAt: "2026-12-28T03:00:00.000Z",
        },
      ],
    };
    const rpc = makeMockRpc({
      list: vi.fn(async () => [fiveBotRoom]),
      get: vi.fn(async () => detail),
    });

    await using screen = await render(
      <div className="flex h-[520px] w-[760px] flex-col bg-background">
        <BotRoomsWorkspace
          primaryEnvId={ENV_ID}
          activeComputerName="Mac mini"
          computers={[]}
          bots={[BOT_PENGUIN, BOT_PANDA, BOT_WHALE, botFox, botOwl]}
          projects={[{ id: PROJECT_ID, title: "Evie" }]}
          threads={[]}
          rpc={rpc}
          onSelectEnvironment={() => {}}
        />
      </div>,
    );

    const floatingStage = screen.getByTestId("bot-room-floating-stage");
    await expect.element(floatingStage).toBeVisible();
    // Active group chat eliminates the separated 52px bordered WorkspacePageHeader.
    expect(screen.container.querySelector("header")).toBeNull();
    // Strictly caps visible floating avatars at 3 even in a 5-Bot room and spotlights the active speaker.
    expect(floatingStage.element().getAttribute("data-bot-room-stage-visible-count")).toBe("3");
    expect(floatingStage.element().getAttribute("data-bot-room-stage-hero")).toBe(botOwl.agent.id);
    expect(floatingStage.element().querySelectorAll("[data-bot-room-stage-avatar]").length).toBe(3);
    // No opaque background-tinted radial mist halo behind floating avatars (prevents dark rings over light content).
    expect(floatingStage.element().querySelector("[data-bot-stage-ambient-mist]")).toBeNull();

    // Frosted room name capsule carries room title, member count, live dot, and interactive chevron.
    const capsule = screen.getByTestId("bot-room-header-pill");
    await expect.element(capsule).toBeVisible();
    expect(capsule.element().getAttribute("data-frosted-capsule")).toBe("true");
    expect(capsule.element().textContent).toContain("五人攻坚组");
    expect(capsule.element().textContent).toContain("5");
    await expect.element(screen.getByTestId("bot-room-capsule-chevron")).toBeVisible();
    await expect.element(screen.getByTestId("bot-room-stage-status-dot")).toBeVisible();

    // Message stream starts at the very top of the room canvas (zero titlebar compression).
    const streamRect = screen
      .getByTestId("bot-room-message-stream")
      .element()
      .getBoundingClientRect();
    const stageRect = floatingStage.element().getBoundingClientRect();
    expect(Math.abs(streamRect.top - stageRect.top)).toBeLessThanOrEqual(2);

    // Clicking the frosted capsule opens Room Details where S/M/L avatar sizing lives cleanly.
    await userEvent.click(capsule);
    await expect.element(screen.getByTestId("bot-room-roster-avatar-size")).toBeVisible();
    await userEvent.click(screen.getByTestId("bot-stage-size-l"));
    expect(floatingStage.element().getAttribute("data-bot-stage-size-preset")).toBe("l");
    await userEvent.click(screen.getByTestId("bot-stage-size-m"));
    expect(floatingStage.element().getAttribute("data-bot-stage-size-preset")).toBe("m");
  });

  it("opens directly into the floating group stage without flashing the legacy header or empty roundtable while room detail hydrates", async () => {
    resetBotRoomsStoreForTests();
    const room = makeRoomSummary({
      id: BotRoomId.make("room-zero-flash"),
      title: TrimmedNonEmptyString.make("零闪烁交付组"),
    });
    replaceBotRoomsInStore(ENV_ID, [room]);

    const pendingDetail = Promise.withResolvers<BotRoomDetail>();
    const rpc = makeMockRpc({
      list: vi.fn(async () => [room]),
      get: vi.fn(() => pendingDetail.promise),
    });

    await using screen = await render(
      <div className="flex h-[520px] w-[760px] flex-col bg-background">
        <BotRoomsWorkspace
          primaryEnvId={ENV_ID}
          activeComputerName="Mac mini"
          computers={[]}
          bots={[BOT_PENGUIN, BOT_PANDA, BOT_WHALE]}
          projects={[{ id: PROJECT_ID, title: "Evie" }]}
          threads={[]}
          requestedRoomId={room.id}
          rpc={rpc}
          onSelectEnvironment={() => {}}
        />
      </div>,
    );

    // On frame 0 while rpc.get is still in-flight: zero legacy WorkspacePageHeader, floating stage already visible, zero empty-roundtable flash.
    expect(screen.container.querySelector("header")).toBeNull();
    await expect.element(screen.getByTestId("bot-room-floating-stage")).toBeVisible();
    expect(screen.getByTestId("bot-room-header-pill").element().textContent).toContain(
      "零闪烁交付组",
    );
    expect(screen.container.querySelector('[data-testid="bot-room-roundtable-stage"]')).toBeNull();

    // Once detail hydrates, real messages appear seamlessly inside the same full-bleed canvas.
    pendingDetail.resolve({
      room,
      decisions: [],
      messages: [
        {
          id: TrimmedNonEmptyString.make("msg-hydrated-1"),
          roomId: room.id,
          seq: 1,
          kind: "bot",
          authorBotId: BOT_PENGUIN.agent.id,
          authorName: BOT_PENGUIN.agent.name,
          authorSlug: "penguin",
          text: "历史消息已无缝接续呈现。",
          createdAt: "2026-12-28T04:00:00.000Z",
        },
      ],
    });
    await expect.element(screen.getByText("历史消息已无缝接续呈现。")).toBeVisible();
    expect(screen.container.querySelector("header")).toBeNull();
  });

  it("supports pasting images directly into group chat (composer & unfocused canvas), removing staged thumbnails, previewing in lightbox, sending image-only messages, and dragging images onto the room", async () => {
    resetBotRoomsStoreForTests();
    const room = makeRoomSummary({
      id: BotRoomId.make("room-paste-img"),
      title: TrimmedNonEmptyString.make("视觉评审群"),
    });
    replaceBotRoomsInStore(ENV_ID, [room]);

    const pngBytes = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      ),
      (c) => c.charCodeAt(0),
    );
    const makePngFile = (name: string) => new File([pngBytes], name, { type: "image/png" });

    let currentDetail: BotRoomDetail = { room, messages: [], decisions: [] };
    const sendMessage = vi.fn<BotRoomsRpcClient["sendMessage"]>(async (_envId, input) => {
      const persistedAttachments = (input.attachments ?? []).map((att, idx) => ({
        type: "image" as const,
        id: ChatAttachmentId.make(`room-paste-img-00000000-0000-4000-8000-00000000000${idx + 1}`),
        name: att.name,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
      }));
      currentDetail = {
        ...currentDetail,
        messages: [
          ...currentDetail.messages,
          {
            id: TrimmedNonEmptyString.make(`msg-${currentDetail.messages.length + 1}`),
            roomId: room.id,
            seq: currentDetail.messages.length + 1,
            kind: "human",
            authorBotId: null,
            authorName: "Owner",
            authorSlug: null,
            text: input.text,
            ...(persistedAttachments.length > 0 ? { attachments: persistedAttachments } : {}),
            createdAt: "2026-12-28T05:00:00.000Z",
          },
        ],
      };
      return currentDetail;
    });

    const rpc = makeMockRpc({
      list: vi.fn(async () => [room]),
      get: vi.fn(async () => currentDetail),
      sendMessage,
    });

    await using screen = await render(
      <div className="flex h-[560px] w-[780px] flex-col bg-background">
        <BotRoomsWorkspace
          primaryEnvId={ENV_ID}
          activeComputerName="Mac mini"
          computers={[]}
          bots={[BOT_PENGUIN, BOT_PANDA]}
          projects={[{ id: PROJECT_ID, title: "Evie" }]}
          threads={[]}
          requestedRoomId={room.id}
          rpc={rpc}
          onSelectEnvironment={() => {}}
        />
      </div>,
    );

    const composer = screen.getByTestId("bot-room-composer");
    await expect.element(composer).toBeVisible();
    const sendBtn = screen.getByTestId("bot-room-send-btn");
    expect(sendBtn.element()).toBeDisabled();

    // 1. Direct paste into composer stages a thumbnail and enables Send even without text.
    const paste1 = new DataTransfer();
    paste1.items.add(makePngFile("clipboard-shot.png"));
    await act(async () => {
      composer
        .element()
        .dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: paste1, bubbles: true, cancelable: true }),
        );
    });

    const strip = screen.getByTestId("bot-room-composer-images");
    await expect.element(strip).toBeVisible();
    await expect.element(sendBtn).toBeEnabled();

    // Clicking the staged thumbnail opens the lightbox; Escape/close exits cleanly.
    const previewBtn = strip.element().querySelector("button[aria-label*='clipboard-shot.png']");
    expect(previewBtn).not.toBeNull();
    await userEvent.click(previewBtn!);
    await expect.element(screen.getByTestId("bot-room-image-lightbox")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByTestId("bot-room-image-lightbox")).not.toBeInTheDocument();

    // Removing the staged image disables Send again (reverse state).
    const removeBtn = strip
      .element()
      .querySelector("[data-testid^='bot-room-draft-image-remove-']");
    expect(removeBtn).not.toBeNull();
    await userEvent.click(removeBtn!);
    await expect.element(screen.getByTestId("bot-room-composer-images")).not.toBeInTheDocument();
    expect(sendBtn.element()).toBeDisabled();

    // 2. Unfocused window-level paste still captures the screenshot and sends image-only cleanly.
    (composer.element() as HTMLElement).blur();
    const paste2 = new DataTransfer();
    paste2.items.add(makePngFile("window-paste.png"));
    await act(async () => {
      window.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: paste2, bubbles: true, cancelable: true }),
      );
    });
    await expect.element(screen.getByTestId("bot-room-composer-images")).toBeVisible();
    await expect.element(sendBtn).toBeEnabled();
    await userEvent.click(sendBtn);

    // Sent image immediately appears inside the human message bubble with zero flicker after FileReader finishes.
    const sentImages = screen.getByTestId("bot-room-human-images");
    await expect.element(sentImages).toBeVisible();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const firstCallInput = sendMessage.mock.calls[0]?.[1];
    expect(firstCallInput?.text).toBe("");
    expect(firstCallInput?.attachments).toHaveLength(1);
    const firstAttachment = firstCallInput?.attachments?.[0];
    expect(firstAttachment).toMatchObject({
      type: "image",
      name: "window-paste.png",
      mimeType: "image/png",
    });
    expect(firstAttachment && "dataUrl" in firstAttachment ? firstAttachment.dataUrl : "").toMatch(
      /^data:image\/png;base64,/,
    );

    const renderedImg = sentImages.element().querySelector("img");
    expect(renderedImg?.getAttribute("src")).toMatch(/^blob:/);

    // Clicking the sent human bubble image opens the lightbox too.
    const sentPreviewBtn = sentImages.element().querySelector("button");
    expect(sentPreviewBtn).not.toBeNull();
    await userEvent.click(sentPreviewBtn!);
    await expect.element(screen.getByTestId("bot-room-image-lightbox")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByTestId("bot-room-image-lightbox")).not.toBeInTheDocument();

    // 3. Dropping an image onto the room canvas also stages it cleanly.
    const dropData = new DataTransfer();
    dropData.items.add(makePngFile("dropped-shot.png"));
    const stream = screen.getByTestId("bot-room-message-stream");
    await act(async () => {
      stream
        .element()
        .dispatchEvent(
          new DragEvent("drop", { dataTransfer: dropData, bubbles: true, cancelable: true }),
        );
    });
    await expect.element(screen.getByTestId("bot-room-composer-images")).toBeVisible();
  });

  it("aligns group chat composer with 1:1 Bot chat: single paperclip button, direct Finder file paste attaches file chip instead of filename text, and drag-drop supports non-image files", async () => {
    resetBotRoomsStoreForTests();
    const room = makeRoomSummary({
      id: BotRoomId.make("room-paste-file"),
      title: TrimmedNonEmptyString.make("文档协作群"),
    });
    replaceBotRoomsInStore(ENV_ID, [room]);

    let uploadSeq = 0;
    const uploadFile = vi.fn(async () => {
      uploadSeq += 1;
      return {
        ok: true as const,
        attachmentId: ChatAttachmentId.make(
          `pending-22222222-2222-4222-8222-22222222220${uploadSeq}-md`,
        ),
      };
    });

    let currentDetail: BotRoomDetail = { room, messages: [], decisions: [] };
    const sendMessage = vi.fn<BotRoomsRpcClient["sendMessage"]>(async (_envId, input) => {
      const persistedAttachments = (input.attachments ?? []).map((att, idx) =>
        att.type === "file"
          ? {
              type: "file" as const,
              id: ChatAttachmentId.make(
                `room-paste-file-00000000-0000-4000-8000-00000000000${idx + 1}-md`,
              ),
              name: att.name,
              mimeType: att.mimeType,
              sizeBytes: att.sizeBytes,
            }
          : {
              type: "image" as const,
              id: ChatAttachmentId.make(
                `room-paste-file-00000000-0000-4000-8000-00000000000${idx + 1}`,
              ),
              name: att.name,
              mimeType: att.mimeType,
              sizeBytes: att.sizeBytes,
            },
      );
      currentDetail = {
        ...currentDetail,
        messages: [
          ...currentDetail.messages,
          {
            id: TrimmedNonEmptyString.make(`msg-file-${currentDetail.messages.length + 1}`),
            roomId: room.id,
            seq: currentDetail.messages.length + 1,
            kind: "human",
            authorBotId: null,
            authorName: "Owner",
            authorSlug: null,
            text: input.text,
            ...(persistedAttachments.length > 0 ? { attachments: persistedAttachments } : {}),
            createdAt: "2026-12-28T06:00:00.000Z",
          },
        ],
      };
      return currentDetail;
    });

    const rpc = makeMockRpc({
      list: vi.fn(async () => [room]),
      get: vi.fn(async () => currentDetail),
      sendMessage,
    });

    await using screen = await render(
      <div className="flex h-[560px] w-[780px] flex-col bg-background">
        <BotRoomsWorkspace
          primaryEnvId={ENV_ID}
          activeComputerName="Mac mini"
          computers={[]}
          bots={[BOT_PENGUIN, BOT_PANDA]}
          projects={[{ id: PROJECT_ID, title: "Evie" }]}
          threads={[]}
          requestedRoomId={room.id}
          rpc={rpc}
          uploadFile={uploadFile}
          onSelectEnvironment={() => {}}
        />
      </div>,
    );

    const composer = screen.getByTestId("bot-room-composer");
    await expect.element(composer).toBeVisible();

    // 1. Single unified paperclip button — NO duplicate separate image picker button!
    await expect.element(screen.getByTestId("bot-room-context-trigger")).toBeVisible();
    expect(screen.container.querySelector('[data-testid="bot-room-image-picker-btn"]')).toBeNull();
    const fileInput = screen.container.querySelector<HTMLInputElement>(
      '[data-testid="bot-room-file-input"]',
    );
    expect(fileInput).not.toBeNull();
    expect(fileInput?.getAttribute("accept")).toBeNull();

    // Clicking the unified paperclip exposes the Files/Images picker right at the top.
    await userEvent.click(screen.getByTestId("bot-room-context-trigger"));
    await expect.element(screen.getByTestId("bot-room-pick-files-action")).toBeVisible();
    await userEvent.keyboard("{Escape}");

    // 2. Pasting a Finder-copied file (file + bare filename text/plain) prevents filename text
    //    paste and stages a real file attachment chip.
    const docFile = new File(["# 设计方案\n群聊和单聊附件对齐"], "设计方案.md", {
      type: "text/markdown",
    });
    const pasteFileData = new DataTransfer();
    pasteFileData.items.add(docFile);
    pasteFileData.setData("text/plain", "设计方案.md");
    const pasteEvent = new ClipboardEvent("paste", {
      clipboardData: pasteFileData,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      composer.element().dispatchEvent(pasteEvent);
    });
    expect(pasteEvent.defaultPrevented).toBe(true);
    expect((composer.element() as HTMLTextAreaElement).value).toBe("");

    const filesStrip = screen.getByTestId("bot-room-composer-files");
    await expect.element(filesStrip).toBeVisible();
    await expect.element(screen.getByText("设计方案.md")).toBeVisible();
    expect(uploadFile).toHaveBeenCalledTimes(1);

    const sendBtn = screen.getByTestId("bot-room-send-btn");
    await expect.element(sendBtn).toBeEnabled();
    await userEvent.click(sendBtn);

    expect(sendMessage).toHaveBeenCalledTimes(1);
    const sentInput = sendMessage.mock.calls[0]?.[1];
    expect(sentInput?.text).toBe("");
    expect(sentInput?.attachments).toHaveLength(1);
    expect(sentInput?.attachments?.[0]).toMatchObject({
      type: "file",
      name: "设计方案.md",
      mimeType: "text/markdown",
    });
    await expect.element(screen.getByTestId("bot-room-human-files")).toBeVisible();

    // 3. Drag-and-dropping a non-image file onto the room canvas also stages a real file chip.
    const pdfFile = new File(["%PDF-1.4 demo"], "需求文档.pdf", { type: "application/pdf" });
    const dropFileData = new DataTransfer();
    dropFileData.items.add(pdfFile);
    await act(async () => {
      screen
        .getByTestId("bot-room-message-stream")
        .element()
        .dispatchEvent(
          new DragEvent("drop", { dataTransfer: dropFileData, bubbles: true, cancelable: true }),
        );
    });
    await expect.element(screen.getByTestId("bot-room-composer-files")).toBeVisible();
    await expect.element(screen.getByText("需求文档.pdf")).toBeVisible();
  });

  it("wires the Group Chat composer into Evie Composer Atmosphere, concentric theme shell, and live working glow", async () => {
    resetBotRoomsStoreForTests();
    const activeRoom = makeRoomSummary({
      runtime: {
        active: true,
        phase: "fanout",
        thinkingBotIds: [BOT_PENGUIN.agent.id],
        queuedBotIds: [],
        fanoutCompleted: 0,
        fanoutTotal: 1,
        chainTurns: 0,
      },
    });
    const detail: BotRoomDetail = { room: activeRoom, messages: [], decisions: [] };
    const rpc = makeMockRpc({
      list: vi.fn(async () => [activeRoom]),
      get: vi.fn(async () => detail),
    });

    const html = document.documentElement;
    const prevWeft = html.getAttribute("data-weft");
    const prevThemeId = html.getAttribute("data-theme-id");
    html.setAttribute("data-weft", "");
    html.setAttribute("data-theme-id", "evie");

    try {
      await using screen = await render(
        <div className="flex h-[560px] w-[780px] flex-col bg-background">
          <BotRoomsWorkspace
            primaryEnvId={ENV_ID}
            activeComputerName="Mac mini"
            computers={[]}
            bots={[BOT_PENGUIN, BOT_PANDA]}
            projects={[{ id: PROJECT_ID, title: "Evie" }]}
            threads={[]}
            requestedRoomId={activeRoom.id}
            rpc={rpc}
            onSelectEnvironment={() => {}}
          />
        </div>,
      );

      await expect.element(screen.getByTestId("bot-room-composer")).toBeVisible();

      // Conversation area & full shared composer theme contract are present.
      expect(screen.container.querySelector('[data-workspace-area="conversation"]')).not.toBeNull();
      expect(screen.container.querySelector('[data-slot="composer-shell"]')).not.toBeNull();
      expect(screen.container.querySelector('[data-slot="composer-host"]')).not.toBeNull();
      expect(screen.container.querySelector('form[data-chat-composer-form="true"]')).not.toBeNull();
      expect(screen.container.querySelector('[data-chat-composer-footer="true"]')).not.toBeNull();

      const mainSurface = screen.container.querySelector<HTMLElement>(
        '[data-chat-composer-main-surface="true"]',
      );
      expect(mainSurface).not.toBeNull();
      expect(mainSurface?.dataset.chatComposerRunning).toBe("true");
      expect(getComputedStyle(mainSurface!).borderTopLeftRadius).toBe("22px");

      const sendBtn = screen.getByTestId("bot-room-send-btn").element() as HTMLButtonElement;
      expect(sendBtn.type).toBe("submit");
      expect(sendBtn.dataset.composerAction).toBe("steer");

      // Composer Atmosphere mounts all 4 optical planes & activates working glow on the room composer under Evie theme.
      const stopAtmosphere = startComposerAtmosphere(screen.container);
      try {
        await vi.waitFor(() => {
          expect(mainSurface!.querySelector(".weft-atmo-sky-canvas")).not.toBeNull();
          expect(mainSurface!.querySelector(".weft-atmo-glass-canvas")).not.toBeNull();
          expect(mainSurface!.querySelector(".weft-atmo-glass-mid-canvas")).not.toBeNull();
          expect(mainSurface!.querySelector(".weft-atmo-inner-canvas")).not.toBeNull();
          expect(mainSurface!.dataset.weftGlowState).toBe("working");
        });

        // Stock T3 Code theme keeps the room composer single-layer (16px) and silent.
        html.removeAttribute("data-theme-id");
        await vi.waitFor(() => {
          expect(mainSurface!.dataset.weftGlowState).toBe("idle");
        });
      } finally {
        stopAtmosphere();
      }
    } finally {
      if (prevWeft === null) html.removeAttribute("data-weft");
      else html.setAttribute("data-weft", prevWeft);
      if (prevThemeId === null) html.removeAttribute("data-theme-id");
      else html.setAttribute("data-theme-id", prevThemeId);
    }
  });

  it("enforces strict Raycast-aligned 13px/11.5px typography, native Switch controls, and UUID-free member subtitles in Room Details", async () => {
    resetBotRoomsStoreForTests();
    const uuidRoom = makeRoomSummary({
      members: [
        {
          botId: BOT_WHALE.agent.id,
          name: TrimmedNonEmptyString.make(BOT_WHALE.agent.name),
          slug: TrimmedNonEmptyString.make("whale"),
          role: "lead",
          enabled: true,
          joinedAt: "2026-12-28T00:00:00.000Z",
        },
        {
          botId: BOT_PENGUIN.agent.id,
          name: TrimmedNonEmptyString.make(BOT_PENGUIN.agent.name),
          slug: TrimmedNonEmptyString.make("61ff1daf-6be9-43ce-a14b-1234567890ab"),
          role: "member",
          enabled: true,
          joinedAt: "2026-12-28T00:00:01.000Z",
        },
      ],
      leadBotId: BOT_WHALE.agent.id,
    });
    const detail: BotRoomDetail = { room: uuidRoom, messages: [], decisions: [] };
    const rpc = makeMockRpc({
      list: vi.fn(async () => [uuidRoom]),
      get: vi.fn(async () => detail),
    });

    await using screen = await render(
      <div className="flex h-[760px] w-[1080px] flex-col bg-background">
        <BotRoomsWorkspace
          primaryEnvId={ENV_ID}
          activeComputerName="Mac mini"
          computers={[]}
          bots={[BOT_WHALE, BOT_PENGUIN]}
          projects={[{ id: PROJECT_ID, title: "Evie" }]}
          threads={[]}
          requestedRoomId={uuidRoom.id}
          rpc={rpc}
          onSelectEnvironment={() => {}}
        />
      </div>,
      { locale: "zh" },
    );

    await userEvent.click(screen.getByTestId("bot-room-header-pill"));
    const drawer = screen.getByTestId("bot-room-roster-panel").element() as HTMLElement;

    // 1. Native Switch control instead of raw browser checkbox (only fastChat remains; retired task-approval switch is gone).
    expect(drawer.querySelectorAll('[data-slot="switch"]').length).toBe(1);
    expect(drawer.querySelector('[data-testid="bot-room-roster-require-approval"]')).toBeNull();
    expect(
      drawer.querySelector('[data-testid="bot-room-roster-fast-chat"]')?.getAttribute("role"),
    ).toBe("switch");

    // 2. Unified 13px primary font size across inputs, member names, and action rows (no 14px/16px blowout).
    const titleInput = screen.getByTestId("bot-room-roster-title-input").element() as HTMLElement;
    const descInput = screen.getByTestId("bot-room-roster-desc-input").element() as HTMLElement;
    const pinBtn = screen.getByTestId("bot-room-roster-pin-toggle").element() as HTMLElement;
    expect(getComputedStyle(titleInput).fontSize).toBe("13px");
    expect(getComputedStyle(descInput).fontSize).toBe("13px");
    expect(getComputedStyle(pinBtn).fontSize).toBe("13px");

    // 3. Raw UUID slugs never leak into member rows or the @ mention dropdown.
    expect(drawer.textContent).not.toContain("61ff1daf-6be9");
    expect(drawer.textContent).toContain("群成员");

    await userEvent.type(screen.getByTestId("bot-room-composer"), "@");
    const mentionMenu = screen.getByTestId("bot-room-mention-menu").element() as HTMLElement;
    expect(mentionMenu.textContent).not.toContain("61ff1daf-6be9");
  });

  it("centers grok and mixed-engine sub-avatars inside 26x26 2x2 BotRoomSidebarTile without baseline drop or clipping", async () => {
    const matrixCloudBot: Bot = {
      ...makeTestBot("tile-matrix-cloud", "云朵", "black"),
      appearance: {
        shape: "circle",
        color: "black",
        accessory: "none",
        avatarEngine: "bloub-matrix",
        avatarIcon: "cloud",
        avatarColor: "#232734",
      },
    };
    const stickerDropletBot: Bot = {
      ...makeTestBot("tile-sticker-droplet", "水滴", "blue"),
      appearance: {
        shape: "circle",
        color: "blue",
        accessory: "none",
        avatarEngine: "bloub-sticker",
        avatarIcon: "droplet",
        avatarColor: "#4A86E8",
      },
    };
    const grokSlateBot: Bot = {
      ...makeTestBot("tile-grok-slate", "极简三弟", "gray"),
      appearance: {
        shape: "circle",
        color: "gray",
        accessory: "none",
        avatarEngine: "grok",
        avatarIcon: "cloud",
        avatarColor: "#4E5563",
      },
    };
    const matrixSparkBot: Bot = {
      ...makeTestBot("tile-matrix-spark", "星芒", "black"),
      appearance: {
        shape: "circle",
        color: "black",
        accessory: "none",
        avatarEngine: "bloub-matrix",
        avatarIcon: "spark",
        avatarColor: "#232734",
      },
    };
    const openBotFluffyBot: Bot = {
      ...makeTestBot("tile-openbot-cat", "小猫", "coral"),
      appearance: {
        shape: "circle",
        color: "coral",
        accessory: "none",
        avatarEngine: "openbot-fluffy",
        avatarIcon: "cat",
        avatarColor: "#D97757",
      },
    };

    const fourMemberBots = [matrixCloudBot, stickerDropletBot, grokSlateBot, matrixSparkBot];
    const fourMemberRoom = makeRoomSummary({
      id: BotRoomId.make("room-4-mixed"),
      title: TrimmedNonEmptyString.make("文档交付组"),
      members: fourMemberBots.map((bot, idx) => ({
        botId: bot.agent.id,
        name: TrimmedNonEmptyString.make(bot.agent.name),
        slug: TrimmedNonEmptyString.make(`member-${idx}`),
        role: idx === 0 ? "lead" : "member",
        enabled: true,
        joinedAt: `2026-12-28T00:00:0${idx}.000Z`,
      })),
    });

    const openBotMixBots = [openBotFluffyBot, grokSlateBot, matrixCloudBot, stickerDropletBot];
    const openBotMixRoom = makeRoomSummary({
      id: BotRoomId.make("room-4-openbot"),
      title: TrimmedNonEmptyString.make("毛绒混合组"),
      members: openBotMixBots.map((bot, idx) => ({
        botId: bot.agent.id,
        name: TrimmedNonEmptyString.make(bot.agent.name),
        slug: TrimmedNonEmptyString.make(`ob-member-${idx}`),
        role: idx === 0 ? "lead" : "member",
        enabled: true,
        joinedAt: `2026-12-28T00:00:0${idx}.000Z`,
      })),
    });

    const botById = new Map<string, Bot>(
      [...fourMemberBots, openBotFluffyBot].map((bot) => [bot.agent.id as string, bot]),
    );

    await using screen = await render(
      <div style={{ width: 248, fontSize: 16, lineHeight: 1.5 }}>
        <TooltipProvider>
          <ul className="m-0 list-none p-0">
            <SidebarBotRoomRow
              environmentId={ENV_ID}
              room={fourMemberRoom}
              botById={botById}
              active
              onOpen={() => {}}
              onCreateRoom={() => {}}
              onTogglePause={() => {}}
              onArchive={() => {}}
            />
            <SidebarBotRoomRow
              environmentId={ENV_ID}
              room={openBotMixRoom}
              botById={botById}
              active={false}
              onOpen={() => {}}
              onCreateRoom={() => {}}
              onTogglePause={() => {}}
              onArchive={() => {}}
            />
          </ul>
        </TooltipProvider>
      </div>,
      { locale: "zh" },
    );

    const tiles = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-testid="bot-room-sidebar-tile"]'),
    );
    expect(tiles).toHaveLength(2);

    for (const tile of tiles) {
      const tileRect = tile.getBoundingClientRect();
      expect(Math.round(tileRect.width)).toBe(26);
      expect(Math.round(tileRect.height)).toBe(26);
      const tileCenterX = tileRect.left + tileRect.width / 2;
      const tileCenterY = tileRect.top + tileRect.height / 2;

      const avatars = Array.from(tile.querySelectorAll<HTMLElement>("[data-evie-bot-avatar]"));
      expect(avatars).toHaveLength(4);

      const expectedQuadrants = [
        { right: false, bottom: false },
        { right: true, bottom: false },
        { right: false, bottom: true },
        { right: true, bottom: true },
      ] as const;

      for (let i = 0; i < avatars.length; i++) {
        const avatar = avatars[i]!;
        const avatarRect = avatar.getBoundingClientRect();
        expect(Math.round(avatarRect.width)).toBe(11);
        expect(Math.round(avatarRect.height)).toBe(11);

        // Verify the rendered visual inside the underlay/live-host never drops onto an inline baseline.
        const visual =
          avatar.querySelector<Element>('[data-evie-static-underlay="true"] svg') ??
          avatar.querySelector<Element>('[data-evie-static-underlay="true"] img') ??
          avatar.querySelector<Element>("canvas, svg");
        expect(visual).not.toBeNull();
        const visualRect = visual!.getBoundingClientRect();

        expect(Math.abs(visualRect.top - avatarRect.top)).toBeLessThanOrEqual(1.5);
        expect(Math.abs(visualRect.bottom - avatarRect.bottom)).toBeLessThanOrEqual(1.5);
        expect(Math.abs(visualRect.left - avatarRect.left)).toBeLessThanOrEqual(1.5);
        expect(Math.abs(visualRect.right - avatarRect.right)).toBeLessThanOrEqual(1.5);

        expect(visualRect.top).toBeGreaterThanOrEqual(tileRect.top + 0.5);
        expect(visualRect.bottom).toBeLessThanOrEqual(tileRect.bottom - 0.5);
        expect(visualRect.left).toBeGreaterThanOrEqual(tileRect.left + 0.5);
        expect(visualRect.right).toBeLessThanOrEqual(tileRect.right - 0.5);

        const visualCenterX = visualRect.left + visualRect.width / 2;
        const visualCenterY = visualRect.top + visualRect.height / 2;
        if (expectedQuadrants[i]!.right) {
          expect(visualCenterX).toBeGreaterThan(tileCenterX);
        } else {
          expect(visualCenterX).toBeLessThan(tileCenterX);
        }
        if (expectedQuadrants[i]!.bottom) {
          expect(visualCenterY).toBeGreaterThan(tileCenterY);
        } else {
          expect(visualCenterY).toBeLessThan(tileCenterY);
        }
      }
    }
  });
});
