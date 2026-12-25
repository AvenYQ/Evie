// oxlint-disable effecttsgo/node-builtin-import -- Integration test snapshots and verifies a real WAL SQLite database on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { layerDigest } from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { EVIE_FIRST_RECOVERY_MARKER } from "@t3tools/shared/evieIdentity";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach } from "vite-plus/test";

import {
  freezeImportedDatabase,
  snapshotDatabase,
} from "../../../desktop/src/weft/evieImportDatabase.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as WorkflowStore from "../workflows/WorkflowStore.ts";
import { firstImportedRecovery } from "./evieImportedRecovery.ts";

const tempDirs: Array<string> = [];

function makeTempDir(): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-imported-recovery-"));
  tempDirs.push(dir);
  return dir;
}

function fileDigest(path: string): string | null {
  if (!NodeFS.existsSync(path)) return null;
  const bytes = NodeFS.readFileSync(path);
  return `${bytes.length}:${NodeCrypto.createHash("sha256").update(bytes).digest("hex")}`;
}

const RECOVERY_KINDS: ReadonlyArray<ProjectionStore.ProjectionRecoveryKind> = [
  "queued-runs",
  "unread-steers",
  "delegated-completions",
  "subagent-results",
  "restart-continuations",
  "runtime",
];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Evie imported database quiescing and first-recovery gate", () => {
  it.effect(
    "quiesces every recovery kind, limit recovery, remote delegation, outbox, scheduled task, and workflow while keeping history readable and future runs recoverable",
    () =>
      Effect.gen(function* () {
        const root = makeTempDir();
        const sourceDb = NodePath.join(root, "source", "statev2.sqlite");
        const scratchDir = NodePath.join(root, "scratch");
        const targetDb = NodePath.join(root, "target", "statev2.sqlite");
        NodeFS.mkdirSync(NodePath.dirname(sourceDb), { recursive: true });
        NodeFS.mkdirSync(scratchDir, { recursive: true });
        NodeFS.mkdirSync(NodePath.dirname(targetDb), { recursive: true });

        // 1. Run real server migrations to create an authentic schema in sourceDb.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`SELECT 1`;
          }).pipe(
            Effect.provide(
              SqlitePersistence.layerFromPath(sourceDb).pipe(Layer.provide(NodeServices.layer)),
            ),
          ),
        );

        // 2. Populate active runtime rows inside uncheckpointed WAL frames (writer kept open).
        const nowIso = "2026-11-27T12:00:00.000Z";
        const pastIso = "2026-11-27T10:00:00.000Z";
        const futureIso = "2026-11-27T14:00:00.000Z";
        const parentThreadId = "thread-parent";
        const childThreadId = "thread-child";
        const limitThreadId = "thread-limit";

        const liveWriter = new NodeSqlite.DatabaseSync(sourceDb);
        try {
          liveWriter.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
          liveWriter.exec("PRAGMA wal_checkpoint(TRUNCATE);");

          const modelSelection = { instanceId: "codex", model: "gpt-5.4" };
          const threadPayload = (id: string, extra: Record<string, unknown> = {}) =>
            JSON.stringify({
              createdBy: "user",
              creationSource: "web",
              id,
              projectId: "proj-1",
              title: `Thread ${id}`,
              providerInstanceId: "codex",
              modelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              activeProviderThreadId: `pthread-${id}`,
              lineage: {
                rootThreadId: id,
                parentThreadId: null,
                relationshipToParent: null,
              },
              forkedFrom: null,
              createdAt: pastIso,
              updatedAt: pastIso,
              archivedAt: null,
              deletedAt: null,
              ...extra,
            });

          liveWriter
            .prepare(
              `INSERT INTO orchestration_v2_projection_threads
               (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, active_provider_thread_id, created_at, updated_at, archived_at, deleted_at, payload_json)
               VALUES (?, 'proj-1', ?, 'codex', 'full-access', 'default', ?, ?, ?, NULL, NULL, ?)`,
            )
            .run(
              parentThreadId,
              "Parent",
              `pthread-${parentThreadId}`,
              pastIso,
              pastIso,
              threadPayload(parentThreadId, {
                pullRequests: [
                  {
                    host: "github.com",
                    repository: "AvenYQ/Evie",
                    number: 42,
                    url: "https://github.com/AvenYQ/Evie/pull/42",
                    source: "manual",
                    linkedAt: pastIso,
                    snapshot: null,
                    stack: null,
                    watch: {
                      startedAt: pastIso,
                      headSha: "abc123",
                      failedChecks: [],
                      passed: false,
                      remarksThrough: pastIso,
                      remarkIds: [],
                      conflicting: false,
                      wakes: 0,
                    },
                  },
                ],
              }),
            );

          liveWriter
            .prepare(
              `INSERT INTO orchestration_v2_projection_threads
               (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, active_provider_thread_id, created_at, updated_at, archived_at, deleted_at, payload_json)
               VALUES (?, 'proj-1', ?, 'codex', 'full-access', 'default', ?, ?, ?, NULL, NULL, ?)`,
            )
            .run(
              childThreadId,
              "Subagent Child",
              `pthread-${childThreadId}`,
              pastIso,
              pastIso,
              threadPayload(childThreadId, {
                lineage: {
                  rootThreadId: parentThreadId,
                  parentThreadId,
                  relationshipToParent: "subagent",
                },
                forkedFrom: {
                  type: "node",
                  nodeId: "node-subagent-local",
                },
              }),
            );

          liveWriter
            .prepare(
              `INSERT INTO orchestration_v2_projection_threads
               (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, active_provider_thread_id, created_at, updated_at, archived_at, deleted_at, payload_json)
               VALUES (?, 'proj-1', ?, 'codex', 'full-access', 'default', ?, ?, ?, NULL, NULL, ?)`,
            )
            .run(
              limitThreadId,
              "Usage Limit Thread",
              `pthread-${limitThreadId}`,
              pastIso,
              pastIso,
              threadPayload(limitThreadId, {
                limitRecovery: {
                  runId: "run-limit-failed",
                  resetAt: nowIso,
                  autoResume: true,
                },
              }),
            );

          const insertRun = liveWriter.prepare(
            `INSERT INTO orchestration_v2_projection_runs
             (run_id, thread_id, ordinal, provider, provider_thread_id, status, requested_at, completed_at, payload_json)
             VALUES (?, ?, ?, 'codex', ?, ?, ?, ?, ?)`,
          );
          const runPayload = (
            id: string,
            threadId: string,
            ordinal: number,
            status: string,
            completedAt: string | null,
            extra: Record<string, unknown> = {},
          ) =>
            JSON.stringify({
              id,
              threadId,
              ordinal,
              providerInstanceId: "codex",
              modelSelection,
              providerThreadId: `pthread-${threadId}`,
              userMessageId: `msg-${id}`,
              rootNodeId: `node-${id}`,
              activeAttemptId: `attempt-${id}`,
              status,
              requestedAt: pastIso,
              startedAt: pastIso,
              completedAt,
              checkpointId: null,
              contextHandoffId: null,
              ...extra,
            });

          // Live running run + delegatedCompletion.delivery
          insertRun.run(
            "run-running",
            parentThreadId,
            1,
            `pthread-${parentThreadId}`,
            "running",
            pastIso,
            null,
            runPayload("run-running", parentThreadId, 1, "running", null, {
              delegatedCompletion: {
                disposition: "open",
                nextGeneration: 2,
                delivery: {
                  generation: 1,
                  messageId: "msg-delivery-1",
                  taskIds: ["node-subagent-local"],
                },
              },
            }),
          );
          // Queued run
          insertRun.run(
            "run-queued",
            parentThreadId,
            2,
            `pthread-${parentThreadId}`,
            "queued",
            pastIso,
            null,
            runPayload("run-queued", parentThreadId, 2, "queued", null),
          );
          // Child thread run (triggers subagent-results once terminal)
          insertRun.run(
            "run-child-1",
            childThreadId,
            1,
            `pthread-${childThreadId}`,
            "running",
            pastIso,
            null,
            runPayload("run-child-1", childThreadId, 1, "running", null, {
              delegatedTaskId: "node-subagent-local",
            }),
          );
          // Historical usage-limit failed run
          insertRun.run(
            "run-limit-failed",
            limitThreadId,
            1,
            `pthread-${limitThreadId}`,
            "failed",
            pastIso,
            pastIso,
            runPayload("run-limit-failed", limitThreadId, 1, "failed", pastIso),
          );

          // Usage-limit error item matching run-limit-failed
          const insertTurnItem = liveWriter.prepare(
            `INSERT INTO orchestration_v2_projection_turn_items
             (turn_item_id, thread_id, run_id, node_id, provider_thread_id, provider_turn_id, parent_item_id, ordinal, type, status, updated_at, payload_json)
             VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
          );
          insertTurnItem.run(
            "item-limit-err",
            limitThreadId,
            "run-limit-failed",
            "node-run-limit-failed",
            `pthread-${limitThreadId}`,
            1,
            "error",
            "failed",
            pastIso,
            JSON.stringify({
              id: "item-limit-err",
              threadId: limitThreadId,
              runId: "run-limit-failed",
              nodeId: "node-run-limit-failed",
              providerThreadId: `pthread-${limitThreadId}`,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "failed",
              title: null,
              startedAt: pastIso,
              completedAt: pastIso,
              updatedAt: pastIso,
              type: "error",
              message: "Rate limit hit",
              failure: {
                class: "usage_limit",
                message: "Rate limit hit",
                code: null,
                retryable: true,
                resetAt: nowIso,
              },
            }),
          );
          // Active command_execution, streaming assistant_message, and pending unread steer
          insertTurnItem.run(
            "item-cmd",
            parentThreadId,
            "run-running",
            "node-run-running",
            `pthread-${parentThreadId}`,
            1,
            "command_execution",
            "running",
            pastIso,
            JSON.stringify({
              id: "item-cmd",
              threadId: parentThreadId,
              runId: "run-running",
              nodeId: "node-run-running",
              providerThreadId: `pthread-${parentThreadId}`,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "running",
              title: "echo hi",
              startedAt: pastIso,
              completedAt: null,
              updatedAt: pastIso,
              type: "command_execution",
              input: "echo hi",
            }),
          );
          insertTurnItem.run(
            "item-stream",
            parentThreadId,
            "run-running",
            "node-run-running",
            `pthread-${parentThreadId}`,
            2,
            "assistant_message",
            "running",
            pastIso,
            JSON.stringify({
              id: "item-stream",
              threadId: parentThreadId,
              runId: "run-running",
              nodeId: "node-run-running",
              providerThreadId: `pthread-${parentThreadId}`,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 2,
              status: "running",
              title: null,
              startedAt: pastIso,
              completedAt: null,
              updatedAt: pastIso,
              type: "assistant_message",
              messageId: "msg-stream",
              text: "partial...",
              streaming: true,
            }),
          );
          insertTurnItem.run(
            "item-steer",
            parentThreadId,
            "run-running",
            "node-run-running",
            `pthread-${parentThreadId}`,
            3,
            "user_message",
            "pending",
            pastIso,
            JSON.stringify({
              id: "item-steer",
              threadId: parentThreadId,
              runId: "run-running",
              nodeId: "node-run-running",
              providerThreadId: `pthread-${parentThreadId}`,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 3,
              status: "pending",
              title: null,
              startedAt: pastIso,
              completedAt: null,
              updatedAt: pastIso,
              type: "user_message",
              messageId: "msg-steer",
              createdBy: "user",
              creationSource: "web",
              inputIntent: "steer",
              text: "please change plan",
              attachments: [],
            }),
          );

          // Streaming conversation message
          liveWriter
            .prepare(
              `INSERT INTO orchestration_v2_projection_messages
               (message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json)
               VALUES ('msg-stream', ?, 'run-running', 'node-run-running', 'assistant', 1, ?, ?, ?)`,
            )
            .run(
              parentThreadId,
              pastIso,
              pastIso,
              JSON.stringify({
                id: "msg-stream",
                threadId: parentThreadId,
                runId: "run-running",
                nodeId: "node-run-running",
                role: "assistant",
                text: "partial...",
                attachments: [],
                streaming: true,
                createdAt: pastIso,
                updatedAt: pastIso,
                createdBy: "agent",
                creationSource: "provider",
              }),
            );

          // Pending runtime request
          liveWriter
            .prepare(
              `INSERT INTO orchestration_v2_projection_runtime_requests
               (runtime_request_id, thread_id, node_id, provider_turn_id, kind, status, created_at, resolved_at, payload_json)
               VALUES ('req-1', ?, 'node-run-running', NULL, 'user_input', 'pending', ?, NULL, ?)`,
            )
            .run(
              parentThreadId,
              pastIso,
              JSON.stringify({
                id: "req-1",
                nodeId: "node-run-running",
                providerTurnId: null,
                nativeRequestRef: null,
                kind: "user_input",
                status: "pending",
                responseCapability: { type: "message" },
                createdAt: pastIso,
                resolvedAt: null,
              }),
            );

          // Active provider session + error session with extensionStatuses
          const sessionCapabilities = {
            supportsStreaming: true,
            supportsSteering: true,
            supportsInterrupt: true,
            supportsDynamicTools: false,
            supportsPlans: false,
            supportsSubagents: false,
            supportsNativeCheckpoints: false,
            supportsNativeThreadFork: false,
            supportsImageAttachments: false,
            supportsTextAttachments: false,
            supportsContextUsage: false,
            supportsCompaction: false,
            supportsSessionResume: false,
            supportsRuntimeModeSwitch: false,
            supportsInteractionModeSwitch: false,
          };
          const insertSession = liveWriter.prepare(
            `INSERT INTO orchestration_v2_projection_provider_sessions
             (provider_session_id, thread_id, provider, status, model, updated_at, payload_json)
             VALUES (?, ?, 'codex', ?, 'gpt-5.4', ?, ?)`,
          );
          insertSession.run(
            "sess-active",
            parentThreadId,
            "running",
            pastIso,
            JSON.stringify({
              id: "sess-active",
              driver: "codex",
              providerInstanceId: "codex",
              status: "running",
              cwd: "/tmp",
              model: "gpt-5.4",
              capabilities: sessionCapabilities,
              extensionStatuses: [{ key: "ext", text: "busy" }],
              createdAt: pastIso,
              updatedAt: pastIso,
              lastError: null,
            }),
          );
          insertSession.run(
            "sess-error",
            limitThreadId,
            "error",
            pastIso,
            JSON.stringify({
              id: "sess-error",
              driver: "codex",
              providerInstanceId: "codex",
              status: "error",
              cwd: "/tmp",
              model: "gpt-5.4",
              capabilities: sessionCapabilities,
              extensionStatuses: [{ key: "ext", text: "stale" }],
              createdAt: pastIso,
              updatedAt: pastIso,
              lastError: "rate limited",
            }),
          );

          // Active provider thread with pendingBackgroundTasks
          liveWriter
            .prepare(
              `INSERT INTO orchestration_v2_projection_provider_threads
               (provider_thread_id, thread_id, owner_node_id, provider, provider_session_id, status, first_run_ordinal, last_run_ordinal, updated_at, payload_json)
               VALUES (?, ?, NULL, 'codex', 'sess-active', 'active', 1, 1, ?, ?)`,
            )
            .run(
              `pthread-${parentThreadId}`,
              parentThreadId,
              pastIso,
              JSON.stringify({
                id: `pthread-${parentThreadId}`,
                driver: "codex",
                providerInstanceId: "codex",
                providerSessionId: "sess-active",
                appThreadId: parentThreadId,
                ownerNodeId: null,
                nativeThreadRef: null,
                nativeConversationHeadRef: null,
                status: "active",
                firstRunOrdinal: 1,
                lastRunOrdinal: 1,
                handoffIds: [],
                forkedFrom: null,
                pendingBackgroundTasks: [{ kind: "command", taskId: "bg-1" }],
                createdAt: pastIso,
                updatedAt: pastIso,
              }),
            );

          // Active runless root_turn node (must be interrupted) AND a node belonging to a
          // cancelled run / non-root_turn (must NOT be rewritten to interrupted).
          liveWriter
            .prepare(
              `INSERT INTO orchestration_v2_projection_nodes
               (node_id, thread_id, run_id, parent_node_id, root_node_id, kind, status, provider_thread_id, provider_turn_id, runtime_request_id, checkpoint_scope_id, started_at, completed_at, payload_json)
               VALUES ('node-runless', ?, NULL, NULL, 'node-runless', 'root_turn', 'running', NULL, NULL, NULL, NULL, ?, NULL, ?)`,
            )
            .run(
              childThreadId,
              pastIso,
              JSON.stringify({
                id: "node-runless",
                threadId: childThreadId,
                runId: null,
                parentNodeId: null,
                rootNodeId: "node-runless",
                kind: "root_turn",
                status: "running",
                countsForRun: true,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                runtimeRequestId: null,
                checkpointScopeId: null,
                startedAt: pastIso,
                completedAt: null,
              }),
            );
          liveWriter
            .prepare(
              `INSERT INTO orchestration_v2_projection_nodes
               (node_id, thread_id, run_id, parent_node_id, root_node_id, kind, status, provider_thread_id, provider_turn_id, runtime_request_id, checkpoint_scope_id, started_at, completed_at, payload_json)
               VALUES ('node-cancelled-run', ?, 'run-queued', NULL, 'node-cancelled-run', 'root_turn', 'pending', NULL, NULL, NULL, NULL, ?, NULL, ?)`,
            )
            .run(
              parentThreadId,
              pastIso,
              JSON.stringify({
                id: "node-cancelled-run",
                threadId: parentThreadId,
                runId: "run-queued",
                parentNodeId: null,
                rootNodeId: "node-cancelled-run",
                kind: "root_turn",
                status: "pending",
                countsForRun: true,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                runtimeRequestId: null,
                checkpointScopeId: null,
                startedAt: pastIso,
                completedAt: null,
              }),
            );

          // Subagents: local app_owned, provider_native, and remoteChild app_owned
          const insertSubagent = liveWriter.prepare(
            `INSERT INTO orchestration_v2_projection_subagents
             (subagent_id, thread_id, run_id, parent_node_id, provider, provider_thread_id, child_thread_id, origin, status, started_at, completed_at, updated_at, payload_json)
             VALUES (?, ?, 'run-running', 'node-run-running', 'codex', NULL, ?, ?, ?, ?, NULL, ?, ?)`,
          );
          insertSubagent.run(
            "node-subagent-local",
            parentThreadId,
            childThreadId,
            "app_owned",
            "running",
            pastIso,
            pastIso,
            JSON.stringify({
              id: "node-subagent-local",
              threadId: parentThreadId,
              runId: "run-running",
              parentNodeId: "node-run-running",
              origin: "app_owned",
              createdBy: "agent",
              driver: "codex",
              providerInstanceId: "codex",
              providerThreadId: null,
              childThreadId,
              nativeTaskRef: null,
              prompt: "do local work",
              title: "Local child",
              model: "gpt-5.4",
              status: "running",
              result: null,
              startedAt: pastIso,
              completedAt: null,
              updatedAt: pastIso,
            }),
          );
          insertSubagent.run(
            "node-subagent-native",
            parentThreadId,
            null,
            "provider_native",
            "running",
            pastIso,
            pastIso,
            JSON.stringify({
              id: "node-subagent-native",
              threadId: parentThreadId,
              runId: "run-running",
              parentNodeId: "node-run-running",
              origin: "provider_native",
              createdBy: "agent",
              driver: "codex",
              providerInstanceId: "codex",
              providerThreadId: null,
              childThreadId: null,
              nativeTaskRef: null,
              prompt: "native work",
              title: "Native",
              model: "gpt-5.4",
              status: "running",
              result: null,
              startedAt: pastIso,
              completedAt: null,
              updatedAt: pastIso,
            }),
          );
          insertSubagent.run(
            "node-subagent-remote",
            parentThreadId,
            null,
            "app_owned",
            "running",
            pastIso,
            pastIso,
            JSON.stringify({
              id: "node-subagent-remote",
              threadId: parentThreadId,
              runId: "run-running",
              parentNodeId: "node-run-running",
              origin: "app_owned",
              createdBy: "agent",
              driver: "codex",
              providerInstanceId: "codex",
              providerThreadId: null,
              childThreadId: null,
              remoteChild: {
                environmentId: "env-remote-1",
                threadId: "thread-remote-1",
                label: "Remote Mac",
                stoppedThere: false,
              },
              nativeTaskRef: null,
              prompt: "remote work",
              title: "Remote",
              model: "gpt-5.4",
              status: "running",
              result: null,
              startedAt: pastIso,
              completedAt: null,
              updatedAt: pastIso,
            }),
          );

          // Outbox pending + running (including provider-runtime.continue)
          const insertOutbox = liveWriter.prepare(
            `INSERT INTO orchestration_v2_effect_outbox
             (effect_id, command_id, thread_id, effect_type, payload_json, status, attempt_count, available_at, lease_owner, lease_expires_at, created_at, updated_at)
             VALUES (?, 'cmd-1', ?, ?, '{}', ?, 1, ?, 'old-owner', ?, ?, ?)`,
          );
          insertOutbox.run(
            "eff-1",
            parentThreadId,
            "provider-runtime.continue",
            "running",
            pastIso,
            futureIso,
            pastIso,
            pastIso,
          );
          insertOutbox.run(
            "eff-2",
            parentThreadId,
            "provider-turn.start",
            "pending",
            pastIso,
            null,
            pastIso,
            pastIso,
          );

          // Due & running scheduled tasks, plus a webhook task with queued pending delivery and delivery history.
          const insertTask = liveWriter.prepare(
            `INSERT INTO scheduled_tasks
             (task_id, title, prompt, enabled, schedule_json, project_id, thread_id, workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode, created_by, creation_source, created_at, updated_at, next_run_at, last_run_at, last_run_status, last_run_error, run_count)
             VALUES (?, ?, 'run check', 1, ?, 'proj-1', NULL, '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5.4"}', 'full-access', 'default', 'user', 'user', ?, ?, ?, ?, ?, NULL, 1)`,
          );
          insertTask.run(
            "task-due",
            "Due Task",
            '{"type":"interval","everyMs":60000}',
            pastIso,
            pastIso,
            pastIso,
            pastIso,
            "completed",
          );
          insertTask.run(
            "task-running",
            "Running Task",
            '{"type":"interval","everyMs":60000}',
            pastIso,
            pastIso,
            futureIso,
            pastIso,
            "running",
          );
          insertTask.run(
            "task-webhook",
            "Webhook Task",
            '{"type":"webhook"}',
            pastIso,
            pastIso,
            null,
            pastIso,
            "completed",
          );

          liveWriter
            .prepare(
              `INSERT INTO scheduled_task_webhook_deliveries
               (delivery_id, task_id, received_at, method, query, headers_json, body, body_bytes, body_truncated, outcome, signature_verified, missing_fields_json, rendered_prompt, error)
               VALUES ('deliv-1', 'task-webhook', ?, 'POST', '', '{}', '{"event":"push"}', 16, 0, 'accepted', 1, '[]', 'run check', NULL)`,
            )
            .run(pastIso);
          liveWriter
            .prepare(
              `INSERT INTO scheduled_task_webhook_pending
               (delivery_id, task_id, coalesce_key, due_at, state, task_json, request_json, delivery_ids_json)
               VALUES ('deliv-pending-1', 'task-webhook', 'repo:main', 1700000000000, 'pending', '{}', '{}', '["deliv-pending-1"]')`,
            )
            .run();

          // Workflow runs, steps, waits, pool places, triggers, hooks, mail
          liveWriter
            .prepare(
              `INSERT INTO workflow_runs
               (run_id, workflow, version, engine_tag, idempotency_key, title, status, detail, started_at, updated_at, ended_at, held)
               VALUES (?, 'wf-1', 1, 'wf-1@1', ?, 'WF Run', ?, NULL, ?, ?, NULL, ?)`,
            )
            .run("wf-run-1", "key-1", "running", pastIso, pastIso, 0);
          liveWriter
            .prepare(
              `INSERT INTO workflow_runs
               (run_id, workflow, version, engine_tag, idempotency_key, title, status, detail, started_at, updated_at, ended_at, held)
               VALUES (?, 'wf-1', 1, 'wf-1@1', ?, 'WF Paused', ?, 'paused', ?, ?, NULL, 1)`,
            )
            .run("wf-run-2", "key-2", "paused", pastIso, pastIso);
          liveWriter
            .prepare(
              `INSERT INTO workflow_steps
               (run_id, name, kind, status, attempts, started_at)
               VALUES ('wf-run-1', 'step-1', 'agent', 'running', 1, ?)`,
            )
            .run(pastIso);
          liveWriter
            .prepare(
              `INSERT INTO workflow_waits
               (run_id, name, workflow, token, key, schema_json, request_json, watch_json, deadline, opened_at, signalled_at, woke_json)
               VALUES ('wf-run-1', 'wait-1', 'wf-1', 'tok-1', 'k', '{}', '{"kind":"ask"}', '{"pr":1}', ?, ?, ?, '{"expired":false}')`,
            )
            .run(pastIso, pastIso, pastIso);
          liveWriter
            .prepare(
              `INSERT INTO workflow_pool_places (pool, size, run_id, name, state)
               VALUES ('default', 1, 'wf-run-1', 'wait-1', 'held')`,
            )
            .run();
          liveWriter
            .prepare(`INSERT INTO workflow_triggers (trigger_id, next_at) VALUES ('trig-1', ?)`)
            .run(pastIso);
          liveWriter
            .prepare(`INSERT INTO workflow_hooks (hook_id, token) VALUES ('hook-1', 'secret')`)
            .run();
          liveWriter
            .prepare(
              `INSERT INTO workflow_mail (signal_id, address, value_json, expires_at)
               VALUES ('sig-1', '["run","wf-run-1","wait-1"]', '{}', ?)`,
            )
            .run(futureIso);

          // Ephemeral auth/peer/session runtime tables
          liveWriter.exec(`
            INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
            VALUES ('auth-1', 'u', '["*"]', 'bearer-session-token', '${pastIso}', '${futureIso}');
            INSERT INTO peer_environment_links (environment_id, secret_name, label, urls_json, access, linked_at, expires_at)
            VALUES ('env-remote-1', 'peer-link-1', 'Remote', '["https://relay.example"]', 'auto', '${pastIso}', '${futureIso}');
          `);

          // Capture byte digests of source DB + sidecars before snapshot.
          const beforeSource = {
            db: fileDigest(sourceDb),
            wal: fileDigest(`${sourceDb}-wal`),
            shm: fileDigest(`${sourceDb}-shm`),
          };
          assert.isNotNull(beforeSource.wal);

          // 3. Snapshot + freeze into targetDb.
          snapshotDatabase(sourceDb, scratchDir, targetDb);
          const counts = freezeImportedDatabase(targetDb, nowIso);
          assert.equal(counts.interruptedRuns, 2);
          assert.equal(counts.cancelledRuns, 1);

          // Verify source DB + sidecars remained byte-for-byte unchanged.
          assert.deepStrictEqual(
            {
              db: fileDigest(sourceDb),
              wal: fileDigest(`${sourceDb}-wal`),
              shm: fileDigest(`${sourceDb}-shm`),
            },
            beforeSource,
          );
        } finally {
          liveWriter.close();
        }

        // 4. Open targetDb with real ProjectionStoreV2, WorkflowStore, and ScheduledTaskService.
        const serverLayer = Layer.mergeAll(ProjectionStore.layer, WorkflowStore.layer).pipe(
          Layer.provide(layerDigest),
          Layer.provideMerge(SqlitePersistence.layerFromPath(targetDb)),
          Layer.provide(NodeServices.layer),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const projections = yield* ProjectionStore.ProjectionStoreV2;
            const workflows = yield* WorkflowStore.WorkflowStore;
            const sql = yield* SqlClient.SqlClient;

            // Every recovery kind must be empty.
            for (const kind of RECOVERY_KINDS) {
              const ids = yield* projections.getRecoveryThreadIds(kind);
              assert.deepStrictEqual(ids, [], `expected recovery kind "${kind}" to be empty`);
            }

            // Limit recovery & remote delegation must be empty.
            const now = DateTime.makeUnsafe(nowIso);
            const limitCandidates = yield* projections.getLimitRecoveryCandidates({
              now,
              autoResume: true,
              snooze: true,
            });
            assert.deepStrictEqual(limitCandidates, []);
            assert.isNull(yield* projections.getLimitRecoveryWakeAt(now));
            assert.deepStrictEqual(yield* projections.getOpenRemoteDelegatedTasks, []);

            // Scheduled tasks must have zero due tasks and preserve definitions paused.
            const dueTasks = yield* ScheduledTaskService.listDueTasks(now);
            assert.deepStrictEqual(dueTasks, []);
            const taskRows = yield* sql<{
              task_id: string;
              enabled: number;
              next_run_at: string | null;
              last_run_status: string;
            }>`SELECT task_id, enabled, next_run_at, last_run_status FROM scheduled_tasks ORDER BY task_id`;
            assert.deepStrictEqual(taskRows, [
              { task_id: "task-due", enabled: 0, next_run_at: null, last_run_status: "completed" },
              { task_id: "task-running", enabled: 0, next_run_at: null, last_run_status: "failed" },
              {
                task_id: "task-webhook",
                enabled: 0,
                next_run_at: null,
                last_run_status: "completed",
              },
            ]);
            // Queued webhook deliveries are cleared while webhook history is preserved.
            assert.deepStrictEqual(
              yield* sql`SELECT delivery_id FROM scheduled_task_webhook_pending`,
              [],
            );
            assert.deepStrictEqual(
              yield* sql<{
                delivery_id: string;
              }>`SELECT delivery_id FROM scheduled_task_webhook_deliveries`,
              [{ delivery_id: "deliv-1" }],
            );

            // Workflows must have zero active/pending/cancellable/wait items.
            assert.deepStrictEqual(yield* workflows.everyRun("running"), []);
            assert.deepStrictEqual(yield* workflows.everyRun("waiting"), []);
            assert.deepStrictEqual(yield* workflows.everyRun("paused"), []);
            assert.deepStrictEqual(yield* workflows.waitsPastDeadline, []);
            assert.deepStrictEqual(yield* workflows.waitsToWake, []);
            assert.deepStrictEqual(yield* workflows.placesUnwoken, []);
            assert.deepStrictEqual(yield* workflows.orphans, []);
            assert.deepStrictEqual(yield* workflows.cancelsCutShort("end"), []);
            assert.deepStrictEqual(yield* workflows.untold, []);
            assert.deepStrictEqual(yield* workflows.runsToEnd("end", 3, ["end"]), []);

            // Outbox has no live work; ephemeral auth/peer tables cleared.
            const liveOutbox =
              yield* sql`SELECT effect_id FROM orchestration_v2_effect_outbox WHERE status IN ('pending', 'running')`;
            assert.deepStrictEqual(liveOutbox, []);
            assert.deepStrictEqual(yield* sql`SELECT session_id FROM auth_sessions`, []);
            assert.deepStrictEqual(
              yield* sql`SELECT environment_id FROM peer_environment_links`,
              [],
            );

            // History decodes cleanly via Effect Schema, lineage stays intact, PR link stays without watch.
            const parentProj = yield* projections.getThreadProjection(
              ThreadId.make(parentThreadId),
            );
            assert.equal(parentProj.thread.pullRequests?.length, 1);
            assert.isUndefined(parentProj.thread.pullRequests?.[0]?.watch);
            assert.equal(parentProj.messages[0]?.streaming, false);
            const streamItem = parentProj.turnItems.find((item) => item.id === "item-stream");
            assert.equal(streamItem?.status, "interrupted");
            if (streamItem?.type === "assistant_message") {
              assert.equal(streamItem.streaming, false);
            }
            const childProj = yield* projections.getThreadProjection(ThreadId.make(childThreadId));
            assert.equal(childProj.thread.lineage.relationshipToParent, "subagent");
            assert.equal(childProj.thread.lineage.parentThreadId, parentThreadId);

            // Narrowed freeze scope: runless root_turn node was interrupted, while a node
            // belonging to a cancelled run (non-null run_id) was left untouched.
            const nodeStatuses = yield* sql<{ node_id: string; status: string }>`
              SELECT node_id, status FROM orchestration_v2_projection_nodes
              WHERE node_id IN ('node-runless', 'node-cancelled-run')
              ORDER BY node_id
            `;
            assert.deepStrictEqual(nodeStatuses, [
              { node_id: "node-cancelled-run", status: "pending" },
              { node_id: "node-runless", status: "interrupted" },
            ]);

            // Verify EXPLAIN QUERY PLAN for NOT IN filter keeps primary-key / index lookup on both tables.
            const planRows = yield* sql<{ detail: string }>`
              EXPLAIN QUERY PLAN
              SELECT t.payload_json, r.run_id, r.completed_at
              FROM orchestration_v2_projection_threads t
              INNER JOIN orchestration_v2_projection_runs r ON r.run_id = (
                SELECT latest.run_id FROM orchestration_v2_projection_runs latest
                WHERE latest.thread_id = t.thread_id
                  AND latest.status <> 'queued'
                ORDER BY latest.completed_at IS NULL DESC, latest.completed_at DESC,
                  latest.ordinal DESC, latest.run_id DESC
                LIMIT 1
              ) AND r.status = 'failed'
                AND r.run_id NOT IN (SELECT run_id FROM evie_imported_runs)
              WHERE t.deleted_at IS NULL
            `;
            const planText = planRows.map((row) => row.detail).join("\n");
            assert.match(planText, /SEARCH r USING (?:COVERING )?INDEX .*run_id=\?/);
            assert.include(
              planText,
              "USING INDEX sqlite_autoindex_evie_imported_runs_1 FOR IN-OPERATOR",
            );

            // A NEW run created later in Evie on the same child thread still participates in subagent-results recovery.
            yield* sql`
              INSERT INTO orchestration_v2_projection_runs
                (run_id, thread_id, ordinal, provider, provider_thread_id, status, requested_at, completed_at, payload_json)
              VALUES (
                'run-child-evie-new', ${childThreadId}, 2, 'codex', ${`pthread-${childThreadId}`},
                'completed', ${futureIso}, ${futureIso},
                ${JSON.stringify({
                  id: "run-child-evie-new",
                  threadId: childThreadId,
                  ordinal: 2,
                  providerInstanceId: "codex",
                  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
                  providerThreadId: `pthread-${childThreadId}`,
                  userMessageId: "msg-new",
                  rootNodeId: "node-new",
                  activeAttemptId: null,
                  status: "completed",
                  requestedAt: futureIso,
                  startedAt: futureIso,
                  completedAt: futureIso,
                  checkpointId: null,
                  contextHandoffId: null,
                })}
              )
            `;
            const postNewRunSubagents = yield* projections.getRecoveryThreadIds("subagent-results");
            assert.deepStrictEqual(postNewRunSubagents, [ThreadId.make(childThreadId)]);
          }).pipe(Effect.provide(serverLayer)),
        );
      }),
  );

  it.effect(
    "consumes EVIE_FIRST_RECOVERY_MARKER once without permanently altering recovery settings",
    () =>
      Effect.gen(function* () {
        const stateDir = makeTempDir();
        const markerPath = NodePath.join(stateDir, EVIE_FIRST_RECOVERY_MARKER);
        NodeFS.writeFileSync(markerPath, "");

        let invocations = 0;
        const realRecover = Effect.sync(() => {
          invocations += 1;
          return {
            terminalizedRuns: 3,
            stoppedSessions: 2,
            closedRequests: 1,
            retiredEffects: 4,
            requeuedEffects: 0,
          };
        });

        const first = yield* firstImportedRecovery(stateDir, realRecover);
        assert.equal(invocations, 0);
        assert.deepStrictEqual(first, {
          terminalizedRuns: 0,
          stoppedSessions: 0,
          closedRequests: 0,
          retiredEffects: 0,
          requeuedEffects: 0,
        });
        assert.isFalse(NodeFS.existsSync(markerPath));

        // Second startup runs real recovery normally.
        const second = yield* firstImportedRecovery(stateDir, realRecover);
        assert.equal(invocations, 1);
        assert.equal(second.terminalizedRuns, 3);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "clears queued scheduled_task_webhook_pending rows while keeping webhook task definitions and delivery history",
    () =>
      Effect.gen(function* () {
        const root = makeTempDir();
        const dbPath = NodePath.join(root, "statev2.sqlite");
        const nowIso = "2026-11-27T12:00:00.000Z";
        const pastIso = "2026-11-27T10:00:00.000Z";

        yield* Effect.scoped(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`
              INSERT INTO scheduled_tasks (
                task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
                workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
                created_by, creation_source, created_at, updated_at, next_run_at,
                last_run_at, last_run_status, last_run_error, run_count
              ) VALUES (
                'wh-1', 'Deploy Hook', 'handle {{body.ref}}', 1, '{"type":"webhook"}', 'proj-1', NULL,
                '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5.4"}', 'full-access', 'default',
                'user', 'user', ${pastIso}, ${pastIso}, NULL, ${pastIso}, 'completed', NULL, 3
              )
            `;
            yield* sql`
              INSERT INTO scheduled_task_webhook_deliveries (
                delivery_id, task_id, received_at, method, query, headers_json, body,
                body_bytes, body_truncated, outcome, signature_verified, missing_fields_json,
                rendered_prompt, error
              ) VALUES (
                'hist-1', 'wh-1', ${pastIso}, 'POST', '', '{}', '{"ref":"main"}',
                14, 0, 'accepted', 1, '[]', 'handle main', NULL
              )
            `;
            yield* sql`
              INSERT INTO scheduled_task_webhook_pending (
                delivery_id, task_id, coalesce_key, due_at, state, task_json, request_json, delivery_ids_json
              ) VALUES
                ('pend-1', 'wh-1', 'k1', 1700000000000, 'pending', '{}', '{}', '["pend-1"]'),
                ('pend-2', 'wh-1', 'k2', 1700000000001, 'dispatching', '{}', '{}', '["pend-2"]')
            `;
          }).pipe(
            Effect.provide(
              SqlitePersistence.layerFromPath(dbPath).pipe(Layer.provide(NodeServices.layer)),
            ),
          ),
        );

        freezeImportedDatabase(dbPath, nowIso);

        using db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
        assert.deepStrictEqual(
          db.prepare("SELECT delivery_id FROM scheduled_task_webhook_pending").all(),
          [],
        );
        const task = db
          .prepare(
            "SELECT task_id, title, enabled, next_run_at, run_count FROM scheduled_tasks WHERE task_id='wh-1'",
          )
          .get() as {
          task_id: string;
          title: string;
          enabled: number;
          next_run_at: string | null;
          run_count: number;
        };
        assert.deepStrictEqual(
          { ...task },
          { task_id: "wh-1", title: "Deploy Hook", enabled: 0, next_run_at: null, run_count: 3 },
        );
        const history = db
          .prepare("SELECT delivery_id, outcome FROM scheduled_task_webhook_deliveries")
          .all() as Array<{ delivery_id: string; outcome: string }>;
        assert.deepStrictEqual(
          history.map((r) => ({ ...r })),
          [{ delivery_id: "hist-1", outcome: "accepted" }],
        );
      }),
  );
});
