import {
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  ChatAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
} from "@t3tools/contracts/chatAttachment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Command,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import {
  BotRoomId,
  type Bot,
  type BotRoomDetail,
  type BotRoomMessage,
} from "@t3tools/tasks-contracts/v1";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import {
  BOT_ROOM_MIRROR_WORKSPACE_DIR_NAME,
  botRoomMirrorThreadId,
  EventSinkV2,
  forkParked,
  makeOptionalFeatureProjects,
  markMobileMirrorProjectId,
  OrchestrationEventStore,
  OrchestratorCommandRejectedError,
  parseBotRoomIdFromMirrorThreadId,
  ProviderRegistry,
  registerThreadCommandInterceptor,
  ThreadManagementService,
  type OrchestratorV2DispatchResult,
  type ThreadCommandInterceptor,
} from "../../../../../apps/server/src/extensionApi.ts";
import { retryOperational } from "../../retryOperational.ts";
import { BotService } from "../BotService.ts";
import { BOT_WORKSPACES_FOLDER } from "../BotWorkspaceService.ts";
import { BotRoomService } from "./BotRoomService.ts";

const MIRROR_PROJECT_TITLE = "Bot 群聊";
const MIRROR_MESSAGE_PREFIX = "bot-room-msg:";
const MIRROR_ITEM_PREFIX = "bot-room-item:";
const MIRROR_RUN_PREFIX = "bot-room-run:";
const MAX_COMMAND_ID_CACHE = 512;

const LEGACY_HIDDEN_KINDS = new Set<string>(["work", "proposal", "work_card"]);

const PASS_THROUGH_COMMANDS = new Set<OrchestrationV2Command["type"]>([
  "thread.visit",
  "thread.mark-unread",
  "thread.pin",
  "thread.unpin",
  "thread.pin.reorder",
  "thread.active.reorder",
  "thread.settle",
  "thread.unsettle",
  "thread.snooze",
  "thread.unsnooze",
  "thread.auto-settle.set",
]);

const MODEL_SETTING_COMMANDS = new Set<OrchestrationV2Command["type"]>([
  "thread.model-selection.set",
  "thread.runtime-mode.set",
  "thread.interaction-mode.set",
  "provider.switch",
]);

function parseUtcOr(iso: string, fallback: DateTime.Utc): DateTime.Utc {
  return Option.getOrElse(DateTime.make(iso), () => fallback);
}

function mirrorRosterMessageId(roomId: BotRoomId): MessageId {
  return MessageId.make(`${MIRROR_MESSAGE_PREFIX}${roomId}:roster`);
}

function mirrorRosterTurnItemId(roomId: BotRoomId): TurnItemId {
  return TurnItemId.make(`${MIRROR_ITEM_PREFIX}${roomId}:00000000`);
}

function mirrorRoomMessageId(roomId: BotRoomId, seq: number): MessageId {
  return MessageId.make(`${MIRROR_MESSAGE_PREFIX}${roomId}:${seq}`);
}

function mirrorRoomTurnItemId(roomId: BotRoomId, seq: number): TurnItemId {
  return TurnItemId.make(`${MIRROR_ITEM_PREFIX}${roomId}:${String(seq).padStart(8, "0")}`);
}

function parseMirrorMessageSeq(roomId: BotRoomId, messageId: string): number | null {
  const prefix = `${MIRROR_MESSAGE_PREFIX}${roomId}:`;
  if (!messageId.startsWith(prefix)) return null;
  const suffix = messageId.slice(prefix.length);
  if (!/^\d+$/.test(suffix)) return null;
  const seq = Number.parseInt(suffix, 10);
  return Number.isSafeInteger(seq) && seq > 0 ? seq : null;
}

