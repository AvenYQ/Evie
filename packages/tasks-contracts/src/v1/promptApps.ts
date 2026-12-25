import { ProjectId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { TaskAgentId } from "./agents.ts";
import { TaskError } from "./tasks.ts";

export const PROMPT_APPS_RPC_NAMESPACE = "evie.prompt-apps.v1" as const;

export const PROMPT_APPS_RPC_METHODS = {
  list: `${PROMPT_APPS_RPC_NAMESPACE}.list`,
  get: `${PROMPT_APPS_RPC_NAMESPACE}.get`,
  save: `${PROMPT_APPS_RPC_NAMESPACE}.save`,
  remove: `${PROMPT_APPS_RPC_NAMESPACE}.remove`,
  render: `${PROMPT_APPS_RPC_NAMESPACE}.render`,
} as const;

export const PromptAppScope = Schema.Literals(["global", "project"]);
export type PromptAppScope = typeof PromptAppScope.Type;

export const PromptAppRunMode = Schema.Literals(["draft", "bot", "automation"]);
export type PromptAppRunMode = typeof PromptAppRunMode.Type;

export const PromptAppFieldType = Schema.Literals(["text", "textarea", "select", "number", "file"]);
export type PromptAppFieldType = typeof PromptAppFieldType.Type;

export const PromptAppField = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z_][a-zA-Z0-9_-]{0,47}$/)),
  label: TrimmedNonEmptyString,
  type: PromptAppFieldType,
  required: Schema.optional(Schema.Boolean),
  defaultValue: Schema.optional(Schema.String),
  placeholder: Schema.optional(Schema.String),
  options: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type PromptAppField = typeof PromptAppField.Type;

export const PromptApp = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  icon: Schema.optional(Schema.String),
  scope: PromptAppScope,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  filePath: TrimmedNonEmptyString,
  mode: PromptAppRunMode,
  botId: Schema.optional(Schema.NullOr(TaskAgentId)),
  fields: Schema.Array(PromptAppField),
  template: Schema.String,
  updatedAt: Schema.String,
});
export type PromptApp = typeof PromptApp.Type;

export const PromptAppListInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
});
export type PromptAppListInput = typeof PromptAppListInput.Type;

export const PromptAppGetInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  scope: PromptAppScope,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
});
export type PromptAppGetInput = typeof PromptAppGetInput.Type;

export const PromptAppSaveInput = Schema.Struct({
  id: Schema.optional(TrimmedNonEmptyString),
  name: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  icon: Schema.optional(Schema.String),
  scope: PromptAppScope,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  mode: Schema.optional(PromptAppRunMode),
  botId: Schema.optional(Schema.NullOr(TaskAgentId)),
  fields: Schema.Array(PromptAppField),
  template: TrimmedNonEmptyString,
});
export type PromptAppSaveInput = typeof PromptAppSaveInput.Type;

export const PromptAppRemoveInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  scope: PromptAppScope,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
});
export type PromptAppRemoveInput = typeof PromptAppRemoveInput.Type;

export const PromptAppRenderInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  scope: PromptAppScope,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  values: Schema.Record(Schema.String, Schema.String),
});
export type PromptAppRenderInput = typeof PromptAppRenderInput.Type;

export const PromptAppRenderResult = Schema.Struct({
  rendered: Schema.String,
  missingRequired: Schema.Array(Schema.String),
  mode: PromptAppRunMode,
  botId: Schema.NullOr(TaskAgentId),
});
export type PromptAppRenderResult = typeof PromptAppRenderResult.Type;

export const PromptAppsRpcGroup = RpcGroup.make(
  Rpc.make(PROMPT_APPS_RPC_METHODS.list, {
    payload: PromptAppListInput,
    success: Schema.Array(PromptApp),
    error: TaskError,
  }),
  Rpc.make(PROMPT_APPS_RPC_METHODS.get, {
    payload: PromptAppGetInput,
    success: Schema.NullOr(PromptApp),
    error: TaskError,
  }),
  Rpc.make(PROMPT_APPS_RPC_METHODS.save, {
    payload: PromptAppSaveInput,
    success: PromptApp,
    error: TaskError,
  }),
  Rpc.make(PROMPT_APPS_RPC_METHODS.remove, {
    payload: PromptAppRemoveInput,
    error: TaskError,
  }),
  Rpc.make(PROMPT_APPS_RPC_METHODS.render, {
    payload: PromptAppRenderInput,
    success: PromptAppRenderResult,
    error: TaskError,
  }),
);
