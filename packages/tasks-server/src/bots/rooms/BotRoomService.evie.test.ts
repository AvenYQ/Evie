import { expect, it, describe } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId, type ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, TaskError, TaskId, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import {
  attachmentRelativePath,
  ProviderRegistry,
  ServerConfig,
} from "../../../../../apps/server/src/extensionApi.ts";
import { BotService } from "../BotService.ts";
import {
  BotVoiceService,
  type BotVoiceSpeakInput,
  type BotVoiceSpeakResult,
} from "../BotVoiceService.ts";
import { makeBotWorkspaceHarness } from "../BotWorkspaceService.testkit.ts";
import {
  buildBotRoomSystemPrompt,
  buildDefaultRoomTitle,
  formatRoomSinceOwner,
  parseBotRoomReply,
  projectBotRoomHistory,
} from "./BotPerspective.ts";
import {
  extractMentionedBots,
  mentionsAllBots,
  resolveProposalTargetCandidate,
  type MentionCandidate,
} from "./BotRoomMentions.ts";
import { findRepeatedPeerMessageId, roomRestates } from "./BotRoomRestatement.ts";
import {
  BotRoomService,
  BotRoomServiceLive,
  buildCompactStageHandoffDigest,
  buildRoomTaskDescription,
  detectRoomAutonomousIntent,
} from "./BotRoomService.ts";
import { TaskAgentService, type RoomTaskObserver } from "../../agents/TaskAgentService.ts";
import { TaskRepository } from "../../persistence/TaskRepository.ts";

function mentionTeam(): MentionCandidate[] {
  return [
    { id: "alma", slug: "alma", name: "Alma", enabled: true },
    { id: "chisel", slug: "chisel", name: "鏨子 ⚒️", enabled: true },
    { id: "architect", slug: "architect", name: "磐石 🪨", enabled: true },
    { id: "architect-2", slug: "architect-2", name: "磐石二号", enabled: true },
    { id: "pro", slug: "pro", name: "Alma Pro", enabled: true },
    { id: "stone", slug: "stone", name: "石", enabled: true },
    { id: "off", slug: "off", name: "鏨子助手", enabled: false },
  ];
}

describe("BotRoomMentions (ported from Alma mentions_test.go)", () => {
  it("handles CJK without spaces, emoji stripping, variation selectors, full-width @, longest match, and exclusions", () => {
    const team = mentionTeam();
    const cases: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
      ["@磐石 🪨 看下", ["architect"]],
      ["@磐石 看下", ["architect"]],
      ["@磐石🪨 看下", ["architect"]],
      ["@鏨子 ⚒️ 看下", ["chisel"]],
      ["@鏨子 ⚒ 看下", ["chisel"]],
      ["@磐石你看下", ["architect"]],
      ["请@磐石看一下", ["architect"]],
      ["让@鏨子和@磐石一起看", ["chisel", "architect"]],
      ["@architect帮我看下", ["architect"]],
      ["麻烦@architect 看下", ["architect"]],
      ["＠磐石 看下", ["architect"]],
      ["@磐石；@鏨子…", ["architect", "chisel"]],
      ["**@磐石**", ["architect"]],
      ["@磐石二号 看下", ["architect-2"]],
      ["@architect-2 look", ["architect-2"]],
      ["@Alma Pro look", ["pro"]],
      ["@alma look", ["alma"]],
      ["@鏨子助手 看下", []],
      ["@石 看下", ["stone"]],
      ["@石头剪刀布", []],
      ["mail me@alma.dev", []],
      ["npm i @alma/sdk", []],
      ["https://x.com/@alma", []],
      ["@almanac", []],
      ["@alma_x @alma-x @alma@host", []],
      ["磐石 看下", []],
    ];

    for (const [text, want] of cases) {
      const got = extractMentionedBots(text, team, { maxCount: team.length }).map((b) => b.id);
      expect(got, `for input "${text}"`).toEqual(want);
    }
  });

  it("handles @all, excludes speaker, supports short nickname aliases, and resolves proposal targets flexibly", () => {
    const team = [...mentionTeam(), { id: "star", slug: "star", name: "All Star", enabled: true }];
    expect(mentionsAllBots("@all 看下", team)).toBe(true);
    expect(mentionsAllBots("@All Star 看下", team)).toBe(false);
    expect(extractMentionedBots("@All Star 看下", team).map((b) => b.id)).toEqual(["star"]);
    expect(
      extractMentionedBots("我是@磐石二号，@鏨子你来", team, {
        excludeBotId: "architect-2",
        maxCount: 3,
      }).map((b) => b.id),
    ).toEqual(["chisel"]);

    const squad: MentionCandidate[] = [
      { id: "bot:whale", slug: "whale", name: "项目经理·小鲸鱼", enabled: true },
      { id: "bot:panda", slug: "panda", name: "材料主笔·小熊猫", enabled: true },
      { id: "bot:shiba", slug: "shiba", name: "竞品对标·小柴犬", enabled: true },
    ];
    expect(resolveProposalTargetCandidate("竞品对标·小柴犬", squad)?.id).toBe("bot:shiba");
    expect(resolveProposalTargetCandidate("@小柴犬", squad)?.id).toBe("bot:shiba");
    expect(resolveProposalTargetCandidate("bot:panda", squad)?.id).toBe("bot:panda");
    expect(extractMentionedBots("@小柴犬 看下", squad).map((b) => b.id)).toEqual(["bot:shiba"]);
  });
});

