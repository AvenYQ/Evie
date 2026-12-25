import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProjectId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { layerWithOptions, resolvePromptSuggestionCandidates } from "./PromptSuggestionWorker.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";

const NOW = DateTime.makeUnsafe("2026-12-09T01:00:00.000Z");
const PROJECT_ID = ProjectId.make("project:evie-prompt-suggestion-backfill");
const THREAD_ID = ThreadId.make("thread:evie-prompt-suggestion-backfill");
const GOOGLE_TEXT_GEN = ProviderInstanceId.make("gemini");
const ANTIGRAVITY_INSTANCE = ProviderInstanceId.make("antigravity");

describe("PromptSuggestionWorker Evie post-restart backfill & TextGenerator routing", () => {
  it.effect(
    "backfills a missing prompt suggestion once when an already-completed thread subscribes after restart using a TextGenerator primary",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const demands = yield* Queue.sliding<ThreadId>(16);
          const published = yield* Queue.unbounded<{
            readonly threadId: ThreadId;
            readonly runId: RunId;
            readonly text: string;
            readonly onlyIfMissing?: boolean;
          }>();
          const generationCalls = yield* Ref.make<ReadonlyArray<ModelSelection>>([]);

          const completedRun: OrchestrationV2Run = {
            id: RunId.make("run:evie:backfill:1"),
            threadId: THREAD_ID,
            ordinal: 1,
            providerInstanceId: ANTIGRAVITY_INSTANCE,
            modelSelection: {
              instanceId: ANTIGRAVITY_INSTANCE,
              model: "gemini-4-neon",
            },
            providerThreadId: null,
            userMessageId: MessageId.make("msg:user:1"),
            rootNodeId: NodeId.make("node:1"),
            activeAttemptId: RunAttemptId.make("attempt:1"),
            status: "completed",
            queuePosition: null,
            requestedAt: NOW,
            startedAt: NOW,
            completedAt: NOW,
            checkpointId: null,
            contextHandoffId: null,
          };

          const messages: ReadonlyArray<OrchestrationV2ConversationMessage> = [
            {
              id: MessageId.make("msg:user:1"),
              threadId: THREAD_ID,
              runId: completedRun.id,
              nodeId: completedRun.rootNodeId,
              role: "user",
              text: "帮我测下 Google Flash 速度",
              attachments: [],
              streaming: false,
              createdBy: "user",
              creationSource: "web",
              createdAt: NOW,
              updatedAt: NOW,
            },
            {
              id: MessageId.make("msg:assistant:1"),
              threadId: THREAD_ID,
              runId: completedRun.id,
              nodeId: completedRun.rootNodeId,
              role: "assistant",
              text: "已经测完并发布了新版 Evie。",
              attachments: [],
              streaming: false,
              createdBy: "agent",
              creationSource: "provider",
              createdAt: NOW,
              updatedAt: NOW,
            },
          ];

          const thread: OrchestrationV2AppThread = {
            id: THREAD_ID,
            projectId: PROJECT_ID,
            title: "Evie test",
            worktreePath: null,
            branch: null,
            providerInstanceId: ANTIGRAVITY_INSTANCE,
            modelSelection: completedRun.modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdAt: NOW,
            updatedAt: NOW,
            deletedAt: null,
            archivedAt: null,
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: THREAD_ID,
              depth: 0,
            },
          } as unknown as OrchestrationV2AppThread;

          const settings: ServerSettings = {
            ...DEFAULT_SERVER_SETTINGS,
            promptSuggestionsEnabled: true,
            textGenerators: {
              [GOOGLE_TEXT_GEN]: {
                kind: "openaiCompatible",
                label: "Google AI Studio",
                baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
                apiKey: "redacted",
                enabled: true,
              },
            },
            textGenerationModelSelection: {
              instanceId: GOOGLE_TEXT_GEN,
              model: "models/gemini-3.5-flash-lite",
            },
          };

          // Verify TextGenerator primary is selected ahead of CLI providers.
          const candidates = resolvePromptSuggestionCandidates({
            settings,
            projectId: PROJECT_ID,
            snapshots: [],
            now: DateTime.toEpochMillis(NOW),
          });
          assert.deepEqual(candidates, [
            { instanceId: GOOGLE_TEXT_GEN, model: "models/gemini-3.5-flash-lite" },
          ]);

          const env = Layer.mergeAll(
            Layer.succeed(Orchestrator.OrchestratorV2, {
              streamDomainEvents: Stream.never,
            } as unknown as Orchestrator.OrchestratorV2["Service"]),
            Layer.succeed(ProjectionStore.ProjectionStoreV2, {
              getThreadRecords: () =>
                Effect.succeed({
                  thread,
                  messages,
                  runs: [completedRun],
                  providerThreads: [],
                }),
            } as unknown as ProjectionStore.ProjectionStoreV2["Service"]),
            Layer.succeed(ProjectStore.ProjectStoreV2, {
              get: () =>
                Effect.succeedSome({
                  id: PROJECT_ID,
                  workspaceRoot: "/tmp/evie-test",
                }),
            } as unknown as ProjectStore.ProjectStoreV2["Service"]),
            Layer.succeed(ProviderSessionManager.ProviderSessionManagerV2, {
              publishPromptSuggestion: (input: {
                readonly threadId: ThreadId;
                readonly runId: RunId;
                readonly text: string;
                readonly onlyIfMissing?: boolean;
              }) => Queue.offer(published, input).pipe(Effect.asVoid),
              awaitNativePromptSuggestion: () => Effect.succeed("unavailable" as const),
              streamPromptSuggestionDemands: Stream.fromQueue(demands),
            } as unknown as ProviderSessionManager.ProviderSessionManagerV2["Service"]),
            Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
              listInstances: Effect.succeed([]),
              getInstance: () =>
                Effect.succeed({ driverKind: ProviderDriverKind.make("antigravity") }),
            } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]),
            Layer.succeed(ServerSettingsService.ServerSettingsService, {
              getSettings: Effect.succeed(settings),
            } as unknown as ServerSettingsService.ServerSettingsService["Service"]),
            Layer.succeed(TextGeneration.TextGeneration, {
              generatePromptSuggestion: (input: { readonly modelSelection: ModelSelection }) =>
                Ref.update(generationCalls, (calls) => [...calls, input.modelSelection]).pipe(
                  Effect.as({ suggestion: "好的，我现在更新 Evie 试试" }),
                ),
            } as unknown as TextGeneration.TextGeneration["Service"]),
            Layer.succeed(FileSystem.FileSystem, {
              exists: () => Effect.succeed(false),
            } as unknown as FileSystem.FileSystem),
          );

          yield* Layer.build(layerWithOptions().pipe(Layer.provide(env)));

          // Simulating a thread opening right after app restart/update.
          yield* Queue.offer(demands, THREAD_ID);
          const firstPublished = yield* Queue.take(published);
          assert.equal(firstPublished.threadId, THREAD_ID);
          assert.equal(firstPublished.runId, completedRun.id);
          assert.equal(firstPublished.text, "好的，我现在更新 Evie 试试");
          assert.equal(firstPublished.onlyIfMissing, true);

          // Re-subscribing to the same thread for the same completed run must not re-run generation.
          yield* Queue.offer(demands, THREAD_ID);
          yield* Effect.yieldNow;
          assert.deepEqual(yield* Ref.get(generationCalls), [
            { instanceId: GOOGLE_TEXT_GEN, model: "models/gemini-3.5-flash-lite" },
          ]);
        }),
      ),
  );
});
