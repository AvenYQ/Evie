import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Adds the durable Bot Room work & batch ledger (`bot_room_batches`, `bot_room_works`)
 * and `in_flight_payload_json` on `bot_rooms` for deterministic dispatch idempotency,
 * global per-Bot queuing, atomic fan-in barriers, and crash recovery.
 */
export const BotRoomWorkLedgerMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_rooms)`;
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("in_flight_payload_json")) {
    yield* sql`ALTER TABLE bot_rooms ADD COLUMN in_flight_payload_json TEXT`;
  }

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_room_batches (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      lead_bot_id TEXT,
      source_message_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      settled_at TEXT
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_room_works (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      batch_id TEXT,
      dispatch_key TEXT NOT NULL UNIQUE,
      target_bot_id TEXT NOT NULL,
      target_bot_name TEXT NOT NULL,
      requested_by_bot_id TEXT,
      requested_by_name TEXT,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      brief TEXT NOT NULL,
      status TEXT NOT NULL,
      gate_reason TEXT,
      task_id TEXT,
      thread_id TEXT,
      summary TEXT,
      output TEXT,
      error_text TEXT,
      follow_up_of TEXT,
      attempt INTEGER NOT NULL DEFAULT 1,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_room_works_target_status
    ON bot_room_works(target_bot_id, status)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_room_works_room_created
    ON bot_room_works(room_id, created_at)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_room_works_batch
    ON bot_room_works(batch_id)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_room_works_task
    ON bot_room_works(task_id)
  `;
});
