import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadManagementService } from "../../../../apps/server/src/extensionApi.ts";
import { makeBotWorkspaceHarness } from "../bots/BotWorkspaceService.testkit.ts";
import {
  EvieWorkspaceStateService,
  EvieWorkspaceStateServiceLive,
} from "./EvieWorkspaceStateService.ts";

function makeWorkspaceLayer() {
  const projectId = ProjectId.make("proj-ws-1");
  const harness = makeBotWorkspaceHarness({
    mode: "project-store",
    seedProjects: [{ id: projectId, title: "Evie Repo", workspaceRoot: "/tmp/evie-ws-test" }],
  });

  const threadsLayer = Layer.succeed(ThreadManagementService, {
    listProjectThreads: () =>
      Effect.succeed([
        {
          id: ThreadId.make("thread-active-1"),
          projectId,
          title: "Refactor Bot Rooms",
        },
        {
          id: ThreadId.make("thread-active-2"),
          projectId,
          title: "Add Kanban Board",
        },
        {
          id: ThreadId.make("room-turn-hidden-1"),
          projectId,
          title: "文档交付组 · 首席幕僚",
        },
      ]),
  } as never);

  const layer = EvieWorkspaceStateServiceLive.pipe(
    Layer.provideMerge(Layer.mergeAll(harness.toolLayer, threadsLayer)),
  );
  return { projectId, layer };
}

it.effect(
  "persists Triage memory, Person Todos with verified quotes, idempotent local import, and thread gather",
  () =>
    Effect.gen(function* () {
      const { projectId, layer } = makeWorkspaceLayer();
      yield* Effect.gen(function* () {
        const ws = yield* EvieWorkspaceStateService;

        const initialTriage = yield* ws.getTriageMemory;
        expect(initialTriage.stateJson).toBe("{}");

        const savedTriage = yield* ws.saveTriageMemory({
          stateJson: JSON.stringify({ handled: { "thread-1": "2026-12-25T00:00:00.000Z" } }),
        });
        expect(savedTriage.updatedAt).not.toBeNull();
        expect((yield* ws.getTriageMemory).stateJson).toContain("thread-1");

        const todo = yield* ws.upsertPersonTodo({
          title: TrimmedNonEmptyString.make("Sign release build"),
          note: "Verify certificate",
          projectId,
          linkedThreadId: ThreadId.make("thread-active-1"),
          sourceQuote: "we must sign release build before shipping",
          sourceMessageId: "msg-42",
        });
        expect(todo.completed).toBe(false);
        expect(todo.sourceQuote).toBe("we must sign release build before shipping");
        expect(todo.sourceMessageId).toBe("msg-42");

        const toggled = yield* ws.upsertPersonTodo({
          id: todo.id,
          title: todo.title,
          completed: true,
        });
        expect(toggled.completed).toBe(true);

        const imported1 = yield* ws.importLocalTodos({
          items: [
            {
              legacyId: "local-1",
              title: TrimmedNonEmptyString.make("Migrated local todo"),
              note: "From browser storage",
              completed: false,
              projectId,
            },
          ],
        });
        expect(imported1).toEqual({ importedCount: 1, skippedCount: 0 });

        const imported2 = yield* ws.importLocalTodos({
          items: [
            {
              legacyId: "local-1",
              title: TrimmedNonEmptyString.make("Migrated local todo"),
              note: "From browser storage",
              completed: false,
              projectId,
            },
          ],
        });
        expect(imported2).toEqual({ importedCount: 0, skippedCount: 1 });

        const gathered1 = yield* ws.gatherActiveThreads({ projectId });
        // thread-active-1 is already linked to `todo`, so only thread-active-2 is created!
        expect(gathered1.createdCount).toBe(1);
        expect(gathered1.skippedCount).toBe(1);

        const gathered2 = yield* ws.gatherActiveThreads({ projectId });
        expect(gathered2.createdCount).toBe(0);
        expect(gathered2.skippedCount).toBe(2);

        yield* ws.deletePersonTodo(todo.id);
        const remaining = yield* ws.listPersonTodos({ includeCompleted: true });
        expect(remaining.some((item) => item.id === todo.id)).toBe(false);
      }).pipe(Effect.provide(layer));
    }),
);
