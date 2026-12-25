import { ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { TaskAgentId } from "./agents.ts";
import { PromptAppField, PromptAppScope } from "./promptApps.ts";
import { TaskError } from "./tasks.ts";

export const CRYSTALLIZE_RPC_NAMESPACE = "evie.crystallize.v1" as const;

export const CRYSTALLIZE_RPC_METHODS = {
  validate: `${CRYSTALLIZE_RPC_NAMESPACE}.validate`,
  commit: `${CRYSTALLIZE_RPC_NAMESPACE}.commit`,
} as const;

export const CrystallizeTargetKind = Schema.Literals([
  "bot_memory",
  "skill",
  "automation",
  "prompt_app",
]);
export type CrystallizeTargetKind = typeof CrystallizeTargetKind.Type;

export const CrystallizeSourceRef = Schema.Struct({
  threadId: Schema.optional(Schema.NullOr(ThreadId)),
  messageId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  quote: TrimmedNonEmptyString,
});
export type CrystallizeSourceRef = typeof CrystallizeSourceRef.Type;

export const CrystallizePayload = Schema.Struct({
  kind: CrystallizeTargetKind,
  title: TrimmedNonEmptyString,
  summary: Schema.String,
  body: Schema.String,
  reason: Schema.String,
  sources: Schema.Array(CrystallizeSourceRef),
  // Target-specific fields
  botId: Schema.optional(Schema.NullOr(TaskAgentId)),
  memoryId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  skillSlug: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  promptAppScope: Schema.optional(PromptAppScope),
  promptAppFields: Schema.optional(Schema.Array(PromptAppField)),
});
export type CrystallizePayload = typeof CrystallizePayload.Type;

export const CrystallizeCheckIssue = Schema.Struct({
  field: Schema.String,
  code: Schema.Literals(["missing_field", "missing_source", "unverified_quote", "conflict"]),
  message: Schema.String,
});
export type CrystallizeCheckIssue = typeof CrystallizeCheckIssue.Type;

export const CrystallizeCheckResult = Schema.Struct({
  ok: Schema.Boolean,
  issues: Schema.Array(CrystallizeCheckIssue),
  verifiedSourceCount: Schema.Number,
});
export type CrystallizeCheckResult = typeof CrystallizeCheckResult.Type;

export const CrystallizeCommitResult = Schema.Struct({
  kind: CrystallizeTargetKind,
  targetId: Schema.String,
  targetPath: Schema.optional(Schema.NullOr(Schema.String)),
  summary: Schema.String,
});
export type CrystallizeCommitResult = typeof CrystallizeCommitResult.Type;

export const CrystallizeRpcGroup = RpcGroup.make(
  Rpc.make(CRYSTALLIZE_RPC_METHODS.validate, {
    payload: CrystallizePayload,
    success: CrystallizeCheckResult,
    error: TaskError,
  }),
  Rpc.make(CRYSTALLIZE_RPC_METHODS.commit, {
    payload: CrystallizePayload,
    success: CrystallizeCommitResult,
    error: TaskError,
  }),
);
