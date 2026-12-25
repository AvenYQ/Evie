import { assert, describe, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderThread,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import {
  formatPromptSuggestionContext,
  isLatestExecutedRun,
  layerWithOptions,
  repeatsUserAttachmentPrompt,
  resolvePromptSuggestionCandidates,
} from "./PromptSuggestionWorker.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";

const NOW = DateTime.makeUnsafe("2026-12-04T08:00:00.000Z");
const PROJECT_ID = ProjectId.make("project:prompt-suggestion-test");
const THREAD_ID = ThreadId.make("thread:prompt-suggestion-test");
const ANTIGRAVITY_INSTANCE = ProviderInstanceId.make("antigravity");
const CODEX_INSTANCE = ProviderInstanceId.make("codex");
const CLAUDE_INSTANCE = ProviderInstanceId.make("claudeAgent");
const PI_INSTANCE = ProviderInstanceId.make("pi");

function makeRun(
  overrides: Partial<OrchestrationV2Run> & { readonly id: RunId; readonly ordinal: number },
): OrchestrationV2Run {
  const instanceId = overrides.providerInstanceId ?? ANTIGRAVITY_INSTANCE;
  return {
    id: overrides.id,
    threadId: overrides.threadId ?? THREAD_ID,
    ordinal: overrides.ordinal,
    providerInstanceId: instanceId,
    modelSelection: overrides.modelSelection ?? {
      instanceId,
      model: "gemini-4-neon",
    },
    providerThreadId: overrides.providerThreadId ?? null,
    userMessageId: overrides.userMessageId ?? MessageId.make(`msg:user:${overrides.ordinal}`),
    rootNodeId: null,
    activeAttemptId: null,
    status: overrides.status ?? "completed",
    requestedAt: NOW,
    startedAt: overrides.startedAt === undefined ? NOW : overrides.startedAt,
    completedAt: overrides.completedAt === undefined ? NOW : overrides.completedAt,
    checkpointId: null,
    contextHandoffId: null,
    ...(overrides.freshContext !== undefined ? { freshContext: overrides.freshContext } : {}),
  };
}

function makeMessage(
  overrides: Partial<OrchestrationV2ConversationMessage> & {
    readonly id: MessageId;
    readonly role: "user" | "assistant";
    readonly text: string;
  },
): OrchestrationV2ConversationMessage {
  return {
    id: overrides.id,
    threadId: overrides.threadId ?? THREAD_ID,
    runId: overrides.runId === undefined ? null : overrides.runId,
    nodeId: overrides.nodeId ?? null,
    role: overrides.role,
    text: overrides.text,
    attachments: overrides.attachments ?? [],
    streaming: overrides.streaming ?? false,
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: overrides.updatedAt ?? NOW,
    createdBy: overrides.createdBy ?? (overrides.role === "user" ? "user" : "agent"),
    creationSource: overrides.creationSource ?? "web",
    ...(overrides.delegatedCompletion !== undefined
      ? { delegatedCompletion: overrides.delegatedCompletion }
      : {}),
    ...(overrides.notification !== undefined ? { notification: overrides.notification } : {}),
    ...(overrides.idleCompaction !== undefined ? { idleCompaction: overrides.idleCompaction } : {}),
    ...(overrides.workflowScript !== undefined ? { workflowScript: overrides.workflowScript } : {}),
  };
}

function makeThread(overrides: Partial<OrchestrationV2AppThread> = {}): OrchestrationV2AppThread {
  const instanceId = overrides.providerInstanceId ?? ANTIGRAVITY_INSTANCE;
  return {
    id: overrides.id ?? THREAD_ID,
    projectId: overrides.projectId ?? PROJECT_ID,
    title: "Test Thread",
    providerInstanceId: instanceId,
    modelSelection: overrides.modelSelection ?? { instanceId, model: "gemini-4-neon" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: overrides.worktreePath ?? null,
    activeProviderThreadId: null,
    lineage: overrides.lineage ?? {
      rootThreadId: overrides.id ?? THREAD_ID,
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: overrides.archivedAt ?? null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: overrides.deletedAt ?? null,
    createdBy: "user",
    creationSource: "web",
    ...(overrides.delegatedFrom !== undefined ? { delegatedFrom: overrides.delegatedFrom } : {}),
  };
}

function makeProviderSnapshot(input: {
  readonly instanceId: ProviderInstanceId;
  readonly driver: string;
  readonly model: string;
  readonly enabled?: boolean;
  readonly installed?: boolean;
  readonly status?: ServerProvider["status"];
  readonly auth?: ServerProvider["auth"];
}): ServerProvider {
  return {
    instanceId: input.instanceId,
    driver: ProviderDriverKind.make(input.driver),
    displayName: input.driver,
    enabled: input.enabled ?? true,
    installed: input.installed ?? true,
    version: "1.0.0",
    status: input.status ?? "ready",
    auth: input.auth ?? { status: "authenticated" },
    checkedAt: "2026-12-04T08:00:00.000Z",
    supportsTextGeneration: true,
    slashCommands: [],
    skills: [],
    models: [
      {
        slug: input.model,
        name: input.model,
        isCustom: false,
        supportsTextGeneration: true,
        capabilities: null,
      },
    ],
  };
}

interface WorkerHarnessOptions {
  readonly thread?: OrchestrationV2AppThread;
  readonly runs?: ReadonlyArray<OrchestrationV2Run>;
  readonly messages?: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly providerThreads?: ReadonlyArray<OrchestrationV2ProviderThread>;
  readonly settings?: Partial<ServerSettings>;
  readonly providerSnapshots?: ReadonlyArray<ServerProvider>;
  readonly nativeOutcome?: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
  }) => Effect.Effect<"published" | "unavailable">;
  readonly generateSuggestion?: (
    input: TextGeneration.PromptSuggestionGenerationInput,
  ) => Effect.Effect<TextGeneration.PromptSuggestionGenerationResult, TextGenerationError>;
  readonly codexNativeGracePeriod?: Duration.Input;
  readonly generationTimeout?: Duration.Input;
}

const makeWorkerHarness = (options: WorkerHarnessOptions = {}) =>
  Effect.gen(function* () {
    const eventsPubSub = yield* PubSub.unbounded<OrchestrationV2DomainEvent>();
    const published = yield* Queue.unbounded<{
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly text: string;
      readonly onlyIfMissing?: boolean;
    }>();
    const generationCalls = yield* Ref.make<Array<TextGeneration.PromptSuggestionGenerationInput>>(
      [],
    );

    const threadRef = yield* Ref.make(options.thread ?? makeThread());
    const runsRef = yield* Ref.make<ReadonlyArray<OrchestrationV2Run>>(options.runs ?? []);
    const messagesRef = yield* Ref.make<ReadonlyArray<OrchestrationV2ConversationMessage>>(
      options.messages ?? [],
    );
    const providerThreadsRef = yield* Ref.make<ReadonlyArray<OrchestrationV2ProviderThread>>(
      options.providerThreads ?? [],
    );
    const settingsRef = yield* Ref.make<ServerSettings>({
      ...DEFAULT_SERVER_SETTINGS,
      promptSuggestionsEnabled: true,
      textGenerationModelSelection: {
        instanceId: CODEX_INSTANCE,
        model: "gpt-5.4-mini",
      },
      ...options.settings,
    });

    const defaultSnapshots: ReadonlyArray<ServerProvider> = [
      makeProviderSnapshot({
        instanceId: ANTIGRAVITY_INSTANCE,
        driver: "antigravity",
        model: "gemini-4-neon",
      }),
      makeProviderSnapshot({
        instanceId: CODEX_INSTANCE,
        driver: "codex",
        model: "gpt-5.4-mini",
      }),
      makeProviderSnapshot({
        instanceId: CLAUDE_INSTANCE,
        driver: "claudeAgent",
        model: "claude-haiku-4-5",
      }),
    ];
    const instances = new Map<ProviderInstanceId, ProviderInstance>(
      (options.providerSnapshots ?? defaultSnapshots).map((snapshot) => [
        snapshot.instanceId,
        {
          instanceId: snapshot.instanceId,
          driverKind: snapshot.driver,
          snapshot: {
            getSnapshot: Effect.succeed(snapshot),
          },
        } as ProviderInstance,
      ]),
    );

    const workerLayer = layerWithOptions({
      codexNativeGracePeriod: options.codexNativeGracePeriod ?? "6 seconds",
      generationTimeout: options.generationTimeout ?? "30 seconds",
    }).pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(
            Orchestrator.OrchestratorV2,
            Orchestrator.OrchestratorV2.of({
              streamDomainEvents: Stream.fromPubSub(eventsPubSub),
            } as unknown as Orchestrator.OrchestratorV2["Service"]),
          ),
          Layer.succeed(
            ProjectionStore.ProjectionStoreV2,
            ProjectionStore.ProjectionStoreV2.of({
              getThreadRecords: () =>
                Effect.all({
                  thread: Ref.get(threadRef),
                  messages: Ref.get(messagesRef),
                  runs: Ref.get(runsRef),
                  providerThreads: Ref.get(providerThreadsRef),
                }) as never,
            } as unknown as ProjectionStore.ProjectionStoreV2["Service"]),
          ),
          Layer.succeed(
            ProjectStore.ProjectStoreV2,
            ProjectStore.ProjectStoreV2.of({
              get: (projectId: ProjectId) =>
                Effect.succeed(
                  projectId === PROJECT_ID
                    ? Option.some({
                        id: PROJECT_ID,
                        title: "Demo",
                        workspaceRoot: "/tmp/demo-project",
                      })
                    : Option.none(),
                ),
            } as unknown as ProjectStore.ProjectStoreV2["Service"]),
          ),
          Layer.succeed(
            ProviderSessionManager.ProviderSessionManagerV2,
            ProviderSessionManager.ProviderSessionManagerV2.of({
              publishPromptSuggestion: (input: {
                readonly threadId: ThreadId;
                readonly runId: RunId;
                readonly text: string;
                readonly onlyIfMissing?: boolean;
              }) => Queue.offer(published, input).pipe(Effect.asVoid),
              awaitNativePromptSuggestion: (input: {
                readonly threadId: ThreadId;
                readonly runId: RunId;
              }) => (options.nativeOutcome ? options.nativeOutcome(input) : Effect.never),
            } as unknown as ProviderSessionManager.ProviderSessionManagerV2["Service"]),
          ),
          Layer.succeed(
            ProviderInstanceRegistry.ProviderInstanceRegistry,
            ProviderInstanceRegistry.ProviderInstanceRegistry.of({
              getInstance: (id: ProviderInstanceId) => Effect.succeed(instances.get(id)),
              listInstances: Effect.succeed(Array.from(instances.values())),
            } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]),
          ),
          Layer.succeed(
            ServerSettingsService.ServerSettingsService,
            ServerSettingsService.ServerSettingsService.of({
              getSettings: Ref.get(settingsRef),
            } as unknown as ServerSettingsService.ServerSettingsService["Service"]),
          ),
          Layer.succeed(
            TextGeneration.TextGeneration,
            TextGeneration.TextGeneration.of({
              ...TextGenerationOperations.fromRunner("Test", (request) =>
                Effect.fail(
                  new TextGenerationError({
                    operation: request.operation,
                    detail: `Test runner does not handle ${request.operation}.`,
                  }),
                ),
              ),
              generatePromptSuggestion: (input) =>
                Ref.update(generationCalls, (current) => [...current, input]).pipe(
                  Effect.andThen(
                    options.generateSuggestion
                      ? options.generateSuggestion(input)
                      : Effect.succeed({ suggestion: "继续把单元测试补上" }),
                  ),
                ),
            }),
          ),
          Layer.succeed(FileSystem.FileSystem, {
            exists: () => Effect.succeed(false),
          } as unknown as FileSystem.FileSystem),
        ),
      ),
    );

    yield* Layer.build(workerLayer);
    yield* Effect.yieldNow;

    const emitRunEvent = (type: "run.created" | "run.updated", run: OrchestrationV2Run) =>
      PubSub.publish(eventsPubSub, {
        id: EventId.make(`evt:${type}:${run.id}:${run.status}`),
        threadId: run.threadId,
        occurredAt: NOW,
        type,
        payload: run,
      } as OrchestrationV2DomainEvent).pipe(Effect.asVoid);

    return {
      emitRunEvent,
      published,
      generationCalls,
      runsRef,
      settingsRef,
    };
  });