describe("BotRoomRestatement & BotPerspective", () => {
  it("parses evie_dispatch arrays & legacy evie_proposal, flags malformed JSON, and scopes prompts by role", () => {
    expect(
      roomRestates("先做方案一再补测试和灰度发布", "我觉得先做方案一再补测试和灰度发布就行"),
    ).toBe(true);
    expect(buildDefaultRoomTitle(["磐石", "鹰眼", "墨子", "鲁班"])).toBe("磐石, 鹰眼 & 2 more");

    const parsedNew = parseBotRoomReply(
      '好，我安排小熊猫先改稿。\n```evie_dispatch\n[{"to":"小熊猫","kind":"write","title":"改 PPT","brief":"修清 7 项问题"}]\n```',
    );
    expect(parsedNew.passed).toBe(false);
    expect(parsedNew.parseError).toBeNull();
    expect(parsedNew.visibleText).toBe("好，我安排小熊猫先改稿。");
    expect(parsedNew.dispatches).toHaveLength(1);
    expect(parsedNew.dispatches[0]?.to).toBe("小熊猫");

    const parsedLegacy = parseBotRoomReply(
      '查一下。\n```evie_proposal\n{"kind":"research","title":"Audit SQLite","task":"Inspect tables"}\n```',
    );
    expect(parsedLegacy.parseError).toBeNull();
    expect(parsedLegacy.dispatches).toHaveLength(1);
    expect(parsedLegacy.dispatches[0]?.kind).toBe("research");

    const malformed = parseBotRoomReply(
      '我来派一下。\n```evie_dispatch\n{"to":"小熊猫","title": broken}\n```',
    );
    expect(malformed.parseError).toContain("Invalid JSON");
    expect(malformed.rawMalformedBlock).toContain("broken");
    expect(malformed.dispatches).toHaveLength(0);

    expect(parseBotRoomReply("(no output)").passed).toBe(true);
    expect(
      findRepeatedPeerMessageId(
        [
          { id: "1", kind: "human", authorBotId: null, text: "怎么看" },
          { id: "2", kind: "bot", authorBotId: "b1", text: "建议保持隔离表结构零上游侵入" },
        ],
        "b2",
        "建议保持隔离表结构零上游侵入！",
      ),
    ).toBe("2");

    const history = projectBotRoomHistory(
      [
        {
          id: TrimmedNonEmptyString.make("m1"),
          roomId: "room-1" as never,
          seq: 1,
          kind: "human",
          authorBotId: null,
          authorName: "Owner",
          authorSlug: null,
          text: "开始评审",
          createdAt: "2026-12-25T00:00:00.000Z",
        },
        {
          id: TrimmedNonEmptyString.make("m2"),
          roomId: "room-1" as never,
          seq: 2,
          kind: "bot",
          authorBotId: TaskAgentId.make("b1"),
          authorName: "磐石",
          authorSlug: "architect",
          text: "我先说架构",
          createdAt: "2026-12-25T00:00:01.000Z",
        },
      ],
      "b2",
    );
    expect(history).toContain("[Owner (User)]: 开始评审");
    expect(history).toContain("[磐石 (@architect)]: 我先说架构");
    expect(
      formatRoomSinceOwner(
        [
          {
            id: TrimmedNonEmptyString.make("m1"),
            roomId: "room-1" as never,
            seq: 1,
            kind: "human",
            authorBotId: null,
            authorName: "Owner",
            authorSlug: null,
            text: "开始评审",
            createdAt: "2026-12-25T00:00:00.000Z",
          },
          {
            id: TrimmedNonEmptyString.make("m2"),
            roomId: "room-1" as never,
            seq: 2,
            kind: "bot",
            authorBotId: TaskAgentId.make("b1"),
            authorName: "磐石",
            authorSlug: "architect",
            text: "我先说架构",
            createdAt: "2026-12-25T00:00:01.000Z",
          },
        ],
        "b1",
      ),
    ).toContain("1. 磐石 (@architect) (you): 我先说架构");

    const projectId = ProjectId.make("proj-prompt");
    const leadBot = makeBot("bot:lead", "小鲸鱼", "antigravity", projectId);
    const memberBot = makeBot("bot:writer", "小熊猫", "antigravity", projectId);
    const members = [
      {
        botId: leadBot.agent.id,
        name: TrimmedNonEmptyString.make("小鲸鱼"),
        slug: TrimmedNonEmptyString.make("lead"),
        role: "lead" as const,
        enabled: true,
        joinedAt: "2026-12-25T00:00:00.000Z",
      },
      {
        botId: memberBot.agent.id,
        name: TrimmedNonEmptyString.make("小熊猫"),
        slug: TrimmedNonEmptyString.make("writer"),
        role: "member" as const,
        enabled: true,
        joinedAt: "2026-12-25T00:00:00.000Z",
      },
    ];
    const leadPrompt = buildBotRoomSystemPrompt({
      roomTitle: "文档交付组",
      roomDescription: "",
      bot: leadBot,
      botSlug: "lead",
      members,
      memories: [],
      contextDigest: "",
      dispatchScope: "lead",
    });
    const memberPrompt = buildBotRoomSystemPrompt({
      roomTitle: "文档交付组",
      roomDescription: "",
      bot: memberBot,
      botSlug: "writer",
      members,
      memories: [],
      contextDigest: "",
      dispatchScope: "none",
    });
    expect(leadPrompt).toContain("evie_dispatch");
    expect(leadPrompt).toContain("Never instruct workers to call `task_create`");
    expect(memberPrompt).not.toContain("```evie_dispatch");
    expect(detectRoomAutonomousIntent("你们自己直接完成所有步骤")).toBe("auto");
    expect(detectRoomAutonomousIntent("每步做完等我确认")).toBe("manual");
    expect(
      buildCompactStageHandoffDigest("改稿", "已完成改稿，产物 `/tmp/v2.pptx` 通过校验。"),
    ).toContain("/tmp/v2.pptx");
    expect(
      buildRoomTaskDescription("修 PPT", { roomId: "room-1", modeLabel: "autonomous" }),
    ).toContain("never call task_create, bot_assign, or t3_thread_send");
  });
});

