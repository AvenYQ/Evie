import * as DateTime from "effect/DateTime";
import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import type { useGT } from "gt-react";
import { gtFallback } from "../i18n/gtFallback.ts";
import { resolveBotAvatarConfig } from "./avatar/avatarCatalog.ts";
import type { ActiveBotConversation } from "./botConversationStore.ts";
import { summarizeTurnItem, type BotSubagentActivityStep } from "./botSubagentActivity.ts";

export interface BotDialogueSpeaker {
  readonly bot: Bot | null;
  readonly name: string;
  readonly accentColor: string | null;
}

export interface BotDialogueActivitySummary {
  readonly steps: ReadonlyArray<BotSubagentActivityStep>;
  readonly durationMs: number | null;
  readonly currentAction: string | null;
  readonly counts: {
    readonly commands: number;
    readonly files: number;
    readonly searches: number;
    readonly tools: number;
  };
}

export interface BotDialogueMessage {
  readonly id: string;
  readonly messageId?: string | undefined;
  readonly role: "initiator" | "responder";
  readonly speaker: BotDialogueSpeaker;
  readonly text: string;
  readonly timestampMs: number | null;
  readonly streaming: boolean;
  readonly activity?: BotDialogueActivitySummary | undefined;
}

export type BotDialogueClosureStatus = "replied" | "blocked" | "cancelled" | null;

export interface BotDialoguePendingFooter {
  readonly statusLabel: string | null;
  readonly blockedReason: string | null;
}

export interface BotDialogueState {
  readonly initiator: BotDialogueSpeaker;
  readonly responder: BotDialogueSpeaker;
  readonly messages: ReadonlyArray<BotDialogueMessage>;
  readonly isResponderWorking: boolean;
  readonly liveActivity?: BotDialogueActivitySummary | undefined;
  readonly endedWithoutReply: "failed" | "interrupted" | "cancelled" | null;
  readonly closureStatus: BotDialogueClosureStatus;
  readonly pendingFooter?: BotDialoguePendingFooter | null | undefined;
  /** Terminal `completedAt` ISO timestamp of the latest whitelisted run in this dialogue, if settled. */
  readonly latestVisibleRunCompletedAt?: string | null | undefined;
}