describe("PromptSuggestionWorker pure helpers", () => {
  it("formats recent turns and drops history before /clear (freshContext)", () => {
    const run1 = makeRun({ id: RunId.make("run:1"), ordinal: 1 });
    const run2 = makeRun({ id: RunId.make("run:2"), ordinal: 2, freshContext: true });
    const messages = [
      makeMessage({
        id: MessageId.make("msg:user:1"),
        runId: run1.id,
        role: "user",
        text: "旧话题内容",
      }),
      makeMessage({
        id: MessageId.make("msg:assistant:1"),
        runId: run1.id,
        role: "assistant",
        text: "旧话题回复",
      }),
      makeMessage({
        id: MessageId.make("msg:user:2"),
        runId: run2.id,
        role: "user",
        text: "实现 Antigravity 下一条提示词建议",
      }),
      makeMessage({
        id: MessageId.make("msg:assistant:2"),
        runId: run2.id,
        role: "assistant",
        text: "已接通后端生成逻辑，下一步可以补测试。",
      }),
    ];

    const formatted = formatPromptSuggestionContext({
      messages,
      runs: [run1, run2],
      targetRunId: run2.id,
    });

    assert.isNotNull(formatted);
    assert.notInclude(formatted!.conversation, "旧话题内容");
    assert.include(formatted!.conversation, "实现 Antigravity 下一条提示词建议");
    assert.include(formatted!.conversation, "已接通后端生成逻辑");
  });

  it("excludes internal delegated/notification wakes appended after later runs and sorts by run ordinal", () => {
    const run14 = makeRun({ id: RunId.make("run:14"), ordinal: 14 });
    const run37 = makeRun({ id: RunId.make("run:37"), ordinal: 37 });
    const run53 = makeRun({ id: RunId.make("run:53"), ordinal: 53 });
    const run59 = makeRun({ id: RunId.make("run:59"), ordinal: 59 });
    const run65 = makeRun({ id: RunId.make("run:65"), ordinal: 65 });
    const run68 = makeRun({ id: RunId.make("run:68"), ordinal: 68 });
    const run69 = makeRun({ id: RunId.make("run:69"), ordinal: 69 });

    // Mirrors ProjectionStore.sortMessagesByTurnItemOrder: messages lacking a user_message turn
    // item (delegatedCompletion wakes, system restart continuations, server agent resumes) fall
    // back to Number.MAX_SAFE_INTEGER and land AFTER the latest real turn.
    const messages = [
      makeMessage({
        id: MessageId.make("msg:user:68"),
        runId: run68.id,
        role: "user",
        text: "黑色底出现了彩色锯齿",
      }),
      makeMessage({
        id: MessageId.make("msg:assistant:68"),
        runId: run68.id,
        role: "assistant",
        text: "确认一下，你指的是彩色锯齿和左侧重影对吗？",
      }),
      makeMessage({
        id: MessageId.make("msg:user:69"),
        runId: run69.id,
        role: "user",
        text: "我主要在意的还是彩色锯齿问题，其他两个可以顺手修了。",
      }),
      makeMessage({
        id: MessageId.make("msg:assistant:69"),
        runId: run69.id,
        role: "assistant",
        text: "已修干净彩色锯齿并重新打包，你实机试一下没问题就能推进二期了。",
      }),
      makeMessage({
        id: MessageId.make("msg:wake:14"),
        runId: run14.id,
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "Delegated task node:task-14 [completed]",
        delegatedCompletion: {
          parentRunId: run14.id,
          generation: 1,
          taskIds: [NodeId.make("node:task-14")],
        },
      }),
      makeMessage({
        id: MessageId.make("msg:wake:37"),
        runId: run37.id,
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "Delegated task node:audit-1 (深度审核) [completed]. Use task_status to read.",
        delegatedCompletion: {
          parentRunId: run37.id,
          generation: 1,
          taskIds: [NodeId.make("node:audit-1")],
        },
      }),
      makeMessage({
        id: MessageId.make("msg:restart:53"),
        runId: run53.id,
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "Continue where you left off. Your last turn was cut short.",
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "T3 Code restarted and resumed this turn",
        },
      }),
      makeMessage({
        id: MessageId.make("msg:wake:59"),
        runId: run59.id,
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "Delegated task node:audit-2 (全量审查) [completed]. Use task_status to read.",
        delegatedCompletion: {
          parentRunId: run59.id,
          generation: 1,
          taskIds: [NodeId.make("node:audit-2")],
        },
      }),
      makeMessage({
        id: MessageId.make("msg:limit-resume:65"),
        runId: run65.id,
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "Continue where you left off.",
      }),
    ];

    const formatted = formatPromptSuggestionContext({
      messages,
      runs: [run14, run37, run53, run59, run65, run68, run69],
      targetRunId: run69.id,
    });

    assert.isNotNull(formatted);
    assert.notInclude(formatted!.conversation, "Delegated task");
    assert.notInclude(formatted!.conversation, "深度审核");
    assert.notInclude(formatted!.conversation, "全量审查");
    assert.notInclude(formatted!.conversation, "Continue where you left off");
    assert.isTrue(
      formatted!.conversation.endsWith(
        "ASSISTANT:\n已修干净彩色锯齿并重新打包，你实机试一下没问题就能推进二期了。",
      ),
    );
    assert.equal(formatted!.targetUserMessage?.id, MessageId.make("msg:user:69"));
  });

  it("sorts out-of-order real turns chronologically by run ordinal and skips rolled-back or idle-compaction runs", () => {
    const run1 = makeRun({ id: RunId.make("run:1"), ordinal: 1 });
    const run2 = makeRun({ id: RunId.make("run:2"), ordinal: 2, status: "rolled_back" });
    const run3 = makeRun({
      id: RunId.make("run:3"),
      ordinal: 3,
      userMessageId: MessageId.make("msg:async-answer:3"),
    });
    const run4 = makeRun({
      id: RunId.make("run:4"),
      ordinal: 4,
      userMessageId: MessageId.make("msg:wake:4"),
    });
    const run5 = makeRun({
      id: RunId.make("run:5"),
      ordinal: 5,
      userMessageId: MessageId.make("msg:compact:5"),
    });

    const messages = [
      makeMessage({
        id: MessageId.make("msg:assistant:3"),
        runId: run3.id,
        role: "assistant",
        text: "已按你的选择继续执行。",
      }),
      makeMessage({
        id: MessageId.make("msg:async-answer:3"),
        runId: run3.id,
        role: "user",
        createdBy: "user",
        creationSource: "server",
        text: "选择方案 A",
      }),
      makeMessage({
        id: MessageId.make("msg:user:2"),
        runId: run2.id,
        role: "user",
        text: "被回滚的旧分支问题",
      }),
      makeMessage({
        id: MessageId.make("msg:assistant:2"),
        runId: run2.id,
        role: "assistant",
        text: "被回滚的旧分支回复",
      }),
      // Older run 1 messages deliberately placed AFTER run 3 in the input array.
      makeMessage({
        id: MessageId.make("msg:user:1"),
        runId: run1.id,
        role: "user",
        text: "第一轮真实提问",
      }),
      makeMessage({
        id: MessageId.make("msg:assistant:1"),
        runId: run1.id,
        role: "assistant",
        text: "第一轮回复",
      }),
      makeMessage({
        id: MessageId.make("msg:wake:4"),
        runId: run4.id,
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "Delegated task node:review [completed]",
        delegatedCompletion: {
          parentRunId: run3.id,
          generation: 1,
          taskIds: [NodeId.make("node:review")],
        },
      }),
      makeMessage({
        id: MessageId.make("msg:assistant:4"),
        runId: run4.id,
        role: "assistant",
        text: "审查问题已全部修完并重新打包。",
      }),
      makeMessage({
        id: MessageId.make("msg:compact:5"),
        runId: run5.id,
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "/compact",
        idleCompaction: "beforeCacheExpires",
      }),
      makeMessage({
        id: MessageId.make("msg:assistant:5"),
        runId: run5.id,
        role: "assistant",
        text: "Compaction summary",
      }),
    ];

    const run3Formatted = formatPromptSuggestionContext({
      messages,
      runs: [run1, run2, run3, run4, run5],
      targetRunId: run3.id,
    });
    assert.isNotNull(run3Formatted);
    assert.notInclude(run3Formatted!.conversation, "被回滚的旧分支");
    assert.include(run3Formatted!.conversation, "选择方案 A");
    assert.isTrue(
      run3Formatted!.conversation.indexOf("第一轮真实提问") <
        run3Formatted!.conversation.indexOf("选择方案 A"),
    );
    assert.isTrue(
      run3Formatted!.conversation.indexOf("选择方案 A") <
        run3Formatted!.conversation.indexOf("已按你的选择继续执行。"),
    );

    // A run woken by a delegated completion still formats prior human context + its assistant reply.
    const run4Formatted = formatPromptSuggestionContext({
      messages,
      runs: [run1, run2, run3, run4, run5],
      targetRunId: run4.id,
    });
    assert.isNotNull(run4Formatted);
    assert.notInclude(run4Formatted!.conversation, "Delegated task");
    assert.include(run4Formatted!.conversation, "选择方案 A");
    assert.isTrue(
      run4Formatted!.conversation.endsWith("ASSISTANT:\n审查问题已全部修完并重新打包。"),
    );
    assert.isUndefined(run4Formatted!.targetUserMessage);

    // Silent idle compaction runs must not generate a suggestion that would clobber the user's turn.
    assert.isNull(
      formatPromptSuggestionContext({
        messages,
        runs: [run1, run2, run3, run4, run5],
        targetRunId: run5.id,
      }),
    );
  });

  it("ignores queued runs cancelled before starting when checking latest executed run", () => {
    const run1 = makeRun({ id: RunId.make("run:1"), ordinal: 1, status: "completed" });
    const steeredQueued = makeRun({
      id: RunId.make("run:2"),
      ordinal: 2,
      status: "cancelled",
      startedAt: null,
    });
    const newerRunning = makeRun({
      id: RunId.make("run:3"),
      ordinal: 3,
      status: "running",
      completedAt: null,
    });

    assert.isTrue(isLatestExecutedRun([run1, steeredQueued], run1.id));
    assert.isFalse(isLatestExecutedRun([run1, steeredQueued, newerRunning], run1.id));
  });

  it("detects attachment prompt repetition case-insensitively", () => {
    const withAttachment = makeMessage({
      id: MessageId.make("msg:user:attach"),
      role: "user",
      text: "Check this screenshot",
      attachments: [
        {
          id: "att-1",
          type: "image",
          name: "shot.png",
          mimeType: "image/png",
          sizeBytes: 128,
        },
      ],
    });
    assert.isTrue(repeatsUserAttachmentPrompt(withAttachment, "check this screenshot"));
    assert.isFalse(repeatsUserAttachmentPrompt(withAttachment, "fix the layout bug"));
  });

  it("orders distinct usable fallback providers and skips an uninstalled primary provider", () => {
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      textGenerationModelSelection: {
        instanceId: CODEX_INSTANCE,
        model: "gpt-5.4-mini",
      },
      providerInstances: {
        [CLAUDE_INSTANCE]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: false,
          config: {},
        },
        [PI_INSTANCE]: {
          driver: ProviderDriverKind.make("pi"),
          enabled: true,
          config: {},
        },
        [ANTIGRAVITY_INSTANCE]: {
          driver: ProviderDriverKind.make("antigravity"),
          enabled: true,
          config: {},
        },
      },
    };
    const candidates = resolvePromptSuggestionCandidates({
      settings,
      projectId: PROJECT_ID,
      now: DateTime.toEpochMillis(NOW),
      snapshots: [
        makeProviderSnapshot({
          instanceId: CODEX_INSTANCE,
          driver: "codex",
          model: "gpt-5.4-mini",
          installed: false,
          status: "error",
        }),
        makeProviderSnapshot({
          instanceId: CLAUDE_INSTANCE,
          driver: "claudeAgent",
          model: "claude-haiku-5-5",
          enabled: false,
        }),
        makeProviderSnapshot({
          instanceId: PI_INSTANCE,
          driver: "pi",
          model: "default",
        }),
        makeProviderSnapshot({
          instanceId: ANTIGRAVITY_INSTANCE,
          driver: "antigravity",
          model: "gemini-4-neon",
        }),
      ],
    });

    assert.deepEqual(
      candidates.map((candidate) => candidate.instanceId),
      [PI_INSTANCE, ANTIGRAVITY_INSTANCE],
    );
  });
});

