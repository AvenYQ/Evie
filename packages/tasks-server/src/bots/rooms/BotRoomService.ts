import * as NodePath from "node:path";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import {
  ChatAttachment,
  ChatAttachmentId,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type ChatFileAttachment,
  type ChatImageAttachment,
} from "@t3tools/contracts/chatAttachment";
import { isSvgAttachment } from "@t3tools/shared/image";
import {
  BOT_ROOMS_RPC_METHODS as M,
  BOT_ROOMS_RPC_NAMESPACE,
  BOT_ROOM_MAX_MESSAGE_ATTACHMENTS,
  BotRoomId,
  BotRoomsRpcGroup,
  TaskAgentId,
  TaskError,
  TaskId,
  type Bot,
  type BotRoomActiveTurn,
  type BotRoomContextRef,
  type BotRoomCreateInput,
  type BotRoomDetail,
  type BotRoomDispatchInput,
  type BotRoomMemberMutationInput,
  type BotRoomMemberRole,
  type BotRoomMemberView,
  type BotRoomMessage,
  type BotRoomMessageKind,
  type BotRoomPinDecisionInput,
  type BotRoomProposalActionInput,
  type BotRoomRuntimeState,
  type BotRoomSendMessageAttachment,
  type BotRoomSendMessageInput,
  type BotRoomSummary,
  type BotRoomUpdateInput,
  type BotRoomWork,
  type BotRoomWorkActionInput,
} from "@t3tools/tasks-contracts/v1";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import {
  attachmentRelativePath,
  createAttachmentId,
  defineNamespacedRpcContribution,
  DocumentText,
  extractedTextPath,
  GitManager,
  isActiveRun,
  markReadOnlyThread,
  parseBase64DataUrl,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  planAttachmentClaim,
  ProjectStoreV2,
  ProviderRegistry,
  resolveAttachmentPath,
  ServerConfig,
  subagentResultForRun,
  ThreadManagementService,
  unmarkReadOnlyThread,
} from "../../../../../apps/server/src/extensionApi.ts";
import { TaskRepository } from "../../persistence/TaskRepository.ts";
import {
  overrideBotReasoningSelection,
  resolveBotRoomTurnReasoningMode,
  type BotRoomTurnReasoningMode,
} from "../botReasoningSelection.ts";
import { selectRelevantBotMemories } from "../BotMemorySearch.ts";
import { BotService } from "../BotService.ts";
import { BotVoiceService } from "../BotVoiceService.ts";
import {
  buildBotRoomSystemPrompt,
  buildBotRoomTurnPrompt,
  buildDefaultRoomTitle,
  cleanBotRoomReply,
  formatRoomSinceOwner,
  projectBotRoomHistory,
  ROOM_TURN_THREAD_PREFIX,
  stripLegacyRoomProtocolArtifacts,
} from "./BotPerspective.ts";
import {
  extractMentionedBots,
  mentionsAllBots,
  stripHumanReplyQuoteHeader,
  type MentionCandidate,
} from "./BotRoomMentions.ts";
import { findRepeatedPeerMessageId } from "./BotRoomRestatement.ts";

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
const DEFAULT_MAX_CHAIN_TURNS = 8;
const HARD_MAX_CHAIN_TURNS = 16;
const BOT_ROOM_VOICE_TIMEOUT_MS = 180_000;
const BOT_ROOM_AGENT_TURN_TIMEOUT_MS = 30 * 60_000;
const CONTEXT_FILE_BUDGET_BYTES = 4_000;
const CONTEXT_DIGEST_MAX_CHARS = 8_000;
const ROOM_HISTORY_WINDOW = 60;
const MAX_RESTART_AUTO_RESUMES = 1;
const RETRYABLE_TURN_ERROR_CODES = new Set([
  "bot_voice_timeout",
  "bot_voice_failed",
  "bot_room_turn_timeout",
]);

const asError = (cause: unknown) =>
  cause instanceof TaskError
    ? cause
    : new TaskError({ message: "Evie couldn't update this Bot Room.", cause });

interface RoomRow {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly leadBotId: string | null;
  readonly moderatorWrapUp: number;
  readonly autoContinue: number;
  readonly leadFirst: number;
  readonly fastChat: number;
  readonly inFlightSince: string | null;
  readonly inFlightPayloadJson: string | null;
  readonly contextRefsJson: string;
  readonly maxChainTurns: number;
  readonly budgetUsd: number | null;
  readonly spentUsd: number;
  readonly paused: number;
  readonly pauseReason: string | null;
  readonly generation: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface RoomInFlightCheckpoint {
  readonly kind: "room_turn";
  readonly resumeCount: number;
  readonly triggerKey: string;
  readonly ownerText: string;
  readonly explicitMentionIds?: ReadonlyArray<TaskAgentId> | undefined;
}

function parseInFlightPayload(raw: string | null | undefined): RoomInFlightCheckpoint | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || parsed.kind !== "room_turn") return null;
    const triggerKey = typeof parsed.triggerKey === "string" ? parsed.triggerKey : "";
    const ownerText = typeof parsed.ownerText === "string" ? parsed.ownerText : "";
    if (!triggerKey) return null;
    const resumeCount =
      typeof parsed.resumeCount === "number" &&
      Number.isFinite(parsed.resumeCount) &&
      parsed.resumeCount >= 0
        ? Math.floor(parsed.resumeCount)
        : 0;
    const explicitMentionIds: TaskAgentId[] = [];
    if (Array.isArray(parsed.explicitMentionIds)) {
      for (const item of parsed.explicitMentionIds) {
        if (typeof item === "string" && item.trim()) {
          explicitMentionIds.push(TaskAgentId.make(item.trim()));
        }
      }
    }
    return {
      kind: "room_turn",
      resumeCount,
      triggerKey,
      ownerText,
      ...(explicitMentionIds.length > 0 ? { explicitMentionIds } : {}),
    };
  } catch {
    return null;
  }
}

interface MemberRow {
  readonly roomId: string;
  readonly botId: string;
  readonly role: string;
  readonly enabled: number;
  readonly joinedAt: string;
  readonly roomLeadBotId: string | null;
}

interface MessageRow {
  readonly id: string;
  readonly roomId: string;
  readonly seq: number;
  readonly kind: string;
  readonly authorBotId: string | null;
  readonly authorName: string;
  readonly authorSlug: string | null;
  readonly text: string;
  readonly metadataJson: string;
  readonly hiddenReason: string | null;
  readonly createdAt: string;
}

interface LegacyWorkOutputRow {
  readonly id: string;
  readonly output: string | null;
  readonly threadId: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
}

interface RoomRuntimeSlot {
  generation: number;
  phase: BotRoomRuntimeState["phase"];
  thinkingBotIds: Set<TaskAgentId>;
  activeTurns: Map<TaskAgentId, BotRoomActiveTurn>;
  queuedBotIds: TaskAgentId[];
  fanoutCompleted: number;
  fanoutTotal: number;
  chainTurns: number;
  activeFibers: Set<Fiber.Fiber<void, never>>;
  writeLock: Semaphore.Semaphore;
  idleWaiters: Array<Deferred.Deferred<void>>;
}

function createRuntimeSlot(generation = 0): RoomRuntimeSlot {
  return {
    generation,
    phase: "idle",
    thinkingBotIds: new Set(),
    activeTurns: new Map(),
    queuedBotIds: [],
    fanoutCompleted: 0,
    fanoutTotal: 0,
    chainTurns: 0,
    activeFibers: new Set(),
    writeLock: Semaphore.makeUnsafe(1),
    idleWaiters: [],
  };
}

function toRuntimeState(slot: RoomRuntimeSlot | undefined): BotRoomRuntimeState {
  if (!slot) {
    return {
      active: false,
      phase: "idle",
      thinkingBotIds: [],
      queuedBotIds: [],
      fanoutCompleted: 0,
      fanoutTotal: 0,
      chainTurns: 0,
      activeWorkCount: 0,
      activeTurns: [],
    };
  }
  return {
    active: slot.phase !== "idle" || slot.thinkingBotIds.size > 0 || slot.activeTurns.size > 0,
    phase: slot.phase,
    thinkingBotIds: [...slot.thinkingBotIds],
    queuedBotIds: [...slot.queuedBotIds],
    fanoutCompleted: slot.fanoutCompleted,
    fanoutTotal: slot.fanoutTotal,
    chainTurns: slot.chainTurns,
    activeWorkCount: 0,
    activeTurns: [...slot.activeTurns.values()],
  };
}

function botSlugFor(bot: Bot): string {
  const id = bot.agent.id.replace(/^bot[:_-]?/i, "").trim();
  return id || bot.agent.id;
}