const TASK_SECTION_BOUNDARY_RE =
  /\n(?:Current output:|Metadata:|Recent task events:|Previous run\b|Agent run identity:|Trigger:|Task system protocol:|~~~task_agent_result|```task_agent_result)/;

const TASK_AGENT_RESULT_BLOCK_RE = /(?:~~~|```)task_agent_result\s*\n?([\s\S]*?)(?:~~~|```)/g;

const INTERNAL_WRAPPER_TAG_RE =
  /<(?:evie_bot|bot_mention|thread_context|context)\b[^>]*>[\s\S]*?<\/(?:evie_bot|bot_mention|thread_context|context)>/gi;

function stripInternalTags(text: string): string {
  return text.replace(INTERNAL_WRAPPER_TAG_RE, "").trim();
}

/**
 * Extracts the human-readable instructions from a task-agent run's initial or continuation prompt,
 * discarding persona system prompts, execution guidance, metadata, and protocol boilerplate.
 */
export function cleanInitiatorMessageText(rawText: string, messageId?: string): string | null {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return null;

  // 1. Continuation message sent to an existing task-agent run thread.
  if (normalized.startsWith("Task-agent run continued:")) {
    const afterFinishLine = /\nFinish as before:[^\n]*\n[ \t]*\n([\s\S]*)$/.exec(normalized);
    if (afterFinishLine?.[1]) {
      const cleaned = stripInternalTags(afterFinishLine[1]);
      return cleaned || null;
    }
    const blankGap = normalized.indexOf("\n\n");
    if (blankGap !== -1) {
      const cleaned = stripInternalTags(normalized.slice(blankGap + 2));
      return cleaned || null;
    }
  }

  // 2. Initial task-agent run prompt carrying persona instructions + Assigned task + Description.
  const assignedTaskMatch = /(?:^|\n)Assigned task:\n/.exec(normalized);
  const descriptionMatch = /\nDescription:\n/.exec(normalized);
  const looksLikeTaskPrompt =
    (messageId?.startsWith("task-agent-message:") ?? false) ||
    (assignedTaskMatch !== null && descriptionMatch !== null);

  if (looksLikeTaskPrompt && descriptionMatch !== null) {
    let title = "";
    if (assignedTaskMatch !== null && assignedTaskMatch.index < descriptionMatch.index) {
      const assignedBlock = normalized.slice(assignedTaskMatch.index, descriptionMatch.index);
      const titleMatch = /^- title:[ \t]*(.+)$/m.exec(assignedBlock);
      title = titleMatch?.[1]?.trim() ?? "";
    }

    const descriptionStart = descriptionMatch.index + descriptionMatch[0].length;
    const afterDescription = normalized.slice(descriptionStart);
    const boundaryMatch = TASK_SECTION_BOUNDARY_RE.exec(afterDescription);
    const rawDescription = (
      boundaryMatch !== null ? afterDescription.slice(0, boundaryMatch.index) : afterDescription
    ).trim();
    const description = rawDescription === "(empty)" ? "" : stripInternalTags(rawDescription);

    if (title && description) {
      return description.startsWith(title) ? description : `**${title}**\n\n${description}`;
    }
    if (description) return description;
    if (title) return title;
  }

  // 3. Ordinary Bot mention or direct message.
  const cleaned = stripInternalTags(normalized);
  return cleaned || null;
}

/**
 * Cleans a responder Bot's reply text, stripping trailing protocol `~~~task_agent_result` JSON
 * blocks while preserving its `summary` if the message contained no prose outside the block.
 */
export function cleanResponderMessageText(rawText: string): string | null {
  const normalized = rawText.replace(/\r\n/g, "\n");
  let fallbackSummary: string | null = null;

  const withoutResultBlocks = normalized.replace(
    TASK_AGENT_RESULT_BLOCK_RE,
    (_full, jsonBody: string) => {
      try {
        const parsed = JSON.parse(jsonBody.trim()) as { readonly summary?: unknown };
        if (typeof parsed.summary === "string" && parsed.summary.trim().length > 0) {
          fallbackSummary = parsed.summary.trim();
        }
      } catch {
        // Ignore malformed or partial streaming JSON blocks.
      }
      return "";
    },
  );

  // Also strip an unclosed trailing `~~~task_agent_result` fence while streaming.
  const withoutOpenFence = withoutResultBlocks.replace(/(?:~~~|```)task_agent_result[\s\S]*$/m, "");
  const cleaned = stripInternalTags(withoutOpenFence);
  if (cleaned) return cleaned;
  return fallbackSummary;
}

function makeSpeaker(bot: Bot | null, name: string): BotDialogueSpeaker {
  const accentColor = bot ? resolveBotAvatarConfig(bot.agent.id, bot.appearance).color : null;
  return { bot, name: bot?.agent.name ?? name, accentColor };
}

function parseTimestampMs(candidate: unknown): number | null {
  if (candidate == null) return null;
  if (typeof candidate === "string") {
    const parsed = Date.parse(candidate);
    return Number.isFinite(parsed) ? parsed : null;
  }
  try {
    return DateTime.toEpochMillis(candidate as DateTime.Utc);
  } catch {
    return null;
  }
}

function itemTimestampMs(item: OrchestrationV2TurnItem): number | null {
  return parseTimestampMs(item.completedAt ?? item.startedAt ?? item.updatedAt);
}

function itemStartMs(item: OrchestrationV2TurnItem): number | null {
  return parseTimestampMs(item.startedAt ?? item.updatedAt ?? item.completedAt);
}

function runTimestampIso(
  candidate:
    | OrchestrationV2ThreadProjection["runs"][number]["completedAt"]
    | string
    | null
    | undefined,
): string | null {
  if (candidate == null) return null;
  if (typeof candidate === "string") {
    return Number.isFinite(Date.parse(candidate)) ? candidate : null;
  }
  try {
    return DateTime.formatIso(candidate);
  } catch {
    return null;
  }
}

