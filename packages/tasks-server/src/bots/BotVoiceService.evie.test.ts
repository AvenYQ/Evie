import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  ProviderRegistry,
  ServerSettingsService,
  TextGeneration,
} from "../../../../apps/server/src/extensionApi.ts";
import { BotVoiceService, BotVoiceServiceLive } from "./BotVoiceService.ts";

function makeTestBot(): Bot {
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
    projectId: ProjectId.make("proj-1"),
    allowedProjectIds: [ProjectId.make("proj-1")],
    appearance: { shape: "circle", color: "coral", accessory: "none" },
    memoryMode: "evie",
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

it.effect("BotVoiceService.speak invokes TextGeneration with low-latency reasoning option", () =>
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

    const providerLayer = Layer.succeed(ProviderRegistry, {
      getProviders: Effect.succeed([
        {
          instanceId: "codex",
          driver: "codex",
          models: [
            {
              slug: "gpt-5.4",
              capabilities: {
                optionDescriptors: [
                  {
                    id: "reasoningEffort",
                    type: "select",
                    role: "reasoning",
                    options: [{ id: "low" }, { id: "high" }],
                  },
                ],
              },
            },
          ],
        },
      ]),
    } as never);

    const settingsLayer = Layer.succeed(ServerSettingsService, {
      getSettings: Effect.succeed({ textGenerators: {} }),
    } as never);

    const layer = BotVoiceServiceLive.pipe(
      Layer.provide(Layer.mergeAll(textGenLayer, providerLayer, settingsLayer)),
    );

    const result = yield* Effect.flatMap(BotVoiceService, (voice) =>
      voice.speak({
        bot: makeTestBot(),
        systemPrompt: "You are 磐石.",
        userPrompt: "Should we fork orchestration-v2?",
      }),
    ).pipe(Effect.provide(layer));

    expect(result.text).toBe("Keep it small and isolated.");
    expect(result.model).toBe("codex:gpt-5.4");
    expect(result.estimatedCostUsd).toBeGreaterThan(0);
    expect(seenSelection).toMatchObject({
      instanceId: "codex",
      model: "gpt-5.4",
      options: [{ id: "reasoningEffort", value: "low" }],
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
