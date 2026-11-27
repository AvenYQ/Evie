/**
 * Copies `EVIE_<NAME>` to `T3CODE_<NAME>` before env reads (`EVIE_*` wins when both are set).
 * Adapted from Up.computer (`upcomputerEnv.ts`, MIT License, krl-gr/upcomputer).
 */
const EVIE_ENV_PREFIX = "EVIE_";
const T3CODE_ENV_PREFIX = "T3CODE_";

export function applyEvieEnvAliases<Env extends Record<string, string | undefined>>(env: Env): Env {
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(EVIE_ENV_PREFIX) || value === undefined) continue;
    (env as Record<string, string | undefined>)[
      `${T3CODE_ENV_PREFIX}${name.slice(EVIE_ENV_PREFIX.length)}`
    ] = value;
  }
  return env;
}
