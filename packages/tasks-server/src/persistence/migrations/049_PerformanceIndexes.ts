import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Adds composite and partial covering indexes for hot Bot cockpit, task search,
 * run listing, and memory lookup queries so SQLite uses O(log N) index seeks
 * with zero temp B-tree sorts instead of full-table scans.
 */
export const PerformanceIndexesMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_task_agent_runs_started_at
    ON task_agent_runs (started_at DESC, id ASC)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_task_agent_runs_agent_started
    ON task_agent_runs (agent_id, started_at DESC, id ASC)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_task_agent_runs_task_started
    ON task_agent_runs (task_id, started_at DESC, id ASC)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_task_agent_runs_active_started
    ON task_agent_runs (started_at DESC, id ASC)
    WHERE completed_at IS NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_task_tags_tag_task
    ON task_tags (tag, task_id)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_tasks_active_root_thread
    ON tasks (root_thread_id)
    WHERE archived_at IS NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_memories_agent_status_updated
    ON bot_memories (agent_id, status, updated_at DESC, id ASC)
    WHERE deleted_at IS NULL
  `;
});
