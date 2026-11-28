import { ThreadId } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { isReadOnlyThread, registerReadOnlyThreadResolver } from "./ReadOnlyThreads.ts";

it.effect("a read-only resolver that cannot answer keeps the thread read-only", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:read-only-resolver-fails");
    assert.isFalse(yield* isReadOnlyThread(threadId));
    yield* registerReadOnlyThreadResolver(
      () => Effect.fail("store unavailable") as unknown as Effect.Effect<boolean>,
    );
    assert.isTrue(yield* isReadOnlyThread(threadId));
  }).pipe(Effect.scoped),
);
