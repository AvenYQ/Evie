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
        readonly stack?: string;
        readonly code?: string;
        readonly errcode?: number;
      };
    };

const { input, env } = NodeWorkerThreads.workerData as EvieMigrationWorkerData;

try {
  const result = migrateFirstLaunch(input, env);
  const message: EvieMigrationWorkerMessage = { ok: true, result };
  NodeWorkerThreads.parentPort?.postMessage(message);
} catch (cause) {
  const err = cause instanceof Error ? cause : new Error(String(cause));
  const code =
    typeof (cause as { code?: unknown } | null)?.code === "string"
      ? (cause as { code: string }).code
      : undefined;
  const errcode =
    typeof (cause as { errcode?: unknown } | null)?.errcode === "number"
      ? (cause as { errcode: number }).errcode
      : undefined;
  const message: EvieMigrationWorkerMessage = {
    ok: false,
    error: {
      message: err.message,
      ...(err.stack !== undefined ? { stack: err.stack } : {}),
      ...(code !== undefined ? { code } : {}),
      ...(errcode !== undefined ? { errcode } : {}),
    },
  };
  NodeWorkerThreads.parentPort?.postMessage(message);
}
