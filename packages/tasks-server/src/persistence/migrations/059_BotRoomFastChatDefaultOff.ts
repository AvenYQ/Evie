import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Resets legacy `bot_rooms.fast_chat = 1` rows left over from migration 057's
 * old two-stage architecture (when chat used tool-less voice and work ran in
 * separate high-effort tasks). Under pure-conversation rooms, full per-Bot
 * reasoning depth is preserved by default unless the user opts into smart fast chat.
 */
export const BotRoomFastChatDefaultOffMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_rooms)`;
  const names = new Set(columns.map((column) => column.name));
  if (names.has("fast_chat")) {
    yield* sql`UPDATE bot_rooms SET fast_chat = 0 WHERE fast_chat != 0`;
  }
});
