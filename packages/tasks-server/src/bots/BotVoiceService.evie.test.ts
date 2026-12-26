import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerSettingsService, TextGeneration } from "../../../../apps/server/src/extensionApi.ts";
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
