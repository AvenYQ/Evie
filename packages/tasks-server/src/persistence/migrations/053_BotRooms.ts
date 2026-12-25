import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Isolated storage for Evie Multi-Bot Group Chat Rooms (`bot_rooms`, `bot_room_members`,
 * `bot_room_messages`). Kept completely outside upstream `threads` so rooms never leak into
 * official mobile thread lists or orchestration recovery sweeps.
 */
export const BotRoomsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_rooms (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      lead_bot_id TEXT,
      moderator_wrap_up INTEGER NOT NULL DEFAULT 0,
      context_refs_json TEXT NOT NULL DEFAULT '[]',
      max_chain_turns INTEGER NOT NULL DEFAULT 8,
      budget_usd REAL,
      spent_usd REAL NOT NULL DEFAULT 0,
      paused INTEGER NOT NULL DEFAULT 0,
      pause_reason TEXT,
      generation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_room_members (
      room_id TEXT NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      enabled INTEGER NOT NULL DEFAULT 1,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (room_id, bot_id)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_room_messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      kind TEXT NOT NULL,
      author_bot_id TEXT,
      author_name TEXT NOT NULL DEFAULT '',
      author_slug TEXT,
      text TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      hidden_reason TEXT,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_room_messages_room_seq
    ON bot_room_messages(room_id, seq ASC)
  `;
});