function parseContextRefs(raw: string): BotRoomContextRef[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: BotRoomContextRef[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const kind = obj.kind;
      if (kind !== "project" && kind !== "file" && kind !== "thread" && kind !== "task") continue;
      if (typeof obj.id !== "string" || !obj.id.trim()) continue;
      if (typeof obj.label !== "string" || !obj.label.trim()) continue;
      out.push({
        kind,
        id: TrimmedNonEmptyString.make(obj.id.trim()),
        label: TrimmedNonEmptyString.make(obj.label.trim()),
        projectId:
          typeof obj.projectId === "string" && obj.projectId.trim()
            ? ProjectId.make(obj.projectId.trim())
            : null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

interface RoomMessageMetadata {
  attachments?: ReadonlyArray<ChatAttachment> | null;
  mentionedBotIds?: ReadonlyArray<TaskAgentId> | null;
  workId?: string | null;
  workThreadId?: ThreadId | null;
  workStepCount?: number | null;
  workStartedAt?: string | null;
  workCompletedAt?: string | null;
}

function countRoomTurnActivitySteps(
  items: ReadonlyArray<{ readonly type: string; readonly [key: string]: unknown }>,
): number {
  let count = 0;
  for (const item of items) {
    switch (item.type) {
      case "command_execution": {
        const desc = typeof item.description === "string" ? item.description.trim() : "";
        const inp = typeof item.input === "string" ? item.input.trim() : "";
        const title = typeof item.title === "string" ? item.title.trim() : "";
        if (desc || inp || title) count += 1;
        break;
      }
      case "file_change": {
        if (typeof item.fileName === "string" && item.fileName.length > 0) count += 1;
        break;
      }
      case "file_search":
      case "web_search":
      case "reasoning":
      case "subagent":
        count += 1;
        break;
      case "dynamic_tool": {
        const title = typeof item.title === "string" ? item.title.trim() : "";
        const toolName = typeof item.toolName === "string" ? item.toolName.trim() : "";
        if (title || toolName) count += 1;
        break;
      }
      default:
        break;
    }
  }
  return count;
}

const decodeRoomMessageAttachments = Schema.decodeUnknownOption(Schema.Array(ChatAttachment));

const MAX_CURRENT_TURN_ROOM_ATTACHMENTS = 8;
const MAX_FOLLOWUP_TURN_ROOM_ATTACHMENTS = 4;
const FOLLOWUP_ATTACHMENT_LOOKBACK_MESSAGES = 6;
const TURN_FILE_INLINE_READ_MAX_BYTES = 512 * 1024;
const TURN_FILE_EXCERPT_MAX_CHARS = 4_000;
const TURN_FILE_TOTAL_EXCERPT_MAX_CHARS = 10_000;

export function selectRoomTurnAttachments(
  messages: ReadonlyArray<BotRoomMessage>,
): ReadonlyArray<ChatImageAttachment | ChatFileAttachment> {
  const usableAttachmentsOf = (
    msg: BotRoomMessage,
  ): ReadonlyArray<ChatImageAttachment | ChatFileAttachment> =>
    (msg.attachments ?? []).filter(
      (attachment): attachment is ChatImageAttachment | ChatFileAttachment =>
        attachment.type === "image" || attachment.type === "file",
    );

  let latestHumanIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;
    if (msg.kind === "human" && !msg.hiddenReason) {
      latestHumanIdx = i;
      break;
    }
  }
  if (latestHumanIdx < 0) return [];

  const latestAttachments = usableAttachmentsOf(messages[latestHumanIdx]!);
  if (latestAttachments.length > 0) {
    return latestAttachments.slice(0, MAX_CURRENT_TURN_ROOM_ATTACHMENTS);
  }

  const floor = Math.max(0, latestHumanIdx - FOLLOWUP_ATTACHMENT_LOOKBACK_MESSAGES);
  for (let i = latestHumanIdx - 1; i >= floor; i -= 1) {
    const msg = messages[i]!;
    if (msg.kind !== "human" || msg.hiddenReason) continue;
    const recentAttachments = usableAttachmentsOf(msg);
    if (recentAttachments.length > 0) {
      return recentAttachments.slice(0, MAX_FOLLOWUP_TURN_ROOM_ATTACHMENTS);
    }
  }
  return [];
}

export function selectRoomTurnImageAttachments(
  messages: ReadonlyArray<BotRoomMessage>,
): ReadonlyArray<ChatImageAttachment> {
  return selectRoomTurnAttachments(messages).filter(
    (attachment): attachment is ChatImageAttachment => attachment.type === "image",
  );
}

function parseMessageMetadata(raw: string): RoomMessageMetadata {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as RoomMessageMetadata;
  } catch {
    return {};
  }
}

function toDialogueMessage(
  row: MessageRow,
  legacyWorkById?: ReadonlyMap<string, LegacyWorkOutputRow>,
): BotRoomMessage {
  const meta = parseMessageMetadata(row.metadataJson);
  const attachments =
    Array.isArray(meta.attachments) && meta.attachments.length > 0
      ? Option.getOrElse(decodeRoomMessageAttachments(meta.attachments), () => [])
      : [];

  let text = row.kind === "bot" ? stripLegacyRoomProtocolArtifacts(row.text) : row.text;
  let workThreadId = meta.workThreadId ?? null;
  const workStepCount =
    typeof meta.workStepCount === "number" && Number.isFinite(meta.workStepCount)
      ? Math.max(0, Math.floor(meta.workStepCount))
      : undefined;
  let workStartedAt = meta.workStartedAt ?? null;
  let workCompletedAt = meta.workCompletedAt ?? null;

  // Upgrade historical truncated 240-char delivery stubs in existing SQLite DBs to their full saved report.
  if (row.kind === "bot" && meta.workId && legacyWorkById) {
    const legacyWork = legacyWorkById.get(meta.workId);
    if (legacyWork) {
      const fullOut = legacyWork.output ? stripLegacyRoomProtocolArtifacts(legacyWork.output) : "";
      if (fullOut.length > 0 && (fullOut.length >= text.length || text.includes("点上面任务条"))) {
        text = fullOut;
      }
      if (!workThreadId && legacyWork.threadId) {
        workThreadId = ThreadId.make(legacyWork.threadId);
      }
      if (!workStartedAt && legacyWork.startedAt) {
        workStartedAt = legacyWork.startedAt;
      }
      if (!workCompletedAt && legacyWork.completedAt) {
        workCompletedAt = legacyWork.completedAt;
      }
    }
  }

  return {
    id: TrimmedNonEmptyString.make(row.id),
    roomId: BotRoomId.make(row.roomId),
    seq: row.seq,
    kind: row.kind as BotRoomMessageKind,
    authorBotId: row.authorBotId ? TaskAgentId.make(row.authorBotId) : null,
    authorName: row.authorName,
    authorSlug: row.authorSlug,
    text,
    ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
    ...(Array.isArray(meta.mentionedBotIds) && meta.mentionedBotIds.length > 0
      ? { mentionedBotIds: meta.mentionedBotIds.map((id) => TaskAgentId.make(id)) }
      : {}),
    ...(workThreadId ? { workThreadId } : {}),
    ...(workStepCount !== undefined ? { workStepCount } : {}),
    ...(workStartedAt ? { workStartedAt: IsoDateTime.make(workStartedAt) } : {}),
    ...(workCompletedAt ? { workCompletedAt: IsoDateTime.make(workCompletedAt) } : {}),
    ...(row.hiddenReason !== null ? { hiddenReason: row.hiddenReason } : {}),
    createdAt: IsoDateTime.make(row.createdAt),
  };
}

export interface BotRoomChangeEvent {
  readonly roomId: BotRoomId;
  readonly kind:
    | "created"
    | "updated"
    | "removed"
    | "members_changed"
    | "message_appended"
    | "turn_started"
    | "turn_ended"
    | "stopped";
}

export interface BotRoomServiceShape {
  readonly list: Effect.Effect<ReadonlyArray<BotRoomSummary>, TaskError>;
  readonly subscribeChanges: Stream.Stream<BotRoomChangeEvent>;
  readonly get: (input: {
    readonly roomId: BotRoomId;
    readonly limit?: number | undefined;
  }) => Effect.Effect<BotRoomDetail | null, TaskError>;
  readonly create: (input: BotRoomCreateInput) => Effect.Effect<BotRoomDetail, TaskError>;
  readonly update: (input: BotRoomUpdateInput) => Effect.Effect<BotRoomSummary, TaskError>;
  readonly remove: (roomId: BotRoomId) => Effect.Effect<void, TaskError>;
  readonly addMember: (
    input: BotRoomMemberMutationInput,
  ) => Effect.Effect<BotRoomSummary, TaskError>;
  readonly removeMember: (input: {
    readonly roomId: BotRoomId;
    readonly botId: TaskAgentId;
  }) => Effect.Effect<BotRoomSummary, TaskError>;
  readonly sendMessage: (input: BotRoomSendMessageInput) => Effect.Effect<BotRoomDetail, TaskError>;
  readonly stop: (roomId: BotRoomId) => Effect.Effect<{ readonly stoppedCount: number }, TaskError>;
  readonly pause: (input: {
    readonly roomId: BotRoomId;
    readonly reason?: string | undefined;
  }) => Effect.Effect<BotRoomSummary, TaskError>;
  readonly resume: (roomId: BotRoomId) => Effect.Effect<BotRoomSummary, TaskError>;
  readonly pinDecision: (
    input: BotRoomPinDecisionInput,
  ) => Effect.Effect<BotRoomMessage, TaskError>;
  readonly dispatch: (input: BotRoomDispatchInput) => Effect.Effect<BotRoomWork, TaskError>;
  readonly actOnWork: (input: BotRoomWorkActionInput) => Effect.Effect<BotRoomWork, TaskError>;
  readonly dispatchProposal: (
    input: BotRoomProposalActionInput,
  ) => Effect.Effect<BotRoomMessage, TaskError>;
  readonly dismissProposal: (
    input: BotRoomProposalActionInput,
  ) => Effect.Effect<BotRoomMessage, TaskError>;
  /** Deterministically waits until the room's active conversation runner reaches idle. */
  readonly waitForIdle: (roomId: BotRoomId) => Effect.Effect<void>;
  /** Startup recovery: reconciles interrupted room conversation turns. */
  readonly recover: Effect.Effect<void, TaskError>;
}

export class BotRoomService extends Context.Service<BotRoomService, BotRoomServiceShape>()(
  "evie/BotRoomService",
) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const crypto = yield* SecureRandom.SecureRandom;
  const bots = yield* BotService;
  const repository = yield* TaskRepository;
  const voiceOpt = yield* Effect.serviceOption(BotVoiceService);
  const projectsOpt = yield* Effect.serviceOption(ProjectStoreV2);
  const gitOpt = yield* Effect.serviceOption(GitManager);
  const threadsOpt = yield* Effect.serviceOption(ThreadManagementService);
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  const pathOpt = yield* Effect.serviceOption(Path.Path);
  const serverConfigOpt = yield* Effect.serviceOption(ServerConfig);
  const documentsOpt = yield* Effect.serviceOption(DocumentText);
  const providerRegistryOpt = yield* Effect.serviceOption(ProviderRegistry);

  const slots = new Map<string, RoomRuntimeSlot>();
  const roomChanges = yield* PubSub.unbounded<BotRoomChangeEvent>();
  const notifyRoomChanged = (event: BotRoomChangeEvent) =>
    PubSub.publish(roomChanges, event).pipe(Effect.asVoid);
  const subscribeChanges: Stream.Stream<BotRoomChangeEvent> = Stream.fromPubSub(roomChanges);

  const getSlot = (roomId: string, initialGeneration = 0): RoomRuntimeSlot => {
    let slot = slots.get(roomId);
    if (!slot) {
      slot = createRuntimeSlot(initialGeneration);
      slots.set(roomId, slot);
    }
    return slot;
  };

  const notifyIdleWaiters = (slot: RoomRuntimeSlot) => {
    if (
      slot.activeFibers.size === 0 &&
      slot.phase === "idle" &&
      slot.activeTurns.size === 0 &&
      slot.idleWaiters.length > 0
    ) {
      const waiters = slot.idleWaiters.splice(0);
      for (const deferred of waiters) {
        Deferred.doneUnsafe(deferred, Exit.void);
      }
    }
  };

  const markRoomInFlight = Effect.fn("BotRoomService.markRoomInFlight")(function* (
    roomId: BotRoomId,
    checkpoint: RoomInFlightCheckpoint,
  ) {
    const at = yield* nowIso;
    const payloadJson = JSON.stringify(checkpoint);
    yield* sql`
      UPDATE bot_rooms
      SET in_flight_since = ${at}, in_flight_payload_json = ${payloadJson}
      WHERE id = ${roomId}
    `.pipe(Effect.orElseSucceed(() => undefined));
  });

  const clearRoomInFlight = Effect.fn("BotRoomService.clearRoomInFlight")(function* (
    roomId: BotRoomId,
  ) {
    yield* sql`
      UPDATE bot_rooms
      SET in_flight_since = NULL, in_flight_payload_json = NULL
      WHERE id = ${roomId}
    `.pipe(Effect.orElseSucceed(() => undefined));
  });

  const preemptRoom = Effect.fn("BotRoomService.preemptRoom")(function* (roomId: BotRoomId) {
    const slot = getSlot(roomId);
    const activeTurnThreadIds = [...slot.activeTurns.values()].map((turn) => turn.threadId);
    slot.generation += 1;
    slot.phase = "idle";
    slot.thinkingBotIds.clear();
    slot.activeTurns.clear();
    slot.queuedBotIds = [];
    slot.fanoutCompleted = 0;
    slot.fanoutTotal = 0;
    slot.chainTurns = 0;
    const fibers = [...slot.activeFibers];
    slot.activeFibers.clear();
    yield* sql`
      UPDATE bot_rooms
      SET generation = ${slot.generation}, in_flight_since = NULL, in_flight_payload_json = NULL
      WHERE id = ${roomId}
    `.pipe(Effect.orElseSucceed(() => undefined));
    if (
      Option.isSome(threadsOpt) &&
      typeof threadsOpt.value.forceStopThread === "function" &&
      activeTurnThreadIds.length > 0
    ) {
      yield* Effect.forEach(
        activeTurnThreadIds,
        (threadId) => threadsOpt.value.forceStopThread({ threadId }).pipe(Effect.ignore),
        { concurrency: "unbounded" },
      );
    }
    if (fibers.length > 0) {
      yield* Effect.forEach(fibers, (fiber) => Fiber.interrupt(fiber), {
        concurrency: "unbounded",
      });
    }
    notifyIdleWaiters(slot);
    const stoppedCount = Math.max(fibers.length, activeTurnThreadIds.length);
    if (stoppedCount > 0) {
      yield* notifyRoomChanged({ roomId, kind: "stopped" });
    }
    return stoppedCount;
  });

  const loadRoomRow = Effect.fn("BotRoomService.loadRoomRow")(function* (roomId: BotRoomId) {
    const rows = yield* sql<RoomRow>`
      SELECT id, title, description,
             lead_bot_id AS "leadBotId",
             moderator_wrap_up AS "moderatorWrapUp",
             auto_continue AS "autoContinue",
             lead_first AS "leadFirst",
             fast_chat AS "fastChat",
             in_flight_since AS "inFlightSince",
             in_flight_payload_json AS "inFlightPayloadJson",
             context_refs_json AS "contextRefsJson",
             max_chain_turns AS "maxChainTurns",
             budget_usd AS "budgetUsd",
             spent_usd AS "spentUsd",
             paused,
             pause_reason AS "pauseReason",
             generation,
             created_at AS "createdAt",
             updated_at AS "updatedAt"
      FROM bot_rooms
      WHERE id = ${roomId} AND archived_at IS NULL
      LIMIT 1
    `;
    return rows[0] ?? null;
  });

  const loadMembers = Effect.fn("BotRoomService.loadMembers")(function* (
    roomId: BotRoomId,
    botMap: ReadonlyMap<string, Bot>,
  ) {
    const rows = yield* sql<MemberRow>`
      SELECT m.room_id AS "roomId",
             m.bot_id AS "botId",
             m.role,
             m.enabled,
             m.joined_at AS "joinedAt",
             r.lead_bot_id AS "roomLeadBotId"
      FROM bot_room_members m
      LEFT JOIN bot_rooms r ON r.id = m.room_id
      WHERE m.room_id = ${roomId}
      ORDER BY CASE WHEN r.lead_bot_id IS NOT NULL AND m.bot_id = r.lead_bot_id THEN 0
                    WHEN r.lead_bot_id IS NULL AND m.role = 'lead' THEN 0
                    ELSE 1 END ASC,
               m.joined_at ASC,
               m.rowid ASC
    `;
    const out: BotRoomMemberView[] = [];
    for (const row of rows) {
      const bot = botMap.get(row.botId);
      if (!bot) continue;
      const effectiveRole: BotRoomMemberRole =
        row.roomLeadBotId !== null
          ? row.botId === row.roomLeadBotId
            ? "lead"
            : row.role === "reviewer"
              ? "reviewer"
              : "member"
          : row.role === "lead" || row.role === "reviewer" || row.role === "member"
            ? row.role
            : "member";
      out.push({
        botId: bot.agent.id,
        name: TrimmedNonEmptyString.make(bot.agent.name),
        slug: TrimmedNonEmptyString.make(botSlugFor(bot)),
        role: effectiveRole,
        enabled: row.enabled === 1 && bot.agent.enabled && bot.agent.archivedAt === null,
        joinedAt: IsoDateTime.make(row.joinedAt),
      });
    }
    return out;
  });

  const persistRoomAttachments = Effect.fn("BotRoomService.persistRoomAttachments")(function* (
    roomId: BotRoomId,
    uploads: ReadonlyArray<BotRoomSendMessageAttachment> | undefined,
  ): Effect.fn.Return<ReadonlyArray<ChatImageAttachment | ChatFileAttachment>, TaskError> {
    if (!uploads || uploads.length === 0) return [];
    if (uploads.length > BOT_ROOM_MAX_MESSAGE_ATTACHMENTS) {
      return yield* new TaskError({
        message: `A room message can include at most ${BOT_ROOM_MAX_MESSAGE_ATTACHMENTS} attachments.`,
        code: "bot_room_too_many_attachments",
      });
    }
    if (Option.isNone(serverConfigOpt) || Option.isNone(fsOpt) || Option.isNone(pathOpt)) {
      return yield* new TaskError({
        message: "Attachment storage is unavailable in this server runtime.",
        code: "bot_room_attachment_storage_unavailable",
      });
    }
    const attachmentsDir = serverConfigOpt.value.attachmentsDir;
    const fs = fsOpt.value;
    const path = pathOpt.value;
    yield* fs.makeDirectory(attachmentsDir, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new TaskError({
            message: "Could not prepare attachment storage directory.",
            cause,
          }),
      ),
    );

    const persistedList: Array<ChatImageAttachment | ChatFileAttachment> = [];
    for (const upload of uploads) {
      if ("dataUrl" in upload) {
        const parsed = parseBase64DataUrl(upload.dataUrl);
        if (parsed === null || parsed.mimeType !== upload.mimeType.toLowerCase()) {
          return yield* new TaskError({
            message: `Attachment ${upload.name} has an invalid image payload.`,
            code: "bot_room_invalid_attachment",
          });
        }
        const bytes = yield* Effect.fromResult(Base64.decode(parsed.base64)).pipe(
          Effect.mapError(
            (cause) =>
              new TaskError({
                message: `Attachment ${upload.name} is not valid base64.`,
                code: "bot_room_invalid_attachment",
                cause,
              }),
          ),
        );
        if (
          bytes.byteLength !== upload.sizeBytes ||
          bytes.byteLength > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
        ) {
          return yield* new TaskError({
            message: `Attachment ${upload.name} size does not match its payload.`,
            code: "bot_room_invalid_attachment",
          });
        }
        const rawId = createAttachmentId(roomId);
        if (rawId === null) {
          return yield* new TaskError({
            message: "Could not allocate an attachment identifier.",
          });
        }
        const persisted: ChatImageAttachment = {
          type: "image",
          id: ChatAttachmentId.make(rawId),
          name: upload.name,
          mimeType: upload.mimeType,
          sizeBytes: bytes.byteLength,
          ...(upload.source ? { source: upload.source } : {}),
        };
        const relative = attachmentRelativePath(persisted);
        if (!relative) {
          return yield* new TaskError({
            message: `Unsupported image format for ${upload.name}.`,
            code: "bot_room_invalid_attachment",
          });
        }
        yield* fs.writeFile(path.join(attachmentsDir, relative), bytes).pipe(
          Effect.mapError(
            (cause) =>
              new TaskError({
                message: `Could not persist attachment ${upload.name}.`,
                cause,
              }),
          ),
        );
        persistedList.push(persisted);
        continue;
      }

      const isPending =
        parseThreadSegmentFromAttachmentId(upload.id) === PENDING_ATTACHMENT_THREAD_SEGMENT;
      if (!isPending) {
        const existingPath = resolveAttachmentPath({ attachmentsDir, attachment: upload });
        if (!existingPath) {
          return yield* new TaskError({
            message: `Attachment ${upload.name} has an invalid path.`,
            code: "bot_room_invalid_attachment",
          });
        }
        const info = yield* fs.stat(existingPath).pipe(
          Effect.mapError(
            (cause) =>
              new TaskError({
                message: `Attachment ${upload.name} could not be found.`,
                code: "bot_room_invalid_attachment",
                cause,
              }),
          ),
        );
        if (Number(info.size) !== upload.sizeBytes) {
          return yield* new TaskError({
            message: `Attachment ${upload.name} size does not match stored file.`,
            code: "bot_room_invalid_attachment",
          });
        }
        persistedList.push(upload);
        continue;
      }

      const claim = planAttachmentClaim({
        attachmentsDir,
        threadId: roomId,
        attachmentId: upload.id,
      });
      if (!claim.ok) {
        return yield* new TaskError({
          message: `Attachment ${upload.name} cannot be sent: ${claim.reason}.`,
          code: "bot_room_invalid_attachment",
        });
      }
      const info = yield* fs.stat(claim.currentPath).pipe(
        Effect.mapError(
          (cause) =>
            new TaskError({
              message: `Attachment ${upload.name} cannot be sent: attachment not found.`,
              cause,
            }),
        ),
      );
      if (Number(info.size) !== upload.sizeBytes) {
        return yield* new TaskError({
          message: `Attachment ${upload.name} cannot be sent: stored size does not match.`,
          code: "bot_room_invalid_attachment",
        });
      }
      const normalizedName =
        upload.type === "file" && isSvgAttachment(upload) && !/\.svg$/i.test(upload.name)
          ? `${upload.name}.svg`
          : upload.name;
      const normalized: ChatImageAttachment | ChatFileAttachment = {
        ...upload,
        id: ChatAttachmentId.make(claim.finalId),
        name: normalizedName,
        mimeType: upload.mimeType.toLowerCase(),
      };
      const expectedPath = resolveAttachmentPath({ attachmentsDir, attachment: normalized });
      if (expectedPath !== claim.finalPath) {
        return yield* new TaskError({
          message: `Attachment ${upload.name} cannot be sent: attachment type does not match the upload.`,
          code: "bot_room_invalid_attachment",
        });
      }
      yield* fs.copyFile(claim.currentPath, claim.finalPath).pipe(
        Effect.mapError(
          (cause) =>
            new TaskError({
              message: `Could not claim attachment ${upload.name} for this room.`,
              cause,
            }),
        ),
      );
      const pendingSidecar = extractedTextPath(claim.currentPath);
      if (yield* fs.exists(pendingSidecar).pipe(Effect.orElseSucceed(() => false))) {
        yield* fs
          .copyFile(pendingSidecar, extractedTextPath(claim.finalPath))
          .pipe(Effect.orElseSucceed(() => undefined));
      } else if (Option.isSome(documentsOpt)) {
        yield* documentsOpt.value
          .ensure(claim.finalPath)
          .pipe(Effect.orElseSucceed(() => undefined));
      }
      persistedList.push(normalized);
    }
    return persistedList;
  });

  const buildTurnFileContextDigest = Effect.fn("BotRoomService.buildTurnFileContextDigest")(
    function* (files: ReadonlyArray<ChatFileAttachment>): Effect.fn.Return<string> {
      if (files.length === 0 || Option.isNone(serverConfigOpt) || Option.isNone(fsOpt)) {
        return "";
      }
      const attachmentsDir = serverConfigOpt.value.attachmentsDir;
      const fs = fsOpt.value;
      const decoder = new TextDecoder("utf-8", { fatal: false });
      const blocks: string[] = [];
      let totalChars = 0;

      for (const file of files) {
        const filePath = resolveAttachmentPath({ attachmentsDir, attachment: file });
        if (!filePath) continue;
        let excerpt = "";
        const sidecar = extractedTextPath(filePath);
        const sidecarExists = yield* fs.exists(sidecar).pipe(Effect.orElseSucceed(() => false));
        if (sidecarExists) {
          const text = yield* fs.readFileString(sidecar).pipe(Effect.orElseSucceed(() => ""));
          excerpt = text.trim();
        } else if (file.sizeBytes <= TURN_FILE_INLINE_READ_MAX_BYTES) {
          const bytes = yield* fs.readFile(filePath).pipe(Effect.orElseSucceed(() => null));
          if (bytes && !bytes.includes(0)) {
            excerpt = decoder.decode(bytes).trim();
          }
        }
        const remaining = Math.max(0, TURN_FILE_TOTAL_EXCERPT_MAX_CHARS - totalChars);
        const cap = Math.min(TURN_FILE_EXCERPT_MAX_CHARS, remaining);
        const clipped =
          excerpt.length > cap && cap > 0
            ? `${excerpt.slice(0, cap)}\n… (truncated; read full file at ${filePath})`
            : cap > 0
              ? excerpt
              : "";
        totalChars += clipped.length;
        const header = `- "${file.name}" (${file.mimeType}, ${file.sizeBytes} bytes, saved at: ${filePath})`;
        blocks.push(clipped ? `${header}\n${clipped}` : header);
      }

      if (blocks.length === 0) return "";
      return `Attached files in this turn:\n${blocks.join("\n\n")}`;
    },
  );

  const loadLastPreview = Effect.fn("BotRoomService.loadLastPreview")(function* (
    roomId: BotRoomId,
  ) {
    const rows = yield* sql<{ readonly text: string; readonly metadataJson: string }>`
      SELECT text, metadata_json AS "metadataJson" FROM bot_room_messages
      WHERE room_id = ${roomId}
        AND hidden_reason IS NULL
        AND kind IN ('human', 'bot', 'system', 'decision')
        AND (text <> '' OR metadata_json LIKE '%"attachments":%')
      ORDER BY seq DESC
      LIMIT 1
    `;
    const latest = rows[0];
    if (!latest) return null;
    const text = stripLegacyRoomProtocolArtifacts(latest.text).replace(/\s+/gu, " ").trim();
    if (text) {
      return text.length > 100 ? `${text.slice(0, 99)}…` : text;
    }
    const meta = parseMessageMetadata(latest.metadataJson);
    const items = Array.isArray(meta.attachments) ? meta.attachments : [];
    const count = items.length;
    if (count === 0) return null;
    const imageCount = items.filter((item) => item?.type === "image").length;
    const fileCount = items.filter((item) => item?.type === "file").length;
    if (imageCount === count) return count > 1 ? `[Image ×${count}]` : "[Image]";
    if (fileCount === count) return count > 1 ? `[File ×${count}]` : "[File]";
    return count > 1 ? `[Attachment ×${count}]` : "[Attachment]";
  });

  const buildSummary = Effect.fn("BotRoomService.buildSummary")(function* (
    row: RoomRow,
    botMap: ReadonlyMap<string, Bot>,
  ) {
    const roomId = BotRoomId.make(row.id);
    const members = yield* loadMembers(roomId, botMap);
    const preview = yield* loadLastPreview(roomId);
    const slot = slots.get(row.id);
    return {
      id: roomId,
      title: TrimmedNonEmptyString.make(row.title),
      description: row.description,
      leadBotId: row.leadBotId ? TaskAgentId.make(row.leadBotId) : null,
      moderatorWrapUp: false,
      autoContinue: true,
      leadFirst: row.leadBotId !== null,
      fastChat: row.fastChat !== 0,
      contextRefs: parseContextRefs(row.contextRefsJson),
      maxChainTurns: row.maxChainTurns,
      budgetUsd: row.budgetUsd,
      spentUsd: Math.round(row.spentUsd * 10_000) / 10_000,
      paused: row.paused === 1,
      pauseReason: row.pauseReason,
      members,
      runtime: toRuntimeState(slot),
      lastMessagePreview: preview,
      createdAt: IsoDateTime.make(row.createdAt),
      updatedAt: IsoDateTime.make(row.updatedAt),
    } satisfies BotRoomSummary;
  });

  const loadMessages = Effect.fn("BotRoomService.loadMessages")(function* (
    roomId: BotRoomId,
    limit = 120,
  ) {
    const bounded = Math.max(1, Math.min(limit, 300));
    const rows = yield* sql<MessageRow>`
      SELECT id, room_id AS "roomId", seq, kind,
             author_bot_id AS "authorBotId",
             author_name AS "authorName",
             author_slug AS "authorSlug",
             text, metadata_json AS "metadataJson",
             hidden_reason AS "hiddenReason",
             created_at AS "createdAt"
      FROM bot_room_messages
      WHERE room_id = ${roomId}
        AND hidden_reason IS NULL
        AND kind IN ('human', 'bot', 'system', 'decision')
      ORDER BY seq DESC
      LIMIT ${bounded}
    `;
    const ordered = rows.toReversed();
    const hasLegacyWorkRef = ordered.some(
      (row) => row.kind === "bot" && row.metadataJson.includes('"workId"'),
    );
    let legacyMap: ReadonlyMap<string, LegacyWorkOutputRow> | undefined;
    if (hasLegacyWorkRef) {
      const workRows = yield* sql<LegacyWorkOutputRow>`
        SELECT id, output, thread_id AS "threadId",
               started_at AS "startedAt", completed_at AS "completedAt"
        FROM bot_room_works
        WHERE room_id = ${roomId}
      `.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<LegacyWorkOutputRow>));
      if (workRows.length > 0) {
        legacyMap = new Map(workRows.map((w) => [w.id, w]));
      }
    }
    return ordered
      .map((row) => toDialogueMessage(row, legacyMap))
      .filter(
        (msg) => msg.kind !== "bot" || msg.text.length > 0 || (msg.attachments?.length ?? 0) > 0,
      );
  });

  const loadDecisions = Effect.fn("BotRoomService.loadDecisions")(function* (roomId: BotRoomId) {
    const rows = yield* sql<MessageRow>`
      SELECT id, room_id AS "roomId", seq, kind,
             author_bot_id AS "authorBotId",
             author_name AS "authorName",
             author_slug AS "authorSlug",
             text, metadata_json AS "metadataJson",
             hidden_reason AS "hiddenReason",
             created_at AS "createdAt"
      FROM bot_room_messages
      WHERE room_id = ${roomId} AND kind = 'decision'
      ORDER BY seq DESC
      LIMIT 30
    `;
    return rows.map((row) => toDialogueMessage(row));
  });

  const appendMessage = Effect.fn("BotRoomService.appendMessage")(function* (input: {
    readonly roomId: BotRoomId;
    readonly kind: "human" | "bot" | "system" | "decision";
    readonly authorBotId: TaskAgentId | null;
    readonly authorName: string;
    readonly authorSlug: string | null;
    readonly text: string;
    readonly metadata?: Record<string, unknown> | undefined;
    readonly hiddenReason?: string | null | undefined;
  }) {
    const slot = getSlot(input.roomId);
    return yield* slot.writeLock.withPermits(1)(
      Effect.gen(function* () {
        const at = yield* nowIso;
        const id = TrimmedNonEmptyString.make(`rmsg-${yield* crypto.uuidV4()}`);
        const [seqRow] = yield* sql<{ readonly nextSeq: number }>`
          SELECT COALESCE(MAX(seq), 0) + 1 AS "nextSeq"
          FROM bot_room_messages
          WHERE room_id = ${input.roomId}
        `;
        const seq = seqRow?.nextSeq ?? 1;
        const metadataJson = JSON.stringify(input.metadata ?? {});
        yield* sql`
          INSERT INTO bot_room_messages (
            id, room_id, seq, kind, author_bot_id, author_name, author_slug,
            text, metadata_json, hidden_reason, created_at
          ) VALUES (
            ${id}, ${input.roomId}, ${seq}, ${input.kind},
            ${input.authorBotId}, ${input.authorName}, ${input.authorSlug},
            ${input.text}, ${metadataJson}, ${input.hiddenReason ?? null}, ${at}
          )
        `;
        yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.roomId}`;
        const created = toDialogueMessage({
          id,
          roomId: input.roomId,
          seq,
          kind: input.kind,
          authorBotId: input.authorBotId,
          authorName: input.authorName,
          authorSlug: input.authorSlug,
          text: input.text,
          metadataJson,
          hiddenReason: input.hiddenReason ?? null,
          createdAt: at,
        });
        yield* notifyRoomChanged({ roomId: input.roomId, kind: "message_appended" });
        return created;
      }),
    );
  });

  const recordSpend = Effect.fn("BotRoomService.recordSpend")(function* (
    roomId: BotRoomId,
    deltaUsd: number,
  ) {
    const slot = getSlot(roomId);
    return yield* slot.writeLock.withPermits(1)(
      Effect.gen(function* () {
        const safeDelta = Math.max(0.0001, deltaUsd);
        yield* sql`
          UPDATE bot_rooms
          SET spent_usd = spent_usd + ${safeDelta}
          WHERE id = ${roomId}
        `;
        const [row] = yield* sql<{
          readonly spentUsd: number;
          readonly budgetUsd: number | null;
        }>`
          SELECT spent_usd AS "spentUsd", budget_usd AS "budgetUsd"
          FROM bot_rooms WHERE id = ${roomId} LIMIT 1
        `;
        return row ?? { spentUsd: safeDelta, budgetUsd: null };
      }),
    );
  });

  const buildContextDigest = Effect.fn("BotRoomService.buildContextDigest")(function* (
    refs: ReadonlyArray<BotRoomContextRef>,
  ) {
    if (refs.length === 0) return "";
    const sections: string[] = [];
    for (const ref of refs) {
      if (ref.kind === "project" && Option.isSome(projectsOpt)) {
        const shell = yield* projectsOpt.value
          .getShell(ProjectId.make(ref.id))
          .pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isSome(shell)) {
          let statusLine = `workspace=${shell.value.workspaceRoot}`;
          if (Option.isSome(gitOpt)) {
            const st = yield* gitOpt.value
              .status({ cwd: shell.value.workspaceRoot })
              .pipe(Effect.orElseSucceed(() => null));
            if (st) {
              statusLine += `, ref=${st.refName ?? "detached"}, dirty=${st.hasWorkingTreeChanges}`;
            }
          }
          sections.push(`- Project "${ref.label}": ${statusLine}`);
        }
      } else if (ref.kind === "file" && Option.isSome(fsOpt)) {
        let filePath = ref.id;
        if (ref.projectId && Option.isSome(projectsOpt) && Option.isSome(pathOpt)) {
          const shell = yield* projectsOpt.value
            .getShell(ref.projectId)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isSome(shell) && !pathOpt.value.isAbsolute(filePath)) {
            filePath = pathOpt.value.resolve(shell.value.workspaceRoot, filePath);
          }
        }
        const content = yield* fsOpt.value
          .readFileString(filePath)
          .pipe(Effect.orElseSucceed(() => null));
        if (content !== null) {
          const clipped =
            content.length > CONTEXT_FILE_BUDGET_BYTES
              ? `${content.slice(0, CONTEXT_FILE_BUDGET_BYTES)}\n…(truncated)`
              : content;
          sections.push(`- File "${ref.label}" (${ref.id}):\n${clipped}`);
        }
      } else if (ref.kind === "thread" && Option.isSome(threadsOpt)) {
        const rec = yield* threadsOpt.value
          .getThreadRecords(ThreadId.make(ref.id), ["messages"])
          .pipe(Effect.orElseSucceed(() => null));
        if (rec) {
          const tail = rec.messages
            .slice(-4)
            .map((m) => `  [${m.role}]: ${m.text.replace(/\s+/gu, " ").slice(0, 200)}`)
            .join("\n");
          sections.push(`- Thread "${ref.label}" (${ref.id}):\n${tail}`);
        }
      } else if (ref.kind === "task") {
        const taskOpt = yield* repository
          .getById({ id: TaskId.make(ref.id) })
          .pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isSome(taskOpt)) {
          const t = taskOpt.value;
          sections.push(
            `- Task "${t.title}" [${t.status}]: ${(t.description ?? "").slice(0, 260)}`,
          );
        }
      }
    }
    const joined = sections.join("\n");
    return joined.length > CONTEXT_DIGEST_MAX_CHARS
      ? `${joined.slice(0, CONTEXT_DIGEST_MAX_CHARS)}…`
      : joined;
  });

  const resolveTurnWorkspace = Effect.fn("BotRoomService.resolveTurnWorkspace")(function* (
    bot: Bot,
    refs: ReadonlyArray<BotRoomContextRef>,
  ) {
    let runProjectId = bot.projectId;
    if (Option.isNone(projectsOpt)) {
      return { runProjectId, workspaceNote: "" };
    }
    const projects = projectsOpt.value;
    for (const ref of refs) {
      if (ref.kind !== "project") continue;
      const candidateId = ProjectId.make(ref.id);
      const shell = yield* projects
        .getShell(candidateId)
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isSome(shell)) {
        runProjectId = candidateId;
        break;
      }
    }

    const [activeOpt, botOpt] = yield* Effect.all([
      projects.getShell(runProjectId).pipe(Effect.orElseSucceed(() => Option.none())),
      runProjectId === bot.projectId
        ? Effect.succeedNone
        : projects.getShell(bot.projectId).pipe(Effect.orElseSucceed(() => Option.none())),
    ]);
    const activeShell = Option.isSome(activeOpt) ? activeOpt.value : null;
    const botShell =
      runProjectId === bot.projectId ? activeShell : Option.isSome(botOpt) ? botOpt.value : null;

    const lines: string[] = [];
    if (activeShell?.workspaceRoot) {
      lines.push(`- Active working directory: ${NodePath.resolve(activeShell.workspaceRoot)}`);
    }
    if (
      botShell?.workspaceRoot &&
      (!activeShell?.workspaceRoot ||
        NodePath.resolve(botShell.workspaceRoot) !== NodePath.resolve(activeShell.workspaceRoot))
    ) {
      lines.push(`- Your Bot workspace (reference): ${NodePath.resolve(botShell.workspaceRoot)}`);
    }
    const trackedFolders = Array.isArray(botShell?.trackedFolders) ? botShell.trackedFolders : [];
    for (const folder of trackedFolders) {
      if (!folder || typeof folder.path !== "string" || !folder.path.trim()) continue;
      const abs = NodePath.resolve(botShell?.workspaceRoot ?? "/", folder.path);
      const label =
        typeof folder.name === "string" && folder.name.trim() ? `${folder.name.trim()}: ` : "";
      lines.push(`- Mounted knowledge folder (${label}${abs})`);
    }
    return {
      runProjectId,
      workspaceNote: lines.join("\n"),
    };
  });

  const executeRealAgentTurn = Effect.fn("BotRoomService.executeRealAgentTurn")(function* (input: {
    readonly threads: ThreadManagementService["Service"];
    readonly roomId: BotRoomId;
    readonly roomRow: RoomRow;
    readonly slot: RoomRuntimeSlot;
    readonly bot: Bot;
    readonly refs: ReadonlyArray<BotRoomContextRef>;
    readonly fullTurnPrompt: string;
    readonly turnAttachments: ReadonlyArray<ChatImageAttachment | ChatFileAttachment>;
    readonly reasoningMode: BotRoomTurnReasoningMode;
  }) {
    const { threads } = input;
    const { runProjectId } = yield* resolveTurnWorkspace(input.bot, input.refs);
    const turnThreadId = ThreadId.make(`${ROOM_TURN_THREAD_PREFIX}${yield* crypto.uuidV4()}`);

    if (input.bot.agent.config.readOnly === true) {
      yield* markReadOnlyThread(turnThreadId);
    }

    const botChatSelection = yield* threads.getThreadRecords(input.bot.threadId, []).pipe(
      Effect.map((rec) => {
        const sel = rec.thread?.modelSelection;
        return sel && sel.instanceId && sel.model ? sel : undefined;
      }),
      Effect.orElseSucceed(() => undefined),
    );
    const baseSelection = botChatSelection ?? input.bot.agent.config.modelSelection;
    const providers =
      input.reasoningMode === "low" && Option.isSome(providerRegistryOpt)
        ? yield* providerRegistryOpt.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
        : undefined;
    const modelSelection =
      input.reasoningMode === "low"
        ? overrideBotReasoningSelection(baseSelection, providers, "low")
        : baseSelection;

    const runtimeMode = input.bot.agent.config.readOnly
      ? ("approval-required" as const)
      : (input.bot.agent.config.runtimeMode ?? ("full-access" as const));
    const interactionMode = input.bot.agent.config.interactionMode ?? ("default" as const);

    yield* threads
      .dispatch({
        type: "thread.create",
        createdBy: "agent",
        creationSource: "server",
        commandId: CommandId.make(`room-turn-create:${turnThreadId}`),
        threadId: turnThreadId,
        projectId: runProjectId,
        title: `${input.roomRow.title} · ${input.bot.agent.name}`,
        modelSelection,
        runtimeMode,
        interactionMode,
        branch: null,
        worktreePath: null,
        sidebarHidden: true,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new TaskError({
              message: `Couldn't start ${input.bot.agent.name}: ${cause instanceof Error ? cause.message : String(cause)}`,
              code: "bot_room_turn_start_failed",
              cause,
            }),
        ),
      );

    const startedAt = IsoDateTime.make(yield* nowIso);
    input.slot.activeTurns.set(input.bot.agent.id, {
      botId: input.bot.agent.id,
      threadId: turnThreadId,
      startedAt,
    });

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const settled = yield* Deferred.make<void>();
        yield* Stream.suspend(() => threads.streamDomainEvents).pipe(
          Stream.filter(
            (event) =>
              event.threadId === turnThreadId &&
              event.type === "run.updated" &&
              !isActiveRun(event.payload) &&
              event.payload.status !== "queued",
          ),
          Stream.take(1),
          Stream.runForEach(() => Deferred.succeed(settled, undefined).pipe(Effect.asVoid)),
          Effect.forkScoped,
        );

        yield* threads
          .sendToThread({
            projectId: runProjectId,
            commandId: CommandId.make(`room-turn-send:${turnThreadId}`),
            threadId: turnThreadId,
            messageId: MessageId.make(`room-turn-msg:${turnThreadId}`),
            text: input.fullTurnPrompt,
            attachments: [...input.turnAttachments],
            modelSelection,
            mode: "auto",
            createdBy: "agent",
            creationSource: "server",
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new TaskError({
                  message: `${input.bot.agent.name} couldn't start replying: ${cause instanceof Error ? cause.message : String(cause)}`,
                  code: "bot_room_turn_send_failed",
                  cause,
                }),
            ),
          );

        const initialRecords = yield* threads
          .getThreadRecords(turnThreadId, ["runs"])
          .pipe(Effect.option);
        if (Option.isSome(initialRecords)) {
          const runs = initialRecords.value.runs ?? [];
          if (runs.length > 0 && runs.every((r) => !isActiveRun(r) && r.status !== "queued")) {
            yield* Deferred.succeed(settled, undefined).pipe(Effect.ignore);
          }
        }

        const waited = yield* Deferred.await(settled).pipe(
          Effect.timeoutOption(Duration.millis(BOT_ROOM_AGENT_TURN_TIMEOUT_MS)),
        );
        if (Option.isNone(waited)) {
          yield* threads.forceStopThread({ threadId: turnThreadId }).pipe(Effect.ignore);
          return yield* new TaskError({
            message: `${input.bot.agent.name} timed out after ${Math.round(BOT_ROOM_AGENT_TURN_TIMEOUT_MS / 60_000)}m.`,
            code: "bot_room_turn_timeout",
          });
        }

        const completedAt = IsoDateTime.make(yield* nowIso);
        const records = yield* threads
          .getThreadRecords(turnThreadId, ["runs", "messages", "turnItems", "providerTurns"], {
            messageRoles: ["assistant"],
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new TaskError({
                  message: `Could not read ${input.bot.agent.name}'s reply.`,
                  cause,
                }),
            ),
          );

        const runs = records.runs ?? [];
        const latestRun = runs[runs.length - 1];
        let rawReply = "";
        if (latestRun) {
          rawReply = subagentResultForRun(
            {
              runs,
              messages: records.messages ?? [],
              turnItems: records.turnItems ?? [],
              providerTurns: records.providerTurns ?? [],
            },
            latestRun,
          ).text.trim();
        }
        if (!rawReply) {
          for (let idx = (records.messages ?? []).length - 1; idx >= 0; idx -= 1) {
            const msg = records.messages[idx]!;
            if (msg.role === "assistant" && msg.text.trim().length > 0) {
              rawReply = msg.text.trim();
              break;
            }
          }
        }

        if (!rawReply && latestRun?.status === "failed") {
          const errItem = (records.turnItems ?? []).findLast((item) => item.type === "error");
          const errMsg =
            (errItem && "message" in errItem && typeof errItem.message === "string"
              ? errItem.message.trim()
              : "") || `${input.bot.agent.name} failed during execution.`;
          return yield* new TaskError({
            message: errMsg,
            code: "bot_room_turn_failed",
          });
        }

        const estUsd = Math.max(
          0.0005,
          Math.round(
            ((input.fullTurnPrompt.length * 1.5 + rawReply.length * 6) / 3.5 / 1_000_000) * 10_000,
          ) / 10_000,
        );

        const turnStepCount = countRoomTurnActivitySteps(
          (records.turnItems ?? []) as ReadonlyArray<{
            readonly type: string;
            readonly [key: string]: unknown;
          }>,
        );

        return {
          text: rawReply,
          turnThreadId,
          turnStepCount,
          startedAt,
          completedAt,
          estimatedCostUsd: estUsd,
        };
      }),
    ).pipe(
      Effect.onInterrupt(() =>
        threads.forceStopThread({ threadId: turnThreadId }).pipe(Effect.ignore),
      ),
      Effect.ensuring(
        Effect.all([
          Effect.sync(() => {
            input.slot.activeTurns.delete(input.bot.agent.id);
          }),
          input.bot.agent.config.readOnly === true
            ? unmarkReadOnlyThread(turnThreadId)
            : Effect.void,
        ]).pipe(Effect.asVoid),
      ),
    );
  });

  const runBotTurn = Effect.fn("BotRoomService.runBotTurn")(function* (input: {
    readonly roomId: BotRoomId;
    readonly roomRow: RoomRow;
    readonly generation: number;
    readonly bot: Bot;
    readonly isLead: boolean;
    readonly allowHandoff: boolean;
    readonly isHandoffRelay: boolean;
    readonly members: ReadonlyArray<BotRoomMemberView>;
    readonly refs: ReadonlyArray<BotRoomContextRef>;
    readonly snapshotMessages: ReadonlyArray<BotRoomMessage>;
    readonly contextDigest: string;
  }) {
    const slot = getSlot(input.roomId);
    if (slot.generation !== input.generation) {
      return {
        botName: input.bot.agent.name,
        spoke: false,
        visibleText: "",
        errorMessage: null as string | null,
        errorCode: null as string | null,
        budgetExceeded: false,
      };
    }
    const canRunAgentThreads =
      Option.isSome(threadsOpt) && typeof threadsOpt.value.sendToThread === "function";
    if (!canRunAgentThreads && Option.isNone(voiceOpt)) {
      return {
        botName: input.bot.agent.name,
        spoke: false,
        visibleText: "",
        errorMessage: null as string | null,
        errorCode: null as string | null,
        budgetExceeded: false,
      };
    }

    const slug = botSlugFor(input.bot);
    slot.thinkingBotIds.add(input.bot.agent.id);

    return yield* Effect.gen(function* () {
      const allMemories =
        input.bot.memoryMode === "agent"
          ? []
          : yield* bots.memory(input.bot.agent.id).pipe(Effect.orElseSucceed(() => []));
      const latestHuman = [...input.snapshotMessages].reverse().find((m) => m.kind === "human");
      const relevantMemories = selectRelevantBotMemories({
        memories: allMemories,
        query: latestHuman?.text ?? input.roomRow.title,
        maxBotChars: 3_000,
      });

      const turnAttachments = selectRoomTurnAttachments(input.snapshotMessages);
      const turnImages = turnAttachments.filter(
        (attachment): attachment is ChatImageAttachment => attachment.type === "image",
      );
      const turnFiles = turnAttachments.filter(
        (attachment): attachment is ChatFileAttachment => attachment.type === "file",
      );
      const turnFileDigest = yield* buildTurnFileContextDigest(turnFiles);
      const effectiveContextDigest = [input.contextDigest.trim(), turnFileDigest]
        .filter(Boolean)
        .join("\n\n");
      const reasoningMode = resolveBotRoomTurnReasoningMode({
        fastChatEnabled: input.roomRow.fastChat !== 0,
        isHandoffRelay: input.isHandoffRelay,
        ownerText: stripHumanReplyQuoteHeader(latestHuman?.text ?? ""),
        attachmentCount: turnAttachments.length,
        memberTokens: input.members.flatMap((member) => [member.name, member.slug]),
      });

      const { workspaceNote } = yield* resolveTurnWorkspace(input.bot, input.refs);
      const systemPrompt = buildBotRoomSystemPrompt({
        roomTitle: input.roomRow.title,
        roomDescription: input.roomRow.description,
        bot: input.bot,
        botSlug: slug,
        isLead: input.isLead,
        allowHandoff: input.allowHandoff,
        members: input.members,
        memories: relevantMemories,
        contextDigest: effectiveContextDigest,
        workspaceNote,
      });

      const historyText = projectBotRoomHistory(
        input.snapshotMessages,
        input.bot.agent.id,
        "Owner",
      );
      const sinceOwner = formatRoomSinceOwner(input.snapshotMessages, input.bot.agent.id);

      let turnResult: {
        readonly text: string;
        readonly turnThreadId: ThreadId | null;
        readonly turnStepCount: number | null;
        readonly startedAt: IsoDateTime | null;
        readonly completedAt: IsoDateTime | null;
        readonly estimatedCostUsd: number;
      } | null = null;
      let errorMessage: string | null = null;
      let errorCode: string | null = null;

      if (Option.isSome(threadsOpt) && typeof threadsOpt.value.sendToThread === "function") {
        const fullTurnPrompt = buildBotRoomTurnPrompt({
          systemPrompt,
          historyText,
          sinceOwnerText: sinceOwner,
          botName: input.bot.agent.name,
          botSlug: slug,
        });
        const realOutcome = yield* executeRealAgentTurn({
          threads: threadsOpt.value,
          roomId: input.roomId,
          roomRow: input.roomRow,
          slot,
          bot: input.bot,
          refs: input.refs,
          fullTurnPrompt,
          turnAttachments,
          reasoningMode,
        }).pipe(Effect.result);

        if (realOutcome._tag === "Success") {
          turnResult = realOutcome.success;
        } else {
          errorMessage = realOutcome.failure.message;
          errorCode = realOutcome.failure.code ?? null;
          yield* Effect.logWarning("BotRoomService.runBotTurn agent turn failed", {
            roomId: input.roomId,
            botId: input.bot.agent.id,
            botName: input.bot.agent.name,
            code: errorCode,
            error: errorMessage,
          });
        }
      } else if (Option.isSome(voiceOpt)) {
        const userPrompt = [
          historyText,
          sinceOwner ? `\n${sinceOwner}` : "",
          `\nRespond now as ${input.bot.agent.name} (@${slug}), or output exactly (no output) to stay silent.`,
        ]
          .filter(Boolean)
          .join("\n");
        const voiceOutcome = yield* voiceOpt.value
          .speak({
            bot: input.bot,
            systemPrompt,
            userPrompt,
            ...(turnImages.length > 0 ? { attachments: turnImages } : {}),
            timeoutMs: BOT_ROOM_VOICE_TIMEOUT_MS,
            reasoningMode,
          })
          .pipe(Effect.result);

        if (voiceOutcome._tag === "Success") {
          turnResult = {
            text: voiceOutcome.success.text,
            turnThreadId: null,
            turnStepCount: 0,
            startedAt: null,
            completedAt: null,
            estimatedCostUsd: voiceOutcome.success.estimatedCostUsd,
          };
        } else {
          errorMessage = voiceOutcome.failure.message;
          errorCode = voiceOutcome.failure.code ?? null;
        }
      }

      if (slot.generation !== input.generation) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          visibleText: "",
          errorMessage: null as string | null,
          errorCode: null as string | null,
          budgetExceeded: false,
        };
      }

      const spend = yield* recordSpend(input.roomId, turnResult?.estimatedCostUsd ?? 0.0005);
      const budgetExceeded = spend.budgetUsd !== null && spend.spentUsd >= spend.budgetUsd;

      if (!turnResult) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          visibleText: "",
          errorMessage,
          errorCode,
          budgetExceeded,
        };
      }

      const cleaned = cleanBotRoomReply(turnResult.text);
      if (cleaned.passed) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          visibleText: "",
          errorMessage: null as string | null,
          errorCode: null as string | null,
          budgetExceeded,
        };
      }

      const currentLog = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
      if (slot.generation !== input.generation) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          visibleText: "",
          errorMessage: null as string | null,
          errorCode: null as string | null,
          budgetExceeded,
        };
      }

      const repeatedId = findRepeatedPeerMessageId(
        currentLog,
        input.bot.agent.id,
        cleaned.visibleText,
      );
      if (repeatedId !== null) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          visibleText: "",
          errorMessage: null as string | null,
          errorCode: null as string | null,
          budgetExceeded,
        };
      }

      const metadata: Record<string, unknown> = {};
      if (turnResult.turnThreadId) metadata.workThreadId = turnResult.turnThreadId;
      if (turnResult.turnStepCount !== null) metadata.workStepCount = turnResult.turnStepCount;
      if (turnResult.startedAt) metadata.workStartedAt = turnResult.startedAt;
      if (turnResult.completedAt) metadata.workCompletedAt = turnResult.completedAt;

      yield* appendMessage({
        roomId: input.roomId,
        kind: "bot",
        authorBotId: input.bot.agent.id,
        authorName: input.bot.agent.name,
        authorSlug: slug,
        text: cleaned.visibleText,
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
      });

      return {
        botName: input.bot.agent.name,
        spoke: true,
        visibleText: cleaned.visibleText,
        errorMessage: null as string | null,
        errorCode: null as string | null,
        budgetExceeded,
      };
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          slot.thinkingBotIds.delete(input.bot.agent.id);
          slot.activeTurns.delete(input.bot.agent.id);
        }),
      ),
    );
  });

  const runBotTurnWithRetry = Effect.fn("BotRoomService.runBotTurnWithRetry")(function* (input: {
    readonly roomId: BotRoomId;
    readonly roomRow: RoomRow;
    readonly generation: number;
    readonly bot: Bot;
    readonly isLead: boolean;
    readonly allowHandoff: boolean;
    readonly isHandoffRelay: boolean;
    readonly members: ReadonlyArray<BotRoomMemberView>;
    readonly refs: ReadonlyArray<BotRoomContextRef>;
    readonly snapshotMessages: ReadonlyArray<BotRoomMessage>;
    readonly contextDigest: string;
  }) {
    const slot = getSlot(input.roomId);
    const first = yield* runBotTurn(input);
    const shouldRetry =
      !first.spoke &&
      !first.budgetExceeded &&
      first.errorCode !== null &&
      RETRYABLE_TURN_ERROR_CODES.has(first.errorCode) &&
      slot.generation === input.generation;
    if (!shouldRetry) {
      return first;
    }

    yield* Effect.yieldNow;
    const latestRoom = yield* loadRoomRow(input.roomId);
    if (!latestRoom || latestRoom.paused === 1 || slot.generation !== input.generation) {
      return first;
    }
    const freshMessages = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
    if (slot.generation !== input.generation) {
      return first;
    }
    return yield* runBotTurn({
      ...input,
      roomRow: latestRoom,
      snapshotMessages: freshMessages,
    });
  });

  const pauseForBudget = Effect.fn("BotRoomService.pauseForBudget")(function* (
    roomId: BotRoomId,
    generation: number,
  ) {
    const slot = getSlot(roomId);
    if (slot.generation !== generation) return;
    const row = yield* loadRoomRow(roomId);
    if (!row || row.budgetUsd === null) return;
    const reason = `Budget limit reached ($${row.spentUsd.toFixed(4)} / $${row.budgetUsd.toFixed(2)})`;
    const at = yield* nowIso;
    yield* sql`
      UPDATE bot_rooms
      SET paused = 1, pause_reason = ${reason}, updated_at = ${at}
      WHERE id = ${roomId}
    `;
    yield* appendMessage({
      roomId,
      kind: "system",
      authorBotId: null,
      authorName: "Room",
      authorSlug: null,
      text: `${reason}. Increase the budget or resume when ready.`,
    });
  });

  // Pure-dialogue conversation runner with single-baton `@mention` relay and hop bounds.
  const runRoomTurn = Effect.fn("BotRoomService.runRoomTurn")(function* (input: {
    readonly roomId: BotRoomId;
    readonly generation: number;
    readonly ownerText: string;
    readonly explicitMentionIds: ReadonlyArray<TaskAgentId>;
  }) {
    const slot = getSlot(input.roomId);
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    const roomRow = yield* loadRoomRow(input.roomId);
    if (!roomRow || roomRow.paused === 1 || slot.generation !== input.generation) return;

    const members = yield* loadMembers(input.roomId, botMap);
    const enabledMembers = members.filter((m) => m.enabled);
    if (enabledMembers.length === 0) return;

    const candidates: MentionCandidate[] = enabledMembers.map((m) => ({
      id: m.botId,
      slug: m.slug,
      name: m.name,
      enabled: true,
    }));

    const refs = parseContextRefs(roomRow.contextRefsJson);
    const contextDigest = yield* buildContextDigest(refs).pipe(Effect.orElseSucceed(() => ""));
    if (slot.generation !== input.generation) return;

    const enabledLeadId =
      roomRow.leadBotId && enabledMembers.some((m) => m.botId === roomRow.leadBotId)
        ? TaskAgentId.make(roomRow.leadBotId)
        : null;

    const orderLeadFirst = (ids: ReadonlyArray<TaskAgentId>): TaskAgentId[] => {
      if (!enabledLeadId) return [...ids];
      return [...ids].toSorted((a, b) => (a === enabledLeadId ? -1 : b === enabledLeadId ? 1 : 0));
    };

    const ownerBody = stripHumanReplyQuoteHeader(input.ownerText);
    const ownerMentionsAll = mentionsAllBots(ownerBody, candidates);
    const parsedInlineIds = ownerMentionsAll
      ? []
      : extractMentionedBots(ownerBody, candidates, {
          maxCount: enabledMembers.length,
          matchBareName: false,
        }).map((c) => TaskAgentId.make(c.id));

    let initialQueue: TaskAgentId[] = [];
    let allowHandoff = true;

    if (ownerMentionsAll) {
      initialQueue = orderLeadFirst(enabledMembers.map((m) => m.botId));
      allowHandoff = false;
    } else if (input.explicitMentionIds.length > 0 || parsedInlineIds.length > 0) {
      const validSet = new Set(enabledMembers.map((m) => m.botId));
      const combined = [...input.explicitMentionIds, ...parsedInlineIds];
      initialQueue = [...new Set(combined.filter((id) => validSet.has(id)))];
      allowHandoff = true;
    } else if (enabledLeadId) {
      initialQueue = [enabledLeadId];
      allowHandoff = true;
    } else {
      initialQueue = enabledMembers.map((m) => m.botId);
      allowHandoff = false;
    }

    if (initialQueue.length === 0) return;

    const maxTurns = Math.max(
      1,
      Math.min(roomRow.maxChainTurns || DEFAULT_MAX_CHAIN_TURNS, HARD_MAX_CHAIN_TURNS),
    );
    const queue: TaskAgentId[] = [...initialQueue];
    const initialCount = initialQueue.length;
    slot.phase = "fanout";
    slot.fanoutTotal = queue.length;
    slot.fanoutCompleted = 0;
    slot.chainTurns = 0;
    slot.queuedBotIds = queue.slice(1);

    const failedNames: string[] = [];
    let firstError: string | null = null;
    let spokeAny = false;
    let turnsExecuted = 0;

    while (queue.length > 0 && turnsExecuted < maxTurns) {
      if (slot.generation !== input.generation) return;
      const currentBotId = queue.shift()!;
      const currentBot = botMap.get(currentBotId);
      if (!currentBot) continue;

      slot.phase = turnsExecuted < initialCount ? "fanout" : "relay";
      slot.chainTurns = turnsExecuted;
      slot.queuedBotIds = [...queue];

      const latestRoom = yield* loadRoomRow(input.roomId);
      if (!latestRoom || latestRoom.paused === 1 || slot.generation !== input.generation) return;
      const latestMessages = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
      if (slot.generation !== input.generation) return;

      const res = yield* runBotTurnWithRetry({
        roomId: input.roomId,
        roomRow: latestRoom,
        generation: input.generation,
        bot: currentBot,
        isLead: currentBot.agent.id === enabledLeadId,
        allowHandoff,
        isHandoffRelay: turnsExecuted >= initialCount,
        members,
        refs,
        snapshotMessages: latestMessages,
        contextDigest,
      });

      if (slot.generation !== input.generation) return;
      turnsExecuted += 1;
      slot.fanoutCompleted = turnsExecuted;

      if (res.spoke) {
        spokeAny = true;
        if (
          allowHandoff &&
          res.visibleText &&
          turnsExecuted < maxTurns &&
          !mentionsAllBots(res.visibleText, candidates)
        ) {
          const handoffs = extractMentionedBots(res.visibleText, candidates, {
            excludeBotId: currentBot.agent.id,
            maxCount: 3,
            matchBareName: false,
          });
          for (const nextCandidate of handoffs) {
            const nextId = TaskAgentId.make(nextCandidate.id);
            if (!queue.includes(nextId) && turnsExecuted + queue.length < maxTurns) {
              queue.push(nextId);
              slot.fanoutTotal += 1;
            }
          }
          slot.queuedBotIds = [...queue];
        }
      }

      if (res.budgetExceeded) {
        yield* pauseForBudget(input.roomId, input.generation);
        return;
      }
      if (res.errorMessage !== null) {
        failedNames.push(res.botName);
        if (firstError === null) firstError = res.errorMessage;
      }
    }

    if (failedNames.length > 0 && slot.generation === input.generation) {
      const names = [...new Set(failedNames)].join("、");
      yield* appendMessage({
        roomId: input.roomId,
        kind: "system",
        authorBotId: null,
        authorName: "Room",
        authorSlug: null,
        text: spokeAny
          ? `${names} 刚才没能回复（${firstError}）。`
          : `${names} 刚才没能回复（${firstError}），可以再发一次试试。`,
      });
    }
  });

  const launchRoomTurn = Effect.fn("BotRoomService.launchRoomTurn")(function* (input: {
    readonly roomId: BotRoomId;
    readonly generation: number;
    readonly triggerKey: string;
    readonly ownerText: string;
    readonly explicitMentionIds: ReadonlyArray<TaskAgentId>;
    readonly resumeCount: number;
  }) {
    const slot = getSlot(input.roomId);
    slot.phase = "fanout";
    slot.fanoutCompleted = 0;
    slot.fanoutTotal = 0;
    slot.chainTurns = 0;
    yield* markRoomInFlight(input.roomId, {
      kind: "room_turn",
      resumeCount: input.resumeCount,
      triggerKey: input.triggerKey,
      ownerText: input.ownerText,
      explicitMentionIds: input.explicitMentionIds,
    });
    yield* notifyRoomChanged({ roomId: input.roomId, kind: "turn_started" });

    const runner = runRoomTurn({
      roomId: input.roomId,
      generation: input.generation,
      ownerText: input.ownerText,
      explicitMentionIds: input.explicitMentionIds,
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.logWarning("BotRoomService.runRoomTurn failed", {
              roomId: input.roomId,
              generation: input.generation,
              cause: String(cause),
            }),
      ),
    );

    let completed = false;
    let spawnedFiber: Fiber.Fiber<void, never> | null = null;
    const fiber = yield* Effect.forkDetach(
      runner.pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* () {
            completed = true;
            if (spawnedFiber) slot.activeFibers.delete(spawnedFiber);
            const interruptedByShutdown =
              Exit.isFailure(exit) &&
              Cause.hasInterruptsOnly(exit.cause) &&
              slot.generation === input.generation;
            if (slot.generation === input.generation) {
              slot.phase = "idle";
              slot.thinkingBotIds.clear();
              slot.activeTurns.clear();
              slot.queuedBotIds = [];
            }
            if (!interruptedByShutdown && slot.generation === input.generation) {
              yield* clearRoomInFlight(input.roomId);
              yield* notifyRoomChanged({ roomId: input.roomId, kind: "turn_ended" });
            }
            notifyIdleWaiters(slot);
          }),
        ),
      ),
    );
    spawnedFiber = fiber;
    if (!completed) {
      slot.activeFibers.add(fiber);
    }
  });

  const list: BotRoomServiceShape["list"] = Effect.gen(function* () {
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    const rows = yield* sql<RoomRow>`
      SELECT id, title, description,
             lead_bot_id AS "leadBotId",
             moderator_wrap_up AS "moderatorWrapUp",
             auto_continue AS "autoContinue",
             lead_first AS "leadFirst",
             fast_chat AS "fastChat",
             in_flight_since AS "inFlightSince",
             in_flight_payload_json AS "inFlightPayloadJson",
             context_refs_json AS "contextRefsJson",
             max_chain_turns AS "maxChainTurns",
             budget_usd AS "budgetUsd",
             spent_usd AS "spentUsd",
             paused,
             pause_reason AS "pauseReason",
             generation,
             created_at AS "createdAt",
             updated_at AS "updatedAt"
      FROM bot_rooms
      WHERE archived_at IS NULL
      ORDER BY updated_at DESC
    `;
    return yield* Effect.forEach(rows, (row) => buildSummary(row, botMap));
  }).pipe(Effect.withSpan("BotRoomService.list"), Effect.mapError(asError));

  const get: BotRoomServiceShape["get"] = Effect.fn("BotRoomService.get")(function* (input) {
    const row = yield* loadRoomRow(input.roomId);
    if (!row) return null;
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    const room = yield* buildSummary(row, botMap);
    const messages = yield* loadMessages(input.roomId, input.limit);
    const decisions = yield* loadDecisions(input.roomId);
    return { room, messages, decisions, works: [] } satisfies BotRoomDetail;
  }, Effect.mapError(asError));

  const create: BotRoomServiceShape["create"] = Effect.fn("BotRoomService.create")(function* (
    input,
  ) {
    const allBots = yield* bots.list;
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    const uniqueIds = [...new Set(input.memberBotIds)].filter((id) => botMap.has(id));
    if (uniqueIds.length === 0) {
      return yield* new TaskError({
        message: "Pick at least one existing Bot to create a Bot Room.",
        code: "bot_room_no_members",
      });
    }

    const at = yield* nowIso;
    const roomId = BotRoomId.make(`room-${yield* crypto.uuidV4()}`);
    const memberNames = uniqueIds.map((id) => botMap.get(id)!.agent.name);
    const title = input.title?.trim() || buildDefaultRoomTitle(memberNames);
    const leadBotId =
      input.leadBotId === null
        ? null
        : input.leadBotId && uniqueIds.includes(input.leadBotId)
          ? input.leadBotId
          : uniqueIds[0]!;
    const maxChainTurns = Math.max(
      1,
      Math.min(input.maxChainTurns ?? DEFAULT_MAX_CHAIN_TURNS, HARD_MAX_CHAIN_TURNS),
    );
    const budgetUsd =
      input.budgetUsd === undefined || input.budgetUsd === null
        ? null
        : Math.max(0.01, input.budgetUsd);
    // Preserve each Bot's configured full reasoning depth by default unless fastChat is explicitly enabled.
    const fastChat = input.fastChat === true ? 1 : 0;

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`
          INSERT INTO bot_rooms (
            id, title, description, lead_bot_id, moderator_wrap_up, auto_continue, lead_first,
            fast_chat, in_flight_since, in_flight_payload_json, context_refs_json,
            max_chain_turns, budget_usd, spent_usd, paused, pause_reason, generation,
            created_at, updated_at, archived_at
          ) VALUES (
            ${roomId}, ${title}, ${input.description?.trim() ?? ""}, ${leadBotId},
            0, 1, ${leadBotId !== null ? 1 : 0},
            ${fastChat},
            NULL, NULL,
            ${JSON.stringify(input.contextRefs ?? [])},
            ${maxChainTurns}, ${budgetUsd}, 0,
            0, NULL, 0, ${at}, ${at}, NULL
          )
        `;
        for (const botId of uniqueIds) {
          const role: BotRoomMemberRole = botId === leadBotId ? "lead" : "member";
          yield* sql`
            INSERT INTO bot_room_members (room_id, bot_id, role, enabled, joined_at)
            VALUES (${roomId}, ${botId}, ${role}, 1, ${at})
          `;
        }
      }),
    );

    const detail = yield* get({ roomId });
    if (!detail) {
      return yield* new TaskError({ message: "Created Bot Room could not be reloaded." });
    }
    yield* notifyRoomChanged({ roomId, kind: "created" });
    return detail;
  }, Effect.mapError(asError));

  const update: BotRoomServiceShape["update"] = Effect.fn("BotRoomService.update")(function* (
    input,
  ) {
    const existing = yield* loadRoomRow(input.roomId);
    if (!existing) {
      return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
    }
    const at = yield* nowIso;
    const title = input.title !== undefined ? input.title : existing.title;
    const description =
      input.description !== undefined ? input.description.trim() : existing.description;
    const leadBotId = input.leadBotId !== undefined ? input.leadBotId : existing.leadBotId;
    const fastChat = input.fastChat !== undefined ? (input.fastChat ? 1 : 0) : existing.fastChat;
    const contextRefsJson =
      input.contextRefs !== undefined
        ? JSON.stringify(input.contextRefs)
        : existing.contextRefsJson;
    const maxChainTurns =
      input.maxChainTurns !== undefined
        ? Math.max(1, Math.min(input.maxChainTurns, HARD_MAX_CHAIN_TURNS))
        : existing.maxChainTurns;
    const budgetUsd =
      input.budgetUsd !== undefined
        ? input.budgetUsd === null
          ? null
          : Math.max(0.01, input.budgetUsd)
        : existing.budgetUsd;

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`
          UPDATE bot_rooms
          SET title = ${title},
              description = ${description},
              lead_bot_id = ${leadBotId},
              moderator_wrap_up = 0,
              auto_continue = 1,
              lead_first = ${leadBotId !== null ? 1 : 0},
              fast_chat = ${fastChat},
              context_refs_json = ${contextRefsJson},
              max_chain_turns = ${maxChainTurns},
              budget_usd = ${budgetUsd},
              updated_at = ${at}
          WHERE id = ${input.roomId}
        `;
        if (input.leadBotId !== undefined) {
          yield* sql`
            UPDATE bot_room_members
            SET role = CASE
              WHEN ${leadBotId} IS NOT NULL AND bot_id = ${leadBotId} THEN 'lead'
              WHEN role = 'lead' THEN 'member'
              ELSE role
            END
            WHERE room_id = ${input.roomId}
          `;
        }
      }),
    );

    const refreshed = yield* loadRoomRow(input.roomId);
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    yield* notifyRoomChanged({ roomId: input.roomId, kind: "updated" });
    return yield* buildSummary(refreshed!, botMap);
  }, Effect.mapError(asError));

  const remove: BotRoomServiceShape["remove"] = Effect.fn("BotRoomService.remove")(function* (
    roomId,
  ) {
    yield* preemptRoom(roomId);
    const at = yield* nowIso;
    yield* sql`UPDATE bot_rooms SET archived_at = ${at}, updated_at = ${at} WHERE id = ${roomId}`;
    slots.delete(roomId);
    yield* notifyRoomChanged({ roomId, kind: "removed" });
  }, Effect.mapError(asError));

  const addMember: BotRoomServiceShape["addMember"] = Effect.fn("BotRoomService.addMember")(
    function* (input) {
      const existing = yield* loadRoomRow(input.roomId);
      if (!existing) {
        return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
      }
      const allBots = yield* bots.list;
      const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
      if (!botMap.has(input.botId)) {
        return yield* new TaskError({ message: `Bot '${input.botId}' not found.` });
      }
      const at = yield* nowIso;
      const role = input.role ?? "member";
      yield* sql`
        INSERT INTO bot_room_members (room_id, bot_id, role, enabled, joined_at)
        VALUES (${input.roomId}, ${input.botId}, ${role}, 1, ${at})
        ON CONFLICT(room_id, bot_id) DO UPDATE SET role = excluded.role, enabled = 1
      `;
      yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.roomId}`;
      const refreshed = yield* loadRoomRow(input.roomId);
      yield* notifyRoomChanged({ roomId: input.roomId, kind: "members_changed" });
      return yield* buildSummary(refreshed!, botMap);
    },
    Effect.mapError(asError),
  );

  const removeMember: BotRoomServiceShape["removeMember"] = Effect.fn(
    "BotRoomService.removeMember",
  )(function* (input) {
    const existing = yield* loadRoomRow(input.roomId);
    if (!existing) {
      return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
    }
    const at = yield* nowIso;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`
          DELETE FROM bot_room_members
          WHERE room_id = ${input.roomId} AND bot_id = ${input.botId}
        `;
        if (existing.leadBotId === input.botId) {
          const remaining = yield* sql<{ readonly botId: string }>`
            SELECT bot_id AS "botId"
            FROM bot_room_members
            WHERE room_id = ${input.roomId} AND enabled = 1
            ORDER BY joined_at ASC, rowid ASC
            LIMIT 1
          `;
          const nextLeadId = remaining[0]?.botId ?? null;
          yield* sql`
            UPDATE bot_rooms
            SET lead_bot_id = ${nextLeadId},
                lead_first = ${nextLeadId !== null ? 1 : 0},
                updated_at = ${at}
            WHERE id = ${input.roomId}
          `;
          if (nextLeadId !== null) {
            yield* sql`
              UPDATE bot_room_members
              SET role = 'lead'
              WHERE room_id = ${input.roomId} AND bot_id = ${nextLeadId}
            `;
          }
        } else {
          yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.roomId}`;
        }
      }),
    );
    const refreshed = yield* loadRoomRow(input.roomId);
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    yield* notifyRoomChanged({ roomId: input.roomId, kind: "members_changed" });
    return yield* buildSummary(refreshed!, botMap);
  }, Effect.mapError(asError));

  const sendMessage: BotRoomServiceShape["sendMessage"] = Effect.fn("BotRoomService.sendMessage")(
    function* (input) {
      const existing = yield* loadRoomRow(input.roomId);
      if (!existing) {
        return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
      }

      const trimmedText = input.text.trim();
      const persistedAttachments = yield* persistRoomAttachments(input.roomId, input.attachments);
      if (trimmedText.length === 0 && persistedAttachments.length === 0) {
        return yield* new TaskError({
          message: "Room message must include text or at least one attachment.",
          code: "bot_room_empty_message",
        });
      }

      yield* preemptRoom(input.roomId);
      const slot = getSlot(input.roomId, existing.generation);
      const generation = slot.generation;

      const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
      const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
      const roomMembers = yield* loadMembers(input.roomId, botMap);
      const memberCandidates: MentionCandidate[] = roomMembers.map((m) => ({
        id: m.botId,
        slug: m.slug,
        name: m.name,
        enabled: m.enabled,
      }));
      const mentionBody = stripHumanReplyQuoteHeader(trimmedText);
      const isAllMention = mentionsAllBots(mentionBody, memberCandidates);
      const persistedMentionSet = new Set<TaskAgentId>();
      if (!isAllMention) {
        for (const explicitId of input.mentionedBotIds ?? []) {
          persistedMentionSet.add(explicitId);
        }
        for (const inlineMention of extractMentionedBots(mentionBody, memberCandidates, {
          maxCount: memberCandidates.length,
        })) {
          persistedMentionSet.add(TaskAgentId.make(inlineMention.id));
        }
      }
      const persistedMentionIds = [...persistedMentionSet];
      const metadata: Record<string, unknown> = {};
      if (persistedMentionIds.length > 0) {
        metadata.mentionedBotIds = persistedMentionIds;
      }
      if (persistedAttachments.length > 0) {
        metadata.attachments = persistedAttachments;
      }

      const humanMsg = yield* appendMessage({
        roomId: input.roomId,
        kind: "human",
        authorBotId: null,
        authorName: "Owner",
        authorSlug: null,
        text: trimmedText,
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
      });

      if (existing.paused === 0) {
        yield* launchRoomTurn({
          roomId: input.roomId,
          generation,
          triggerKey: `human:${humanMsg.id}`,
          ownerText: trimmedText,
          explicitMentionIds: persistedMentionIds,
          resumeCount: 0,
        });
      }

      const detail = yield* get({ roomId: input.roomId });
      if (!detail) {
        return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
      }
      return detail;
    },
    Effect.mapError(asError),
  );

  const stop: BotRoomServiceShape["stop"] = Effect.fn("BotRoomService.stop")(function* (roomId) {
    const stoppedCount = yield* preemptRoom(roomId);
    return { stoppedCount };
  }, Effect.mapError(asError));

  const pause: BotRoomServiceShape["pause"] = Effect.fn("BotRoomService.pause")(function* (input) {
    const existing = yield* loadRoomRow(input.roomId);
    if (!existing) {
      return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
    }
    yield* preemptRoom(input.roomId);
    const at = yield* nowIso;
    const reason = input.reason?.trim() || "Paused by owner";
    yield* sql`
      UPDATE bot_rooms
      SET paused = 1, pause_reason = ${reason}, updated_at = ${at}
      WHERE id = ${input.roomId}
    `;
    const refreshed = yield* loadRoomRow(input.roomId);
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    return yield* buildSummary(refreshed!, botMap);
  }, Effect.mapError(asError));

  const resume: BotRoomServiceShape["resume"] = Effect.fn("BotRoomService.resume")(function* (
    roomId,
  ) {
    const existing = yield* loadRoomRow(roomId);
    if (!existing) {
      return yield* new TaskError({ message: `Bot Room '${roomId}' not found.` });
    }
    const at = yield* nowIso;
    yield* sql`
      UPDATE bot_rooms
      SET paused = 0, pause_reason = NULL, updated_at = ${at}
      WHERE id = ${roomId}
    `;
    const refreshed = yield* loadRoomRow(roomId);
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    return yield* buildSummary(refreshed!, botMap);
  }, Effect.mapError(asError));

  const pinDecision: BotRoomServiceShape["pinDecision"] = Effect.fn("BotRoomService.pinDecision")(
    function* (input) {
      const existing = yield* loadRoomRow(input.roomId);
      if (!existing) {
        return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
      }
      return yield* appendMessage({
        roomId: input.roomId,
        kind: "decision",
        authorBotId: null,
        authorName: "Decision",
        authorSlug: null,
        text: input.text,
      });
    },
    Effect.mapError(asError),
  );

  // Wire compatibility stubs for retired work-card RPCs: route direct dispatches cleanly through dialogue.
  const dispatch: BotRoomServiceShape["dispatch"] = Effect.fn("BotRoomService.dispatch")(function* (
    input,
  ) {
    const allBots = yield* bots.list;
    const targetBot = allBots.find((b) => b.agent.id === input.targetBotId);
    if (!targetBot) {
      return yield* new TaskError({ message: `Bot '${input.targetBotId}' not found.` });
    }
    const text = `@${targetBot.agent.name} ${input.title}\n\n${input.brief}`.trim();
    yield* sendMessage({
      roomId: input.roomId,
      text,
      mentionedBotIds: [input.targetBotId],
    });
    const at = IsoDateTime.make(yield* nowIso);
    return {
      id: TrimmedNonEmptyString.make(`rwork-${yield* crypto.uuidV4()}`),
      roomId: input.roomId,
      batchId: null,
      targetBotId: targetBot.agent.id,
      targetBotName: TrimmedNonEmptyString.make(targetBot.agent.name),
      requestedByBotId: null,
      requestedByName: null,
      kind: input.kind ?? "write",
      title: input.title,
      brief: input.brief,
      status: "running",
      gateReason: null,
      taskId: null,
      threadId: null,
      summary: null,
      output: null,
      errorText: null,
      followUpOf: null,
      attempt: 1,
      startedAt: at,
      completedAt: null,
      createdAt: at,
      updatedAt: at,
    } satisfies BotRoomWork;
  }, Effect.mapError(asError));

  const actOnWork: BotRoomServiceShape["actOnWork"] = Effect.fn("BotRoomService.actOnWork")(
    function* (input) {
      if (input.action === "cancel") {
        yield* preemptRoom(input.roomId);
      }
      return yield* new TaskError({
        message: "Bot Rooms now run pure dialogue turns without separate task cards.",
      });
    },
    Effect.mapError(asError),
  );

  const dispatchProposal: BotRoomServiceShape["dispatchProposal"] = Effect.fn(
    "BotRoomService.dispatchProposal",
  )(function* () {
    return yield* new TaskError({
      message: "Action proposal cards have been retired in pure-dialogue Bot Rooms.",
    });
  }, Effect.mapError(asError));

  const dismissProposal: BotRoomServiceShape["dismissProposal"] = Effect.fn(
    "BotRoomService.dismissProposal",
  )(function* () {
    return yield* new TaskError({
      message: "Action proposal cards have been retired in pure-dialogue Bot Rooms.",
    });
  }, Effect.mapError(asError));

  const waitForIdle: BotRoomServiceShape["waitForIdle"] = Effect.fn("BotRoomService.waitForIdle")(
    function* (roomId) {
      const slot = slots.get(roomId);
      if (
        !slot ||
        (slot.activeFibers.size === 0 && slot.phase === "idle" && slot.activeTurns.size === 0)
      ) {
        return;
      }
      const deferred = yield* Deferred.make<void>();
      slot.idleWaiters.push(deferred);
      yield* Deferred.await(deferred);
    },
  );

  const recover: BotRoomServiceShape["recover"] = Effect.gen(function* () {
    slots.clear();
    const at = yield* nowIso;

    // Quietly settle any leftover pre-refactor ledger rows so old DBs stay tidy.
    yield* sql`
      UPDATE bot_room_works
      SET status = 'stopped', completed_at = COALESCE(completed_at, ${at}), updated_at = ${at}
      WHERE status IN ('awaiting_approval', 'queued', 'running')
    `.pipe(Effect.orElseSucceed(() => undefined));

    const interruptedRooms = yield* sql<{
      readonly id: string;
      readonly paused: number;
      readonly generation: number;
      readonly inFlightPayloadJson: string | null;
    }>`
      SELECT id, paused, generation, in_flight_payload_json AS "inFlightPayloadJson"
      FROM bot_rooms
      WHERE archived_at IS NULL AND in_flight_since IS NOT NULL
    `;

    for (const room of interruptedRooms) {
      const roomId = BotRoomId.make(room.id);
      yield* clearRoomInFlight(roomId);
      const payload = parseInFlightPayload(room.inFlightPayloadJson);

      if (
        room.paused === 0 &&
        payload !== null &&
        payload.ownerText &&
        payload.resumeCount < MAX_RESTART_AUTO_RESUMES
      ) {
        const recent = yield* loadMessages(roomId, 20);
        let lastHumanIdx = -1;
        for (let i = recent.length - 1; i >= 0; i -= 1) {
          if (recent[i]!.kind === "human") {
            lastHumanIdx = i;
            break;
          }
        }
        const alreadyReplied =
          lastHumanIdx >= 0 && recent.slice(lastHumanIdx + 1).some((m) => m.kind === "bot");
        if (!alreadyReplied) {
          yield* appendMessage({
            roomId,
            kind: "system",
            authorBotId: null,
            authorName: "Room",
            authorSlug: null,
            text: "服务刚刚重启，正在接上刚才的对话。",
          });
          const slot = getSlot(roomId, room.generation);
          yield* launchRoomTurn({
            roomId,
            generation: slot.generation,
            triggerKey: payload.triggerKey,
            ownerText: payload.ownerText,
            explicitMentionIds: payload.explicitMentionIds ?? [],
            resumeCount: payload.resumeCount + 1,
          });
          continue;
        }
      }

      yield* appendMessage({
        roomId,
        kind: "system",
        authorBotId: null,
        authorName: "Room",
        authorSlug: null,
        text: "服务刚刚重启，上一句没来得及回完，可以再发一次继续。",
      });
    }
  }).pipe(Effect.withSpan("BotRoomService.recover"), Effect.mapError(asError));

  return {
    list,
    subscribeChanges,
    get,
    create,
    update,
    remove,
    addMember,
    removeMember,
    sendMessage,
    stop,
    pause,
    resume,
    pinDecision,
    dispatch,
    actOnWork,
    dispatchProposal,
    dismissProposal,
    waitForIdle,
    recover,
  } satisfies BotRoomServiceShape;
});

