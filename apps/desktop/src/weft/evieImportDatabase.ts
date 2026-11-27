// @effect-diagnostics nodeBuiltinImport:off -- The desktop import runs synchronously before Clerk registers its Electron scheme.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const databaseName = "statev2.sqlite";
const copiedSidecars = ["", "-wal", "-journal"] as const;
const trackedSidecars = ["", "-wal", "-journal", "-shm"] as const;
const snapshotAttempts = 5;
const retryPauseMs = 40;
const pauseBuffer = new Int32Array(new SharedArrayBuffer(4));

function fileVersion(path: string) {
  const stat = NodeFS.lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile()) throw new Error(`Expected a regular SQLite file at ${path}`);
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/");
}

function cleanupLocalFiles(local: string, snapshot: string) {
  for (const suffix of trackedSidecars) {
    NodeFS.rmSync(local + suffix, { force: true });
  }
  NodeFS.rmSync(snapshot, { force: true });
}

// Even a readOnly SQLite handle updates WAL read marks in the live -shm. Capture
// a stable generation first, then let SQLite rebuild its own private WAL index.
export function snapshotDatabase(source: string, scratch: string, snapshot: string) {
  const local = NodePath.join(scratch, databaseName);
  for (let attempt = 0; attempt < snapshotAttempts; attempt++) {
    cleanupLocalFiles(local, snapshot);
    const before = trackedSidecars.map((suffix) => fileVersion(source + suffix));
    for (const [index, suffix] of copiedSidecars.entries()) {
      if (before[index] !== undefined) {
        NodeFS.copyFileSync(source + suffix, local + suffix, NodeFS.constants.COPYFILE_FICLONE);
        NodeFS.chmodSync(local + suffix, 0o600);
      }
    }
    if (!trackedSidecars.every((suffix, i) => fileVersion(source + suffix) === before[i])) {
      if (attempt + 1 < snapshotAttempts) Atomics.wait(pauseBuffer, 0, 0, retryPauseMs);
      continue;
    }
    try {
      using reader = new NodeSqlite.DatabaseSync(local, { readOnly: true });
      reader.prepare("VACUUM INTO ?").run(snapshot);
      return;
    } finally {
      for (const suffix of trackedSidecars) {
        NodeFS.rmSync(local + suffix, { force: true });
      }
    }
  }
  cleanupLocalFiles(local, snapshot);
  throw new Error("T3 is writing to its database. Retry after its current work finishes.");
}

