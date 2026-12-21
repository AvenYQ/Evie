import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const BotSubagentThreadsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_subagent_threads (
      child_thread_id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      origin_thread_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('user_direct', 'agent_delegate')),
      task_id TEXT,
      message_id TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      started_at TEXT NOT NULL,
      completed_at TEXT,
      seen_at TEXT,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_subagent_threads_agent_created
    ON bot_subagent_threads(agent_id, created_at DESC, child_thread_id ASC)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_subagent_threads_origin_created
    ON bot_subagent_threads(origin_thread_id, created_at DESC)
  `;
});
