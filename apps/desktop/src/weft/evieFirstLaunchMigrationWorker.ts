// @effect-diagnostics nodeBuiltinImport:off -- Dedicated worker thread keeps first-launch migration off the Electron UI thread.
import * as NodeWorkerThreads from "node:worker_threads";
import {
  migrateFirstLaunch,
  type EvieMigrationInput,
  type EvieMigrationResult,
} from "./evieFirstLaunchMigration.ts";

export interface EvieMigrationWorkerData {
  readonly input: EvieMigrationInput;
  readonly env: NodeJS.ProcessEnv;
}

export type EvieMigrationWorkerMessage =
  | { readonly ok: true; readonly result: EvieMigrationResult | null }
  | {
      readonly ok: false;
      readonly error: {
        readonly message: string;
        readonly code?: string;
      };
    };

const { input, env } = NodeWorkerThreads.workerData as EvieMigrationWorkerData;

try {
  const result = migrateFirstLaunch(input, env);
  const message: EvieMigrationWorkerMessage = { ok: true, result };
  NodeWorkerThreads.parentPort?.postMessage(message);
} catch (cause) {
  const code = (cause as NodeJS.ErrnoException | null)?.code;
  const message: EvieMigrationWorkerMessage = {
    ok: false,
    error: {
      message: cause instanceof Error ? cause.message : String(cause),
      ...(typeof code === "string" ? { code } : {}),
    },
  };
  NodeWorkerThreads.parentPort?.postMessage(message);
}
