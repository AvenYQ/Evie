// oxlint-disable effecttsgo/node-builtin-import -- Runs in the migration worker (or synchronously in unit tests) on local SQLite files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

// A read-only SQLite connection can update WAL read marks. Only open the private copy.
export function snapshotDatabase(source: string, stage: string, snapshot: string) {
  const local = NodePath.join(stage, "snapshot-source.sqlite");
  for (const suffix of ["", "-wal", "-journal"]) {
    const file = NodeFS.lstatSync(source + suffix, { throwIfNoEntry: false });
    if (suffix && !file) continue;
    if (!file?.isFile()) throw new Error(`Expected a regular SQLite file at ${source + suffix}`);
    NodeFS.copyFileSync(source + suffix, local + suffix, NodeFS.constants.COPYFILE_FICLONE);
    NodeFS.chmodSync(local + suffix, 0o600);
  }
  {
    using reader = new NodeSqlite.DatabaseSync(local);
    reader.prepare("VACUUM INTO ?").run(snapshot);
    using verify = new NodeSqlite.DatabaseSync(snapshot, { readOnly: true });
    const rows = verify.prepare("PRAGMA quick_check").all();
    if (rows.length !== 1 || rows[0]?.quick_check !== "ok")
      throw new Error("Snapshot quick_check failed");
  }
  for (const suffix of ["", "-wal", "-journal", "-shm"])
    NodeFS.rmSync(local + suffix, { force: true });
}

