import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  EnvironmentId,
  EventId,
  NodeId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} from "@t3tools/contracts/environment";
import {
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
} from "@t3tools/contracts/environmentHttp";
import {
  OrchestrationV2AppThread,
  OrchestrationV2Subagent,
  OrchestrationV2SubagentCompletionWake,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadStreamItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  type ProjectEnrichmentChange,
  ProjectEnrichmentService,
} from "../project/ProjectEnrichmentService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { subscribeOrchestrationV2Thread } from "../ws.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import { EventSinkV2 } from "./EventSink.ts";
import * as OrchestrationHttp from "./http.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

class CompatTestApi extends HttpApi.make("environment").add(
  EnvironmentHttpApi.groups.orchestration,
) {}

const decodeTurnItem = Schema.decodeEffect(OrchestrationV2TurnItem);
const decodeSubagent = Schema.decodeEffect(OrchestrationV2Subagent);

// Strict upstream T3 Code mobile schema: accepts only `"always" | "settled_only"` for `completionWake`.
const OfficialUpstreamSubagentWire = Schema.Struct({
  id: NodeId,
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  parentNodeId: NodeId,
  origin: Schema.Literals(["provider_native", "app_owned"]),
  driver: ProviderDriverKind,
  providerInstanceId: ProviderInstanceId,
  childThreadId: Schema.NullOr(ThreadId),
  prompt: Schema.String,
  title: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  completionWake: Schema.optional(OrchestrationV2SubagentCompletionWake),
  status: Schema.Literals([
    "idle",
    "pending",
    "running",
    "waiting",
    "completed",
    "failed",
    "cancelled",
    "interrupted",
  ]),
  result: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.String),
  completedAt: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
const decodeOfficialSubagent = Schema.decodeUnknownSync(OfficialUpstreamSubagentWire);
const decodeBoundedSnapshot = Schema.decodeUnknownEffect(
  Schema.toCodecJson(OrchestrationV2ThreadBoundedSnapshot),
);
const decodeDetailSnapshot = Schema.decodeUnknownEffect(
  Schema.toCodecJson(OrchestrationV2ThreadDetailSnapshot),
);
const encodeSubagentWire = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2Subagent));
const encodeStreamItemWire = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));

const nowIso = "2026-12-23T10:03:00.000Z";
const now = DateTime.makeUnsafe(nowIso);
const environmentId = EnvironmentId.make("env-evie-compat");
const botThreadId = ThreadId.make("bot-chat:bot:61ff1daf-6be9-43ce-a143-998a160abd4f");
const childThreadId = ThreadId.make(
  "thread:delegated-task:bot%3Aagent-delegate%3A42f6c8beb64afbc3",
);
const subagentId = NodeId.make("node:delegated-task:bot%3Aagent-delegate%3A42f6c8beb64afbc3");
const subagentTurnItemId = TurnItemId.make(
  "turn-item:delegated-task:bot%3Aagent-delegate%3A42f6c8beb64afbc3",
);

const botThread = Schema.decodeSync(OrchestrationV2AppThread)({
  id: botThreadId,
  projectId: "5f487358-22d6-4e11-8432-89b8d483a76e",
  title: "材料把关·小企鹅",
  providerInstanceId: "antigravity",
  modelSelection: {
    instanceId: "antigravity",
    provider: "antigravity",
    model: "gemini-4-neon",
  },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { rootThreadId: botThreadId, parentThreadId: null, relationshipToParent: null },
  forkedFrom: null,
  createdBy: "user",
  creationSource: "web",
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
});

