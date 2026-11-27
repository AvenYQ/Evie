import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Tracks how many times a task was sent back from review/verification to work.
 * Used by Evie's status transition gate to auto-block tasks after 2 rejections.
 */
export const TaskReviewRejectionsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE tasks ADD COLUMN review_rejections INTEGER NOT NULL DEFAULT 0`;
});
