import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type ModelSelection,
} from "@t3tools/contracts";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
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
import type { RpcScopeAuthorization } from "@t3tools/contracts";

import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as GitManager from "../git/GitManager.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import {
  mergeRpcContributionGroups,
  rpcContributionHandlersLayer,
  rpcContributionScopes,
} from "../product/RpcContribution.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  EVIE_ASSIST_SERVER_FEATURE,
  enhancePrompt,
  pickFastAssistModelSelection,
  translateText,
} from "./evieAssistFeature.ts";
import { sanitizeEvieGeneratedText } from "./evieAssistPrompts.ts";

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

        const forbiddenEnhance = yield* readOnlyClient[EVIE_ASSIST_RPC_METHODS.enhancePrompt]({
          draft: "rewrite this",
        }).pipe(Effect.flip);
        expect(forbiddenEnhance).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: AuthOrchestrationOperateScope,
        });
      }),
  );
});