export function freezeImportedDatabase(filename: string, now: string) {
  using db = new NodeSqlite.DatabaseSync(filename);
  db.exec("PRAGMA journal_mode = WAL; BEGIN IMMEDIATE");
  const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map((row) => row.name));
  // Older databases can predate individual features. A present table with an
  // incompatible shape must fail the import, never quietly leave its work live.
  const update = (table: string, body: string) => {
    if (!tables.has(table)) return 0;
    const stmt = db.prepare(`UPDATE ${table} ${body}`);
    return Number((body.includes(":now") ? stmt.run({ now }) : stmt.run()).changes);
  };
  const projection = (table: string, body: string) => update("orchestration_v2_projection_" + table, body);
  const interrupt = `SET status='interrupted', completed_at=:now,
    payload_json=json_set(payload_json,'$.status','interrupted','$.completedAt',:now)`;
  const interruptedRuns = projection("runs", `${interrupt} WHERE status IN ('preparing','starting','running','waiting')`);
  const cancelledRuns = projection("runs", `SET status='cancelled', completed_at=:now,
    payload_json=json_set(payload_json,'$.status','cancelled','$.completedAt',:now) WHERE status='queued'`);
  projection("runs", `SET payload_json=json_set(payload_json,'$.delegatedCompletion.delivery',NULL,
    '$.delegatedCompletion.disposition','stopped') WHERE json_valid(payload_json)
    AND json_type(payload_json,'$.delegatedCompletion')='object'
    AND (json_extract(payload_json,'$.delegatedCompletion.disposition') <> 'disposed'
         OR json_type(payload_json,'$.delegatedCompletion.delivery')='object')`);
  projection("runtime_requests", `SET status='cancelled', resolved_at=:now,
    payload_json=json_set(payload_json,'$.status','cancelled','$.resolvedAt',:now) WHERE status='pending'`);
  projection("provider_sessions", `SET status=CASE WHEN status='error' THEN 'error' ELSE 'stopped' END, updated_at=:now,
    payload_json=json_set(payload_json,'$.status',CASE WHEN status='error' THEN 'error' ELSE 'stopped' END,
    '$.extensionStatuses',json('[]'),'$.updatedAt',:now)
    WHERE status NOT IN ('stopped','error')
       OR (json_valid(payload_json) AND json_array_length(payload_json,'$.extensionStatuses')>0)`);
  projection("provider_threads", `SET status='closed', updated_at=:now, payload_json=json_set(payload_json,
    '$.status','closed','$.pendingBackgroundTasks',json('[]'),'$.updatedAt',:now)
    WHERE status='active'
       OR (json_valid(payload_json) AND json_array_length(payload_json,'$.pendingBackgroundTasks')>0)`);
  projection("nodes", `${interrupt} WHERE status IN ('pending','starting','running','waiting')`);
  projection("subagents", `SET status='interrupted', completed_at=:now, updated_at=:now,
    payload_json=json_set(payload_json,'$.status','interrupted','$.completedAt',:now,'$.updatedAt',:now)
    WHERE status IN ('pending','running','waiting')`);
  // Linked environments are not imported; mark remote tasks settled there so RemoteDelegation starts no followers.
  projection("subagents", `SET updated_at=:now,
    payload_json=json_set(payload_json,
      '$.remoteChild.stoppedThere',json('true'),
      '$.result',COALESCE(json_extract(payload_json,'$.result'),'Interrupted during the Evie import; linked environments must be paired again.'),
      '$.updatedAt',:now)
    WHERE origin='app_owned' AND child_thread_id IS NULL
      AND json_valid(payload_json) AND json_type(payload_json,'$.remoteChild')='object'
      AND (json_type(payload_json,'$.result')='null'
           OR json_type(payload_json,'$.remoteChild.stoppedThere') IS NOT 'true')`);
  projection("provider_turns", `${interrupt} WHERE status IN ('pending','running')`);
  projection("run_attempts", `SET status='interrupted',
    payload_json=json_set(payload_json,'$.status','interrupted','$.completedAt',:now)
    WHERE status IN ('pending','running')`);
  projection("turn_items", `SET status='interrupted', updated_at=:now,
    payload_json=CASE
      WHEN json_valid(payload_json) AND json_type(payload_json,'$.streaming') IS NOT NULL
      THEN json_set(payload_json,'$.status','interrupted','$.updatedAt',:now,'$.completedAt',:now,'$.streaming',json('false'))
      ELSE json_set(payload_json,'$.status','interrupted','$.updatedAt',:now,'$.completedAt',:now)
    END
    WHERE type <> 'user_message' AND status IN ('pending','running','waiting')`);
  projection("turn_items", `SET updated_at=:now,
    payload_json=json_set(payload_json,'$.streaming',json('false'),'$.updatedAt',:now)
    WHERE json_valid(payload_json) AND json_extract(payload_json,'$.streaming')=1`);
  projection("turn_items", `SET status='cancelled', updated_at=:now,
    payload_json=json_set(payload_json,'$.status','cancelled','$.updatedAt',:now)
    WHERE type='user_message' AND status='pending' AND json_valid(payload_json)
      AND json_extract(payload_json,'$.inputIntent') IN ('steer','promoted_queued_to_steer')`);
  projection("messages", `SET streaming=0, payload_json=json_set(payload_json,'$.streaming',json('false'))
    WHERE streaming<>0`);
  projection("threads", `SET payload_json=json_remove(payload_json,'$.limitRecovery')
    WHERE json_valid(payload_json) AND json_type(payload_json,'$.limitRecovery') IS NOT NULL`);
  projection("threads", `SET payload_json=json_set(payload_json,'$.pullRequests',json((
    SELECT json_group_array(json_remove(link.value,'$.watch') ORDER BY link.key)
    FROM json_each(payload_json,'$.pullRequests') link)))
    WHERE json_valid(payload_json) AND json_type(payload_json,'$.pullRequests')='array'
      AND EXISTS (SELECT 1 FROM json_each(payload_json,'$.pullRequests') link
                  WHERE json_extract(link.value,'$.watch') IS NOT NULL)`);

  update("orchestration_v2_effect_outbox", `SET status='cancelled',lease_owner=NULL,lease_expires_at=NULL,
    completed_at=:now,updated_at=:now,last_error='Cancelled during the Evie import'
    WHERE status IN ('pending','running')`);
  update("scheduled_tasks", `SET enabled=0, next_run_at=NULL, updated_at=:now,
    last_run_error=CASE WHEN last_run_status='running' THEN 'Interrupted during the Evie import' ELSE last_run_error END,
    last_run_status=CASE WHEN last_run_status='running' THEN 'failed' ELSE last_run_status END
    WHERE enabled<>0 OR next_run_at IS NOT NULL OR last_run_status='running'`);
  // Use 'stopped' (not 'cancelled') so WorkflowEngine's runsToEnd/cancelsCutShort never enqueue cleanup runs.
  update("workflow_runs", `SET status='stopped',
    detail=COALESCE(detail,'Stopped during the Evie import'),
    held=0, ended_at=COALESCE(ended_at,:now), updated_at=:now
    WHERE ended_at IS NULL OR status IN ('running','waiting','paused')`);
  update("workflow_steps", `SET status='failed',
    detail=COALESCE(detail,'Stopped during the Evie import'),
    ended_at=COALESCE(ended_at,:now)
    WHERE status='running'`);
  for (const table of ["auth_sessions", "auth_connect_devices", "auth_pairing_links", "peer_environment_links",
    "provider_session_runtime", "orchestration_command_receipts", "orchestration_v2_thread_launch_workflows",
    "workflow_waits", "workflow_pool_places", "workflow_triggers", "workflow_hooks", "workflow_mail",
    "cluster_replies", "cluster_messages"]) {
    if (tables.has(table)) db.exec(`DELETE FROM ${table}`);
  }

  // The importer never invents a delivered subagent result or rewrites its
  // lineage. New Evie runs in the same child still participate in recovery.
  // Keep only a table (no persistent VIEW) so future upstream ALTER TABLE RENAME
  // migrations on orchestration_v2_projection_runs can never rewrite a view target.
  if (tables.has("orchestration_v2_projection_runs")) {
    db.exec(`CREATE TABLE IF NOT EXISTS evie_imported_runs(run_id TEXT PRIMARY KEY) WITHOUT ROWID;
      INSERT OR IGNORE INTO evie_imported_runs SELECT run_id FROM orchestration_v2_projection_runs;`);
  }
  db.exec("COMMIT");
  return { interruptedRuns, cancelledRuns };
}
