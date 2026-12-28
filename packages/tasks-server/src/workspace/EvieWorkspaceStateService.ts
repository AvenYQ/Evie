import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  PERSON_DONE_STATUS,
  PERSON_OPEN_STATUS,
  TaskError,
  TaskId,
  TaskTag,
  WORKSPACE_STATE_RPC_METHODS as M,
  WORKSPACE_STATE_RPC_NAMESPACE,
  WorkspaceStateRpcGroup,
  type GatherActiveThreadsInput,
  type GatherActiveThreadsResult,
  type ImportLocalTodosInput,
  type ImportLocalTodosResult,
  type PersonTodoRecord,
  type SaveTriageMemoryInput,
  type TriageMemorySnapshot,
  type UpsertPersonTodoInput,
} from "@t3tools/tasks-contracts/v1";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import {
  defineNamespacedRpcContribution,
  ProjectStoreV2,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import { isRoomTurnThreadId } from "../bots/rooms/BotPerspective.ts";

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

const asError = (cause: unknown) =>
  cause instanceof TaskError
    ? cause
    : new TaskError({ message: "Evie couldn't read or save workspace state.", cause });

export interface EvieWorkspaceStateServiceShape {
  readonly getTriageMemory: Effect.Effect<TriageMemorySnapshot, TaskError>;
  readonly saveTriageMemory: (
    input: SaveTriageMemoryInput,
  ) => Effect.Effect<TriageMemorySnapshot, TaskError>;
  readonly listPersonTodos: (input?: {
    readonly includeCompleted?: boolean | undefined;
  }) => Effect.Effect<ReadonlyArray<PersonTodoRecord>, TaskError>;
  readonly upsertPersonTodo: (
    input: UpsertPersonTodoInput,
  ) => Effect.Effect<PersonTodoRecord, TaskError>;
  readonly deletePersonTodo: (id: TaskId) => Effect.Effect<void, TaskError>;
  readonly importLocalTodos: (
    input: ImportLocalTodosInput,
  ) => Effect.Effect<ImportLocalTodosResult, TaskError>;
  readonly gatherActiveThreads: (
    input: GatherActiveThreadsInput,
  ) => Effect.Effect<GatherActiveThreadsResult, TaskError>;
}

export class EvieWorkspaceStateService extends Context.Service<
  EvieWorkspaceStateService,
  EvieWorkspaceStateServiceShape
>()("evie/EvieWorkspaceStateService") {}

interface QuoteRow {
  readonly taskId: string;
  readonly quote: string;
  readonly sourceMessageId: string;
  readonly sourceThreadId: string;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repository = yield* TaskRepository;
  const projects = yield* ProjectStoreV2;
  const threads = yield* ThreadManagementService;
  const crypto = yield* SecureRandom.SecureRandom;

  const resolveFallbackProjectId = Effect.fn("EvieWorkspaceState.resolveFallbackProjectId")(
    function* (preferred?: ProjectId | null | undefined) {
      if (preferred) {
        const shell = yield* projects
          .getShell(preferred)
          .pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isSome(shell)) return preferred;
      }
      const shells = yield* projects.listShells().pipe(Effect.orElseSucceed(() => []));
      const first = shells.find((s) => s.archivedAt === null) ?? shells[0];
      if (first) return first.id;
      return yield* new TaskError({
        message: "Create or open a project before saving a Todo.",
        code: "workspace_no_project",
      });
    },
  );

  const loadQuoteMap = Effect.fn("EvieWorkspaceState.loadQuoteMap")(function* () {
    const rows = yield* sql<QuoteRow>`
      SELECT task_id AS "taskId", quote, source_message_id AS "sourceMessageId",
             source_thread_id AS "sourceThreadId"
      FROM evie_todo_quotes
    `;
    return new Map(rows.map((row) => [row.taskId, row]));
  });

  const getTriageMemory: EvieWorkspaceStateServiceShape["getTriageMemory"] = Effect.gen(
    function* () {
      const rows = yield* sql<{ readonly stateJson: string; readonly updatedAt: string }>`
        SELECT state_json AS "stateJson", updated_at AS "updatedAt"
        FROM evie_triage_memory WHERE id = 1 LIMIT 1
      `;
      const row = rows[0];
      return {
        stateJson: row?.stateJson ?? "{}",
        updatedAt: (row?.updatedAt ?? null) as TriageMemorySnapshot["updatedAt"],
      } satisfies TriageMemorySnapshot;
    },
  ).pipe(Effect.withSpan("EvieWorkspaceState.getTriageMemory"), Effect.mapError(asError));

  const saveTriageMemory: EvieWorkspaceStateServiceShape["saveTriageMemory"] = Effect.fn(
    "EvieWorkspaceState.saveTriageMemory",
  )(function* (input) {
    if (input.stateJson.length > 512_000) {
      return yield* new TaskError({ message: "Triage memory payload is too large." });
    }
    yield* Effect.try({
      try: () => JSON.parse(input.stateJson),
      catch: () => new TaskError({ message: "Triage memory must be valid JSON." }),
    });
    const at = yield* nowIso;
    yield* sql`
      INSERT INTO evie_triage_memory (id, state_json, updated_at)
      VALUES (1, ${input.stateJson}, ${at})
      ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at
    `;
    return {
      stateJson: input.stateJson,
      updatedAt: at,
    } satisfies TriageMemorySnapshot;
  }, Effect.mapError(asError));

  const listPersonTodos: EvieWorkspaceStateServiceShape["listPersonTodos"] = Effect.fn(
    "EvieWorkspaceState.listPersonTodos",
  )(function* (input) {
    const found = yield* repository.search({
      audience: "person",
      limit: 500,
    });
    const quotes = yield* loadQuoteMap();
    const includeCompleted = input?.includeCompleted !== false;
    const out: PersonTodoRecord[] = [];
    for (const task of found) {
      const completed = task.status === PERSON_DONE_STATUS;
      if (!includeCompleted && completed) continue;
      const quoteRow = quotes.get(task.id);
      out.push({
        id: task.id,
        projectId: task.projectId,
        title: task.title,
        note: task.description,
        completed,
        linkedThreadId: task.sourceThreadId,
        sourceQuote: quoteRow?.quote ?? null,
        sourceMessageId: quoteRow?.sourceMessageId ?? null,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        completedAt: completed ? task.updatedAt : null,
      });
    }
    return out;
  }, Effect.mapError(asError));

  const upsertPersonTodo: EvieWorkspaceStateServiceShape["upsertPersonTodo"] = Effect.fn(
    "EvieWorkspaceState.upsertPersonTodo",
  )(function* (input) {
    const at = yield* nowIso;
    const existingOpt = input.id ? yield* repository.getById({ id: input.id }) : Option.none();
    const existing = Option.getOrUndefined(existingOpt);
    const projectId = yield* resolveFallbackProjectId(
      input.projectId ?? existing?.projectId ?? null,
    );
    const id = input.id ?? TaskId.make(`todo-${yield* crypto.uuidV4()}`);
    const completed =
      input.completed ?? (existing ? existing.status === PERSON_DONE_STATUS : false);
    const status = completed ? PERSON_DONE_STATUS : PERSON_OPEN_STATUS;
    const linkedThreadId =
      input.linkedThreadId !== undefined
        ? input.linkedThreadId
        : (existing?.sourceThreadId ?? null);

    const saved = yield* repository.upsert({
      id,
      projectId,
      title: input.title,
      description: input.note ?? existing?.description ?? "",
      output: existing?.output ?? null,
      status,
      priority: existing?.priority ?? null,
      createdBy: existing?.createdBy ?? "user",
      assigneeAgentRunId: null,
      sourceThreadId: linkedThreadId,
      sourceRunId: existing?.sourceRunId ?? null,
      rootThreadId: existing?.rootThreadId ?? linkedThreadId,
      parentTaskId: existing?.parentTaskId ?? null,
      parentRunId: existing?.parentRunId ?? null,
      metadata: existing?.metadata ?? null,
      tags: existing?.tags ?? [TaskTag.make("evie:todo")],
      audience: "person",
      kind: "task",
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
      actor: { type: "person" },
    });

    const sourceQuote = input.sourceQuote?.trim() || null;
    const sourceMessageId = input.sourceMessageId?.trim() || null;
    if (sourceQuote && sourceMessageId && linkedThreadId) {
      yield* sql`
        INSERT INTO evie_todo_quotes (task_id, quote, source_message_id, source_thread_id, created_at)
        VALUES (${saved.id}, ${sourceQuote}, ${sourceMessageId}, ${linkedThreadId}, ${at})
        ON CONFLICT(task_id) DO UPDATE SET
          quote = excluded.quote,
          source_message_id = excluded.source_message_id,
          source_thread_id = excluded.source_thread_id
      `;
    }

    const quotes = yield* loadQuoteMap();
    const quoteRow = quotes.get(saved.id);
    const isDone = saved.status === PERSON_DONE_STATUS;
    return {
      id: saved.id,
      projectId: saved.projectId,
      title: saved.title,
      note: saved.description,
      completed: isDone,
      linkedThreadId: saved.sourceThreadId,
      sourceQuote: quoteRow?.quote ?? null,
      sourceMessageId: quoteRow?.sourceMessageId ?? null,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
      completedAt: isDone ? saved.updatedAt : null,
    } satisfies PersonTodoRecord;
  }, Effect.mapError(asError));

  const deletePersonTodo: EvieWorkspaceStateServiceShape["deletePersonTodo"] = Effect.fn(
    "EvieWorkspaceState.deletePersonTodo",
  )(function* (id) {
    yield* sql`DELETE FROM evie_todo_quotes WHERE task_id = ${id}`;
    yield* repository.deleteTask({ id });
  }, Effect.mapError(asError));

  const importLocalTodos: EvieWorkspaceStateServiceShape["importLocalTodos"] = Effect.fn(
    "EvieWorkspaceState.importLocalTodos",
  )(function* (input) {
    if (input.items.length === 0) {
      return { importedCount: 0, skippedCount: 0 } satisfies ImportLocalTodosResult;
    }
    const existing = yield* repository.listAllTasks();
    const importedTags = new Set<string>();
    for (const task of existing) {
      for (const tag of task.tags) {
        if (tag.startsWith("legacy-todo:")) importedTags.add(tag);
      }
    }

    let importedCount = 0;
    let skippedCount = 0;
    const at = yield* nowIso;

    for (const item of input.items) {
      const legacyTag = TaskTag.make(`legacy-todo:${item.legacyId}`);
      if (importedTags.has(legacyTag)) {
        skippedCount += 1;
        continue;
      }
      const projectId = yield* resolveFallbackProjectId(item.projectId ?? null).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      if (!projectId) {
        skippedCount += 1;
        continue;
      }
      const id = TaskId.make(`todo-${yield* crypto.uuidV4()}`);
      yield* repository.upsert({
        id,
        projectId,
        title: item.title,
        description: item.note,
        output: null,
        status: item.completed ? PERSON_DONE_STATUS : PERSON_OPEN_STATUS,
        priority: null,
        createdBy: "user",
        assigneeAgentRunId: null,
        sourceThreadId: item.linkedThreadId ?? null,
        sourceRunId: null,
        rootThreadId: item.linkedThreadId ?? null,
        parentTaskId: null,
        parentRunId: null,
        metadata: { importedFromLocalStorage: true, legacyId: item.legacyId },
        tags: [TaskTag.make("evie:todo"), legacyTag],
        audience: "person",
        kind: "task",
        createdAt: item.createdAt ?? at,
        updatedAt: at,
        actor: { type: "person" },
      });
      importedTags.add(legacyTag);
      importedCount += 1;
    }
    return { importedCount, skippedCount } satisfies ImportLocalTodosResult;
  }, Effect.mapError(asError));

  const gatherActiveThreads: EvieWorkspaceStateServiceShape["gatherActiveThreads"] = Effect.fn(
    "EvieWorkspaceState.gatherActiveThreads",
  )(function* (input) {
    const activeThreads = yield* threads
      .listProjectThreads({
        ...(input.projectId ? { projectId: input.projectId } : {}),
        includeSubagents: false,
        archived: false,
      })
      .pipe(Effect.orElseSucceed(() => []));

    const existingTasks = yield* repository.search({
      limit: 500,
    });
    const trackedThreadIds = new Set<string>();
    for (const task of existingTasks) {
      if (task.sourceThreadId) trackedThreadIds.add(task.sourceThreadId);
    }

    const limit = Math.max(1, Math.min(input.limit ?? 25, 100));
    const at = yield* nowIso;
    const taskIds: TaskId[] = [];
    let skippedCount = 0;

    for (const entry of activeThreads) {
      if (taskIds.length >= limit) break;
      const threadId = entry.id;
      if (isRoomTurnThreadId(threadId)) {
        continue;
      }
      const shell =
        typeof threads.getThreadShell === "function"
          ? yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null))
          : null;
      if (shell?.sidebarHidden === true) {
        continue;
      }
      if (trackedThreadIds.has(threadId)) {
        skippedCount += 1;
        continue;
      }
      const title = entry.title.trim() || `Thread ${threadId.slice(0, 8)}`;
      const id = TaskId.make(`gather-${yield* crypto.uuidV4()}`);
      yield* repository.upsert({
        id,
        projectId: entry.projectId,
        title: title as PersonTodoRecord["title"],
        description: `Gathered active thread (${threadId})`,
        output: null,
        status: PERSON_OPEN_STATUS,
        priority: null,
        createdBy: "user",
        assigneeAgentRunId: null,
        sourceThreadId: threadId,
        sourceRunId: null,
        rootThreadId: threadId,
        parentTaskId: null,
        parentRunId: null,
        metadata: { gathered: true },
        tags: [TaskTag.make("evie:gathered")],
        audience: "person",
        kind: "task",
        createdAt: at,
        updatedAt: at,
        actor: { type: "person" },
      });
      trackedThreadIds.add(threadId);
      taskIds.push(id);
    }

    return {
      createdCount: taskIds.length,
      skippedCount,
      taskIds,
    } satisfies GatherActiveThreadsResult;
  }, Effect.mapError(asError));

  return {
    getTriageMemory,
    saveTriageMemory,
    listPersonTodos,
    upsertPersonTodo,
    deletePersonTodo,
    importLocalTodos,
    gatherActiveThreads,
  } satisfies EvieWorkspaceStateServiceShape;
});

