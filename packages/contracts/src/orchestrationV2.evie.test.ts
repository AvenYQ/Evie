import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { describe, expect, it } from "vite-plus/test";
import { EventId, NodeId, ProjectId, RunId, ThreadId, TurnItemId } from "./baseSchemas.ts";
import {
  OrchestrationV2Command,
  OrchestrationV2DomainEventJson,
  OrchestrationV2NotificationSource,
  OrchestrationV2RunAttempt,
  OrchestrationV2Subagent,
  OrchestrationV2SubagentCompletionWake,
  OrchestrationV2SubagentJson,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadStreamItem,
} from "./orchestrationV2.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

describe("agent memory, bot mentions and project moves", () => {
  const decodeSource = Schema.decodeUnknownSync(OrchestrationV2NotificationSource);
  const encodeSource = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2NotificationSource));

  it("keeps a memory change and a bot mention as their own notification sources", () => {
    const sources = [
      { kind: "memory" },
      {
        kind: "bot_mention",
        agentId: "bot-1",
        name: "Scout",
        botThreadId: "bot-thread",
        step: "reply",
      },
      {
        kind: "task_agent_run",
        tasks: [{ id: "task-1", title: "Audit text", status: "In Progress" }],
        childThreadId: "run-thread-1",
        step: "sent",
        agentId: "bot-2",
        agentName: "Xu Guangqi",
        direction: "outgoing",
      },
      {
        kind: "task_agent_run",
        tasks: [{ id: "task-2", title: "Review deck", status: "In Progress" }],
        childThreadId: "run-thread-2",
        step: "reply",
        agentId: "bot-2",
        agentName: "Xu Guangqi",
        direction: "incoming",
        peerAgentId: "bot-1",
        peerName: "PM Whale",
        peerThreadId: "bot-thread-pm",
      },
    ] as const;
    for (const source of sources) {
      const decoded = decodeSource(source);
      expect(decoded).toEqual(source);
      // Older clients fall back to generic background work, so these must not be re-encoded as it.
      expect(encodeSource(decoded)).toEqual(source);
    }
  });

  it("still decodes kinds added by a newer server as generic background work", () => {
    expect(decodeSource({ kind: "workflow", workflowId: "wf-1" })).toEqual({
      kind: "background_task",
    });
  });

  it("carries a thread's move to another project", () => {
    const command = {
      type: "thread.project.move",
      commandId: "command-1",
      threadId: "thread-1",
      projectId: "project-1",
    } as const;
    const decodeCommand = Schema.decodeUnknownSync(OrchestrationV2Command);
    const encodeCommand = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2Command));
    expect(decodeCommand(command)).toEqual(command);
    expect(encodeCommand(decodeCommand(command))).toEqual(command);
    expect(decodeCommand({ ...command, title: "Renamed on the move" })).toMatchObject({
      title: "Renamed on the move",
    });
  });

  it("remembers which notifications and turn context an attempt's prompt carried", () => {
    const attempt = {
      id: "attempt-1",
      runId: "run-1",
      attemptOrdinal: 1,
      rootNodeId: "node-1",
      providerInstanceId: "claudeAgent",
      providerThreadId: "provider-thread-1",
      providerTurnId: null,
      reason: "initial",
      status: "running",
      startedAt: null,
      completedAt: null,
    } as const;
    const decodeAttempt = Schema.decodeUnknownSync(OrchestrationV2RunAttempt);
    // Both fields are optional: attempts written before batch 3 keep decoding.
    expect(decodeAttempt(attempt)).toMatchObject({ id: "attempt-1" });
    expect(
      decodeAttempt({
        ...attempt,
        promptedNotificationIds: ["notification-1"],
        turnContextMarker: "marker-1",
      }),
    ).toMatchObject({
      promptedNotificationIds: ["notification-1"],
      turnContextMarker: "marker-1",
    });
  });
});

