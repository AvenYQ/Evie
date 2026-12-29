import { expect, it, describe } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  IsoDateTime,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId, type ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, TaskError, type Bot } from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import {
  attachmentRelativePath,
  ProviderRegistry,
  ServerConfig,
  ThreadManagementService,
} from "../../../../../apps/server/src/extensionApi.ts";
import { resolveBotRoomTurnReasoningMode } from "../botReasoningSelection.ts";
import { BotService } from "../BotService.ts";
import { BotRoomFastChatDefaultOffMigration } from "../../persistence/migrations/059_BotRoomFastChatDefaultOff.ts";
import {
  BotVoiceService,
  type BotVoiceSpeakInput,
  type BotVoiceSpeakResult,
} from "../BotVoiceService.ts";
import { makeBotWorkspaceHarness } from "../BotWorkspaceService.testkit.ts";
import {
  buildBotRoomSystemPrompt,
  buildBotRoomTurnPrompt,
  buildDefaultRoomTitle,
  cleanBotRoomReply,
  formatRoomSinceOwner,
  isRoomTurnThreadId,
  projectBotRoomHistory,
  ROOM_TURN_THREAD_PREFIX,
} from "./BotPerspective.ts";
import {
  extractMentionedBots,
  mentionsAllBots,
  resolveProposalTargetCandidate,
  type MentionCandidate,
} from "./BotRoomMentions.ts";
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

  it("handles @all, excludes speaker, supports short nickname aliases, and resolves targets flexibly", () => {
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

describe("BotRoomRestatement & Pure-Dialogue BotPerspective", () => {
  it("strips legacy protocol fences while preserving full Markdown structure and enforces pure-dialogue prompt rules", () => {
    expect(
      roomRestates("先做方案一再补测试和灰度发布", "我觉得先做方案一再补测试和灰度发布就行"),
    ).toBe(true);
    expect(buildDefaultRoomTitle(["磐石", "鹰眼", "墨子", "鲁班"])).toBe("磐石, 鹰眼 & 2 more");
    expect(isRoomTurnThreadId(`${ROOM_TURN_THREAD_PREFIX}abc-123`)).toBe(true);
    expect(isRoomTurnThreadId("bot-chat:whale")).toBe(false);

    const cleanedReport = cleanBotRoomReply(
      [
        "## 一、专项复查结论：FAIL",
        "",
        "- **P02 标题**：删除“三大抓手”，改为直接陈述开关平台化复用率。",
        "- **P05 导语**：去掉排比口号，写明实测温升与寿命指标。",
        "",
        "```evie_dispatch",
        '[{"to":"小熊猫","kind":"write","title":"legacy","brief":"ignored"}]',
        "```",
      ].join("\n"),
    );
    expect(cleanedReport.passed).toBe(false);
    expect(cleanedReport.visibleText).toContain("## 一、专项复查结论：FAIL");
    expect(cleanedReport.visibleText).toContain("- **P02 标题**");
    expect(cleanedReport.visibleText).not.toContain("evie_dispatch");

    expect(cleanBotRoomReply("(no output)").passed).toBe(true);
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
          createdAt: IsoDateTime.make("2026-12-25T00:00:00.000Z"),
        },
        {
          id: TrimmedNonEmptyString.make("m-legacy-card"),
          roomId: "room-1" as never,
          seq: 2,
          kind: "work_card",
          authorBotId: TaskAgentId.make("b1"),
          authorName: "磐石",
          authorSlug: "architect",
          text: "旧卡片不应进入上下文",
          createdAt: IsoDateTime.make("2026-12-25T00:00:00.500Z"),
        },
        {
          id: TrimmedNonEmptyString.make("m2"),
          roomId: "room-1" as never,
          seq: 3,
          kind: "bot",
          authorBotId: TaskAgentId.make("b1"),
          authorName: "磐石",
          authorSlug: "architect",
          text: "我先说架构结论",
          createdAt: IsoDateTime.make("2026-12-25T00:00:01.000Z"),
        },
      ],
      "b2",
    );
    expect(history).toContain("[Owner (User)]: 开始评审");
    expect(history).toContain("[磐石 (@architect)]: 我先说架构结论");
    expect(history).not.toContain("旧卡片不应进入上下文");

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
            createdAt: IsoDateTime.make("2026-12-25T00:00:00.000Z"),
          },
          {
            id: TrimmedNonEmptyString.make("m2"),
            roomId: "room-1" as never,
            seq: 2,
            kind: "bot",
            authorBotId: TaskAgentId.make("b1"),
            authorName: "磐石",
            authorSlug: "architect",
            text: "我先说架构结论",
            createdAt: IsoDateTime.make("2026-12-25T00:00:01.000Z"),
          },
        ],
        "b1",
      ),
    ).toContain("1. 磐石 (@architect) (you): 我先说架构结论");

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
        joinedAt: IsoDateTime.make("2026-12-25T00:00:00.000Z"),
      },
      {
        botId: memberBot.agent.id,
        name: TrimmedNonEmptyString.make("小熊猫"),
        slug: TrimmedNonEmptyString.make("writer"),
        role: "member" as const,
        enabled: true,
        joinedAt: IsoDateTime.make("2026-12-25T00:00:00.000Z"),
      },
    ];
    const prompt = buildBotRoomSystemPrompt({
      roomTitle: "文档交付组",
      roomDescription: "协作打磨 PPT",
      bot: leadBot,
      botSlug: "lead",
      isLead: true,
      allowHandoff: true,
      members,
      memories: [],
      contextDigest: "",
    });
    expect(prompt).toContain("Do the work NOW, then reply ONCE");
    expect(prompt).toContain("Zero system/ticket jargon");
    expect(prompt).toContain("Writing `@TeammateName` in your reply ACTUALLY wakes that teammate");

    const turnPrompt = buildBotRoomTurnPrompt({
      systemPrompt: prompt,
      historyText: history,
      sinceOwnerText: "",
      botName: "小鲸鱼",
      botSlug: "lead",
    });
    expect(turnPrompt).toContain("<room_conversation>");
    expect(turnPrompt).toContain("Respond now as 小鲸鱼 (@lead)");
  });
});

