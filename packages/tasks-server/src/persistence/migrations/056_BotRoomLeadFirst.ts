import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Adds optional lead-first single-speaker routing mode to `bot_rooms`. */
export const BotRoomLeadFirstMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_rooms)`;
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("lead_first")) {
    yield* sql`ALTER TABLE bot_rooms ADD COLUMN lead_first INTEGER NOT NULL DEFAULT 0`;
  }
});