describe("official upstream mobile client compatibility for Bot threads and subagents", () => {
  // Mirrors official upstream T3 Code (v0.1.18-nightly.20261221.6587 / mobile T3Code/344),
  // which strictly decodes `completionWake` as `"always" | "settled_only"` and rejects `"never"`.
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

  // Official upstream `OrchestrationV2NotificationSource` (without Evie-only kinds) falls back unknown kinds.
  const upstreamKnownNotificationKinds = new Set([
    "delegated_task",
    "background_task",
    "background_command",
    "subagent",
    "command",
    "monitor",
    "system",
  ]);
  const OfficialUpstreamNotificationSource = Schema.Union([
    Schema.Struct({ kind: Schema.Literal("background_task") }),
    Schema.Struct({
      kind: Schema.optional(
        Schema.String.check(
          Schema.makeFilter((kind: string) => !upstreamKnownNotificationKinds.has(kind)),
        ),
      ),
    }).pipe(
      Schema.decodeTo(Schema.Struct({ kind: Schema.Literal("background_task") }), {
        decode: SchemaGetter.transform(() => ({ kind: "background_task" as const })),
        encode: SchemaGetter.forbidden(() => "decode-only"),
      }),
    ),
  ]);

  const decodeOfficialSubagent = Schema.decodeUnknownSync(OfficialUpstreamSubagentWire);
  const decodeOfficialNotificationSource = Schema.decodeUnknownSync(
    OfficialUpstreamNotificationSource,
  );
  const decodeSubagentJson = Schema.decodeUnknownSync(OrchestrationV2SubagentJson);
  const encodeSubagentJson = Schema.encodeSync(OrchestrationV2SubagentJson);
  const decodeSubagentWire = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2Subagent));
  const encodeSubagentWire = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2Subagent));
  const decodeDomainEventJson = Schema.decodeUnknownSync(OrchestrationV2DomainEventJson);
  const encodeDomainEventJson = Schema.encodeSync(OrchestrationV2DomainEventJson);
  const encodeStreamItemWire = Schema.encodeSync(
    Schema.toCodecJson(OrchestrationV2ThreadStreamItem),
  );
  const decodeStreamItemWire = Schema.decodeUnknownSync(
    Schema.toCodecJson(OrchestrationV2ThreadStreamItem),
  );
  const encodeBoundedSnapshotWire = Schema.encodeSync(
    Schema.toCodecJson(OrchestrationV2ThreadBoundedSnapshot),
  );
  const decodeBoundedSnapshotWire = Schema.decodeUnknownSync(
    Schema.toCodecJson(OrchestrationV2ThreadBoundedSnapshot),
  );
  const encodeHistoryPageWire = Schema.encodeSync(
    Schema.toCodecJson(OrchestrationV2ThreadHistoryPage),
  );
  const decodeHistoryPageWire = Schema.decodeUnknownSync(
    Schema.toCodecJson(OrchestrationV2ThreadHistoryPage),
  );

  const nowIso = "2026-12-23T10:03:00.000Z";
  const now = DateTime.makeUnsafe(nowIso);
  const botThreadId = ThreadId.make("bot-chat:bot:61ff1daf-6be9-43ce-a143-998a160abd4f");
  const childThreadId = ThreadId.make(
    "thread:delegated-task:bot%3Aagent-delegate%3A42f6c8beb64afbc3",
  );
  const subagentNodeId = NodeId.make("node:delegated-task:bot%3Aagent-delegate%3A42f6c8beb64afbc3");

  const legacyPersistedSubagentRow = {
    id: subagentNodeId,
    threadId: botThreadId,
    runId: RunId.make(
      "run:thread:bot-chat%3Abot%3A61ff1daf-6be9-43ce-a143-998a160abd4f:ordinal:12",
    ),
    parentNodeId: NodeId.make("node-root-12"),
    origin: "app_owned" as const,
    createdBy: "agent" as const,
    driver: ProviderDriverKind.make("antigravity"),
    providerInstanceId: ProviderInstanceId.make("antigravity"),
    providerThreadId: null,
    childThreadId,
    bot: {
      agentId: "bot:adc14dfc-54b6-4693-affa-a4c3a7a69203",
      name: "材料主笔·小熊猫",
    },
    nativeTaskRef: null,
    prompt: "审校汇报材料",
    title: "材料主笔·小熊猫: 审校汇报材料",
    model: "gemini-4-neon",
    completionWake: "never" as const,
    completionDelivery: { state: "disposed" as const, observedByRunId: null },
    status: "completed" as const,
    result: "PASS",
    startedAt: nowIso,
    completedAt: nowIso,
    updatedAt: nowIso,
  };

  it("proves official upstream mobile decoder rejects raw legacy completionWake='never'", () => {
    expect(() => decodeOfficialSubagent(legacyPersistedSubagentRow)).toThrow();
  });

  it("normalizes legacy persisted completionWake='never' rows into upstream-safe wire payloads", () => {
    const decodedFromSqlite = decodeSubagentJson(legacyPersistedSubagentRow);
    expect(decodedFromSqlite.completionWake).toBeUndefined();
    expect(decodedFromSqlite.completionWakeSuppressed).toBe(true);
    expect(decodedFromSqlite.bot).toEqual(legacyPersistedSubagentRow.bot);

    const reencodedForSqlite = encodeSubagentJson(decodedFromSqlite) as Record<string, unknown>;
    expect("completionWake" in reencodedForSqlite).toBe(false);
    expect(reencodedForSqlite.completionWakeSuppressed).toBe(true);
    expect(decodeOfficialSubagent(reencodedForSqlite).completionWake).toBeUndefined();

    const wireEncoded = encodeSubagentWire(decodedFromSqlite) as Record<string, unknown>;
    expect("completionWake" in wireEncoded).toBe(false);
    expect(wireEncoded.completionWakeSuppressed).toBe(true);
    expect(decodeOfficialSubagent(wireEncoded).completionWake).toBeUndefined();

    // Evie clients decoding the wire payload keep `completionWakeSuppressed: true`.
    const roundTripped = decodeSubagentWire(wireEncoded);
    expect(roundTripped.completionWake).toBeUndefined();
    expect(roundTripped.completionWakeSuppressed).toBe(true);

    // Event store replay of legacy `subagent.updated` rows also strips `completionWake: "never"`.
    const legacyEventRow = {
      id: EventId.make("event-legacy-subagent-1"),
      type: "subagent.updated" as const,
      threadId: botThreadId,
      runId: legacyPersistedSubagentRow.runId,
      nodeId: subagentNodeId,
      driver: ProviderDriverKind.make("antigravity"),
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      occurredAt: nowIso,
      payload: legacyPersistedSubagentRow,
    };
    const decodedEvent = decodeDomainEventJson(legacyEventRow);
    expect(decodedEvent.type).toBe("subagent.updated");
    if (decodedEvent.type === "subagent.updated") {
      expect(decodedEvent.payload.completionWake).toBeUndefined();
      expect(decodedEvent.payload.completionWakeSuppressed).toBe(true);
    }
    const reencodedEvent = encodeDomainEventJson(decodedEvent) as {
      readonly payload: Record<string, unknown>;
    };
    expect("completionWake" in reencodedEvent.payload).toBe(false);
    expect(reencodedEvent.payload.completionWakeSuppressed).toBe(true);
    expect(decodeOfficialSubagent(reencodedEvent.payload).completionWake).toBeUndefined();
  });

  it("encodes Bot thread snapshots, stream events, and history pages cleanly for official mobile clients", () => {
    const subagent = decodeSubagentJson(legacyPersistedSubagentRow);
    const userDirectSubagent = decodeSubagentJson({
      ...legacyPersistedSubagentRow,
      id: NodeId.make("node:delegated-task:bot%3Auser-direct%3A1"),
      runId: null,
      parentNodeId: NodeId.make("node:delegated-task:bot%3Auser-direct%3A1"),
      createdBy: "user",
    });

    const notificationItem = {
      id: TurnItemId.make("turn-item:notification:bot-mention:1"),
      threadId: botThreadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "completed" as const,
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      type: "notification" as const,
      source: {
        kind: "bot_mention" as const,
        agentId: "bot:adc14dfc-54b6-4693-affa-a4c3a7a69203",
        name: "材料主笔·小熊猫",
        botThreadId,
        step: "reply" as const,
      },
      outcome: "completed" as const,
      summary: "材料主笔·小熊猫 replied",
    };

    const projection = {
      thread: {
        id: botThreadId,
        projectId: ProjectId.make("5f487358-22d6-4e11-8432-89b8d483a76e"),
        title: "材料把关·小企鹅",
        createdBy: "user" as const,
        creationSource: "web" as const,
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        modelSelection: {
          instanceId: ProviderInstanceId.make("antigravity"),
          provider: ProviderDriverKind.make("antigravity"),
          model: "gemini-4-neon",
        },
        runtimeMode: "full-access" as const,
        interactionMode: "default" as const,
        branch: null,
        worktreePath: null,
        sidebarHidden: false,
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: botThreadId,
        },
        forkedFrom: null,
        activeProviderThreadId: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        archivedAt: null,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      runs: [],
      attempts: [],
      nodes: [],
      subagents: [subagent, userDirectSubagent],
      providerSessions: [],
      providerThreads: [],
      providerTurns: [],
      runtimeRequests: [],
      messages: [],
      plans: [],
      turnItems: [notificationItem],
      checkpointScopes: [],
      checkpoints: [],
      contextHandoffs: [],
      contextTransfers: [],
      visibleTurnItems: [
        {
          position: 0,
          visibility: "local" as const,
          sourceThreadId: botThreadId,
          sourceItemId: notificationItem.id,
          item: notificationItem,
        },
      ],
      updatedAt: now,
    };

    // 1. WebSocket `subscribeThread` bounded snapshot with `idTable: true` (`compactIds`).
    const encodedStreamSnapshot = encodeStreamItemWire({
      kind: "snapshot",
      snapshotSequence: 42,
      projection,
      historyCursor: null,
      hasMoreHistory: false,
      latestLocalTurnOrdinal: 1,
      idTable: true,
    });
    expect(JSON.stringify(encodedStreamSnapshot)).not.toContain('"completionWake":"never"');
    const decodedStreamSnapshot = decodeStreamItemWire(encodedStreamSnapshot);
    expect(decodedStreamSnapshot.kind).toBe("snapshot");
    if (decodedStreamSnapshot.kind === "snapshot") {
      expect(decodedStreamSnapshot.projection.subagents).toHaveLength(2);
      for (const candidate of decodedStreamSnapshot.projection.subagents) {
        expect(candidate.completionWake).toBeUndefined();
        expect(candidate.completionWakeSuppressed).toBe(true);
        const wireSubagent = encodeSubagentWire(candidate);
        expect(decodeOfficialSubagent(wireSubagent).completionWake).toBeUndefined();
      }
    }

    // 2. HTTP `threadBoundedSnapshot` with `idTable: true`.
    const encodedBounded = encodeBoundedSnapshotWire({
      snapshotSequence: 42,
      projection,
      historyCursor: null,
      hasMoreHistory: false,
      latestLocalTurnOrdinal: 1,
      idTable: true,
    });
    expect(JSON.stringify(encodedBounded)).not.toContain('"completionWake":"never"');
    const decodedBounded = decodeBoundedSnapshotWire(encodedBounded);
    expect(decodedBounded.projection.subagents[0]?.completionWakeSuppressed).toBe(true);
    expect(decodedBounded.projection.subagents[0]?.completionWake).toBeUndefined();

    // 3. HTTP `threadHistoryPage` with `idTable: true`.
    const encodedHistory = encodeHistoryPageWire({
      snapshotSequence: 42,
      items: projection.visibleTurnItems,
      subagents: [subagent],
      nextCursor: null,
      hasMoreHistory: false,
      idTable: true,
    });
    expect(JSON.stringify(encodedHistory)).not.toContain('"completionWake":"never"');
    const decodedHistory = decodeHistoryPageWire(encodedHistory);
    expect(decodedHistory.subagents?.[0]?.completionWakeSuppressed).toBe(true);
    expect(decodedHistory.subagents?.[0]?.completionWake).toBeUndefined();

    // 4. Official upstream NotificationSource fallback decodes all Evie-added notification kinds.
    for (const source of [
      { kind: "memory" },
      { kind: "bot_mention", agentId: "bot-1", name: "Scout", botThreadId, step: "reply" },
      { kind: "task_agent_run", tasks: [{ id: "t-1", title: "Audit" }], step: "sent" },
    ]) {
      expect(decodeOfficialNotificationSource(source)).toEqual({ kind: "background_task" });
    }
  });
});
