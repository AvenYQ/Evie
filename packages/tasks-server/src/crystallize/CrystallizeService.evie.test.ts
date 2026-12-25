import { expect, it } from "@effect/vitest";
import {
  MessageId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadManagementService } from "../../../../apps/server/src/extensionApi.ts";
import { BotService } from "../bots/BotService.ts";
import { createTempBotDir, makeBotWorkspaceHarness } from "../bots/BotWorkspaceService.testkit.ts";
import { PromptAppServiceLive } from "../promptApps/PromptAppService.ts";
import {
  CrystallizeService,
  CrystallizeServiceLive,
  evaluateCrystallizeChecklist,
} from "./CrystallizeService.ts";

it("evaluateCrystallizeChecklist blocks missing fields and unverified quotes", () => {
  const bad = evaluateCrystallizeChecklist(
    {
      kind: "bot_memory",
      title: TrimmedNonEmptyString.make("Keep fork isolated"),
      body: TrimmedNonEmptyString.make("Put all Evie code in weft/ and tasks-*"),
      reason: TrimmedNonEmptyString.make("Avoid upstream merge conflicts"),
      sources: [
        {
          kind: "thread_message",
          quote: TrimmedNonEmptyString.make("fabricated quote"),
          messageId: MessageId.make("m1"),
          threadId: ThreadId.make("t1"),
        },
      ],
    },
    new Map([["0", false]]),
  );

  expect(bad.ok).toBe(false);
  expect(bad.issues.some((i) => i.field === "botId")).toBe(true);
  expect(bad.issues.some((i) => i.code === "unverified_quote")).toBe(true);
});

