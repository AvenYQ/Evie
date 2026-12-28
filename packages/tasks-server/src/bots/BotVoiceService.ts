import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { TaskError, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import {
  ProviderRegistry,
  ServerSettingsService,
  TextGeneration,
} from "../../../../apps/server/src/extensionApi.ts";
import { overrideBotReasoningSelection } from "./botReasoningSelection.ts";

export interface BotVoiceSpeakInput {
  readonly bot: Bot;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly modelOverride?: ModelSelection | undefined;
  readonly timeoutMs?: number | undefined;
  /** `"low"` lowers reasoning depth for fast group-chat coordination; `"preserve"` (default) keeps the Bot's full config. */
  readonly reasoningMode?: "low" | "preserve" | undefined;
}

export interface BotVoiceSpeakResult {
  readonly text: string;
  readonly model: string;
  readonly durationMs: number;
  /** Conservative rough cost estimate when token usage is unavailable. */
  readonly estimatedCostUsd: number;
}

export interface BotVoiceServiceShape {
  /**
   * Single-turn, tool-less, thread-less voice call for a Bot (used by `bot_consult` and Bot Rooms).
   * Isolates the upstream `TextGeneration` contract behind one Evie adapter boundary.
   */
  readonly speak: (input: BotVoiceSpeakInput) => Effect.Effect<BotVoiceSpeakResult, TaskError>;
}

export class BotVoiceService extends Context.Service<BotVoiceService, BotVoiceServiceShape>()(
  "evie/BotVoiceService",
) {}

// Match upstream provider text-generation ceiling (Antigravity/Codex/Claude/Pi = 180s)
// so high/xhigh reasoning Bots finish full-depth replies instead of being cut off mid-thought.
const DEFAULT_VOICE_TIMEOUT_MS = 180_000;

function estimateTurnCostUsd(promptChars: number, replyChars: number): number {
  const inputTokens = Math.max(1, Math.ceil(promptChars / 3.5));
  const outputTokens = Math.max(1, Math.ceil(replyChars / 3.5));
  const usd = (inputTokens * 1.5 + outputTokens * 6) / 1_000_000;
  return Math.round(usd * 10_000) / 10_000;
}

function buildVoicePrompt(systemPrompt: string, userPrompt: string): string {
  return [
    systemPrompt.trim(),
    "",
    "<turn_input>",
    userPrompt.trim(),
    "</turn_input>",
    "",
    'Return ONLY a valid JSON object {"transcription": "<your exact reply text>"} with no Markdown fences around the JSON. The key "transcription" is purely a transport wrapper; put your full reply inside it verbatim.',
  ].join("\n");
}

const make = Effect.gen(function* () {
  const textGenOpt = yield* Effect.serviceOption(TextGeneration);
  const settingsOpt = yield* Effect.serviceOption(ServerSettingsService);
  const providerRegistryOpt = yield* Effect.serviceOption(ProviderRegistry);
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);

  const speak: BotVoiceServiceShape["speak"] = Effect.fn("BotVoiceService.speak")(
    function* (input) {
      if (Option.isNone(textGenOpt)) {
        return yield* new TaskError({
          message: "Bot voice generation is unavailable in this server runtime.",
          code: "bot_voice_unavailable",
        });
      }
      const settings = Option.isSome(settingsOpt)
        ? yield* settingsOpt.value.getSettings.pipe(Effect.orElseSucceed(() => undefined))
        : undefined;

      const baseSelection =
        input.modelOverride ??
        input.bot.agent.config.modelSelection ??
        settings?.textGenerationModelSelection;

      if (!baseSelection) {
        return yield* new TaskError({
          message: `No model configured for ${input.bot.agent.name}. Pick a model in Bot settings or Settings → Text Generation.`,
          code: "bot_voice_no_model",
        });
      }

      const providers =
        input.reasoningMode === "low" && Option.isSome(providerRegistryOpt)
          ? yield* providerRegistryOpt.value.getProviders.pipe(
              Effect.orElseSucceed(() => undefined),
            )
          : undefined;
      const selection =
        input.reasoningMode === "low"
          ? overrideBotReasoningSelection(baseSelection, providers, "low")
          : baseSelection;

      const fullPrompt = buildVoicePrompt(input.systemPrompt, input.userPrompt);
      const isDirectHttpGenerator =
        settings !== undefined &&
        Object.hasOwn(settings.textGenerators ?? {}, selection.instanceId) &&
        settings.textGenerators[selection.instanceId]?.enabled === true;

      const timeoutMs = Math.max(1_000, input.timeoutMs ?? DEFAULT_VOICE_TIMEOUT_MS);
      const startedAt = performance.now();

      const attachments =
        input.attachments && input.attachments.length > 0 ? input.attachments : undefined;
      const runCall =
        isDirectHttpGenerator || Option.isNone(fsOpt)
          ? textGenOpt.value.generateTranscriptionPostProcessing({
              cwd: ".",
              prompt: fullPrompt,
              ...(attachments ? { attachments } : {}),
              modelSelection: selection,
            })
          : Effect.scoped(
              Effect.gen(function* () {
                const cwd = yield* fsOpt.value.makeTempDirectoryScoped({
                  prefix: "evie-bot-voice-",
                });
                return yield* textGenOpt.value.generateTranscriptionPostProcessing({
                  cwd,
                  prompt: fullPrompt,
                  ...(attachments ? { attachments } : {}),
                  modelSelection: selection,
                });
              }),
            );

      const timed = yield* runCall.pipe(
        Effect.mapError(
          (cause) =>
            new TaskError({
              message: `${input.bot.agent.name} could not answer right now.`,
              code: "bot_voice_failed",
              cause,
            }),
        ),
        Effect.timeoutOption(Duration.millis(timeoutMs)),
      );

      if (Option.isNone(timed)) {
        return yield* new TaskError({
          message: `${input.bot.agent.name} timed out after ${Math.round(timeoutMs / 1000)}s.`,
          code: "bot_voice_timeout",
        });
      }

      const reply = timed.value.transcription.trim();
      const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
      return {
        text: reply,
        model: `${selection.instanceId}:${selection.model}`,
        durationMs,
        estimatedCostUsd: estimateTurnCostUsd(fullPrompt.length, reply.length),
      } satisfies BotVoiceSpeakResult;
    },
  );

  return { speak } satisfies BotVoiceServiceShape;
});

export const BotVoiceServiceLive = Layer.effect(BotVoiceService, make);
