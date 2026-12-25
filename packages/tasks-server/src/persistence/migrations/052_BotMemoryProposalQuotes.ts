import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Adds optional `reason`, `quote`, and `source_message_id` fields to `bot_memories` proposals. */
export const BotMemoryProposalQuotesMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_memories)`;
  const names = new Set(columns.map((col) => col.name));
  if (!names.has("reason")) {
    yield* sql`ALTER TABLE bot_memories ADD COLUMN reason TEXT`;
  }
  if (!names.has("quote")) {
    yield* sql`ALTER TABLE bot_memories ADD COLUMN quote TEXT`;
  }
  if (!names.has("source_message_id")) {
    yield* sql`ALTER TABLE bot_memories ADD COLUMN source_message_id TEXT`;
  }
});