function formatRosterText(detail: BotRoomDetail): string {
  const enabledMembers = detail.room.members.filter((m) => m.enabled);
  const memberList = enabledMembers.map((m) => m.name).join("、");
  const lines: string[] = [];
  if (memberList.length > 0) {
    lines.push(`**群成员**：${memberList}`);
  }
  if (detail.room.description.trim().length > 0) {
    lines.push(detail.room.description.trim());
  }
  lines.push("直接发消息即可群聊；输入 `@名字` 或 `@所有人` 可指定机器人回复。");
  return lines.join("\n\n");
}

function formatMirrorMessage(msg: BotRoomMessage): {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
} {
  if (msg.kind === "human") {
    return {
      role: "user",
      text: msg.text,
      attachments: msg.attachments ?? [],
    };
  }
  if (msg.kind === "bot") {
    const speaker = msg.authorName.trim() || "Bot";
    const body = msg.text.trim();
    return {
      role: "assistant",
      text: body.length > 0 ? `**${speaker}**\n\n${msg.text}` : `**${speaker}**`,
      attachments: msg.attachments ?? [],
    };
  }
  if (msg.kind === "decision") {
    return {
      role: "assistant",
      text: `📌 **群决议**\n\n${msg.text}`,
      attachments: [],
    };
  }
  return {
    role: "assistant",
    text: `_${msg.text}_`,
    attachments: [],
  };
}

function extractCommandThreadId(command: OrchestrationV2Command): ThreadId | null {
  if (command.type === "thread.fork" || command.type === "thread.merge_back") {
    return command.sourceThreadId;
  }
  if (
    command.type === "delegated_task.request" ||
    command.type === "delegated_task.wake-policy" ||
    command.type === "delegated_task.completion-delivery.acknowledge" ||
    command.type === "delegated_task.completion-delivery.dispose" ||
    command.type === "thread.created.record"
  ) {
    return command.parentThreadId;
  }
  return "threadId" in command ? command.threadId : null;
}

export interface BotRoomMobileMirrorShape {
  readonly syncAll: Effect.Effect<void>;
  readonly syncRoom: (
    roomId: BotRoomId,
    options?: { readonly interrupted?: boolean; readonly isBackfill?: boolean },
  ) => Effect.Effect<number>;
  readonly handleCommand: ThreadCommandInterceptor;
}

export class BotRoomMobileMirror extends Context.Service<
  BotRoomMobileMirror,
  BotRoomMobileMirrorShape
