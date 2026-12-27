import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Adds 3-layer memory scope (`bot` | `project` | `global`) to `bot_memories`. */
export const BotMemoryScopesMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_memories)`;
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("scope")) {
    yield* sql`ALTER TABLE bot_memories ADD COLUMN scope TEXT NOT NULL DEFAULT 'bot'`;
  }
  yield* sql`CREATE INDEX IF NOT EXISTS idx_bot_memories_shared_scope
    ON bot_memories (scope, project_id, status, updated_at DESC, id ASC)`;
});