function makeBot(
  id: string,
  name: string,
  instanceId: string,
  projectId: ProjectId,
  modelSelectionOverride?: ModelSelection,
): Bot {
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
        modelSelection: modelSelectionOverride ?? {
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

interface SimulatedAgentTurnInput {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly projectId: ProjectId;
  readonly prompt: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly modelSelection?: ModelSelection | undefined;
}

function makeRealThreadRoomHarness(options: {
  readonly bots: ReadonlyArray<Bot>;
  readonly attachmentsDir?: string | undefined;
  readonly providers?: ReadonlyArray<unknown> | undefined;
  readonly botThreadModelSelections?: ReadonlyMap<string, ModelSelection> | undefined;
  readonly runAgentTurn: (
    input: SimulatedAgentTurnInput,
  ) => Effect.Effect<{ readonly replyText: string; readonly failed?: boolean | undefined }>;
}) {
  return Effect.gen(function* () {
    const projectId = ProjectId.make("proj-room-1");
    const base = makeBotWorkspaceHarness({
      mode: "project-store",
      seedProjects: [{ id: projectId, title: "Evie", workspaceRoot: "/tmp/evie-room-test" }],
      seedBots: options.bots,
    });

    const eventsQueue = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const createdThreads: Array<{
      readonly threadId: ThreadId;
      readonly title: string;
      readonly projectId: ProjectId;
      readonly sidebarHidden: boolean;
      readonly modelSelection?: ModelSelection | undefined;
    }> = [];
    const stoppedThreadIds: ThreadId[] = [];
    const recordsByThread = new Map<
      string,
      {
        status: "running" | "completed" | "failed" | "cancelled";
        assistantText: string;
        errorMessage?: string | undefined;
      }
    >();

    const botServiceLayer = Layer.succeed(BotService, {
      list: Effect.succeed(options.bots),
      memory: () => Effect.succeed([]),
    } as never);

    const threadLayer = Layer.succeed(ThreadManagementService, {
      streamDomainEvents: Stream.fromQueue(eventsQueue),
      dispatch: (command: {
        readonly type: string;
        readonly threadId: ThreadId;
        readonly title?: string;
        readonly projectId?: ProjectId;
        readonly sidebarHidden?: boolean;
        readonly modelSelection?: ModelSelection;
      }) =>
        Effect.sync(() => {
          if (command.type === "thread.create") {
            createdThreads.push({
              threadId: command.threadId,
              title: command.title ?? "",
              projectId: command.projectId ?? projectId,
              sidebarHidden: command.sidebarHidden === true,
              modelSelection: command.modelSelection,
            });
          }
          return { storedEvents: [] };
        }),
      forceStopThread: (input: { readonly threadId: ThreadId }) =>
        Effect.gen(function* () {
          stoppedThreadIds.push(input.threadId);
          const rec = recordsByThread.get(input.threadId);
          if (rec) rec.status = "cancelled";
          const nowUtc = yield* DateTime.now;
          yield* Queue.offer(eventsQueue, {
            type: "run.updated",
            threadId: input.threadId,
            payload: {
              id: RunId.make(`run-${input.threadId}`),
              status: "cancelled",
              requestedAt: nowUtc,
            },
          } as unknown as OrchestrationV2DomainEvent);
          return {};
        }),
      sendToThread: (input: {
        readonly threadId: ThreadId;
        readonly projectId: ProjectId;
        readonly text: string;
        readonly attachments: ReadonlyArray<ChatAttachment>;
        readonly modelSelection?: ModelSelection;
      }) =>
        Effect.gen(function* () {
          const meta = createdThreads.find((t) => t.threadId === input.threadId);
          recordsByThread.set(input.threadId, {
            status: "running",
            assistantText: "",
          });
          yield* Effect.forkDetach(
            options
              .runAgentTurn({
                threadId: input.threadId,
                title: meta?.title ?? "",
                projectId: input.projectId,
                prompt: input.text,
                attachments: input.attachments,
                modelSelection: input.modelSelection,
              })
              .pipe(
                Effect.tap((outcome) =>
                  Effect.gen(function* () {
                    const current = recordsByThread.get(input.threadId);
                    if (current?.status === "cancelled") return;
                    const finalStatus = outcome.failed ? "failed" : "completed";
                    recordsByThread.set(input.threadId, {
                      status: finalStatus,
                      assistantText: outcome.failed ? "" : outcome.replyText,
                      ...(outcome.failed ? { errorMessage: outcome.replyText } : {}),
                    });
                    const nowUtc = yield* DateTime.now;
                    yield* Queue.offer(eventsQueue, {
                      type: "run.updated",
                      threadId: input.threadId,
                      payload: {
                        id: RunId.make(`run-${input.threadId}`),
                        status: finalStatus,
                        requestedAt: nowUtc,
                      },
                    } as unknown as OrchestrationV2DomainEvent);
                  }),
                ),
              ),
          );
          return { delivery: "started" };
        }),
      getThreadRecords: (threadId: ThreadId) =>
        Effect.gen(function* () {
          const botChatSelection = options.botThreadModelSelections?.get(threadId);
          const rec = recordsByThread.get(threadId);
          const nowUtc = yield* DateTime.now;
          const runId = RunId.make(`run-${threadId}`);
          if (!rec) {
            return {
              ...(botChatSelection ? { thread: { modelSelection: botChatSelection } } : {}),
              runs: [],
              messages: [],
              turnItems: [],
              providerTurns: [],
            };
          }
          const assistantMsgId = MessageId.make(`msg-${threadId}`);
          return {
            runs: [
              {
                id: runId,
                threadId,
                status: rec.status,
                ordinal: 1,
                requestedAt: nowUtc,
                startedAt: nowUtc,
                completedAt: rec.status === "running" ? null : nowUtc,
              },
            ],
            messages: rec.assistantText
              ? [
                  {
                    id: assistantMsgId,
                    threadId,
                    runId,
                    role: "assistant",
                    text: rec.assistantText,
                    attachments: [],
                    streaming: false,
                    createdAt: nowUtc,
                    updatedAt: nowUtc,
                  },
                ]
              : [],
            turnItems: rec.assistantText
              ? [
                  {
                    id: `item-${threadId}`,
                    threadId,
                    runId,
                    type: "assistant_message",
                    messageId: assistantMsgId,
                    text: rec.assistantText,
                    ordinal: 1,
                    status: "completed",
                    streaming: false,
                    startedAt: nowUtc,
                    completedAt: nowUtc,
                    updatedAt: nowUtc,
                  },
                ]
              : rec.errorMessage
                ? [
                    {
                      id: `err-${threadId}`,
                      threadId,
                      runId,
                      type: "error",
                      message: rec.errorMessage,
                      ordinal: 1,
                      status: "failed",
                      startedAt: nowUtc,
                      completedAt: nowUtc,
                      updatedAt: nowUtc,
                    },
                  ]
                : [],
            providerTurns: [],
          };
        }),
    } as never);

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
          threadLayer,
          providerLayer,
          serverConfigLayer,
        ),
      ),
    );

    return {
      layer,
      createdThreads,
      stoppedThreadIds,
    };
  });
}

