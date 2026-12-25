import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  WORKSPACE_STATE_RPC_METHODS as M,
  WorkspaceStateRpcGroup,
  type GatherActiveThreadsInput,
  type GatherActiveThreadsResult,
  type ImportLocalTodosInput,
  type ImportLocalTodosResult,
  type PersonTodoRecord,
  type SaveTriageMemoryInput,
  type TaskId,
  type TriageMemorySnapshot,
  type UpsertPersonTodoInput,
} from "@t3tools/tasks-contracts/v1";

import { requestExperimentalFeatureRpc } from "../product/FeatureRpc";
import { readEnvironment, readPrimaryEnvironmentId } from "../state/environments";

function resolveConnectedPrimaryEnv(): EnvironmentId | null {
  const primaryId = readPrimaryEnvironmentId();
  if (!primaryId) return null;
  const env = readEnvironment(primaryId);
  return env?.connection.phase === "connected" ? primaryId : null;
}

export function getConnectedWorkspaceEnvId(preferred?: EnvironmentId | null): EnvironmentId | null {
  if (preferred) {
    const env = readEnvironment(preferred);
    if (env?.connection.phase === "connected") return preferred;
  }
  return resolveConnectedPrimaryEnv();
}

export async function fetchServerTriageMemory(
  environmentId?: EnvironmentId | null,
): Promise<TriageMemorySnapshot | null> {
  const envId = getConnectedWorkspaceEnvId(environmentId);
  if (!envId) return null;
  return requestExperimentalFeatureRpc(
    envId,
    WorkspaceStateRpcGroup,
    (client) => client[M.getTriageMemory]({}),
    { method: M.getTriageMemory, input: {} },
  );
}

export async function saveServerTriageMemory(
  input: SaveTriageMemoryInput,
  environmentId?: EnvironmentId | null,
): Promise<TriageMemorySnapshot | null> {
  const envId = getConnectedWorkspaceEnvId(environmentId);
  if (!envId) return null;
  return requestExperimentalFeatureRpc(
    envId,
    WorkspaceStateRpcGroup,
    (client) => client[M.saveTriageMemory](input),
    { method: M.saveTriageMemory, input },
  );
}

export async function listServerPersonTodos(
  includeCompleted = true,
  environmentId?: EnvironmentId | null,
): Promise<ReadonlyArray<PersonTodoRecord> | null> {
  const envId = getConnectedWorkspaceEnvId(environmentId);
  if (!envId) return null;
  return requestExperimentalFeatureRpc(
    envId,
    WorkspaceStateRpcGroup,
    (client) => client[M.listPersonTodos]({ includeCompleted }),
    { method: M.listPersonTodos, input: { includeCompleted } },
  );
}

export async function upsertServerPersonTodo(
  input: UpsertPersonTodoInput,
  environmentId?: EnvironmentId | null,
): Promise<PersonTodoRecord | null> {
  const envId = getConnectedWorkspaceEnvId(environmentId);
  if (!envId) return null;
  return requestExperimentalFeatureRpc(
    envId,
    WorkspaceStateRpcGroup,
    (client) => client[M.upsertPersonTodo](input),
    { method: M.upsertPersonTodo, input },
  );
}

export async function deleteServerPersonTodo(
  id: TaskId,
  environmentId?: EnvironmentId | null,
): Promise<boolean> {
  const envId = getConnectedWorkspaceEnvId(environmentId);
  if (!envId) return false;
  await requestExperimentalFeatureRpc(
    envId,
    WorkspaceStateRpcGroup,
    (client) => client[M.deletePersonTodo]({ id }),
    { method: M.deletePersonTodo, input: { id } },
  );
  return true;
}

export async function importServerLocalTodos(
  input: ImportLocalTodosInput,
  environmentId?: EnvironmentId | null,
): Promise<ImportLocalTodosResult | null> {
  const envId = getConnectedWorkspaceEnvId(environmentId);
  if (!envId) return null;
  return requestExperimentalFeatureRpc(
    envId,
    WorkspaceStateRpcGroup,
    (client) => client[M.importLocalTodos](input),
    { method: M.importLocalTodos, input },
  );
}

export async function gatherServerActiveThreads(
  input: GatherActiveThreadsInput,
  environmentId?: EnvironmentId | null,
): Promise<GatherActiveThreadsResult | null> {
  const envId = getConnectedWorkspaceEnvId(environmentId);
  if (!envId) return null;
  return requestExperimentalFeatureRpc(
    envId,
    WorkspaceStateRpcGroup,
    (client) => client[M.gatherActiveThreads](input),
    { method: M.gatherActiveThreads, input },
  );
}