export const EvieWorkspaceStateServiceLive = Layer.effect(EvieWorkspaceStateService, make);

export const WORKSPACE_STATE_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "evie-workspace-state-rpc-v1",
  ownerId: "evie.tasks",
  version: 1,
  namespace: WORKSPACE_STATE_RPC_NAMESPACE,
  group: WorkspaceStateRpcGroup,
  requiredScopes: {
    [M.getTriageMemory]: AuthOrchestrationReadScope,
    [M.saveTriageMemory]: AuthOrchestrationOperateScope,
    [M.listPersonTodos]: AuthOrchestrationReadScope,
    [M.upsertPersonTodo]: AuthOrchestrationOperateScope,
    [M.deletePersonTodo]: AuthOrchestrationOperateScope,
    [M.importLocalTodos]: AuthOrchestrationOperateScope,
    [M.gatherActiveThreads]: AuthOrchestrationOperateScope,
  },
  handlers: () =>
    WorkspaceStateRpcGroup.toLayer(
      WorkspaceStateRpcGroup.of({
        [M.getTriageMemory]: () =>
          Effect.flatMap(EvieWorkspaceStateService, (s) => s.getTriageMemory),
        [M.saveTriageMemory]: (input) =>
          Effect.flatMap(EvieWorkspaceStateService, (s) => s.saveTriageMemory(input)),
        [M.listPersonTodos]: (input) =>
          Effect.flatMap(EvieWorkspaceStateService, (s) => s.listPersonTodos(input)),
        [M.upsertPersonTodo]: (input) =>
          Effect.flatMap(EvieWorkspaceStateService, (s) => s.upsertPersonTodo(input)),
        [M.deletePersonTodo]: (input) =>
          Effect.flatMap(EvieWorkspaceStateService, (s) => s.deletePersonTodo(input.id)),
        [M.importLocalTodos]: (input) =>
          Effect.flatMap(EvieWorkspaceStateService, (s) => s.importLocalTodos(input)),
        [M.gatherActiveThreads]: (input) =>
          Effect.flatMap(EvieWorkspaceStateService, (s) => s.gatherActiveThreads(input)),
      }),
    ),
});
