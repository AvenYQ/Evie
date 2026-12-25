import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as McpToolAccess from "./McpToolAccess.ts";
import * as McpToolAccessTestkit from "./McpToolAccess.testkit.ts";
import * as McpToolExposure from "./McpToolExposure.ts";

const hiddenTool = "fixture_hidden";
const visibleTool = "fixture_visible";

const callerCanSee = (name: string) => Effect.succeed(name !== hiddenTool);

const fixtureTool = <Name extends string>(name: Name) =>
  Tool.make(name, {
    parameters: Schema.Struct({ value: Schema.String }),
    success: Schema.Struct({ ok: Schema.Boolean }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
  });
const fixtureToolkit = Toolkit.make(fixtureTool(hiddenTool), fixtureTool(visibleTool));
const readFixture = McpToolAccess.reads(() => Effect.succeed({ ok: true }));

const layer = Layer.mergeAll(
  McpHttpServer.toolkitRegistration(
    fixtureToolkit,
    McpToolAccess.toLayer(fixtureToolkit, {
      [hiddenTool]: readFixture,
      [visibleTool]: readFixture,
    }),
  ),
  McpHttpServer.layerToolSearch,
  Layer.effectDiscard(McpToolExposure.registerToolSearchFilter(callerCanSee)),
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
);

it.effect("keeps caller-hidden tools indistinguishable from unknown tools in the proxy", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const initializePayload = {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mcp-visibility-test", version: "1.0.0" },
    } as const;
    const call = (name: string, args: Record<string, unknown>) =>
      server.callTool({ name: "tool_call", arguments: { name, arguments: args } }).pipe(
        Effect.provideService(McpSchema.McpServerClient, {
          clientId: 1,
          clientCapabilities: initializePayload.capabilities,
          clientInfo: initializePayload.clientInfo,
          protocolVersion: initializePayload.protocolVersion,
          initializePayload,
          getClient: Effect.die("unused"),
        }),
        Effect.provideService(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("mcp-visibility-test"),
          requestNamespace: "mcp-visibility-test",
          thread: {
            threadId: ThreadId.make("mcp-visibility-test"),
            providerSessionId: "mcp-visibility-test",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration"] as const),
          issuedAt: 1,
        }),
      );

    for (const name of ["fixture_unknown", hiddenTool]) {
      const outcome = yield* call(name, {}).pipe(Effect.result);
      expect(outcome).toEqual(
        Result.fail(new McpSchema.InvalidParams({ message: `Tool '${name}' not found` })),
      );
    }
    expect((yield* call(visibleTool, { value: "ok" })).structuredContent).toEqual({ ok: true });
  }).pipe(Effect.provide(layer)),
);