describe("PromptSuggestionWorker", () => {
  it.effect(
    "generates and publishes a suggestion immediately after an Antigravity turn completes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const run1 = makeRun({
            id: RunId.make("run:ag:1"),
            ordinal: 1,
            providerInstanceId: ANTIGRAVITY_INSTANCE,
          });
          const harness = yield* makeWorkerHarness({
            runs: [run1],
            messages: [
              makeMessage({
                id: run1.userMessageId,
                runId: run1.id,
                role: "user",
                text: "帮我检查一下为什么只有 Claude 有下一条提示词",
              }),
              makeMessage({
                id: MessageId.make("msg:assistant:1"),
                runId: run1.id,
                role: "assistant",
                text: "我已经查明原因并实现了 Antigravity 的支持。",
              }),
            ],
          });

          yield* harness.emitRunEvent("run.updated", run1);
          const item = yield* Queue.take(harness.published);
          assert.deepEqual(item, {
            threadId: THREAD_ID,
            runId: run1.id,
            text: "继续把单元测试补上",
            onlyIfMissing: true,
          });
          assert.equal((yield* Ref.get(harness.generationCalls)).length, 1);

          // Duplicate completed event for the same run must not regenerate.
          yield* harness.emitRunEvent("run.updated", run1);
          yield* TestClock.adjust("1 second");
          assert.equal((yield* Ref.get(harness.generationCalls)).length, 1);
        }),
      ),
  );

  it.effect("skips Claude runs and skips when promptSuggestionsEnabled is false", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const claudeRun = makeRun({
          id: RunId.make("run:claude:1"),
          ordinal: 1,
          providerInstanceId: CLAUDE_INSTANCE,
        });
        const harness = yield* makeWorkerHarness({
          runs: [claudeRun],
          messages: [
            makeMessage({
              id: claudeRun.userMessageId,
              runId: claudeRun.id,
              role: "user",
              text: "hi",
            }),
            makeMessage({
              id: MessageId.make("msg:a:1"),
              runId: claudeRun.id,
              role: "assistant",
              text: "hello",
            }),
          ],
        });

        yield* harness.emitRunEvent("run.updated", claudeRun);
        yield* TestClock.adjust("1 second");
        assert.equal((yield* Ref.get(harness.generationCalls)).length, 0);

        const agRun = makeRun({
          id: RunId.make("run:ag:disabled"),
          ordinal: 2,
          providerInstanceId: ANTIGRAVITY_INSTANCE,
        });
        yield* Ref.update(harness.settingsRef, (current) => ({
          ...current,
          promptSuggestionsEnabled: false,
        }));
        yield* Ref.set(harness.runsRef, [claudeRun, agRun]);
        yield* harness.emitRunEvent("run.updated", agRun);
        yield* TestClock.adjust("1 second");
        assert.equal((yield* Ref.get(harness.generationCalls)).length, 0);
      }),
    ),
  );

  it.effect("falls back immediately for Codex when native suggestion reports unavailable", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const codexRun = makeRun({
          id: RunId.make("run:codex:fail"),
          ordinal: 1,
          providerInstanceId: CODEX_INSTANCE,
        });
        const harness = yield* makeWorkerHarness({
          runs: [codexRun],
          messages: [
            makeMessage({
              id: codexRun.userMessageId,
              runId: codexRun.id,
              role: "user",
              text: "refactor parser",
            }),
            makeMessage({
              id: MessageId.make("msg:a:codex"),
              runId: codexRun.id,
              role: "assistant",
              text: "Refactored parser.",
            }),
          ],
          nativeOutcome: () => Effect.succeed("unavailable"),
          generateSuggestion: () => Effect.succeed({ suggestion: "Run parser tests" }),
        });

        yield* harness.emitRunEvent("run.updated", codexRun);
        const item = yield* Queue.take(harness.published);
        assert.equal(item.text, "Run parser tests");
      }),
    ),
  );

  it.effect(
    "falls back for Codex after the native grace period times out, and skips if native publishes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const codexRun1 = makeRun({
            id: RunId.make("run:codex:native-ok"),
            ordinal: 1,
            providerInstanceId: CODEX_INSTANCE,
          });
          const harnessOk = yield* makeWorkerHarness({
            runs: [codexRun1],
            messages: [
              makeMessage({
                id: codexRun1.userMessageId,
                runId: codexRun1.id,
                role: "user",
                text: "step 1",
              }),
              makeMessage({
                id: MessageId.make("msg:a:1"),
                runId: codexRun1.id,
                role: "assistant",
                text: "done 1",
              }),
            ],
            nativeOutcome: () => Effect.succeed("published"),
          });
          yield* harnessOk.emitRunEvent("run.updated", codexRun1);
          yield* TestClock.adjust("10 seconds");
          assert.equal((yield* Ref.get(harnessOk.generationCalls)).length, 0);

          const codexRun2 = makeRun({
            id: RunId.make("run:codex:timeout"),
            ordinal: 1,
            providerInstanceId: CODEX_INSTANCE,
          });
          const harnessTimeout = yield* makeWorkerHarness({
            runs: [codexRun2],
            messages: [
              makeMessage({
                id: codexRun2.userMessageId,
                runId: codexRun2.id,
                role: "user",
                text: "step 2",
              }),
              makeMessage({
                id: MessageId.make("msg:a:2"),
                runId: codexRun2.id,
                role: "assistant",
                text: "done 2",
              }),
            ],
            nativeOutcome: () => Effect.never,
            codexNativeGracePeriod: "6 seconds",
            generateSuggestion: () => Effect.succeed({ suggestion: "Verify timeout fallback" }),
          });
          yield* harnessTimeout.emitRunEvent("run.updated", codexRun2);
          yield* TestClock.adjust("5 seconds");
          assert.equal((yield* Ref.get(harnessTimeout.generationCalls)).length, 0);
          yield* TestClock.adjust("2 seconds");
          const item = yield* Queue.take(harnessTimeout.published);
          assert.equal(item.text, "Verify timeout fallback");
        }),
      ),
  );

  it.effect(
    "falls back to another text-generation provider when the primary model fails at runtime",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const run1 = makeRun({
            id: RunId.make("run:ag:fallback-provider"),
            ordinal: 1,
            providerInstanceId: ANTIGRAVITY_INSTANCE,
          });
          const harness = yield* makeWorkerHarness({
            runs: [run1],
            messages: [
              makeMessage({ id: run1.userMessageId, runId: run1.id, role: "user", text: "deploy" }),
              makeMessage({
                id: MessageId.make("msg:a:1"),
                runId: run1.id,
                role: "assistant",
                text: "Built release.",
              }),
            ],
            generateSuggestion: (input) =>
              input.modelSelection.instanceId === CODEX_INSTANCE
                ? Effect.fail(
                    new TextGenerationError({
                      operation: "generatePromptSuggestion",
                      detail: "codex relay error",
                    }),
                  )
                : Effect.succeed({ suggestion: "Smoke test the build" }),
          });

          yield* harness.emitRunEvent("run.updated", run1);
          const item = yield* Queue.take(harness.published);
          assert.equal(item.text, "Smoke test the build");
          const calls = yield* Ref.get(harness.generationCalls);
          assert.equal(calls.length, 2);
          assert.equal(calls[0]?.modelSelection.instanceId, CODEX_INSTANCE);
          assert.notEqual(calls[1]?.modelSelection.instanceId, CODEX_INSTANCE);
        }),
      ),
  );

  it.effect(
    "skips an uninstalled primary provider and continues past a rate-limited fallback to the next healthy provider",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const run1 = makeRun({
            id: RunId.make("run:ag:skip-uninstalled-and-429"),
            ordinal: 1,
            providerInstanceId: ANTIGRAVITY_INSTANCE,
          });
          const harness = yield* makeWorkerHarness({
            runs: [run1],
            messages: [
              makeMessage({
                id: run1.userMessageId,
                runId: run1.id,
                role: "user",
                text: "排查一下排版问题",
              }),
              makeMessage({
                id: MessageId.make("msg:a:ag-fallback"),
                runId: run1.id,
                role: "assistant",
                text: "已经定位到右侧栏卡片的布局问题。",
              }),
            ],
            settings: {
              textGenerationModelSelection: {
                instanceId: CODEX_INSTANCE,
                model: "gpt-5.4-mini",
              },
              providerInstances: {
                [CLAUDE_INSTANCE]: {
                  driver: ProviderDriverKind.make("claudeAgent"),
                  enabled: false,
                  config: {},
                },
                [PI_INSTANCE]: {
                  driver: ProviderDriverKind.make("pi"),
                  enabled: true,
                  config: {},
                },
                [ANTIGRAVITY_INSTANCE]: {
                  driver: ProviderDriverKind.make("antigravity"),
                  enabled: true,
                  config: {},
                },
              },
            },
            providerSnapshots: [
              makeProviderSnapshot({
                instanceId: CODEX_INSTANCE,
                driver: "codex",
                model: "gpt-5.4-mini",
                installed: false,
                status: "error",
              }),
              makeProviderSnapshot({
                instanceId: CLAUDE_INSTANCE,
                driver: "claudeAgent",
                model: "claude-haiku-5-5",
                enabled: false,
              }),
              makeProviderSnapshot({
                instanceId: PI_INSTANCE,
                driver: "pi",
                model: "default",
              }),
              makeProviderSnapshot({
                instanceId: ANTIGRAVITY_INSTANCE,
                driver: "antigravity",
                model: "gemini-4-neon",
              }),
            ],
            generateSuggestion: (input) =>
              input.modelSelection.instanceId === PI_INSTANCE
                ? Effect.fail(
                    new TextGenerationError({
                      operation: "generatePromptSuggestion",
                      detail: "Pi could not generate text: the model provider returned HTTP 429.",
                    }),
                  )
                : Effect.succeed({ suggestion: "直接帮我修掉右侧栏卡片排版" }),
          });

          yield* harness.emitRunEvent("run.updated", run1);
          const item = yield* Queue.take(harness.published);
          assert.equal(item.text, "直接帮我修掉右侧栏卡片排版");
          const calls = yield* Ref.get(harness.generationCalls);
          assert.deepEqual(
            calls.map((call) => call.modelSelection.instanceId),
            [PI_INSTANCE, ANTIGRAVITY_INSTANCE],
          );
        }),
      ),
  );

  it.effect(
    "walks multiple runtime-failing providers in order until a healthy provider succeeds",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const run1 = makeRun({
            id: RunId.make("run:ag:multi-hop-fallback"),
            ordinal: 1,
            providerInstanceId: ANTIGRAVITY_INSTANCE,
          });
          const harness = yield* makeWorkerHarness({
            runs: [run1],
            messages: [
              makeMessage({
                id: run1.userMessageId,
                runId: run1.id,
                role: "user",
                text: "check tests",
              }),
              makeMessage({
                id: MessageId.make("msg:a:multi"),
                runId: run1.id,
                role: "assistant",
                text: "All green.",
              }),
            ],
            settings: {
              providerInstances: {
                [ANTIGRAVITY_INSTANCE]: {
                  driver: ProviderDriverKind.make("antigravity"),
                  enabled: true,
                  config: {},
                },
              },
            },
            generateSuggestion: (input) =>
              input.modelSelection.instanceId === ANTIGRAVITY_INSTANCE
                ? Effect.succeed({ suggestion: "Commit these changes" })
                : Effect.fail(
                    new TextGenerationError({
                      operation: "generatePromptSuggestion",
                      detail: `${input.modelSelection.instanceId} failed`,
                    }),
                  ),
          });

          yield* harness.emitRunEvent("run.updated", run1);
          const item = yield* Queue.take(harness.published);
          assert.equal(item.text, "Commit these changes");
          const calls = yield* Ref.get(harness.generationCalls);
          assert.deepEqual(
            calls.map((call) => call.modelSelection.instanceId),
            [CODEX_INSTANCE, CLAUDE_INSTANCE, ANTIGRAVITY_INSTANCE],
          );
        }),
      ),
  );

  it.effect("cancels an in-flight suggestion when a newer run starts on the same thread", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const run1 = makeRun({
          id: RunId.make("run:ag:preempt-1"),
          ordinal: 1,
          providerInstanceId: ANTIGRAVITY_INSTANCE,
        });
        const run2 = makeRun({
          id: RunId.make("run:ag:preempt-2"),
          ordinal: 2,
          status: "running",
          completedAt: null,
          providerInstanceId: ANTIGRAVITY_INSTANCE,
        });
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const harness = yield* makeWorkerHarness({
          runs: [run1],
          messages: [
            makeMessage({ id: run1.userMessageId, runId: run1.id, role: "user", text: "first" }),
            makeMessage({
              id: MessageId.make("msg:a:1"),
              runId: run1.id,
              role: "assistant",
              text: "done",
            }),
          ],
          generateSuggestion: () =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as({ suggestion: "stale suggestion" }),
            ),
        });

        yield* harness.emitRunEvent("run.updated", run1);
        yield* Deferred.await(started);

        yield* Ref.set(harness.runsRef, [run1, run2]);
        yield* harness.emitRunEvent("run.created", run2);
        yield* Deferred.succeed(release, undefined);
        yield* TestClock.adjust("1 second");

        assert.isTrue(Option.isNone(yield* Queue.poll(harness.published)));
      }),
    ),
  );

  it.effect(
    "skips delegated threads and suppresses suggestions that repeat attachment prompts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const delegatedRun = makeRun({
            id: RunId.make("run:delegated:1"),
            ordinal: 1,
            providerInstanceId: ANTIGRAVITY_INSTANCE,
          });
          const delegatedHarness = yield* makeWorkerHarness({
            thread: makeThread({
              lineage: {
                rootThreadId: ThreadId.make("thread:parent"),
                parentThreadId: ThreadId.make("thread:parent"),
                relationshipToParent: "subagent",
              },
            }),
            runs: [delegatedRun],
            messages: [
              makeMessage({
                id: delegatedRun.userMessageId,
                runId: delegatedRun.id,
                role: "user",
                text: "task",
              }),
              makeMessage({
                id: MessageId.make("msg:a:del"),
                runId: delegatedRun.id,
                role: "assistant",
                text: "done",
              }),
            ],
          });
          yield* delegatedHarness.emitRunEvent("run.updated", delegatedRun);
          yield* TestClock.adjust("1 second");
          assert.equal((yield* Ref.get(delegatedHarness.generationCalls)).length, 0);

          const attachRun = makeRun({
            id: RunId.make("run:attach:1"),
            ordinal: 1,
            providerInstanceId: ANTIGRAVITY_INSTANCE,
          });
          const attachHarness = yield* makeWorkerHarness({
            runs: [attachRun],
            messages: [
              makeMessage({
                id: attachRun.userMessageId,
                runId: attachRun.id,
                role: "user",
                text: "Fix this screenshot",
                attachments: [
                  {
                    id: "att-1",
                    type: "image",
                    name: "bug.png",
                    mimeType: "image/png",
                    sizeBytes: 256,
                  },
                ],
              }),
              makeMessage({
                id: MessageId.make("msg:a:att"),
                runId: attachRun.id,
                role: "assistant",
                text: "Looks fixed.",
              }),
            ],
            generateSuggestion: () => Effect.succeed({ suggestion: "fix this screenshot" }),
          });
          yield* attachHarness.emitRunEvent("run.updated", attachRun);
          yield* TestClock.adjust("1 second");
          assert.isTrue(Option.isNone(yield* Queue.poll(attachHarness.published)));
        }),
      ),
  );
});
