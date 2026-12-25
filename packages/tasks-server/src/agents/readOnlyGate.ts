import type { ServerProvider } from "@t3tools/contracts/server";
import type { TaskAgent, TaskAgentRunId } from "@t3tools/tasks-contracts/v1";

/**
 * Providers verified to enforce read-only execution at the server/sandbox/SDK boundary:
 * - `codex`: native OS read-only sandbox (`sandboxPolicy: { type: "readOnly" }`, `approvalPolicy: "never"`).
 * - `claudeAgent`: SDK `permissionMode: "dontAsk"`, `tools: ["Read", "Glob", "Grep"]`, `readOnlySandbox: true`.
 *
 * Fail closed: any other provider (including `antigravity` and `pi`) is refused for `readOnly: true`.
 */
export const READ_ONLY_SUPPORTED_DRIVERS: ReadonlySet<string> = new Set(["codex", "claudeAgent"]);

export function resolveAgentProviderDriver(
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">>,
  instanceId: string,
): string | undefined {
  return providers.find((provider) => provider.instanceId === instanceId)?.driver;
}

export function readOnlyDriverRefusal(
  driver: string | undefined,
  instanceId: string,
): string | null {
  if (driver !== undefined && READ_ONLY_SUPPORTED_DRIVERS.has(driver)) {
    return null;
  }
  const supportedList = [...READ_ONLY_SUPPORTED_DRIVERS].join(", ");
  if (driver === undefined) {
    return `Cannot configure readOnly worker for provider instance '${instanceId}': provider driver could not be verified (fail closed). Only verified read-only providers (${supportedList}) are allowed.`;
  }
  if (driver === "antigravity") {
    return `Provider 'antigravity' (instance '${instanceId}') cannot be configured as a readOnly worker: Antigravity runs with client-boundary ACP permissions without an OS sandbox, and native auto mode can execute writes without asking the server. Use a verified read-only provider instead (${supportedList}).`;
  }
  if (driver === "pi") {
    return `Provider 'pi' (instance '${instanceId}') cannot be configured as a readOnly worker: Pi ignores sandboxPolicy and relies on in-process client extension prompts without OS sandboxing. Use a verified read-only provider instead (${supportedList}).`;
  }
  return `Provider '${driver}' (instance '${instanceId}') cannot be configured as a readOnly worker: server/sandbox-layer read-only enforcement is not verified for this provider (fail closed). Use one of: ${supportedList}.`;
}

/**
 * Enforces Gate 2 (fail-closed read-only configuration): refuses creating, updating, or starting
 * a `readOnly: true` worker unless its provider driver is verified to enforce read-only execution.
 */
export function validateReadOnlyAgentConfig(input: {
  readonly config: Pick<TaskAgent["config"], "readOnly" | "modelSelection">;
  readonly providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">> | undefined;
}): string | null {
  if (input.config.readOnly !== true) return null;
  const instanceId = input.config.modelSelection.instanceId;
  if (input.providers === undefined) {
    return readOnlyDriverRefusal(undefined, instanceId);
  }
  const driver = resolveAgentProviderDriver(input.providers, instanceId);
  return readOnlyDriverRefusal(driver, instanceId);
}

export function readOnlyWriteToolRefusal(toolName: string, runId?: TaskAgentRunId): string {
  const actor = runId === undefined ? "This read-only worker" : `Read-only worker run '${runId}'`;
  return `${actor} cannot invoke write MCP tool '${toolName}'. Read-only workers may only inspect state and report findings or requested status changes via a fenced task_agent_result block.`;
}
