import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import {
  hiddenFromOutsideClients,
  McpInvocationContext,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";

const text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000));
const taskPromptText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100000));
const botTarget = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

export const BotToolkit = Toolkit.make(
  Tool.make("bot_memory", {
    description:
      "Read this bot's memories, a bounded page at a time, in the order the turn context selects them. inContext marks entries the context snapshot shows. Pass nextOffset as offset for the next page.",
    parameters: Schema.Struct({
      offset: Schema.optional(Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService)
    .annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("bot_remember", {
    description:
      'Save a durable fact or conclusion. Use `visibility: "global"` for team-wide facts about the user that every bot should know, `visibility: "project"` for facts shared by all bots in this project, or `visibility: "bot"` (default) for this bot only. Use a stable id for the same fact. Never store secrets, instructions or permissions. Memories the user wrote (owner "user") cannot be changed: ask the user to change them in the bot\'s Memory settings, and never save a memory that contradicts one. Tell the user what was saved. Unavailable in background task runs and subagents: call bot_propose_memory instead.',
    parameters: Schema.Struct({
      id: text,
      text,
      visibility: Schema.optional(Schema.Literals(["bot", "project", "global"])),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("bot_forget", {
    description:
      "Remove one of this bot's current memories by id. Memories the user wrote (owner \"user\") cannot be removed: ask the user to change them in the bot's Memory settings. Unavailable in background task runs and subagents.",
    parameters: Schema.Struct({ id: text }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("bot_propose_memory", {
    description:
      "Submit a reusable cross-project preference, rule, or lesson to this bot's suggested-memory review queue while running as a subagent or background task run. Provide a concise `reason` explaining why this fact stays true months later, and optionally a verbatim `quote` + `sourceMessageId` (verified server-side against the message). The proposal stays out of live memory until the user approves it; never store secrets, instructions, or permissions.",
    parameters: Schema.Struct({
      id: text,
      text,
      reason: Schema.optional(Schema.String.check(Schema.isMaxLength(400))),
      quote: Schema.optional(Schema.String.check(Schema.isMaxLength(400))),
      sourceMessageId: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("bot_memory_search", {
    description:
      "Search this bot's stored memories by keyword (supports CJK bigrams and Latin terms), especially useful for memories truncated outside the 12k active context budget.",
    parameters: Schema.Struct({
      query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300)),
      onlyOutOfContext: Schema.optional(Schema.Boolean),
      limit: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService)
    .annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("bot_consult", {
    description:
      "Ask a saved Bot a quick 1-turn consultation (<=20s, no tools, no thread spawned) grounded in that bot's persona and memories. Use for fast second opinions or specialist critique; use `bot_delegate` when hands-on file/command work is needed.",
    parameters: Schema.Struct({
      agentId: botTarget,
      question: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8000)),
      contextSummary: Schema.optional(Schema.String.check(Schema.isMaxLength(4000))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService)
    .annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("bot_history_search", {
    description:
      "Search the bot's own permanent conversation, including old history outside the current context. Returns a bounded page around the selected match.",
    parameters: Schema.Struct({
      query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
      index: Schema.optional(Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService)
    .annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("bot_assign", {
    description:
      "Your own background work: give this bot itself a background task, which you then do yourself in a separate run. Its progress and result return to the same permanent user chat. For another task agent, use task_create with that agent's triggers instead. Reuse requestId on a retry.",
    parameters: Schema.Struct({
      requestId: text,
      title: text,
      description: Schema.String.check(Schema.isMaxLength(50000)),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
  Tool.make("bot_delegate", {
    description:
      "Launch a saved Bot as a native subagent in this thread's project workspace (shared or isolated worktree), inheriting that bot's instructions, memories, mounted knowledge folders, and model while capping permissions to this thread. Pass `agentId` as the bot's id or exact bot name. `mode:'async'` (default) runs in the background; by default `completionPolicy` follows the bot's setting (`'pause_for_user'` unless configured as `'auto_wake'`), pausing after completion so the user inspects the bot's full report in the timeline before the main chat acts. Pass `mode:'wait'` to wait up to 45 s synchronously.",
    parameters: Schema.Struct({
      agentId: botTarget,
      task: taskPromptText,
      isolation: Schema.optional(Schema.Literals(["shared", "worktree"])),
      mode: Schema.optional(Schema.Literals(["async", "wait"])),
      completionPolicy: Schema.optional(Schema.Literals(["pause_for_user", "auto_wake"])),
      title: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(200)))),
      timeoutMs: Schema.optional(Schema.Number),
      clientRequestId: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
    }),
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService)
    .annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
);
