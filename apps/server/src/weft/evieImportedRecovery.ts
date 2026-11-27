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

// Imported runs are frozen offline. Skip the first runtime recovery pass only.
export const firstImportedRecovery = Effect.fn(function* <E, R>(
  stateDir: string,
  recover: Effect.Effect<ProviderRuntimeRecoverySummary, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const marker = (yield* Path.Path).join(stateDir, EVIE_FIRST_RECOVERY_MARKER);
  if (!(yield* fs.exists(marker))) return yield* recover;
  yield* fs.remove(marker, { force: true });
  return EMPTY_IMPORTED_RECOVERY_SUMMARY;
});
