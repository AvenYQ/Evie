import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import { TaskError } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
// oxlint-disable-next-line t3code/no-raw-mcp-registration -- registers nothing: only hides memory tools and sends tools/list_changed
import * as McpServer from "effect/ai/McpServer";
import {
  McpInvocationContext,
  McpToolAccess,
  registerToolSearchFilter,
  resultToolkitRegistration,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { agentRunModes, broaderRunMode } from "../agents/runModes.ts";
import { BotService } from "./BotService.ts";
import { BotToolkit } from "./BotToolDefinitions.ts";
import { isRoomTurnThreadId } from "./rooms/BotPerspective.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";

const handlers = McpToolAccess.toLayer(
  BotToolkit,
  Effect.gen(function* () {
    const bots = yield* BotService;
    const repository = yield* TaskRepository;
    const threads = yield* ThreadManagementService;
    const caller = Effect.fn("BotMcpTools.caller")(function* (write: boolean) {
      const invocation = yield* McpInvocationContext;
      if (!invocation.thread)
        return yield* new TaskError({ message: "This tool needs a bot's calling thread." });
      const { threadId } = invocation.thread;
      const bot = yield* bots.forThread(threadId);
      if (!bot) return yield* new TaskError({ message: "This chat does not belong to a bot." });
      const subagent =
        typeof bots.subagentForThread === "function"
          ? yield* bots.subagentForThread(threadId)
          : null;
      const { thread } = yield* threads.getThreadRecords(threadId, []);
      if (write && thread.interactionMode === "plan")
        return yield* new TaskError({
          message: "Memory and task writes are unavailable in plan mode.",
        });
      if (subagent === null && bot.threadId !== threadId && thread.projectId !== bot.projectId)
        return yield* new TaskError({
          message: `This chat is in a project ${bot.agent.name} isn't set up for, so its memory and tasks are unavailable here. Ask the user to open the bot's settings and choose its working project again.`,
        });
      return { bot, thread, subagent };
    });
    const result = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.match({
          onFailure: (cause) =>
            new McpSchema.CallToolResult({
              isError: true,
              content: [
                {
                  type: "text",
                  // Agents read the plain sentence first, then the exact reason.
                  text:
                    cause instanceof TaskError
                      ? cause.message
                      : `Evie couldn't read or save the bot's data. Try again.${cause instanceof Error ? `\nDetails: ${cause.message}` : ""}`,
                },
              ],
            }),
          onSuccess: (value) =>
            new McpSchema.CallToolResult({
              content: [{ type: "text", text: JSON.stringify(value) }],
            }),
        }),
      );
    return {
      bot_memory: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const { bot } = yield* caller(false);
            return yield* bots.memoryPage(bot.agent.id, input.offset ?? 0);
          }),
        ),
      ),
      bot_remember: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread, subagent } = yield* caller(true);
            if (subagent !== null)
              return yield* new TaskError({
                message:
                  "Bot subagents cannot save memories directly. Call bot_propose_memory to submit a memory suggestion for user approval.",
              });
            // Task runs read untrusted pages and repositories; the bot's chat decides what stays.
            if (
              Option.isSome(yield* repository.findLatestAgentRunByThreadId({ threadId: thread.id }))
            )
              return yield* new TaskError({
                message:
                  "Background task runs cannot save memories. Call bot_propose_memory to suggest a memory, or put what is worth remembering in the run's result; the bot decides in its chat.",
              });
            return yield* bots.remember(
              {
                agentId: bot.agent.id,
                id: input.id,
                text: input.text,
                projectId: input.visibility === "project" ? bot.projectId : null,
                source: `chat:${thread.id}`,
                ...(input.visibility === undefined ? {} : { scope: input.visibility }),
              },
              "bot",
            );
          }),
        ),
      ),
      bot_forget: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread, subagent } = yield* caller(true);
            if (subagent !== null)
              return yield* new TaskError({
                message:
                  "Bot subagents cannot remove memories directly. Ask the user in the bot's chat.",
              });
            if (
              Option.isSome(yield* repository.findLatestAgentRunByThreadId({ threadId: thread.id }))
            )
              return yield* new TaskError({
                message:
                  "Background task runs cannot remove memories. Ask the user in the bot's chat.",
              });
            yield* bots.forget(bot.agent.id, input.id, "bot");
            return { forgotten: input.id };
          }),
        ),
      ),
      bot_propose_memory: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread, subagent } = yield* caller(true);
            if (bot.memoryMode === "agent")
              return yield* new TaskError({
                message: `${bot.agent.name} manages its own memory; Evie memory suggestions are disabled.`,
              });
            if (subagent !== null) {
              const proposal = yield* bots.propose({
                agentId: bot.agent.id,
                id: input.id,
                text: input.text,
                projectId: null,
                source: `subagent:${thread.id}`,
                runId: `subagent:${thread.id}`,
                sourceThreadId: thread.id,
                ...(input.reason === undefined ? {} : { reason: input.reason }),
                ...(input.quote === undefined ? {} : { quote: input.quote }),
                ...(input.sourceMessageId === undefined
                  ? {}
                  : { sourceMessageId: input.sourceMessageId }),
              });
              return { proposed: proposal };
            }
            const agentRun = yield* repository.findLatestAgentRunByThreadId({
              threadId: thread.id,
            });
            if (Option.isSome(agentRun)) {
              const proposal = yield* bots.propose({
                agentId: bot.agent.id,
                id: input.id,
                text: input.text,
                projectId: null,
                source: `task-run:${agentRun.value.id}`,
                runId: agentRun.value.id,
                sourceThreadId: thread.id,
                ...(input.reason === undefined ? {} : { reason: input.reason }),
                ...(input.quote === undefined ? {} : { quote: input.quote }),
                ...(input.sourceMessageId === undefined
                  ? {}
                  : { sourceMessageId: input.sourceMessageId }),
              });
              return { proposed: proposal };
            }
            return yield* new TaskError({
              message:
                "bot_propose_memory is for Bot subagents and background task runs. In the bot's permanent chat, save memories directly with bot_remember.",
            });
          }),
        ),
      ),
      bot_memory_search: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const { bot } = yield* caller(false);
            return yield* bots.searchMemory({
              agentId: bot.agent.id,
              query: input.query,
              ...(input.onlyOutOfContext === undefined
                ? {}
                : { onlyOutOfContext: input.onlyOutOfContext }),
              ...(input.limit === undefined ? {} : { limit: input.limit }),
            });
          }),
        ),
      ),
      bot_consult: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const invocation = yield* McpInvocationContext;
            const list = yield* bots.list;
            const target =
              list.find((b) => b.agent.id === input.agentId) ??
              list.find((b) => b.agent.name.toLowerCase() === input.agentId.trim().toLowerCase());
            if (!target) {
              return yield* new TaskError({
                message: `Unknown bot '${input.agentId}'. Pass an exact bot id or name.`,
              });
            }
            return yield* bots.consult({
              agentId: target.agent.id,
              question: input.question,
              ...(input.contextSummary === undefined
                ? {}
                : { contextSummary: input.contextSummary }),
              ...(invocation.thread === undefined
                ? {}
                : { originThreadId: invocation.thread.threadId }),
            });
          }),
        ),
      ),
      bot_history_search: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const { bot } = yield* caller(false);
            const found = yield* threads.searchThread({
              threadId: bot.threadId,
              query: input.query,
              ...(input.index == null ? {} : { index: input.index }),
            });
            return {
              ...found,
              ...(found.match === null
                ? {}
                : {
                    page: yield* threads.getTimelinePage(bot.threadId, {
                      itemId: TurnItemId.make(found.match.entryId),
                      view: "messages",
                      limit: 20,
                    }),
                  }),
            };
          }),
        ),
      ),
      bot_assign: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread } = yield* caller(true);
            if (thread.id !== bot.threadId)
              return yield* new TaskError({
                message: "Assign work from the bot's permanent chat.",
              });
            if (broaderRunMode(agentRunModes(bot.agent.config), thread) !== null)
              return yield* new TaskError({
                message: "The task would run in broader modes than this chat.",
              });
            return yield* bots.assign({ agentId: bot.agent.id, ...input });
          }),
        ),
      ),
      bot_delegate: McpToolAccess.actsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const invocation = yield* McpInvocationContext;
            if (!invocation.thread)
              return yield* new TaskError({
                message: "bot_delegate must be called from an active thread session.",
              });
            return yield* bots.delegateFromAgent({
              callerThreadId: invocation.thread.threadId,
              callerProviderInstanceId: invocation.thread.providerInstanceId,
              agentId: input.agentId,
              task: input.task,
              ...(input.isolation === undefined ? {} : { isolation: input.isolation }),
              ...(input.mode === undefined ? {} : { mode: input.mode }),
              ...(input.completionPolicy === undefined
                ? {}
                : { completionPolicy: input.completionPolicy }),
              ...(input.title === undefined ? {} : { title: input.title }),
              ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
              ...(input.clientRequestId === undefined
                ? {}
                : { clientRequestId: input.clientRequestId }),
            });
          }),
        ),
      ),
    };
  }),
);
const memoryTools = new Set([
  "bot_memory",
  "bot_memory_search",
  "bot_remember",
  "bot_forget",
  "bot_propose_memory",
]);