>()("evie/BotRoomMobileMirror") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const crypto = yield* SecureRandom.SecureRandom;
  const rooms = yield* BotRoomService;
  const bots = yield* BotService;
  const eventSinkOpt = yield* Effect.serviceOption(EventSinkV2);
  const threadsOpt = yield* Effect.serviceOption(ThreadManagementService);
  const eventStoreOpt = yield* Effect.serviceOption(OrchestrationEventStore);
  const featureProjectsOpt = yield* makeOptionalFeatureProjects;
  const providerRegistryOpt = yield* Effect.serviceOption(ProviderRegistry);
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  const pathOpt = yield* Effect.serviceOption(Path.Path);

  const projectLock = yield* Semaphore.make(1);
  const roomLocks = yield* KeyedLock.make<BotRoomId>();
  const dispatchedCommands = new Map<string, OrchestratorV2DispatchResult>();
  let cachedMirrorProjectId: ProjectId | null = null;

  const rememberDispatchedCommand = (
    commandId: string,
    result: OrchestratorV2DispatchResult,
  ): void => {
    dispatchedCommands.set(commandId, result);
    if (dispatchedCommands.size > MAX_COMMAND_ID_CACHE) {
      const oldest = dispatchedCommands.keys().next().value;
      if (oldest !== undefined) dispatchedCommands.delete(oldest);
    }
  };

  const nextEventId = () => Effect.map(crypto.uuidV4(), (id) => EventId.make(`bot-room-ev:${id}`));

  const latestSequence = () =>
    Option.isSome(eventStoreOpt)
      ? eventStoreOpt.value.latestApplicationSequence.pipe(Effect.orElseSucceed(() => 0))
      : Effect.succeed(0);

  const ensureMirrorProject = Effect.fn("BotRoomMobileMirror.ensureMirrorProject")(function* () {
    if (cachedMirrorProjectId !== null) {
      return cachedMirrorProjectId;
    }
    return yield* projectLock.withPermits(1)(
      Effect.gen(function* () {
        if (cachedMirrorProjectId !== null) {
          return cachedMirrorProjectId;
        }
        if (Option.isNone(featureProjectsOpt)) {
          return null;
        }
        const featureProjects = featureProjectsOpt.value;
        const workspaceRoot = Option.isSome(pathOpt)
          ? pathOpt.value.resolve(
              featureProjects.homeDir,
              BOT_WORKSPACES_FOLDER,
              BOT_ROOM_MIRROR_WORKSPACE_DIR_NAME,
            )
          : `${featureProjects.homeDir.replace(/\/+$/g, "")}/${BOT_WORKSPACES_FOLDER}/${BOT_ROOM_MIRROR_WORKSPACE_DIR_NAME}`;
        if (Option.isSome(fsOpt)) {
          yield* fsOpt.value.makeDirectory(workspaceRoot, { recursive: true }).pipe(Effect.ignore);
        }
        const ensured = yield* featureProjects
          .ensureProjectForWorkspaceRootWithStatus({
            title: MIRROR_PROJECT_TITLE,
            workspaceRoot,
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("BotRoomMobileMirror.project", { cause }).pipe(Effect.as(null)),
            ),
          );
        const project = ensured?.project;
        if (!project) return null;

        const nowIso = DateTime.formatIso(yield* DateTime.now);
        yield* sql`
          INSERT OR IGNORE INTO bot_private_workspaces (project_id, workspace_root, created_at)
          VALUES (${project.id}, ${workspaceRoot}, ${nowIso})
        `.pipe(Effect.ignore);
        markMobileMirrorProjectId(project.id);
        cachedMirrorProjectId = project.id;
        return project.id;
      }),
    );
  });

  const resolveModelSelection = Effect.fn("BotRoomMobileMirror.resolveModelSelection")(function* (
    detail: BotRoomDetail,
  ): Effect.fn.Return<ModelSelection> {
    const allBots = yield* bots.list.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Bot>));
    const botById = new Map(allBots.map((bot) => [bot.agent.id as string, bot]));
    for (const member of detail.room.members) {
      const matched = botById.get(member.botId);
      if (matched?.agent.config.modelSelection) {
        return matched.agent.config.modelSelection;
      }
    }
    if (allBots[0]?.agent.config.modelSelection) {
      return allBots[0].agent.config.modelSelection;
    }
    if (Option.isSome(providerRegistryOpt)) {
      const providers = yield* providerRegistryOpt.value.getProviders.pipe(
        Effect.orElseSucceed(() => []),
      );
      for (const provider of providers) {
        if (provider.enabled && provider.models[0]) {
          return { instanceId: provider.instanceId, model: provider.models[0].slug };
        }
      }
    }
    return { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
  });

  const syncRoom: BotRoomMobileMirrorShape["syncRoom"] = Effect.fn("BotRoomMobileMirror.syncRoom")(
    function* (roomId, options) {
      if (Option.isNone(eventSinkOpt) || Option.isNone(threadsOpt)) {
        return 0;
      }
      const eventSink = eventSinkOpt.value;
      const threads = threadsOpt.value;
      const mirrorThreadId = botRoomMirrorThreadId(roomId);

      return yield* roomLocks.withLock(
        roomId,
        Effect.gen(function* () {
          const detail = yield* rooms
            .get({ roomId, limit: 300 })
            .pipe(Effect.orElseSucceed(() => null));
          const existingShell = yield* threads
            .getThreadShell(mirrorThreadId)
            .pipe(Effect.orElseSucceed(() => null));
          const now = yield* DateTime.now;

          if (detail === null) {
            if (existingShell === null || existingShell.archivedAt !== null) {
              return yield* latestSequence();
            }
            const records = yield* threads
              .getThreadRecords(mirrorThreadId, ["runs"])
              .pipe(Effect.orElseSucceed(() => null));
            if (records === null) {
              return yield* latestSequence();
            }
            const archiveEvents: OrchestrationV2DomainEvent[] = [];
            for (const run of records.runs) {
              if (
                run.status === "running" ||
                run.status === "starting" ||
                run.status === "queued"
              ) {
                archiveEvents.push({
                  id: yield* nextEventId(),
                  type: "run.updated",
                  threadId: mirrorThreadId,
                  runId: run.id,
                  occurredAt: now,
                  payload: { ...run, status: "interrupted", completedAt: now },
                });
              }
            }
            archiveEvents.push({
              id: yield* nextEventId(),
              type: "thread.archived",
              threadId: mirrorThreadId,
              occurredAt: now,
              payload: { ...records.thread, archivedAt: now, updatedAt: now },
            });
            const stored = yield* eventSink
              .write({ events: archiveEvents })
              .pipe(Effect.orElseSucceed(() => []));
            return stored.at(-1)?.sequence ?? (yield* latestSequence());
          }

          const mirrorProjectId = yield* ensureMirrorProject();
          if (mirrorProjectId === null) {
            return yield* latestSequence();
          }

          const visibleMessages = detail.messages.filter(
            (msg) => !msg.hiddenReason && !LEGACY_HIDDEN_KINDS.has(msg.kind),
          );
          const events: OrchestrationV2DomainEvent[] = [];

          let existingMessages: ReadonlyArray<OrchestrationV2ConversationMessage> = [];
          let existingRuns: ReadonlyArray<OrchestrationV2Run> = [];
          let threadModelSelection: ModelSelection;
          let existingThread: OrchestrationV2AppThread;

          if (existingShell === null) {
            threadModelSelection = yield* resolveModelSelection(detail);
            const createdAt = parseUtcOr(detail.room.createdAt, now);
            const updatedAt = parseUtcOr(detail.room.updatedAt, now);
            const lastVisibleAt =
              visibleMessages.length > 0
                ? parseUtcOr(visibleMessages[visibleMessages.length - 1]!.createdAt, updatedAt)
                : updatedAt;
            existingThread = {
              createdBy: "agent",
              creationSource: "server",
              id: mirrorThreadId,
              projectId: mirrorProjectId,
              title: detail.room.title,
              providerInstanceId: threadModelSelection.instanceId,
              modelSelection: threadModelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              linkedPullRequest: null,
              branchPullRequest: null,
              activeProviderThreadId: null,
              sidebarHidden: true,
              lineage: {
                parentThreadId: null,
                relationshipToParent: null,
                rootThreadId: mirrorThreadId,
              },
              forkedFrom: null,
              createdAt,
              updatedAt,
              archivedAt: null,
              settledOverride: null,
              settledAt: null,
              unsettledAt: null,
              snoozedUntil: null,
              snoozedAt: null,
              pinnedAt: null,
              pinOrderKey: null,
              activeOrderKey: null,
              // On initial historical backfill, treat already-finished history as read until a new reply lands.
              lastVisitedAt: options?.isBackfill === true ? lastVisibleAt : null,
              deletedAt: null,
            };
            events.push({
              id: yield* nextEventId(),
              type: "thread.created",
              threadId: mirrorThreadId,
              providerInstanceId: threadModelSelection.instanceId,
              occurredAt: createdAt,
              payload: existingThread,
            });
          } else {
            const records = yield* threads
              .getThreadRecords(mirrorThreadId, ["messages", "runs"])
              .pipe(Effect.orElseSucceed(() => null));
            if (records === null) {
              return yield* latestSequence();
            }
            existingThread = records.thread;
            existingMessages = records.messages;
            existingRuns = records.runs;
            threadModelSelection = records.thread.modelSelection;

            if (existingThread.archivedAt !== null) {
              existingThread = { ...existingThread, archivedAt: null, updatedAt: now };
              events.push({
                id: yield* nextEventId(),
                type: "thread.unarchived",
                threadId: mirrorThreadId,
                occurredAt: now,
                payload: existingThread,
              });
            }
            if (existingThread.title !== detail.room.title) {
              existingThread = {
                ...existingThread,
                title: detail.room.title,
                updatedAt: now,
              };
              events.push({
                id: yield* nextEventId(),
                type: "thread.metadata-updated",
                threadId: mirrorThreadId,
                occurredAt: now,
                payload: existingThread,
              });
            }
          }

          const rosterId = mirrorRosterMessageId(roomId);
          const rosterItemId = mirrorRosterTurnItemId(roomId);
          const rosterText = formatRosterText(detail);
          const existingRoster = existingMessages.find((m) => m.id === rosterId);
          if (!existingRoster || existingRoster.text !== rosterText) {
            const rosterAt = existingRoster ? now : parseUtcOr(detail.room.createdAt, now);
            const rosterMsg: OrchestrationV2ConversationMessage = {
              createdBy: "agent",
              creationSource: "server",
              id: rosterId,
              threadId: mirrorThreadId,
              runId: null,
              nodeId: null,
              role: "assistant",
              text: rosterText,
              attachments: [],
              streaming: false,
              createdAt: existingRoster ? existingRoster.createdAt : rosterAt,
              updatedAt: rosterAt,
            };
            const rosterItem: OrchestrationV2TurnItem = {
              id: rosterItemId,
              threadId: mirrorThreadId,
              runId: null,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "completed",
              title: null,
              startedAt: rosterMsg.createdAt,
              completedAt: rosterAt,
              updatedAt: rosterAt,
              type: "assistant_message",
              messageId: rosterId,
              text: rosterText,
              streaming: false,
            };
            events.push(
              {
                id: yield* nextEventId(),
                type: "message.updated",
                threadId: mirrorThreadId,
                occurredAt: rosterAt,
                payload: rosterMsg,
              },
              {
                id: yield* nextEventId(),
                type: "turn-item.updated",
                threadId: mirrorThreadId,
                occurredAt: rosterAt,
                payload: rosterItem,
              },
            );
          }

          const syncedSeqs = new Set<number>();
          for (const msg of existingMessages) {
            const seq = parseMirrorMessageSeq(roomId, msg.id);
            if (seq !== null) syncedSeqs.add(seq);
          }
          const unsynced = visibleMessages.filter((msg) => !syncedSeqs.has(msg.seq));

          const isRoomActive =
            detail.room.runtime.phase !== "idle" ||
            (detail.room.runtime.activeTurns?.length ?? 0) > 0;
          let activeRun = existingRuns.find(
            (r) => r.status === "running" || r.status === "starting" || r.status === "queued",
          );
          let maxRunOrdinal = existingRuns.reduce((max, r) => Math.max(max, r.ordinal), 0);

          let latestHumanMessageId = rosterId;
          for (let idx = visibleMessages.length - 1; idx >= 0; idx -= 1) {
            if (visibleMessages[idx]!.kind === "human") {
              latestHumanMessageId = mirrorRoomMessageId(roomId, visibleMessages[idx]!.seq);
              break;
            }
          }

          // If a newer human turn preempted a previously running room turn, close out the older mirror run first.
          if (
            activeRun !== undefined &&
            unsynced.some((msg) => msg.kind === "human") &&
            activeRun.userMessageId !== latestHumanMessageId
          ) {
            events.push({
              id: yield* nextEventId(),
              type: "run.updated",
              threadId: mirrorThreadId,
              runId: activeRun.id,
              occurredAt: now,
              payload: { ...activeRun, status: "interrupted", completedAt: now },
            });
            activeRun = undefined;
          }

          let batchRunId: RunId | null = activeRun?.id ?? null;

          if (isRoomActive && activeRun === undefined) {
            maxRunOrdinal += 1;
            const startedRun: OrchestrationV2Run = {
              id: RunId.make(`${MIRROR_RUN_PREFIX}${roomId}:${maxRunOrdinal}`),
              threadId: mirrorThreadId,
              ordinal: maxRunOrdinal,
              providerInstanceId: threadModelSelection.instanceId,
              modelSelection: threadModelSelection,
              providerThreadId: null,
              userMessageId: latestHumanMessageId,
              rootNodeId: null,
              activeAttemptId: null,
              status: "running",
              queuePosition: null,
              requestedAt: now,
              startedAt: now,
              completedAt: null,
              checkpointId: null,
              contextHandoffId: null,
            };
            events.push({
              id: yield* nextEventId(),
              type: "run.created",
              threadId: mirrorThreadId,
              runId: startedRun.id,
              providerInstanceId: startedRun.providerInstanceId,
              occurredAt: now,
              payload: startedRun,
            });
            activeRun = startedRun;
            batchRunId = startedRun.id;
          } else if (
            !isRoomActive &&
            activeRun === undefined &&
            options?.isBackfill !== true &&
            unsynced.some((msg) => msg.kind === "bot")
          ) {
            // Live reply finished before the mirror saw the running state: record a completed run so unread dots fire.
            maxRunOrdinal += 1;
            const firstAt = parseUtcOr(unsynced[0]!.createdAt, now);
            const lastAt = parseUtcOr(unsynced[unsynced.length - 1]!.createdAt, now);
            const completedRun: OrchestrationV2Run = {
              id: RunId.make(`${MIRROR_RUN_PREFIX}${roomId}:${maxRunOrdinal}`),
              threadId: mirrorThreadId,
              ordinal: maxRunOrdinal,
              providerInstanceId: threadModelSelection.instanceId,
              modelSelection: threadModelSelection,
              providerThreadId: null,
              userMessageId: latestHumanMessageId,
              rootNodeId: null,
              activeAttemptId: null,
              status: "completed",
              queuePosition: null,
              requestedAt: firstAt,
              startedAt: firstAt,
              completedAt: lastAt,
              checkpointId: null,
              contextHandoffId: null,
            };
            events.push({
              id: yield* nextEventId(),
              type: "run.created",
              threadId: mirrorThreadId,
              runId: completedRun.id,
              providerInstanceId: completedRun.providerInstanceId,
              occurredAt: lastAt,
              payload: completedRun,
            });
            batchRunId = completedRun.id;
          }

          for (const msg of unsynced) {
            const at = parseUtcOr(msg.createdAt, now);
            const messageId = mirrorRoomMessageId(roomId, msg.seq);
            const turnItemId = mirrorRoomTurnItemId(roomId, msg.seq);
            const formatted = formatMirrorMessage(msg);
            const ordinal = msg.seq + 1;

            const conversationMessage: OrchestrationV2ConversationMessage = {
              createdBy: formatted.role === "user" ? "user" : "agent",
              creationSource: "server",
              id: messageId,
              threadId: mirrorThreadId,
              runId: batchRunId,
              nodeId: null,
              role: formatted.role,
              text: formatted.text,
              attachments: [...formatted.attachments],
              streaming: false,
              createdAt: at,
              updatedAt: at,
            };
            const turnItem: OrchestrationV2TurnItem =
              formatted.role === "user"
                ? {
                    id: turnItemId,
                    threadId: mirrorThreadId,
                    runId: batchRunId,
                    nodeId: null,
                    providerThreadId: null,
                    providerTurnId: null,
                    nativeItemRef: null,
                    parentItemId: null,
                    ordinal,
                    status: "completed",
                    title: null,
                    startedAt: at,
                    completedAt: at,
                    updatedAt: at,
                    createdBy: "user",
                    creationSource: "server",
                    type: "user_message",
                    messageId,
                    inputIntent: "turn_start",
                    text: formatted.text,
                    attachments: [...formatted.attachments],
                  }
                : {
                    id: turnItemId,
                    threadId: mirrorThreadId,
                    runId: batchRunId,
                    nodeId: null,
                    providerThreadId: null,
                    providerTurnId: null,
                    nativeItemRef: null,
                    parentItemId: null,
                    ordinal,
                    status: "completed",
                    title: null,
                    startedAt: at,
                    completedAt: at,
                    updatedAt: at,
                    type: "assistant_message",
                    messageId,
                    text: formatted.text,
                    ...(formatted.attachments.length > 0
                      ? { attachments: [...formatted.attachments] }
                      : {}),
                    streaming: false,
                  };

            events.push(
              {
                id: yield* nextEventId(),
                type: "message.updated",
                threadId: mirrorThreadId,
                ...(batchRunId === null ? {} : { runId: batchRunId }),
                occurredAt: at,
                payload: conversationMessage,
              },
              {
                id: yield* nextEventId(),
                type: "turn-item.updated",
                threadId: mirrorThreadId,
                ...(batchRunId === null ? {} : { runId: batchRunId }),
                occurredAt: at,
                payload: turnItem,
              },
            );
          }

          if (!isRoomActive && activeRun !== undefined) {
            events.push({
              id: yield* nextEventId(),
              type: "run.updated",
              threadId: mirrorThreadId,
              runId: activeRun.id,
              occurredAt: now,
              payload: {
                ...activeRun,
                status: options?.interrupted ? "interrupted" : "completed",
                completedAt: now,
              },
            });
          }

          if (events.length === 0) {
            return yield* latestSequence();
          }
          const stored = yield* eventSink.write({ events }).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("BotRoomMobileMirror.writeFailed", {
                roomId,
                cause: String(cause),
              }).pipe(Effect.as([])),
            ),
          );
          return stored.at(-1)?.sequence ?? (yield* latestSequence());
        }),
      );
    },
  );

  const syncAll: BotRoomMobileMirrorShape["syncAll"] = Effect.gen(function* () {
    if (
      Option.isNone(eventSinkOpt) ||
      Option.isNone(threadsOpt) ||
      Option.isNone(featureProjectsOpt)
    ) {
      yield* Effect.logWarning("BotRoomMobileMirror.syncAll skipped due to missing services", {
        hasEventSink: Option.isSome(eventSinkOpt),
        hasThreads: Option.isSome(threadsOpt),
        hasFeatureProjects: Option.isSome(featureProjectsOpt),
      });
      return;
    }
    const activeRooms = yield* rooms.list.pipe(Effect.orElseSucceed(() => []));
    for (const room of activeRooms) {
      yield* syncRoom(room.id, { isBackfill: true }).pipe(Effect.ignore);
    }
    // Archive any orphaned mirror threads whose room was already archived while the server was down.
    const mirrorRows = yield* sql<{ readonly thread_id: string }>`
      SELECT thread_id
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL
        AND archived_at IS NULL
        AND thread_id LIKE 'bot-room-mirror:%'
    `.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly thread_id: string }>));
    const activeIds = new Set(activeRooms.map((r) => botRoomMirrorThreadId(r.id) as string));
    for (const row of mirrorRows) {
      if (activeIds.has(row.thread_id)) continue;
      const parsedRoomId = parseBotRoomIdFromMirrorThreadId(row.thread_id);
      if (parsedRoomId) {
        yield* syncRoom(BotRoomId.make(parsedRoomId), { interrupted: true }).pipe(Effect.ignore);
      }
    }
  }).pipe(Effect.withSpan("BotRoomMobileMirror.syncAll"));

  const reject = (command: OrchestrationV2Command, reason: string) =>
    Effect.fail(
      new OrchestratorCommandRejectedError({
        commandId: command.commandId,
        commandType: command.type,
        cause: new Error(reason),
      }),
    );

  const handleCommand: ThreadCommandInterceptor = Effect.fn("BotRoomMobileMirror.handleCommand")(
    function* (command) {
      const targetThreadId = extractCommandThreadId(command);
      if (targetThreadId === null) return Option.none();
      const rawRoomId = parseBotRoomIdFromMirrorThreadId(targetThreadId);
      if (rawRoomId === null) return Option.none();
      const roomId = BotRoomId.make(rawRoomId);

      if (PASS_THROUGH_COMMANDS.has(command.type)) {
        return Option.none();
      }

      if (command.type === "message.dispatch") {
        const cached = dispatchedCommands.get(command.commandId);
        if (cached !== undefined) {
          return Option.some({ ...cached, replayed: true });
        }
        const attachments = command.attachments.filter(
          (attachment): attachment is ChatImageAttachment | ChatFileAttachment =>
            attachment.type === "image" || attachment.type === "file",
        );
        yield* rooms
          .sendMessage({
            roomId,
            text: command.text,
            ...(attachments.length > 0 ? { attachments } : {}),
          })
          .pipe(
            Effect.mapError(
              (err) =>
                new OrchestratorCommandRejectedError({
                  commandId: command.commandId,
                  commandType: command.type,
                  cause: new Error(err.message),
                }),
            ),
          );
        const sequence = yield* syncRoom(roomId);
        const result: OrchestratorV2DispatchResult = {
          sequence,
          storedEvents: [],
        };
        rememberDispatchedCommand(command.commandId, result);
        return Option.some(result);
      }

      if (command.type === "run.interrupt") {
        yield* rooms.stop(roomId).pipe(Effect.ignore);
        const sequence = yield* syncRoom(roomId, { interrupted: true });
        return Option.some({ sequence, storedEvents: [] });
      }

      if (command.type === "thread.metadata.update") {
        if (command.title !== undefined && command.title.trim().length > 0) {
          yield* rooms
            .update({ roomId, title: TrimmedNonEmptyString.make(command.title.trim()) })
            .pipe(
              Effect.mapError(
                (err) =>
                  new OrchestratorCommandRejectedError({
                    commandId: command.commandId,
                    commandType: command.type,
                    cause: new Error(err.message),
                  }),
              ),
            );
          const sequence = yield* syncRoom(roomId);
          return Option.some({ sequence, storedEvents: [] });
        }
        return Option.none();
      }

      if (MODEL_SETTING_COMMANDS.has(command.type)) {
        return yield* reject(
          command,
          "Bot 群聊由群内各 Bot 独立配置模型与权限，无需在群会话中切换。",
        );
      }

      return yield* reject(command, "Bot 群聊请在 Evie 桌面端管理或删除。");
    },
  );

  return {
    syncAll,
    syncRoom,
    handleCommand,
  } satisfies BotRoomMobileMirrorShape;
});

export const BotRoomMobileMirrorLive = Layer.effect(BotRoomMobileMirror, make);

export const BotRoomMobileMirrorWiringLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const mirror = yield* BotRoomMobileMirror;
    const rooms = yield* BotRoomService;
    yield* registerThreadCommandInterceptor(mirror.handleCommand);
    yield* forkParked(
      retryOperational(
        rooms.subscribeChanges.pipe(
          Stream.runForEach((event) =>
            mirror
              .syncRoom(event.roomId, { interrupted: event.kind === "stopped" })
              .pipe(Effect.ignore),
          ),
        ),
        { operation: "bot-room-mobile-mirror" },
      ),
    );
    yield* forkParked(mirror.syncAll);
  }),
);
