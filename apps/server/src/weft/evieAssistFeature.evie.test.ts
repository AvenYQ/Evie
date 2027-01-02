import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TextGeneratorError } from "@t3tools/contracts/settings";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Schema from "effect/Schema";
import {
  EVIE_ASSIST_RPC_METHODS,
  EvieAssistRpcGroup,
  needsTranslationForLocale,
  redactSensitiveContext,
} from "@t3tools/shared/evieAssistContracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import type * as Rpc from "effect/rpc/Rpc";
import type { RpcScopeAuthorization } from "@t3tools/contracts/rpc";

import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as GitManager from "../git/GitManager.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import {
  mergeRpcContributionGroups,
  rpcContributionHandlersLayer,
  rpcContributionScopes,
} from "../product/RpcContribution.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  TEXT_GENERATOR_DRIVERS,
  buildOpenAICompatibleChatBody,
} from "../textGeneration/textGeneratorDrivers.ts";
import * as TextGenerators from "../textGeneration/TextGenerators.ts";
import {
  EVIE_ASSIST_SERVER_FEATURE,
  analyzeSmartCapsule,
  benchmarkAssistModels,
  enhancePrompt,
  pickFastAssistModelSelection,
  resetEvieAssistHealthStateForTest,
  resetEvieSmartCapsuleCacheForTest,
  translateText,
  triageThread,
} from "./evieAssistFeature.ts";
import {
  parseEvieSmartCapsuleResponse,
  parseEvieTriageResponse,
  sanitizeEvieGeneratedText,
} from "./evieAssistPrompts.ts";

const instanceId = ProviderInstanceId.make("codex-evie-assist-test");
const driver = ProviderDriverKind.make("codex");
const modelSelection: ModelSelection = { instanceId, model: "gpt-5.4-mini" };
const projectId = ProjectId.make("project:evie-assist-test");
const threadId = ThreadId.make("thread:evie-assist-test");

type EvieAssistRpc = Rpc.AddMiddleware<
  RpcGroup.Rpcs<typeof EvieAssistRpcGroup>,
  typeof RpcScopeAuthorization
>;

function makeMockTextGeneration(
  handler: (prompt: string) => Effect.Effect<string>,
): Layer.Layer<TextGeneration.TextGeneration> {
  const unsupported = () => Effect.die("unused text generation op");
  const service: ProviderTextGeneration = {
    generateCommitMessage: unsupported,
    generatePrContent: unsupported,
    generateBranchName: unsupported,
    generateThreadTitle: unsupported,
    generateReviewGuide: unsupported,
    generatePromptSuggestion: unsupported,
    generateTranscriptionPostProcessing: (input) =>
      handler(input.prompt).pipe(Effect.map((transcription) => ({ transcription }))),
  };
  return Layer.succeed(TextGeneration.TextGeneration, service);
}