export const BotRoomServiceLive = Layer.effect(BotRoomService, make);

export const BOT_ROOMS_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "evie-bot-rooms-rpc-v1",
  ownerId: "evie.tasks",
  version: 1,
  namespace: BOT_ROOMS_RPC_NAMESPACE,
  group: BotRoomsRpcGroup,
  requiredScopes: {
    [M.list]: AuthOrchestrationReadScope,
    [M.get]: AuthOrchestrationReadScope,
    [M.create]: AuthOrchestrationOperateScope,
    [M.update]: AuthOrchestrationOperateScope,
    [M.remove]: AuthOrchestrationOperateScope,
    [M.addMember]: AuthOrchestrationOperateScope,
    [M.removeMember]: AuthOrchestrationOperateScope,
    [M.sendMessage]: AuthOrchestrationOperateScope,
    [M.stop]: AuthOrchestrationOperateScope,
    [M.pause]: AuthOrchestrationOperateScope,
    [M.resume]: AuthOrchestrationOperateScope,
    [M.pinDecision]: AuthOrchestrationOperateScope,
    [M.dispatch]: AuthOrchestrationOperateScope,
    [M.actOnWork]: AuthOrchestrationOperateScope,
    [M.dispatchProposal]: AuthOrchestrationOperateScope,
    [M.dismissProposal]: AuthOrchestrationOperateScope,
  },
  handlers: () =>
    BotRoomsRpcGroup.toLayer(
      BotRoomsRpcGroup.of({
        [M.list]: () => Effect.flatMap(BotRoomService, (s) => s.list),
        [M.get]: (input) => Effect.flatMap(BotRoomService, (s) => s.get(input)),
        [M.create]: (input) => Effect.flatMap(BotRoomService, (s) => s.create(input)),
        [M.update]: (input) => Effect.flatMap(BotRoomService, (s) => s.update(input)),
        [M.remove]: (input) => Effect.flatMap(BotRoomService, (s) => s.remove(input.roomId)),
        [M.addMember]: (input) => Effect.flatMap(BotRoomService, (s) => s.addMember(input)),
        [M.removeMember]: (input) => Effect.flatMap(BotRoomService, (s) => s.removeMember(input)),
        [M.sendMessage]: (input) => Effect.flatMap(BotRoomService, (s) => s.sendMessage(input)),
        [M.stop]: (input) => Effect.flatMap(BotRoomService, (s) => s.stop(input.roomId)),
        [M.pause]: (input) => Effect.flatMap(BotRoomService, (s) => s.pause(input)),
        [M.resume]: (input) => Effect.flatMap(BotRoomService, (s) => s.resume(input.roomId)),
        [M.pinDecision]: (input) => Effect.flatMap(BotRoomService, (s) => s.pinDecision(input)),
        [M.dispatch]: (input) => Effect.flatMap(BotRoomService, (s) => s.dispatch(input)),
        [M.actOnWork]: (input) => Effect.flatMap(BotRoomService, (s) => s.actOnWork(input)),
        [M.dispatchProposal]: (input) =>
          Effect.flatMap(BotRoomService, (s) => s.dispatchProposal(input)),
        [M.dismissProposal]: (input) =>
          Effect.flatMap(BotRoomService, (s) => s.dismissProposal(input)),
      }),
    ),
});
