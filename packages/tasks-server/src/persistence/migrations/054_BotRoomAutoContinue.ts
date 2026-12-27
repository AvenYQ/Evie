import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Adds persisted manual-vs-autonomous relay mode (`auto_continue`) to Evie Bot Rooms. */
export const BotRoomAutoContinueMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cols = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_rooms)`;
  if (!cols.some((col) => col.name === "auto_continue")) {
    yield* sql`ALTER TABLE bot_rooms ADD COLUMN auto_continue INTEGER NOT NULL DEFAULT 0`;
  }
});
