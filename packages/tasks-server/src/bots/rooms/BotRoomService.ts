import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  BOT_ROOMS_RPC_METHODS as M,
  BOT_ROOMS_RPC_NAMESPACE,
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
  type BotRoomMemberMutationInput,
  type BotRoomMemberRole,
  type BotRoomMemberView,
  type BotRoomMessage,
  type BotRoomMessageKind,
  type BotRoomPinDecisionInput,
  type BotRoomProposalActionInput,
  type BotRoomRuntimeState,
  type BotRoomSendMessageInput,
  type BotRoomSummary,
  type BotRoomUpdateInput,
} from "@t3tools/tasks-contracts/v1";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import {
  defineNamespacedRpcContribution,
  GitManager,
  ProjectStoreV2,
  ProviderRegistry,
  ThreadManagementService,
} from "../../../../../apps/server/src/extensionApi.ts";
import {
  READ_ONLY_SUPPORTED_DRIVERS,
  readOnlyDriverRefusal,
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
  formatRoomSinceOwner,
  parseBotRoomReply,
  projectBotRoomHistory,
} from "./BotPerspective.ts";
import {
  extractMentionedBots,
  mentionsAllBots,
  resolveProposalTargetCandidate,
  type MentionCandidate,
} from "./BotRoomMentions.ts";
import { findRepeatedPeerMessageId } from "./BotRoomRestatement.ts";

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
const HARD_MAX_CHAIN_TURNS = 20;
const DEFAULT_MAX_CHAIN_TURNS = 8;
const MAX_FANOUT_CONCURRENCY = 4;
const BOT_ROOM_VOICE_TIMEOUT_MS = 180_000;
const CONTEXT_FILE_BUDGET_BYTES = 4_000;
const CONTEXT_DIGEST_MAX_CHARS = 8_000;
const ROOM_HISTORY_WINDOW = 60;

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

/**
 * Compresses a completed stage output into a bounded handoff digest (summary + deliverable
 * artifact paths) so downstream relay bots inherit signal without re-reading noisy chatter.
 */
