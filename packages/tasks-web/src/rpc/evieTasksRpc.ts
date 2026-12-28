import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOT_ROOMS_RPC_METHODS as RM,
  BOTS_RPC_METHODS as BM,
  CRYSTALLIZE_RPC_METHODS as CM,
  PROMPT_APPS_RPC_METHODS as PM,
  WORKSPACE_STATE_RPC_METHODS as WM,
  type BotConsultInput,
  type BotMemoryAuditInput,
  type BotMemorySearchInput,
  type BotRoomCreateInput,
  type BotRoomDispatchInput,
  type BotRoomId,
  type BotRoomMemberMutationInput,
  type BotRoomPinDecisionInput,
  type BotRoomProposalActionInput,
  type BotRoomSendMessageInput,
  type BotRoomUpdateInput,
  type BotRoomWorkActionInput,
  type CrystallizePayload,
  type GatherActiveThreadsInput,
  type PromptAppGetInput,
  type PromptAppListInput,
  type PromptAppRemoveInput,
  type PromptAppRenderInput,
  type PromptAppSaveInput,
  type TaskAgentId,
} from "@t3tools/tasks-contracts/v1";

import { requestExperimentalFeatureRpc } from "../../../../apps/web/src/extensionApi.ts";
import { TasksWebRpcGroup } from "./tasksRpcGroup.ts";

function callTasksRpc<M extends keyof typeof TasksWebRpcGroup.requests>(
  environmentId: EnvironmentId,
  method: M,
  input: unknown,
) {
  return requestExperimentalFeatureRpc(
    environmentId,
    TasksWebRpcGroup,
    // @ts-expect-error -- generic method dispatch over merged RpcGroup
    (client) => client[method](input),
    { method: String(method), input },
  );
}

export const evieBotRpc = {
  consult: (environmentId: EnvironmentId, input: BotConsultInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[BM.consult](input),
      { method: BM.consult, input },
    ),
  searchMemory: (environmentId: EnvironmentId, input: BotMemorySearchInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[BM.searchMemory](input),
      { method: BM.searchMemory, input },
    ),
  auditMemory: (environmentId: EnvironmentId, input: BotMemoryAuditInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[BM.auditMemory](input),
      { method: BM.auditMemory, input },
    ),
};

export const eviePromptAppsRpc = {
  list: (environmentId: EnvironmentId, input: PromptAppListInput = {}) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[PM.list](input),
      { method: PM.list, input },
    ),
  get: (environmentId: EnvironmentId, input: PromptAppGetInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[PM.get](input),
      { method: PM.get, input },
    ),
  save: (environmentId: EnvironmentId, input: PromptAppSaveInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[PM.save](input),
      { method: PM.save, input },
    ),
  remove: (environmentId: EnvironmentId, input: PromptAppRemoveInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[PM.remove](input),
      { method: PM.remove, input },
    ),
  render: (environmentId: EnvironmentId, input: PromptAppRenderInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[PM.render](input),
      { method: PM.render, input },
    ),
};

export const evieBotRoomsRpc = {
  list: (environmentId: EnvironmentId) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.list]({}),
      { method: RM.list, input: {} },
    ),
  get: (
    environmentId: EnvironmentId,
    input: { readonly roomId: BotRoomId; readonly limit?: number },
  ) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.get](input),
      { method: RM.get, input },
    ),
  create: (environmentId: EnvironmentId, input: BotRoomCreateInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.create](input),
      { method: RM.create, input },
    ),
  update: (environmentId: EnvironmentId, input: BotRoomUpdateInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.update](input),
      { method: RM.update, input },
    ),
  remove: (environmentId: EnvironmentId, roomId: BotRoomId) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.remove]({ roomId }),
      { method: RM.remove, input: { roomId } },
    ),
  addMember: (environmentId: EnvironmentId, input: BotRoomMemberMutationInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.addMember](input),
      { method: RM.addMember, input },
    ),
  removeMember: (
    environmentId: EnvironmentId,
    input: { readonly roomId: BotRoomId; readonly botId: TaskAgentId },
  ) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.removeMember](input),
      { method: RM.removeMember, input },
    ),
  sendMessage: (environmentId: EnvironmentId, input: BotRoomSendMessageInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.sendMessage](input),
      { method: RM.sendMessage, input },
    ),
  stop: (environmentId: EnvironmentId, roomId: BotRoomId) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.stop]({ roomId }),
      { method: RM.stop, input: { roomId } },
    ),
  pause: (
    environmentId: EnvironmentId,
    input: { readonly roomId: BotRoomId; readonly reason?: string },
  ) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.pause](input),
      { method: RM.pause, input },
    ),
  resume: (environmentId: EnvironmentId, roomId: BotRoomId) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.resume]({ roomId }),
      { method: RM.resume, input: { roomId } },
    ),
  pinDecision: (environmentId: EnvironmentId, input: BotRoomPinDecisionInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.pinDecision](input),
      { method: RM.pinDecision, input },
    ),
  dispatch: (environmentId: EnvironmentId, input: BotRoomDispatchInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.dispatch](input),
      { method: RM.dispatch, input },
    ),
  actOnWork: (environmentId: EnvironmentId, input: BotRoomWorkActionInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.actOnWork](input),
      { method: RM.actOnWork, input },
    ),
  dispatchProposal: (environmentId: EnvironmentId, input: BotRoomProposalActionInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.dispatchProposal](input),
      { method: RM.dispatchProposal, input },
    ),
  dismissProposal: (environmentId: EnvironmentId, input: BotRoomProposalActionInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[RM.dismissProposal](input),
      { method: RM.dismissProposal, input },
    ),
};

export const evieCrystallizeRpc = {
  validate: (environmentId: EnvironmentId, payload: CrystallizePayload) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[CM.validate](payload),
      { method: CM.validate, input: payload },
    ),
  commit: (environmentId: EnvironmentId, payload: CrystallizePayload) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[CM.commit](payload),
      { method: CM.commit, input: payload },
    ),
};

export const evieWorkspaceTasksRpc = {
  gatherActiveThreads: (environmentId: EnvironmentId, input: GatherActiveThreadsInput) =>
    requestExperimentalFeatureRpc(
      environmentId,
      TasksWebRpcGroup,
      (client) => client[WM.gatherActiveThreads](input),
      { method: WM.gatherActiveThreads, input },
    ),
};

export { callTasksRpc };
