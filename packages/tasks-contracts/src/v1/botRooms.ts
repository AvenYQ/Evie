import {
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import {
  ChatAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
  UploadChatImageAttachment,
} from "@t3tools/contracts/chatAttachment";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { TaskAgentId } from "./agents.ts";
import { TaskError, TaskId } from "./tasks.ts";

export const BOT_ROOMS_RPC_NAMESPACE = "evie.bot-rooms.v1" as const;

export const BOT_ROOMS_RPC_METHODS = {
  list: `${BOT_ROOMS_RPC_NAMESPACE}.list`,
  get: `${BOT_ROOMS_RPC_NAMESPACE}.get`,
  create: `${BOT_ROOMS_RPC_NAMESPACE}.create`,
  update: `${BOT_ROOMS_RPC_NAMESPACE}.update`,
  remove: `${BOT_ROOMS_RPC_NAMESPACE}.remove`,
  addMember: `${BOT_ROOMS_RPC_NAMESPACE}.addMember`,
  removeMember: `${BOT_ROOMS_RPC_NAMESPACE}.removeMember`,
  sendMessage: `${BOT_ROOMS_RPC_NAMESPACE}.sendMessage`,
  stop: `${BOT_ROOMS_RPC_NAMESPACE}.stop`,
  pause: `${BOT_ROOMS_RPC_NAMESPACE}.pause`,
  resume: `${BOT_ROOMS_RPC_NAMESPACE}.resume`,
  pinDecision: `${BOT_ROOMS_RPC_NAMESPACE}.pinDecision`,
  dispatch: `${BOT_ROOMS_RPC_NAMESPACE}.dispatch`,
  actOnWork: `${BOT_ROOMS_RPC_NAMESPACE}.actOnWork`,
  dispatchProposal: `${BOT_ROOMS_RPC_NAMESPACE}.dispatchProposal`,
  dismissProposal: `${BOT_ROOMS_RPC_NAMESPACE}.dismissProposal`,
} as const;

export const BotRoomId = TrimmedNonEmptyString.pipe(Schema.brand("BotRoomId"));
export type BotRoomId = typeof BotRoomId.Type;

export const BotRoomMemberRole = Schema.Literals(["lead", "member", "reviewer"]);
export type BotRoomMemberRole = typeof BotRoomMemberRole.Type;

export const BotRoomContextRefKind = Schema.Literals(["project", "file", "thread", "task"]);
export type BotRoomContextRefKind = typeof BotRoomContextRefKind.Type;

export const BotRoomContextRef = Schema.Struct({
  kind: BotRoomContextRefKind,
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
});
export type BotRoomContextRef = typeof BotRoomContextRef.Type;

export const BotRoomMemberView = Schema.Struct({
  botId: TaskAgentId,
  name: TrimmedNonEmptyString,
  slug: TrimmedNonEmptyString,
  role: BotRoomMemberRole,
  enabled: Schema.Boolean,
  joinedAt: IsoDateTime,
});
export type BotRoomMemberView = typeof BotRoomMemberView.Type;

export const BotRoomProposalKind = Schema.Literals(["write", "research"]);
export type BotRoomProposalKind = typeof BotRoomProposalKind.Type;

export const BotRoomProposalStatus = Schema.Literals([
  "pending",
  "dispatched",
  "dismissed",
  "completed",
  "failed",
]);
export type BotRoomProposalStatus = typeof BotRoomProposalStatus.Type;

export const BotRoomActionProposal = Schema.Struct({
  proposalId: TrimmedNonEmptyString,
  kind: BotRoomProposalKind,
  targetBotId: TaskAgentId,
  targetBotName: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  task: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  status: BotRoomProposalStatus,
  dispatchedTaskId: Schema.optional(Schema.NullOr(TaskId)),
  dispatchedThreadId: Schema.optional(Schema.NullOr(ThreadId)),
  autoDispatched: Schema.optional(Schema.Boolean),
  readOnlyFallbackReason: Schema.optional(Schema.NullOr(Schema.String)),
});
export type BotRoomActionProposal = typeof BotRoomActionProposal.Type;

export const BotRoomWorkStatus = Schema.Literals([
  "awaiting_approval",
  "queued",
  "running",
  "done",
  "blocked",
  "failed",
  "stopped",
  "dismissed",
]);
export type BotRoomWorkStatus = typeof BotRoomWorkStatus.Type;

export const BotRoomWorkGateReason = Schema.Literals([
  "policy_write_requires_approval",
  "driver_readonly_unsupported",
  "lineage_attempt_limit",
]);
export type BotRoomWorkGateReason = typeof BotRoomWorkGateReason.Type;

export const BotRoomWorkAction = Schema.Literals([
  "approve",
  "dismiss",
  "cancel",
  "retry",
  "continue_lineage",
]);
export type BotRoomWorkAction = typeof BotRoomWorkAction.Type;

export const BotRoomWork = Schema.Struct({
  id: TrimmedNonEmptyString,
  roomId: BotRoomId,
  batchId: Schema.NullOr(TrimmedNonEmptyString),
  targetBotId: TaskAgentId,
  targetBotName: TrimmedNonEmptyString,
  requestedByBotId: Schema.NullOr(TaskAgentId),
  requestedByName: Schema.NullOr(Schema.String),
  kind: BotRoomProposalKind,
  title: TrimmedNonEmptyString,
  brief: Schema.String,
  status: BotRoomWorkStatus,
  gateReason: Schema.NullOr(BotRoomWorkGateReason),
  taskId: Schema.NullOr(TaskId),
  threadId: Schema.NullOr(ThreadId),
  summary: Schema.NullOr(Schema.String),
  output: Schema.NullOr(Schema.String),
  errorText: Schema.NullOr(Schema.String),
  followUpOf: Schema.NullOr(TrimmedNonEmptyString),
  attempt: Schema.Number,
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotRoomWork = typeof BotRoomWork.Type;

export const BotRoomMessageKind = Schema.Literals([
  "human",
  "bot",
  "system",
  "decision",
  "work",
  "proposal",
  "work_card",
]);
export type BotRoomMessageKind = typeof BotRoomMessageKind.Type;

export const BotRoomMessage = Schema.Struct({
  id: TrimmedNonEmptyString,
  roomId: BotRoomId,
  seq: Schema.Number,
  kind: BotRoomMessageKind,
  authorBotId: Schema.NullOr(TaskAgentId),
  authorName: Schema.String,
  authorSlug: Schema.NullOr(Schema.String),
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  mentionedBotIds: Schema.optional(Schema.Array(TaskAgentId)),
  workId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  proposal: Schema.optional(Schema.NullOr(BotRoomActionProposal)),
  workThreadId: Schema.optional(Schema.NullOr(ThreadId)),
  workStepCount: Schema.optional(Schema.NullOr(Schema.Number)),
  workTaskId: Schema.optional(Schema.NullOr(TaskId)),
  workStatus: Schema.optional(Schema.NullOr(Schema.String)),
  workTitle: Schema.optional(Schema.NullOr(Schema.String)),
  workStartedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  workCompletedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  workSummary: Schema.optional(Schema.NullOr(Schema.String)),
  workError: Schema.optional(Schema.NullOr(Schema.String)),
  hiddenReason: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: IsoDateTime,
});
export type BotRoomMessage = typeof BotRoomMessage.Type;

export const BotRoomActiveTurn = Schema.Struct({
  botId: TaskAgentId,
  threadId: ThreadId,
  startedAt: IsoDateTime,
});
export type BotRoomActiveTurn = typeof BotRoomActiveTurn.Type;

export const BotRoomRuntimeState = Schema.Struct({
  active: Schema.Boolean,
  phase: Schema.Literals(["idle", "fanout", "relay", "wrapup"]),
  thinkingBotIds: Schema.Array(TaskAgentId),
  queuedBotIds: Schema.Array(TaskAgentId),
  fanoutCompleted: Schema.Number,
  fanoutTotal: Schema.Number,
  chainTurns: Schema.Number,
  activeWorkCount: Schema.optional(Schema.Number),
  activeTurns: Schema.optional(Schema.Array(BotRoomActiveTurn)),
});
export type BotRoomRuntimeState = typeof BotRoomRuntimeState.Type;

export const BotRoomSummary = Schema.Struct({
  id: BotRoomId,
  title: TrimmedNonEmptyString,
  description: Schema.String,
  leadBotId: Schema.NullOr(TaskAgentId),
  moderatorWrapUp: Schema.Boolean,
  autoContinue: Schema.optional(Schema.Boolean),
  leadFirst: Schema.optional(Schema.Boolean),
  fastChat: Schema.optional(Schema.Boolean),
  contextRefs: Schema.Array(BotRoomContextRef),
  maxChainTurns: Schema.Number,
  budgetUsd: Schema.NullOr(Schema.Number),
  spentUsd: Schema.Number,
  paused: Schema.Boolean,
  pauseReason: Schema.NullOr(Schema.String),
  members: Schema.Array(BotRoomMemberView),
  runtime: BotRoomRuntimeState,
  lastMessagePreview: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotRoomSummary = typeof BotRoomSummary.Type;

export const BotRoomDetail = Schema.Struct({
  room: BotRoomSummary,
  messages: Schema.Array(BotRoomMessage),
  decisions: Schema.Array(BotRoomMessage),
  works: Schema.optional(Schema.Array(BotRoomWork)),
});
export type BotRoomDetail = typeof BotRoomDetail.Type;

export const BotRoomCreateInput = Schema.Struct({
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  memberBotIds: Schema.Array(TaskAgentId),
  leadBotId: Schema.optional(Schema.NullOr(TaskAgentId)),
  moderatorWrapUp: Schema.optional(Schema.Boolean),
  autoContinue: Schema.optional(Schema.Boolean),
  leadFirst: Schema.optional(Schema.Boolean),
  fastChat: Schema.optional(Schema.Boolean),
  contextRefs: Schema.optional(Schema.Array(BotRoomContextRef)),
  maxChainTurns: Schema.optional(Schema.Number),
  budgetUsd: Schema.optional(Schema.NullOr(Schema.Number)),
});
export type BotRoomCreateInput = typeof BotRoomCreateInput.Type;

export const BotRoomUpdateInput = Schema.Struct({
  roomId: BotRoomId,
  title: Schema.optional(TrimmedNonEmptyString),
  description: Schema.optional(Schema.String),
  leadBotId: Schema.optional(Schema.NullOr(TaskAgentId)),
  moderatorWrapUp: Schema.optional(Schema.Boolean),
  autoContinue: Schema.optional(Schema.Boolean),
  leadFirst: Schema.optional(Schema.Boolean),
  fastChat: Schema.optional(Schema.Boolean),
  contextRefs: Schema.optional(Schema.Array(BotRoomContextRef)),
  maxChainTurns: Schema.optional(Schema.Number),
  budgetUsd: Schema.optional(Schema.NullOr(Schema.Number)),
});
export type BotRoomUpdateInput = typeof BotRoomUpdateInput.Type;

export const BOT_ROOM_MAX_MESSAGE_ATTACHMENTS = 12;

export const BotRoomSendMessageAttachment = Schema.Union([
  UploadChatImageAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
]);
export type BotRoomSendMessageAttachment = typeof BotRoomSendMessageAttachment.Type;

export const BotRoomSendMessageInput = Schema.Struct({
  roomId: BotRoomId,
  text: Schema.String,
  mentionedBotIds: Schema.optional(Schema.Array(TaskAgentId)),
  attachments: Schema.optional(Schema.Array(BotRoomSendMessageAttachment)),
}).check(
  Schema.makeFilter((input) => {
    const attachmentCount = input.attachments?.length ?? 0;
    if (attachmentCount > BOT_ROOM_MAX_MESSAGE_ATTACHMENTS) {
      return `A room message can include at most ${BOT_ROOM_MAX_MESSAGE_ATTACHMENTS} attachments.`;
    }
    if (input.text.trim().length === 0 && attachmentCount === 0) {
      return "Room message must include text or at least one attachment.";
    }
    return undefined;
  }),
);
export type BotRoomSendMessageInput = typeof BotRoomSendMessageInput.Type;

export const BotRoomMemberMutationInput = Schema.Struct({
  roomId: BotRoomId,
  botId: TaskAgentId,
  role: Schema.optional(BotRoomMemberRole),
});
export type BotRoomMemberMutationInput = typeof BotRoomMemberMutationInput.Type;

export const BotRoomPinDecisionInput = Schema.Struct({
  roomId: BotRoomId,
  text: TrimmedNonEmptyString,
});
export type BotRoomPinDecisionInput = typeof BotRoomPinDecisionInput.Type;

export const BotRoomDispatchInput = Schema.Struct({
  roomId: BotRoomId,
  targetBotId: TaskAgentId,
  title: TrimmedNonEmptyString,
  brief: TrimmedNonEmptyString,
  kind: Schema.optional(BotRoomProposalKind),
  followUpOf: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  bypassApproval: Schema.optional(Schema.Boolean),
});
export type BotRoomDispatchInput = typeof BotRoomDispatchInput.Type;

export const BotRoomWorkActionInput = Schema.Struct({
  roomId: BotRoomId,
  workId: TrimmedNonEmptyString,
  action: BotRoomWorkAction,
});
export type BotRoomWorkActionInput = typeof BotRoomWorkActionInput.Type;

export const BotRoomProposalActionInput = Schema.Struct({
  roomId: BotRoomId,
  messageId: TrimmedNonEmptyString,
});
export type BotRoomProposalActionInput = typeof BotRoomProposalActionInput.Type;

const roomIdInput = Schema.Struct({ roomId: BotRoomId });

export const BotRoomsRpcGroup = RpcGroup.make(
  Rpc.make(BOT_ROOMS_RPC_METHODS.list, {
    payload: Schema.Struct({}),
    success: Schema.Array(BotRoomSummary),
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.get, {
    payload: Schema.Struct({ roomId: BotRoomId, limit: Schema.optional(Schema.Number) }),
    success: Schema.NullOr(BotRoomDetail),
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.create, {
    payload: BotRoomCreateInput,
    success: BotRoomDetail,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.update, {
    payload: BotRoomUpdateInput,
    success: BotRoomSummary,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.remove, {
    payload: roomIdInput,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.addMember, {
    payload: BotRoomMemberMutationInput,
    success: BotRoomSummary,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.removeMember, {
    payload: Schema.Struct({ roomId: BotRoomId, botId: TaskAgentId }),
    success: BotRoomSummary,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.sendMessage, {
    payload: BotRoomSendMessageInput,
    success: BotRoomDetail,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.stop, {
    payload: roomIdInput,
    success: Schema.Struct({ stoppedCount: Schema.Number }),
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.pause, {
    payload: Schema.Struct({ roomId: BotRoomId, reason: Schema.optional(Schema.String) }),
    success: BotRoomSummary,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.resume, {
    payload: roomIdInput,
    success: BotRoomSummary,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.pinDecision, {
    payload: BotRoomPinDecisionInput,
    success: BotRoomMessage,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.dispatch, {
    payload: BotRoomDispatchInput,
    success: BotRoomWork,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.actOnWork, {
    payload: BotRoomWorkActionInput,
    success: BotRoomWork,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.dispatchProposal, {
    payload: BotRoomProposalActionInput,
    success: BotRoomMessage,
    error: TaskError,
  }),
  Rpc.make(BOT_ROOMS_RPC_METHODS.dismissProposal, {
    payload: BotRoomProposalActionInput,
    success: BotRoomMessage,
    error: TaskError,
  }),
);