export function freezeImportedDatabase(filename: string, now: string) {
  using db = new NodeSqlite.DatabaseSync(filename);
  db.exec("PRAGMA journal_mode = WAL; BEGIN IMMEDIATE");
  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map((row) => row.name),
  );
  // Older databases can predate individual features. A present table with an
  // incompatible shape must fail the import, never quietly leave its work live.
  const update = (table: string, body: string) => {
    if (!tables.has(table)) return 0;
    const stmt = db.prepare(`UPDATE ${table} ${body}`);
    return Number((body.includes(":now") ? stmt.run({ now }) : stmt.run()).changes);
  };
  const projection = (table: string, body: string) =>
    update("orchestration_v2_projection_" + table, body);
  const interrupt = `SET status='interrupted', completed_at=:now,
    payload_json=json_set(payload_json,'$.status','interrupted','$.completedAt',:now)`;
  // ① Active runs -> interrupted
  const interruptedRuns = projection(
    "runs",
    `${interrupt} WHERE status IN ('preparing','starting','running','waiting')`,
  );
  // ② Queued runs -> cancelled
  const cancelledRuns = projection(
    "runs",
    `SET status='cancelled', completed_at=:now,
    payload_json=json_set(payload_json,'$.status','cancelled','$.completedAt',:now) WHERE status='queued'`,
  );
  // ⑩ Clear pending delegatedCompletion delivery and also mark disposition='stopped'
  // (beyond t2-facts.md §3.5 ⑩'s delivery=null) so ProviderContinuationService /
  // RestartBackgroundNote never re-open a delegated completion cohort for an imported run.
  projection(
    "runs",
    `SET payload_json=json_set(payload_json,'$.delegatedCompletion.delivery',NULL,
    '$.delegatedCompletion.disposition','stopped') WHERE json_valid(payload_json)
    AND json_type(payload_json,'$.delegatedCompletion')='object'
    AND (json_extract(payload_json,'$.delegatedCompletion.disposition') <> 'disposed'
         OR json_type(payload_json,'$.delegatedCompletion.delivery')='object')`,
  );
  // ③ Pending runtime requests -> cancelled
  projection(
    "runtime_requests",
    `SET status='cancelled', resolved_at=:now,
    payload_json=json_set(payload_json,'$.status','cancelled','$.resolvedAt',:now) WHERE status='pending'`,
  );
  // ④ Stop live provider sessions and clear stale extensionStatuses (including on error sessions)
  projection(
    "provider_sessions",
    `SET status=CASE WHEN status='error' THEN 'error' ELSE 'stopped' END, updated_at=:now,
    payload_json=json_set(payload_json,'$.status',CASE WHEN status='error' THEN 'error' ELSE 'stopped' END,
    '$.extensionStatuses',json('[]'),'$.updatedAt',:now)
    WHERE status NOT IN ('stopped','error')
       OR (json_valid(payload_json)
           AND json_type(payload_json,'$.extensionStatuses')='array'
           AND json_array_length(payload_json,'$.extensionStatuses')>0)`,
  );
  // ⑤ Close active provider threads and clear pendingBackgroundTasks
  projection(
    "provider_threads",
    `SET status='closed', updated_at=:now, payload_json=json_set(payload_json,
    '$.status','closed','$.pendingBackgroundTasks',json('[]'),'$.updatedAt',:now)
    WHERE status='active'
       OR (json_valid(payload_json)
           AND json_type(payload_json,'$.pendingBackgroundTasks')='array'
           AND json_array_length(payload_json,'$.pendingBackgroundTasks')>0)`,
  );
  // ⑥ Runless active root_turn nodes -> interrupted (narrowed to match t2-facts.md §3.5 ⑥
  // so nodes belonging to already-cancelled runs are never rewritten to interrupted).
  projection(
    "nodes",
    `${interrupt} WHERE status IN ('pending','starting','running','waiting')
    AND run_id IS NULL AND kind='root_turn'`,
  );
  // ⑦ Interrupt live subagents. Extends t2-facts.md §3.5 ⑦ beyond origin='provider_native'
  // to also settle orphaned 'app_owned' subagents so the UI never displays forever-running
  // delegated tasks whose parent run was interrupted.
  projection(
    "subagents",
    `SET status='interrupted', completed_at=:now, updated_at=:now,
    payload_json=json_set(payload_json,'$.status','interrupted','$.completedAt',:now,'$.updatedAt',:now)
    WHERE status IN ('pending','running','waiting')`,
  );
  // Linked environments are not imported; mark remote tasks settled there so RemoteDelegation starts no followers.
  projection(
    "subagents",
    `SET updated_at=:now,
    payload_json=json_set(payload_json,
      '$.remoteChild.stoppedThere',json('true'),
      '$.result',COALESCE(json_extract(payload_json,'$.result'),'Interrupted during the Evie import; linked environments must be paired again.'),
      '$.updatedAt',:now)
    WHERE origin='app_owned' AND child_thread_id IS NULL
      AND json_valid(payload_json) AND json_type(payload_json,'$.remoteChild')='object'
      AND (json_type(payload_json,'$.result')='null'
           OR json_type(payload_json,'$.remoteChild.stoppedThere') IS NOT 'true')`,
  );
  // Extra UI consistency beyond t2-facts.md §3.5: settle orphaned in-flight provider turns
  // and run attempts whose parent runs were interrupted in step ①.
  projection("provider_turns", `${interrupt} WHERE status IN ('pending','running')`);
  projection(
    "run_attempts",
    `SET status='interrupted',
    payload_json=json_set(payload_json,'$.status','interrupted','$.completedAt',:now)
    WHERE status IN ('pending','running')`,
  );
  // ⑧ Active non-user turn items -> interrupted, and clear streaming=true.
  // Extends t2-facts.md §3.5 ⑧ beyond (command_execution, dynamic_tool, subagent) so
  // mid-stream assistant_message / reasoning items do not stay stuck streaming in the UI.
  projection(
    "turn_items",
    `SET status='interrupted', updated_at=:now,
    payload_json=CASE
      WHEN json_valid(payload_json) AND json_type(payload_json,'$.streaming') IS NOT NULL
      THEN json_set(payload_json,'$.status','interrupted','$.updatedAt',:now,'$.completedAt',:now,'$.streaming',json('false'))
      ELSE json_set(payload_json,'$.status','interrupted','$.updatedAt',:now,'$.completedAt',:now)
    END
    WHERE type <> 'user_message' AND status IN ('pending','running','waiting')`,
  );
  // Extra UI consistency: clear streaming=true left on any terminal turn_item.
  projection(
    "turn_items",
    `SET updated_at=:now,
    payload_json=json_set(payload_json,'$.streaming',json('false'),'$.updatedAt',:now)
    WHERE json_valid(payload_json) AND json_extract(payload_json,'$.streaming')=1`,
  );
  // ⑨ Unread steers on terminal runs -> cancelled (narrowed to match t2-facts.md §3.5 ⑨;
  // runs after ①/② so runs interrupted or cancelled during import are included).
  projection(
    "turn_items",
    `SET status='cancelled', updated_at=:now,
    payload_json=json_set(payload_json,'$.status','cancelled','$.updatedAt',:now)
    WHERE type='user_message' AND status='pending' AND json_valid(payload_json)
      AND json_extract(payload_json,'$.inputIntent') IN ('steer','promoted_queued_to_steer')
      AND run_id IN (SELECT run_id FROM orchestration_v2_projection_runs
                     WHERE status IN ('completed','interrupted','failed','cancelled','rolled_back'))`,
  );
  // Extra UI consistency: clear stuck streaming cursor on conversation messages.
  projection(
    "messages",
    `SET streaming=0, payload_json=json_set(payload_json,'$.streaming',json('false'))
    WHERE streaming<>0`,
  );
  // Prevent usage-limit auto-resume scheduler (t2-facts.md §3.7) from waking imported threads.
  projection(
    "threads",
    `SET payload_json=json_remove(payload_json,'$.limitRecovery')
    WHERE json_valid(payload_json) AND json_type(payload_json,'$.limitRecovery') IS NOT NULL`,
  );
  // Keep linked PRs visible, but strip $.watch so Evie does not poll/wake PRs monitored by T3 Code.
  projection(
    "threads",
    `SET payload_json=json_set(payload_json,'$.pullRequests',json((
    SELECT json_group_array(json_remove(link.value,'$.watch') ORDER BY link.key)
    FROM json_each(payload_json,'$.pullRequests') link)))
    WHERE json_valid(payload_json) AND json_type(payload_json,'$.pullRequests')='array'
      AND EXISTS (SELECT 1 FROM json_each(payload_json,'$.pullRequests') link
                  WHERE json_extract(link.value,'$.watch') IS NOT NULL)`,
  );

  // ⑪ Cancel live effect outbox rows so EffectWorker / reconcileAfterProcessLoss replays nothing.
  update(
    "orchestration_v2_effect_outbox",
    `SET status='cancelled',lease_owner=NULL,lease_expires_at=NULL,
    completed_at=:now,updated_at=:now,last_error='Cancelled during the Evie import'
    WHERE status IN ('pending','running')`,
  );
  // ⑫ Pause all scheduled tasks. Also resets last_run_status='running' -> 'failed' because
  // ScheduledTaskService has no startup repair for stuck 'running' rows (t2-facts.md §3.4).
  update(
    "scheduled_tasks",
    `SET enabled=0, next_run_at=NULL, updated_at=:now,
    last_run_error=CASE WHEN last_run_status='running' THEN 'Interrupted during the Evie import' ELSE last_run_error END,
    last_run_status=CASE WHEN last_run_status='running' THEN 'failed' ELSE last_run_status END
    WHERE enabled<>0 OR next_run_at IS NOT NULL OR last_run_status='running'`,
  );
  // ⑬ Use 'stopped' (not 'cancelled') so WorkflowEngine's runsToEnd/cancelsCutShort never enqueue cleanup runs.
  update(
    "workflow_runs",
    `SET status='stopped',
    detail=COALESCE(detail,'Stopped during the Evie import'),
    held=0, ended_at=COALESCE(ended_at,:now), updated_at=:now
    WHERE ended_at IS NULL OR status IN ('running','waiting','paused')`,
  );
  // Match stopped workflow_runs by marking in-flight workflow steps failed.
  update(
    "workflow_steps",
    `SET status='failed',
    detail=COALESCE(detail,'Stopped during the Evie import'),
    ended_at=COALESCE(ended_at,:now)
    WHERE status='running'`,
  );
  // Clear ephemeral auth, peer, session runtime, workflow waits/triggers/hooks/mail, and cluster queues
  // (t2-facts.md §3.6 plus workflow/cluster runtime queues so nothing resumes or replays on first boot).
  for (const table of [
    "auth_sessions",
    "auth_connect_devices",
    "auth_pairing_links",
    "peer_environment_links",
    "provider_session_runtime",
    "orchestration_command_receipts",
    "orchestration_v2_thread_launch_workflows",
    "scheduled_task_webhook_pending",
    "workflow_waits",
    "workflow_pool_places",
    "workflow_triggers",
    "workflow_hooks",
    "workflow_mail",
    "cluster_replies",
    "cluster_messages",
  ]) {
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
