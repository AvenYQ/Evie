import { ProjectId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { BotRoomId, PromptAppField, TaskAgentId, TaskError } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import {
  McpInvocationContext,
  McpToolAccess,
  resultToolkitRegistration,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { BotRoomService } from "../bots/rooms/BotRoomService.ts";
import { PromptAppService } from "../promptApps/PromptAppService.ts";
import { EvieWorkspaceStateService } from "./EvieWorkspaceStateService.ts";

const shortText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

export const EvieWorkspaceToolkit = Toolkit.make(
  Tool.make("task_gather_threads", {
    description:
      "Gather active non-archived threads into untracked Tasks so they appear on the Kanban board. Skips threads already linked to an existing Task.",
    parameters: Schema.Struct({
      projectId: Schema.optional(shortText),
      limit: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("prompt_app_list", {
    description:
      "List file-based Evie Prompt Apps from ~/.evie/prompt-apps and the optional project's .evie/prompt-apps directory.",
    parameters: Schema.Struct({
      projectId: Schema.optional(shortText),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("prompt_app_render", {
    description:
      "Render a Prompt App template by filling its {{variable}} slots with user-provided values.",
    parameters: Schema.Struct({
      id: shortText,
      scope: Schema.Literals(["global", "project"]),
      projectId: Schema.optional(shortText),
      values: Schema.Array(
        Schema.Struct({
          key: shortText,
          value: Schema.String.check(Schema.isMaxLength(20000)),
        }),
      ),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("prompt_app_save", {
    description:
      "Save a reusable Evie Prompt App template (~/.evie/prompt-apps/*.md or project .evie/prompt-apps/*.md). When a user runs a repeatable prompt, review checklist, or multi-step workflow that would make a great template, proactively remind them they can turn it into a Prompt App (reachable anytime via Cmd+K) and call this tool once they confirm.",
    parameters: Schema.Struct({
      id: Schema.optional(shortText),
      name: shortText,
      description: Schema.optional(Schema.String.check(Schema.isMaxLength(600))),
      scope: Schema.Literals(["global", "project"]),
      projectId: Schema.optional(shortText),
      mode: Schema.optional(Schema.Literals(["draft", "bot", "automation"])),
      botId: Schema.optional(shortText),
      fields: Schema.optional(Schema.Array(PromptAppField)),
      template: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20000)),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("bot_room_list", {
    description:
      "List Evie Multi-Bot Group Chat Rooms with their members, context references, budget status, and latest preview.",
    parameters: Schema.Struct({
      limit: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("bot_room_read", {
    description:
      "Read recent messages, pinned decisions, and pending proposals in an Evie Multi-Bot Room.",
    parameters: Schema.Struct({
      roomId: shortText,
      limit: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("bot_room_send", {
    description:
      "Post a message into an Evie Multi-Bot Room (routes to the Lead Bot by default, or to explicitly @mentioned members).",
    parameters: Schema.Struct({
      roomId: shortText,
      text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8000)),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("bot_room_dispatch", {
    description:
      "Dispatch a concrete work item directly to a member Bot inside an Evie Multi-Bot Room (idempotent, globally serialized per Bot with automatic FIFO queuing).",
    parameters: Schema.Struct({
      roomId: shortText,
      targetBotId: shortText,
      title: shortText,
      brief: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20000)),
      kind: Schema.optional(Schema.Literals(["write", "research"])),
      followUpOf: Schema.optional(Schema.NullOr(shortText)),
      bypassApproval: Schema.optional(Schema.Boolean),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
);

const toResult = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.match({
      onFailure: (cause) =>
        new McpSchema.CallToolResult({
          isError: true,
          content: [
            {
              type: "text",
              text:
                cause instanceof TaskError
                  ? cause.message
                  : `Evie workspace tool failed.${cause instanceof Error ? `\nDetails: ${cause.message}` : ""}`,
            },
          ],
        }),
      onSuccess: (value) =>
        new McpSchema.CallToolResult({
          content: [{ type: "text", text: JSON.stringify(value) }],
        }),
    }),
  );

const handlers = McpToolAccess.toLayer(
  EvieWorkspaceToolkit,
  Effect.gen(function* () {
    const workspace = yield* EvieWorkspaceStateService;
    const promptApps = yield* PromptAppService;
    const botRooms = yield* BotRoomService;
    return {
      task_gather_threads: McpToolAccess.writes((input) =>
        toResult(
          workspace.gatherActiveThreads({
            ...(input.projectId ? { projectId: ProjectId.make(input.projectId) } : {}),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          }),
        ),
      ),
      prompt_app_list: McpToolAccess.reads((input) =>
        toResult(
          promptApps.list(input.projectId ? { projectId: ProjectId.make(input.projectId) } : {}),
        ),
      ),
      prompt_app_render: McpToolAccess.reads((input) =>
        toResult(
          promptApps.render({
            id: TrimmedNonEmptyString.make(input.id),
            scope: input.scope,
            ...(input.projectId ? { projectId: ProjectId.make(input.projectId) } : {}),
            values: Object.fromEntries(input.values.map((entry) => [entry.key, entry.value])),
          }),
        ),
      ),
      prompt_app_save: McpToolAccess.writes((input) =>
        toResult(
          promptApps.save({
            ...(input.id ? { id: TrimmedNonEmptyString.make(input.id) } : {}),
            name: TrimmedNonEmptyString.make(input.name),
            ...(input.description !== undefined ? { description: input.description } : {}),
            scope: input.scope,
            ...(input.projectId ? { projectId: ProjectId.make(input.projectId) } : {}),
            ...(input.mode ? { mode: input.mode } : {}),
            ...(input.botId ? { botId: TaskAgentId.make(input.botId) } : {}),
            fields: input.fields ?? [],
            template: TrimmedNonEmptyString.make(input.template),
          }),
        ),
      ),
      bot_room_list: McpToolAccess.reads((input) =>
        toResult(
          botRooms.list.pipe(
            Effect.map((rooms) =>
              input.limit === undefined ? rooms : rooms.slice(0, input.limit),
            ),
          ),
        ),
      ),
      bot_room_read: McpToolAccess.reads((input) =>
        toResult(
          botRooms.get({
            roomId: BotRoomId.make(input.roomId),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          }),
        ),
      ),
      bot_room_send: McpToolAccess.writes((input) =>
        toResult(
          botRooms.sendMessage({
            roomId: BotRoomId.make(input.roomId),
            text: TrimmedNonEmptyString.make(input.text),
          }),
        ),
      ),
      bot_room_dispatch: McpToolAccess.writes((input) =>
        toResult(
          botRooms.dispatch({
            roomId: BotRoomId.make(input.roomId),
            targetBotId: TaskAgentId.make(input.targetBotId),
            title: TrimmedNonEmptyString.make(input.title),
            brief: TrimmedNonEmptyString.make(input.brief),
            ...(input.kind ? { kind: input.kind } : {}),
            ...(input.followUpOf !== undefined
              ? {
                  followUpOf: input.followUpOf
                    ? TrimmedNonEmptyString.make(input.followUpOf)
                    : null,
                }
              : {}),
            ...(input.bypassApproval !== undefined ? { bypassApproval: input.bypassApproval } : {}),
          }),
        ),
      ),
    };
  }),
);

export const EvieWorkspaceMcpToolsLive = resultToolkitRegistration(EvieWorkspaceToolkit, handlers);
