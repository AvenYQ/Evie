import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Adds fast-chat shallow-reasoning mode (`fast_chat`, default ON) and crash/restart
 * in-flight tracking (`in_flight_since`) to `bot_rooms`.
 */
export const BotRoomFastChatAndRecoveryMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_rooms)`;
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("fast_chat")) {
    yield* sql`ALTER TABLE bot_rooms ADD COLUMN fast_chat INTEGER NOT NULL DEFAULT 1`;
  }
  if (!names.has("in_flight_since")) {
    yield* sql`ALTER TABLE bot_rooms ADD COLUMN in_flight_since TEXT`;
  }
});
