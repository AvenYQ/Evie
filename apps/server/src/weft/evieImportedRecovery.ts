import { EVIE_FIRST_RECOVERY_MARKER } from "@t3tools/shared/evieIdentity";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as SqlClient from "effect/sql/SqlClient";
import type { ProviderRuntimeRecoverySummary } from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";

export const EMPTY_IMPORTED_RECOVERY_SUMMARY: ProviderRuntimeRecoverySummary = {
  terminalizedRuns: 0,
  stoppedSessions: 0,
  closedRequests: 0,
  retiredEffects: 0,
  requeuedEffects: 0,
};

// Only the imported DB contains evie_imported_runs. Historical failed runs and subagents
// stay visible with their original IDs, lineage and results in every UI read, without
// wrapping orchestration_v2_projection_runs in a SELECT * subquery or persistent VIEW.
export const hasEvieImportedRunsTable = Effect.fn(function* (sql: SqlClient.SqlClient) {
  const table = yield* sql`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='evie_imported_runs'`;
  return table.length > 0;
});

export function evieExcludeImportedRuns(
  sql: SqlClient.SqlClient,
  hasImportedRunsTable: boolean,
  runIdColumn: string,
) {
  return sql.literal(
    hasImportedRunsTable
      ? `AND ${runIdColumn} NOT IN (SELECT run_id FROM evie_imported_runs)`
      : "",
  );
}

// Consumes EVIE_FIRST_RECOVERY_MARKER once per imported startup so both runtime recovery
// and projects.auto-pull are skipped on that first launch without altering user settings.
export const consumeFirstImportedStartupMarker = Effect.fn(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const marker = (yield* Path.Path).join(stateDir, EVIE_FIRST_RECOVERY_MARKER);
  if (!(yield* fs.exists(marker))) return false;
  yield* fs.remove(marker, { force: true });
  return true;
});

// Preserved helper for direct callers and unit tests.
export const firstImportedRecovery = Effect.fn(function* <E, R>(
  stateDir: string,
  recover: Effect.Effect<ProviderRuntimeRecoverySummary, E, R>,
) {
  if (yield* consumeFirstImportedStartupMarker(stateDir)) {
    return EMPTY_IMPORTED_RECOVERY_SUMMARY;
  }
  return yield* recover;
});
