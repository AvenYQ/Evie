import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Tracks project IDs created as Bot-private workspaces (kept hidden from the left sidebar's
 * Projects list while remaining full working directories for Bot chat, files, diffs, and tasks).
 */
export const BotPrivateWorkspacesMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_private_workspaces (
      project_id TEXT PRIMARY KEY,
      workspace_root TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
});
