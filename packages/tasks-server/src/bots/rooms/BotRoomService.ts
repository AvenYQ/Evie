import * as NodeCrypto from "node:crypto";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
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
  type BotRoomActionProposal,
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
  type BotRoomProposalKind,
  type BotRoomRuntimeState,
  type BotRoomSendMessageAttachment,
  type BotRoomSendMessageInput,
  type BotRoomSummary,
  type BotRoomUpdateInput,
  type BotRoomWork,
  type BotRoomWorkActionInput,
  type BotRoomWorkGateReason,
  type BotRoomWorkStatus,
} from "@t3tools/tasks-contracts/v1";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import {
  attachmentRelativePath,
  createAttachmentId,
  defineNamespacedRpcContribution,
  DocumentText,
  extractedTextPath,
  GitManager,
  parseBase64DataUrl,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  planAttachmentClaim,
  ProjectStoreV2,
  ProviderRegistry,
  resolveAttachmentPath,
  ServerConfig,
  ThreadManagementService,
} from "../../../../../apps/server/src/extensionApi.ts";
import {
  READ_ONLY_SUPPORTED_DRIVERS,
  resolveAgentProviderDriver,
} from "../../agents/readOnlyGate.ts";
import {
  TaskAgentService,
  type RoomTaskCompletedEvent,
  type RoomTaskStartedEvent,
} from "../../agents/TaskAgentService.ts";
import { TaskRepository } from "../../persistence/TaskRepository.ts";
import { selectRelevantBotMemories } from "../BotMemorySearch.ts";
import { BotService } from "../BotService.ts";
import { BotVoiceService } from "../BotVoiceService.ts";
import {
  buildBotRoomSystemPrompt,
  buildDefaultRoomTitle,
  buildDispatchRepairPrompt,
  formatRoomSinceOwner,
  parseBotRoomReply,
  projectBotRoomHistory,
  type BotRoomDispatchScope,
  type ParsedDispatchSpec,
} from "./BotPerspective.ts";
import {
  extractMentionedBots,
  mentionsAllBots,
  resolveProposalTargetCandidate,
  type MentionCandidate,
} from "./BotRoomMentions.ts";
import { findRepeatedPeerMessageId } from "./BotRoomRestatement.ts";

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
const DEFAULT_MAX_CHAIN_TURNS = 8;
const HARD_MAX_CHAIN_TURNS = 20;
const MAX_LINEAGE_ATTEMPTS = 3;
const BOT_ROOM_VOICE_TIMEOUT_MS = 180_000;
const CONTEXT_FILE_BUDGET_BYTES = 4_000;
const CONTEXT_DIGEST_MAX_CHARS = 8_000;
const ROOM_HISTORY_WINDOW = 60;
const ROOM_WORKS_WINDOW = 40;
const WORK_SUMMARY_MAX_CHARS = 260;
const WORK_OUTPUT_MAX_CHARS = 12_000;
const MAX_RESTART_AUTO_RESUMES = 1;
const RETRYABLE_VOICE_ERROR_CODES = new Set(["bot_voice_timeout", "bot_voice_failed"]);
const TERMINAL_WORK_STATUSES = new Set<BotRoomWorkStatus>([
  "done",
  "blocked",
  "failed",
  "stopped",
  "dismissed",
]);
const ROOM_TASK_ISOLATION_CONTRACT =
  "Room handoff contract: write your full deliverable report in this task's output and release the task when done. The Bot Room automatically records your report and wakes the Room Lead once the batch finishes; never call task_create, bot_assign, or t3_thread_send to bypass the room or message a teammate's 1:1 chat.";

export function buildRoomTaskDescription(
  brief: string,
  options: { readonly roomId: string; readonly modeLabel: string },
): string {
  return `${brief.trim()}\n\n[Room ${options.roomId}: ${options.modeLabel}]\n${ROOM_TASK_ISOLATION_CONTRACT}`;
}

export function computeDispatchKey(input: {
  readonly roomId: string;
  readonly triggerKey: string;
  readonly targetBotId: string;
  readonly title: string;
}): string {
  const normalizedTitle = input.title.trim().replace(/\s+/gu, " ").toLowerCase();
  const digest = NodeCrypto.createHash("sha256")
    .update(`${input.roomId}\0${input.triggerKey}\0${input.targetBotId}\0${normalizedTitle}`)
    .digest("hex")
    .slice(0, 24);
  return `d-${digest}`;
}

const asError = (cause: unknown) =>
  cause instanceof TaskError
    ? cause
    : new TaskError({ message: "Evie couldn't update this Bot Room.", cause });

const AUTONOMOUS_RUN_INTENT_RE =
  /(?:自己|自行|自主|全程|全部|全流程)(?:直接)?(?:完成|推进|执行|搞定|处理)(?:所有|全部|到底|全流程)?|不用等我(?:点|确认|拍板|回复)|无需(?:我)?确认|直接(?:全部|全程)(?:完成|推进|执行)|complete\s+(?:everything|all(?:\s+steps)?)\s+(?:autonomously|yourself|yourselves)|without\s+waiting\s+for\s+(?:me|confirmation)/iu;

const MANUAL_GATE_INTENT_RE =
  /(?:每步|下一步|做完)(?:等我|先给我)(?:确认|看|拍板)|手动确认|不要自动派|wait\s+for\s+my\s+confirmation/iu;

export function detectRoomAutonomousIntent(text: string): "auto" | "manual" | null {
  if (MANUAL_GATE_INTENT_RE.test(text)) return "manual";
  if (AUTONOMOUS_RUN_INTENT_RE.test(text)) return "auto";
  return null;
}

const STAGE_ARTIFACT_EXT_RE =
  /\.(?:html?|pdf|pptx?|docx?|xlsx?|csv|md|markdown|png|jpe?g|webp|svg|json|tsx?|jsx?|py|sh|css|sql)(?:$|:)/iu;