export function buildCompactStageHandoffDigest(taskTitle: string, fullBody: string): string {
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

  const summaryLine =
    cleanBody
      .replace(/```[\s\S]*?```/gu, " ")
      .split(/\r?\n/u)
      .map((line) =>
        line
          .replace(/^[#>*\-\s]+/u, "")
          .replace(/\*\*/gu, "")
          .trim(),
      )
      .find((line) => line.length >= 12) ?? "";
  const clippedSummary = summaryLine.length > 220 ? `${summaryLine.slice(0, 219)}…` : summaryLine;

  const parts = [`Stage "${taskTitle}"`];
  if (clippedSummary) parts.push(`Summary: ${clippedSummary}`);
  if (artifacts.length > 0) parts.push(`Artifacts: ${artifacts.join(", ")}`);
  const combined = parts.join(" | ");
  return combined.length > 520 ? `${combined.slice(0, 519)}…` : combined;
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

interface PendingRoomFollowUp {
  readonly roomId: BotRoomId;
  readonly targetBotId: TaskAgentId;
  readonly wakeNote: string;
  readonly autoContinue: boolean;
}

interface RoomRuntimeSlot {
  generation: number;
  phase: BotRoomRuntimeState["phase"];
  thinkingBotIds: Set<TaskAgentId>;
  queuedBotIds: TaskAgentId[];
  fanoutCompleted: number;
  fanoutTotal: number;
  chainTurns: number;
  autoStageCount: number;
  turnAutoContinue: boolean;
  pendingFollowUp: PendingRoomFollowUp | null;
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
    autoStageCount: 0,
    turnAutoContinue: false,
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
  mentionedBotIds?: ReadonlyArray<TaskAgentId> | null;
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
  return {
    id: TrimmedNonEmptyString.make(row.id),
    roomId: BotRoomId.make(row.roomId),
    seq: row.seq,
    kind: row.kind as BotRoomMessageKind,
    authorBotId: row.authorBotId ? TaskAgentId.make(row.authorBotId) : null,
    authorName: row.authorName,
    authorSlug: row.authorSlug,
    text: row.text,
    ...(Array.isArray(meta.mentionedBotIds) && meta.mentionedBotIds.length > 0
      ? { mentionedBotIds: meta.mentionedBotIds.map((id) => TaskAgentId.make(id)) }
      : {}),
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
  readonly dispatchProposal: (
    input: BotRoomProposalActionInput,
  ) => Effect.Effect<BotRoomMessage, TaskError>;
  readonly dismissProposal: (
    input: BotRoomProposalActionInput,
  ) => Effect.Effect<BotRoomMessage, TaskError>;
  /** Deterministically waits until the room's active discussion runner reaches idle (for tests). */
  readonly waitForIdle: (roomId: BotRoomId) => Effect.Effect<void>;
  /** Startup recovery: clears any stale in-flight indicators cleanly without ghost turns. */
  readonly recover: Effect.Effect<void, TaskError>;
}

export class BotRoomService extends Context.Service<BotRoomService, BotRoomServiceShape>()(
  "evie/BotRoomService",
) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* BotService;
  const taskAgentsOpt = yield* Effect.serviceOption(TaskAgentService);
  const voiceOpt = yield* Effect.serviceOption(BotVoiceService);
  const repository = yield* TaskRepository;
  const projectsOpt = yield* Effect.serviceOption(ProjectStoreV2);
  const threadsOpt = yield* Effect.serviceOption(ThreadManagementService);
  const gitOpt = yield* Effect.serviceOption(GitManager);
  const providerRegistryOpt = yield* Effect.serviceOption(ProviderRegistry);
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  const pathOpt = yield* Effect.serviceOption(Path.Path);
  const crypto = yield* SecureRandom.SecureRandom;

  const slots = new Map<string, RoomRuntimeSlot>();

  const getSlot = (roomId: string, initialGeneration = 0): RoomRuntimeSlot => {
    let slot = slots.get(roomId);
    if (!slot) {
      slot = createRuntimeSlot(initialGeneration);
      slots.set(roomId, slot);
    }
    return slot;
  };

  const notifyIdleWaiters = (slot: RoomRuntimeSlot) => {
    if (slot.activeFibers.size > 0 || slot.phase !== "idle") return;
    const waiters = slot.idleWaiters.splice(0);
    for (const deferred of waiters) {
      Deferred.doneUnsafe(deferred, Exit.void);
    }
  };

  const markRoomInFlight = Effect.fn("BotRoomService.markRoomInFlight")(function* (
    roomId: BotRoomId,
  ) {
    const at = yield* nowIso;
    yield* sql`UPDATE bot_rooms SET in_flight_since = ${at} WHERE id = ${roomId}`.pipe(
      Effect.ignore,
    );
  });

  const clearRoomInFlight = Effect.fn("BotRoomService.clearRoomInFlight")(function* (
    roomId: BotRoomId,
  ) {
    yield* sql`UPDATE bot_rooms SET in_flight_since = NULL WHERE id = ${roomId}`.pipe(
      Effect.ignore,
    );
  });

  /**
   * Immediately preempts any active discussion generation in `roomId`.
   * Interrupts fibers asynchronously so even a slow/disobedient LLM call never blocks
   * owner control (>300ms); stale generations are strictly ignored before every write.
   */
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

    yield* sql`UPDATE bot_rooms SET generation = ${slot.generation}, in_flight_since = NULL WHERE id = ${roomId}`.pipe(
      Effect.ignore,
    );

    for (const fiber of fibers) {
      yield* Effect.forkDetach(Fiber.interrupt(fiber));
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
        role: (row.role === "lead" || row.role === "reviewer"
          ? row.role
          : "member") as BotRoomMemberRole,
        enabled: row.enabled === 1 && bot.agent.enabled && bot.agent.archivedAt === null,
        joinedAt: row.joinedAt,
      });
    }
    return out;
  });

  const loadLastPreview = Effect.fn("BotRoomService.loadLastPreview")(function* (
    roomId: BotRoomId,
  ) {
    const rows = yield* sql<{ readonly text: string }>`
      SELECT text FROM bot_room_messages
      WHERE room_id = ${roomId} AND hidden_reason IS NULL AND text <> ''
      ORDER BY seq DESC
      LIMIT 1
    `;
    const text = rows[0]?.text?.trim();
    if (!text) return null;
    return text.length > 100 ? `${text.slice(0, 99)}…` : text;
  });

  const countActiveRoomWork = Effect.fn("BotRoomService.countActiveRoomWork")(function* (
    roomId: BotRoomId,
  ) {
    const rows = yield* sql<{ readonly metadataJson: string }>`
      SELECT metadata_json AS "metadataJson"
      FROM bot_room_messages
      WHERE room_id = ${roomId} AND kind = 'work_card'
      ORDER BY seq DESC
      LIMIT 30
    `;
    let active = 0;
    for (const row of rows) {
      const meta = parseMessageMetadata(row.metadataJson);
      const st = (meta.workStatus ?? "").trim().toLowerCase();
      if (st === "queued" || st === "to do" || st === "in progress" || st === "running") {
        active += 1;
      }
    }
    return active;
  });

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
      moderatorWrapUp: row.moderatorWrapUp === 1,
      autoContinue: row.autoContinue === 1,
      leadFirst: row.leadFirst === 1,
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

  const handleBotProposals = Effect.fn("BotRoomService.handleBotProposals")(function* (input: {
    readonly roomId: BotRoomId;
    readonly roomTitle: string;
    readonly autoContinue: boolean;
    readonly speakerBot: Bot;
    readonly speakerSlug: string;
    readonly members: ReadonlyArray<BotRoomMemberView>;
    readonly botMap: ReadonlyMap<string, Bot>;
    readonly proposals: ReadonlyArray<{
      readonly kind: "write" | "research";
      readonly title: string;
      readonly task: string;
      readonly targetBotSlug?: string | undefined;
    }>;
  }) {
    const providers = Option.isSome(providerRegistryOpt)
      ? yield* providerRegistryOpt.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    let activeWork = yield* countActiveRoomWork(input.roomId);
    const autoDispatchedTargetIds = new Set<string>();
    const memberCandidates: MentionCandidate[] = input.members.map((m) => ({
      id: m.botId,
      slug: m.slug,
      name: m.name,
      enabled: m.enabled,
    }));

    for (const spec of input.proposals) {
      const resolvedTarget = resolveProposalTargetCandidate(spec.targetBotSlug, memberCandidates);
      const targetBot =
        (resolvedTarget ? input.botMap.get(resolvedTarget.id) : undefined) ?? input.speakerBot;
      const proposalId = TrimmedNonEmptyString.make(`prop-${yield* crypto.uuidV4()}`);

      const instanceId = targetBot.agent.config.modelSelection.instanceId;
      const driver = providers ? resolveAgentProviderDriver(providers, instanceId) : undefined;
      const canAutoReadOnly =
        spec.kind === "research" && driver !== undefined && READ_ONLY_SUPPORTED_DRIVERS.has(driver);
      const shouldAutoDispatch = input.autoContinue || canAutoReadOnly;

      // Single-owner serial guard: never auto-dispatch a concurrent second task while one is active.
      if (shouldAutoDispatch && activeWork > 0) {
        const proposal: BotRoomActionProposal = {
          proposalId,
          kind: spec.kind,
          targetBotId: targetBot.agent.id,
          targetBotName: TrimmedNonEmptyString.make(targetBot.agent.name),
          title: TrimmedNonEmptyString.make(spec.title),
          task: TrimmedNonEmptyString.make(spec.task),
          projectId: targetBot.projectId,
          status: "pending",
          autoDispatched: false,
          readOnlyFallbackReason:
            "Serial single-owner guard: another task is currently running in this room. Wait for it to finish or click Dispatch manually.",
        };
        yield* appendMessage({
          roomId: input.roomId,
          kind: "proposal",
          authorBotId: input.speakerBot.agent.id,
          authorName: input.speakerBot.agent.name,
          authorSlug: input.speakerSlug,
          text: `Queued next step for ${targetBot.agent.name}: ${spec.title}`,
          metadata: { proposal },
        });
        continue;
      }

      if (shouldAutoDispatch) {
        const assigned = yield* bots
          .assign({
            agentId: targetBot.agent.id,
            requestId: proposalId,
            title:
              spec.kind === "research" && !input.autoContinue
                ? `[Read-Only Research] ${spec.title}`
                : spec.title,
            description: `${spec.task}\n\n[Room ${input.roomId}: ${input.autoContinue ? "autonomous room execution" : "read-only research request"}]`,
            sourceRoomId: input.roomId,
            sourceRoomTitle: input.roomTitle,
            autoContinue: input.autoContinue,
          })
          .pipe(Effect.orElseSucceed(() => null));

        if (assigned) {
          activeWork += 1;
          autoDispatchedTargetIds.add(targetBot.agent.id);
          const proposal: BotRoomActionProposal = {
            proposalId,
            kind: spec.kind,
            targetBotId: targetBot.agent.id,
            targetBotName: TrimmedNonEmptyString.make(targetBot.agent.name),
            title: TrimmedNonEmptyString.make(spec.title),
            task: TrimmedNonEmptyString.make(spec.task),
            projectId: targetBot.projectId,
            status: "dispatched",
            dispatchedTaskId: assigned.id,
            autoDispatched: true,
            readOnlyFallbackReason: null,
          };
          yield* appendMessage({
            roomId: input.roomId,
            kind: "proposal",
            authorBotId: input.speakerBot.agent.id,
            authorName: input.speakerBot.agent.name,
            authorSlug: input.speakerSlug,
            text: spec.title,
            metadata: { proposal, workTaskId: assigned.id, workStatus: "Queued" },
          });
          yield* appendMessage({
            roomId: input.roomId,
            kind: "work_card",
            authorBotId: targetBot.agent.id,
            authorName: targetBot.agent.name,
            authorSlug: botSlugFor(targetBot),
            text: spec.title,
            metadata: {
              workTaskId: assigned.id,
              workTitle: spec.title,
              workStatus: "Queued",
              workThreadId: null,
            },
          });
          continue;
        }
      }

      if (spec.kind === "research") {
        // Unverified readOnly driver (e.g. antigravity / pi) degrades safely to a 1-click proposal card.
        const fallbackReason = readOnlyDriverRefusal(driver, instanceId);
        const proposal: BotRoomActionProposal = {
          proposalId,
          kind: "research",
          targetBotId: targetBot.agent.id,
          targetBotName: TrimmedNonEmptyString.make(targetBot.agent.name),
          title: TrimmedNonEmptyString.make(spec.title),
          task: TrimmedNonEmptyString.make(spec.task),
          projectId: targetBot.projectId,
          status: "pending",
          autoDispatched: false,
          readOnlyFallbackReason: fallbackReason,
        };
        yield* appendMessage({
          roomId: input.roomId,
          kind: "proposal",
          authorBotId: input.speakerBot.agent.id,
          authorName: input.speakerBot.agent.name,
          authorSlug: input.speakerSlug,
          text: `Proposed research for ${targetBot.agent.name}: ${spec.title}`,
          metadata: { proposal },
        });
        continue;
      }

      // Write actions require human dispatch unless autonomous room execution was explicitly requested.
      const proposal: BotRoomActionProposal = {
        proposalId,
        kind: "write",
        targetBotId: targetBot.agent.id,
        targetBotName: TrimmedNonEmptyString.make(targetBot.agent.name),
        title: TrimmedNonEmptyString.make(spec.title),
        task: TrimmedNonEmptyString.make(spec.task),
        projectId: targetBot.projectId,
        status: "pending",
        autoDispatched: false,
        readOnlyFallbackReason: null,
      };
      yield* appendMessage({
        roomId: input.roomId,
        kind: "proposal",
        authorBotId: input.speakerBot.agent.id,
        authorName: input.speakerBot.agent.name,
        authorSlug: input.speakerSlug,
        text: `Proposed write task for ${targetBot.agent.name}: ${spec.title}`,
        metadata: { proposal },
      });
    }

    return autoDispatchedTargetIds;
  });

  const runBotTurn = Effect.fn("BotRoomService.runBotTurn")(function* (input: {
    readonly roomId: BotRoomId;
    readonly roomRow: RoomRow;
    readonly generation: number;
    readonly bot: Bot;
    readonly members: ReadonlyArray<BotRoomMemberView>;
    readonly botMap: ReadonlyMap<string, Bot>;
    readonly snapshotMessages: ReadonlyArray<BotRoomMessage>;
    readonly contextDigest: string;
    readonly phase: "fanout" | "relay" | "wrapup";
    readonly wakeNote?: string | undefined;
  }) {
    const slot = getSlot(input.roomId);
    if (slot.generation !== input.generation) {
      return {
        botName: input.bot.agent.name,
        spoke: false,
        passed: false,
        errorMessage: null as string | null,
        mentionedBotIds: [] as TaskAgentId[],
        budgetExceeded: false,
      };
    }
    if (Option.isNone(voiceOpt)) {
      return {
        botName: input.bot.agent.name,
        spoke: false,
        passed: true,
        errorMessage: null as string | null,
        mentionedBotIds: [] as TaskAgentId[],
        budgetExceeded: false,
      };
    }

    const slug = botSlugFor(input.bot);
    slot.thinkingBotIds.add(input.bot.agent.id);

    const result = yield* Effect.gen(function* () {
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

      const systemPrompt = buildBotRoomSystemPrompt({
        roomTitle: input.roomRow.title,
        roomDescription: input.roomRow.description,
        bot: input.bot,
        botSlug: slug,
        members: input.members,
        memories: relevantMemories,
        contextDigest: input.contextDigest,
        phase: input.phase,
        wakeNote: input.wakeNote,
      });

      const historyText = projectBotRoomHistory(input.snapshotMessages, input.bot.agent.id);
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
          mentionedBotIds: [] as TaskAgentId[],
          budgetExceeded: false,
        };
      }

      const spoken = speakResult._tag === "Success" ? speakResult.success : null;
      const errorMessage = speakResult._tag === "Failure" ? speakResult.failure.message : null;
      if (speakResult._tag === "Failure") {
        yield* Effect.logWarning("BotRoomService.runBotTurn voice call failed", {
          roomId: input.roomId,
          botId: input.bot.agent.id,
          botName: input.bot.agent.name,
          phase: input.phase,
          code: speakResult.failure.code,
          error: speakResult.failure.message,
        });
      }

      // Every LLM call (including passes / errors) counts toward budget so passes never spin free.
      const spend = yield* recordSpend(input.roomId, spoken?.estimatedCostUsd ?? 0.0005);
      const budgetExceeded = spend.budgetUsd !== null && spend.spentUsd >= spend.budgetUsd;

      if (!spoken) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: errorMessage === null,
          errorMessage,
          mentionedBotIds: [] as TaskAgentId[],
          budgetExceeded,
        };
      }

      const parsed = parseBotRoomReply(spoken.text);
      if (parsed.passed) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: true,
          errorMessage: null as string | null,
          mentionedBotIds: [] as TaskAgentId[],
          budgetExceeded,
        };
      }

      if (slot.generation !== input.generation) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: false,
          errorMessage: null as string | null,
          mentionedBotIds: [] as TaskAgentId[],
          budgetExceeded,
        };
      }

      // Re-check latest room log for restatement against peers who posted just ahead of us.
      const currentLog = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
      if (slot.generation !== input.generation) {
        return {
          botName: input.bot.agent.name,
          spoke: false,
          passed: false,
          errorMessage: null as string | null,
          mentionedBotIds: [] as TaskAgentId[],
          budgetExceeded,
        };
      }

      if (parsed.visibleText) {
        const repeatedId = findRepeatedPeerMessageId(
          currentLog,
          input.bot.agent.id,
          parsed.visibleText,
        );
        if (repeatedId !== null && parsed.proposals.length === 0) {
          return {
            botName: input.bot.agent.name,
            spoke: false,
            passed: true,
            errorMessage: null as string | null,
            mentionedBotIds: [] as TaskAgentId[],
            budgetExceeded,
          };
        }

        yield* appendMessage({
          roomId: input.roomId,
          kind: "bot",
          authorBotId: input.bot.agent.id,
          authorName: input.bot.agent.name,
          authorSlug: slug,
          text: parsed.visibleText,
        });
      }

      let autoDispatchedTargetIds: ReadonlySet<string> = new Set();
      if (parsed.proposals.length > 0 && slot.generation === input.generation) {
        autoDispatchedTargetIds = yield* handleBotProposals({
          roomId: input.roomId,
          roomTitle: input.roomRow.title,
          autoContinue: input.roomRow.autoContinue === 1 || slot.turnAutoContinue,
          speakerBot: input.bot,
          speakerSlug: slug,
          members: input.members,
          botMap: input.botMap,
          proposals: parsed.proposals,
        });
      }

      const candidates: MentionCandidate[] = input.members.map((m) => ({
        id: m.botId,
        slug: m.slug,
        name: m.name,
        enabled: m.enabled,
      }));
      const mentioned = parsed.visibleText
        ? extractMentionedBots(parsed.visibleText, candidates, {
            excludeBotId: input.bot.agent.id,
            maxCount: 3,
            matchBareName: false,
          })
            // Skip waking a teammate in chat if this turn already auto-dispatched a background task to them.
            .filter((c) => !autoDispatchedTargetIds.has(c.id))
            .map((c) => TaskAgentId.make(c.id))
        : [];

      return {
        botName: input.bot.agent.name,
        spoke: true,
        passed: false,
        errorMessage: null as string | null,
        mentionedBotIds: mentioned,
        budgetExceeded,
      };
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          slot.thinkingBotIds.delete(input.bot.agent.id);
        }),
      ),
    );

    return result;
  });

  const runRelayQueue = Effect.fn("BotRoomService.runRelayQueue")(function* (input: {
    readonly roomId: BotRoomId;
    readonly roomRow: RoomRow;
    readonly generation: number;
    readonly botMap: ReadonlyMap<string, Bot>;
    readonly members: ReadonlyArray<BotRoomMemberView>;
    readonly contextDigest: string;
    readonly initialQueue: ReadonlyArray<TaskAgentId>;
    readonly distinctSpeakers: Set<string>;
    readonly wakeNote: string;
  }) {
    const slot = getSlot(input.roomId);
    const maxChain = Math.max(
      1,
      Math.min(input.roomRow.maxChainTurns || DEFAULT_MAX_CHAIN_TURNS, HARD_MAX_CHAIN_TURNS),
    );
    const relayQueue: TaskAgentId[] = [];
    const relayQueuedSet = new Set<string>();
    for (const botId of input.initialQueue) {
      if (!relayQueuedSet.has(botId)) {
        relayQueuedSet.add(botId);
        relayQueue.push(botId);
      }
    }
    slot.queuedBotIds = [...relayQueue];
    if (relayQueue.length > 0) {
      slot.phase = "relay";
    }

    let consecutivePasses = 0;

    while (
      relayQueue.length > 0 &&
      slot.chainTurns < maxChain &&
      consecutivePasses < 2 &&
      slot.generation === input.generation
    ) {
      const nextBotId = relayQueue.shift()!;
      relayQueuedSet.delete(nextBotId);
      slot.queuedBotIds = [...relayQueue];
      const nextBot = input.botMap.get(nextBotId);
      if (!nextBot) continue;

      const latestMessages = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
      if (slot.generation !== input.generation) return { budgetHit: false };

      slot.chainTurns += 1;
      const res = yield* runBotTurn({
        roomId: input.roomId,
        roomRow: input.roomRow,
        generation: input.generation,
        bot: nextBot,
        members: input.members,
        botMap: input.botMap,
        snapshotMessages: latestMessages,
        contextDigest: input.contextDigest,
        phase: "relay",
        wakeNote: input.wakeNote,
      });

      if (slot.generation !== input.generation) return { budgetHit: false };
      if (res.budgetExceeded) {
        yield* pauseForBudget(input.roomId, input.generation);
        return { budgetHit: true };
      }
      if (res.spoke) {
        input.distinctSpeakers.add(nextBot.agent.id);
        consecutivePasses = 0;
        for (const mentionedId of res.mentionedBotIds) {
          if (!relayQueuedSet.has(mentionedId)) {
            relayQueuedSet.add(mentionedId);
            relayQueue.push(mentionedId);
          }
        }
        slot.queuedBotIds = [...relayQueue];
      } else {
        if (res.errorMessage !== null) {
          yield* appendMessage({
            roomId: input.roomId,
            kind: "system",
            authorBotId: null,
            authorName: "Room",
            authorSlug: null,
            text: `${res.botName} failed to reply to @mention (${res.errorMessage}).`,
          });
        }
        consecutivePasses += 1;
      }
    }

    if (
      slot.generation === input.generation &&
      relayQueue.length > 0 &&
      slot.chainTurns >= maxChain
    ) {
      yield* appendMessage({
        roomId: input.roomId,
        kind: "system",
        authorBotId: null,
        authorName: "Room",
        authorSlug: null,
        text: `Auto-relay paused after reaching this round's ${maxChain}-turn limit. Send a message to continue.`,
      });
    }

    return { budgetHit: false };
  });

  const runHybridFloor = Effect.fn("BotRoomService.runHybridFloor")(function* (input: {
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

    // Resolve Round 1 targets: explicit mentions > parsed @mentions > all enabled members.
    let round1Ids: TaskAgentId[];
    if (input.explicitMentionIds.length > 0) {
      const validSet = new Set(enabledMembers.map((m) => m.botId));
      round1Ids = [...new Set(input.explicitMentionIds.filter((id) => validSet.has(id)))];
    } else if (mentionsAllBots(input.ownerText, candidates)) {
      round1Ids = enabledMembers.map((m) => m.botId);
    } else {
      const parsedMentions = extractMentionedBots(input.ownerText, candidates, {
        maxCount: enabledMembers.length,
        matchBareName: false,
      });
      if (parsedMentions.length > 0) {
        round1Ids = parsedMentions.map((c) => TaskAgentId.make(c.id));
      } else if (
        roomRow.leadFirst === 1 &&
        roomRow.leadBotId &&
        enabledMembers.some((m) => m.botId === roomRow.leadBotId)
      ) {
        round1Ids = [TaskAgentId.make(roomRow.leadBotId)];
      } else {
        round1Ids = enabledMembers.map((m) => m.botId);
      }
    }

    const round1Bots = round1Ids
      .map((id) => botMap.get(id))
      .filter((b): b is Bot => b !== undefined);
    if (round1Bots.length === 0) return;

    const snapshotBeforeFanout = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
    if (slot.generation !== input.generation) return;

    slot.phase = "fanout";
    slot.fanoutTotal = round1Bots.length;
    slot.fanoutCompleted = 0;
    slot.chainTurns = 0;

    const relayQueue: TaskAgentId[] = [];
    const relayQueuedSet = new Set<string>();
    let budgetHit = false;
    const distinctSpeakers = new Set<string>();

    // Round 1: Parallel blind fan-out (max 4 concurrent) against the same pre-round snapshot.
    const fanoutResults = yield* Effect.forEach(
      round1Bots,
      (bot) =>
        runBotTurn({
          roomId: input.roomId,
          roomRow,
          generation: input.generation,
          bot,
          members,
          botMap,
          snapshotMessages: snapshotBeforeFanout,
          contextDigest,
          phase: "fanout",
        }).pipe(
          Effect.tap((res) =>
            Effect.sync(() => {
              if (slot.generation !== input.generation) return;
              slot.fanoutCompleted += 1;
              if (res.spoke) distinctSpeakers.add(bot.agent.id);
              if (res.budgetExceeded) budgetHit = true;
              for (const mentionedId of res.mentionedBotIds) {
                if (!relayQueuedSet.has(mentionedId)) {
                  relayQueuedSet.add(mentionedId);
                  relayQueue.push(mentionedId);
                }
              }
              slot.queuedBotIds = [...relayQueue];
            }),
          ),
        ),
      { concurrency: MAX_FANOUT_CONCURRENCY },
    );

    if (slot.generation !== input.generation) return;
    if (budgetHit || fanoutResults.some((r) => r.budgetExceeded)) {
      yield* pauseForBudget(input.roomId, input.generation);
      return;
    }

    // Surface a visible system notice whenever Bots fail/time out instead of ghosting silently.
    const failedRound1 = fanoutResults.filter((r) => r.errorMessage !== null);
    if (failedRound1.length > 0) {
      const names = failedRound1.map((r) => r.botName).join("、");
      const firstReason = failedRound1[0]!.errorMessage!;
      yield* appendMessage({
        roomId: input.roomId,
        kind: "system",
        authorBotId: null,
        authorName: "Room",
        authorSlug: null,
        text:
          distinctSpeakers.size === 0
            ? `${names} failed to reply this round (${firstReason}). Try sending again.`
            : `${names} could not reply this round (${firstReason}).`,
      });
      if (distinctSpeakers.size === 0) return;
    }

    // Round 2: Serial @mention relay queue (strict turn cap & 2-consecutive-pass stop).
    const relayOutcome = yield* runRelayQueue({
      roomId: input.roomId,
      roomRow,
      generation: input.generation,
      botMap,
      members,
      contextDigest,
      initialQueue: relayQueue,
      distinctSpeakers,
      wakeNote: "A teammate @mentioned you in the room.",
    });
    if (relayOutcome.budgetHit || slot.generation !== input.generation) return;

    // Optional Moderator wrap-up when enabled and >= 2 bots contributed.
    if (
      slot.generation === input.generation &&
      roomRow.moderatorWrapUp === 1 &&
      roomRow.leadBotId &&
      distinctSpeakers.size >= 2
    ) {
      const leadBot = botMap.get(roomRow.leadBotId);
      if (leadBot && enabledMembers.some((m) => m.botId === leadBot.agent.id)) {
        slot.phase = "wrapup";
        const latestMessages = yield* loadMessages(input.roomId, ROOM_HISTORY_WINDOW);
        if (slot.generation === input.generation) {
          const wrapRes = yield* runBotTurn({
            roomId: input.roomId,
            roomRow,
            generation: input.generation,
            bot: leadBot,
            members,
            botMap,
            snapshotMessages: latestMessages,
            contextDigest,
            phase: "wrapup",
            wakeNote: "Provide a concise Moderator wrap-up.",
          });
          if (wrapRes.budgetExceeded && slot.generation === input.generation) {
            yield* pauseForBudget(input.roomId, input.generation);
          }
        }
      }
    }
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
    return { room, messages, decisions } satisfies BotRoomDetail;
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
      input.leadBotId && uniqueIds.includes(input.leadBotId) ? input.leadBotId : uniqueIds[0]!;
    const maxChainTurns = Math.max(
      1,
      Math.min(input.maxChainTurns ?? DEFAULT_MAX_CHAIN_TURNS, HARD_MAX_CHAIN_TURNS),
    );
    const budgetUsd =
      input.budgetUsd === undefined || input.budgetUsd === null
        ? null
        : Math.max(0.01, input.budgetUsd);

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`
            INSERT INTO bot_rooms (
              id, title, description, lead_bot_id, moderator_wrap_up, auto_continue, lead_first,
              fast_chat, in_flight_since, context_refs_json, max_chain_turns, budget_usd, spent_usd,
              paused, pause_reason, generation, created_at, updated_at, archived_at
            ) VALUES (
              ${roomId}, ${title}, ${input.description?.trim() ?? ""}, ${leadBotId},
              ${input.moderatorWrapUp ? 1 : 0},
              ${input.autoContinue ? 1 : 0},
              ${input.leadFirst ? 1 : 0},
              ${input.fastChat === false ? 0 : 1},
              NULL,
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
    const moderatorWrapUp =
      input.moderatorWrapUp !== undefined
        ? input.moderatorWrapUp
          ? 1
          : 0
        : existing.moderatorWrapUp;
    const autoContinue =
      input.autoContinue !== undefined ? (input.autoContinue ? 1 : 0) : existing.autoContinue;
    const leadFirst =
      input.leadFirst !== undefined ? (input.leadFirst ? 1 : 0) : existing.leadFirst;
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
            moderator_wrap_up = ${moderatorWrapUp},
            auto_continue = ${autoContinue},
            lead_first = ${leadFirst},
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

      // Owner message immediately preempts any ongoing bot turns in this room.
      yield* preemptRoom(input.roomId);
      const slot = getSlot(input.roomId, existing.generation);
      const generation = slot.generation;
      slot.autoStageCount = 0;
      const detectedIntent = detectRoomAutonomousIntent(input.text);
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
      if (!mentionsAllBots(input.text, memberCandidates)) {
        for (const inlineMention of extractMentionedBots(input.text, memberCandidates, {
          maxCount: memberCandidates.length,
        })) {
          persistedMentionSet.add(TaskAgentId.make(inlineMention.id));
        }
      }
      const persistedMentionIds = [...persistedMentionSet];

      yield* appendMessage({
        roomId: input.roomId,
        kind: "human",
        authorBotId: null,
        authorName: "Owner",
        authorSlug: null,
        text: input.text,
        ...(persistedMentionIds.length > 0
          ? { metadata: { mentionedBotIds: persistedMentionIds } }
          : {}),
      });

      if (existing.paused === 0) {
        // Flip runtime active synchronously before `get({ roomId })` returns so UI starts live polling immediately.
        slot.phase = "fanout";
        slot.fanoutCompleted = 0;
        slot.fanoutTotal = 0;
        slot.chainTurns = 0;
        yield* markRoomInFlight(input.roomId);

        const runner = runHybridFloor({
          roomId: input.roomId,
          generation,
          ownerText: input.text,
          explicitMentionIds: input.mentionedBotIds ?? [],
        }).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.logWarning("BotRoomService.runHybridFloor failed", {
                  roomId: input.roomId,
                  generation,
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
                    yield* scheduleRoomTaskFollowUp(pending);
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
    const slot = getSlot(roomId, existing.generation);
    slot.autoStageCount = 0;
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
    const slot = getSlot(input.roomId, roomRow?.generation ?? 0);
    const autoContinue = roomRow?.autoContinue === 1 || slot.turnAutoContinue;
    const assigned = yield* bots.assign({
      agentId: proposal.targetBotId,
      requestId: proposal.proposalId,
      title: proposal.title,
      description: `${proposal.task}\n\n[Dispatched from Bot Room ${input.roomId}]`,
      sourceRoomId: input.roomId,
      sourceRoomTitle: roomRow?.title?.trim() || undefined,
      autoContinue,
    });

    const updatedProposal: BotRoomActionProposal = {
      ...proposal,
      status: "dispatched",
      dispatchedTaskId: assigned.id,
      autoDispatched: false,
    };
    const nextMeta = JSON.stringify({
      ...meta,
      proposal: updatedProposal,
      workTaskId: assigned.id,
      workStatus: "Queued",
    });
    const at = yield* nowIso;
    yield* sql`
      UPDATE bot_room_messages
      SET metadata_json = ${nextMeta}
      WHERE id = ${row.id}
    `;
    yield* sql`UPDATE bot_rooms SET updated_at = ${at} WHERE id = ${input.roomId}`;

    yield* appendMessage({
      roomId: input.roomId,
      kind: "work_card",
      authorBotId: proposal.targetBotId,
      authorName: proposal.targetBotName,
      authorSlug: null,
      text: proposal.title,
      metadata: {
        workTaskId: assigned.id,
        workTitle: proposal.title,
        workStatus: "Queued",
        workThreadId: null,
      },
    });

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

  const updateRoomTaskMessages = Effect.fn("BotRoomService.updateRoomTaskMessages")(
    function* (input: {
      readonly roomId: BotRoomId;
      readonly taskId: TaskId;
      readonly workThreadId?: ThreadId | null | undefined;
      readonly workStatus: string;
      readonly workTitle?: string | undefined;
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
          let updatedWorkCard = false;
          for (const row of rows) {
            const meta = parseMessageMetadata(row.metadataJson);
            const matchesWorkCard = row.kind === "work_card" && meta.workTaskId === input.taskId;
            const matchesProposal =
              row.kind === "proposal" &&
              (meta.workTaskId === input.taskId ||
                meta.proposal?.dispatchedTaskId === input.taskId);
            if (!matchesWorkCard && !matchesProposal) continue;

            if (matchesWorkCard) {
              updatedWorkCard = true;
              const nextMeta: RoomMessageMetadata = {
                ...meta,
                workTaskId: input.taskId,
                workStatus: input.workStatus,
                ...(input.workThreadId !== undefined ? { workThreadId: input.workThreadId } : {}),
                ...(input.workTitle !== undefined ? { workTitle: input.workTitle } : {}),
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
          return updatedWorkCard;
        }),
      );
    },
  );

  let enqueueRoomTaskFollowUp: (input: PendingRoomFollowUp) => Effect.Effect<void, never> = () =>
    Effect.void;

  const scheduleRoomTaskFollowUp = Effect.fn("BotRoomService.scheduleRoomTaskFollowUp")(
    function* (input: PendingRoomFollowUp) {
      const roomRow = yield* loadRoomRow(input.roomId);
      if (!roomRow || roomRow.paused === 1) return;
      const slot = getSlot(input.roomId, roomRow.generation);
      if (slot.activeFibers.size > 0 || slot.phase !== "idle") {
        // Queue follow-up instead of silently dropping it when another room wave is wrapping up.
        slot.pendingFollowUp = input;
        return;
      }
      if (slot.autoStageCount >= HARD_MAX_CHAIN_TURNS) {
        yield* appendMessage({
          roomId: input.roomId,
          kind: "system",
          authorBotId: null,
          authorName: "Room",
          authorSlug: null,
          text: `Autonomous task relay paused after ${HARD_MAX_CHAIN_TURNS} consecutive stages. Send a message to continue.`,
        });
        return;
      }

      const generation = slot.generation;
      slot.autoStageCount += 1;
      slot.chainTurns = 0;
      slot.turnAutoContinue = input.autoContinue;
      slot.phase = "relay";
      yield* markRoomInFlight(input.roomId);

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
        if (slot.generation !== generation) return;

        slot.chainTurns += 1;
        const firstRes = yield* runBotTurn({
          roomId: input.roomId,
          roomRow: latestRoom,
          generation,
          bot: targetBot,
          members,
          botMap,
          snapshotMessages: latestMessages,
          contextDigest,
          phase: "relay",
          wakeNote: input.wakeNote,
        });

        if (slot.generation !== generation) return;
        if (firstRes.budgetExceeded) {
          yield* pauseForBudget(input.roomId, generation);
          return;
        }
        if (firstRes.errorMessage !== null) {
          yield* appendMessage({
            roomId: input.roomId,
            kind: "system",
            authorBotId: null,
            authorName: "Room",
            authorSlug: null,
            text: `${firstRes.botName} failed to follow up after task completion (${firstRes.errorMessage}).`,
          });
          return;
        }
        if (firstRes.spoke && firstRes.mentionedBotIds.length > 0) {
          const distinctSpeakers = new Set<string>([targetBot.agent.id]);
          yield* runRelayQueue({
            roomId: input.roomId,
            roomRow: latestRoom,
            generation,
            botMap,
            members,
            contextDigest,
            initialQueue: firstRes.mentionedBotIds,
            distinctSpeakers,
            wakeNote:
              "A teammate @mentioned you after the previous stage completed. Take over the baton and emit an evie_proposal if hands-on work is needed.",
          });
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning("BotRoomService.scheduleRoomTaskFollowUp failed", {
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
                  yield* enqueueRoomTaskFollowUp(pending);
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
            : Effect.logWarning("BotRoomService.scheduleRoomTaskFollowUp setup failed", {
                roomId: input.roomId,
                cause: String(cause),
              }),
        ),
      ),
  );
  enqueueRoomTaskFollowUp = scheduleRoomTaskFollowUp;

  const handleRoomTaskStarted = Effect.fn("BotRoomService.handleRoomTaskStarted")(function* (
    event: RoomTaskStartedEvent,
  ) {
    const roomId = BotRoomId.make(event.roomId);
    const roomRow = yield* loadRoomRow(roomId);
    if (!roomRow) return;
    const found = yield* updateRoomTaskMessages({
      roomId,
      taskId: event.task.id,
      workThreadId: event.runThreadId,
      workStatus: "In Progress",
      workTitle: event.task.title,
      workStartedAt: event.startedAt,
      proposalStatus: "dispatched",
    });
    if (!found) {
      yield* appendMessage({
        roomId,
        kind: "work_card",
        authorBotId: event.agent.id,
        authorName: event.agent.name,
        authorSlug: null,
        text: event.task.title,
        metadata: {
          workTaskId: event.task.id,
          workTitle: event.task.title,
          workStatus: "In Progress",
          workThreadId: event.runThreadId,
          workStartedAt: event.startedAt,
        },
      });
    }
  });

  const handleRoomTaskCompleted = Effect.fn("BotRoomService.handleRoomTaskCompleted")(function* (
    event: RoomTaskCompletedEvent,
  ) {
    const roomId = BotRoomId.make(event.roomId);
    const roomRow = yield* loadRoomRow(roomId);
    if (!roomRow) return;
    const isCompleted = event.status === "completed";
    const isBlocked = event.status === "blocked" || event.task.status.toLowerCase() === "blocked";
    const isFailed = event.status === "failed";
    const finalWorkStatus = isCompleted
      ? event.task.status && event.task.status !== "In Progress" && event.task.status !== "To Do"
        ? event.task.status
        : "Completed"
      : isBlocked
        ? "Blocked"
        : isFailed
          ? "Failed"
          : "Stopped";

    yield* updateRoomTaskMessages({
      roomId,
      taskId: event.task.id,
      workThreadId: event.runThreadId,
      workStatus: finalWorkStatus,
      workTitle: event.task.title,
      workCompletedAt: event.completedAt,
      workSummary: event.summary,
      workError: isBlocked || isFailed ? (event.summary ?? finalWorkStatus) : null,
      proposalStatus: isCompleted ? "completed" : "failed",
    });

    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botMap = new Map(allBots.map((b) => [b.agent.id as string, b]));
    const workerBot = botMap.get(event.agentId);
    const workerSlug = workerBot ? botSlugFor(workerBot) : null;

    const fullBody = event.fullOutput?.trim() || event.summary?.trim() || "";
    const reportText = fullBody
      ? fullBody
      : isCompleted
        ? `已完成任务「${event.task.title}」。`
        : isBlocked
          ? `任务「${event.task.title}」受阻，需要你确认。`
          : isFailed
            ? `任务「${event.task.title}」执行失败。`
            : `任务「${event.task.title}」已停止。`;

    yield* appendMessage({
      roomId,
      kind: "bot",
      authorBotId: event.agentId,
      authorName: event.agentName,
      authorSlug: workerSlug,
      text: reportText,
      metadata: {
        workTaskId: event.task.id,
        workTitle: event.task.title,
        workThreadId: event.runThreadId,
        workStatus: finalWorkStatus,
        workCompletedAt: event.completedAt,
      },
    });

    if (!isCompleted || roomRow.paused === 1) return;

    const slot = getSlot(roomId, roomRow.generation);
    const taskMeta = event.task.metadata as Record<string, unknown> | null | undefined;
    const isAutoContinue =
      roomRow.autoContinue === 1 || slot.turnAutoContinue || taskMeta?.roomAutoContinue === true;
    const members = yield* loadMembers(roomId, botMap);
    const enabledMembers = members.filter((m) => m.enabled);
    const candidates: MentionCandidate[] = enabledMembers.map((m) => ({
      id: m.botId,
      slug: m.slug,
      name: m.name,
      enabled: true,
    }));

    const handoffDigest = buildCompactStageHandoffDigest(event.task.title, fullBody);

    if (isAutoContinue) {
      const mentioned = fullBody
        ? extractMentionedBots(fullBody, candidates, {
            excludeBotId: event.agentId,
            maxCount: 1,
            matchBareName: false,
          })
        : [];
      const nextBotId = mentioned[0]
        ? TaskAgentId.make(mentioned[0].id)
        : roomRow.leadBotId
          ? TaskAgentId.make(roomRow.leadBotId)
          : event.agentId;
      yield* scheduleRoomTaskFollowUp({
        roomId,
        targetBotId: nextBotId,
        autoContinue: true,
        wakeNote: `${handoffDigest}. Autonomous serial relay is active: if work remains, either emit ONE next-stage evie_proposal (set "targetBotSlug" to the teammate's name or slug when delegating) or @mention the teammate to take the next baton; otherwise deliver a concise final wrap-up.`,
      });
    } else if (roomRow.leadBotId && roomRow.leadBotId !== event.agentId) {
      // Manual next-baton gating: let the Lead summarize progress and propose the next 1-click card, then stop.
      yield* scheduleRoomTaskFollowUp({
        roomId,
        targetBotId: TaskAgentId.make(roomRow.leadBotId),
        autoContinue: false,
        wakeNote: `${event.agentName} completed ${handoffDigest}. Briefly report progress to the owner and, if a next baton is needed, emit one pending action proposal card and wait for the owner to click Dispatch.`,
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
    const interruptedRooms = yield* sql<{ readonly id: string }>`
      SELECT id FROM bot_rooms
      WHERE archived_at IS NULL AND in_flight_since IS NOT NULL
    `;
    for (const room of interruptedRooms) {
      const roomId = BotRoomId.make(room.id);
      yield* sql`UPDATE bot_rooms SET in_flight_since = NULL WHERE id = ${roomId}`;
      yield* appendMessage({
        roomId,
        kind: "system",
        authorBotId: null,
        authorName: "Room",
        authorSlug: null,
        text: "Server restarted before the previous room reply finished. Send a message again to continue.",
      });
    }
    const rows = yield* sql<MessageRow>`
      SELECT id, room_id AS "roomId", seq, kind,
             author_bot_id AS "authorBotId", author_name AS "authorName",
             author_slug AS "authorSlug", text, metadata_json AS "metadataJson",
             hidden_reason AS "hiddenReason", created_at AS "createdAt"
      FROM bot_room_messages
      WHERE kind = 'work_card'
      ORDER BY seq DESC
      LIMIT 100
    `;
    for (const row of rows) {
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
          ? task.status === "In Progress" || task.status === "To Do"
            ? "Completed"
            : task.status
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
          ...(task.output ? { workSummary: task.output.slice(0, 1200) } : {}),
        };
        yield* sql`
          UPDATE bot_room_messages
          SET metadata_json = ${JSON.stringify(nextMeta)}
          WHERE id = ${row.id}
        `;
      }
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
        [M.dispatchProposal]: (input) =>
          Effect.flatMap(BotRoomService, (s) => s.dispatchProposal(input)),
        [M.dismissProposal]: (input) =>
          Effect.flatMap(BotRoomService, (s) => s.dismissProposal(input)),
      }),
    ),
});
