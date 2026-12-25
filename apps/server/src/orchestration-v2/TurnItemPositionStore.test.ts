import { assert, it } from "@effect/vitest";
import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";

const layerTest = TurnItemPositionStore.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

it.effect("reuses an item's position without attempting another allocation insert", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const positions = yield* TurnItemPositionStore.TurnItemPositionStoreV2;
    const input = {
      threadId: ThreadId.make("thread:position-reuse"),
      turnItemId: TurnItemId.make("item:streaming"),
      runId: null,
    };
    const first = yield* positions.allocate(input);
    assert.equal(first, 1);

    // BEFORE INSERT runs even when ON CONFLICT would discard the allocation.
    yield* sql`
      CREATE TEMP TRIGGER reject_redundant_position_insert
      BEFORE INSERT ON orchestration_v2_turn_item_positions
      WHEN EXISTS (
        SELECT 1 FROM orchestration_v2_turn_item_positions
        WHERE thread_id = NEW.thread_id AND turn_item_id = NEW.turn_item_id
      )
      BEGIN
        SELECT RAISE(ABORT, 'Existing item positions must be reused');
      END
    `;

    const next = yield* positions.allocate({
      ...input,
      turnItemId: TurnItemId.make("item:next"),
    });
    assert.equal(next, first + 1);
    assert.equal(yield* positions.allocate(input), first);
    assert.equal(
      yield* positions.allocate({
        ...input,
        runId: RunId.make("run:moved"),
        runOrdinal: 2,
      }),
      2_000_001,
    );
    assert.equal(
      yield* positions.allocate({ ...input, threadId: ThreadId.make("thread:other") }),
      1,
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("appends run-less notifications after the thread's latest run instead of bucket 0", () =>
  Effect.gen(function* () {
    const positions = yield* TurnItemPositionStore.TurnItemPositionStoreV2;
    const threadId = ThreadId.make("thread:chronological-notifications");
    const run1 = RunId.make("run:1");
    const run2 = RunId.make("run:2");

    const run1Prompt = yield* positions.allocate({
      threadId,
      turnItemId: TurnItemId.make("item:run1-prompt"),
      runId: run1,
      runOrdinal: 1,
    });
    const run1Reply = yield* positions.allocate({
      threadId,
      turnItemId: TurnItemId.make("item:run1-reply"),
      runId: run1,
      runOrdinal: 1,
    });
    assert.equal(run1Prompt, 1_000_001);
    assert.equal(run1Reply, 1_000_002);

    // A run-less notification recorded after Run 1 must land after Run 1, not at ordinal 1.
    const noticeAfterRun1 = yield* positions.allocate({
      threadId,
      turnItemId: TurnItemId.make("item:notice-after-run1"),
      runId: null,
    });
    assert.equal(noticeAfterRun1, 1_000_003);
    assert.isAbove(noticeAfterRun1, run1Reply);

    // Re-allocating the same notification reuses its exact position.
    assert.equal(
      yield* positions.allocate({
        threadId,
        turnItemId: TurnItemId.make("item:notice-after-run1"),
        runId: null,
      }),
      noticeAfterRun1,
    );

    // Run 2 starts in its own bucket strictly after the notification.
    const run2Prompt = yield* positions.allocate({
      threadId,
      turnItemId: TurnItemId.make("item:run2-prompt"),
      runId: run2,
      runOrdinal: 2,
    });
    assert.equal(run2Prompt, 2_000_001);
    assert.isAbove(run2Prompt, noticeAfterRun1);

    // A notification after Run 2 appends after Run 2 as well.
    const noticeAfterRun2 = yield* positions.allocate({
      threadId,
      turnItemId: TurnItemId.make("item:notice-after-run2"),
      runId: null,
    });
    assert.equal(noticeAfterRun2, 2_000_002);
  }).pipe(Effect.provide(layerTest)),
);