function isActiveRunStatus(status: string | undefined): boolean {
  return status === "running" || status === "queued" || status === "starting";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTaskUpdateToolName(toolName: string | null | undefined): boolean {
  if (!toolName) return false;
  return /(?:^|[.:/_\s-])task_update$/i.test(toolName.trim());
}

const RELEASE_TASK_STATUSES = new Set([
  "done",
  "completed",
  "cancelled",
  "canceled",
  "blocked",
  "needs review",
  "to verify",
  "needs you",
]);

interface TaskUpdateRelease {
  readonly output: string | null;
  readonly blocked: boolean;
}

function extractTaskUpdateInput(
  item: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
): Record<string, unknown> | null {
  if (!isRecord(item.input)) return null;
  if (isTaskUpdateToolName(item.toolName)) {
    return isRecord(item.input.args) ? item.input.args : item.input;
  }
  if (
    typeof item.input.name === "string" &&
    isTaskUpdateToolName(item.input.name) &&
    isRecord(item.input.arguments)
  ) {
    return item.input.arguments;
  }
  return null;
}

/**
 * Extracts a task-agent's final deliverable from a completed `task_update` tool call that releases
 * ownership (`assigneeAgentRunId: null`) or transitions the task to a terminal/handoff status.
 * Because `TaskAgentService.releaseRun` immediately interrupts the turn once the task is released,
 * this `output` is the real final reply sent back to the initiating Bot.
 */
function extractTaskUpdateRelease(
  item: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
): TaskUpdateRelease | null {
  if (item.status !== "completed") return null;
  const args = extractTaskUpdateInput(item);
  if (args === null) return null;

  const rawStatus = typeof args.status === "string" ? args.status.trim().toLowerCase() : "";
  const releasedAssignment =
    Object.prototype.hasOwnProperty.call(args, "assigneeAgentRunId") &&
    args.assigneeAgentRunId === null;
  const terminalStatus = rawStatus.length > 0 && RELEASE_TASK_STATUSES.has(rawStatus);
  if (!releasedAssignment && !terminalStatus) return null;

  const rawOutput = typeof args.output === "string" ? args.output : null;
  const cleanedOutput = rawOutput !== null ? cleanResponderMessageText(rawOutput) : null;
  return {
    output: cleanedOutput,
    blocked: rawStatus === "blocked",
  };
}

function buildActivitySummary(
  steps: ReadonlyArray<BotSubagentActivityStep>,
  startedMs: number | null,
  endedMs: number | null,
): BotDialogueActivitySummary | undefined {
  // Prefer concrete action steps (commands, files, searches, tools) when present; keep reasoning
  // steps so thinking-only turns still show work was performed.
  const actionSteps = steps.filter((step) => step.kind !== "reasoning");
  const visibleSteps = actionSteps.length > 0 ? actionSteps : steps;
  if (visibleSteps.length === 0) return undefined;

  let commands = 0;
  let files = 0;
  let searches = 0;
  let tools = 0;
  for (const step of visibleSteps) {
    if (step.kind === "command") commands += 1;
    else if (step.kind === "file") files += 1;
    else if (step.kind === "search") searches += 1;
    else if (step.kind === "tool") tools += 1;
  }

  const runningStep = visibleSteps.findLast((step) => step.status === "running");
  const latestStep = visibleSteps.at(-1) ?? null;
  const durationMs =
    startedMs !== null && endedMs !== null && endedMs >= startedMs ? endedMs - startedMs : null;

  return {
    steps: visibleSteps,
    durationMs,
    currentAction: runningStep?.label ?? latestStep?.label ?? null,
    counts: { commands, files, searches, tools },
  };
}

/**
 * Builds a clean, read-only single-bubble dialogue state for a delegated task that has not
 * spawned an agent run thread yet (`targetThreadId === null`), never reading any Bot's main chat.
 */
export function buildPendingTaskDialogueState(
  conversation: Pick<
    ActiveBotConversation,
    "currentBot" | "peerBot" | "peerName" | "direction" | "pendingTaskBrief"
  >,
): BotDialogueState {
  const isIncoming = conversation.direction === "incoming";
  const initiator = isIncoming
    ? makeSpeaker(conversation.peerBot, conversation.peerName)
    : makeSpeaker(conversation.currentBot, conversation.currentBot.agent.name);
  const responder = isIncoming
    ? makeSpeaker(conversation.currentBot, conversation.currentBot.agent.name)
    : makeSpeaker(conversation.peerBot, conversation.peerName);
  const brief = conversation.pendingTaskBrief;
  if (!brief) {
    return {
      initiator,
      responder,
      messages: [],
      isResponderWorking: false,
      endedWithoutReply: null,
      closureStatus: null,
      pendingFooter: { statusLabel: null, blockedReason: null },
    };
  }
  const title = brief.title.trim();
  const description = brief.description ? stripInternalTags(brief.description.trim()) : "";
  const text =
    title && description
      ? description.startsWith(title)
        ? description
        : `**${title}**\n\n${description}`
      : description || title;
  const parsedMs = brief.updatedAt ? Date.parse(brief.updatedAt) : Number.NaN;
  const timestampMs = Number.isFinite(parsedMs) ? parsedMs : null;
  return {
    initiator,
    responder,
    messages: text
      ? [
          {
            id: `pending-task:${brief.taskId ?? title}`,
            role: "initiator",
            speaker: initiator,
            text,
            timestampMs,
            streaming: false,
          },
        ]
      : [],
    isResponderWorking: false,
    endedWithoutReply: null,
    closureStatus: null,
    pendingFooter: {
      statusLabel: brief.statusLabel.trim() || null,
      blockedReason: brief.blockedReason?.trim() || null,
    },
  };
}

export interface BuildBotDialogueOptions {
  readonly mentionOriginByMessageId?: ReadonlyMap<string, ThreadId> | undefined;
  readonly allowedOriginThreadIds?: ReadonlyArray<ThreadId> | null | undefined;
}

/**
 * Projects a Bot collaboration thread into a left-right two-person chat record (stripped initiator
 * brief + final responder answers + compact expandable "what was done" work-step traces).
 */
export function buildBotDialogueState(
  projection: OrchestrationV2ThreadProjection,
  conversation: Pick<
    ActiveBotConversation,
    "currentBot" | "peerBot" | "peerName" | "direction" | "allowedOriginThreadIds"
  >,
  options?: BuildBotDialogueOptions,
  gt: ReturnType<typeof useGT> = gtFallback,
): BotDialogueState {
  const isIncoming = conversation.direction === "incoming";
  const initiator = isIncoming
    ? makeSpeaker(conversation.peerBot, conversation.peerName)
    : makeSpeaker(conversation.currentBot, conversation.currentBot.agent.name);
  const responder = isIncoming
    ? makeSpeaker(conversation.currentBot, conversation.currentBot.agent.name)
    : makeSpeaker(conversation.peerBot, conversation.peerName);

  const messageById = new Map<string, (typeof projection.messages)[number]>(
    projection.messages.map((msg) => [msg.id, msg]),
  );
  const messageTextById = new Map<string, string>();
  for (const msg of projection.messages) {
    if (msg.text) messageTextById.set(msg.id, msg.text);
  }
  const rawItems =
    projection.visibleTurnItems.length > 0
      ? projection.visibleTurnItems.map((row) => row.item)
      : projection.turnItems;

  const initiatorThreadId = initiator.bot?.threadId ?? null;
  const allowedOrigins = new Set<ThreadId>();
  if (initiatorThreadId !== null) {
    allowedOrigins.add(initiatorThreadId);
  }
  for (const originId of conversation.allowedOriginThreadIds ?? []) {
    allowedOrigins.add(originId);
  }
  for (const originId of options?.allowedOriginThreadIds ?? []) {
    allowedOrigins.add(originId);
  }
  const isPermanentBotChat =
    projection.thread !== undefined &&
    (projection.thread.id === conversation.currentBot.threadId ||
      projection.thread.id === conversation.peerBot?.threadId);
  const mentionOrigins = options?.mentionOriginByMessageId;
  const resolveUserMessageOrigin = (
    messageId: string | undefined,
    itemSenderThreadId?: ThreadId,
  ): ThreadId | null => {
    const msg = messageId !== undefined ? messageById.get(messageId) : undefined;
    const senderThreadId = itemSenderThreadId ?? msg?.senderThreadId;
    if (senderThreadId !== undefined) return senderThreadId;
    if (messageId !== undefined && mentionOrigins !== undefined) {
      return mentionOrigins.get(messageId) ?? null;
    }
    return null;
  };

  const runById = new Map(projection.runs.map((run) => [run.id, run]));
  const continuationParentOf = (
    run: OrchestrationV2ThreadProjection["runs"][number],
  ): OrchestrationV2ThreadProjection["runs"][number] | null => {
    const parentId =
      run.restartContinuationOfRunId ??
      run.usageLimitContinuationOfRunId ??
      run.manualContinuationOfRunId;
    return parentId !== undefined ? (runById.get(parentId) ?? null) : null;
  };
  const rootRunOf = (
    run: OrchestrationV2ThreadProjection["runs"][number],
  ): OrchestrationV2ThreadProjection["runs"][number] => {
    const visited = new Set<string>();
    let current = run;
    while (!visited.has(current.id)) {
      visited.add(current.id);
      const parent = continuationParentOf(current);
      if (parent === null) break;
      current = parent;
    }
    return current;
  };

  // On a permanent Bot main chat, whitelist only turns whose origin is in `allowedOrigins`
  // (`initiatorThreadId` plus any whitelisted peer task-run threads). Human direct chats
  // (`origin === null`) and other Bots' turns are excluded with their runs.
  const excludedRunIds = new Set<RunId>();
  if (isPermanentBotChat && allowedOrigins.size > 0) {
    const directOriginByRunId = new Map<RunId, ThreadId | null>();
    for (const msg of projection.messages) {
      if (msg.role !== "user" || msg.runId === null) continue;
      const origin = resolveUserMessageOrigin(msg.id, msg.senderThreadId);
      const run = runById.get(msg.runId);
      if (
        run?.userMessageId === msg.id ||
        !directOriginByRunId.has(msg.runId) ||
        directOriginByRunId.get(msg.runId) === null
      ) {
        if (origin !== null || !directOriginByRunId.has(msg.runId)) {
          directOriginByRunId.set(msg.runId, origin);
        }
      }
    }
    for (const item of rawItems) {
      if (item.type !== "user_message" || item.runId === null) continue;
      const origin = resolveUserMessageOrigin(item.messageId, item.senderThreadId);
      if (
        !directOriginByRunId.has(item.runId) ||
        (directOriginByRunId.get(item.runId) === null && origin !== null)
      ) {
        directOriginByRunId.set(item.runId, origin);
      }
    }
    for (const run of projection.runs) {
      const root = rootRunOf(run);
      const fromRootUserMsg = root.userMessageId
        ? resolveUserMessageOrigin(root.userMessageId)
        : null;
      const origin = fromRootUserMsg ?? directOriginByRunId.get(root.id) ?? null;
      if (origin === null || !allowedOrigins.has(origin)) {
        excludedRunIds.add(run.id);
      }
    }
    for (const [runId, origin] of directOriginByRunId) {
      if (!runById.has(runId) && (origin === null || !allowedOrigins.has(origin))) {
        excludedRunIds.add(runId);
      }
    }
  }

  const orderedRuns = [...projection.runs]
    .filter((run) => !excludedRunIds.has(run.id))
    .toSorted((a, b) => a.ordinal - b.ordinal);
  const latestRun = orderedRuns.at(-1) ?? null;
  const isThreadRunning = latestRun !== null && isActiveRunStatus(latestRun.status);

  const sortedRawItems = [...rawItems].toSorted((a, b) => a.ordinal - b.ordinal);
  const orderedItems: OrchestrationV2TurnItem[] = [];
  let nullRunTurnAllowed = false;
  for (const item of sortedRawItems) {
    if (item.runId !== null && excludedRunIds.has(item.runId)) continue;
    if (isPermanentBotChat && allowedOrigins.size > 0) {
      if (item.type === "user_message") {
        const itemRun = item.runId !== null ? (runById.get(item.runId) ?? null) : null;
        const isAllowedContinuation =
          itemRun !== null &&
          continuationParentOf(itemRun) !== null &&
          !excludedRunIds.has(itemRun.id);
        const origin = resolveUserMessageOrigin(item.messageId, item.senderThreadId);
        if (!isAllowedContinuation && (origin === null || !allowedOrigins.has(origin))) {
          if (item.runId === null) nullRunTurnAllowed = false;
          continue;
        }
        if (item.runId === null) nullRunTurnAllowed = true;
      } else if (item.runId === null && !nullRunTurnAllowed) {
        continue;
      }
    }
    orderedItems.push(item);
  }

  interface PendingBotReply {
    readonly id: string;
    readonly messageId?: string | undefined;
    readonly text: string;
    readonly timestampMs: number | null;
    readonly runId: OrchestrationV2TurnItem["runId"];
    readonly streaming: boolean;
    readonly fromTaskRelease: boolean;
  }

  const messages: BotDialogueMessage[] = [];
  const turnState: {
    pendingReply: PendingBotReply | null;
    releasedByTaskUpdate: boolean;
    blockedByTaskUpdate: boolean;
    steps: BotSubagentActivityStep[];
    startedMs: number | null;
    endedMs: number | null;
  } = {
    pendingReply: null,
    releasedByTaskUpdate: false,
    blockedByTaskUpdate: false,
    steps: [],
    startedMs: null,
    endedMs: null,
  };

  const trackWorkTimestamps = (item: OrchestrationV2TurnItem) => {
    const start = itemStartMs(item);
    const end = itemTimestampMs(item);
    if (start !== null && (turnState.startedMs === null || start < turnState.startedMs)) {
      turnState.startedMs = start;
    }
    if (end !== null && (turnState.endedMs === null || end > turnState.endedMs)) {
      turnState.endedMs = end;
    }
  };

  const flushPendingReply = () => {
    if (turnState.pendingReply === null) return;
    const endMs = turnState.pendingReply.timestampMs ?? turnState.endedMs;
    const activity = buildActivitySummary(turnState.steps, turnState.startedMs, endMs);
    messages.push({
      id: turnState.pendingReply.id,
      ...(turnState.pendingReply.messageId !== undefined
        ? { messageId: turnState.pendingReply.messageId }
        : {}),
      role: "responder",
      speaker: responder,
      text: turnState.pendingReply.text,
      timestampMs: turnState.pendingReply.timestampMs,
      streaming: false,
      ...(activity !== undefined ? { activity } : {}),
    });
    turnState.pendingReply = null;
    turnState.steps = [];
    turnState.startedMs = null;
    turnState.endedMs = null;
  };

  for (const item of orderedItems) {
    if (item.type === "user_message") {
      flushPendingReply();
      turnState.releasedByTaskUpdate = false;
      turnState.blockedByTaskUpdate = false;
      turnState.steps = [];
      turnState.startedMs = itemStartMs(item);
      turnState.endedMs = null;
      const rawText = item.text || messageTextById.get(item.messageId) || "";
      const cleaned = cleanInitiatorMessageText(rawText, item.messageId);
      if (cleaned !== null) {
        messages.push({
          id: item.id,
          messageId: item.messageId,
          role: "initiator",
          speaker: initiator,
          text: cleaned,
          timestampMs: itemTimestampMs(item),
          streaming: false,
        });
      }
      continue;
    }

    if (item.type === "dynamic_tool") {
      const release = extractTaskUpdateRelease(item);
      if (release !== null) {
        trackWorkTimestamps(item);
        turnState.releasedByTaskUpdate = true;
        turnState.blockedByTaskUpdate = release.blocked;
        if (release.output !== null) {
          turnState.pendingReply = {
            id: item.id,
            text: release.output,
            timestampMs: itemTimestampMs(item),
            runId: item.runId,
            streaming: false,
            fromTaskRelease: true,
          };
        } else if (turnState.pendingReply !== null) {
          turnState.pendingReply = { ...turnState.pendingReply, fromTaskRelease: true };
        }
        continue;
      }
      const step = summarizeTurnItem(item, gt);
      if (step !== null) {
        trackWorkTimestamps(item);
        turnState.steps.push(step);
      }
      continue;
    }

    if (item.type === "assistant_message") {
      // Do not let a truncated post-release narration overwrite an already-delivered task_update report.
      if (
        turnState.releasedByTaskUpdate &&
        turnState.pendingReply !== null &&
        turnState.pendingReply.fromTaskRelease &&
        turnState.pendingReply.runId === item.runId
      ) {
        continue;
      }
      const rawText = item.text || messageTextById.get(item.messageId) || "";
      const cleaned = cleanResponderMessageText(rawText);
      if (cleaned !== null) {
        turnState.pendingReply = {
          id: item.id,
          messageId: item.messageId,
          text: cleaned,
          timestampMs: itemTimestampMs(item),
          runId: item.runId,
          streaming: item.streaming,
          fromTaskRelease: false,
        };
      }
      continue;
    }

    // Collect every visible work step (commands, file changes, searches, subagents, reasoning)
    // so users can inspect "who did what" on each responder turn.
    const step = summarizeTurnItem(item, gt);
    if (step !== null) {
      trackWorkTimestamps(item);
      turnState.steps.push(step);
    }
  }

  let isResponderWorking = false;
  let liveActivity: BotDialogueActivitySummary | undefined;
  if (turnState.pendingReply !== null) {
    const replyRun =
      turnState.pendingReply.runId !== null ? runById.get(turnState.pendingReply.runId) : null;
    const replyRunActive =
      !turnState.pendingReply.fromTaskRelease &&
      (replyRun !== undefined && replyRun !== null
        ? isActiveRunStatus(replyRun.status)
        : isThreadRunning);
    if (!replyRunActive) {
      flushPendingReply();
    } else if (turnState.pendingReply.streaming) {
      const activity = buildActivitySummary(
        turnState.steps,
        turnState.startedMs,
        turnState.pendingReply.timestampMs ?? turnState.endedMs,
      );
      messages.push({
        id: turnState.pendingReply.id,
        ...(turnState.pendingReply.messageId !== undefined
          ? { messageId: turnState.pendingReply.messageId }
          : {}),
        role: "responder",
        speaker: responder,
        text: turnState.pendingReply.text,
        timestampMs: turnState.pendingReply.timestampMs,
        streaming: true,
        ...(activity !== undefined ? { activity } : {}),
      });
    } else {
      // Mid-run between tools after an interim status note: keep the chat clean with a live work indicator.
      isResponderWorking = true;
      liveActivity = buildActivitySummary(turnState.steps, turnState.startedMs, null);
    }
  } else if (isThreadRunning && !turnState.releasedByTaskUpdate) {
    isResponderWorking = true;
    liveActivity = buildActivitySummary(turnState.steps, turnState.startedMs, null);
  }

  const endedWithoutReply: BotDialogueState["endedWithoutReply"] =
    !isResponderWorking &&
    !turnState.releasedByTaskUpdate &&
    messages.at(-1)?.role === "initiator" &&
    latestRun !== null &&
    (latestRun.status === "failed" ||
      latestRun.status === "interrupted" ||
      latestRun.status === "cancelled")
      ? latestRun.status
      : null;

  const closureStatus: BotDialogueClosureStatus = isResponderWorking
    ? null
    : turnState.blockedByTaskUpdate
      ? "blocked"
      : endedWithoutReply !== null
        ? endedWithoutReply === "failed"
          ? "blocked"
          : "cancelled"
        : messages.at(-1)?.role === "responder"
          ? !turnState.releasedByTaskUpdate && latestRun?.status === "failed"
            ? "blocked"
            : !turnState.releasedByTaskUpdate &&
                (latestRun?.status === "cancelled" || latestRun?.status === "interrupted")
              ? "cancelled"
              : "replied"
          : turnState.releasedByTaskUpdate
            ? "replied"
            : null;

  const latestVisibleRunCompletedAt =
    !isThreadRunning && latestRun !== null ? runTimestampIso(latestRun.completedAt) : null;

  return {
    initiator,
    responder,
    messages,
    isResponderWorking,
    ...(liveActivity !== undefined ? { liveActivity } : {}),
    endedWithoutReply,
    closureStatus,
    latestVisibleRunCompletedAt,
  };
}

const TIMESTAMP_DIVIDER_GAP_MS = 10 * 60 * 1000;

export function shouldShowTimestampDivider(
  previousMs: number | null,
  currentMs: number | null,
): boolean {
  if (currentMs === null) return false;
  if (previousMs === null) return true;
  if (Math.abs(currentMs - previousMs) >= TIMESTAMP_DIVIDER_GAP_MS) return true;
  const prev = new Date(previousMs);
  const curr = new Date(currentMs);
  return (
    prev.getFullYear() !== curr.getFullYear() ||
    prev.getMonth() !== curr.getMonth() ||
    prev.getDate() !== curr.getDate()
  );
}

/**
 * Formats a centered WeChat/Grok-style chat timestamp divider (e.g. `12月6日周日 04:49`).
 */
export function formatDialogueTimestamp(timestampMs: number, locale: string): string {
  const date = new Date(timestampMs);
  const isZh = locale.toLowerCase().startsWith("zh");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (isZh) {
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
    return `${date.getMonth() + 1}月${date.getDate()}日${weekdays[date.getDay()]} ${hh}:${mm}`;
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  } catch {
    return `${date.toLocaleDateString()} ${hh}:${mm}`;
  }
}
