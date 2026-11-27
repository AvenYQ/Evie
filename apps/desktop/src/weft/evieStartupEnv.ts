import { applyEvieEnvAliases } from "@t3tools/shared/evieEnv";

/**
 * Applies Evie environment aliases before other desktop modules read `process.env`.
 * `main.ts` imports `evieStartupEnvEffect.ts` first so `EVIE_*` variables work
 * even on GUI launches before Effect Config runs.
 */
export function applyEvieStartupEnvironment(env: NodeJS.ProcessEnv): void {
  applyEvieEnvAliases(env);
}