function makeBot(id: string, name: string, instanceId: string, projectId: ProjectId): Bot {
  return {
    agent: {
      id: TaskAgentId.make(id),
      projectId,
      name,
      enabled: true,
      startStatuses: ["To Do"],
      startTags: [`bot:${id}`],
      startRunStatuses: [],
      config: {
        instructions: `Act as ${name}.`,
        modelSelection: {
          instanceId: ProviderInstanceId.make(instanceId),
          model: "test-model",
        },
        readOnly: false,
      } as Bot["agent"]["config"],
      createdAt: "2026-12-25T00:00:00.000Z",
      updatedAt: "2026-12-25T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make(`bot-chat:${id}`),
    projectId,
    allowedProjectIds: [projectId],
    appearance: { shape: "circle", color: "coral", accessory: "none" },
    memoryMode: "evie",
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

function makeRoomHarness(options: {
  readonly bots: ReadonlyArray<Bot>;
  readonly speak: (input: BotVoiceSpeakInput) => Effect.Effect<BotVoiceSpeakResult, TaskError>;
  readonly providers?: ReadonlyArray<{ readonly instanceId: string; readonly driver: string }>;
  readonly attachmentsDir?: string | undefined;
  readonly onAssign?: (input: {
    readonly agentId: TaskAgentId;
    readonly requestId: string;
    readonly title: string;
  }) => Effect.Effect<void, TaskError>;
}) {
  const projectId = ProjectId.make("proj-room-1");
  const base = makeBotWorkspaceHarness({
    mode: "project-store",
    seedProjects: [{ id: projectId, title: "Evie", workspaceRoot: "/tmp/evie-room-test" }],
    seedBots: options.bots,
  });

  const assignedCalls: Array<{
    readonly agentId: TaskAgentId;
    readonly requestId: string;
    readonly title: string;
    readonly description: string;
    readonly sourceRoomId?: string | undefined;
    readonly autoContinue?: boolean | undefined;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  }> = [];
  const taskIdByRequestKey = new Map<string, TaskId>();
  let registeredObserver: RoomTaskObserver | null = null;

  const botServiceLayer = Layer.succeed(BotService, {
    list: Effect.succeed(options.bots),
    memory: () => Effect.succeed([]),
    assign: (input: {
      readonly agentId: TaskAgentId;
      readonly requestId: string;
      readonly title: string;
      readonly description: string;
      readonly sourceRoomId?: string | undefined;
      readonly autoContinue?: boolean | undefined;
      readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
    }) =>
      Effect.gen(function* () {
        if (options.onAssign) {
          yield* options.onAssign({
            agentId: input.agentId,
            requestId: input.requestId,
            title: input.title,
          });
        }
        const key = `${input.agentId}:${input.requestId}`;
        const existingId = taskIdByRequestKey.get(key);
        if (existingId) {
          return { id: existingId, status: "To Do" };
        }
        assignedCalls.push({
          agentId: input.agentId,
          requestId: input.requestId,
          title: input.title,
          description: input.description,
          sourceRoomId: input.sourceRoomId,
          autoContinue: input.autoContinue,
          attachments: input.attachments,
        });
        const id = TaskId.make(`task-${assignedCalls.length}`);
        taskIdByRequestKey.set(key, id);
        return { id, status: "To Do" };
      }),
  } as never);

  const taskAgentLayer = Layer.succeed(TaskAgentService, {
    setRoomTaskObserver: (observer: RoomTaskObserver | null) =>
      Effect.sync(() => {
        registeredObserver = observer;
      }),
  } as never);

  const voiceLayer = Layer.succeed(BotVoiceService, {
    speak: options.speak,
  });

  const providerLayer = Layer.succeed(ProviderRegistry, {
    getProviders: Effect.succeed(options.providers ?? []),
  } as never);

  const serverConfigLayer = options.attachmentsDir
    ? Layer.mergeAll(
        Layer.succeed(ServerConfig, {
          attachmentsDir: options.attachmentsDir,
        } as never),
        NodeServices.layer,
      )
    : Layer.empty;

  const layer = BotRoomServiceLive.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        base.toolLayer,
        botServiceLayer,
        taskAgentLayer,
        voiceLayer,
        providerLayer,
        serverConfigLayer,
      ),
    ),
  );

  return {
    layer,
    assignedCalls,
    getObserver: () => registeredObserver,
  };
}