export function extractWorkArtifacts(fullBody: string): ReadonlyArray<string> {
  const cleanBody = fullBody.trim();
  const artifacts: string[] = [];
  const seen = new Set<string>();
  const recordPath = (raw: string) => {
    if (artifacts.length >= 4) return;
    const trimmed = raw
      .trim()
      .replace(/^file:\/\//iu, "")
      .replace(/[),.;:]+$/u, "");
    if (!trimmed || /^https?:/iu.test(trimmed)) return;
    if (!STAGE_ARTIFACT_EXT_RE.test(trimmed) || seen.has(trimmed)) return;
    seen.add(trimmed);
    artifacts.push(trimmed);
  };
  for (const match of cleanBody.matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/gu)) {
    recordPath(match[1] ?? "");
  }
  for (const match of cleanBody.matchAll(/`([^`\n]{3,200})`/gu)) {
    const candidate = (match[1] ?? "").trim();
    if (!candidate.includes(" ") || candidate.startsWith("/") || candidate.startsWith("~/")) {
      recordPath(candidate);
    }
  }
  return artifacts;
}

export function summarizeWorkOutput(raw: string): string | null {
  const clean = raw
    .replace(/```[\s\S]*?```/gu, " ")
    .split(/\r?\n/u)
    .map((line) =>
      line
        .replace(/^[#>*\-\s]+/u, "")
        .replace(/\*\*/gu, "")
        .trim(),
    )
    .find((line) => line.length >= 4);
  if (!clean) return null;
  return clean.length > WORK_SUMMARY_MAX_CHARS
    ? `${clean.slice(0, WORK_SUMMARY_MAX_CHARS - 1)}…`
    : clean;
}

export function buildCompactStageHandoffDigest(taskTitle: string, fullBody: string): string {
  const summaryLine = summarizeWorkOutput(fullBody) ?? "";
  const artifacts = extractWorkArtifacts(fullBody);
  const parts = [`Stage "${taskTitle}"`];
  if (summaryLine) parts.push(`Summary: ${summaryLine}`);
  if (artifacts.length > 0) parts.push(`Artifacts: ${artifacts.join(", ")}`);
  const combined = parts.join(" | ");
  return combined.length > 520 ? `${combined.slice(0, 519)}…` : combined;
}

function buildBatchFollowUpWakeNote(works: ReadonlyArray<BotRoomWork>): string {
  const lines = works.map((w) => {
    const detail = w.summary ?? w.errorText ?? w.status;
    const artifacts = w.output ? extractWorkArtifacts(w.output) : [];
    const artifactPart = artifacts.length > 0 ? ` | Files: ${artifacts.join(", ")}` : "";
    return `- [${w.id}] ${w.targetBotName} (${w.status}, attempt ${w.attempt}) "${w.title}": ${detail}${artifactPart}`;
  });
  return [
    "All dispatched tasks in the latest batch have settled:",
    ...lines,
    "Reply briefly in natural language (2 to 4 sentences). If follow-up or rework is needed, emit `evie_dispatch` (set `followUpOf` to the prior work id when reworking); if a worker is blocked on a decision you cannot make, ask the owner concisely; if everything is done, give a crisp final summary.",
  ].join("\n");
}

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
  readonly kind: "room_turn" | "batch_followup";
  readonly autoContinue: boolean;
  readonly resumeCount: number;
  readonly triggerKey: string;
  readonly ownerText?: string | undefined;
  readonly explicitMentionIds?: ReadonlyArray<TaskAgentId> | undefined;
  readonly batchId?: string | undefined;
  readonly targetBotId?: TaskAgentId | undefined;
  readonly wakeNote?: string | undefined;
}

function parseInFlightPayload(raw: string | null | undefined): RoomInFlightCheckpoint | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const kind = parsed.kind;
    if (kind !== "room_turn" && kind !== "batch_followup") return null;
    const triggerKey = typeof parsed.triggerKey === "string" ? parsed.triggerKey : "";
    if (!triggerKey) return null;
    const resumeCount =
      typeof parsed.resumeCount === "number" &&
      Number.isFinite(parsed.resumeCount) &&
      parsed.resumeCount >= 0
        ? Math.floor(parsed.resumeCount)
        : 0;
    const toBotIds = (val: unknown): ReadonlyArray<TaskAgentId> | undefined => {
      if (!Array.isArray(val)) return undefined;
      const out: TaskAgentId[] = [];
      for (const item of val) {
        if (typeof item === "string" && item.trim()) {
          out.push(TaskAgentId.make(item.trim()));
        }
      }
      return out;
    };
    const explicitMentionIds = toBotIds(parsed.explicitMentionIds);
    return {
      kind,
      autoContinue: parsed.autoContinue === true,
      resumeCount,
      triggerKey,
      ...(typeof parsed.ownerText === "string" ? { ownerText: parsed.ownerText } : {}),
      ...(explicitMentionIds !== undefined ? { explicitMentionIds } : {}),
      ...(typeof parsed.batchId === "string" && parsed.batchId.trim()
        ? { batchId: parsed.batchId.trim() }
        : {}),
      ...(typeof parsed.targetBotId === "string" && parsed.targetBotId.trim()
        ? { targetBotId: TaskAgentId.make(parsed.targetBotId.trim()) }
        : {}),
      ...(typeof parsed.wakeNote === "string" ? { wakeNote: parsed.wakeNote } : {}),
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

interface WorkRow {
  readonly id: string;
  readonly roomId: string;
  readonly batchId: string | null;
  readonly dispatchKey: string;
  readonly targetBotId: string;
  readonly targetBotName: string;
  readonly requestedByBotId: string | null;
  readonly requestedByName: string | null;
  readonly kind: string;
  readonly title: string;
  readonly brief: string;
  readonly status: string;
  readonly gateReason: string | null;
  readonly taskId: string | null;
  readonly threadId: string | null;
  readonly summary: string | null;
  readonly output: string | null;
  readonly errorText: string | null;
  readonly followUpOf: string | null;
  readonly attempt: number;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface PendingLeadWake {
  readonly roomId: BotRoomId;
  readonly targetBotId: TaskAgentId;
  readonly triggerKey: string;
  readonly batchId?: string | undefined;
  readonly wakeNote: string;
  readonly autoContinue: boolean;
  readonly resumeCount?: number | undefined;
}

interface RoomRuntimeSlot {
  generation: number;
  phase: BotRoomRuntimeState["phase"];
  thinkingBotIds: Set<TaskAgentId>;
  queuedBotIds: TaskAgentId[];
  fanoutCompleted: number;
  fanoutTotal: number;
  chainTurns: number;
  turnAutoContinue: boolean;
  pendingFollowUp: PendingLeadWake | null;
  activeFibers: Set<Fiber.Fiber<void, never>>;
  writeLock: Semaphore.Semaphore;
  idleWaiters: Array<Deferred.Deferred<void>>;
}

function createRuntimeSlot(generation = 0): RoomRuntimeSlot {
  return {
    generation,
    phase: "idle",
    thinkingBotIds: new Set(),
    queuedBotIds: [],
    fanoutCompleted: 0,
    fanoutTotal: 0,
    chainTurns: 0,
    turnAutoContinue: true,
    pendingFollowUp: null,
    activeFibers: new Set(),
    writeLock: Semaphore.makeUnsafe(1),
    idleWaiters: [],
  };
}

function toRuntimeState(
  slot: RoomRuntimeSlot | undefined,
  activeWorkCount = 0,
): BotRoomRuntimeState {
  if (!slot) {
    return {
      active: false,
      phase: "idle",
      thinkingBotIds: [],
      queuedBotIds: [],
      fanoutCompleted: 0,
      fanoutTotal: 0,
      chainTurns: 0,
      activeWorkCount,
    };
  }
  return {
    active: slot.phase !== "idle" || slot.thinkingBotIds.size > 0,
    phase: slot.phase,
    thinkingBotIds: [...slot.thinkingBotIds],
    queuedBotIds: [...slot.queuedBotIds],
    fanoutCompleted: slot.fanoutCompleted,
    fanoutTotal: slot.fanoutTotal,
    chainTurns: slot.chainTurns,
    activeWorkCount,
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
  proposal?: BotRoomActionProposal | null;
  workThreadId?: ThreadId | null;
  workTaskId?: TaskId | null;
  workStatus?: string | null;
  workTitle?: string | null;
  workStartedAt?: string | null;
  workCompletedAt?: string | null;
  workSummary?: string | null;
  workError?: string | null;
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

function toMessage(row: MessageRow): BotRoomMessage {
  const meta = parseMessageMetadata(row.metadataJson);
  const attachments =
    Array.isArray(meta.attachments) && meta.attachments.length > 0
      ? Option.getOrElse(decodeRoomMessageAttachments(meta.attachments), () => [])
      : [];
  return {
    id: TrimmedNonEmptyString.make(row.id),
    roomId: BotRoomId.make(row.roomId),
    seq: row.seq,
    kind: row.kind as BotRoomMessageKind,
    authorBotId: row.authorBotId ? TaskAgentId.make(row.authorBotId) : null,
    authorName: row.authorName,
    authorSlug: row.authorSlug,
    text: row.text,
    ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
    ...(Array.isArray(meta.mentionedBotIds) && meta.mentionedBotIds.length > 0
      ? { mentionedBotIds: meta.mentionedBotIds.map((id) => TaskAgentId.make(id)) }
      : {}),
    ...(meta.workId ? { workId: TrimmedNonEmptyString.make(meta.workId) } : {}),
    ...(meta.proposal !== undefined ? { proposal: meta.proposal } : {}),
    ...(meta.workThreadId !== undefined ? { workThreadId: meta.workThreadId } : {}),
    ...(meta.workTaskId !== undefined ? { workTaskId: meta.workTaskId } : {}),
    ...(meta.workStatus !== undefined ? { workStatus: meta.workStatus } : {}),
    ...(meta.workTitle !== undefined ? { workTitle: meta.workTitle } : {}),
    ...(meta.workStartedAt !== undefined ? { workStartedAt: meta.workStartedAt } : {}),
    ...(meta.workCompletedAt !== undefined ? { workCompletedAt: meta.workCompletedAt } : {}),
    ...(meta.workSummary !== undefined ? { workSummary: meta.workSummary } : {}),
    ...(meta.workError !== undefined ? { workError: meta.workError } : {}),
    ...(row.hiddenReason !== null ? { hiddenReason: row.hiddenReason } : {}),
    createdAt: row.createdAt,
  };
}

function toWork(row: WorkRow): BotRoomWork {
  return {
    id: TrimmedNonEmptyString.make(row.id),
    roomId: BotRoomId.make(row.roomId),
    batchId: row.batchId ? TrimmedNonEmptyString.make(row.batchId) : null,
    targetBotId: TaskAgentId.make(row.targetBotId),
    targetBotName: TrimmedNonEmptyString.make(row.targetBotName),
    requestedByBotId: row.requestedByBotId ? TaskAgentId.make(row.requestedByBotId) : null,
    requestedByName: row.requestedByName,
    kind: row.kind === "research" ? "research" : "write",
    title: TrimmedNonEmptyString.make(row.title),
    brief: row.brief,
    status: row.status as BotRoomWorkStatus,
    gateReason: (row.gateReason ?? null) as BotRoomWorkGateReason | null,
    taskId: row.taskId ? TaskId.make(row.taskId) : null,
    threadId: row.threadId ? ThreadId.make(row.threadId) : null,
    summary: row.summary,
    output: row.output,
    errorText: row.errorText,
    followUpOf: row.followUpOf ? TrimmedNonEmptyString.make(row.followUpOf) : null,
    attempt: row.attempt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface BotRoomServiceShape {
  readonly list: Effect.Effect<ReadonlyArray<BotRoomSummary>, TaskError>;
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
  /** Deterministically waits until the room's active discussion runner reaches idle (for tests). */
  readonly waitForIdle: (roomId: BotRoomId) => Effect.Effect<void>;
  /** Startup recovery: reconciles durable work ledger, drains queues, settles batches, and resumes interrupted lead turns. */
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
  const taskAgentsOpt = yield* Effect.serviceOption(TaskAgentService);

  const slots = new Map<string, RoomRuntimeSlot>();
  const botDispatchLocks = new Map<string, Semaphore.Semaphore>();

  const getSlot = (roomId: string, initialGeneration = 0): RoomRuntimeSlot => {
    let slot = slots.get(roomId);
    if (!slot) {
      slot = createRuntimeSlot(initialGeneration);
      slots.set(roomId, slot);
    }
    return slot;
  };

  const getBotDispatchLock = (botId: string): Semaphore.Semaphore => {
    let lock = botDispatchLocks.get(botId);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      botDispatchLocks.set(botId, lock);
    }
    return lock;
  };

  const notifyIdleWaiters = (slot: RoomRuntimeSlot) => {
    if (slot.activeFibers.size === 0 && slot.phase === "idle" && slot.idleWaiters.length > 0) {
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
    slot.generation += 1;
    slot.phase = "idle";
    slot.thinkingBotIds.clear();
    slot.queuedBotIds = [];
    slot.fanoutCompleted = 0;
    slot.fanoutTotal = 0;
    slot.chainTurns = 0;
    slot.pendingFollowUp = null;
    const fibers = [...slot.activeFibers];
    slot.activeFibers.clear();
    yield* sql`
      UPDATE bot_rooms
      SET generation = ${slot.generation}, in_flight_since = NULL, in_flight_payload_json = NULL
      WHERE id = ${roomId}
    `.pipe(Effect.orElseSucceed(() => undefined));
    if (fibers.length > 0) {
      yield* Effect.forEach(fibers, (fiber) => Fiber.interrupt(fiber), {
        concurrency: "unbounded",
      });
    }
    notifyIdleWaiters(slot);
    return fibers.length;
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
      SELECT room_id AS "roomId", bot_id AS "botId", role, enabled, joined_at AS "joinedAt"
      FROM bot_room_members
      WHERE room_id = ${roomId}
      ORDER BY joined_at ASC
    `;
    const out: BotRoomMemberView[] = [];
    for (const row of rows) {
      const bot = botMap.get(row.botId);
      if (!bot) continue;
      out.push({
        botId: bot.agent.id,
        name: TrimmedNonEmptyString.make(bot.agent.name),
        slug: TrimmedNonEmptyString.make(botSlugFor(bot)),
        role:
          row.role === "lead" || row.role === "reviewer" || row.role === "member"
            ? row.role
            : "member",
        enabled: row.enabled === 1 && bot.agent.enabled && bot.agent.archivedAt === null,
        joinedAt: row.joinedAt,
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

      // Uploaded file/image attachment already persisted via `/api/attachments/upload`.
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
              code: "bot_room_invalid_attachment",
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
      WHERE room_id = ${roomId} AND hidden_reason IS NULL
        AND (text <> '' OR metadata_json LIKE '%"attachments":%')
      ORDER BY seq DESC
      LIMIT 1
    `;
    const latest = rows[0];
    if (!latest) return null;
    const text = latest.text.trim();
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

  const loadWorkRowById = Effect.fn("BotRoomService.loadWorkRowById")(function* (workId: string) {
    const rows = yield* sql<WorkRow>`
      SELECT id, room_id AS "roomId", batch_id AS "batchId", dispatch_key AS "dispatchKey",
             target_bot_id AS "targetBotId", target_bot_name AS "targetBotName",
             requested_by_bot_id AS "requestedByBotId", requested_by_name AS "requestedByName",
             kind, title, brief, status, gate_reason AS "gateReason",
             task_id AS "taskId", thread_id AS "threadId",
             summary, output, error_text AS "errorText",
             follow_up_of AS "followUpOf", attempt,
             started_at AS "startedAt", completed_at AS "completedAt",
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM bot_room_works
      WHERE id = ${workId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  });

  const loadWorkRowByDispatchKey = Effect.fn("BotRoomService.loadWorkRowByDispatchKey")(function* (
    dispatchKey: string,
  ) {
    const rows = yield* sql<WorkRow>`
      SELECT id, room_id AS "roomId", batch_id AS "batchId", dispatch_key AS "dispatchKey",
             target_bot_id AS "targetBotId", target_bot_name AS "targetBotName",
             requested_by_bot_id AS "requestedByBotId", requested_by_name AS "requestedByName",
             kind, title, brief, status, gate_reason AS "gateReason",
             task_id AS "taskId", thread_id AS "threadId",
             summary, output, error_text AS "errorText",
             follow_up_of AS "followUpOf", attempt,
             started_at AS "startedAt", completed_at AS "completedAt",
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM bot_room_works
      WHERE dispatch_key = ${dispatchKey}
      LIMIT 1
    `;
    return rows[0] ?? null;
  });

  const loadWorkRowByTaskId = Effect.fn("BotRoomService.loadWorkRowByTaskId")(function* (
    taskId: string,
  ) {
    const rows = yield* sql<WorkRow>`
      SELECT id, room_id AS "roomId", batch_id AS "batchId", dispatch_key AS "dispatchKey",
             target_bot_id AS "targetBotId", target_bot_name AS "targetBotName",
             requested_by_bot_id AS "requestedByBotId", requested_by_name AS "requestedByName",
             kind, title, brief, status, gate_reason AS "gateReason",
             task_id AS "taskId", thread_id AS "threadId",
             summary, output, error_text AS "errorText",
             follow_up_of AS "followUpOf", attempt,
             started_at AS "startedAt", completed_at AS "completedAt",
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM bot_room_works
      WHERE task_id = ${taskId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  });

  const loadRoomWorks = Effect.fn("BotRoomService.loadRoomWorks")(function* (roomId: BotRoomId) {
    const activeRows = yield* sql<WorkRow>`
      SELECT id, room_id AS "roomId", batch_id AS "batchId", dispatch_key AS "dispatchKey",
             target_bot_id AS "targetBotId", target_bot_name AS "targetBotName",
             requested_by_bot_id AS "requestedByBotId", requested_by_name AS "requestedByName",
             kind, title, brief, status, gate_reason AS "gateReason",
             task_id AS "taskId", thread_id AS "threadId",
             summary, output, error_text AS "errorText",
             follow_up_of AS "followUpOf", attempt,
             started_at AS "startedAt", completed_at AS "completedAt",
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM bot_room_works
      WHERE room_id = ${roomId} AND status IN ('awaiting_approval', 'queued', 'running')
      ORDER BY created_at DESC
    `;
    const recentRows = yield* sql<WorkRow>`
      SELECT id, room_id AS "roomId", batch_id AS "batchId", dispatch_key AS "dispatchKey",
             target_bot_id AS "targetBotId", target_bot_name AS "targetBotName",
             requested_by_bot_id AS "requestedByBotId", requested_by_name AS "requestedByName",
             kind, title, brief, status, gate_reason AS "gateReason",
             task_id AS "taskId", thread_id AS "threadId",
             summary, output, error_text AS "errorText",
             follow_up_of AS "followUpOf", attempt,
             started_at AS "startedAt", completed_at AS "completedAt",
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM bot_room_works
      WHERE room_id = ${roomId} AND status NOT IN ('awaiting_approval', 'queued', 'running')
      ORDER BY created_at DESC
      LIMIT ${ROOM_WORKS_WINDOW}
    `;
    const merged = new Map<string, BotRoomWork>();
    for (const row of [...activeRows, ...recentRows]) {
      merged.set(row.id, toWork(row));
    }
    return [...merged.values()];
  });

  const countActiveRoomWork = Effect.fn("BotRoomService.countActiveRoomWork")(function* (
    roomId: BotRoomId,
  ) {
    const [ledgerRow] = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS "count"
      FROM bot_room_works
      WHERE room_id = ${roomId} AND status IN ('queued', 'running')
    `;
    return ledgerRow?.count ?? 0;
  });

  const hasGlobalRunningWorkForBot = Effect.fn("BotRoomService.hasGlobalRunningWorkForBot")(
    function* (targetBotId: string) {
      const [row] = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS "count"
        FROM bot_room_works
        WHERE target_bot_id = ${targetBotId} AND status = 'running'
      `;
      return (row?.count ?? 0) > 0;
    },
  );

  const buildSummary = Effect.fn("BotRoomService.buildSummary")(function* (
    row: RoomRow,
    botMap: ReadonlyMap<string, Bot>,
  ) {
    const roomId = BotRoomId.make(row.id);
    const members = yield* loadMembers(roomId, botMap);
    const preview = yield* loadLastPreview(roomId);
    const activeWorkCount = yield* countActiveRoomWork(roomId);
    const slot = slots.get(row.id);
    return {
      id: roomId,
      title: TrimmedNonEmptyString.make(row.title),
      description: row.description,
      leadBotId: row.leadBotId ? TaskAgentId.make(row.leadBotId) : null,
      moderatorWrapUp: false,
      autoContinue: row.autoContinue === 1,
      leadFirst: row.leadBotId !== null,
      fastChat: row.fastChat !== 0,
      contextRefs: parseContextRefs(row.contextRefsJson),
      maxChainTurns: row.maxChainTurns,
      budgetUsd: row.budgetUsd,
      spentUsd: Math.round(row.spentUsd * 10_000) / 10_000,
      paused: row.paused === 1,
      pauseReason: row.pauseReason,
      members,
      runtime: toRuntimeState(slot, activeWorkCount),
      lastMessagePreview: preview,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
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
      ORDER BY seq DESC
      LIMIT ${bounded}
    `;
    return rows.toReversed().map(toMessage);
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
    return rows.map(toMessage);
  });

  const appendMessage = Effect.fn("BotRoomService.appendMessage")(function* (input: {
    readonly roomId: BotRoomId;
    readonly kind: BotRoomMessageKind;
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
        return toMessage({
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

  let scheduleBatchFollowUpRef: (input: PendingLeadWake) => Effect.Effect<void, never> = () =>
    Effect.void;

  const maybeSettleBatch = Effect.fn("BotRoomService.maybeSettleBatch")(function* (
    batchId: string | null | undefined,
  ) {
    if (!batchId) return null as string | null;
    const rows = yield* sql<WorkRow>`
      SELECT id, room_id AS "roomId", batch_id AS "batchId", dispatch_key AS "dispatchKey",
             target_bot_id AS "targetBotId", target_bot_name AS "targetBotName",
             requested_by_bot_id AS "requestedByBotId", requested_by_name AS "requestedByName",
             kind, title, brief, status, gate_reason AS "gateReason",
             task_id AS "taskId", thread_id AS "threadId",
             summary, output, error_text AS "errorText",
             follow_up_of AS "followUpOf", attempt,
             started_at AS "startedAt", completed_at AS "completedAt",
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM bot_room_works
      WHERE batch_id = ${batchId}
      ORDER BY created_at ASC
    `;
    if (rows.length === 0) return null as string | null;
    const allTerminal = rows.every((row) =>
      TERMINAL_WORK_STATUSES.has(row.status as BotRoomWorkStatus),
    );
    if (!allTerminal) return null as string | null;

    const at = yield* nowIso;
    const settled = yield* sql<{
      readonly id: string;
      readonly roomId: string;
      readonly leadBotId: string | null;
    }>`
      UPDATE bot_room_batches
      SET status = 'settled', settled_at = ${at}
      WHERE id = ${batchId} AND status = 'open'
      RETURNING id, room_id AS "roomId", lead_bot_id AS "leadBotId"
    `;
    const winner = settled[0];
    if (!winner) return null as string | null;

    const roomId = BotRoomId.make(winner.roomId);
    const roomRow = yield* loadRoomRow(roomId);
    if (!roomRow || roomRow.paused === 1) return null as string | null;
    const leadId = winner.leadBotId ?? roomRow.leadBotId;
    if (!leadId) return null as string | null;

    const works = rows.map(toWork);
    // Do not wake Lead if every work in the batch was dismissed/stopped by the user with nothing completed/failed/blocked.
    const hasMeaningfulOutcome = works.some(
      (w) => w.status === "done" || w.status === "blocked" || w.status === "failed",
    );
    if (!hasMeaningfulOutcome) return null as string | null;

    const slot = getSlot(roomId, roomRow.generation);
    yield* scheduleBatchFollowUpRef({
      roomId,
      targetBotId: TaskAgentId.make(leadId),
      triggerKey: `batch:${batchId}`,
      batchId,
      wakeNote: buildBatchFollowUpWakeNote(works),
      autoContinue: roomRow.autoContinue === 1 || slot.turnAutoContinue,
    });
    return winner.roomId;
  });

  const startWorkNow = Effect.fn("BotRoomService.startWorkNow")(function* (input: {
    readonly work: WorkRow;
    readonly roomTitle: string;
    readonly autoContinue: boolean;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  }) {
    const at = yield* nowIso;
    const resolvedAttachments =
      input.attachments !== undefined
        ? input.attachments
        : selectRoomTurnAttachments(
            yield* loadMessages(BotRoomId.make(input.work.roomId), 20).pipe(
              Effect.orElseSucceed(() => [] as ReadonlyArray<BotRoomMessage>),
            ),
          );
    const assignedResult = yield* bots
      .assign({
        agentId: TaskAgentId.make(input.work.targetBotId),
        requestId: input.work.dispatchKey,
        title: input.work.title,
        description: buildRoomTaskDescription(input.work.brief, {
          roomId: input.work.roomId,
          modeLabel: input.autoContinue ? "autonomous room execution" : "room task execution",
        }),
        sourceRoomId: input.work.roomId,
        sourceRoomTitle: input.roomTitle,
        autoContinue: input.autoContinue,
        ...(resolvedAttachments.length > 0 ? { attachments: resolvedAttachments } : {}),
      })
      .pipe(Effect.result);

    if (assignedResult._tag === "Success") {
      const assigned = assignedResult.success;
      yield* sql`
        UPDATE bot_room_works
        SET status = 'running',
            gate_reason = NULL,
            task_id = ${assigned.id},
            error_text = NULL,
            started_at = COALESCE(started_at, ${at}),
            updated_at = ${at}
        WHERE id = ${input.work.id}
      `;
      yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.work.roomId}`;
    } else {
      const errorMsg = assignedResult.failure.message || "Could not dispatch work to this Bot.";
      yield* Effect.logWarning("BotRoomService.startWorkNow assign failed", {
        roomId: input.work.roomId,
        workId: input.work.id,
        targetBotId: input.work.targetBotId,
        error: errorMsg,
      });
      yield* sql`
        UPDATE bot_room_works
        SET status = 'failed',
            gate_reason = NULL,
            error_text = ${errorMsg},
            completed_at = ${at},
            updated_at = ${at}
        WHERE id = ${input.work.id}
      `;
      yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.work.roomId}`;
    }

    const refreshed = yield* loadWorkRowById(input.work.id);
    return toWork(refreshed ?? input.work);
  });

  const drainBotQueue = Effect.fn("BotRoomService.drainBotQueue")(function* (targetBotId: string) {
    const lock = getBotDispatchLock(targetBotId);
    const settledBatches: string[] = [];

    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        for (let guard = 0; guard < 20; guard += 1) {
          const busy = yield* hasGlobalRunningWorkForBot(targetBotId);
          if (busy) return;
          const nextRows = yield* sql<WorkRow>`
            SELECT id, room_id AS "roomId", batch_id AS "batchId", dispatch_key AS "dispatchKey",
                   target_bot_id AS "targetBotId", target_bot_name AS "targetBotName",
                   requested_by_bot_id AS "requestedByBotId", requested_by_name AS "requestedByName",
                   kind, title, brief, status, gate_reason AS "gateReason",
                   task_id AS "taskId", thread_id AS "threadId",
                   summary, output, error_text AS "errorText",
                   follow_up_of AS "followUpOf", attempt,
                   started_at AS "startedAt", completed_at AS "completedAt",
                   created_at AS "createdAt", updated_at AS "updatedAt"
            FROM bot_room_works
            WHERE target_bot_id = ${targetBotId} AND status = 'queued'
            ORDER BY created_at ASC
            LIMIT 1
          `;
          const nextWork = nextRows[0];
          if (!nextWork) return;
          const roomRow = yield* loadRoomRow(BotRoomId.make(nextWork.roomId));
          if (!roomRow) {
            const at = yield* nowIso;
            yield* sql`
              UPDATE bot_room_works
              SET status = 'stopped', completed_at = ${at}, updated_at = ${at}
              WHERE id = ${nextWork.id}
            `;
            if (nextWork.batchId) settledBatches.push(nextWork.batchId);
            continue;
          }
          const started = yield* startWorkNow({
            work: nextWork,
            roomTitle: roomRow.title,
            autoContinue: roomRow.autoContinue === 1,
          });
          if (started.status === "failed") {
            if (started.batchId) settledBatches.push(started.batchId);
            continue;
          }
          return;
        }
      }),
    );

    for (const batchId of settledBatches) {
      yield* maybeSettleBatch(batchId);
    }
  });

  const enqueueWork = Effect.fn("BotRoomService.enqueueWork")(function* (input: {
    readonly roomId: BotRoomId;
    readonly roomTitle: string;
    readonly batchId: string | null;
    readonly triggerKey: string;
    readonly targetBot: Bot;
    readonly requestedByBot: Bot | null;
    readonly kind: BotRoomProposalKind;
    readonly title: string;
    readonly brief: string;
    readonly followUpOf: string | null;
    readonly autoContinue: boolean;
    readonly bypassApproval: boolean;
    readonly providers: Effect.Success<ProviderRegistry["Service"]["getProviders"]> | undefined;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  }) {
    const dispatchKey = computeDispatchKey({
      roomId: input.roomId,
      triggerKey: input.triggerKey,
      targetBotId: input.targetBot.agent.id,
      title: input.title,
    });

    const lock = getBotDispatchLock(input.targetBot.agent.id);
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const existing = yield* loadWorkRowByDispatchKey(dispatchKey);
        if (existing) {
          return { work: toWork(existing), deduplicated: true };
        }

        let attempt = 1;
        let normalizedFollowUp: string | null = null;
        if (input.followUpOf) {
          const parent = yield* loadWorkRowById(input.followUpOf);
          if (parent && parent.roomId === input.roomId) {
            normalizedFollowUp = parent.id;
            attempt = parent.attempt + 1;
          }
        }

        const instanceId = input.targetBot.agent.config.modelSelection.instanceId;
        const driver = input.providers
          ? resolveAgentProviderDriver(input.providers, instanceId)
          : undefined;
        const canAutoReadOnly =
          input.kind === "research" &&
          driver !== undefined &&
          READ_ONLY_SUPPORTED_DRIVERS.has(driver);

        let initialStatus: BotRoomWorkStatus = "queued";
        let gateReason: BotRoomWorkGateReason | null = null;

        if (!input.bypassApproval && attempt > MAX_LINEAGE_ATTEMPTS) {
          initialStatus = "awaiting_approval";
          gateReason = "lineage_attempt_limit";
        } else if (!input.bypassApproval && !input.autoContinue && !canAutoReadOnly) {
          initialStatus = "awaiting_approval";
          gateReason =
            input.kind === "research"
              ? "driver_readonly_unsupported"
              : "policy_write_requires_approval";
        }

        const at = yield* nowIso;
        const workId = TrimmedNonEmptyString.make(`rwork-${yield* crypto.uuidV4()}`);
        const insertedRow: WorkRow = {
          id: workId,
          roomId: input.roomId,
          batchId: input.batchId,
          dispatchKey,
          targetBotId: input.targetBot.agent.id,
          targetBotName: input.targetBot.agent.name,
          requestedByBotId: input.requestedByBot ? input.requestedByBot.agent.id : null,
          requestedByName: input.requestedByBot ? input.requestedByBot.agent.name : null,
          kind: input.kind,
          title: input.title,
          brief: input.brief,
          status: initialStatus,
          gateReason,
          taskId: null,
          threadId: null,
          summary: null,
          output: null,
          errorText: null,
          followUpOf: normalizedFollowUp,
          attempt,
          startedAt: null,
          completedAt: null,
          createdAt: at,
          updatedAt: at,
        };

        yield* sql`
          INSERT INTO bot_room_works (
            id, room_id, batch_id, dispatch_key,
            target_bot_id, target_bot_name,
            requested_by_bot_id, requested_by_name,
            kind, title, brief, status, gate_reason,
            task_id, thread_id, summary, output, error_text,
            follow_up_of, attempt, started_at, completed_at,
            created_at, updated_at
          ) VALUES (
            ${insertedRow.id}, ${insertedRow.roomId}, ${insertedRow.batchId}, ${insertedRow.dispatchKey},
            ${insertedRow.targetBotId}, ${insertedRow.targetBotName},
            ${insertedRow.requestedByBotId}, ${insertedRow.requestedByName},
            ${insertedRow.kind}, ${insertedRow.title}, ${insertedRow.brief},
            ${insertedRow.status}, ${insertedRow.gateReason},
            NULL, NULL, NULL, NULL, NULL,
            ${insertedRow.followUpOf}, ${insertedRow.attempt}, NULL, NULL,
            ${insertedRow.createdAt}, ${insertedRow.updatedAt}
          )
        `;

        let finalWork: BotRoomWork = toWork(insertedRow);
        if (initialStatus === "queued") {
          const busy = yield* hasGlobalRunningWorkForBot(input.targetBot.agent.id);
          if (!busy) {
            finalWork = yield* startWorkNow({
              work: insertedRow,
              roomTitle: input.roomTitle,
              autoContinue: input.autoContinue,
              attachments: input.attachments,
            });
          }
        }

        yield* appendMessage({
          roomId: input.roomId,
          kind: "work",
          authorBotId: input.targetBot.agent.id,
          authorName: input.targetBot.agent.name,
          authorSlug: botSlugFor(input.targetBot),
          text: input.title,
          metadata: { workId: finalWork.id },
        });

        return { work: finalWork, deduplicated: false };
      }),
    );
  });

  const handleVoiceDispatches = Effect.fn("BotRoomService.handleVoiceDispatches")(
    function* (input: {
      readonly roomId: BotRoomId;
      readonly roomRow: RoomRow;
      readonly triggerKey: string;
      readonly sourceMessageId: string;
      readonly autoContinue: boolean;
      readonly speakerBot: Bot;
      readonly dispatchScope: BotRoomDispatchScope;
      readonly members: ReadonlyArray<BotRoomMemberView>;
      readonly botMap: ReadonlyMap<string, Bot>;
      readonly specs: ReadonlyArray<ParsedDispatchSpec>;
      readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
    }) {
      if (input.dispatchScope === "none" || input.specs.length === 0) {
        return [];
      }

      const memberCandidates: MentionCandidate[] = input.members.map((m) => ({
        id: m.botId,
        slug: m.slug,
        name: m.name,
        enabled: m.enabled,
      }));

      const resolvedSpecs: Array<{ readonly spec: ParsedDispatchSpec; readonly targetBot: Bot }> =
        [];
      for (const spec of input.specs) {
        const candidate = spec.to
          ? resolveProposalTargetCandidate(spec.to, memberCandidates)
          : null;
        const targetBot =
          (candidate ? input.botMap.get(candidate.id) : undefined) ??
          (!spec.to ? input.speakerBot : undefined);

        if (!targetBot) {
          yield* Effect.logWarning("BotRoomService.handleVoiceDispatches unknown target skipped", {
            roomId: input.roomId,
            speakerBotId: input.speakerBot.agent.id,
            rawTarget: spec.to,
          });
          continue;
        }

        // Gentle Star invariant: self_only scope may ONLY target the speaker itself.
        if (
          input.dispatchScope === "self_only" &&
          targetBot.agent.id !== input.speakerBot.agent.id
        ) {
          yield* Effect.logWarning(
            "BotRoomService.handleVoiceDispatches rejected cross-bot dispatch from non-lead",
            {
              roomId: input.roomId,
              speakerBotId: input.speakerBot.agent.id,
              targetBotId: targetBot.agent.id,
            },
          );
          continue;
        }

        resolvedSpecs.push({ spec, targetBot });
      }

      if (resolvedSpecs.length === 0) {
        return [];
      }

      const providers = Option.isSome(providerRegistryOpt)
        ? yield* providerRegistryOpt.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
        : undefined;

      let batchId: string | null = null;
      if (input.dispatchScope === "lead") {
        const at = yield* nowIso;
        batchId = `rbatch-${yield* crypto.uuidV4()}`;
        yield* sql`
        INSERT INTO bot_room_batches (
          id, room_id, lead_bot_id, source_message_id, status, created_at, settled_at
        ) VALUES (
          ${batchId}, ${input.roomId}, ${input.speakerBot.agent.id}, ${input.sourceMessageId},
          'open', ${at}, NULL
        )
      `;
      }

      const created: BotRoomWork[] = [];
      for (const { spec, targetBot } of resolvedSpecs) {
        const outcome = yield* enqueueWork({
          roomId: input.roomId,
          roomTitle: input.roomRow.title,
          batchId,
          triggerKey: input.triggerKey,
          targetBot,
          requestedByBot: input.speakerBot,
          kind: spec.kind,
          title: spec.title,
          brief: spec.brief,
          followUpOf: spec.followUpOf ?? null,
          autoContinue: input.autoContinue,
          bypassApproval: false,
          providers,
          attachments: input.attachments,
        });
        created.push(outcome.work);
      }

      if (batchId) {
        yield* maybeSettleBatch(batchId);
      }

      return created;
    },
  );

  const runBotTurn = Effect.fn("BotRoomService.runBotTurn")(function* (input: {
    readonly roomId: BotRoomId;
    readonly roomRow: RoomRow;
    readonly generation: number;
    readonly triggerKey: string;
    readonly bot: Bot;
    readonly members: ReadonlyArray<BotRoomMemberView>;
    readonly botMap: ReadonlyMap<string, Bot>;
    readonly snapshotMessages: ReadonlyArray<BotRoomMessage>;
    readonly worksById: ReadonlyMap<string, BotRoomWork>;
    readonly contextDigest: string;
    readonly dispatchScope: BotRoomDispatchScope;
    readonly wakeNote?: string | undefined;
  }) {
    const slot = getSlot(input.roomId);
    if (slot.generation !== input.generation) {
      return {
        botName: input.bot.agent.name,
        spoke: false,
        passed: false,
        errorMessage: null as string | null,
        errorCode: null as string | null,
        dispatchedCount: 0,
        budgetExceeded: false,
      };
    }
    if (Option.isNone(voiceOpt)) {
      return {
        botName: input.bot.agent.name,
        spoke: false,
        passed: true,
        errorMessage: null as string | null,
        errorCode: null as string | null,
        dispatchedCount: 0,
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

      const systemPrompt = buildBotRoomSystemPrompt({
        roomTitle: input.roomRow.title,
        roomDescription: input.roomRow.description,
        bot: input.bot,
        botSlug: slug,
        members: input.members,
        memories: relevantMemories,
        contextDigest: effectiveContextDigest,
        dispatchScope: input.dispatchScope,
        wakeNote: input.wakeNote,
      });

      const historyText = projectBotRoomHistory(
        input.snapshotMessages,
        input.bot.agent.id,
        "Owner",
        input.worksById,
      );
      const sinceOwner = formatRoomSinceOwner(input.snapshotMessages, input.bot.agent.id);
      const userPrompt = [
        historyText,
        sinceOwner ? `\n${sinceOwner}` : "",
        `\nRespond now as ${input.bot.agent.name} (@${slug}), or output exactly (no output) to stay silent.`,
      ]
        .filter(Boolean)
        .join("\n");

      const speakResult = yield* voiceOpt.value
        .speak({
          bot: input.bot,
          systemPrompt,
          userPrompt,
          ...(turnImages.length > 0 ? { attachments: turnImages } : {}),
          timeoutMs: BOT_ROOM_VOICE_TIMEOUT_MS,
          reasoningMode: input.roomRow.fastChat !== 0 ? "low" : "preserve",
        })
        .pipe(Effect.result);

      if (slot.generation !== input.generation) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: false,
          errorMessage: null as string | null,
          errorCode: null as string | null,
          dispatchedCount: 0,
          budgetExceeded: false,
        };
      }

      const spoken = speakResult._tag === "Success" ? speakResult.success : null;
      const errorMessage = speakResult._tag === "Failure" ? speakResult.failure.message : null;
      const errorCode = speakResult._tag === "Failure" ? (speakResult.failure.code ?? null) : null;
      if (speakResult._tag === "Failure") {
        yield* Effect.logWarning("BotRoomService.runBotTurn voice call failed", {
          roomId: input.roomId,
          botId: input.bot.agent.id,
          botName: input.bot.agent.name,
          code: speakResult.failure.code,
          error: speakResult.failure.message,
        });
      }

      const spend = yield* recordSpend(input.roomId, spoken?.estimatedCostUsd ?? 0.0005);
      let budgetExceeded = spend.budgetUsd !== null && spend.spentUsd >= spend.budgetUsd;

      if (!spoken) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: errorMessage === null,
          errorMessage,
          errorCode,
          dispatchedCount: 0,
          budgetExceeded,
        };
      }

      let parsed = parseBotRoomReply(spoken.text);

      // Gentle Star I0 enforcement: non-lead members in discussion cannot dispatch.
      if (
        input.dispatchScope === "none" &&
        (parsed.dispatches.length > 0 || parsed.parseError !== null)
      ) {
        yield* Effect.logWarning("BotRoomService.runBotTurn rejected non-lead member dispatch", {
          roomId: input.roomId,
          botId: input.bot.agent.id,
          count: parsed.dispatches.length,
        });
        if (!parsed.visibleText) {
          yield* appendMessage({
            roomId: input.roomId,
            kind: "bot",
            authorBotId: input.bot.agent.id,
            authorName: input.bot.agent.name,
            authorSlug: slug,
            text: "",
            hiddenReason: "member_dispatch_rejected",
          });
          return {
            botName: input.bot.agent.name,
            spoke: false,
            passed: true,
            errorMessage: null as string | null,
            errorCode: null as string | null,
            dispatchedCount: 0,
            budgetExceeded,
          };
        }
        parsed = {
          ...parsed,
          dispatches: [],
          parseError: null,
          rawMalformedBlock: null,
        };
      }

      // Strict decode repair: 1 fast low-reasoning repair retry if dispatch JSON was malformed.
      let dispatchFormatError: string | null = null;
      if (
        parsed.parseError !== null &&
        input.dispatchScope !== "none" &&
        parsed.rawMalformedBlock !== null &&
        !budgetExceeded &&
        slot.generation === input.generation
      ) {
        const allowedTargets =
          input.dispatchScope === "self_only"
            ? [input.bot.agent.name]
            : input.members.filter((m) => m.enabled).map((m) => m.name);
        const repairPrompt = buildDispatchRepairPrompt({
          rawMalformedBlock: parsed.rawMalformedBlock,
          parseError: parsed.parseError,
          allowedTargets,
        });
        const repairRes = yield* voiceOpt.value
          .speak({
            bot: input.bot,
            systemPrompt: "Fix the malformed JSON dispatch block strictly as instructed.",
            userPrompt: repairPrompt,
            timeoutMs: 45_000,
            reasoningMode: "low",
          })
          .pipe(Effect.result);

        if (repairRes._tag === "Success") {
          const repairSpend = yield* recordSpend(
            input.roomId,
            repairRes.success.estimatedCostUsd ?? 0.0005,
          );
          if (repairSpend.budgetUsd !== null && repairSpend.spentUsd >= repairSpend.budgetUsd) {
            budgetExceeded = true;
          }
          const repaired = parseBotRoomReply(repairRes.success.text);
          if (repaired.parseError === null && repaired.dispatches.length > 0) {
            parsed = {
              ...parsed,
              dispatches: [...parsed.dispatches, ...repaired.dispatches],
              parseError: null,
              rawMalformedBlock: null,
            };
          } else {
            dispatchFormatError = repaired.parseError ?? parsed.parseError;
          }
        } else {
          dispatchFormatError = parsed.parseError;
        }
      }

      if (parsed.passed && dispatchFormatError === null) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: true,
          errorMessage: null as string | null,
          errorCode: null as string | null,
          dispatchedCount: 0,
          budgetExceeded,
        };
      }

      if (slot.generation !== input.generation) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: false,
          errorMessage: null as string | null,
          errorCode: null as string | null,
          dispatchedCount: 0,
          budgetExceeded,
        };
      }

      const currentLog = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
      if (slot.generation !== input.generation) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: false,
          errorMessage: null as string | null,
          errorCode: null as string | null,
          dispatchedCount: 0,
          budgetExceeded,
        };
      }

      let postedMessageId = `turn-${input.triggerKey}`;
      if (parsed.visibleText) {
        const repeatedId = findRepeatedPeerMessageId(
          currentLog,
          input.bot.agent.id,
          parsed.visibleText,
        );
        if (repeatedId !== null && parsed.dispatches.length === 0 && dispatchFormatError === null) {
          return {
            botName: input.bot.agent.name,
            spoke: false,
            passed: true,
            errorMessage: null as string | null,
            errorCode: null as string | null,
            dispatchedCount: 0,
            budgetExceeded,
          };
        }

        const appended = yield* appendMessage({
          roomId: input.roomId,
          kind: "bot",
          authorBotId: input.bot.agent.id,
          authorName: input.bot.agent.name,
          authorSlug: slug,
          text: parsed.visibleText,
        });
        postedMessageId = appended.id;
      }

      let dispatchedCount = 0;
      if (parsed.dispatches.length > 0 && slot.generation === input.generation) {
        const works = yield* handleVoiceDispatches({
          roomId: input.roomId,
          roomRow: input.roomRow,
          triggerKey: input.triggerKey,
          sourceMessageId: postedMessageId,
          autoContinue: input.roomRow.autoContinue === 1 || slot.turnAutoContinue,
          speakerBot: input.bot,
          dispatchScope: input.dispatchScope,
          members: input.members,
          botMap: input.botMap,
          specs: parsed.dispatches,
          attachments: turnAttachments,
        });
        dispatchedCount = works.length;
      }

      if (dispatchFormatError !== null && slot.generation === input.generation) {
        yield* Effect.logWarning("BotRoomService.runBotTurn dispatch parse failed after repair", {
          roomId: input.roomId,
          botId: input.bot.agent.id,
          error: dispatchFormatError,
        });
        yield* appendMessage({
          roomId: input.roomId,
          kind: "system",
          authorBotId: null,
          authorName: "Room",
          authorSlug: null,
          text: `${input.bot.agent.name} 刚刚派活时格式出了岔子，任务没有发出去，可以再说一声让它重派。`,
        });
      }

      return {
        botName: input.bot.agent.name,
        spoke: Boolean(parsed.visibleText) || dispatchedCount > 0,
        passed: false,
        errorMessage: null as string | null,
        errorCode: null as string | null,
        dispatchedCount,
        budgetExceeded,
      };
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          slot.thinkingBotIds.delete(input.bot.agent.id);
        }),
      ),
    );
  });

  const runBotTurnWithRetry = Effect.fn("BotRoomService.runBotTurnWithRetry")(function* (input: {
    readonly roomId: BotRoomId;
    readonly roomRow: RoomRow;
    readonly generation: number;
    readonly triggerKey: string;
    readonly bot: Bot;
    readonly members: ReadonlyArray<BotRoomMemberView>;
    readonly botMap: ReadonlyMap<string, Bot>;
    readonly snapshotMessages: ReadonlyArray<BotRoomMessage>;
    readonly worksById: ReadonlyMap<string, BotRoomWork>;
    readonly contextDigest: string;
    readonly dispatchScope: BotRoomDispatchScope;
    readonly wakeNote?: string | undefined;
    readonly allowRetry: boolean;
  }) {
    const slot = getSlot(input.roomId);
    const first = yield* runBotTurn(input);
    const shouldRetry =
      input.allowRetry &&
      !first.spoke &&
      !first.budgetExceeded &&
      first.errorCode !== null &&
      RETRYABLE_VOICE_ERROR_CODES.has(first.errorCode) &&
      slot.generation === input.generation;
    if (!shouldRetry) {
      return { ...first, retried: false };
    }

    yield* Effect.logWarning("BotRoomService.runBotTurnWithRetry retrying transient voice error", {
      roomId: input.roomId,
      botId: input.bot.agent.id,
      botName: input.bot.agent.name,
      code: first.errorCode,
    });
    yield* Effect.yieldNow;

    const latestRoom = yield* loadRoomRow(input.roomId);
    if (!latestRoom || latestRoom.paused === 1 || slot.generation !== input.generation) {
      return { ...first, retried: false };
    }
    const freshMessages = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
    const freshWorks = yield* loadRoomWorks(input.roomId);
    if (slot.generation !== input.generation) {
      return { ...first, retried: false };
    }

    const second = yield* runBotTurn({
      ...input,
      roomRow: latestRoom,
      snapshotMessages: freshMessages,
      worksById: new Map(freshWorks.map((w) => [w.id, w])),
    });
    return { ...second, retried: true };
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

  // Gentle-Star sequential turn runner: Lead-only by default, `@Name` grants `self_only`, `@all` grants Lead-only dispatch.
  const runRoomTurn = Effect.fn("BotRoomService.runRoomTurn")(function* (input: {
    readonly roomId: BotRoomId;
    readonly generation: number;
    readonly triggerKey: string;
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

    let targets: Array<{ readonly bot: Bot; readonly dispatchScope: BotRoomDispatchScope }> = [];

    if (input.explicitMentionIds.length > 0) {
      const validSet = new Set(enabledMembers.map((m) => m.botId));
      const ids = [...new Set(input.explicitMentionIds.filter((id) => validSet.has(id)))];
      targets = ids.flatMap((id) => {
        const bot = botMap.get(id);
        if (!bot) return [];
        return [
          {
            bot,
            dispatchScope: id === enabledLeadId ? "lead" : ("self_only" as BotRoomDispatchScope),
          },
        ];
      });
    } else if (mentionsAllBots(input.ownerText, candidates)) {
      const ids = orderLeadFirst(enabledMembers.map((m) => m.botId));
      targets = ids.flatMap((id) => {
        const bot = botMap.get(id);
        if (!bot) return [];
        return [
          {
            bot,
            dispatchScope: id === enabledLeadId ? "lead" : ("none" as BotRoomDispatchScope),
          },
        ];
      });
    } else {
      const parsedMentions = extractMentionedBots(input.ownerText, candidates, {
        maxCount: enabledMembers.length,
        matchBareName: false,
      });
      if (parsedMentions.length > 0) {
        targets = parsedMentions.flatMap((c) => {
          const id = TaskAgentId.make(c.id);
          const bot = botMap.get(id);
          if (!bot) return [];
          return [
            {
              bot,
              dispatchScope: id === enabledLeadId ? "lead" : ("self_only" as BotRoomDispatchScope),
            },
          ];
        });
      } else if (enabledLeadId) {
        const leadBot = botMap.get(enabledLeadId);
        if (leadBot) {
          targets = [{ bot: leadBot, dispatchScope: "lead" }];
        }
      } else {
        targets = enabledMembers.flatMap((m) => {
          const bot = botMap.get(m.botId);
          return bot ? [{ bot, dispatchScope: "none" as BotRoomDispatchScope }] : [];
        });
      }
    }

    if (targets.length === 0) return;

    slot.phase = "fanout";
    slot.fanoutTotal = targets.length;
    slot.fanoutCompleted = 0;
    slot.queuedBotIds = targets.slice(1).map((t) => t.bot.agent.id);

    const allowRetry = roomRow.autoContinue === 1 || slot.turnAutoContinue;
    const failedNames: string[] = [];
    let firstError: string | null = null;
    let spokeAny = false;

    for (let idx = 0; idx < targets.length; idx += 1) {
      if (slot.generation !== input.generation) return;
      const current = targets[idx]!;
      slot.queuedBotIds = targets.slice(idx + 1).map((t) => t.bot.agent.id);

      const latestMessages = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
      const latestWorks = yield* loadRoomWorks(input.roomId);
      if (slot.generation !== input.generation) return;

      const res = yield* runBotTurnWithRetry({
        roomId: input.roomId,
        roomRow,
        generation: input.generation,
        triggerKey: `${input.triggerKey}:${current.bot.agent.id}`,
        bot: current.bot,
        members,
        botMap,
        snapshotMessages: latestMessages,
        worksById: new Map(latestWorks.map((w) => [w.id, w])),
        contextDigest,
        dispatchScope: current.dispatchScope,
        allowRetry,
      });

      if (slot.generation !== input.generation) return;
      slot.fanoutCompleted += 1;
      if (res.spoke) spokeAny = true;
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
      const names = failedNames.join("、");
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
    readonly autoContinue: boolean;
    readonly resumeCount: number;
  }) {
    const slot = getSlot(input.roomId);
    slot.phase = "fanout";
    slot.fanoutCompleted = 0;
    slot.fanoutTotal = 0;
    slot.chainTurns = 0;
    slot.turnAutoContinue = input.autoContinue;
    yield* markRoomInFlight(input.roomId, {
      kind: "room_turn",
      autoContinue: input.autoContinue,
      resumeCount: input.resumeCount,
      triggerKey: input.triggerKey,
      ownerText: input.ownerText,
      explicitMentionIds: input.explicitMentionIds,
    });

    const runner = runRoomTurn({
      roomId: input.roomId,
      generation: input.generation,
      triggerKey: input.triggerKey,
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
              slot.queuedBotIds = [];
            }
            if (!interruptedByShutdown && slot.generation === input.generation) {
              yield* clearRoomInFlight(input.roomId);
              const pending = slot.pendingFollowUp;
              if (pending !== null) {
                slot.pendingFollowUp = null;
                yield* scheduleBatchFollowUpRef(pending);
              }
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

  const scheduleBatchFollowUp = Effect.fn("BotRoomService.scheduleBatchFollowUp")(
    function* (input: PendingLeadWake) {
      const roomRow = yield* loadRoomRow(input.roomId);
      if (!roomRow || roomRow.paused === 1) return;
      const slot = getSlot(input.roomId, roomRow.generation);
      if (slot.activeFibers.size > 0 || slot.phase !== "idle") {
        slot.pendingFollowUp = input;
        return;
      }

      const generation = slot.generation;
      const resumeCount = input.resumeCount ?? 0;
      slot.chainTurns += 1;
      slot.turnAutoContinue = input.autoContinue;
      slot.phase = "relay";
      yield* markRoomInFlight(input.roomId, {
        kind: "batch_followup",
        autoContinue: input.autoContinue,
        resumeCount,
        triggerKey: input.triggerKey,
        ...(input.batchId ? { batchId: input.batchId } : {}),
        targetBotId: input.targetBotId,
        wakeNote: input.wakeNote,
      });

      const runner = Effect.gen(function* () {
        const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
        const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
        const latestRoom = yield* loadRoomRow(input.roomId);
        if (!latestRoom || latestRoom.paused === 1 || slot.generation !== generation) return;
        const members = yield* loadMembers(input.roomId, botMap);
        const enabledMembers = members.filter((m) => m.enabled);
        const targetBot = botMap.get(input.targetBotId);
        if (!targetBot || !enabledMembers.some((m) => m.botId === targetBot.agent.id)) return;

        const refs = parseContextRefs(latestRoom.contextRefsJson);
        const contextDigest = yield* buildContextDigest(refs).pipe(Effect.orElseSucceed(() => ""));
        const latestMessages = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
        const latestWorks = yield* loadRoomWorks(input.roomId);
        if (slot.generation !== generation) return;

        const res = yield* runBotTurnWithRetry({
          roomId: input.roomId,
          roomRow: latestRoom,
          generation,
          triggerKey: input.triggerKey,
          bot: targetBot,
          members,
          botMap,
          snapshotMessages: latestMessages,
          worksById: new Map(latestWorks.map((w) => [w.id, w])),
          contextDigest,
          dispatchScope: targetBot.agent.id === latestRoom.leadBotId ? "lead" : "none",
          wakeNote: input.wakeNote,
          allowRetry: input.autoContinue || latestRoom.autoContinue === 1,
        });

        if (slot.generation !== generation) return;
        if (res.budgetExceeded) {
          yield* pauseForBudget(input.roomId, generation);
          return;
        }
        if (res.errorMessage !== null) {
          yield* appendMessage({
            roomId: input.roomId,
            kind: "system",
            authorBotId: null,
            authorName: "Room",
            authorSlug: null,
            text: `${res.botName} 在任务完成后没能接上回复（${res.errorMessage}），可以发句消息让它继续。`,
          });
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning("BotRoomService.scheduleBatchFollowUp failed", {
                roomId: input.roomId,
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
                slot.generation === generation;
              if (slot.generation === generation) {
                slot.phase = "idle";
                slot.thinkingBotIds.clear();
                slot.queuedBotIds = [];
              }
              if (!interruptedByShutdown && slot.generation === generation) {
                yield* clearRoomInFlight(input.roomId);
                const pending = slot.pendingFollowUp;
                if (pending !== null) {
                  slot.pendingFollowUp = null;
                  yield* scheduleBatchFollowUpRef(pending);
                }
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
    },
    (effect, input) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning("BotRoomService.scheduleBatchFollowUp setup failed", {
                roomId: input.roomId,
                cause: String(cause),
              }),
        ),
      ),
  );
  scheduleBatchFollowUpRef = scheduleBatchFollowUp;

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
    const works = yield* loadRoomWorks(input.roomId);
    return { room, messages, decisions, works } satisfies BotRoomDetail;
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
    // Default to autonomous dispatch (no approval clutter) unless caller explicitly opts into manual approval.
    const autoContinue = input.autoContinue === false ? 0 : 1;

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
            0, ${autoContinue}, ${leadBotId !== null ? 1 : 0},
            ${input.fastChat === false ? 0 : 1},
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
    const autoContinue =
      input.autoContinue !== undefined ? (input.autoContinue ? 1 : 0) : existing.autoContinue;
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

    yield* sql`
      UPDATE bot_rooms
      SET title = ${title},
          description = ${description},
          lead_bot_id = ${leadBotId},
          moderator_wrap_up = 0,
          auto_continue = ${autoContinue},
          lead_first = ${leadBotId !== null ? 1 : 0},
          fast_chat = ${fastChat},
          context_refs_json = ${contextRefsJson},
          max_chain_turns = ${maxChainTurns},
          budget_usd = ${budgetUsd},
          updated_at = ${at}
      WHERE id = ${input.roomId}
    `;
    if (input.autoContinue !== undefined) {
      const slot = getSlot(input.roomId, existing.generation);
      slot.turnAutoContinue = input.autoContinue;
    }

    const refreshed = yield* loadRoomRow(input.roomId);
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    return yield* buildSummary(refreshed!, botMap);
  }, Effect.mapError(asError));

  const remove: BotRoomServiceShape["remove"] = Effect.fn("BotRoomService.remove")(function* (
    roomId,
  ) {
    yield* preemptRoom(roomId);
    const at = yield* nowIso;
    yield* sql`UPDATE bot_rooms SET archived_at = ${at}, updated_at = ${at} WHERE id = ${roomId}`;
    slots.delete(roomId);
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
    yield* sql`
      DELETE FROM bot_room_members
      WHERE room_id = ${input.roomId} AND bot_id = ${input.botId}
    `;
    yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.roomId}`;
    const refreshed = yield* loadRoomRow(input.roomId);
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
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
      const detectedIntent = detectRoomAutonomousIntent(trimmedText);
      slot.turnAutoContinue =
        detectedIntent === "auto"
          ? true
          : detectedIntent === "manual"
            ? false
            : existing.autoContinue === 1;

      const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
      const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
      const roomMembers = yield* loadMembers(input.roomId, botMap);
      const memberCandidates: MentionCandidate[] = roomMembers.map((m) => ({
        id: m.botId,
        slug: m.slug,
        name: m.name,
        enabled: m.enabled,
      }));
      const persistedMentionSet = new Set<TaskAgentId>();
      for (const explicitId of input.mentionedBotIds ?? []) {
        persistedMentionSet.add(explicitId);
      }
      if (!mentionsAllBots(trimmedText, memberCandidates)) {
        for (const inlineMention of extractMentionedBots(trimmedText, memberCandidates, {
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
          explicitMentionIds: input.mentionedBotIds ?? [],
          autoContinue: slot.turnAutoContinue,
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

  const dispatch: BotRoomServiceShape["dispatch"] = Effect.fn("BotRoomService.dispatch")(function* (
    input,
  ) {
    const roomRow = yield* loadRoomRow(input.roomId);
    if (!roomRow) {
      return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
    }
    const allBots = yield* bots.list;
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    const members = yield* loadMembers(input.roomId, botMap);
    const member = members.find((m) => m.botId === input.targetBotId && m.enabled);
    const targetBot = member ? botMap.get(member.botId) : undefined;
    if (!targetBot) {
      return yield* new TaskError({
        message: `Bot '${input.targetBotId}' is not an enabled member of this room.`,
      });
    }
    const providers = Option.isSome(providerRegistryOpt)
      ? yield* providerRegistryOpt.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    const triggerKey = `direct-${yield* crypto.uuidV4()}`;
    const outcome = yield* enqueueWork({
      roomId: input.roomId,
      roomTitle: roomRow.title,
      batchId: null,
      triggerKey,
      targetBot,
      requestedByBot: null,
      kind: input.kind ?? "write",
      title: input.title,
      brief: input.brief,
      followUpOf: input.followUpOf ?? null,
      autoContinue: roomRow.autoContinue === 1,
      bypassApproval: input.bypassApproval !== false,
      providers,
    });
    return outcome.work;
  }, Effect.mapError(asError));

  const actOnWork: BotRoomServiceShape["actOnWork"] = Effect.fn("BotRoomService.actOnWork")(
    function* (input) {
      const workRow = yield* loadWorkRowById(input.workId);
      if (!workRow || workRow.roomId !== input.roomId) {
        return yield* new TaskError({ message: `Work '${input.workId}' not found in this room.` });
      }
      const roomRow = yield* loadRoomRow(input.roomId);
      if (!roomRow) {
        return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
      }
      const lock = getBotDispatchLock(workRow.targetBotId);
      const at = yield* nowIso;

      if (input.action === "approve" || input.action === "continue_lineage") {
        const resultWork = yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const fresh = yield* loadWorkRowById(workRow.id);
            if (!fresh) {
              return yield* new TaskError({ message: `Work '${input.workId}' not found.` });
            }
            if (fresh.status !== "awaiting_approval") {
              return toWork(fresh);
            }
            const nextAttempt = input.action === "continue_lineage" ? 1 : fresh.attempt;
            yield* sql`
              UPDATE bot_room_works
              SET status = 'queued', gate_reason = NULL, attempt = ${nextAttempt}, updated_at = ${at}
              WHERE id = ${fresh.id}
            `;
            const queued = (yield* loadWorkRowById(fresh.id)) ?? fresh;
            const busy = yield* hasGlobalRunningWorkForBot(queued.targetBotId);
            if (busy) {
              return toWork(queued);
            }
            return yield* startWorkNow({
              work: queued,
              roomTitle: roomRow.title,
              autoContinue: roomRow.autoContinue === 1,
            });
          }),
        );
        if (resultWork.status === "failed") {
          yield* maybeSettleBatch(resultWork.batchId);
        }
        return resultWork;
      }

      if (input.action === "dismiss") {
        yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const fresh = yield* loadWorkRowById(workRow.id);
            if (!fresh || fresh.status !== "awaiting_approval") return;
            yield* sql`
              UPDATE bot_room_works
              SET status = 'dismissed', completed_at = ${at}, updated_at = ${at}
              WHERE id = ${fresh.id}
            `;
          }),
        );
        yield* maybeSettleBatch(workRow.batchId);
        const refreshed = yield* loadWorkRowById(workRow.id);
        return toWork(refreshed ?? workRow);
      }

      if (input.action === "cancel") {
        yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const fresh = yield* loadWorkRowById(workRow.id);
            if (!fresh) return;
            if (
              fresh.status !== "queued" &&
              fresh.status !== "running" &&
              fresh.status !== "awaiting_approval"
            ) {
              return;
            }
            yield* sql`
              UPDATE bot_room_works
              SET status = 'stopped', completed_at = ${at}, updated_at = ${at}
              WHERE id = ${fresh.id}
            `;
            if (fresh.taskId) {
              const taskOpt = yield* repository
                .getById({ id: TaskId.make(fresh.taskId) })
                .pipe(Effect.orElseSucceed(() => Option.none()));
              if (Option.isSome(taskOpt)) {
                yield* repository
                  .upsert({
                    ...taskOpt.value,
                    status: "Cancelled",
                    updatedAt: at,
                  })
                  .pipe(Effect.orElseSucceed(() => undefined));
              }
            }
          }),
        );
        yield* drainBotQueue(workRow.targetBotId);
        yield* maybeSettleBatch(workRow.batchId);
        const refreshed = yield* loadWorkRowById(workRow.id);
        return toWork(refreshed ?? workRow);
      }

      // action === "retry" (reversible recovery from failed / stopped / dismissed / blocked)
      return yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const fresh = yield* loadWorkRowById(workRow.id);
          if (!fresh) {
            return yield* new TaskError({ message: `Work '${input.workId}' not found.` });
          }
          if (fresh.status === "running" || fresh.status === "queued") {
            return toWork(fresh);
          }
          const retryKey = `r-${yield* crypto.uuidV4()}`;
          yield* sql`
            UPDATE bot_room_works
            SET dispatch_key = ${retryKey},
                status = 'queued',
                gate_reason = NULL,
                task_id = NULL,
                thread_id = NULL,
                error_text = NULL,
                started_at = NULL,
                completed_at = NULL,
                updated_at = ${at}
            WHERE id = ${fresh.id}
          `;
          const queued = (yield* loadWorkRowById(fresh.id)) ?? fresh;
          const busy = yield* hasGlobalRunningWorkForBot(queued.targetBotId);
          if (busy) {
            return toWork(queued);
          }
          return yield* startWorkNow({
            work: queued,
            roomTitle: roomRow.title,
            autoContinue: roomRow.autoContinue === 1,
          });
        }),
      );
    },
    Effect.mapError(asError),
  );

  // Legacy compatibility handlers for pre-upgrade pending `proposal` rows in existing SQLite DBs.
  const dispatchProposal: BotRoomServiceShape["dispatchProposal"] = Effect.fn(
    "BotRoomService.dispatchProposal",
  )(function* (input) {
    const rows = yield* sql<MessageRow>`
      SELECT id, room_id AS "roomId", seq, kind,
             author_bot_id AS "authorBotId", author_name AS "authorName",
             author_slug AS "authorSlug", text, metadata_json AS "metadataJson",
             hidden_reason AS "hiddenReason", created_at AS "createdAt"
      FROM bot_room_messages
      WHERE id = ${input.messageId} AND room_id = ${input.roomId}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row || row.kind !== "proposal") {
      return yield* new TaskError({ message: "Action proposal not found in this Bot Room." });
    }
    const meta = parseMessageMetadata(row.metadataJson);
    const proposal = meta.proposal;
    if (!proposal) {
      return yield* new TaskError({ message: "Action proposal metadata is missing." });
    }
    if (proposal.status !== "pending") {
      return toMessage(row);
    }

    const roomRow = yield* loadRoomRow(input.roomId);
    if (!roomRow) {
      return yield* new TaskError({ message: `Bot Room '${input.roomId}' not found.` });
    }
    const allBots = yield* bots.list;
    const targetBot = allBots.find((b) => b.agent.id === proposal.targetBotId);
    if (!targetBot) {
      return yield* new TaskError({ message: `Target Bot '${proposal.targetBotId}' not found.` });
    }

    const providers = Option.isSome(providerRegistryOpt)
      ? yield* providerRegistryOpt.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    const { work } = yield* enqueueWork({
      roomId: input.roomId,
      roomTitle: roomRow.title,
      batchId: null,
      triggerKey: `legacy-prop:${proposal.proposalId}`,
      targetBot,
      requestedByBot: null,
      kind: proposal.kind,
      title: proposal.title,
      brief: proposal.task,
      followUpOf: null,
      autoContinue: roomRow.autoContinue === 1,
      bypassApproval: true,
      providers,
    });

    const updatedProposal: BotRoomActionProposal = {
      ...proposal,
      status: work.status === "failed" ? "failed" : "dispatched",
      ...(work.taskId ? { dispatchedTaskId: work.taskId } : {}),
      autoDispatched: false,
    };
    const nextMeta = JSON.stringify({
      ...meta,
      proposal: updatedProposal,
      workId: work.id,
      ...(work.taskId ? { workTaskId: work.taskId } : {}),
      workStatus: work.status,
    });
    const at = yield* nowIso;
    yield* sql`
      UPDATE bot_room_messages
      SET metadata_json = ${nextMeta}
      WHERE id = ${row.id}
    `;
    yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.roomId}`;
    return toMessage({ ...row, metadataJson: nextMeta });
  }, Effect.mapError(asError));

  const dismissProposal: BotRoomServiceShape["dismissProposal"] = Effect.fn(
    "BotRoomService.dismissProposal",
  )(function* (input) {
    const rows = yield* sql<MessageRow>`
      SELECT id, room_id AS "roomId", seq, kind,
             author_bot_id AS "authorBotId", author_name AS "authorName",
             author_slug AS "authorSlug", text, metadata_json AS "metadataJson",
             hidden_reason AS "hiddenReason", created_at AS "createdAt"
      FROM bot_room_messages
      WHERE id = ${input.messageId} AND room_id = ${input.roomId}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row || row.kind !== "proposal") {
      return yield* new TaskError({ message: "Action proposal not found in this Bot Room." });
    }
    const meta = parseMessageMetadata(row.metadataJson);
    if (!meta.proposal) {
      return yield* new TaskError({ message: "Action proposal metadata is missing." });
    }
    const updatedProposal: BotRoomActionProposal = {
      ...meta.proposal,
      status: "dismissed",
    };
    const nextMeta = JSON.stringify({ ...meta, proposal: updatedProposal });
    yield* sql`
      UPDATE bot_room_messages
      SET metadata_json = ${nextMeta}
      WHERE id = ${row.id}
    `;
    return toMessage({ ...row, metadataJson: nextMeta });
  }, Effect.mapError(asError));

  const updateLegacyRoomTaskMessages = Effect.fn("BotRoomService.updateLegacyRoomTaskMessages")(
    function* (input: {
      readonly roomId: BotRoomId;
      readonly taskId: TaskId;
      readonly workThreadId?: ThreadId | null | undefined;
      readonly workStatus: string;
      readonly workStartedAt?: string | null | undefined;
      readonly workCompletedAt?: string | null | undefined;
      readonly workSummary?: string | null | undefined;
      readonly workError?: string | null | undefined;
      readonly proposalStatus?: BotRoomActionProposal["status"] | undefined;
    }) {
      const slot = getSlot(input.roomId);
      return yield* slot.writeLock.withPermits(1)(
        Effect.gen(function* () {
          const rows = yield* sql<MessageRow>`
            SELECT id, room_id AS "roomId", seq, kind,
                   author_bot_id AS "authorBotId", author_name AS "authorName",
                   author_slug AS "authorSlug", text, metadata_json AS "metadataJson",
                   hidden_reason AS "hiddenReason", created_at AS "createdAt"
            FROM bot_room_messages
            WHERE room_id = ${input.roomId} AND kind IN ('work_card', 'proposal')
            ORDER BY seq DESC
            LIMIT 60
          `;
          const at = yield* nowIso;
          for (const row of rows) {
            const meta = parseMessageMetadata(row.metadataJson);
            const matchesWorkCard = row.kind === "work_card" && meta.workTaskId === input.taskId;
            const matchesProposal =
              row.kind === "proposal" &&
              (meta.workTaskId === input.taskId ||
                meta.proposal?.dispatchedTaskId === input.taskId);
            if (!matchesWorkCard && !matchesProposal) continue;

            if (matchesWorkCard) {
              const nextMeta: RoomMessageMetadata = {
                ...meta,
                workTaskId: input.taskId,
                workStatus: input.workStatus,
                ...(input.workThreadId !== undefined ? { workThreadId: input.workThreadId } : {}),
                ...(input.workStartedAt !== undefined
                  ? { workStartedAt: input.workStartedAt }
                  : {}),
                ...(input.workCompletedAt !== undefined
                  ? { workCompletedAt: input.workCompletedAt }
                  : {}),
                ...(input.workSummary !== undefined ? { workSummary: input.workSummary } : {}),
                ...(input.workError !== undefined ? { workError: input.workError } : {}),
              };
              yield* sql`
                UPDATE bot_room_messages
                SET metadata_json = ${JSON.stringify(nextMeta)}
                WHERE id = ${row.id}
              `;
            } else if (matchesProposal && meta.proposal) {
              const nextProposal: BotRoomActionProposal = {
                ...meta.proposal,
                ...(input.proposalStatus !== undefined ? { status: input.proposalStatus } : {}),
                ...(input.workThreadId !== undefined
                  ? { dispatchedThreadId: input.workThreadId }
                  : {}),
              };
              const nextMeta: RoomMessageMetadata = {
                ...meta,
                proposal: nextProposal,
                workStatus: input.workStatus,
                ...(input.workThreadId !== undefined ? { workThreadId: input.workThreadId } : {}),
              };
              yield* sql`
                UPDATE bot_room_messages
                SET metadata_json = ${JSON.stringify(nextMeta)}
                WHERE id = ${row.id}
              `;
            }
          }
          yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.roomId}`;
        }),
      );
    },
  );

  const handleRoomTaskStarted = Effect.fn("BotRoomService.handleRoomTaskStarted")(function* (
    event: RoomTaskStartedEvent,
  ) {
    const workRow = yield* loadWorkRowByTaskId(event.task.id);
    if (workRow) {
      const at = yield* nowIso;
      yield* sql`
        UPDATE bot_room_works
        SET status = 'running',
            thread_id = ${event.runThreadId},
            started_at = COALESCE(started_at, ${event.startedAt}),
            updated_at = ${at}
        WHERE id = ${workRow.id} AND status IN ('queued', 'running')
      `;
      yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${workRow.roomId}`;
      return;
    }

    const roomId = BotRoomId.make(event.roomId);
    const roomRow = yield* loadRoomRow(roomId);
    if (!roomRow) return;
    yield* updateLegacyRoomTaskMessages({
      roomId,
      taskId: event.task.id,
      workThreadId: event.runThreadId,
      workStatus: "In Progress",
      workStartedAt: event.startedAt,
      proposalStatus: "dispatched",
    });
  });

  const handleRoomTaskCompleted = Effect.fn("BotRoomService.handleRoomTaskCompleted")(function* (
    event: RoomTaskCompletedEvent,
  ) {
    const isCompleted = event.status === "completed";
    const isBlocked = event.status === "blocked" || event.task.status.toLowerCase() === "blocked";
    const isFailed = event.status === "failed";
    const fullBody = event.fullOutput?.trim() || event.summary?.trim() || "";
    const clippedOutput = fullBody
      ? fullBody.length > WORK_OUTPUT_MAX_CHARS
        ? `${fullBody.slice(0, WORK_OUTPUT_MAX_CHARS - 1)}…`
        : fullBody
      : null;
    const summaryLine =
      (event.summary ? summarizeWorkOutput(event.summary) : null) ??
      (fullBody ? summarizeWorkOutput(fullBody) : null);

    const workRow = yield* loadWorkRowByTaskId(event.task.id);
    if (workRow) {
      if (TERMINAL_WORK_STATUSES.has(workRow.status as BotRoomWorkStatus)) {
        return;
      }
      const terminalStatus: BotRoomWorkStatus = isCompleted
        ? "done"
        : isBlocked
          ? "blocked"
          : isFailed
            ? "failed"
            : "stopped";
      const errorText = isBlocked || isFailed ? (summaryLine ?? terminalStatus) : null;
      const at = yield* nowIso;

      yield* sql`
        UPDATE bot_room_works
        SET status = ${terminalStatus},
            thread_id = COALESCE(${event.runThreadId}, thread_id),
            summary = ${summaryLine},
            output = ${clippedOutput},
            error_text = ${errorText},
            completed_at = ${event.completedAt},
            updated_at = ${at}
        WHERE id = ${workRow.id}
      `;
      yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${workRow.roomId}`;

      // Always drain the Bot's global queue first so waiting work starts without delay.
      yield* drainBotQueue(workRow.targetBotId);

      if (workRow.batchId) {
        // Fan-in barrier wakes the Lead once all items in this batch settle.
        yield* maybeSettleBatch(workRow.batchId);
        return;
      }

      // Direct non-batch work (e.g., user directly `@mentioned` a specialist): post one concise human update.
      const roomId = BotRoomId.make(workRow.roomId);
      const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
      const workerBot = allBots.find((b) => b.agent.id === workRow.targetBotId);
      const conciseText =
        summaryLine ??
        (isCompleted
          ? `「${workRow.title}」已经做完了，点上面任务条可以看完整结果。`
          : isBlocked
            ? `「${workRow.title}」卡住了，需要你确认一下。`
            : isFailed
              ? `「${workRow.title}」没跑成功，可以在上面点重试。`
              : `「${workRow.title}」已停止。`);
      yield* appendMessage({
        roomId,
        kind: "bot",
        authorBotId: TaskAgentId.make(workRow.targetBotId),
        authorName: workRow.targetBotName,
        authorSlug: workerBot ? botSlugFor(workerBot) : null,
        text: conciseText,
        metadata: {
          workId: workRow.id,
          workTaskId: event.task.id,
          workThreadId: event.runThreadId,
          workStatus: terminalStatus,
          workTitle: workRow.title,
          workCompletedAt: event.completedAt,
        },
      });
      return;
    }

    // Legacy fallback for tasks started before Migration 058.
    const roomId = BotRoomId.make(event.roomId);
    const roomRow = yield* loadRoomRow(roomId);
    if (!roomRow) return;
    const finalWorkStatus = isCompleted
      ? event.task.status && event.task.status !== "In Progress" && event.task.status !== "To Do"
        ? event.task.status
        : "Completed"
      : isBlocked
        ? "Blocked"
        : isFailed
          ? "Failed"
          : "Stopped";

    yield* updateLegacyRoomTaskMessages({
      roomId,
      taskId: event.task.id,
      workThreadId: event.runThreadId,
      workStatus: finalWorkStatus,
      workCompletedAt: event.completedAt,
      workSummary: summaryLine,
      workError: isBlocked || isFailed ? (summaryLine ?? finalWorkStatus) : null,
      proposalStatus: isCompleted ? "completed" : "failed",
    });

    if (isCompleted && roomRow.paused === 0 && roomRow.leadBotId) {
      const digest = buildCompactStageHandoffDigest(event.task.title, fullBody);
      yield* scheduleBatchFollowUp({
        roomId,
        targetBotId: TaskAgentId.make(roomRow.leadBotId),
        triggerKey: `legacy-task:${event.task.id}`,
        wakeNote: `${digest}. Summarize briefly in 2 to 4 natural sentences and emit evie_dispatch if another stage is needed.`,
        autoContinue: roomRow.autoContinue === 1,
      });
    }
  });

  if (Option.isSome(taskAgentsOpt)) {
    yield* taskAgentsOpt.value.setRoomTaskObserver({
      onTaskStarted: (event) =>
        handleRoomTaskStarted(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("BotRoomService.onTaskStarted failed", {
              roomId: event.roomId,
              taskId: event.task.id,
              cause,
            }),
          ),
        ),
      onTaskCompleted: (event) =>
        handleRoomTaskCompleted(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("BotRoomService.onTaskCompleted failed", {
              roomId: event.roomId,
              taskId: event.task.id,
              cause,
            }),
          ),
        ),
    });
  }

  const waitForIdle: BotRoomServiceShape["waitForIdle"] = Effect.fn("BotRoomService.waitForIdle")(
    function* (roomId) {
      const slot = slots.get(roomId);
      if (!slot || (slot.activeFibers.size === 0 && slot.phase === "idle")) return;
      const deferred = yield* Deferred.make<void>();
      slot.idleWaiters.push(deferred);
      yield* Deferred.await(deferred);
    },
  );

  const recover: BotRoomServiceShape["recover"] = Effect.gen(function* () {
    slots.clear();
    const at = yield* nowIso;

    // Snapshot pre-restart interrupted turns BEFORE step 3 launches fresh batch follow-ups.
    const interruptedRooms = yield* sql<{
      readonly id: string;
      readonly paused: number;
      readonly autoContinue: number;
      readonly generation: number;
      readonly inFlightPayloadJson: string | null;
    }>`
      SELECT id, paused, auto_continue AS "autoContinue", generation,
             in_flight_payload_json AS "inFlightPayloadJson"
      FROM bot_rooms
      WHERE archived_at IS NULL AND in_flight_since IS NOT NULL
    `;

    // 1. Reconcile every non-terminal ledger work against TaskRepository truth.
    const openWorks = yield* sql<WorkRow>`
      SELECT id, room_id AS "roomId", batch_id AS "batchId", dispatch_key AS "dispatchKey",
             target_bot_id AS "targetBotId", target_bot_name AS "targetBotName",
             requested_by_bot_id AS "requestedByBotId", requested_by_name AS "requestedByName",
             kind, title, brief, status, gate_reason AS "gateReason",
             task_id AS "taskId", thread_id AS "threadId",
             summary, output, error_text AS "errorText",
             follow_up_of AS "followUpOf", attempt,
             started_at AS "startedAt", completed_at AS "completedAt",
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM bot_room_works
      WHERE status IN ('queued', 'running')
      ORDER BY created_at ASC
    `;
    const botsToDrain = new Set<string>();
    for (const work of openWorks) {
      botsToDrain.add(work.targetBotId);
      if (!work.taskId) continue;
      const taskOpt = yield* repository
        .getById({ id: TaskId.make(work.taskId) })
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isNone(taskOpt)) {
        yield* sql`
          UPDATE bot_room_works
          SET status = 'stopped', completed_at = ${at}, updated_at = ${at}
          WHERE id = ${work.id}
        `;
        continue;
      }
      const task = taskOpt.value;
      const runs = yield* repository
        .searchAgentRuns({ taskId: task.id, limit: 1 })
        .pipe(Effect.orElseSucceed(() => []));
      const latestRun = runs[0];
      const nextThreadId = latestRun?.threadId ?? work.threadId ?? null;
      const taskLower = task.status.trim().toLowerCase();
      const nextStatus: BotRoomWorkStatus =
        latestRun?.status === "completed"
          ? "done"
          : latestRun?.status === "failed"
            ? "failed"
            : latestRun?.status === "blocked"
              ? "blocked"
              : latestRun?.status === "stopped"
                ? "stopped"
                : latestRun?.status === "running"
                  ? "running"
                  : taskLower === "done" || taskLower === "to verify"
                    ? "done"
                    : taskLower === "cancelled" || taskLower === "stopped"
                      ? "stopped"
                      : (work.status as BotRoomWorkStatus);

      const nextOutput = task.output
        ? task.output.length > WORK_OUTPUT_MAX_CHARS
          ? `${task.output.slice(0, WORK_OUTPUT_MAX_CHARS - 1)}…`
          : task.output
        : work.output;
      const nextSummary = task.output
        ? (summarizeWorkOutput(task.output) ?? work.summary)
        : work.summary;

      if (
        nextStatus !== work.status ||
        nextThreadId !== work.threadId ||
        nextSummary !== work.summary
      ) {
        yield* sql`
          UPDATE bot_room_works
          SET status = ${nextStatus},
              thread_id = ${nextThreadId},
              summary = ${nextSummary},
              output = ${nextOutput},
              started_at = COALESCE(started_at, ${latestRun?.startedAt ?? null}),
              completed_at = COALESCE(completed_at, ${latestRun?.completedAt ?? (TERMINAL_WORK_STATUSES.has(nextStatus) ? at : null)}),
              updated_at = ${at}
          WHERE id = ${work.id}
        `;
      }
    }

    // 2. Drain queued work for every Bot that is now free.
    for (const botId of botsToDrain) {
      yield* drainBotQueue(botId);
    }

    // 3. Settle any open batch whose works are all terminal (atomic CAS guarantees single wake).
    const openBatches = yield* sql<{ readonly id: string }>`
      SELECT id FROM bot_room_batches WHERE status = 'open'
    `;
    const wokenRooms = new Set<string>();
    for (const batch of openBatches) {
      const wokenRoomId = yield* maybeSettleBatch(batch.id);
      if (wokenRoomId) wokenRooms.add(wokenRoomId);
    }

    // 4. Sync legacy pre-migration work_cards so old rooms never display stale spinning badges.
    const legacyRows = yield* sql<MessageRow>`
      SELECT id, room_id AS "roomId", seq, kind,
             author_bot_id AS "authorBotId", author_name AS "authorName",
             author_slug AS "authorSlug", text, metadata_json AS "metadataJson",
             hidden_reason AS "hiddenReason", created_at AS "createdAt"
      FROM bot_room_messages
      WHERE kind = 'work_card'
      ORDER BY seq DESC
      LIMIT 60
    `;
    for (const row of legacyRows) {
      const meta = parseMessageMetadata(row.metadataJson);
      const st = (meta.workStatus ?? "").trim().toLowerCase();
      if (
        !meta.workTaskId ||
        (st !== "queued" && st !== "to do" && st !== "in progress" && st !== "running")
      ) {
        continue;
      }
      const taskOpt = yield* repository
        .getById({ id: meta.workTaskId })
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isNone(taskOpt)) continue;
      const task = taskOpt.value;
      const runs = yield* repository
        .searchAgentRuns({ taskId: task.id, limit: 1 })
        .pipe(Effect.orElseSucceed(() => []));
      const latestRun = runs[0];
      const nextThreadId = latestRun?.threadId ?? meta.workThreadId ?? null;
      const nextStatus =
        latestRun?.status === "completed"
          ? "Completed"
          : latestRun?.status === "failed"
            ? "Failed"
            : latestRun?.status === "blocked"
              ? "Blocked"
              : latestRun?.status === "stopped"
                ? "Stopped"
                : latestRun?.status === "running"
                  ? "In Progress"
                  : (meta.workStatus ?? "Queued");
      if (nextStatus !== meta.workStatus || nextThreadId !== meta.workThreadId) {
        const nextMeta: RoomMessageMetadata = {
          ...meta,
          workStatus: nextStatus,
          workThreadId: nextThreadId,
          ...(latestRun?.startedAt ? { workStartedAt: latestRun.startedAt } : {}),
          ...(latestRun?.completedAt ? { workCompletedAt: latestRun.completedAt } : {}),
        };
        yield* sql`
          UPDATE bot_room_messages
          SET metadata_json = ${JSON.stringify(nextMeta)}
          WHERE id = ${row.id}
        `;
      }
    }

    // 5. Reconcile interrupted voice turns (auto-resume once with deterministic dispatch keys).
    for (const room of interruptedRooms) {
      if (wokenRooms.has(room.id)) continue;
      const liveSlot = slots.get(room.id);
      if (liveSlot && (liveSlot.activeFibers.size > 0 || liveSlot.phase !== "idle")) continue;

      const roomId = BotRoomId.make(room.id);
      yield* clearRoomInFlight(roomId);

      const activeWork = yield* countActiveRoomWork(roomId);
      if (activeWork > 0) continue;

      const payload = parseInFlightPayload(room.inFlightPayloadJson);
      const canAutoResume =
        room.paused === 0 &&
        payload !== null &&
        (payload.autoContinue || room.autoContinue === 1) &&
        payload.resumeCount < MAX_RESTART_AUTO_RESUMES;

      if (canAutoResume && payload.kind === "batch_followup" && payload.targetBotId) {
        yield* appendMessage({
          roomId,
          kind: "system",
          authorBotId: null,
          authorName: "Room",
          authorSlug: null,
          text: "服务刚刚重启，正在接着汇报刚才的结果。",
        });
        yield* scheduleBatchFollowUp({
          roomId,
          targetBotId: payload.targetBotId,
          triggerKey: payload.triggerKey,
          ...(payload.batchId ? { batchId: payload.batchId } : {}),
          wakeNote:
            payload.wakeNote ??
            "The server restarted while you were following up on the settled batch. Reply briefly and continue if work remains.",
          autoContinue: true,
          resumeCount: payload.resumeCount + 1,
        });
        continue;
      }

      if (canAutoResume && payload.kind === "room_turn" && payload.ownerText) {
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
            autoContinue: true,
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
