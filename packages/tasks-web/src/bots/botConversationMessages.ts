import * as DateTime from "effect/DateTime";
import type { OrchestrationV2ThreadProjection, OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { resolveBotAvatarConfig } from "./avatar/avatarCatalog.ts";
import type { ActiveBotConversation } from "./botConversationStore.ts";

export interface BotDialogueSpeaker {
  readonly bot: Bot | null;
  readonly name: string;
  readonly accentColor: string | null;
}

export interface BotDialogueMessage {
  readonly id: string;
  readonly role: "initiator" | "responder";
  readonly speaker: BotDialogueSpeaker;
  readonly text: string;
  readonly timestampMs: number | null;
  readonly streaming: boolean;
}

export interface BotDialogueState {
  readonly initiator: BotDialogueSpeaker;
  readonly responder: BotDialogueSpeaker;
  readonly messages: ReadonlyArray<BotDialogueMessage>;
  readonly isResponderWorking: boolean;
  readonly endedWithoutReply: "failed" | "interrupted" | "cancelled" | null;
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

function itemTimestampMs(item: OrchestrationV2TurnItem): number | null {
  const candidate = item.completedAt ?? item.startedAt ?? item.updatedAt;
  if (candidate == null) return null;
  if (typeof candidate === "string") {
    const parsed = Date.parse(candidate);
    return Number.isFinite(parsed) ? parsed : null;
  }
  try {
    return DateTime.toEpochMillis(candidate);
  } catch {
    return null;
  }
}

function isActiveRunStatus(status: string | undefined): boolean {
  return status === "running" || status === "queued" || status === "starting";
}

/**
 * Projects a Bot collaboration thread into a two-person chat record (stripped initiator brief +
 * final responder answers only, no tool logs or reasoning).
 */
export function buildBotDialogueState(
  projection: OrchestrationV2ThreadProjection,
  conversation: Pick<ActiveBotConversation, "currentBot" | "peerBot" | "peerName" | "direction">,
): BotDialogueState {
  const isIncoming = conversation.direction === "incoming";
  const initiator = isIncoming
    ? makeSpeaker(conversation.peerBot, conversation.peerName)
    : makeSpeaker(conversation.currentBot, conversation.currentBot.agent.name);
  const responder = isIncoming
    ? makeSpeaker(conversation.currentBot, conversation.currentBot.agent.name)
    : makeSpeaker(conversation.peerBot, conversation.peerName);

  const messageTextById = new Map<string, string>();
  for (const msg of projection.messages) {
    if (msg.text) messageTextById.set(msg.id, msg.text);
  }

  const runById = new Map(projection.runs.map((run) => [run.id, run]));
  const orderedRuns = [...projection.runs].toSorted((a, b) => a.ordinal - b.ordinal);
  const latestRun = orderedRuns.at(-1) ?? null;
  const isThreadRunning = latestRun !== null && isActiveRunStatus(latestRun.status);

  const rawItems =
    projection.visibleTurnItems.length > 0
      ? projection.visibleTurnItems.map((row) => row.item)
      : projection.turnItems;
  const orderedItems = [...rawItems].toSorted((a, b) => a.ordinal - b.ordinal);

  const messages: BotDialogueMessage[] = [];
  let pendingReply: {
    readonly id: string;
    readonly text: string;
    readonly timestampMs: number | null;
    readonly runId: OrchestrationV2TurnItem["runId"];
    readonly streaming: boolean;
  } | null = null;

  const flushPendingReply = () => {
    if (pendingReply === null) return;
    messages.push({
      id: pendingReply.id,
      role: "responder",
      speaker: responder,
      text: pendingReply.text,
      timestampMs: pendingReply.timestampMs,
      streaming: false,
    });
    pendingReply = null;
  };

  for (const item of orderedItems) {
    if (item.type === "user_message") {
      flushPendingReply();
      const rawText = item.text || messageTextById.get(item.messageId) || "";
      const cleaned = cleanInitiatorMessageText(rawText, item.messageId);
      if (cleaned !== null) {
        messages.push({
          id: item.id,
          role: "initiator",
          speaker: initiator,
          text: cleaned,
          timestampMs: itemTimestampMs(item),
          streaming: false,
        });
      }
      continue;
    }

    if (item.type === "assistant_message") {
      const rawText = item.text || messageTextById.get(item.messageId) || "";
      const cleaned = cleanResponderMessageText(rawText);
      if (cleaned !== null) {
        pendingReply = {
          id: item.id,
          text: cleaned,
          timestampMs: itemTimestampMs(item),
          runId: item.runId,
          streaming: item.streaming,
        };
      }
    }
  }

  let isResponderWorking = false;
  if (pendingReply !== null) {
    const replyRun = pendingReply.runId !== null ? runById.get(pendingReply.runId) : null;
    const replyRunActive =
      replyRun !== undefined && replyRun !== null
        ? isActiveRunStatus(replyRun.status)
        : isThreadRunning;
    if (!replyRunActive) {
      flushPendingReply();
    } else if (pendingReply.streaming) {
      messages.push({
        id: pendingReply.id,
        role: "responder",
        speaker: responder,
        text: pendingReply.text,
        timestampMs: pendingReply.timestampMs,
        streaming: true,
      });
    } else {
      // Mid-run between tools after an interim status note: keep the chat clean with a typing indicator.
      isResponderWorking = true;
    }
  } else if (isThreadRunning) {
    isResponderWorking = true;
  }

  const endedWithoutReply: BotDialogueState["endedWithoutReply"] =
    !isResponderWorking &&
    messages.at(-1)?.role === "initiator" &&
    latestRun !== null &&
    (latestRun.status === "failed" ||
      latestRun.status === "interrupted" ||
      latestRun.status === "cancelled")
      ? latestRun.status
      : null;

  return {
    initiator,
    responder,
    messages,
    isResponderWorking,
    endedWithoutReply,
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