it.effect(
  "migrates legacy SQLite completionWake='never' rows across ProjectionStore, EventStore, EventSink CAS, HTTP snapshots, and WS subscribeThread",
  () =>
    Effect.gen(function* () {
      const runtime = ProviderReplayHarness.layerWithRegistry(
        { name: "subagent-completion-wake-compat" },
        ProviderAdapterRegistry.layerFromAdapters([]),
        { runEffectWorker: false },
      );
      const services = yield* Layer.build(
        Layer.mergeAll(
          runtime,
          ThreadManagementService.layer.pipe(
            Layer.provide(
              Layer.mergeAll(runtime, CommandReceiptStore.layer, ServerSettings.layerTest({})),
            ),
          ),
          OrchestrationEventStore.layer,
          ProjectStore.layer,
        ).pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
      );

      const sql = Context.get(services, SqlClient.SqlClient);
      const eventSink = Context.get(services, EventSinkV2);
      const eventStore = Context.get(services, OrchestrationEventStore.OrchestrationEventStore);
      const projectionStore = Context.get(services, ProjectionStore.ProjectionStoreV2);

      // Seed the Bot thread and its subagent turn item normally.
      const subagentTurnItem = yield* decodeTurnItem({
        id: subagentTurnItemId,
        threadId: botThreadId,
        runId: null,
        nodeId: subagentId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "running",
        title: "材料主笔·小熊猫: 审校材料",
        startedAt: now,
        completedAt: null,
        updatedAt: now,
        type: "subagent",
        subagentId,
        origin: "app_owned",
        driver: "antigravity",
        providerInstanceId: "antigravity",
        childThreadId,
        bot: {
          agentId: "bot:adc14dfc-54b6-4693-affa-a4c3a7a69203",
          name: "材料主笔·小熊猫",
        },
        prompt: "审校材料",
        result: null,
      });
      const seededSubagent = yield* decodeSubagent({
        id: subagentId,
        threadId: botThreadId,
        runId: null,
        parentNodeId: subagentId,
        origin: "app_owned",
        createdBy: "user",
        driver: "antigravity",
        providerInstanceId: "antigravity",
        providerThreadId: null,
        childThreadId,
        bot: {
          agentId: "bot:adc14dfc-54b6-4693-affa-a4c3a7a69203",
          name: "材料主笔·小熊猫",
        },
        nativeTaskRef: null,
        prompt: "审校材料",
        title: "材料主笔·小熊猫: 审校材料",
        model: "gemini-4-neon",
        completionWakeSuppressed: true,
        completionDelivery: { state: "disposed", observedByRunId: null },
        status: "running",
        result: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
      });
      yield* eventSink.write({
        events: [
          {
            id: EventId.make("evt-create-bot-thread"),
            type: "thread.created",
            threadId: botThreadId,
            occurredAt: now,
            payload: botThread,
          },
          {
            id: EventId.make("evt-legacy-subagent-never"),
            type: "subagent.updated",
            threadId: botThreadId,
            nodeId: subagentId,
            driver: ProviderDriverKind.make("antigravity"),
            providerInstanceId: ProviderInstanceId.make("antigravity"),
            occurredAt: now,
            payload: seededSubagent,
          },
          {
            id: EventId.make("evt-subagent-item"),
            type: "turn-item.updated",
            threadId: botThreadId,
            nodeId: subagentId,
            occurredAt: now,
            payload: subagentTurnItem,
          },
        ],
      });

      // Rewrite persisted JSON in-place to legacy `"completionWake":"never"` (without
      // `completionWakeSuppressed`), mirroring existing SQLite rows written prior to this fix.
      const legacySubagentJson = JSON.stringify({
        id: subagentId,
        threadId: botThreadId,
        runId: null,
        parentNodeId: subagentId,
        origin: "app_owned",
        createdBy: "user",
        driver: "antigravity",
        providerInstanceId: "antigravity",
        providerThreadId: null,
        childThreadId,
        bot: {
          agentId: "bot:adc14dfc-54b6-4693-affa-a4c3a7a69203",
          name: "材料主笔·小熊猫",
        },
        nativeTaskRef: null,
        prompt: "审校材料",
        title: "材料主笔·小熊猫: 审校材料",
        model: "gemini-4-neon",
        completionWake: "never",
        completionDelivery: { state: "disposed", observedByRunId: null },
        status: "running",
        result: null,
        startedAt: nowIso,
        completedAt: null,
        updatedAt: nowIso,
      });

      yield* sql`
        UPDATE orchestration_v2_projection_subagents
        SET payload_json = ${legacySubagentJson}
        WHERE subagent_id = ${subagentId}
      `;
      yield* sql`
        UPDATE orchestration_events
        SET payload_json = ${legacySubagentJson}
        WHERE event_id = ${"evt-legacy-subagent-never"}
      `;

      // 1. ProjectionStore reads normalize legacy `"never"` -> `completionWakeSuppressed: true`.
      const snapshot = yield* projectionStore.getThreadSnapshot(botThreadId);
      expect(snapshot.projection.subagents).toHaveLength(1);
      const loadedSubagent = snapshot.projection.subagents[0]!;
      expect(loadedSubagent.completionWake).toBeUndefined();
      expect(loadedSubagent.completionWakeSuppressed).toBe(true);
      expect(
        decodeOfficialSubagent(encodeSubagentWire(loadedSubagent)).completionWake,
      ).toBeUndefined();

      // 2. EventStore replay normalizes legacy `subagent.updated` rows too.
      const replayed = yield* eventStore
        .readAgentEvents({ threadId: botThreadId, afterSequence: 0 })
        .pipe(Stream.runCollect);
      const legacyEvent = Array.from(replayed).find((e) => e.event.type === "subagent.updated");
      expect(legacyEvent).toBeDefined();
      if (legacyEvent?.event.type === "subagent.updated") {
        expect(legacyEvent.event.payload.completionWake).toBeUndefined();
        expect(legacyEvent.event.payload.completionWakeSuppressed).toBe(true);
      }

      // 3. HTTP bounded & full snapshots for colon-containing `bot-chat:bot:...` thread IDs
      //    succeed with 200 and never leak `"completionWake":"never"`.
      const routes = HttpApiBuilder.layer(CompatTestApi).pipe(
        Layer.provide(OrchestrationHttp.layer),
        Layer.provide(
          Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
            getEnvironmentId: Effect.succeed(environmentId),
          }),
        ),
        Layer.provide(
          Layer.succeed(EnvironmentAuthenticatedAuth, (effect) =>
            effect.pipe(
              Effect.provideService(EnvironmentAuthenticatedPrincipal, {
                sessionId: AuthSessionId.make("test-session"),
                subject: "test",
                method: "bearer-access-token",
                scopes: new Set<AuthEnvironmentScope>(["orchestration:read"]),
              }),
            ),
          ),
        ),
        Layer.provide(Layer.succeedContext(services)),
        Layer.provide(
          Layer.effect(
            ProjectEnrichmentService,
            Effect.gen(function* () {
              const changes = yield* PubSub.unbounded<ProjectEnrichmentChange>();
              const empty = {
                repositoryIdentity: null,
                faviconPath: null,
                repositoryIdentityResolved: false,
              };
              return ProjectEnrichmentService.of({
                peek: () => Effect.succeed(empty),
                request: () => Effect.void,
                getAvailable: () => Effect.succeed(empty),
                readRepositoryIdentity: () => Effect.succeed(null),
                invalidate: () => Effect.void,
                refreshRepositoryIdentity: () => Effect.void,
                subscribeChanges: PubSub.subscribe(changes),
              });
            }),
          ),
        ),
        Layer.provide(HttpPlatform.layer),
        Layer.provide(Etag.layerWeak),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest)),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      const encodedBotThreadId = encodeURIComponent(botThreadId);
      const boundedResponse = yield* Effect.promise(() =>
        handler(
          new Request(
            `http://localhost/api/orchestration/threads/${encodedBotThreadId}/bounded?compactTurnItems=1&dedupeBodies=1&compactIds=1&compactItemBodies=1&pruneOffWindowMessages=1&deferWork=1&deferTurns=1`,
            { headers: { [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT } },
          ),
        ),
      );
      expect(boundedResponse.status).toBe(200);
      const boundedText = yield* Effect.promise(() => boundedResponse.text());
      expect(boundedText).not.toContain('"completionWake":"never"');
      expect(boundedText).toContain('"completionWakeSuppressed":true');
      const boundedDecoded = yield* decodeBoundedSnapshot(JSON.parse(boundedText));
      expect(boundedDecoded.projection.subagents[0]?.completionWake).toBeUndefined();
      expect(boundedDecoded.projection.subagents[0]?.completionWakeSuppressed).toBe(true);

      const fullResponse = yield* Effect.promise(() =>
        handler(
          new Request(`http://localhost/api/orchestration/threads/${encodedBotThreadId}`, {
            headers: { [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT },
          }),
        ),
      );
      expect(fullResponse.status).toBe(200);
      const fullText = yield* Effect.promise(() => fullResponse.text());
      expect(fullText).not.toContain('"completionWake":"never"');
      const fullDecoded = yield* decodeDetailSnapshot(JSON.parse(fullText));
      expect(fullDecoded.projection.subagents[0]?.completionWake).toBeUndefined();
      expect(fullDecoded.projection.subagents[0]?.completionWakeSuppressed).toBe(true);

      // 4. WebSocket `subscribeOrchestrationV2Thread` emits an upstream-compatible snapshot.
      const stream = yield* subscribeOrchestrationV2Thread({
        threadId: botThreadId,
        requestCompletionMarker: true,
        acceptBoundedSnapshot: true,
        acceptDeferredWork: true,
        acceptDeferredTurns: true,
        acceptCompactTurnItems: true,
        acceptDedupedBodies: true,
        acceptCompactIds: true,
        acceptCompactItemBodies: true,
        acceptPrunedOffWindowMessages: true,
      }).pipe(Effect.provide(services));
      const initialItems = yield* stream.pipe(Stream.take(2), Stream.runCollect);
      const wsSnapshotItem = Array.from(initialItems).find((item) => item.kind === "snapshot");
      expect(wsSnapshotItem).toBeDefined();
      const wsWireJson = JSON.stringify(encodeStreamItemWire(wsSnapshotItem!));
      expect(wsWireJson).not.toContain('"completionWake":"never"');
      expect(wsWireJson).toContain('"completionWakeSuppressed":true');
      if (wsSnapshotItem?.kind === "snapshot") {
        expect(wsSnapshotItem.projection.subagents[0]?.completionWake).toBeUndefined();
        expect(wsSnapshotItem.projection.subagents[0]?.completionWakeSuppressed).toBe(true);
        expect(
          decodeOfficialSubagent(encodeSubagentWire(wsSnapshotItem.projection.subagents[0]!))
            .completionWake,
        ).toBeUndefined();
      }

      // 5. EventSink.writeIfSubagentUnchanged succeeds against the legacy `"never"` SQLite row
      //    and overwrites it with canonical JSON.
      const completedAt = DateTime.makeUnsafe("2026-12-23T10:04:00.000Z");
      const casResult = yield* eventSink.writeIfSubagentUnchanged({
        expected: loadedSubagent,
        events: [
          {
            id: EventId.make("evt-subagent-settled"),
            type: "subagent.updated",
            threadId: botThreadId,
            nodeId: subagentId,
            driver: ProviderDriverKind.make("antigravity"),
            providerInstanceId: ProviderInstanceId.make("antigravity"),
            occurredAt: completedAt,
            payload: {
              ...loadedSubagent,
              status: "completed",
              result: "PASS",
              completedAt,
              updatedAt: completedAt,
            },
          },
        ],
      });
      expect(casResult.committed).toBe(true);
      const [rewrittenRow] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_v2_projection_subagents WHERE subagent_id = ${subagentId}
      `;
      expect(rewrittenRow?.payload_json).not.toContain('"completionWake":"never"');
      expect(rewrittenRow?.payload_json).toContain('"completionWakeSuppressed":true');
    }),
);