describe("BotRoomService Pure-Dialogue Real Agent Execution & @mention Relay", () => {
  it.effect(
    "direct @specialist executes a real hidden agent turn and posts ONE complete untruncated Markdown review with zero card soup",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);
        const penguin = makeBot("bot:penguin", "材料把关·小企鹅", "antigravity", projectId);

        const fullReviewReport = [
          "## 一、专项复查结论：FAIL（共揪出 6 处口号与数字排比套话）",
          "",
          "我已把 `v3（31页）.pptx` 从头到尾逐页核对完毕，原文件保持未动，具体问题与朴素工程替换稿如下：",
          "",
          "1. **P02 开篇总纲**：将“三大路径赋能年度突破”改为“围绕平台化共用、模具降本与触感一致性三件事推进”。",
          "2. **P05 架构导语**：将“四个核心抓手”改为具体工程输入条件与接口约束。",
          "3. **P18 总结页**：删除空洞口号，直接列出失效率与温升实测阈值。",
          "",
          "详细复查清单见 `/Users/demo/v3_slogan_audit_report.md`。",
        ].join("\n");

        const turns: SimulatedAgentTurnInput[] = [];
        const harness = yield* makeRealThreadRoomHarness({
          bots: [whale, panda, penguin],
          runAgentTurn: (turn) =>
            Effect.sync(() => {
              turns.push(turn);
              return { replyText: fullReviewReport };
            }),
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "文档交付组",
            memberBotIds: [whale.agent.id, panda.agent.id, penguin.agent.id],
            leadBotId: whale.agent.id,
          });
          // Full reasoning depth preserved by default (`fastChat: false`).
          expect(created.room.fastChat).toBe(false);

          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make(
              "@材料把关·小企鹅 我比较讨厌大字报一样的口号，你再仔细检查一下 v3",
            ),
          });
          yield* rooms.waitForIdle(created.room.id);

          // Strictly 1 hidden real agent thread ran (ONLY Penguin, never Lead or Panda).
          expect(turns).toHaveLength(1);
          expect(harness.createdThreads).toHaveLength(1);
          expect(harness.createdThreads[0]?.sidebarHidden).toBe(true);
          expect(isRoomTurnThreadId(harness.createdThreads[0]!.threadId)).toBe(true);

          const detail = yield* rooms.get({ roomId: created.room.id });
          expect(detail?.works).toEqual([]);
          // Strictly 2 messages in room: 1 human + 1 complete, untruncated Bot reply!
          expect(detail?.messages).toHaveLength(2);
          const botMsg = detail!.messages[1]!;
          expect(botMsg.kind).toBe("bot");
          expect(botMsg.authorBotId).toBe(penguin.agent.id);
          expect(botMsg.text).toBe(fullReviewReport);
          expect(botMsg.workThreadId).toBe(harness.createdThreads[0]!.threadId);
          expect(botMsg.workStartedAt).toBeTruthy();
          expect(botMsg.workCompletedAt).toBeTruthy();
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "coordinates end-to-end PPT workflow via clean single-baton @mention relay (Lead -> Writer -> Reviewer) without duplicate delivery",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);
        const penguin = makeBot("bot:penguin", "材料把关·小企鹅", "antigravity", projectId);

        const speakerOrder: string[] = [];
        const harness = yield* makeRealThreadRoomHarness({
          bots: [whale, panda, penguin],
          runAgentTurn: (turn) =>
            Effect.sync(() => {
              speakerOrder.push(turn.title);
              if (turn.title.includes("小鲸鱼")) {
                return {
                  replyText:
                    "收到，我们先把开篇和章节标题里的排比口号全部清掉。@材料主笔·小熊猫 请基于 v3 改出朴素工程口吻的 v4 并交小企鹅复核。",
                };
              }
              if (turn.title.includes("小熊猫")) {
                return {
                  replyText:
                    "已完成全册 6 处口号改写并另存为 [v4.pptx](/tmp/v4.pptx)，原文件未动。@材料把关·小企鹅 请做终审把关。",
                };
              }
              // Reviewer delivers final result WITHOUT @-mentioning teammates -> relay finishes cleanly!
              return {
                replyText:
                  "终审通过（PASS）：[v4.pptx](/tmp/v4.pptx) 全册 31 页已无口号与数字排比套话，小熊猫改写后的工程表述准确，可直接审阅定稿。",
              };
            }),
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
            text: TrimmedNonEmptyString.make("把 PPT 里的口号全部改完并复核交付"),
          });
          yield* rooms.waitForIdle(created.room.id);

          expect(speakerOrder).toEqual([
            "文档交付组 · 项目经理·小鲸鱼",
            "文档交付组 · 材料主笔·小熊猫",
            "文档交付组 · 材料把关·小企鹅",
          ]);

          const detail = yield* rooms.get({ roomId: created.room.id });
          expect(detail?.messages.map((m) => m.authorName)).toEqual([
            "Owner",
            "项目经理·小鲸鱼",
            "材料主笔·小熊猫",
            "材料把关·小企鹅",
          ]);
          expect(detail?.messages.every((m) => m.kind === "human" || m.kind === "bot")).toBe(true);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "@all runs Lead first then members without secondary @mention ping-pong and suppresses peer restatements",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const panda = makeBot("bot:panda", "材料主笔·小熊猫", "antigravity", projectId);
        const penguin = makeBot("bot:penguin", "材料把关·小企鹅", "antigravity", projectId);

        const ranTitles: string[] = [];
        const harness = yield* makeRealThreadRoomHarness({
          bots: [whale, panda, penguin],
          runAgentTurn: (turn) =>
            Effect.sync(() => {
              ranTitles.push(turn.title);
              if (turn.title.includes("小鲸鱼")) {
                return { replyText: "建议统一采用朴素工程大白话，不搞排比口号。" };
              }
              if (turn.title.includes("小熊猫")) {
                // Merely restates Lead's sentence -> suppressed by anti-restatement!
                return { replyText: "我同意建议统一采用朴素工程大白话，不搞排比口号！" };
              }
              // Even though Penguin mentions @小熊猫 inside @all, allowHandoff=false prevents ping-pong.
              return { replyText: "补充一点：备注栏里的缩写也要统一，@材料主笔·小熊猫 留意即可。" };
            }),
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "文档交付组",
            memberBotIds: [panda.agent.id, whale.agent.id, penguin.agent.id],
            leadBotId: whale.agent.id,
          });

          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("@all 大家对齐一下行文原则"),
          });
          yield* rooms.waitForIdle(created.room.id);

          expect(ranTitles).toEqual([
            "文档交付组 · 项目经理·小鲸鱼",
            "文档交付组 · 材料主笔·小熊猫",
            "文档交付组 · 材料把关·小企鹅",
          ]);
          const detail = yield* rooms.get({ roomId: created.room.id });
          // Panda's duplicate restatement was suppressed; only Lead and Penguin posted novel replies.
          expect(detail?.messages.map((m) => m.authorName)).toEqual([
            "Owner",
            "项目经理·小鲸鱼",
            "材料把关·小企鹅",
          ]);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "streams activeTurns while running and force-stops the underlying agent thread on stop() or owner preemption",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const penguin = makeBot("bot:penguin", "材料把关·小企鹅", "antigravity", projectId);
        const turnStarted = yield* Deferred.make<void>();
        const neverFinishes = yield* Deferred.make<void>();

        const harness = yield* makeRealThreadRoomHarness({
          bots: [penguin],
          runAgentTurn: () =>
            Deferred.succeed(turnStarted, undefined).pipe(
              Effect.andThen(Deferred.await(neverFinishes)),
              Effect.as({ replyText: "should not complete" }),
            ),
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "打断测试群",
            memberBotIds: [penguin.agent.id],
            leadBotId: penguin.agent.id,
          });

          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("开始深度复查"),
          });
          yield* Deferred.await(turnStarted);

          const liveDetail = yield* rooms.get({ roomId: created.room.id });
          expect(liveDetail?.room.runtime.active).toBe(true);
          expect(liveDetail?.room.runtime.activeTurns).toHaveLength(1);
          expect(liveDetail?.room.runtime.activeTurns?.[0]?.botId).toBe(penguin.agent.id);
          const runningThreadId = liveDetail!.room.runtime.activeTurns![0]!.threadId;

          const stopped = yield* rooms.stop(created.room.id);
          expect(stopped.stoppedCount).toBeGreaterThanOrEqual(1);
          yield* rooms.waitForIdle(created.room.id);

          expect(harness.stoppedThreadIds).toContain(runningThreadId);
          const settledDetail = yield* rooms.get({ roomId: created.room.id });
          expect(settledDetail?.room.runtime.active).toBe(false);
          expect(settledDetail?.room.runtime.activeTurns).toEqual([]);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "filters out legacy proposal/work_card/work rows from existing SQLite rooms and upgrades truncated 240-char delivery stubs to full saved reports",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const penguin = makeBot("bot:penguin", "材料把关·小企鹅", "antigravity", projectId);

        const harness = yield* makeRealThreadRoomHarness({
          bots: [penguin],
          runAgentTurn: () => Effect.succeed({ replyText: "ok" }),
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const sql = yield* SqlClient.SqlClient;
          const created = yield* rooms.create({
            title: "历史迁移群",
            memberBotIds: [penguin.agent.id],
            leadBotId: penguin.agent.id,
          });

          const fullSavedReport =
            "## 一、完整专项复查报告\n\n- **结论**：FAIL\n- **第 2 页**：去掉排比口号，改为具体工程指标说明。";

          yield* sql`
            INSERT INTO bot_room_works (
              id, room_id, batch_id, dispatch_key, target_bot_id, target_bot_name,
              requested_by_bot_id, requested_by_name, kind, title, brief, status, gate_reason,
              task_id, thread_id, summary, output, error_text, follow_up_of, attempt,
              started_at, completed_at, created_at, updated_at
            ) VALUES (
              'rwork-legacy-1', ${created.room.id}, NULL, 'd-legacy-1',
              ${penguin.agent.id}, ${penguin.agent.name}, NULL, NULL,
              'research', '专项复查v3', 'brief', 'done', NULL,
              'task-1', 'thread-legacy-run', 'truncated stub', ${fullSavedReport}, NULL, NULL, 1,
              '2026-12-28T09:00:00.000Z', '2026-12-28T09:22:38.000Z',
              '2026-12-28T09:00:00.000Z', '2026-12-28T09:22:38.000Z'
            )
          `;

          // Insert legacy proposal, work_card, work, and truncated bot delivery rows directly into SQLite.
          yield* sql`
            INSERT INTO bot_room_messages (id, room_id, seq, kind, author_bot_id, author_name, author_slug, text, metadata_json, hidden_reason, created_at)
            VALUES
              ('m-prop', ${created.room.id}, 1, 'proposal', ${penguin.agent.id}, ${penguin.agent.name}, 'penguin', '待确认卡片', '{}', NULL, '2026-12-28T09:00:00.000Z'),
              ('m-wcard', ${created.room.id}, 2, 'work_card', ${penguin.agent.id}, ${penguin.agent.name}, 'penguin', '旧横幅', '{}', NULL, '2026-12-28T09:01:00.000Z'),
              ('m-work', ${created.room.id}, 3, 'work', ${penguin.agent.id}, ${penguin.agent.name}, 'penguin', '灰色横幅', '{"workId":"rwork-legacy-1"}', NULL, '2026-12-28T09:02:00.000Z'),
              ('m-bot-stub', ${created.room.id}, 4, 'bot', ${penguin.agent.id}, ${penguin.agent.name}, 'penguin', '## 一、完整专项复查报告 - 结论：FAIL…', '{"workId":"rwork-legacy-1"}', NULL, '2026-12-28T09:22:38.000Z')
          `;

          const detail = yield* rooms.get({ roomId: created.room.id });
          // Zero legacy card rows returned; only the upgraded pure dialogue Bot message!
          expect(detail?.messages).toHaveLength(1);
          expect(detail?.messages[0]?.id).toBe("m-bot-stub");
          expect(detail?.messages[0]?.text).toBe(fullSavedReport);
          expect(detail?.messages[0]?.workThreadId).toBe("thread-legacy-run");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "persists pasted images and uploaded files into room storage and forwards full ChatAttachments to real agent turns",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const attachmentsDir = yield* fs.makeTempDirectoryScoped({
            prefix: "evie-bot-room-att-test-",
          });

          const projectId = ProjectId.make("proj-room-1");
          const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);

          const pngBytes = Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            "base64",
          );
          const pngDataUrl = `data:image/png;base64,${pngBytes.toString("base64")}`;

          const pendingFileId = ChatAttachmentId.make(
            "pending-11111111-1111-4111-8111-111111111111-md",
          );
          const fileContent = "# 年度开关规划要点\n保持工程朴素表达";
          const fileBytes = Buffer.from(fileContent, "utf8");
          yield* fs.writeFile(path.join(attachmentsDir, `${pendingFileId}.md`), fileBytes);

          const turns: SimulatedAgentTurnInput[] = [];
          const harness = yield* makeRealThreadRoomHarness({
            bots: [whale],
            attachmentsDir,
            runAgentTurn: (turn) =>
              Effect.sync(() => {
                turns.push(turn);
                return { replyText: "已读取截图与文档，内容核对无误。" };
              }),
          });

          yield* Effect.gen(function* () {
            const rooms = yield* BotRoomService;
            const created = yield* rooms.create({
              title: "附件测试群",
              memberBotIds: [whale.agent.id],
              leadBotId: whale.agent.id,
            });

            const afterSend = yield* rooms.sendMessage({
              roomId: created.room.id,
              text: "请结合附件核对",
              attachments: [
                {
                  type: "image",
                  name: "slide.png",
                  mimeType: "image/png",
                  sizeBytes: pngBytes.byteLength,
                  dataUrl: pngDataUrl,
                },
                {
                  type: "file",
                  id: pendingFileId,
                  name: "规划要点.md",
                  mimeType: "text/markdown",
                  sizeBytes: fileBytes.byteLength,
                },
              ],
            });
            yield* rooms.waitForIdle(created.room.id);

            const humanMsg = afterSend.messages.find((m) => m.kind === "human")!;
            expect(humanMsg.attachments).toHaveLength(2);
            const imgRel = attachmentRelativePath(humanMsg.attachments![0]!);
            const fileRel = attachmentRelativePath(humanMsg.attachments![1]!);
            expect(
              Buffer.from(yield* fs.readFile(path.join(attachmentsDir, imgRel!))).equals(pngBytes),
            ).toBe(true);
            expect(
              Buffer.from(yield* fs.readFile(path.join(attachmentsDir, fileRel!))).equals(
                fileBytes,
              ),
            ).toBe(true);

            expect(turns).toHaveLength(1);
            expect(turns[0]!.attachments).toHaveLength(2);
            expect(turns[0]!.prompt).toContain("保持工程朴素表达");
          }).pipe(Effect.provide(harness.layer));
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "supports voice fallback retry and startup crash recovery when ThreadManagementService is absent",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const whale = makeBot("bot:whale", "项目经理·小鲸鱼", "antigravity", projectId);
        const base = makeBotWorkspaceHarness({
          mode: "project-store",
          seedProjects: [{ id: projectId, title: "Evie", workspaceRoot: "/tmp/evie-room-test" }],
          seedBots: [whale],
        });

        let calls = 0;
        const voiceInputs: BotVoiceSpeakInput[] = [];
        const voiceLayer = Layer.succeed(BotVoiceService, {
          speak: (input): Effect.Effect<BotVoiceSpeakResult, TaskError> => {
            calls += 1;
            voiceInputs.push(input);
            if (calls === 1) {
              return Effect.fail(
                new TaskError({ message: "timed out", code: "bot_voice_timeout" }),
              );
            }
            return Effect.succeed({
              text: "重试并恢复成功。",
              model: "antigravity:carbon",
              durationMs: 8,
              estimatedCostUsd: 0.001,
            });
          },
        });
        const botLayer = Layer.succeed(BotService, {
          list: Effect.succeed([whale]),
          memory: () => Effect.succeed([]),
        } as never);
        const layer = BotRoomServiceLive.pipe(
          Layer.provideMerge(Layer.mergeAll(base.toolLayer, botLayer, voiceLayer)),
        );

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const sql = yield* SqlClient.SqlClient;
          const created = yield* rooms.create({
            title: "恢复测试群",
            memberBotIds: [whale.agent.id],
            leadBotId: whale.agent.id,
          });

          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: "你好",
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(calls).toBe(2);
          expect(voiceInputs[0]?.reasoningMode).toBe("preserve");

          // Simulate interrupted turn before Bot reply -> recover auto-resumes once!
          yield* sql`
            INSERT INTO bot_room_messages (id, room_id, seq, kind, author_bot_id, author_name, author_slug, text, metadata_json, hidden_reason, created_at)
            VALUES ('m-human-2', ${created.room.id}, 10, 'human', NULL, 'Owner', NULL, '重启前的问题', '{}', NULL, '2026-12-28T10:00:00.000Z')
          `;
          const payload = JSON.stringify({
            kind: "room_turn",
            resumeCount: 0,
            triggerKey: "human:m-human-2",
            ownerText: "重启前的问题",
          });
          yield* sql`
            UPDATE bot_rooms
            SET in_flight_since = '2026-12-28T10:00:01.000Z', in_flight_payload_json = ${payload}
            WHERE id = ${created.room.id}
          `;
          yield* rooms.recover;
          yield* rooms.waitForIdle(created.room.id);

          expect(calls).toBe(3);
          const detail = yield* rooms.get({ roomId: created.room.id });
          expect(detail?.messages.some((m) => m.text.includes("正在接上刚才的对话"))).toBe(true);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "preserves Lead-first member ordering, supports @everyone / @全员 fanout, and merges Reply-to targets with inline @mentions while ignoring quoted headers",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        // Lead's ID sorts alphabetically AFTER alpha & beta so SQLite tie-breaking is exercised.
        const leadZebra = makeBot("bot:zebra", "首席幕僚", "antigravity", projectId);
        const memberAlpha = makeBot("bot:alpha", "VAVE 降本专家", "antigravity", projectId);
        const memberBeta = makeBot("bot:beta", "材料主笔·小熊猫", "antigravity", projectId);

        const spokenTitles: string[] = [];
        const harness = yield* makeRealThreadRoomHarness({
          bots: [memberAlpha, memberBeta, leadZebra],
          runAgentTurn: (turn) =>
            Effect.sync(() => {
              spokenTitles.push(turn.title);
              return { replyText: `[${turn.title}] 核查无误，给出独立专业结论。` };
            }),
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const created = yield* rooms.create({
            title: "排序与路由群",
            memberBotIds: [leadZebra.agent.id, memberAlpha.agent.id, memberBeta.agent.id],
          });

          // Lead stays #1 in room.members despite bot:zebra > bot:alpha alphabetically.
          expect(created.room.members.map((m) => m.botId)).toEqual([
            leadZebra.agent.id,
            memberAlpha.agent.id,
            memberBeta.agent.id,
          ]);

          // 1. Manual @everyone wakes all 3 Bots sequentially starting with Lead.
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("@everyone 请各自给出简短评审"),
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(spokenTitles).toEqual([
            "排序与路由群 · 首席幕僚",
            "排序与路由群 · VAVE 降本专家",
            "排序与路由群 · 材料主笔·小熊猫",
          ]);

          // 2. Reply-to Lead (`mentionedBotIds: [leadZebra]`) with quoted `@材料主笔·小熊猫` in header
          //    AND inline `@VAVE 降本专家` in reply body wakes Lead + VAVE (ignoring quoted Panda).
          spokenTitles.length = 0;
          yield* rooms.sendMessage({
            roomId: created.room.id,
            mentionedBotIds: [leadZebra.agent.id],
            text: TrimmedNonEmptyString.make(
              "> 回复 首席幕僚：刚才 @材料主笔·小熊猫 提到排比句\n\n同意，请 @VAVE 降本专家 也补一条 BOM 结论",
            ),
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(spokenTitles).toEqual(["排序与路由群 · 首席幕僚", "排序与路由群 · VAVE 降本专家"]);

          // 3. Attachment-only Reply-to (`> 回复 ...` with no trailing `\n\n`) still strips quoted @mentions.
          spokenTitles.length = 0;
          yield* rooms.sendMessage({
            roomId: created.room.id,
            mentionedBotIds: [leadZebra.agent.id],
            text: TrimmedNonEmptyString.make("> 回复 首席幕僚：请看 @材料主笔·小熊猫 的初稿"),
          });
          yield* rooms.waitForIdle(created.room.id);
          expect(spokenTitles).toEqual(["排序与路由群 · 首席幕僚"]);

          // 4. Promoting memberBeta to Room Lead re-orders memberBeta to #1 with single `role: "lead"`.
          const promoted = yield* rooms.update({
            roomId: created.room.id,
            leadBotId: memberBeta.agent.id,
          });
          expect(promoted.leadBotId).toBe(memberBeta.agent.id);
          expect(promoted.members.map((m) => [m.botId, m.role])).toEqual([
            [memberBeta.agent.id, "lead"],
            [leadZebra.agent.id, "member"],
            [memberAlpha.agent.id, "member"],
          ]);

          // 5. Removing the current Lead promotes the next remaining member in original join order cleanly.
          const afterRemoveLead = yield* rooms.removeMember({
            roomId: created.room.id,
            botId: memberBeta.agent.id,
          });
          expect(afterRemoveLead.leadBotId).toBe(leadZebra.agent.id);
          expect(afterRemoveLead.members.map((m) => [m.botId, m.role])).toEqual([
            [leadZebra.agent.id, "lead"],
            [memberAlpha.agent.id, "member"],
          ]);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it("smart fast-chat classifier lowers only brief casual/status turns and preserves single-Bot depth for work, files, and @handoff relays", () => {
    // 1. fastChat OFF -> always preserve even for short greetings.
    expect(
      resolveBotRoomTurnReasoningMode({
        fastChatEnabled: false,
        isHandoffRelay: false,
        ownerText: "在吗",
        attachmentCount: 0,
      }),
    ).toBe("preserve");

    const memberTokens = ["项目经理", "毒舌审稿", "材料笔杆子", "竞品侦探", "材料把关·小企鹅"];

    // 2. fastChat ON + brief casual / status questions (including Bot names containing work words & no-space CJK) -> low.
    for (const casual of [
      "在吗",
      "谢谢，辛苦了",
      "@项目经理 当前工作谁在做，为什么显示没动作了",
      "@项目经理 为什么没有继续",
      "@毒舌审稿 你现在是什么模型？",
      "@材料把关·小企鹅在吗",
      "Hey team, what's the status?",
    ]) {
      expect(
        resolveBotRoomTurnReasoningMode({
          fastChatEnabled: true,
          isHandoffRelay: false,
          ownerText: casual,
          attachmentCount: 0,
          memberTokens,
        }),
        `casual turn "${casual}"`,
      ).toBe("low");
    }

    // 3. fastChat ON + real work intents / versions / paths / depth keywords / multi-line (even without CJK space) -> preserve.
    for (const work of [
      "@毒舌审稿 复审 v9",
      "@毒舌审稿帮我复审v9",
      "@材料笔杆子 按清单修改一版",
      "@竞品侦探 核查一下理想 L9 的参数",
      "帮我检查一下 /Users/demo/report.pptx",
      "继续",
      "同意，按你说的改吧",
      "Review this PR and fix the failing tests",
      "第一条先改封面\n第二条补齐备注",
    ]) {
      expect(
        resolveBotRoomTurnReasoningMode({
          fastChatEnabled: true,
          isHandoffRelay: false,
          ownerText: work,
          attachmentCount: 0,
          memberTokens,
        }),
        `work turn "${work}"`,
      ).toBe("preserve");
    }

    // 4. fastChat ON + attachments -> always preserve even with short/empty text.
    expect(
      resolveBotRoomTurnReasoningMode({
        fastChatEnabled: true,
        isHandoffRelay: false,
        ownerText: "看看",
        attachmentCount: 1,
      }),
    ).toBe("preserve");

    // 5. fastChat ON + teammate @handoff relay -> always preserve even if owner originally asked a status question.
    expect(
      resolveBotRoomTurnReasoningMode({
        fastChatEnabled: true,
        isHandoffRelay: true,
        ownerText: "@项目经理 当前工作谁在做，为什么显示没动作了",
        attachmentCount: 0,
      }),
    ).toBe("preserve");
  });

  it.effect(
    "smart fast-chat uses low for casual status queries, restores each Bot's configured single-Bot tier (incl. 1:1 composer picks & GPT xhigh) on work and @handoff relays, and migrates legacy rooms to fastChat=false",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("proj-room-1");
        const pm = makeBot("bot:pm", "项目经理", "antigravity", projectId, {
          instanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
          options: [{ id: "thought_level", value: "medium" }],
        });
        const reviewer = makeBot("bot:reviewer", "毒舌审稿", "codex", projectId, {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.3-astra",
          options: [{ id: "reasoningEffort", value: "high" }],
        });
        // Simulate user raising 毒舌审稿's 1:1 chat composer from `high` to `xhigh`.
        const reviewerComposerSelection: ModelSelection = {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.3-astra",
          options: [{ id: "reasoningEffort", value: "xhigh" }],
        };

        const providers = [
          {
            instanceId: ProviderInstanceId.make("antigravity"),
            driver: "antigravity",
            models: [
              {
                slug: "gemini-4-neon",
                capabilities: {
                  optionDescriptors: [
                    {
                      id: "thought_level",
                      type: "select",
                      role: "reasoning",
                      options: [{ id: "low" }, { id: "medium" }, { id: "high" }, { id: "xhigh" }],
                    },
                  ],
                },
              },
            ],
          },
          {
            instanceId: ProviderInstanceId.make("codex"),
            driver: "codex",
            models: [
              {
                slug: "gpt-6.3-astra",
                capabilities: {
                  optionDescriptors: [
                    {
                      id: "reasoningEffort",
                      type: "select",
                      role: "reasoning",
                      options: [{ id: "low" }, { id: "medium" }, { id: "high" }, { id: "xhigh" }],
                    },
                  ],
                },
              },
            ],
          },
        ] as const;

        const seenTurns: Array<{
          readonly title: string;
          readonly modelSelection: ModelSelection | undefined;
        }> = [];
        const harness = yield* makeRealThreadRoomHarness({
          bots: [pm, reviewer],
          providers,
          botThreadModelSelections: new Map([[reviewer.threadId, reviewerComposerSelection]]),
          runAgentTurn: (turn) =>
            Effect.sync(() => {
              seenTurns.push({ title: turn.title, modelSelection: turn.modelSelection });
              if (turn.title.includes("项目经理")) {
                return {
                  replyText: "现在停在交接空档，我马上让 @毒舌审稿 复审 v9。",
                };
              }
              return {
                replyText: "已完成 v9 独立复审，结论 PASS。",
              };
            }),
        });

        yield* Effect.gen(function* () {
          const rooms = yield* BotRoomService;
          const sql = yield* SqlClient.SqlClient;

          const created = yield* rooms.create({
            title: "文档交付组",
            memberBotIds: [pm.agent.id, reviewer.agent.id],
            leadBotId: pm.agent.id,
          });
          expect(created.room.fastChat).toBe(false);

          // Simulate a legacy room migrated from 057 with fast_chat = 1, then run migration 059.
          yield* sql`UPDATE bot_rooms SET fast_chat = 1 WHERE id = ${created.room.id}`;
          yield* BotRoomFastChatDefaultOffMigration;
          const migrated = yield* rooms.get({ roomId: created.room.id });
          expect(migrated?.room.fastChat).toBe(false);

          // Turn ON smart fast chat explicitly.
          const updated = yield* rooms.update({
            roomId: created.room.id,
            fastChat: true,
          });
          expect(updated.fastChat).toBe(true);

          // 1. Casual status question to PM -> PM runs at `low`, then @handoff relay to 毒舌审稿
          //    automatically restores 毒舌审稿's 1:1 configured `xhigh` (NOT `low`)!
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("@项目经理 当前工作谁在做，为什么显示没动作了"),
          });
          yield* rooms.waitForIdle(created.room.id);

          expect(seenTurns).toHaveLength(2);
          expect(seenTurns[0]?.title).toContain("项目经理");
          expect(seenTurns[0]?.modelSelection?.options).toEqual([
            { id: "thought_level", value: "low" },
          ]);
          expect(seenTurns[1]?.title).toContain("毒舌审稿");
          expect(seenTurns[1]?.modelSelection).toEqual(reviewerComposerSelection);

          // 2. Direct work message to PM (`medium` single-Bot config) & reviewer (`xhigh`) under fastChat=true ->
          //    each Bot runs at its OWN configured single-Bot tier (`medium` / `xhigh`), neither downgraded to `low`.
          seenTurns.length = 0;
          yield* rooms.sendMessage({
            roomId: created.room.id,
            text: TrimmedNonEmptyString.make("@项目经理 请复查这份 v9 报告并交付"),
          });
          yield* rooms.waitForIdle(created.room.id);

          expect(seenTurns[0]?.title).toContain("项目经理");
          expect(seenTurns[0]?.modelSelection?.options).toEqual([
            { id: "thought_level", value: "medium" },
          ]);
          expect(seenTurns[1]?.title).toContain("毒舌审稿");
          expect(seenTurns[1]?.modelSelection).toEqual(reviewerComposerSelection);
        }).pipe(Effect.provide(harness.layer));
      }),
  );
});
