import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Server-side storage for Evie's Overview triage memory (rules, corrections, manual overrides)
 * and verified quote anchors for person-audience Todos backed by the `tasks` table.
 */
export const EvieWorkspaceStateMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS evie_triage_memory (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS evie_todo_quotes (
      task_id TEXT PRIMARY KEY,
      quote TEXT NOT NULL,
      source_message_id TEXT NOT NULL,
      source_thread_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
});
