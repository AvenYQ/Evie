import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  defineExperimentalServerFeature,
  eraseExperimentalServerLayer,
  forkParked,
} from "../../../apps/server/src/extensionApi.ts";
import { TaskAgentOrchestrationInstructionsLive } from "./agents/TaskAgentOrchestrationInstructions.ts";
import { TaskAgentService, TaskAgentServiceLive } from "./agents/TaskAgentService.ts";
import { TaskSourceWakeLive } from "./agents/TaskSourceWake.ts";
import * as BotMentions from "./bots/BotMentions.ts";
import { BotMcpToolsLive } from "./bots/BotMcpTools.ts";
import * as Bots from "./bots/BotService.ts";
import { BotWorkspaceServiceLive } from "./bots/BotWorkspaceService.ts";
import { BotContextLive, BOTS_RPC_CONTRIBUTION } from "./bots/contributions.ts";
import { TaskToolContextResolverLive } from "./context/TaskToolContextResolver.ts";
import { TaskMcpToolsLive } from "./mcp/TaskMcpTools.ts";
import {
  AllChatsInstructionsLive,
  TASK_MIGRATION_CONTRIBUTION,
  TaskPromptSettingsStoreLive,
  TaskRepositoryLive,
} from "./persistence/index.ts";
import { retryOperational } from "./retryOperational.ts";
import { TASK_RPC_CONTRIBUTIONS } from "./rpc/contributions.ts";
import { TaskChatToolHintsLive } from "./tools/TaskChatToolHints.ts";
import { TaskToolServiceLive } from "./tools/TaskToolService.ts";

const TASKS_FEATURE_ID = "evie.tasks";

const taskAgentsLive = TaskAgentServiceLive.pipe(
  Layer.provideMerge(
    Layer.mergeAll(TaskRepositoryLive, TaskPromptSettingsStoreLive, TaskSourceWakeLive),
  ),
  Layer.provide(AllChatsInstructionsLive),
);

export const TaskServicesLive = TaskToolServiceLive.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      TaskToolContextResolverLive,
      BotWorkspaceServiceLive,
      BotMentions.layer.pipe(Layer.provideMerge(Bots.layer)),
    ),
  ),
  Layer.provideMerge(taskAgentsLive),
);

/** After activation, settles runs that ended while the server was down and starts due agents. */
const TaskRecoveryLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const agents = yield* TaskAgentService;
    yield* forkParked(retryOperational(agents.recover, { operation: "recover-task-agents" }));
  }),
);

/**
 * Tasks, task agents (workers) and bots: Evie batch 3 product feature.
 * Automations, schedule, instruction updates, and inbox stay in the package
 * but are intentionally not registered here until batch 4.
 */
export { BotToolkit } from "./bots/BotToolDefinitions.ts";
export { ACTIVE_TASK_TOOL_SPECS } from "./mcp/TaskMcpTools.ts";
export { TASK_TOOL_SPECS } from "./tools/TaskToolDefinitions.ts";
export const TASKS_SERVER_FEATURE = defineExperimentalServerFeature({
  id: TASKS_FEATURE_ID,
  version: 1,
  migrations: [TASK_MIGRATION_CONTRIBUTION],
  layers: [
    {
      id: "tasks-services",
      ownerId: TASKS_FEATURE_ID,
      version: 1,
      layer: eraseExperimentalServerLayer(
        Layer.mergeAll(
          TaskRecoveryLive,
          TaskAgentOrchestrationInstructionsLive,
          TaskChatToolHintsLive,
          BotContextLive,
        ).pipe(Layer.provideMerge(TaskServicesLive)),
      ),
    },
  ],
  mcpTools: [
    {
      id: "task-tools",
      ownerId: TASKS_FEATURE_ID,
      version: 1,
      layer: eraseExperimentalServerLayer(Layer.merge(TaskMcpToolsLive, BotMcpToolsLive)),
    },
  ],
  rpc: [...TASK_RPC_CONTRIBUTIONS, BOTS_RPC_CONTRIBUTION],
});