describe("Evie assist contracts & server feature", () => {
  it("filters text accurately with needsTranslationForLocale and redacts secrets", () => {
    expect(needsTranslationForLocale("正在检查侧边栏组件 SidebarThreadRow.tsx 的样式", "zh")).toBe(
      false,
    );
    expect(needsTranslationForLocale("`const x = fooBar();` /Users/a/b.ts", "zh")).toBe(false);
    expect(
      needsTranslationForLocale(
        "Inspecting the composer glow canvas to align the approval seam arc.",
        "zh",
      ),
    ).toBe(true);
    expect(needsTranslationForLocale("修复输入框审批弧光偏移问题", "en")).toBe(true);
    expect(needsTranslationForLocale("Fix approval seam alignment in composer", "en")).toBe(false);

    const redacted = redactSensitiveContext(
      "API_KEY=supersecretvalue123 sk-proj-abcdefghijklmnop123456 Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
    );
    expect(redacted).not.toContain("supersecretvalue123");
    expect(redacted).not.toContain("sk-proj-abcdefghijklmnop123456");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(sanitizeEvieGeneratedText("「修复侧边栏流光重叠。」", "title")).toBe(
      "修复侧边栏流光重叠",
    );
  });

  it("auto-prefers flash-lite for translation, flash for enhancement, and honors explicit model overrides", () => {
    const agyId = ProviderInstanceId.make("antigravity");
    const claudeId = ProviderInstanceId.make("claudeAgent");
    const settings = {
      providerInstances: {
        [agyId]: { driver: ProviderDriverKind.make("antigravity"), enabled: true },
        [claudeId]: { driver: ProviderDriverKind.make("claudeAgent"), enabled: true },
      },
      textGenerationModelSelection: { instanceId: claudeId, model: "claude-opus-4-6" },
      projectSettingsOverrides: {},
    } as never;
    const providers = [
      {
        instanceId: claudeId,
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        supportsTextGeneration: true,
        models: [
          { slug: "claude-opus-4-6", supportsTextGeneration: true },
          { slug: "claude-haiku-4-5", supportsTextGeneration: true },
        ],
      },
      {
        instanceId: agyId,
        driver: ProviderDriverKind.make("antigravity"),
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        supportsTextGeneration: true,
        models: [
          { slug: "gemini-3.5-flash-lite", supportsTextGeneration: true },
          { slug: "gemini-3.8-flash", supportsTextGeneration: true },
        ],
      },
    ] as never;

    expect(
      pickFastAssistModelSelection({
        settings,
        providers,
        projectId: null,
        purpose: "translate",
        explicitSelection: null,
      }),
    ).toEqual({ instanceId: agyId, model: "gemini-3.5-flash-lite" });

    expect(
      pickFastAssistModelSelection({
        settings,
        providers,
        projectId: null,
        purpose: "enhance",
        explicitSelection: null,
      }),
    ).toEqual({ instanceId: agyId, model: "gemini-3.8-flash" });

    const pinned = { instanceId: claudeId, model: "claude-haiku-4-5" };
    expect(
      pickFastAssistModelSelection({
        settings,
        providers,
        projectId: null,
        purpose: "translate",
        explicitSelection: pinned,
      }),
    ).toEqual(pinned);
  });

  it("prioritizes direct HTTP Text Generators over CLI agents, filters deprecated/non-text Google models, and sets reasoning_effort=low only on non-lite Google Gemini Flash", () => {
    const googleUrl = "https://generativelanguage.googleapis.com/v1beta/openai";
    expect(
      buildOpenAICompatibleChatBody({ baseUrl: googleUrl }, "models/gemini-3.8-flash", "hi"),
    ).toEqual({
      model: "models/gemini-3.8-flash",
      messages: [{ role: "user", content: "hi" }],
      temperature: 0.25,
      max_tokens: 2048,
      reasoning_effort: "low",
    });
    expect(
      buildOpenAICompatibleChatBody({ baseUrl: googleUrl }, "gemini-flash-latest", "hi"),
    ).toMatchObject({
      temperature: 0.25,
      max_tokens: 2048,
      reasoning_effort: "low",
    });
    // Flash-Lite rejects reasoning_effort="none" and runs fastest (~500ms) with low temperature & bounded tokens.
    const flashLiteBody = buildOpenAICompatibleChatBody(
      { baseUrl: googleUrl },
      "models/gemini-3.5-flash-lite",
      "hi",
    );
    expect(flashLiteBody).toEqual({
      model: "models/gemini-3.5-flash-lite",
      messages: [{ role: "user", content: "hi" }],
      temperature: 0.25,
      max_tokens: 2048,
    });
    expect(flashLiteBody).not.toHaveProperty("reasoning_effort");
    expect(
      buildOpenAICompatibleChatBody({ baseUrl: googleUrl }, "models/gemini-3-flash-image", "hi"),
    ).not.toHaveProperty("reasoning_effort");
    expect(
      buildOpenAICompatibleChatBody(
        { baseUrl: "https://openrouter.ai/api/v1" },
        "google/gemini-3.8-flash",
        "hi",
      ),
    ).not.toHaveProperty("reasoning_effort");

    const googleId = ProviderInstanceId.make("gemini");
    const openrouterId = ProviderInstanceId.make("openrouter");
    const codexId = ProviderInstanceId.make("codex");
    const googleConfig = {
      kind: "openaiCompatible" as const,
      baseUrl: googleUrl,
      apiKey: "redacted",
      enabled: true,
    };
    const catalog = [
      {
        id: googleId,
        config: googleConfig,
        models: [
          { id: "models/gemini-2.5-flash" },
          { id: "models/gemini-2.5-flash-lite" },
          { id: "models/gemini-3.5-flash-preview-tts" },
          { id: "models/gemini-3.5-flash-image" },
          { id: "models/gemini-3.5-flash-lite" },
          { id: "models/gemini-3.8-flash" },
        ],
      },
    ];
    const settingsWithSlowBaseline = {
      providerInstances: {
        [codexId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      textGenerators: { [googleId]: googleConfig },
      textGenerationModelSelection: { instanceId: codexId, model: "gpt-6-luna" },
      projectSettingsOverrides: {},
    } as never;

    expect(
      pickFastAssistModelSelection({
        settings: settingsWithSlowBaseline,
        providers: [],
        textGeneratorCatalog: catalog,
        projectId: null,
        purpose: "translate",
        explicitSelection: null,
      }),
    ).toEqual({ instanceId: googleId, model: "models/gemini-3.5-flash-lite" });

    expect(
      pickFastAssistModelSelection({
        settings: settingsWithSlowBaseline,
        providers: [],
        textGeneratorCatalog: catalog,
        projectId: null,
        purpose: "enhance",
        explicitSelection: null,
      }),
    ).toEqual({ instanceId: googleId, model: "models/gemini-3.8-flash" });

    // Even when general text generation uses Google Flash-Lite (for 500ms titles),
    // prompt enhancement still pairs with Google 3.8-Flash from the same generator.
    const settingsWithGoogleLiteBaseline = {
      providerInstances: {
        [codexId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      textGenerators: { [googleId]: googleConfig },
      textGenerationModelSelection: { instanceId: googleId, model: "models/gemini-3.5-flash-lite" },
      projectSettingsOverrides: {},
    } as never;
    expect(
      pickFastAssistModelSelection({
        settings: settingsWithGoogleLiteBaseline,
        providers: [],
        textGeneratorCatalog: catalog,
        projectId: null,
        purpose: "enhance",
        explicitSelection: null,
      }),
    ).toEqual({ instanceId: googleId, model: "models/gemini-3.8-flash" });

    // Non-Google fast Text Generators respect the user's chosen model verbatim.
    const openrouterSettings = {
      providerInstances: {},
      textGenerators: {
        [openrouterId]: {
          kind: "openaiCompatible" as const,
          baseUrl: "https://openrouter.ai/api/v1",
          apiKey: "redacted",
          enabled: true,
        },
      },
      textGenerationModelSelection: { instanceId: openrouterId, model: "openai/gpt-5-mini" },
      projectSettingsOverrides: {},
    } as never;
    expect(
      pickFastAssistModelSelection({
        settings: openrouterSettings,
        providers: [],
        textGeneratorCatalog: catalog,
        projectId: null,
        purpose: "translate",
        explicitSelection: null,
      }),
    ).toEqual({ instanceId: openrouterId, model: "openai/gpt-5-mini" });
  });

  it("remaps or falls back gracefully when explicit or baseline model selection points to a removed or cross-environment instanceId like 'custom'", () => {
    const customId = ProviderInstanceId.make("custom");
    const geminiId = ProviderInstanceId.make("gemini");
    const codexId = ProviderInstanceId.make("codex");
    const agyId = ProviderInstanceId.make("antigravity");
    const googleUrl = "https://generativelanguage.googleapis.com/v1beta/openai";
    const googleConfig = {
      kind: "openaiCompatible" as const,
      baseUrl: googleUrl,
      apiKey: "redacted",
      enabled: true,
    };
    const geminiCatalog = [
      {
        id: geminiId,
        config: googleConfig,
        models: [{ id: "models/gemini-3.5-flash-lite" }, { id: "models/gemini-3.8-flash" }],
      },
    ];

    // 1. User replaced legacy "custom" text generator with the "gemini" preset while localStorage still sent "custom".
    const settingsWithGemini = {
      providerInstances: {},
      textGenerators: { [geminiId]: googleConfig },
      textGenerationModelSelection: { instanceId: codexId, model: "gpt-5.4-mini" },
      projectSettingsOverrides: {},
    } as never;
    expect(
      pickFastAssistModelSelection({
        settings: settingsWithGemini,
        providers: [],
        textGeneratorCatalog: geminiCatalog,
        projectId: null,
        purpose: "enhance",
        explicitSelection: { instanceId: customId, model: "models/gemini-3.5-flash-lite" },
      }),
    ).toEqual({ instanceId: geminiId, model: "models/gemini-3.5-flash-lite" });

    // 2. Linked environment ("Aven") has no "custom" text generator and uninstalled codex; only Antigravity is ready.
    const linkedSettings = {
      providerInstances: {
        [agyId]: { driver: ProviderDriverKind.make("antigravity"), enabled: true },
      },
      textGenerators: {},
      textGenerationModelSelection: { instanceId: codexId, model: "gpt-5.4-mini" },
      projectSettingsOverrides: {},
    } as never;
    const linkedProviders = [
      {
        instanceId: codexId,
        driver: ProviderDriverKind.make("codex"),
        enabled: true,
        installed: false,
        status: "error",
        auth: { status: "unauthenticated" },
        supportsTextGeneration: true,
        models: [{ slug: "gpt-5.4-mini", supportsTextGeneration: true }],
      },
      {
        instanceId: agyId,
        driver: ProviderDriverKind.make("antigravity"),
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        supportsTextGeneration: true,
        models: [{ slug: "gemini-4-neon", supportsTextGeneration: true }],
      },
    ] as never;
    expect(
      pickFastAssistModelSelection({
        settings: linkedSettings,
        providers: linkedProviders,
        textGeneratorCatalog: [],
        projectId: null,
        purpose: "enhance",
        explicitSelection: { instanceId: customId, model: "models/gemini-3.5-flash-lite" },
      }),
    ).toEqual({ instanceId: agyId, model: "gemini-4-neon" });
  });

  it.live(
    "enhancePrompt recovers when client sends stale explicit instanceId 'custom' instead of failing with unregistered provider error",
    () =>
      Effect.gen(function* () {
        const googleId = ProviderInstanceId.make("gemini");
        const staleCustomId = ProviderInstanceId.make("custom");
        const seenSelections = yield* Ref.make<ReadonlyArray<ModelSelection>>([]);
        const mockTextGen: ProviderTextGeneration = {
          generateCommitMessage: () => Effect.die("unused"),
          generatePrContent: () => Effect.die("unused"),
          generateBranchName: () => Effect.die("unused"),
          generateThreadTitle: () => Effect.die("unused"),
          generateReviewGuide: () => Effect.die("unused"),
          generatePromptSuggestion: () => Effect.die("unused"),
          generateTranscriptionPostProcessing: (input) =>
            Ref.update(seenSelections, (list) => [...list, input.modelSelection]).pipe(
              Effect.as({ transcription: "请验证提示词增强链路并在异常时给出明确反馈。" }),
            ),
        };
        const env = Layer.mergeAll(
          NodeServices.layer,
          ServerSettings.layerTest({
            providerInstances: { [instanceId]: { driver } },
            textGenerators: {
              [googleId]: {
                kind: "openaiCompatible",
                baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
                apiKey: "redacted",
                enabled: true,
              },
            },
            textGenerationModelSelection: modelSelection,
          }).pipe(Layer.orDie),
          Layer.succeed(TextGeneration.TextGeneration, mockTextGen),
          Layer.mock(TextGenerators.TextGenerators)({
            listModels: () =>
              Effect.succeed({
                models: [
                  { id: "models/gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite" },
                  { id: "models/gemini-3.8-flash", name: "Gemini 3.8 Flash" },
                ],
              }),
          }),
        );

        const result = yield* enhancePrompt({
          draft: "让我来测试一下到底好没好",
          modelSelection: { instanceId: staleCustomId, model: "models/gemini-3.5-flash-lite" },
          targetLocale: "zh",
        }).pipe(Effect.provide(env));

        expect(result.enhanced).toContain("请验证提示词增强链路");
        expect(yield* Ref.get(seenSelections)).toEqual([
          { instanceId: googleId, model: "models/gemini-3.5-flash-lite" },
        ]);
      }),
  );

  it.live("benchmarks resolved direct Text Generator models via RPC", () =>
    Effect.gen(function* () {
      const googleId = ProviderInstanceId.make("gemini");
      const seenSelections = yield* Ref.make<ReadonlyArray<ModelSelection>>([]);
      const mockTextGen: ProviderTextGeneration = {
        generateCommitMessage: () => Effect.die("unused"),
        generatePrContent: () => Effect.die("unused"),
        generateBranchName: () => Effect.die("unused"),
        generateThreadTitle: () => Effect.die("unused"),
        generateReviewGuide: () => Effect.die("unused"),
        generatePromptSuggestion: () => Effect.die("unused"),
        generateTranscriptionPostProcessing: (input) =>
          Ref.update(seenSelections, (list) => [...list, input.modelSelection]).pipe(
            Effect.as({ transcription: "OK" }),
          ),
      };
      const env = Layer.mergeAll(
        NodeServices.layer,
        ServerSettings.layerTest({
          providerInstances: { [instanceId]: { driver } },
          textGenerators: {
            [googleId]: {
              kind: "openaiCompatible",
              baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
              apiKey: "redacted",
              enabled: true,
            },
          },
          textGenerationModelSelection: modelSelection,
        }).pipe(Layer.orDie),
        Layer.succeed(TextGeneration.TextGeneration, mockTextGen),
        Layer.mock(TextGenerators.TextGenerators)({
          listModels: () =>
            Effect.succeed({
              models: [
                { id: "models/gemini-2.5-flash", name: "Gemini 2.5 Flash" },
                { id: "models/gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite" },
                { id: "models/gemini-3.8-flash", name: "Gemini 3.8 Flash" },
              ],
            }),
        }),
      );

      const bench = yield* benchmarkAssistModels({ targetLocale: "zh" }).pipe(Effect.provide(env));
      expect(bench.translate.ok).toBe(true);
      expect(bench.translate.model).toBe("models/gemini-3.5-flash-lite");
      expect(bench.translate.durationMs).toBeGreaterThanOrEqual(1);
      expect(bench.enhance.ok).toBe(true);
      expect(bench.enhance.model).toBe("models/gemini-3.8-flash");
      expect(bench.enhance.durationMs).toBeGreaterThanOrEqual(1);
      expect(yield* Ref.get(seenSelections)).toEqual([
        { instanceId: googleId, model: "models/gemini-3.5-flash-lite" },
        { instanceId: googleId, model: "models/gemini-3.8-flash" },
      ]);
    }),
  );

  it.live("enhances prompts with AGENTS.md, git status, and recent turns context", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspace = yield* fs.makeTempDirectoryScoped({ prefix: "evie-assist-ws-" });
      yield* fs.writeFileString(
        path.join(workspace, "AGENTS.md"),
        "Always reply in Chinese. Token=sk-proj-secretsecretsecret9999",
      );
      const capturedPrompts = yield* Ref.make<ReadonlyArray<string>>([]);

      const env = Layer.mergeAll(
        NodeServices.layer,
        ServerSettings.layerTest({
          providerInstances: { [instanceId]: { driver } },
          textGenerationModelSelection: modelSelection,
        }).pipe(Layer.orDie),
        makeMockTextGeneration((prompt) =>
          Ref.update(capturedPrompts, (list) => [...list, prompt]).pipe(
            Effect.as("重构侧边栏静默雷达样式，保持零彩色边框并在变更后跑完浏览器测试。"),
          ),
        ),
        Layer.mock(ProjectStore.ProjectStoreV2)({
          get: () =>
            Effect.succeedSome({
              projectId,
              title: "Evie",
              workspaceRoot: workspace,
            } as never),
        }),
        Layer.mock(GitManager.GitManager)({
          localStatus: () =>
            Effect.succeed({
              isRepo: true,
              hasPrimaryRemote: true,
              isDefaultRef: true,
              refName: "evie/main",
              hasWorkingTreeChanges: true,
              workingTree: {
                files: [
                  { path: "apps/web/src/weft/sidebarRadar.ts", insertions: 12, deletions: 3 },
                ],
                insertions: 12,
                deletions: 3,
              },
            } as never),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: () =>
            Effect.succeed({
              messages: [
                {
                  id: MessageId.make("m1"),
                  role: "user",
                  text: "先看看侧边栏为什么有黄框",
                  streaming: false,
                },
                {
                  id: MessageId.make("m2"),
                  role: "assistant",
                  text: "已经定位到 sidebar-radar.css 里的边框规则。",
                  streaming: false,
                },
              ],
            } as never),
        }),
      );

      const result = yield* enhancePrompt({
        draft: "帮我改下侧边栏样式别太吵",
        projectId,
        threadId,
        includeProjectRules: true,
        includeGitStatus: true,
        includeRecentTurns: true,
        customPreference: "保持简洁分段",
      }).pipe(Effect.provide(env));

      expect(result.enhanced).toContain("重构侧边栏静默雷达样式");
      expect(result.contextTags).toEqual(["AGENTS.md", "git", "history"]);
      const [sentPrompt] = yield* Ref.get(capturedPrompts);
      expect(sentPrompt).toContain("Always reply in Chinese.");
      expect(sentPrompt).not.toContain("sk-proj-secretsecretsecret9999");
      expect(sentPrompt).toContain("apps/web/src/weft/sidebarRadar.ts");
      expect(sentPrompt).toContain("sidebar-radar.css");
      expect(sentPrompt).toContain("保持简洁分段");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    "excludes trailing internal delegated/restart/compaction wakes and sorts recent turns by run ordinal",
    () =>
      Effect.gen(function* () {
        const capturedPrompts = yield* Ref.make<Array<string>>([]);
        const threadId = ThreadId.make("thread:assist-recent-order");
        const run1 = RunId.make("run:assist:1");
        const run2 = RunId.make("run:assist:2");
        const run3 = RunId.make("run:assist:3");
        const run4 = RunId.make("run:assist:4");
        const run5 = RunId.make("run:assist:5");
        const env = Layer.mergeAll(
          NodeServices.layer,
          ServerSettings.layerTest({
            providerInstances: { [instanceId]: { driver } },
            textGenerationModelSelection: modelSelection,
          }).pipe(Layer.orDie),
          makeMockTextGeneration((prompt) =>
            Ref.update(capturedPrompts, (items) => [...items, prompt]).pipe(
              Effect.as("确认实机无彩色锯齿后，推进二期视觉剪贴板中心与设置面板开发。"),
            ),
          ),
          Layer.mock(TextGenerators.TextGenerators)({
            listModels: () => Effect.succeed({ models: [] }),
            runner: () => Effect.undefined,
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([]),
          }),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: () =>
              Effect.succeed({
                runs: [
                  {
                    id: run1,
                    ordinal: 1,
                    status: "completed",
                    userMessageId: MessageId.make("m:wake:1"),
                  },
                  {
                    id: run2,
                    ordinal: 2,
                    status: "rolled_back",
                    userMessageId: MessageId.make("m:rollback:2"),
                  },
                  {
                    id: run3,
                    ordinal: 3,
                    status: "completed",
                    userMessageId: MessageId.make("m:user:3"),
                  },
                  {
                    id: run4,
                    ordinal: 4,
                    status: "completed",
                    userMessageId: MessageId.make("m:compact:4"),
                  },
                  {
                    id: run5,
                    ordinal: 5,
                    status: "completed",
                    userMessageId: MessageId.make("m:user:5"),
                  },
                ],
                messages: [
                  {
                    id: MessageId.make("m:rollback:2"),
                    runId: run2,
                    role: "user",
                    text: "回滚分支的废弃提问",
                    streaming: false,
                    createdBy: "user",
                    creationSource: "web",
                  },
                  {
                    id: MessageId.make("m:user:5"),
                    runId: run5,
                    role: "user",
                    text: "我主要在意彩色锯齿问题，其他两个顺手修了。",
                    streaming: false,
                    createdBy: "user",
                    creationSource: "web",
                  },
                  {
                    id: MessageId.make("m:assistant:5"),
                    runId: run5,
                    role: "assistant",
                    text: "彩色锯齿已彻底修干净，实机确认后可推进二期。",
                    streaming: false,
                    createdBy: "agent",
                    creationSource: "provider",
                  },
                  // Older real turn arriving out of order + idle compaction summary.
                  {
                    id: MessageId.make("m:user:3"),
                    runId: run3,
                    role: "user",
                    text: "深色底出现彩色锯齿",
                    streaming: false,
                    createdBy: "user",
                    creationSource: "web",
                  },
                  {
                    id: MessageId.make("m:compact:4"),
                    runId: run4,
                    role: "user",
                    text: "/compact",
                    streaming: false,
                    createdBy: "agent",
                    creationSource: "server",
                    idleCompaction: "beforeCacheExpires",
                  },
                  {
                    id: MessageId.make("m:assistant:4"),
                    runId: run4,
                    role: "assistant",
                    text: "Compaction summary noise",
                    streaming: false,
                    createdBy: "agent",
                    creationSource: "provider",
                  },
                  // Trailing internal wakes sorted after real turns by ProjectionStore.
                  {
                    id: MessageId.make("m:wake:1"),
                    runId: run1,
                    role: "user",
                    text: "Delegated task node:audit-1 (深度审核) [completed]",
                    streaming: false,
                    createdBy: "agent",
                    creationSource: "server",
                    delegatedCompletion: {
                      parentRunId: run1,
                      generation: 1,
                      taskIds: [NodeId.make("node:audit-1")],
                    },
                  },
                  {
                    id: MessageId.make("m:restart:1"),
                    runId: run1,
                    role: "user",
                    text: "Continue where you left off. Your last turn was cut short.",
                    streaming: false,
                    createdBy: "agent",
                    creationSource: "server",
                    notification: {
                      source: { kind: "system" },
                      outcome: "updated",
                      summary: "T3 Code restarted and resumed this turn",
                    },
                  },
                ],
              } as never),
          }),
        );

        const result = yield* enhancePrompt({
          draft: "没问题，开始做二期",
          threadId,
          includeProjectRules: false,
          includeGitStatus: false,
          includeRecentTurns: true,
        }).pipe(Effect.provide(env));

        expect(result.contextTags).toEqual(["history"]);
        const [sentPrompt] = yield* Ref.get(capturedPrompts);
        expect(sentPrompt).not.toContain("Delegated task");
        expect(sentPrompt).not.toContain("Continue where you left off");
        expect(sentPrompt).not.toContain("Compaction summary noise");
        expect(sentPrompt).not.toContain("回滚分支的废弃提问");
        expect(sentPrompt).toContain("深色底出现彩色锯齿");
        expect(sentPrompt).toContain("彩色锯齿已彻底修干净，实机确认后可推进二期。");
        expect(sentPrompt!.indexOf("深色底出现彩色锯齿")).toBeLessThan(
          sentPrompt!.indexOf("我主要在意彩色锯齿问题"),
        );
        expect(sentPrompt!.indexOf("我主要在意彩色锯齿问题")).toBeLessThan(
          sentPrompt!.indexOf("彩色锯齿已彻底修干净"),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    "short-circuits already-localized text, caches translations, and enforces RPC scopes",
    () =>
      Effect.gen(function* () {
        const calls = yield* Ref.make(0);
        const env = Layer.mergeAll(
          NodeServices.layer,
          ServerSettings.layerTest({
            providerInstances: { [instanceId]: { driver } },
            textGenerationModelSelection: modelSelection,
          }).pipe(Layer.orDie),
          makeMockTextGeneration(() =>
            Ref.updateAndGet(calls, (count) => count + 1).pipe(
              Effect.as("正在检查 `ComposerAtmosphere.ts` 中的审批弧光坐标。"),
            ),
          ),
        );

        // Already Chinese -> 0 LLM calls.
        const skipped = yield* translateText({
          kind: "thinking",
          text: "已经确认 `sidebarRadar.ts` 不会覆盖原有伪元素。",
          targetLocale: "zh",
        }).pipe(Effect.provide(env));
        expect(skipped.translated).toContain("sidebarRadar.ts");
        expect(yield* Ref.get(calls)).toBe(0);

        // Unique English text -> 1 call, repeated -> cached (still 1 call).
        const uniqueInput = {
          kind: "thinking" as const,
          text: "Inspecting ComposerAtmosphere.ts seam coordinates for test run 7319.",
          targetLocale: "zh",
        };
        const first = yield* translateText(uniqueInput).pipe(Effect.provide(env));
        const second = yield* translateText(uniqueInput).pipe(Effect.provide(env));
        expect(first.translated).toBe("正在检查 `ComposerAtmosphere.ts` 中的审批弧光坐标。");
        expect(second.translated).toBe(first.translated);
        expect(yield* Ref.get(calls)).toBe(1);

        // Verify RPC scope enforcement on EVIE_ASSIST_SERVER_FEATURE.
        const merged = mergeRpcContributionGroups(
          RpcGroup.make(),
          EVIE_ASSIST_SERVER_FEATURE.rpc ?? [],
        ) as unknown as RpcGroup.RpcGroup<EvieAssistRpc>;
        const readOnlyClient = yield* RpcTest.makeClient(merged).pipe(
          Effect.provide(
            Layer.mergeAll(
              rpcContributionHandlersLayer(EVIE_ASSIST_SERVER_FEATURE.rpc ?? [], {
                currentSessionId: AuthSessionId.make("evie-assist-scope-test"),
              }) as Layer.Layer<Rpc.ToHandler<EvieAssistRpc>>,
              RpcAuthorization.layer(
                [AuthOrchestrationReadScope],
                undefined,
                rpcContributionScopes(EVIE_ASSIST_SERVER_FEATURE.rpc ?? []),
              ),
            ).pipe(Layer.provide(env)),
          ),
        );

        const viaReadRpc = yield* readOnlyClient[EVIE_ASSIST_RPC_METHODS.translate](uniqueInput);
        expect(viaReadRpc.translated).toBe(first.translated);

        const viaBenchmarkRpc = yield* readOnlyClient[EVIE_ASSIST_RPC_METHODS.benchmark]({
          targetLocale: "zh",
        });
        expect(viaBenchmarkRpc.translate.ok).toBe(true);
        expect(viaBenchmarkRpc.enhance.ok).toBe(true);

        const forbiddenEnhance = yield* readOnlyClient[EVIE_ASSIST_RPC_METHODS.enhancePrompt]({
          draft: "rewrite this",
        }).pipe(Effect.flip);
        expect(forbiddenEnhance).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: AuthOrchestrationOperateScope,
        });
      }),
  );

  it.live(
    "skips unreachable direct Text Generator instead of double-waiting and falls back to ready CLI provider in auto mode",
    () =>
      Effect.gen(function* () {
        resetEvieAssistHealthStateForTest();
        const customId = ProviderInstanceId.make("custom");
        const agyId = ProviderInstanceId.make("antigravity");
        const seenSelections = yield* Ref.make<ReadonlyArray<ModelSelection>>([]);
        const listModelCalls = yield* Ref.make(0);

        const mockTextGen: ProviderTextGeneration = {
          generateCommitMessage: () => Effect.die("unused"),
          generatePrContent: () => Effect.die("unused"),
          generateBranchName: () => Effect.die("unused"),
          generateThreadTitle: () => Effect.die("unused"),
          generateReviewGuide: () => Effect.die("unused"),
          generatePromptSuggestion: () => Effect.die("unused"),
          generateTranscriptionPostProcessing: (input) =>
            Ref.update(seenSelections, (list) => [...list, input.modelSelection]).pipe(
              Effect.as({ transcription: "排查大爆炸界面闪退和 Dock 栏切换卡顿的根因。" }),
            ),
        };

        const envWithFallback = Layer.mergeAll(
          NodeServices.layer,
          ServerSettings.layerTest({
            providerInstances: {
              [agyId]: { driver: ProviderDriverKind.make("antigravity"), enabled: true },
            },
            textGenerators: {
              [customId]: {
                kind: "openaiCompatible",
                label: "Google AI Studio",
                baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
                apiKey: "redacted",
                enabled: true,
              },
            },
            textGenerationModelSelection: {
              instanceId: customId,
              model: "models/gemini-3.5-flash-lite",
            },
          }).pipe(Layer.orDie),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([
              {
                instanceId: agyId,
                driver: ProviderDriverKind.make("antigravity"),
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                supportsTextGeneration: true,
                models: [{ slug: "gemini-3.8-flash", supportsTextGeneration: true }],
              } as never,
            ]),
          }),
          Layer.succeed(TextGeneration.TextGeneration, mockTextGen),
          Layer.mock(TextGenerators.TextGenerators)({
            listModels: () =>
              Ref.update(listModelCalls, (n) => n + 1).pipe(
                Effect.andThen(
                  Effect.fail(
                    new TextGeneratorError({
                      detail:
                        "Couldn't reach Google AI Studio. Check the base URL and your connection.",
                    }),
                  ),
                ),
              ),
          }),
        );

        const first = yield* enhancePrompt({
          draft: "大爆炸会闪退，dock 栏切换卡顿",
          targetLocale: "zh",
        }).pipe(Effect.provide(envWithFallback));

        expect(first.enhanced).toContain("排查大爆炸界面闪退");
        // Never attempted the unreachable Google AI Studio generator for chat/completions.
        expect(yield* Ref.get(seenSelections)).toEqual([
          { instanceId: agyId, model: "gemini-3.8-flash" },
        ]);
        expect(yield* Ref.get(listModelCalls)).toBe(1);

        // Cooldown prevents re-probing the unreachable generator on the very next click.
        yield* enhancePrompt({
          draft: "再试一次",
          targetLocale: "zh",
        }).pipe(Effect.provide(envWithFallback));
        expect(yield* Ref.get(listModelCalls)).toBe(1);

        // When NO fallback provider exists, fail fast with the catalog error instead of waiting a second time.
        resetEvieAssistHealthStateForTest();
        const soloAttempts = yield* Ref.make(0);
        const envNoFallback = Layer.mergeAll(
          NodeServices.layer,
          ServerSettings.layerTest({
            providerInstances: {},
            textGenerators: {
              [customId]: {
                kind: "openaiCompatible",
                label: "Google AI Studio",
                baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
                apiKey: "redacted",
                enabled: true,
              },
            },
            textGenerationModelSelection: {
              instanceId: customId,
              model: "models/gemini-3.5-flash-lite",
            },
          }).pipe(Layer.orDie),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([]),
          }),
          Layer.succeed(TextGeneration.TextGeneration, {
            ...mockTextGen,
            generateTranscriptionPostProcessing: () =>
              Ref.update(soloAttempts, (n) => n + 1).pipe(
                Effect.andThen(
                  Effect.fail(
                    new TextGenerationError({
                      operation: "generateTranscriptionPostProcessing",
                      detail: "should not be called twice",
                    }),
                  ),
                ),
              ),
          }),
          Layer.mock(TextGenerators.TextGenerators)({
            listModels: () =>
              Effect.fail(
                new TextGeneratorError({
                  detail:
                    "Couldn't reach Google AI Studio. Check the base URL and your connection.",
                }),
              ),
          }),
        );

        const failed = yield* enhancePrompt({
          draft: "测试无备选快速失败",
          targetLocale: "zh",
        }).pipe(Effect.provide(envNoFallback), Effect.flip);
        expect(failed.message).toContain("Couldn't reach Google AI Studio");
        expect(yield* Ref.get(soloAttempts)).toBe(0);
      }),
  );

  it.live(
    "falls back to a ready CLI provider when a previously cached direct Text Generator fails at runtime",
    () =>
      Effect.gen(function* () {
        resetEvieAssistHealthStateForTest();
        const customId = ProviderInstanceId.make("custom");
        const agyId = ProviderInstanceId.make("antigravity");
        const seenSelections = yield* Ref.make<ReadonlyArray<ModelSelection>>([]);

        const mockTextGen: ProviderTextGeneration = {
          generateCommitMessage: () => Effect.die("unused"),
          generatePrContent: () => Effect.die("unused"),
          generateBranchName: () => Effect.die("unused"),
          generateThreadTitle: () => Effect.die("unused"),
          generateReviewGuide: () => Effect.die("unused"),
          generatePromptSuggestion: () => Effect.die("unused"),
          generateTranscriptionPostProcessing: (input) =>
            Ref.update(seenSelections, (list) => [...list, input.modelSelection]).pipe(
              Effect.andThen(
                input.modelSelection.instanceId === customId
                  ? Effect.fail(
                      new TextGenerationError({
                        operation: "generateTranscriptionPostProcessing",
                        detail:
                          "Couldn't reach Google AI Studio. Check the base URL and your connection.",
                      }),
                    )
                  : Effect.succeed({ transcription: "已通过备选模型完成提示词增强。" }),
              ),
            ),
        };

        const env = Layer.mergeAll(
          NodeServices.layer,
          ServerSettings.layerTest({
            providerInstances: {
              [agyId]: { driver: ProviderDriverKind.make("antigravity"), enabled: true },
            },
            textGenerators: {
              [customId]: {
                kind: "openaiCompatible",
                label: "Google AI Studio",
                baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
                apiKey: "redacted",
                enabled: true,
              },
            },
            textGenerationModelSelection: {
              instanceId: customId,
              model: "models/gemini-3.5-flash-lite",
            },
          }).pipe(Layer.orDie),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([
              {
                instanceId: agyId,
                driver: ProviderDriverKind.make("antigravity"),
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                supportsTextGeneration: true,
                models: [{ slug: "gemini-3.8-flash", supportsTextGeneration: true }],
              } as never,
            ]),
          }),
          Layer.succeed(TextGeneration.TextGeneration, mockTextGen),
          Layer.mock(TextGenerators.TextGenerators)({
            listModels: () =>
              Effect.succeed({
                models: [{ id: "models/gemini-3.8-flash", name: "Gemini 3.8 Flash" }],
              }),
          }),
        );

        const result = yield* enhancePrompt({
          draft: "帮我优化这段提问",
          targetLocale: "zh",
        }).pipe(Effect.provide(env));
        expect(result.enhanced).toBe("已通过备选模型完成提示词增强。");
        expect(yield* Ref.get(seenSelections)).toEqual([
          { instanceId: customId, model: "models/gemini-3.8-flash" },
          { instanceId: agyId, model: "gemini-3.8-flash" },
        ]);
      }),
  );

  it.live(
    "retries transient 503 and socket resets once in TextGenerator driver, skips retry on unchanged connect timeout, and repairs raw newlines in JSON strings",
    () =>
      Effect.gen(function* () {
        let statusAttempts = 0;
        const transient503Fetch: typeof fetch = async () => {
          statusAttempts += 1;
          if (statusAttempts === 1) {
            return Response.json({ error: { message: "Overloaded" } }, { status: 503 });
          }
          return Response.json({
            choices: [{ finish_reason: "stop", message: { content: '{"transcription":"ok"}' } }],
          });
        };
        const recovered503 = yield* TEXT_GENERATOR_DRIVERS.openaiCompatible
          .generate(
            {
              baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
              apiKey: "secret",
              label: "Google AI Studio",
            },
            "models/gemini-3.8-flash",
            "hi",
          )
          .pipe(
            Effect.provide(FetchHttpClient.layer),
            Effect.provideService(FetchHttpClient.Fetch, transient503Fetch),
          );
        expect(recovered503).toBe('{"transcription":"ok"}');
        expect(statusAttempts).toBe(2);

        let resetAttempts = 0;
        const socketResetFetch: typeof fetch = async () => {
          resetAttempts += 1;
          if (resetAttempts === 1) {
            const socketErr = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
            throw Object.assign(new TypeError("fetch failed"), { cause: socketErr });
          }
          return Response.json({
            choices: [{ finish_reason: "stop", message: { content: "recovered" } }],
          });
        };
        const recoveredReset = yield* TEXT_GENERATOR_DRIVERS.openaiCompatible
          .generate(
            {
              baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
              apiKey: "secret",
              label: "Google AI Studio",
            },
            "models/gemini-3.8-flash",
            "hi",
          )
          .pipe(
            Effect.provide(FetchHttpClient.layer),
            Effect.provideService(FetchHttpClient.Fetch, socketResetFetch),
          );
        expect(recoveredReset).toBe("recovered");
        expect(resetAttempts).toBe(2);

        let timeoutAttempts = 0;
        const timeoutFetch: typeof fetch = async () => {
          timeoutAttempts += 1;
          const timeoutErr = Object.assign(new Error("Connect Timeout Error"), {
            name: "ConnectTimeoutError",
            code: "UND_ERR_CONNECT_TIMEOUT",
          });
          throw Object.assign(new TypeError("fetch failed"), { cause: timeoutErr });
        };
        const timeoutError = yield* TEXT_GENERATOR_DRIVERS.openaiCompatible
          .generate(
            {
              baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
              apiKey: "secret",
              label: "Google AI Studio",
            },
            "models/gemini-3.8-flash",
            "hi",
          )
          .pipe(
            Effect.provide(FetchHttpClient.layer),
            Effect.provideService(FetchHttpClient.Fetch, timeoutFetch),
            Effect.flip,
          );
        expect(timeoutError.detail).toContain("Couldn't reach Google AI Studio");
        expect(timeoutAttempts).toBe(1);

        // Google AI Studio wraps OpenAI-compatible chat error bodies in a single-element array.
        const googleArrayErrorFetch: typeof fetch = async () =>
          Response.json([{ error: { code: 400, message: "Please pass a valid API key" } }], {
            status: 400,
          });
        const arrayError = yield* TEXT_GENERATOR_DRIVERS.openaiCompatible
          .generate(
            {
              baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
              apiKey: "bad",
              label: "Google AI Studio",
            },
            "models/gemini-3.8-flash",
            "hi",
          )
          .pipe(
            Effect.provide(FetchHttpClient.layer),
            Effect.provideService(FetchHttpClient.Fetch, googleArrayErrorFetch),
            Effect.flip,
          );
        expect(arrayError.detail).toBe(
          "Google AI Studio returned HTTP 400: Please pass a valid API key",
        );

        // Multi-line enhanced prompts with literal newlines inside JSON strings decode cleanly.
        const decoded = yield* TextGenerationOperations.decodeJsonReply(
          {
            operation: "generateTranscriptionPostProcessing",
            outputSchema: Schema.Struct({ transcription: Schema.String }),
          },
          "Google AI Studio",
          '{"transcription": "1. 修复大爆炸闪退\n2. 优化 Dock 栏切换性能"}',
        );
        expect(decoded).toEqual({
          transcription: "1. 修复大爆炸闪退\n2. 优化 Dock 栏切换性能",
        });
      }),
  );

  it.effect(
    "triageThread clamps urgent to high, redacts secrets, injects learned rules, and caches identical inputs",
    () =>
      Effect.gen(function* () {
        expect(
          parseEvieTriageResponse(
            '{"priority":"urgent","headline":"生产构建报错 — 等待确认","reason":"阻塞发布","decisionKind":"question","question":"要现在直接提交并发布新版吗？","options":[{"label":"直接提交并发布新版","replyText":"直接提交并发布新版","recommended":true},{"label":"先继续体验再一起发","replyText":"先不发，我再体验一下"}]}',
            "medium",
          ),
        ).toEqual({
          priority: "high",
          headline: "生产构建报错 - 等待确认",
          reason: "阻塞发布",
          decisionKind: "question",
          question: "要现在直接提交并发布新版吗？",
          options: [
            {
              label: "直接提交并发布新版",
              replyText: "直接提交并发布新版",
              recommended: true,
            },
            {
              label: "先继续体验再一起发",
              replyText: "先不发，我再体验一下",
            },
          ],
        });

        expect(
          parseEvieTriageResponse(
            '{"priority":"medium","headline":"已完成打包","reason":"常规任务","decisionKind":"review","options":[{"label":"假选项1","replyText":"1"},{"label":"假选项2","replyText":"2"}]}',
            "medium",
          ),
        ).toEqual({
          priority: "medium",
          headline: "已完成打包",
          reason: "常规任务",
          decisionKind: "review",
        });

        let calls = 0;
        let seenPrompt = "";
        const mockTextGen = makeMockTextGeneration((prompt) => {
          calls += 1;
          seenPrompt = prompt;
          return Effect.succeed(
            JSON.stringify({
              priority: "urgent",
              headline: "确认是否发布 v0.1.18",
              reason: "命中发布高优规则",
            }),
          );
        });

        const settingsLayer = ServerSettings.ServerSettingsService.layerTest({
          textGenerationModelSelection: modelSelection,
        });

        const input = {
          threadTitle: "Release v0.1.18 with API_KEY=supersecretvalue999",
          projectTitle: "Evie",
          providerLabel: "Codex",
          urgency: "unread" as const,
          activitySummary: "Finished build and checks",
          learnedRules: ["[high] Prioritize release and deploy threads"],
          recentCorrections: ['[Evie] "Release v0.1.17" (unread): medium -> urgent'],
          targetLocale: "zh",
        };

        const run = triageThread(input).pipe(
          Effect.provide(Layer.mergeAll(mockTextGen, settingsLayer, NodeServices.layer)),
        );

        const first = yield* run;
        const second = yield* run;

        expect(first).toEqual({
          priority: "high",
          headline: "确认是否发布 v0.1.18",
          reason: "命中发布高优规则",
        });
        expect(second).toEqual(first);
        expect(calls).toBe(1);
        expect(seenPrompt).not.toContain("supersecretvalue999");
        expect(seenPrompt).toContain("[REDACTED]");
        expect(seenPrompt).toContain("Prioritize release and deploy threads");
        expect(seenPrompt).toContain("Release v0.1.17");
      }),
  );

  it.effect(
    "analyzeSmartCapsule enforces candidate whitelist anti-hallucination, redacts secrets, and caches identical inputs",
    () =>
      Effect.gen(function* () {
        resetEvieSmartCapsuleCacheForTest();

        expect(
          parseEvieSmartCapsuleResponse(
            JSON.stringify({
              headline: "新方案文档已生成 — 待确认是否删除旧接口",
              picks: [
                { candidateId: "F1", label: "打开设计方案", detail: "docs/plan.md" },
                { candidateId: "U99", label: "伪造网址", detail: "https://evil.example" },
                { candidateId: "F1", label: "重复项" },
              ],
              suggestions: [
                {
                  kind: "reply-choice",
                  label: "直接删旧接口",
                  detail: "保持代码最干净",
                  replyText: "直接删旧接口，不用留兼容层。",
                  recommended: true,
                },
                {
                  kind: "reply-choice",
                  label: "先留兼容过渡",
                  replyText: "先保留一层兼容过渡。",
                  recommended: true,
                },
              ],
            }),
            new Set(["F1", "U1"]),
          ),
        ).toEqual({
          headline: "新方案文档已生成 - 待确认是否删除旧接口",
          picks: [{ candidateId: "F1", label: "打开设计方案", detail: "docs/plan.md" }],
          suggestions: [
            {
              kind: "reply-choice",
              label: "直接删旧接口",
              detail: "保持代码最干净",
              replyText: "直接删旧接口，不用留兼容层。",
              recommended: true,
            },
            {
              kind: "reply-choice",
              label: "先留兼容过渡",
              replyText: "先保留一层兼容过渡。",
            },
          ],
        });

        // Rejects generic wrap-up filler suggestions (e.g. "讨论其余事情", "Continue")
        // and strips `recommended` whenever fewer than 2 reply-choice options exist.
        expect(
          parseEvieSmartCapsuleResponse(
            JSON.stringify({
              headline: "Evie 0.1.19 夜间版已发布",
              picks: [{ candidateId: "U1", label: "查看 Release" }],
              suggestions: [
                {
                  kind: "fill-prompt",
                  label: "讨论其余事情",
                  detail: "发版完成，继续讨论接下来的事项",
                  replyText: "发版完成，继续讨论接下来的事项",
                  recommended: true,
                },
                {
                  kind: "fill-prompt",
                  label: "Continue",
                  replyText: "Continue",
                },
              ],
            }),
            new Set(["U1"]),
          ),
        ).toEqual({
          headline: "Evie 0.1.19 夜间版已发布",
          picks: [{ candidateId: "U1", label: "查看 Release" }],
          suggestions: [],
        });

        expect(
          parseEvieSmartCapsuleResponse(
            JSON.stringify({
              headline: "本地改动待提交",
              picks: [],
              suggestions: [
                {
                  kind: "reply-choice",
                  label: "提交当前改动",
                  replyText: "帮我提交当前改动",
                  recommended: true,
                },
              ],
            }),
            new Set(),
          ),
        ).toEqual({
          headline: "本地改动待提交",
          picks: [],
          suggestions: [
            {
              kind: "reply-choice",
              label: "提交当前改动",
              replyText: "帮我提交当前改动",
            },
          ],
        });

        let calls = 0;
        let seenPrompt = "";
        const mockTextGen = makeMockTextGeneration((prompt) => {
          calls += 1;
          seenPrompt = prompt;
          return Effect.succeed(
            JSON.stringify({
              headline: "本地预览与方案文档已就绪",
              picks: [
                { candidateId: "U1", label: "打开预览 :5733" },
                { candidateId: "HALLUCINATED", label: "打开假文件" },
              ],
              suggestions: [
                {
                  kind: "reply-choice",
                  label: "采用自动智能触发",
                  replyText: "采用自动智能触发，直接落地。",
                  recommended: true,
                },
              ],
            }),
          );
        });

        const settingsLayer = ServerSettings.ServerSettingsService.layerTest({
          textGenerationModelSelection: modelSelection,
        });

        const input = {
          sourceId: "env-1:thread-1:msg-1",
          userPrompt: "帮我检查 API_KEY=supersecretvalue999 后的方案",
          assistantText:
            "已完成修改，请在 http://127.0.0.1:5733 查看预览，决定是否采用自动智能触发。",
          candidates: [
            {
              id: "U1",
              kind: "open-url" as const,
              label: "打开预览 :5733",
              target: "http://127.0.0.1:5733/",
            },
          ],
          targetLocale: "zh",
        };

        const run = analyzeSmartCapsule(input).pipe(
          Effect.provide(Layer.mergeAll(mockTextGen, settingsLayer, NodeServices.layer)),
        );

        const first = yield* run;
        const second = yield* run;

        expect(first).toEqual({
          headline: "本地预览与方案文档已就绪",
          picks: [{ candidateId: "U1", label: "打开预览 :5733" }],
          suggestions: [
            {
              kind: "reply-choice",
              label: "采用自动智能触发",
              replyText: "采用自动智能触发，直接落地。",
            },
          ],
        });
        expect(second).toEqual(first);
        expect(calls).toBe(1);
        expect(seenPrompt).not.toContain("supersecretvalue999");
        expect(seenPrompt).toContain("[REDACTED]");
      }),
  );
});