const roomTurnBlockedTools = new Set([
  "task_create",
  "task_create_batch",
  "task_update",
  "task_unarchive",
  "task_archive",
  "task_delete",
  "task_reorder",
  "task_event_append",
  "task_context",
  "task_search",
  "task_get",
  "task_gather_threads",
  "agent_run_message",
  "agent_create",
  "agent_update",
  "agent_delete",
  "agent_preset_apply",
  "bot_create",
  "bot_update",
  "bot_assign",
  "bot_delegate",
  "bot_cancel_delegate",
  "bot_mention",
  "bot_room_send",
  "bot_room_dispatch",
  "delegate_task",
  "schedule_task",
  "delete_scheduled_task",
  "run_scheduled_task_now",
  "t3_workflow",
  "t3_worktree_handoff",
  "t3_thread_launch",
  "create_threads",
  "t3_thread_send",
  "t3_thread_handoff",
  "t3_thread_transfer",
  "t3_queue",
]);

/**
 * Hides memory tools for agent-managed memory bots, and hides external ticket / delegation
 * tools inside Bot Room turn threads (`room-turn-*`) so group-chat Bots work and reply
 * directly inside the room conversation instead of spawning rogue background tasks.
 */
const memoryToolShown = (bots: BotService["Service"]) =>
  // Untraced: it runs once per tool on every list request.
  Effect.fnUntraced(function* (target: string) {
    const isMemoryTool = memoryTools.has(target);
    const isRoomBlocked = roomTurnBlockedTools.has(target);
    if (!isMemoryTool && !isRoomBlocked) return true;
    const scope = yield* Effect.serviceOption(McpInvocationContext);
    const thread = Option.getOrUndefined(scope)?.thread;
    if (thread === undefined) return true;
    if (isRoomTurnThreadId(thread.threadId)) {
      return !isRoomBlocked && !isMemoryTool;
    }
    if (!isMemoryTool) return true;
    return yield* bots.forThread(thread.threadId).pipe(
      Effect.map((bot) => bot?.memoryMode !== "agent"),
      Effect.orElseSucceed(() => true),
    );
  });

const MemoryToolVisibility = Layer.mergeAll(
  McpServer.visibility(
    Effect.map(BotService, (bots) => {
      const shown = memoryToolShown(bots);
      return ({ target }: McpServer.MiddlewareOptions) => shown(target);
    }),
    { global: true },
  ),
  Layer.effectDiscard(
    Effect.flatMap(BotService, (bots) => registerToolSearchFilter(memoryToolShown(bots))),
  ),
  // A switch applies on the bot's next turn: open sessions list their tools again.
  Layer.effectDiscard(
    Effect.gen(function* () {
      const bots = yield* BotService;
      const server = yield* McpServer.McpServer;
      yield* bots.memoryModeChanges.pipe(
        Stream.runForEach(() =>
          server.notifications["notifications/tools/list_changed"]({}).pipe(Effect.ignore),
        ),
        Effect.forkScoped,
      );
    }),
  ),
);

export const BotMcpToolsLive = Layer.merge(
  resultToolkitRegistration(BotToolkit, handlers),
  MemoryToolVisibility,
);
