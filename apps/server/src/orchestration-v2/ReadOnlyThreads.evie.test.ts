import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProjectId,
  ProviderSessionId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import {
  CLAUDE_READ_ONLY_ALLOWED_TOOLS,
  CLAUDE_READ_ONLY_T3_MCP_ALLOWED_TOOLS,
  claudeMcpQueryOverrides,
  claudeRuntimeQueryPolicyForRuntimePolicy,
} from "./Adapters/ClaudeAdapter.ts";
import { buildCodexTurnStartParams } from "./Adapters/CodexAdapter.ts";
import * as ProjectStore from "./ProjectStore.ts";
import {
  isReadOnlyThread,
  markReadOnlyThread,
  registerReadOnlyThreadResolver,
  unmarkReadOnlyThread,
} from "./ReadOnlyThreads.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const projectId = ProjectId.make("project:evie-readonly-gate");
const codexInstanceId = ProviderInstanceId.make("codex-readonly-test");
const claudeInstanceId = ProviderInstanceId.make("claude-readonly-test");

function makeThread(threadId: ThreadId, instanceId: ProviderInstanceId, model: string) {
  const now = DateTime.makeUnsafe("2026-11-28T00:00:00.000Z");
  return OrchestrationV2AppThread.make({
    id: threadId,
    projectId,
    title: "Read-only worker thread",
    providerInstanceId: instanceId,
    modelSelection: { instanceId, model },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: threadId,
    },
    forkedFrom: null,
    createdBy: "agent",
    creationSource: "server",
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    sidebarHidden: true,
  });
}

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "evie-readonly-test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "evie-readonly-test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

