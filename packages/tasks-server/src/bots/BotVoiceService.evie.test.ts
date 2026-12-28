import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId, type ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  ProviderRegistry,
  ServerSettingsService,
  TextGeneration,
} from "../../../../apps/server/src/extensionApi.ts";
import { overrideBotReasoningSelection } from "./botReasoningSelection.ts";
import { BotVoiceService, BotVoiceServiceLive } from "./BotVoiceService.ts";

function makeTestBot(modelSelection?: Bot["agent"]["config"]["modelSelection"]): Bot {
  return {
    agent: {
      id: TaskAgentId.make("architect"),
      projectId: ProjectId.make("proj-1"),
      name: "磐石",
      enabled: true,
      startStatuses: ["To Do"],
      startTags: ["bot:architect"],
      startRunStatuses: [],
      config: {
        instructions: "Focus on minimal architecture.",
        modelSelection: modelSelection ?? {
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
    projectId: ProjectId.make("proj-1"),
    allowedProjectIds: [ProjectId.make("proj-1")],
    appearance: { shape: "circle", color: "coral", accessory: "none" },
    memoryMode: "evie",
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

it.effect(
  "BotVoiceService.speak preserves the Bot's exact configured model and xhigh reasoning options",
  () =>
    Effect.gen(function* () {
      let seenSelection: unknown = null;
      const textGenLayer = Layer.succeed(TextGeneration, {
        generateTranscriptionPostProcessing: (input: {
          readonly prompt: string;
          readonly modelSelection: unknown;
        }) => {
          seenSelection = input.modelSelection;
          return Effect.succeed({ transcription: "Keep it small and isolated." });
        },
      } as never);

      const settingsLayer = Layer.succeed(ServerSettingsService, {
        getSettings: Effect.succeed({ textGenerators: {} }),
      } as never);

      const layer = BotVoiceServiceLive.pipe(
        Layer.provide(Layer.mergeAll(textGenLayer, settingsLayer)),
      );

      const xhighBot = makeTestBot({
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
        options: [
          { id: "thought_level", value: "xhigh" },
          { id: "fastMode", value: true },
        ],
      });

      const result = yield* Effect.flatMap(BotVoiceService, (voice) =>
        voice.speak({
          bot: xhighBot,
          systemPrompt: "You are 小鲸鱼.",
          userPrompt: "打磨 PPT 呼吸感",
        }),
      ).pipe(Effect.provide(layer));

      expect(result.text).toBe("Keep it small and isolated.");
      expect(result.model).toBe("antigravity:gemini-4-neon");
      expect(result.estimatedCostUsd).toBeGreaterThan(0);
      expect(seenSelection).toEqual({
        instanceId: "antigravity",
        model: "gemini-4-neon",
        options: [
          { id: "thought_level", value: "xhigh" },
          { id: "fastMode", value: true },
        ],
      });
    }),
);

it.effect("BotVoiceService.speak fails cleanly when TextGeneration service is absent", () =>
  Effect.gen(function* () {
    const exit = yield* Effect.flatMap(BotVoiceService, (voice) =>
      voice.speak({
        bot: makeTestBot(),
        systemPrompt: "You are 磐石.",
        userPrompt: "Hello?",
      }),
    ).pipe(Effect.provide(BotVoiceServiceLive), Effect.exit);

    expect(exit._tag).toBe("Failure");
  }),
);

it.effect(
  "BotVoiceService.speak lowers Neon reasoning to low in fast-chat mode while overrideBotReasoningSelection boosts work tasks to xhigh",
  () =>
    Effect.gen(function* () {
      const seenSelections: Array<unknown> = [];
      const textGenLayer = Layer.succeed(TextGeneration, {
        generateTranscriptionPostProcessing: (input: {
          readonly prompt: string;
          readonly modelSelection: unknown;
        }) => {
          seenSelections.push(input.modelSelection);
          return Effect.succeed({ transcription: "快速收到，马上协调。" });
        },
      } as never);

      const settingsLayer = Layer.succeed(ServerSettingsService, {
        getSettings: Effect.succeed({ textGenerators: {} }),
      } as never);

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
      ] as const;

      const providerLayer = Layer.succeed(ProviderRegistry, {
        getProviders: Effect.succeed(providers),
      } as never);

      const layer = BotVoiceServiceLive.pipe(
        Layer.provide(Layer.mergeAll(textGenLayer, settingsLayer, providerLayer)),
      );

      const xhighBot = makeTestBot({
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
        options: [
          { id: "thought_level", value: "xhigh" },
          { id: "fastMode", value: true },
        ],
      });

      const defaultOptionBot = makeTestBot({
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
      });

      yield* Effect.flatMap(BotVoiceService, (voice) =>
        Effect.gen(function* () {
          yield* voice.speak({
            bot: xhighBot,
            systemPrompt: "You are 小鲸鱼.",
            userPrompt: "安排下分工",
            reasoningMode: "low",
          });
          yield* voice.speak({
            bot: defaultOptionBot,
            systemPrompt: "You are 小柴犬.",
            userPrompt: "核查下竞品",
            reasoningMode: "low",
          });
        }),
      ).pipe(Effect.provide(layer));

      expect(seenSelections[0]).toEqual({
        instanceId: "antigravity",
        model: "gemini-4-neon",
        options: [
          { id: "fastMode", value: true },
          { id: "thought_level", value: "low" },
        ],
      });
      expect(seenSelections[1]).toEqual({
        instanceId: "antigravity",
        model: "gemini-4-neon",
        options: [{ id: "thought_level", value: "low" }],
      });

      // Real work task execution boosts Neon to xhigh regardless of base option or unset default.
      expect(
        overrideBotReasoningSelection(
          {
            instanceId: ProviderInstanceId.make("antigravity"),
            model: "gemini-4-neon",
            options: [{ id: "thought_level", value: "low" }],
          },
          providers as never,
          "xhigh",
        ),
      ).toEqual({
        instanceId: "antigravity",
        model: "gemini-4-neon",
        options: [{ id: "thought_level", value: "xhigh" }],
      });
      expect(
        overrideBotReasoningSelection(
          {
            instanceId: ProviderInstanceId.make("antigravity"),
            model: "gemini-4-neon",
          },
          undefined,
          "xhigh",
        ),
      ).toEqual({
        instanceId: "antigravity",
        model: "gemini-4-neon",
        options: [{ id: "thought_level", value: "xhigh" }],
      });
    }),
);

it.effect("BotVoiceService.speak forwards image attachments to TextGeneration", () =>
  Effect.gen(function* () {
    let seenAttachments: ReadonlyArray<ChatAttachment> | undefined;
    const textGenLayer = Layer.succeed(TextGeneration, {
      generateTranscriptionPostProcessing: (input: {
        readonly prompt: string;
        readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
      }) => {
        seenAttachments = input.attachments;
        return Effect.succeed({ transcription: "图片里是登录页报错弹窗。" });
      },
    } as never);

    const settingsLayer = Layer.succeed(ServerSettingsService, {
      getSettings: Effect.succeed({ textGenerators: {} }),
    } as never);

    const layer = BotVoiceServiceLive.pipe(
      Layer.provide(Layer.mergeAll(textGenLayer, settingsLayer)),
    );

    const imageAttachment: ChatAttachment = {
      type: "image",
      id: ChatAttachmentId.make("room-1-00000000-0000-4000-8000-000000000001"),
      name: "screenshot.png",
      mimeType: "image/png",
      sizeBytes: 128,
    };

    const result = yield* Effect.flatMap(BotVoiceService, (voice) =>
      voice.speak({
        bot: makeTestBot(),
        systemPrompt: "You are 磐石.",
        userPrompt: "看看这张报错截图",
        attachments: [imageAttachment],
      }),
    ).pipe(Effect.provide(layer));

    expect(result.text).toBe("图片里是登录页报错弹窗。");
    expect(seenAttachments).toEqual([imageAttachment]);
  }),
);
