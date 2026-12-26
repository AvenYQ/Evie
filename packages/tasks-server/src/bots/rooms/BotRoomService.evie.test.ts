import { expect, it, describe } from "@effect/vitest";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, TaskError, TaskId, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ProviderRegistry } from "../../../../../apps/server/src/extensionApi.ts";
import { BotService } from "../BotService.ts";
import {
  BotVoiceService,
  type BotVoiceSpeakInput,
  type BotVoiceSpeakResult,
} from "../BotVoiceService.ts";
import { makeBotWorkspaceHarness } from "../BotWorkspaceService.testkit.ts";
import {
  buildDefaultRoomTitle,
  formatRoomSinceOwner,
  parseBotRoomReply,
  projectBotRoomHistory,
} from "./BotPerspective.ts";
import { extractMentionedBots, mentionsAllBots, type MentionCandidate } from "./BotRoomMentions.ts";
import { findRepeatedPeerMessageId, roomRestates } from "./BotRoomRestatement.ts";
import { BotRoomService, BotRoomServiceLive } from "./BotRoomService.ts";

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

  it("handles @all without colliding with All Star, excludes speaker, and supports bare names", () => {
    const team = [...mentionTeam(), { id: "star", slug: "star", name: "All Star", enabled: true }];
    expect(mentionsAllBots("@all 看下", team)).toBe(true);
    expect(mentionsAllBots("@all你们看下", team)).toBe(true);
    expect(mentionsAllBots("@All Star 看下", team)).toBe(false);
    expect(extractMentionedBots("@All Star 看下", team).map((b) => b.id)).toEqual(["star"]);
    expect(
      extractMentionedBots("我是@磐石二号，@鏨子你来", team, {
        excludeBotId: "architect-2",
        maxCount: 3,
      }).map((b) => b.id),
    ).toEqual(["chisel"]);

    const bareTeam: MentionCandidate[] = [
      { id: "a", slug: "arch", name: "磐石", enabled: true },
      { id: "b", slug: "arch-two", name: "磐石二号", enabled: true },
    ];
    expect(
      extractMentionedBots("磐石在吗", bareTeam, { matchBareName: true }).map((b) => b.id),
    ).toEqual(["a"]);
    expect(
      extractMentionedBots("@磐石二号 和磐石", bareTeam, { matchBareName: true }).map((b) => b.id),
    ).toEqual(["b", "a"]);
  });
});