describe("Evie Gate 2: ReadOnlyThreads + RuntimePolicy + McpToolAccess", () => {
  it.effect(
    "resolves readOnly sandboxPolicy + approvalPolicy:'never' for marked or resolver-backed threads and enforces codex/claudeAgent adapter read-only policies",
    () =>
      Effect.gen(function* () {
        const markedThreadId = ThreadId.make("thread:evie-ro-marked");
        const resolvedThreadId = ThreadId.make("thread:evie-ro-resolved");
        const normalThreadId = ThreadId.make("thread:evie-ro-normal");

        const projectsLayer = Layer.succeed(ProjectStore.ProjectStoreV2, {
          get: () =>
            Effect.succeedSome({
              id: projectId,
              title: "ReadOnly Test",
              workspaceRoot: "/tmp/evie-ro-workspace",
              defaultModelSelection: null,
              scripts: [],
              createdAt: "2026-11-28T00:00:00.000Z",
              updatedAt: "2026-11-28T00:00:00.000Z",
              deletedAt: null,
            } as never),
        } as never);
        const workspaceFoldersLayer = Layer.succeed(WorkspaceFolders.WorkspaceFolders, {
          forThread: () => Effect.succeed({ folders: [], extraRoots: [] }),
        } as never);
        const providerInstancesLayer = Layer.succeed(
          ProviderInstanceRegistry.ProviderInstanceRegistry,
          {
            getInstance: () => Effect.undefined,
          } as never,
        );
        const policyLayer = RuntimePolicy.layerFromProjectStore.pipe(
          Layer.provide(
            Layer.mergeAll(
              projectsLayer,
              workspaceFoldersLayer,
              providerInstancesLayer,
              AgentSourceControlEnvironment.layerNone,
              ServerSettings.layerTest({}).pipe(Layer.orDie),
            ),
          ),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* markReadOnlyThread(markedThreadId);
            yield* Effect.addFinalizer(() => unmarkReadOnlyThread(markedThreadId));
            yield* registerReadOnlyThreadResolver((tid) =>
              Effect.succeed(tid === resolvedThreadId),
            );

            expect(yield* isReadOnlyThread(markedThreadId)).toBe(true);
            expect(yield* isReadOnlyThread(resolvedThreadId)).toBe(true);
            expect(yield* isReadOnlyThread(normalThreadId)).toBe(false);

            const policy = yield* RuntimePolicy.RuntimePolicyV2;

            // Marked read-only thread (Codex)
            const codexThread = makeThread(markedThreadId, codexInstanceId, "gpt-6.2-astra");
            const codexPolicy = yield* policy.resolve({
              thread: codexThread,
              modelSelection: codexThread.modelSelection,
            });
            expect(codexPolicy.sandboxPolicy).toEqual({ type: "readOnly" });
            expect(codexPolicy.approvalPolicy).toBe("never");

            const codexParams = yield* buildCodexTurnStartParams({
              nativeThreadId: "native-codex-thread",
              codexInput: [{ type: "text", text: "Inspect only", text_elements: [] }],
              runtimePolicy: codexPolicy,
              modelSelection: codexThread.modelSelection,
            });
            expect(codexParams.sandboxPolicy).toEqual({ type: "readOnly" });
            expect(codexParams.approvalPolicy).toBe("never");

            // Resolver-backed read-only thread (survives restarts; Claude Agent)
            const claudeThread = makeThread(resolvedThreadId, claudeInstanceId, "claude-opus-5-5");
            const claudePolicy = yield* policy.resolve({
              thread: claudeThread,
              modelSelection: claudeThread.modelSelection,
            });
            expect(claudePolicy.sandboxPolicy).toEqual({ type: "readOnly" });
            expect(claudePolicy.approvalPolicy).toBe("never");

            const claudeQueryPolicy = claudeRuntimeQueryPolicyForRuntimePolicy(claudePolicy);
            expect(claudeQueryPolicy.permissionMode).toBe("dontAsk");
            expect(claudeQueryPolicy.tools).toEqual(CLAUDE_READ_ONLY_ALLOWED_TOOLS);
            expect(claudeQueryPolicy.installPermissionCallback).toBe(false);

            const mcpOverrides = claudeMcpQueryOverrides({
              mcpSession: {
                environmentId: EnvironmentId.make("env:evie-ro"),
                threadId: resolvedThreadId,
                providerSessionId: ProviderSessionId.make("session:evie-ro"),
                providerInstanceId: claudeInstanceId,
                endpoint: "http://127.0.0.1:4321/mcp",
                authorizationHeader: "Bearer test-token",
                browserToolsAvailable: false,
                orchestrationInstructions: false,
              },
              readOnlySandbox: true,
              ...(claudeQueryPolicy.allowedTools === undefined
                ? {}
                : { allowedTools: claudeQueryPolicy.allowedTools }),
            });
            expect(mcpOverrides.allowedTools).toEqual([...CLAUDE_READ_ONLY_T3_MCP_ALLOWED_TOOLS]);

            // Normal thread does not get forced readOnly sandboxPolicy
            const normalThread = makeThread(normalThreadId, codexInstanceId, "gpt-6.2-astra");
            const normalPolicy = yield* policy.resolve({
              thread: normalThread,
              modelSelection: normalThread.modelSelection,
            });
            expect(normalPolicy.sandboxPolicy).toBeUndefined();
            expect(normalPolicy.approvalPolicy).toBeUndefined();
          }).pipe(Effect.provide(policyLayer)),
        );

        // After scope cleanup, neither thread remains read-only.
        expect(yield* isReadOnlyThread(markedThreadId)).toBe(false);
        expect(yield* isReadOnlyThread(resolvedThreadId)).toBe(false);
      }),
  );

  it.effect("blocks write-declared MCP tools for read-only threads while allowing read tools", () =>
    Effect.gen(function* () {
      const readOnlyThreadId = ThreadId.make("thread:evie-mcp-ro");
      const writableThreadId = ThreadId.make("thread:evie-mcp-rw");

      const probe = {
        success: Schema.Struct({ ran: Schema.String }),
        failure: OrchestratorMcpFailure,
        failureMode: "return" as const,
        dependencies: [
          McpInvocationContext.McpInvocationContext,
          ThreadManagementService.ThreadManagementService,
        ],
      };
      const probeToolkit = Toolkit.make(
        Tool.make("sample_read", probe).annotate(Tool.Readonly, true),
        Tool.make("sample_write", probe).annotate(Tool.Readonly, false),
      );
      const probeHandlers = McpToolAccess.toLayer(probeToolkit, {
        sample_read: McpToolAccess.reads(() => Effect.succeed({ ran: "read-ok" })),
        sample_write: McpToolAccess.writes(() => Effect.succeed({ ran: "write-ok" })),
      });

      const mockThreads = Layer.succeed(ThreadManagementService.ThreadManagementService, {
        getThreadShell: (tid: ThreadId) =>
          Effect.succeed({
            ...liveThreadShell(tid),
            providerInstanceId: codexInstanceId,
          } as never),
      } as never);

      const serverLayer = McpHttpServer.toolkitRegistration(probeToolkit, probeHandlers).pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provideMerge(mockThreads),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      );

      const callTool = (toolName: string, threadId: ThreadId) =>
        McpServer.McpServer.pipe(
          Effect.flatMap((server) => server.callTool({ name: toolName, arguments: {} })),
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(McpInvocationContext.McpInvocationContext, {
                environmentId: EnvironmentId.make("env:test"),
                requestNamespace: `provider:${threadId}`,
                thread: {
                  threadId,
                  providerSessionId: `provider:${threadId}`,
                  providerInstanceId: codexInstanceId,
                },
                client: undefined,
                capabilities: new Set(["orchestration"] as const),
                issuedAt: 0,
              }),
              Layer.succeed(McpSchema.McpServerClient, mcpClient),
            ),
          ),
        );

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* markReadOnlyThread(readOnlyThreadId);
          yield* Effect.addFinalizer(() => unmarkReadOnlyThread(readOnlyThreadId));

          const roRead = yield* callTool("sample_read", readOnlyThreadId);
          expect(roRead.isError).not.toBe(true);
          expect(JSON.stringify(roRead.content)).toContain("read-ok");

          const roWrite = yield* callTool("sample_write", readOnlyThreadId);
          expect(roWrite.isError).toBe(true);
          expect(JSON.stringify(roWrite.content)).toContain("capability_denied");
          expect(JSON.stringify(roWrite.content)).toContain("read-only worker");

          const rwRead = yield* callTool("sample_read", writableThreadId);
          expect(rwRead.isError).not.toBe(true);
          expect(JSON.stringify(rwRead.content)).toContain("read-ok");

          const rwWrite = yield* callTool("sample_write", writableThreadId);
          expect(rwWrite.isError).not.toBe(true);
          expect(JSON.stringify(rwWrite.content)).toContain("write-ok");
        }).pipe(Effect.provide(serverLayer)),
      );
    }),
  );
});

it.effect("a read-only resolver that cannot answer keeps the thread read-only", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:read-only-resolver-fails");
    expect(yield* isReadOnlyThread(threadId)).toBe(false);
    yield* registerReadOnlyThreadResolver(
      () => Effect.fail("store unavailable") as unknown as Effect.Effect<boolean>,
    );
    expect(yield* isReadOnlyThread(threadId)).toBe(true);
  }).pipe(Effect.scoped),
);
