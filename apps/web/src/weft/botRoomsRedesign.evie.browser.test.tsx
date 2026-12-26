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
import { render } from "../../test/render";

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
  it("hides all USD budget UI, silently clears legacy room budgetUsd, and renders the interactive Roundtable Stage", async () => {
    const legacyRoom = makeRoomSummary({ budgetUsd: 1, spentUsd: 0.12 });
    const clearedRoom = makeRoomSummary({ budgetUsd: null, spentUsd: 0.12 });
    const updateSpy = vi.fn(async () => clearedRoom);

    const rpc = makeMockRpc({
      list: vi.fn(async () => [legacyRoom]),
      get: vi.fn(async () => ({ room: legacyRoom, messages: [], decisions: [] })),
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

    await expect.element(screen.getByTestId("bot-room-roundtable-stage")).toBeVisible();
    // No USD budget text anywhere in the rendered page
    expect(document.body.textContent).not.toContain("$1.00");
    expect(document.body.textContent).not.toContain("$0.120");
    expect(updateSpy).toHaveBeenCalledWith(ENV_ID, { roomId: legacyRoom.id, budgetUsd: null });

    // Clicking a Bot on the roundtable stage inserts @BotName into the composer
    await userEvent.click(screen.getByTestId(`bot-room-stage-member-${BOT_PENGUIN.agent.id}`));
    await expect.element(screen.getByTestId("bot-room-composer")).toHaveValue("@材料把关·小企鹅 ");

    // Clicking a starter prompt populates the composer
    await userEvent.click(screen.getByTestId("bot-room-starter-parallel-review"));
    const composerEl = screen.getByTestId("bot-room-composer").element() as HTMLTextAreaElement;
    expect(composerEl.value.length).toBeGreaterThan(15);

    // Opening Create Studio also has zero USD budget field
    await userEvent.click(screen.getByTestId("bot-rooms-create-btn"));
    await expect.element(screen.getByTestId("bot-room-create-studio")).toBeVisible();
    expect(document.body.textContent).not.toContain("USD");
    expect(document.body.textContent).not.toContain("预算上限");
  });

  it("supports inline @ mention autocomplete, Reply-to-Bot targeting, live thinking bubbles, and member roster add/remove", async () => {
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

    // Live thinking ghost bubble & queued strip render inside the transcript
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

    // Opening the Room Details drawer exposes live Add Member & Remove Member controls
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
});