describe("BotRoomService Path A' Work Ledger & Gentle Star", () => {
  it.effect(
    "reproduces 09:16 incident cleanly: Lead-only default prevents blind collision and @all rejects member dispatch",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);
        const penguin = makeBot("bot:penguin", "材料把关·小企鹅", "antigravity", projectId);

        const spokenBots: string[] = [];
        const harness = makeRoomHarness({
          bots: [whale, panda, penguin],
          speak: (input) => {
            spokenBots.push(input.bot.agent.id);
            if (input.bot.agent.id === whale.agent.id) {
              return Effect.succeed({
                text: '好，我让小熊猫马上开始改 PPT。\n```evie_dispatch\n[{"to":"小熊猫","kind":"write","title":"返修 31 页 PPT","brief":"按终审报告清零 P0"}]\n```',
                model: "antigravity:neon",
                durationMs: 12,
                estimatedCostUsd: 0.001,
              });
            }
            // Even if a rogue non-lead tries to emit evie_dispatch in @all, it must be rejected!
            return Effect.succeed({
              text: '我也来给自己派一单。\n```evie_dispatch\n[{"to":"小熊猫","kind":"write","title":"重复改 PPT","brief":"重复任务"}]\n```',
              model: "antigravity:neon",
              durationMs: 12,
              estimatedCostUsd: 0.001,
            });
          },
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "文档交付组",
            memberBotIds: [whale.agent.id, panda.agent.id, penguin.agent.id],
            leadBotId: whale.agent.id,
          });
          // New rooms default to autoContinue: true (no approval card clutter).
          expect(created.room.autoContinue).toBe(true);

          // 1. Plain unmentioned message wakes ONLY Lead (zero blind parallel fan-out).
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("把 PPT 改完"),
          });
          yield* rooms.waitForIdle(created.room.id);

          expect(spokenBots).toEqual([whale.agent.id]);
          expect(harness.assignedCalls).toHaveLength(1);
          expect(harness.assignedCalls[0]?.agentId).toBe(panda.agent.id);

          // 2. Even under @all where Writer speaks too, Writer's rogue dispatch is strictly rejected.
          spokenBots.length = 0;
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("@all 同步一下意见"),
          });
          yield* rooms.waitForIdle(created.room.id);

          // Lead ran first sequentially, then Panda & Penguin, and ONLY Lead could dispatch.
          expect(spokenBots).toEqual([whale.agent.id, panda.agent.id, penguin.agent.id]);
          const detail = yield* rooms.get({ roomId: created.room.id });
          const titles = (detail?.works ?? []).map((w) => w.title);
          expect(titles).not.toContain("重复改 PPT");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "Gentle Star self_only: direct @member can self-dispatch, while cross-bot dispatch from member is rejected and bot body @mention never echoes",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);
        const penguin = makeBot("bot:penguin", "材料把关·小企鹅", "antigravity", projectId);

        const spokenBots: string[] = [];
        const harness = makeRoomHarness({
          bots: [whale, panda, penguin],
          speak: (input) => {
            spokenBots.push(input.bot.agent.id);
            return Effect.succeed({
              text: '收到，我马上修 P14，@材料把关·小企鹅 稍后留意。\n```evie_dispatch\n[{"to":"小熊猫","kind":"write","title":"重绘 P14 图表","brief":"修正比例尺"},{"to":"小企鹅","kind":"research","title":"非法跨派","brief":"不应被接受"}]\n```',
              model: "antigravity:neon",
              durationMs: 10,
              estimatedCostUsd: 0.001,
            });
          },
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "文档交付组",
            memberBotIds: [whale.agent.id, panda.agent.id, penguin.agent.id],
            leadBotId: whale.agent.id,
          });

          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("@小熊猫 帮我把 P14 图表改一下"),
          });
          yield* rooms.waitForIdle(created.room.id);

          // Zero-echo: only Panda spoke (body @小企鹅 NEVER woke Penguin).
          expect(spokenBots).toEqual([panda.agent.id]);
          // Gentle Star: self-dispatch succeeded, cross-bot dispatch to Penguin was rejected!
          expect(harness.assignedCalls).toHaveLength(1);
          expect(harness.assignedCalls[0]?.agentId).toBe(panda.agent.id);
          expect(harness.assignedCalls[0]?.title).toBe("重绘 P14 图表");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "global per-Bot FIFO queue: two dispatches to the same Bot queue the second without a gate card and auto-drain on completion",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);

        let leadTurn = 0;
        const harness = makeRoomHarness({
          bots: [whale, panda],
          speak: () => {
            leadTurn += 1;
            if (leadTurn === 1) {
              return Effect.succeed({
                text: '安排小熊猫先做第一项，紧接着做第二项。\n```evie_dispatch\n[{"to":"小熊猫","kind":"write","title":"第一阶段改稿","brief":"改 P1-P15"},{"to":"小熊猫","kind":"write","title":"第二阶段改稿","brief":"改 P16-P31"}]\n```',
                model: "antigravity:neon",
                durationMs: 10,
                estimatedCostUsd: 0.001,
              });
            }
            return Effect.succeed({
              text: "两阶段全部改好了。",
              model: "antigravity:neon",
              durationMs: 10,
              estimatedCostUsd: 0.001,
            });
          },
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "排队测试群",
            memberBotIds: [whale.agent.id, panda.agent.id],
            leadBotId: whale.agent.id,
          });

          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("分两段改完"),
          });
          yield* rooms.waitForIdle(created.room.id);

          // First task running, second queued (NEVER awaiting_approval / gate card!).
          expect(harness.assignedCalls).toHaveLength(1);
          expect(harness.assignedCalls[0]?.title).toBe("第一阶段改稿");

          const mid = yield* rooms.get({ roomId: created.room.id });
          const works = mid?.works ?? [];
          const w1 = works.find((w) => w.title === "第一阶段改稿")!;
          const w2 = works.find((w) => w.title === "第二阶段改稿")!;
          expect(w1.status).toBe("running");
          expect(w2.status).toBe("queued");
          expect(w2.gateReason).toBeNull();

          // Complete task 1 -> automatically drains task 2 without waking Lead prematurely!
          const observer = harness.getObserver()!;
          yield* observer.onTaskCompleted({
            roomId: created.room.id,
            task: {
              id: w1.taskId!,
              title: w1.title,
              status: "To Verify",
              metadata: { roomAutoContinue: true },
            } as never,
            agentId: panda.agent.id,
            agentName: panda.agent.name,
            runThreadId: ThreadId.make("thread:run-1"),
            status: "completed",
            summary: "第一段改完",
            fullOutput: "第一段 P1-P15 已完成。",
            completedAt: "2026-12-28T01:00:00.000Z",
          });
          yield* rooms.waitForIdle(created.room.id);

          expect(leadTurn).toBe(1);
          expect(harness.assignedCalls).toHaveLength(2);
          expect(harness.assignedCalls[1]?.title).toBe("第二阶段改稿");

          const afterFirst = yield* rooms.get({ roomId: created.room.id });
          const w2Running = (afterFirst?.works ?? []).find((w) => w.id === w2.id)!;
          expect(w2Running.status).toBe("running");

          // Complete task 2 -> batch settles -> Lead wakes ONCE!
          yield* observer.onTaskCompleted({
            roomId: created.room.id,
            task: {
              id: w2Running.taskId!,
              title: w2Running.title,
              status: "To Verify",
              metadata: { roomAutoContinue: true },
            } as never,
            agentId: panda.agent.id,
            agentName: panda.agent.name,
            runThreadId: ThreadId.make("thread:run-2"),
            status: "completed",
            summary: "第二段改完",
            fullOutput: "第二段 P16-P31 已完成。",
            completedAt: "2026-12-28T01:05:00.000Z",
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(leadTurn).toBe(2);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "parallel multi-Bot fan-out + atomic CAS fan-in barrier wakes Lead strictly once when all workers finish",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);
        const shiba = makeBot("bot:shiba", "竞品对标·小柴犬", "antigravity", projectId);

        let leadCalls = 0;
        let lastLeadWakeNote = "";
        const harness = makeRoomHarness({
          bots: [whale, panda, shiba],
          speak: (input) => {
            leadCalls += 1;
            lastLeadWakeNote = input.systemPrompt;
            if (leadCalls === 1) {
              return Effect.succeed({
                text: '让小柴犬查数据和让小熊猫整理框架同时开工。\n```evie_dispatch\n[{"to":"小柴犬","kind":"research","title":"核查竞品数据","brief":"核实8项指标"},{"to":"小熊猫","kind":"write","title":"整理大纲结构","brief":"重排31页目录"}]\n```',
                model: "antigravity:neon",
                durationMs: 10,
                estimatedCostUsd: 0.001,
              });
            }
            return Effect.succeed({
              text: "两位都交卷了，结果已经齐备。",
              model: "antigravity:neon",
              durationMs: 10,
              estimatedCostUsd: 0.001,
            });
          },
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "并行汇聚群",
            memberBotIds: [whale.agent.id, panda.agent.id, shiba.agent.id],
            leadBotId: whale.agent.id,
          });

          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("并行推进调研和大纲"),
          });
          yield* rooms.waitForIdle(created.room.id);

          // Both distinct Bots started immediately in parallel!
          expect(harness.assignedCalls).toHaveLength(2);
          const detail = yield* rooms.get({ roomId: created.room.id });
          const works = detail?.works ?? [];
          expect(works.filter((w) => w.status === "running")).toHaveLength(2);
          const wShiba = works.find((w) => w.targetBotId === shiba.agent.id)!;
          const wPanda = works.find((w) => w.targetBotId === panda.agent.id)!;

          const observer = harness.getObserver()!;
          // First finishes -> Lead must NOT wake yet.
          yield* observer.onTaskCompleted({
            roomId: created.room.id,
            task: { id: wShiba.taskId!, title: wShiba.title, status: "Done" } as never,
            agentId: shiba.agent.id,
            agentName: shiba.agent.name,
            runThreadId: ThreadId.make("thread:shiba"),
            status: "completed",
            summary: "8项数据核实完成",
            fullOutput: "8项双证结论如下...",
            completedAt: "2026-12-28T01:10:00.000Z",
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(leadCalls).toBe(1);

          // Second finishes -> barrier settles -> Lead wakes strictly ONCE with both results.
          yield* observer.onTaskCompleted({
            roomId: created.room.id,
            task: { id: wPanda.taskId!, title: wPanda.title, status: "Done" } as never,
            agentId: panda.agent.id,
            agentName: panda.agent.name,
            runThreadId: ThreadId.make("thread:panda"),
            status: "completed",
            summary: "31页大纲已重排",
            fullOutput: "新目录结构如下...",
            completedAt: "2026-12-28T01:11:00.000Z",
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(leadCalls).toBe(2);
          expect(lastLeadWakeNote).toContain("8项数据核实完成");
          expect(lastLeadWakeNote).toContain("31页大纲已重排");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "manual approval mode sets typed gateReason, double-approve is idempotent, and assign failure surfaces as failed (never approval) with reversible retry",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);

        let shouldFailAssign = false;
        const harness = makeRoomHarness({
          bots: [whale, panda],
          onAssign: () =>
            shouldFailAssign
              ? Effect.fail(new TaskError({ message: "workspace locked" }))
              : Effect.void,
          speak: () =>
            Effect.succeed({
              text: '等您确认后让小熊猫改稿。\n```evie_dispatch\n[{"to":"小熊猫","kind":"write","title":"手动确认任务","brief":"修改文件"}]\n```',
              model: "antigravity:neon",
              durationMs: 10,
              estimatedCostUsd: 0.001,
            }),
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "手动确认群",
            memberBotIds: [whale.agent.id, panda.agent.id],
            leadBotId: whale.agent.id,
            autoContinue: false,
          });

          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("准备改稿"),
          });
          yield* rooms.waitForIdle(created.room.id);

          const detail = yield* rooms.get({ roomId: created.room.id });
          const work = detail?.works?.[0]!;
          expect(work.status).toBe("awaiting_approval");
          expect(work.gateReason).toBe("policy_write_requires_approval");

          // Double-click approve -> strictly 1 task assigned (idempotent!).
          const [a1, a2] = yield* Effect.all(
            [
              rooms.actOnWork({ roomId: created.room.id, workId: work.id, action: "approve" }),
              rooms.actOnWork({ roomId: created.room.id, workId: work.id, action: "approve" }),
            ],
            { concurrency: "unbounded" },
          );
          expect(a1.status).toBe("running");
          expect(a2.status).toBe("running");
          expect(harness.assignedCalls).toHaveLength(1);

          // Cancel -> stopped, then reversible retry!
          const stopped = yield* rooms.actOnWork({
            roomId: created.room.id,
            workId: work.id,
            action: "cancel",
          });
          expect(stopped.status).toBe("stopped");

          // Simulate assign failure on retry -> status is `failed` with gateReason null (NEVER awaiting_approval!).
          shouldFailAssign = true;
          const failed = yield* rooms.actOnWork({
            roomId: created.room.id,
            workId: work.id,
            action: "retry",
          });
          expect(failed.status).toBe("failed");
          expect(failed.gateReason).toBeNull();
          expect(failed.errorText).toContain("workspace locked");

          // Retry again when healthy -> recovers to running.
          shouldFailAssign = false;
          const recovered = yield* rooms.actOnWork({
            roomId: created.room.id,
            workId: work.id,
            action: "retry",
          });
          expect(recovered.status).toBe("running");
          expect(harness.assignedCalls).toHaveLength(2);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "malformed evie_dispatch triggers 1 low-reasoning repair retry and posts visible notice if repair still fails",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);

        let callCount = 0;
        let repairSucceeds = true;
        const reasoningModes: Array<string | undefined> = [];
        const harness = makeRoomHarness({
          bots: [whale, panda],
          speak: (input) => {
            callCount += 1;
            reasoningModes.push(input.reasoningMode);
            if (callCount === 1 || callCount === 3) {
              return Effect.succeed({
                text: '马上派给小熊猫。\n```evie_dispatch\n[{"to":"小熊猫","title":bad_json}]\n```',
                model: "antigravity:neon",
                durationMs: 10,
                estimatedCostUsd: 0.001,
              });
            }
            if (repairSucceeds) {
              return Effect.succeed({
                text: '```evie_dispatch\n[{"to":"小熊猫","kind":"write","title":"修复后的任务","brief":"正常执行"}]\n```',
                model: "antigravity:neon",
                durationMs: 8,
                estimatedCostUsd: 0.001,
              });
            }
            return Effect.succeed({
              text: "```evie_dispatch\nstill broken\n```",
              model: "antigravity:neon",
              durationMs: 8,
              estimatedCostUsd: 0.001,
            });
          },
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "修复测试群",
            memberBotIds: [whale.agent.id, panda.agent.id],
            leadBotId: whale.agent.id,
          });

          // Round 1: malformed -> repaired in 1 low-reasoning retry -> dispatched!
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("派个活"),
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(callCount).toBe(2);
          expect(reasoningModes).toEqual(["low", "low"]);
          expect(harness.assignedCalls).toHaveLength(1);
          expect(harness.assignedCalls[0]?.title).toBe("修复后的任务");

          // Round 2: malformed -> repair also fails -> visible system notice (never silently swallowed).
          repairSucceeds = false;
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("再派一个"),
          });
          yield* rooms.waitForIdle(created.room.id);
          const detail = yield* rooms.get({ roomId: created.room.id });
          const sysNotices = (detail?.messages ?? []).filter((m) => m.kind === "system");
          expect(sysNotices.some((m) => m.text.includes("格式出了岔子"))).toBe(true);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "enforces per-lineage rework attempt cap (3 rounds) with reversible continue_lineage action",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);

        const harness = makeRoomHarness({
          bots: [whale, panda],
          speak: () =>
            Effect.succeed({
              text: "ok",
              model: "antigravity:neon",
              durationMs: 5,
              estimatedCostUsd: 0.001,
            }),
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "返修限次群",
            memberBotIds: [whale.agent.id, panda.agent.id],
            leadBotId: whale.agent.id,
          });

          const w1 = yield* rooms.dispatch({
            roomId: created.room.id,
            targetBotId: panda.agent.id,
            title: TrimmedNonEmptyString.make("返修第1轮"),
            brief: TrimmedNonEmptyString.make("修初版"),
            bypassApproval: false,
          });
          expect(w1.attempt).toBe(1);
          expect(w1.status).toBe("running");
          yield* rooms.actOnWork({ roomId: created.room.id, workId: w1.id, action: "cancel" });

          const w2 = yield* rooms.dispatch({
            roomId: created.room.id,
            targetBotId: panda.agent.id,
            title: TrimmedNonEmptyString.make("返修第2轮"),
            brief: TrimmedNonEmptyString.make("再修"),
            followUpOf: w1.id,
            bypassApproval: false,
          });
          expect(w2.attempt).toBe(2);
          yield* rooms.actOnWork({ roomId: created.room.id, workId: w2.id, action: "cancel" });

          const w3 = yield* rooms.dispatch({
            roomId: created.room.id,
            targetBotId: panda.agent.id,
            title: TrimmedNonEmptyString.make("返修第3轮"),
            brief: TrimmedNonEmptyString.make("三修"),
            followUpOf: w2.id,
            bypassApproval: false,
          });
          expect(w3.attempt).toBe(3);
          yield* rooms.actOnWork({ roomId: created.room.id, workId: w3.id, action: "cancel" });

          // Attempt 4 pauses with typed gateReason = "lineage_attempt_limit".
          const w4 = yield* rooms.dispatch({
            roomId: created.room.id,
            targetBotId: panda.agent.id,
            title: TrimmedNonEmptyString.make("返修第4轮"),
            brief: TrimmedNonEmptyString.make("四修"),
            followUpOf: w3.id,
            bypassApproval: false,
          });
          expect(w4.attempt).toBe(4);
          expect(w4.status).toBe("awaiting_approval");
          expect(w4.gateReason).toBe("lineage_attempt_limit");

          // Reversible continue_lineage resets attempt budget and starts running immediately.
          const resumed = yield* rooms.actOnWork({
            roomId: created.room.id,
            workId: w4.id,
            action: "continue_lineage",
          });
          expect(resumed.status).toBe("running");
          expect(resumed.attempt).toBe(1);
          expect(resumed.gateReason).toBeNull();
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "ledger-driven recover reconciles finished mid-batch tasks, drains queued work, and settles open batch strictly once",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);

        let leadWakes = 0;
        const harness = makeRoomHarness({
          bots: [whale, panda],
          speak: () => {
            leadWakes += 1;
            return Effect.succeed({
              text: "重启后已确认小熊猫交卷。",
              model: "antigravity:neon",
              durationMs: 10,
              estimatedCostUsd: 0.001,
            });
          },
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const sql = yield* SqlClient.SqlClient;
          const repo = yield* TaskRepository;
          const created = yield* rooms.create({
            title: "重启恢复群",
            memberBotIds: [whale.agent.id, panda.agent.id],
            leadBotId: whale.agent.id,
          });

          const taskId = TaskId.make("task-finished-during-restart");
          yield* repo.upsert({
            id: taskId,
            projectId,
            title: "重启期间完成的任务",
            description: "desc",
            status: "Done",
            output: "交付已完成，所有校验通过。",
            priority: null,
            createdBy: "user",
            assigneeAgentRunId: null,
            sourceThreadId: null,
            sourceRunId: null,
            metadata: { sourceRoomId: created.room.id },
            tags: [],
            notBefore: null,
            createdAt: "2026-12-28T01:00:00.000Z",
            updatedAt: "2026-12-28T01:02:00.000Z",
            audience: "agent",
            kind: "task",
          });

          const batchId = "rbatch-restart-1";
          yield* sql`
            INSERT INTO bot_room_batches (id, room_id, lead_bot_id, source_message_id, status, created_at, settled_at)
            VALUES (${batchId}, ${created.room.id}, ${whale.agent.id}, 'rmsg-1', 'open', '2026-12-28T01:00:00.000Z', NULL)
          `;
          yield* sql`
            INSERT INTO bot_room_works (
              id, room_id, batch_id, dispatch_key, target_bot_id, target_bot_name,
              requested_by_bot_id, requested_by_name, kind, title, brief, status, gate_reason,
              task_id, thread_id, summary, output, error_text, follow_up_of, attempt,
              started_at, completed_at, created_at, updated_at
            ) VALUES (
              'rwork-restart-1', ${created.room.id}, ${batchId}, 'd-restart-1',
              ${panda.agent.id}, ${panda.agent.name}, ${whale.agent.id}, ${whale.agent.name},
              'write', '重启期间完成的任务', 'brief', 'running', NULL,
              ${taskId}, NULL, NULL, NULL, NULL, NULL, 1,
              '2026-12-28T01:00:00.000Z', NULL, '2026-12-28T01:00:00.000Z', '2026-12-28T01:00:00.000Z'
            )
          `;

          // Recover twice concurrently/back-to-back -> batch settles strictly ONCE.
          yield* rooms.recover;
          yield* rooms.waitForIdle(created.room.id);
          yield* rooms.recover;
          yield* rooms.waitForIdle(created.room.id);

          expect(leadWakes).toBe(1);
          const detail = yield* rooms.get({ roomId: created.room.id });
          const work = (detail?.works ?? []).find((w) => w.id === "rwork-restart-1")!;
          expect(work.status).toBe("done");
          expect(work.summary).toContain("交付已完成");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "retries transient voice timeout once and supports fastChat low/preserve reasoning toggle + owner preemption",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();

        let attempt = 0;
        const modes: Array<string | undefined> = [];
        const harness = makeRoomHarness({
          bots: [whale],
          speak: (input) => {
            attempt += 1;
            modes.push(input.reasoningMode);
            if (attempt === 1) {
              return Effect.fail(
                new TaskError({ message: "timed out after 180s.", code: "bot_voice_timeout" }),
              );
            }
            if (attempt === 2) {
              return Effect.succeed({
                text: "重试成功！",
                model: "antigravity:neon",
                durationMs: 10,
                estimatedCostUsd: 0.001,
              });
            }
            if (attempt === 3) {
              return Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.as({
                  text: "should be preempted",
                  model: "antigravity:neon",
                  durationMs: 50,
                  estimatedCostUsd: 0.001,
                }),
              );
            }
            return Effect.succeed({
              text: "收到新指令。",
              model: "antigravity:neon",
              durationMs: 10,
              estimatedCostUsd: 0.001,
            });
          },
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "重试与打断群",
            memberBotIds: [whale.agent.id],
            leadBotId: whale.agent.id,
          });

          // Transient timeout recovers automatically on retry (both in low reasoning mode).
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("你好"),
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(attempt).toBe(2);
          expect(modes).toEqual(["low", "low"]);

          // Turn fastChat OFF -> uses preserve mode, and owner message preempts in-flight turn.
          yield* rooms.update({ roomId: created.room.id, fastChat: false });
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("慢速深思"),
          });
          yield* Deferred.await(started);
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("先停，换个方向"),
          });
          yield* rooms.waitForIdle(created.room.id);

          expect(modes[2]).toBe("preserve");
          expect(modes[3]).toBe("preserve");
          const detail = yield* rooms.get({ roomId: created.room.id });
          expect(detail?.messages.some((m) => m.text === "should be preempted")).toBe(false);
          expect(detail?.messages.some((m) => m.text === "收到新指令。")).toBe(true);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "persists pasted room images to attachmentsDir, supports image-only messages, forwards multimodal attachments to BotVoiceService & follow-up turns, and attaches them to dispatched tasks",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const attachmentsDir = yield* fs.makeTempDirectoryScoped({
            prefix: "evie-bot-room-img-test-",
          });

          const projectId = ProjectId.make("proj-room-1");
          const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
          const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);

          const pngBytes = Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            "base64",
          );
          const pngDataUrl = `data:image/png;base64,${pngBytes.toString("base64")}`;

          const speakCalls: Array<BotVoiceSpeakInput> = [];
          const harness = makeRoomHarness({
            bots: [whale, panda],
            attachmentsDir,
            speak: (input) => {
              speakCalls.push(input);
              if (speakCalls.length === 1) {
                return Effect.succeed({
                  text: '看到这张截图里的按钮错位了，我让小熊猫马上修。\n```evie_dispatch\n[{"to":"小熊猫","kind":"write","title":"修复截图里的按钮错位","brief":"参照群里截图调整按钮对齐"}]\n```',
                  model: "antigravity:neon",
                  durationMs: 12,
                  estimatedCostUsd: 0.001,
                });
              }
              return Effect.succeed({
                text: "左上角那个蓝色按钮往右偏了 8px。",
                model: "antigravity:neon",
                durationMs: 10,
                estimatedCostUsd: 0.001,
              });
            },
          });

          yield* Effect.gen(function* () {
            const rooms = yield* BotRoomService;
            const created = yield* rooms.create({
              title: "设计评审群",
              memberBotIds: [whale.agent.id, panda.agent.id],
              leadBotId: whale.agent.id,
            });

            // 1. Send image-only message (empty text + PNG upload).
            const afterImg = yield* rooms.sendMessage({
              roomId: created.room.id,
              text: "",
              attachments: [
                {
                  type: "image",
                  name: "ui-bug.png",
                  mimeType: "image/png",
                  sizeBytes: pngBytes.byteLength,
                  dataUrl: pngDataUrl,
                },
              ],
            });
            yield* rooms.waitForIdle(created.room.id);

            const humanMsg = afterImg.messages.find((m) => m.kind === "human");
            expect(humanMsg?.text).toBe("");
            expect(humanMsg?.attachments).toHaveLength(1);
            const savedAtt = humanMsg!.attachments![0]!;
            expect(savedAtt.type).toBe("image");
            expect(savedAtt.name).toBe("ui-bug.png");
            expect(afterImg.room.lastMessagePreview).toBe("[Image]");

            // File bytes must exist on disk at attachmentsDir/<relativePath> so AssetAccess serves them.
            const relPath = attachmentRelativePath(savedAtt);
            expect(relPath).toBeTruthy();
            const diskBytes = yield* fs.readFile(path.join(attachmentsDir, relPath!));
            expect(Buffer.from(diskBytes).equals(pngBytes)).toBe(true);

            // Lead's voice call received the persisted ChatImageAttachment AND prompt annotation.
            expect(speakCalls).toHaveLength(1);
            expect(speakCalls[0]!.attachments).toEqual([savedAtt]);
            expect(speakCalls[0]!.userPrompt).toContain("[Attached images: ui-bug.png]");

            // Dispatched hands-on work also receives the room's image attachment.
            expect(harness.assignedCalls).toHaveLength(1);
            expect(harness.assignedCalls[0]!.attachments).toEqual([savedAtt]);

            // 2. Follow-up text-only question right after an image still forwards the recent image to the Bot.
            yield* rooms.sendMessage({
              roomId: created.room.id,
              text: "左上角那个按钮偏了多少？",
            });
            yield* rooms.waitForIdle(created.room.id);
            expect(speakCalls).toHaveLength(2);
            expect(speakCalls[1]!.attachments).toEqual([savedAtt]);

            // 3. Invalid image payload (size mismatch) fails cleanly without appending a broken message.
            const badExit = yield* rooms
              .sendMessage({
                roomId: created.room.id,
                text: "bad image",
                attachments: [
                  {
                    type: "image",
                    name: "broken.png",
                    mimeType: "image/png",
                    sizeBytes: pngBytes.byteLength + 10,
                    dataUrl: pngDataUrl,
                  },
                ],
              })
              .pipe(Effect.exit);
            expect(badExit._tag).toBe("Failure");
            const reloaded = yield* rooms.get({ roomId: created.room.id });
            expect(reloaded?.messages.some((m) => m.text === "bad image")).toBe(false);
          }).pipe(Effect.provide(harness.layer));
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "claims uploaded pending file attachments into room storage, injects file text excerpt into Bot voice prompts, and forwards files to delegated Bot tasks",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const attachmentsDir = yield* fs.makeTempDirectoryScoped({
            prefix: "evie-bot-room-file-test-",
          });

          const projectId = ProjectId.make("proj-room-file-1");
          const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
          const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);

          const pendingId = ChatAttachmentId.make(
            "pending-11111111-1111-4111-8111-111111111111-md",
          );
          const fileContent = "# Q4 发布计划\n1. 对齐群聊与单聊附件体验\n2. 支持直接粘贴文件与图片";
          const fileBytes = Buffer.from(fileContent, "utf8");
          yield* fs.writeFile(path.join(attachmentsDir, `${pendingId}.md`), fileBytes);

          const speakCalls: Array<BotVoiceSpeakInput> = [];
          const harness = makeRoomHarness({
            bots: [whale, panda],
            attachmentsDir,
            speak: (input) => {
              speakCalls.push(input);
              return Effect.succeed({
                text: '收到这份 Q4 发布计划文档，我派小熊猫整理拆解。\n```evie_dispatch\n[{"to":"小熊猫","kind":"research","title":"拆解 Q4 发布计划文档","brief":"根据群里附带的发布计划文档梳理验收清单"}]\n```',
                model: "antigravity:neon",
                durationMs: 12,
                estimatedCostUsd: 0.001,
              });
            },
          });

          yield* Effect.gen(function* () {
            const rooms = yield* BotRoomService;
            const created = yield* rooms.create({
              title: "文档评审群",
              memberBotIds: [whale.agent.id, panda.agent.id],
              leadBotId: whale.agent.id,
            });

            const afterFile = yield* rooms.sendMessage({
              roomId: created.room.id,
              text: "",
              attachments: [
                {
                  type: "file",
                  id: pendingId,
                  name: "发布计划.md",
                  mimeType: "text/markdown",
                  sizeBytes: fileBytes.byteLength,
                },
              ],
            });
            yield* rooms.waitForIdle(created.room.id);

            const humanMsg = afterFile.messages.find((m) => m.kind === "human");
            expect(humanMsg?.attachments).toHaveLength(1);
            const savedFile = humanMsg!.attachments![0]!;
            expect(savedFile.type).toBe("file");
            expect(savedFile.name).toBe("发布计划.md");
            expect(savedFile.id).not.toBe(pendingId);
            expect(afterFile.room.lastMessagePreview).toBe("[File]");

            // Claimed file must exist on disk at its permanent room-owned path.
            const relPath = attachmentRelativePath(savedFile);
            expect(relPath).toBeTruthy();
            const diskBytes = yield* fs.readFile(path.join(attachmentsDir, relPath!));
            expect(Buffer.from(diskBytes).equals(fileBytes)).toBe(true);

            // Bot voice prompt receives both `[Attached files: ...]` history note and file content excerpt.
            expect(speakCalls).toHaveLength(1);
            expect(speakCalls[0]!.userPrompt).toContain("[Attached files: 发布计划.md]");
            expect(speakCalls[0]!.systemPrompt).toContain("Attached files in this turn:");
            expect(speakCalls[0]!.systemPrompt).toContain("对齐群聊与单聊附件体验");

            // Delegated hands-on task receives the persisted ChatFileAttachment just like 1:1 Bot chat.
            expect(harness.assignedCalls).toHaveLength(1);
            expect(harness.assignedCalls[0]!.attachments).toEqual([savedFile]);
          }).pipe(Effect.provide(harness.layer));
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );
});
