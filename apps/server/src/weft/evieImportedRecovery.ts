import { EVIE_FIRST_RECOVERY_MARKER } from "@t3tools/shared/evieIdentity";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as SqlClient from "effect/sql/SqlClient";
import type { ProviderRuntimeRecoverySummary } from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";

const RECOVERABLE_RUNS_SUBQUERY =
  "(SELECT * FROM orchestration_v2_projection_runs WHERE NOT EXISTS (SELECT 1 FROM evie_imported_runs WHERE evie_imported_runs.run_id = orchestration_v2_projection_runs.run_id))";

// Only the imported DB contains evie_imported_runs. Historical failed runs and subagents
// stay visible with their original IDs, lineage and results in every UI read, without
// relying on a persistent VIEW that an upstream table rename migration could rewrite.
export const evieRecoveryRunTable = Effect.fn(function* (sql: SqlClient.SqlClient) {
  const table = yield* sql`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='evie_imported_runs'`;
  return sql.literal(table.length > 0 ? RECOVERABLE_RUNS_SUBQUERY : "orchestration_v2_projection_runs");
});

// The migration already reconciled this snapshot. Consume the marker once at
// the backend (which can be enabled later), without changing any user preference.
export const firstImportedRecovery = Effect.fn(function* <E, R>(
  stateDir: string,
  recover: Effect.Effect<ProviderRuntimeRecoverySummary, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const marker = (yield* Path.Path).join(stateDir, EVIE_FIRST_RECOVERY_MARKER);
  if (!(yield* fs.exists(marker))) return yield* recover;
  yield* fs.remove(marker, { force: true });
  return { terminalizedRuns: 0, stoppedSessions: 0, closedRequests: 0, retiredEffects: 0, requeuedEffects: 0 };
});