it.effect(
  "validates quotes against thread messages and commits to bot_memory, skill, prompt_app, and automation",
  () =>
    Effect.gen(function* () {
      const projectRoot = createTempBotDir("evie-crystallize-proj-");
      const projectId = ProjectId.make("proj-crys-1");
      const botId = TaskAgentId.make("architect");
      const proposedCalls: Array<unknown> = [];

      const seedBot: Bot = {
        agent: {
          id: botId,
          projectId,
          name: "磐石",
          enabled: true,
          startStatuses: ["To Do"],
          startTags: ["bot:architect"],
          startRunStatuses: [],
          config: {
            instructions: "Minimal architecture.",
            modelSelection: {
              instanceId: ProviderInstanceId.make("codex"),
              model: "gpt-5.4",
            },
            readOnly: false,
          } as Bot["agent"]["config"],
          createdAt: "2026-12-25T00:00:00.000Z",
          updatedAt: "2026-12-25T00:00:00.000Z",
          archivedAt: null,
        },
        threadId: ThreadId.make("bot-chat:architect"),
        projectId,
        allowedProjectIds: [projectId],
        appearance: { shape: "circle", color: "coral", accessory: "none" },
        memoryMode: "evie",
        chatHasTasks: false,
        activeTaskRunThreadIds: [],
      };

      const harness = makeBotWorkspaceHarness({
        mode: "both",
        seedProjects: [{ id: projectId, title: "Evie", workspaceRoot: projectRoot }],
        seedBots: [seedBot],
      });

      const threadsLayer = Layer.succeed(ThreadManagementService, {
        getMessagesById: () =>
          Effect.succeed(
            new Map([
              [
                MessageId.make("msg-1"),
                {
                  id: MessageId.make("msg-1"),
                  role: "user",
                  text: "Always keep Bot Rooms in isolated tasks-server SQLite tables.",
                },
              ],
            ]),
          ),
      } as never);

      const botLayer = Layer.succeed(BotService, {
        memory: () =>
          Effect.succeed([
            {
              id: "locked-rule",
              owner: "user",
              text: "Locked user memory",
              projectId: null,
              source: "user",
              updatedAt: "2026-12-25T00:00:00.000Z",
            },
          ]),
        propose: (input: unknown) => {
          proposedCalls.push(input);
          return Effect.succeed({ id: "prop-1" });
        },
      } as never);

      const promptAppsLayer = PromptAppServiceLive.pipe(Layer.provideMerge(harness.layer));
      const layer = CrystallizeServiceLive.pipe(
        Layer.provideMerge(
          Layer.mergeAll(harness.toolLayer, promptAppsLayer, threadsLayer, botLayer),
        ),
      );

      yield* Effect.gen(function* () {
        const crys = yield* CrystallizeService;

        // Rejects unverified quote
        const badQuote = yield* crys.validate({
          kind: "skill",
          title: TrimmedNonEmptyString.make("Room Isolation"),
          body: TrimmedNonEmptyString.make("Store rooms outside threads."),
          reason: TrimmedNonEmptyString.make("Prevent mobile sync drift"),
          projectId,
          sources: [
            {
              kind: "thread_message",
              threadId: ThreadId.make("t-1"),
              messageId: MessageId.make("msg-1"),
              quote: TrimmedNonEmptyString.make("nonexistent fabricated text"),
            },
          ],
        });
        expect(badQuote.ok).toBe(false);
        expect(badQuote.issues.some((i) => i.code === "unverified_quote")).toBe(true);

        // Rejects overwriting locked user-owned memory id
        const lockedConflict = yield* crys.validate({
          kind: "bot_memory",
          title: TrimmedNonEmptyString.make("Try overwrite"),
          body: TrimmedNonEmptyString.make("Override locked rule"),
          reason: TrimmedNonEmptyString.make("Test guard"),
          botId,
          memoryId: TrimmedNonEmptyString.make("locked-rule"),
          sources: [
            {
              kind: "thread_message",
              threadId: ThreadId.make("t-1"),
              messageId: MessageId.make("msg-1"),
              quote: TrimmedNonEmptyString.make("isolated tasks-server SQLite tables"),
            },
          ],
        });
        expect(lockedConflict.ok).toBe(false);
        expect(lockedConflict.issues.some((i) => i.code === "conflict")).toBe(true);

        const validSource = [
          {
            kind: "thread_message" as const,
            threadId: ThreadId.make("t-1"),
            messageId: MessageId.make("msg-1"),
            quote: TrimmedNonEmptyString.make("isolated tasks-server SQLite tables"),
          },
        ];

        // 1. Commit bot_memory (goes to review proposal queue)
        const memCommit = yield* crys.commit({
          kind: "bot_memory",
          title: TrimmedNonEmptyString.make("Bot Rooms SQLite Isolation"),
          body: TrimmedNonEmptyString.make("Store Bot Rooms in isolated tasks-server tables."),
          reason: TrimmedNonEmptyString.make("Zero upstream orchestration drift"),
          botId,
          sources: validSource,
        });
        expect(memCommit.kind).toBe("bot_memory");
        expect(proposedCalls).toHaveLength(1);

        // 2. Commit skill
        const skillCommit = yield* crys.commit({
          kind: "skill",
          title: TrimmedNonEmptyString.make("Bot Room Architecture"),
          body: TrimmedNonEmptyString.make("Always isolate multi-bot group chats."),
          reason: TrimmedNonEmptyString.make("Reusable team guideline"),
          projectId,
          sources: validSource,
        });
        expect(skillCommit.kind).toBe("skill");
        expect(skillCommit.targetPath).toContain("SKILL.md");

        // 3. Commit prompt_app
        const appCommit = yield* crys.commit({
          kind: "prompt_app",
          title: TrimmedNonEmptyString.make("Room Kickoff"),
          body: TrimmedNonEmptyString.make("Discuss {{topic}} with the team."),
          reason: TrimmedNonEmptyString.make("Reusable kickoff template"),
          projectId,
          sources: validSource,
        });
        expect(appCommit.kind).toBe("prompt_app");
        expect(appCommit.targetPath).toContain(".evie/prompt-apps/");

        // 4. Commit automation (routine task)
        const autoCommit = yield* crys.commit({
          kind: "automation",
          title: TrimmedNonEmptyString.make("Weekly Room Hygiene"),
          body: TrimmedNonEmptyString.make("Archive inactive rooms."),
          reason: TrimmedNonEmptyString.make("Keep workspace tidy"),
          projectId,
          sources: validSource,
        });
        expect(autoCommit.kind).toBe("automation");
        expect(autoCommit.targetId).toContain("routine-");
      }).pipe(Effect.provide(layer));
    }),
);
