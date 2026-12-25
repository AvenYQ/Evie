// Adapted from Up.computer (MIT).
import type { MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Actor } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export interface TurnContextInput {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly messageId: MessageId;
  readonly text: string;
  /** Who wrote the message; agents posting into a thread are not the person. */
  readonly createdBy: OrchestrationV2Actor;
  readonly interactionMode?: ProviderInteractionMode;
  /** Reserved for hosts that track delivery in a native session. */
  readonly deliveredMarker?: string;
}
/** Text the agent gets before the person's own words, such as the chat's own context. */
export interface TurnContext {
  readonly text: string;
  readonly marker?: string;
  readonly update?: string;
  /** A recoverable context failure to show in the thread while the turn proceeds. */
  readonly notice?: {
    readonly code: string;
    readonly title: string;
    readonly message: string;
    readonly detail?: string;
  };
}
/**
 * Supplies that text, or refuses the turn. Core sends it with the message as inline
 * context. Evie always delivers the full text.
 */
type Resolver = (input: TurnContextInput) => Effect.Effect<TurnContext, Error>;
let resolver: Resolver | undefined;

export const registerTurnContextResolver = (value: Resolver) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      resolver = value;
    }),
    () =>
      Effect.sync(() => {
        if (resolver === value) resolver = undefined;
      }),
  );

/**
 * A resolver fails with this when sending the message again cannot help, so the turn stops at
 * once and the thread shows `title` and `message` instead of retrying.
 */
export class TurnContextRefusal extends Schema.TaggedError<TurnContextRefusal>()(
  "TurnContextRefusal",
  {
    code: Schema.String,
    title: Schema.String,
    message: Schema.String,
    detail: Schema.optional(Schema.String),
  },
) {}

const isTurnContextRefusal = Schema.is(TurnContextRefusal);

export class TurnContextError extends Schema.TaggedError<TurnContextError>()("TurnContextError", {
  message: Schema.String,
  refusal: Schema.optional(TurnContextRefusal),
  cause: Schema.optional(Schema.Defect()),
}) {}

// Unlike optional tool hints, a failed context/access read must stop the turn.
export const turnContextFor = (
  input: TurnContextInput,
): Effect.Effect<TurnContext, TurnContextError> =>
  resolver === undefined
    ? Effect.succeed({ text: "" })
    : resolver(input).pipe(
        Effect.mapError(
          (cause) =>
            new TurnContextError({
              message: cause.message,
              ...(isTurnContextRefusal(cause) ? { refusal: cause } : {}),
              cause,
            }),
        ),
      );
