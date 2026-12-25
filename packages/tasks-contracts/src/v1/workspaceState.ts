import {
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { TaskError, TaskId } from "./tasks.ts";

export const WORKSPACE_STATE_RPC_NAMESPACE = "evie.workspace.v1" as const;

export const WORKSPACE_STATE_RPC_METHODS = {
  getTriageMemory: `${WORKSPACE_STATE_RPC_NAMESPACE}.getTriageMemory`,
  saveTriageMemory: `${WORKSPACE_STATE_RPC_NAMESPACE}.saveTriageMemory`,
  listPersonTodos: `${WORKSPACE_STATE_RPC_NAMESPACE}.listPersonTodos`,
  upsertPersonTodo: `${WORKSPACE_STATE_RPC_NAMESPACE}.upsertPersonTodo`,
  deletePersonTodo: `${WORKSPACE_STATE_RPC_NAMESPACE}.deletePersonTodo`,
  importLocalTodos: `${WORKSPACE_STATE_RPC_NAMESPACE}.importLocalTodos`,
  gatherActiveThreads: `${WORKSPACE_STATE_RPC_NAMESPACE}.gatherActiveThreads`,
} as const;

export const TriageMemorySnapshot = Schema.Struct({
  stateJson: Schema.String,
  updatedAt: Schema.NullOr(IsoDateTime),
});
export type TriageMemorySnapshot = typeof TriageMemorySnapshot.Type;

export const SaveTriageMemoryInput = Schema.Struct({
  stateJson: Schema.String,
});
export type SaveTriageMemoryInput = typeof SaveTriageMemoryInput.Type;

export const PersonTodoRecord = Schema.Struct({
  id: TaskId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  note: Schema.String,
  completed: Schema.Boolean,
  linkedThreadId: Schema.NullOr(ThreadId),
  sourceQuote: Schema.optional(Schema.NullOr(Schema.String)),
  sourceMessageId: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
});
export type PersonTodoRecord = typeof PersonTodoRecord.Type;

export const UpsertPersonTodoInput = Schema.Struct({
  id: Schema.optional(TaskId),
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  title: TrimmedNonEmptyString,
  note: Schema.optional(Schema.String),
  completed: Schema.optional(Schema.Boolean),
  linkedThreadId: Schema.optional(Schema.NullOr(ThreadId)),
  sourceQuote: Schema.optional(Schema.NullOr(Schema.String)),
  sourceMessageId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type UpsertPersonTodoInput = typeof UpsertPersonTodoInput.Type;

export const DeletePersonTodoInput = Schema.Struct({
  id: TaskId,
});
export type DeletePersonTodoInput = typeof DeletePersonTodoInput.Type;

export const ImportLocalTodoItem = Schema.Struct({
  legacyId: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  note: Schema.String,
  completed: Schema.Boolean,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  linkedThreadId: Schema.optional(Schema.NullOr(ThreadId)),
  createdAt: Schema.optional(IsoDateTime),
});
export type ImportLocalTodoItem = typeof ImportLocalTodoItem.Type;

export const ImportLocalTodosInput = Schema.Struct({
  items: Schema.Array(ImportLocalTodoItem),
});
export type ImportLocalTodosInput = typeof ImportLocalTodosInput.Type;

export const ImportLocalTodosResult = Schema.Struct({
  importedCount: Schema.Number,
  skippedCount: Schema.Number,
});
export type ImportLocalTodosResult = typeof ImportLocalTodosResult.Type;

export const GatherActiveThreadsInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  limit: Schema.optional(Schema.Number),
});
export type GatherActiveThreadsInput = typeof GatherActiveThreadsInput.Type;

export const GatherActiveThreadsResult = Schema.Struct({
  createdCount: Schema.Number,
  skippedCount: Schema.Number,
  taskIds: Schema.Array(TaskId),
});
export type GatherActiveThreadsResult = typeof GatherActiveThreadsResult.Type;

export const WorkspaceStateRpcGroup = RpcGroup.make(
  Rpc.make(WORKSPACE_STATE_RPC_METHODS.getTriageMemory, {
    payload: Schema.Struct({}),
    success: TriageMemorySnapshot,
    error: TaskError,
  }),
  Rpc.make(WORKSPACE_STATE_RPC_METHODS.saveTriageMemory, {
    payload: SaveTriageMemoryInput,
    success: TriageMemorySnapshot,
    error: TaskError,
  }),
  Rpc.make(WORKSPACE_STATE_RPC_METHODS.listPersonTodos, {
    payload: Schema.Struct({ includeCompleted: Schema.optional(Schema.Boolean) }),
    success: Schema.Array(PersonTodoRecord),
    error: TaskError,
  }),
  Rpc.make(WORKSPACE_STATE_RPC_METHODS.upsertPersonTodo, {
    payload: UpsertPersonTodoInput,
    success: PersonTodoRecord,
    error: TaskError,
  }),
  Rpc.make(WORKSPACE_STATE_RPC_METHODS.deletePersonTodo, {
    payload: DeletePersonTodoInput,
    error: TaskError,
  }),
  Rpc.make(WORKSPACE_STATE_RPC_METHODS.importLocalTodos, {
    payload: ImportLocalTodosInput,
    success: ImportLocalTodosResult,
    error: TaskError,
  }),
  Rpc.make(WORKSPACE_STATE_RPC_METHODS.gatherActiveThreads, {
    payload: GatherActiveThreadsInput,
    success: GatherActiveThreadsResult,
    error: TaskError,
  }),
);
