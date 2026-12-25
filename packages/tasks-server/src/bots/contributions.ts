import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  BOTS_RPC_METHODS as M,
  BOTS_RPC_NAMESPACE,
  BotsRpcGroup,
  TaskError,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  defineNamespacedRpcContribution,
  forkParked,
  registerThreadProjectMoveGate,
  registerTurnContextResolver,
} from "../../../../apps/server/src/extensionApi.ts";
import { retryOperational } from "../retryOperational.ts";
import { BotMentions, withMentionNote } from "./BotMentions.ts";
import { BotService } from "./BotService.ts";
import { BotWorkspaceService } from "./BotWorkspaceService.ts";

export const BotContextLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const bots = yield* BotService;
    const mentions = yield* BotMentions;
    yield* registerTurnContextResolver((input) =>
      Effect.zipWith(bots.context(input), mentions.note(input), withMentionNote),
    );
    yield* registerThreadProjectMoveGate(bots.projectMoveRefusal);
    yield* forkParked(
      bots.recover.pipe(
        Effect.catch((cause) => Effect.logError("Bot chat recovery failed", { cause })),
        Effect.andThen(retryOperational(bots.followChatRenames, { operation: "bot-chat-renames" })),
      ),
    );
    yield* forkParked(
      retryOperational(bots.followSubagentRuns, { operation: "bot-subagent-runs" }),
    );
    // A reply's command id names the mention and run, so both posting one records it once.
    yield* forkParked(retryOperational(mentions.relay, { operation: "bot-mention-replies" }));
    yield* forkParked(
      mentions.recover.pipe(
        Effect.catch((cause) => Effect.logError("Bot mention recovery failed", { cause })),
      ),
    );
  }),
);

export const BOTS_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "bots-rpc-v1",
  ownerId: "evie.tasks",
  version: 1,
  namespace: BOTS_RPC_NAMESPACE,
  group: BotsRpcGroup,
  requiredScopes: {
    [M.list]: AuthOrchestrationReadScope,
    [M.memory]: AuthOrchestrationReadScope,
    [M.save]: AuthOrchestrationOperateScope,
    [M.remove]: AuthOrchestrationOperateScope,
    [M.remember]: AuthOrchestrationOperateScope,
    [M.forget]: AuthOrchestrationOperateScope,
    [M.proposals]: AuthOrchestrationReadScope,
    [M.acceptProposal]: AuthOrchestrationOperateScope,
    [M.rejectProposal]: AuthOrchestrationOperateScope,
    [M.assign]: AuthOrchestrationOperateScope,
    [M.extract]: AuthOrchestrationOperateScope,
    [M.mention]: AuthOrchestrationOperateScope,
    [M.listMentionOrigins]: AuthOrchestrationReadScope,
    [M.delegate]: AuthOrchestrationOperateScope,
    [M.cancelDelegate]: AuthOrchestrationOperateScope,
    [M.listSubagents]: AuthOrchestrationReadScope,
    [M.createWorkspace]: AuthOrchestrationOperateScope,
    [M.privateWorkspaces]: AuthOrchestrationReadScope,
    [M.consult]: AuthOrchestrationReadScope,
    [M.searchMemory]: AuthOrchestrationReadScope,
    [M.auditMemory]: AuthOrchestrationOperateScope,
  },
  handlers: () =>
    BotsRpcGroup.toLayer(
      BotsRpcGroup.of({
        [M.list]: () => Effect.flatMap(BotService, (bots) => bots.list),
        [M.save]: (input) => Effect.flatMap(BotService, (bots) => bots.save(input)),
        [M.remove]: (input) => Effect.flatMap(BotService, (bots) => bots.remove(input.agentId)),
        [M.memory]: (input) => Effect.flatMap(BotService, (bots) => bots.memory(input.agentId)),
        [M.remember]: (input) =>
          Effect.flatMap(BotService, (bots) =>
            bots.remember(input, "user").pipe(
              Effect.filterOrFail(
                (entry) => entry !== null,
                () => new TaskError({ message: "This entry was deleted. Create a new memory." }),
              ),
            ),
          ),
        [M.forget]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.forget(input.agentId, input.id, "user")),
        [M.proposals]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.proposals(input.agentId)),
        [M.acceptProposal]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.acceptProposal(input.agentId, input.id)),
        [M.rejectProposal]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.rejectProposal(input.agentId, input.id)),
        [M.assign]: (input) => Effect.flatMap(BotService, (bots) => bots.assign(input)),
        [M.extract]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.extract(input.agentId, input.requestId)),
        [M.mention]: (input) => Effect.flatMap(BotMentions, (mentions) => mentions.mention(input)),
        [M.listMentionOrigins]: (input) =>
          Effect.flatMap(BotMentions, (mentions) => mentions.listOrigins(input)),
        [M.delegate]: (input) => Effect.flatMap(BotService, (bots) => bots.delegateDirect(input)),
        [M.cancelDelegate]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.cancelDelegate(input)),
        [M.listSubagents]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.listSubagents(input)),
        [M.createWorkspace]: (input) =>
          Effect.flatMap(BotWorkspaceService, (workspaces) => workspaces.createWorkspace(input)),
        [M.privateWorkspaces]: () =>
          Effect.flatMap(BotWorkspaceService, (workspaces) => workspaces.listPrivateWorkspaceIds),
        [M.consult]: (input) => Effect.flatMap(BotService, (bots) => bots.consult(input)),
        [M.searchMemory]: (input) => Effect.flatMap(BotService, (bots) => bots.searchMemory(input)),
        [M.auditMemory]: (input) => Effect.flatMap(BotService, (bots) => bots.auditMemory(input)),
      }),
    ),
});
