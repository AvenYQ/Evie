import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

export type ReadOnlyThreadResolver = (threadId: ThreadId) => Effect.Effect<boolean>;

const readOnlyThreadIds = new Set<ThreadId>();
const resolvers = new Set<ReadOnlyThreadResolver>();

/** Marks a thread as strictly read-only in memory for the current server process. */
export const markReadOnlyThread = (threadId: ThreadId): Effect.Effect<void> =>
  Effect.sync(() => {
    readOnlyThreadIds.add(threadId);
  });

/** Clears the in-memory read-only mark for a thread. */
export const unmarkReadOnlyThread = (threadId: ThreadId): Effect.Effect<void> =>
  Effect.sync(() => {
    readOnlyThreadIds.delete(threadId);
  });

/**
 * Registers a persistent resolver (e.g. backed by the task-agent store) for the
 * lifetime of the calling scope so read-only enforcement survives server restarts.
 */
export const registerReadOnlyThreadResolver = (resolver: ReadOnlyThreadResolver) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      resolvers.add(resolver);
    }),
    () =>
      Effect.sync(() => {
        resolvers.delete(resolver);
      }),
  );

/** Returns true when `threadId` is marked read-only or any registered resolver reports it read-only. */
export const isReadOnlyThread = Effect.fn("ReadOnlyThreads.isReadOnlyThread")(function* (
  threadId: ThreadId,
) {
  if (readOnlyThreadIds.has(threadId)) return true;
  for (const resolver of resolvers) {
    // Fail closed: a resolver that cannot answer keeps the thread read-only.
    if (yield* resolver(threadId).pipe(Effect.orElseSucceed(() => true))) {
      return true;
    }
  }
  return false;
});