describe("BotRoomRestatement & BotPerspective", () => {
  it("detects CJK peer restatement and builds clean room titles & perspective", () => {
    expect(
      roomRestates("先做方案一再补测试和灰度发布", "我觉得先做方案一再补测试和灰度发布就行"),
    ).toBe(true);
    expect(roomRestates("先做方案一再补测试", "完全同意，补充一下安全审计")).toBe(false);
    expect(buildDefaultRoomTitle(["磐石", "鹰眼", "墨子", "鲁班"])).toBe("磐石, 鹰眼 & 2 more");

    const parsed = parseBotRoomReply(
      '好的我来查一下。\n```evie_proposal\n{"kind":"research","title":"Audit SQLite","task":"Inspect tables"}\n```',
    );
    expect(parsed.passed).toBe(false);
    expect(parsed.visibleText).toBe("好的我来查一下。");
    expect(parsed.proposals).toHaveLength(1);
    expect(parsed.proposals[0]?.kind).toBe("research");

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
  readonly speak: (input: BotVoiceSpeakInput) => Effect.Effect<BotVoiceSpeakResult>;
  readonly providers?: ReadonlyArray<{ readonly instanceId: string; readonly driver: string }>;
}) {
  const projectId = ProjectId.make("proj-room-1");
  const base = makeBotWorkspaceHarness({
    mode: "project-store",
    seedProjects: [{ id: projectId, title: "Evie", workspaceRoot: "/tmp/evie-room-test" }],
    seedBots: options.bots,
  });

  const assignedCalls: Array<{ readonly agentId: TaskAgentId; readonly title: string }> = [];

  const botServiceLayer = Layer.succeed(BotService, {
    list: Effect.succeed(options.bots),
    memory: () => Effect.succeed([]),
    assign: (input: { readonly agentId: TaskAgentId; readonly title: string }) => {
      assignedCalls.push({ agentId: input.agentId, title: input.title });
      return Effect.succeed({
        id: TaskId.make(`task-${assignedCalls.length}`),
        status: "To Do",
      });
    },
  } as never);

  const voiceLayer = Layer.succeed(BotVoiceService, {
    speak: options.speak,
  });

  const providerLayer = Layer.succeed(ProviderRegistry, {
    getProviders: Effect.succeed(options.providers ?? []),
  } as never);

  const layer = BotRoomServiceLive.pipe(
    Layer.provideMerge(Layer.mergeAll(base.toolLayer, botServiceLayer, voiceLayer, providerLayer)),
  );

  return { layer, assignedCalls };
}

it.effect(
  "runs blind parallel Round-1 fan-out, serial @mention relay, budget enforcement, readOnlyGate fallback, and zero upstream threads (PM-415/PM-450)",
  () =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("proj-room-1");
      const botA = makeBot("architect", "磐石 🪨", "codex", projectId);
      const botB = makeBot("reviewer", "鹰眼", "antigravity", projectId);
      const calls: Array<{ readonly botId: string; readonly prompt: string }> = [];
      let round1BarrierCount = 0;
      const bothStarted = yield* Deferred.make<void>();

      const { layer, assignedCalls } = makeRoomHarness({
        bots: [botA, botB],
        providers: [
          { instanceId: "codex", driver: "codex" },
          { instanceId: "antigravity", driver: "antigravity" },
        ],
        speak: (input) =>
          Effect.gen(function* () {
            calls.push({ botId: input.bot.agent.id, prompt: input.userPrompt });
            if (input.systemPrompt.includes("Round 1")) {
              round1BarrierCount += 1;
              if (round1BarrierCount === 2) {
                yield* Deferred.succeed(bothStarted, undefined);
              }
              // Both bots must start concurrently before either finishes!
              yield* Deferred.await(bothStarted);
              if (input.bot.agent.id === "architect") {
                return {
                  text: [
                    "架构建议：隔离表存放群聊，请 @鹰眼 补充评审意见。",
                    "```evie_proposal",
                    '{"kind":"research","title":"Scan migrations","task":"Check migration ordering"}',
                    "```",
                  ].join("\n"),
                  model: "codex:test",
                  durationMs: 20,
                  estimatedCostUsd: 0.01,
                };
              }
              return {
                text: [
                  "评审视角：需要测试单连接池和断流恢复。",
                  "```evie_proposal",
                  '{"kind":"research","title":"Inspect antigravity safety","task":"Check permissions"}',
                  "```",
                ].join("\n"),
                model: "antigravity:test",
                durationMs: 20,
                estimatedCostUsd: 0.01,
              };
            }
            // Round 2 serial relay for 鹰眼 (no further @mention so relay concludes cleanly)
            return {
              text: "收到，同意隔离表方案，补充预算保护。",
              model: "antigravity:test",
              durationMs: 15,
              estimatedCostUsd: 0.01,
            };
          }),
      });

      yield* Effect.gen(function* () {
        const rooms = yield* BotRoomService;
        const sql = yield* SqlClient.SqlClient;

        const created = yield* rooms.create({
          title: "架构评审群",
          memberBotIds: [botA.agent.id, botB.agent.id],
          leadBotId: botA.agent.id,
          maxChainTurns: 4,
          budgetUsd: 1,
        });
        expect(created.room.members).toHaveLength(2);

        yield* rooms.sendMessage({
          roomId: created.room.id,
          text: TrimmedNonEmptyString.make("评审一下多 Bot 群聊方案"),
        });
        yield* rooms.waitForIdle(created.room.id);

        const detail = yield* rooms.get({ roomId: created.room.id });
        expect(detail).not.toBeNull();
        expect(detail!.room.spentUsd).toBeGreaterThanOrEqual(0.03);

        // Blind Round-1: neither bot saw the other's reply during fan-out
        expect(calls.length).toBe(3);
        const proposals = detail!.messages.filter((m) => m.kind === "proposal");
        expect(proposals).toHaveLength(2);

        // codex research auto-dispatched; antigravity research safely fell back to pending proposal!
        const codexProp = proposals.find((p) => p.proposal?.targetBotId === botA.agent.id);
        const agyProp = proposals.find((p) => p.proposal?.targetBotId === botB.agent.id);
        expect(codexProp?.proposal?.status).toBe("dispatched");
        expect(codexProp?.proposal?.autoDispatched).toBe(true);
        expect(agyProp?.proposal?.status).toBe("pending");
        expect(agyProp?.proposal?.readOnlyFallbackReason).toContain("antigravity");
        expect(assignedCalls).toHaveLength(1);

        // Human 1-click dispatch works on the pending proposal
        const dispatched = yield* rooms.dispatchProposal({
          roomId: created.room.id,
          messageId: agyProp!.id,
        });
        expect(dispatched.proposal?.status).toBe("dispatched");
        expect(assignedCalls).toHaveLength(2);

        // Verify zero upstream threads table touched (only isolated bot_rooms tables exist here)
        const tables = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'threads'
        `;
        expect(tables).toHaveLength(0);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "owner interrupt preempts slow/disobedient voice calls within <300ms and drops stale generation output (PM-494)",
  () =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("proj-room-1");
      const botA = makeBot("architect", "磐石", "codex", projectId);
      const firstCallStarted = yield* Deferred.make<void>();
      const releaseSlowCall = yield* Deferred.make<void>();
      const staleFinished = yield* Deferred.make<void>();

      const { layer } = makeRoomHarness({
        bots: [botA],
        speak: (input) =>
          Effect.gen(function* () {
            if (
              input.userPrompt.includes("第一个问题") &&
              !input.userPrompt.includes("第二个问题")
            ) {
              yield* Deferred.succeed(firstCallStarted, undefined);
              // Uninterruptible slow call simulates a disobedient HTTP provider ignoring abort!
              yield* Deferred.await(releaseSlowCall).pipe(Effect.uninterruptible);
              yield* Deferred.succeed(staleFinished, undefined);
              return {
                text: "STALE_GENERATION_SHOULD_BE_DROPPED",
                model: "codex:test",
                durationMs: 500,
                estimatedCostUsd: 0.01,
              };
            }
            return {
              text: "FRESH_GENERATION_REPLY",
              model: "codex:test",
              durationMs: 10,
              estimatedCostUsd: 0.01,
            };
          }),
      });

      yield* Effect.gen(function* () {
        const rooms = yield* BotRoomService;
        const created = yield* rooms.create({
          title: "打断测试群",
          memberBotIds: [botA.agent.id],
        });

        yield* rooms.sendMessage({
          roomId: created.room.id,
          text: TrimmedNonEmptyString.make("第一个问题"),
        });
        // Wait until generation 1 is genuinely mid-flight inside the uninterruptible voice call
        yield* Deferred.await(firstCallStarted);

        // Owner interrupts immediately with a new message
        const t0 = performance.now();
        yield* rooms.sendMessage({
          roomId: created.room.id,
          text: TrimmedNonEmptyString.make("停一下，改聊第二个问题"),
        });
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs).toBeLessThan(300);

        // Release the disobedient generation-1 call after generation-2 has started
        yield* Deferred.succeed(releaseSlowCall, undefined);
        yield* Deferred.await(staleFinished);
        yield* rooms.waitForIdle(created.room.id);

        const detail = yield* rooms.get({ roomId: created.room.id });
        const botTexts = detail!.messages.filter((m) => m.kind === "bot").map((m) => m.text);
        expect(botTexts).toContain("FRESH_GENERATION_REPLY");
        expect(botTexts).not.toContain("STALE_GENERATION_SHOULD_BE_DROPPED");
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("counts (no output) passes toward budget and auto-pauses when budget is reached", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("proj-room-1");
    const botA = makeBot("architect", "磐石", "codex", projectId);
    const { layer } = makeRoomHarness({
      bots: [botA],
      speak: () =>
        Effect.succeed({
          text: "(no output)",
          model: "codex:test",
          durationMs: 5,
          estimatedCostUsd: 0.02,
        }),
    });

    yield* Effect.gen(function* () {
      const rooms = yield* BotRoomService;
      const created = yield* rooms.create({
        title: "预算保护测试",
        memberBotIds: [botA.agent.id],
        budgetUsd: 0.01,
      });

      yield* rooms.sendMessage({
        roomId: created.room.id,
        text: TrimmedNonEmptyString.make("测试预算"),
      });
      yield* rooms.waitForIdle(created.room.id);

      const detail = yield* rooms.get({ roomId: created.room.id });
      expect(detail!.room.spentUsd).toBeGreaterThanOrEqual(0.02);
      expect(detail!.room.paused).toBe(true);
      expect(detail!.room.pauseReason).toContain("Budget limit reached");

      // Reverse path: resume clears paused state
      const resumed = yield* rooms.resume(created.room.id);
      expect(resumed.paused).toBe(false);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "sendMessage returns runtime.active=true immediately and surfaces a visible system notice when all Bots time out or fail",
  () =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("proj-room-fail");
      const botA = makeBot("whale", "项目经理·小鲸鱼", "antigravity", projectId);
      const botB = makeBot("penguin", "材料把关·小企鹅", "antigravity", projectId);
      const gate = yield* Deferred.make<void>();
      let seenTimeoutMs: number | undefined;

      const { layer } = makeRoomHarness({
        bots: [botA, botB],
        speak: (input) =>
          Effect.gen(function* () {
            seenTimeoutMs = input.timeoutMs;
            yield* Deferred.await(gate);
            return yield* Effect.fail(
              new TaskError({
                message: `${input.bot.agent.name} timed out after 180s.`,
                code: "bot_voice_timeout",
              }),
            );
          }),
      });

      yield* Effect.gen(function* () {
        const rooms = yield* BotRoomService;
        const created = yield* rooms.create({
          title: "文档交付组",
          memberBotIds: [botA.agent.id, botB.agent.id],
        });

        const sent = yield* rooms.sendMessage({
          roomId: created.room.id,
          text: TrimmedNonEmptyString.make("最新版开关年度规划 ppt 重新打磨一番"),
        });

        // Immediately active on frame 1 so UI starts polling with zero race window.
        expect(sent.room.runtime.active).toBe(true);
        expect(sent.room.runtime.phase).toBe("fanout");

        yield* Deferred.succeed(gate, undefined);
        yield* rooms.waitForIdle(created.room.id);

        expect(seenTimeoutMs).toBe(180_000);

        const detail = yield* rooms.get({ roomId: created.room.id });
        expect(detail!.room.runtime.active).toBe(false);
        const systemMsgs = detail!.messages.filter((m) => m.kind === "system");
        expect(systemMsgs).toHaveLength(1);
        expect(systemMsgs[0]?.text).toContain("项目经理·小鲸鱼");
        expect(systemMsgs[0]?.text).toContain("材料把关·小企鹅");
        expect(systemMsgs[0]?.text).toContain("timed out after 180s");
      }).pipe(Effect.provide(layer));
    }),
);
