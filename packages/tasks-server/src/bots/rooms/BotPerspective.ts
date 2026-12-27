import type {
  Bot,
  BotMemory,
  BotRoomMemberView,
  BotRoomMessage,
} from "@t3tools/tasks-contracts/v1";

const ROOM_SINCE_OWNER_MAX = 24;
const ROOM_SINCE_OWNER_WIDTH = 160;

export const PASS_TOKEN = "(no output)";

export interface ParsedProposalSpec {
  readonly kind: "write" | "research";
  readonly title: string;
  readonly task: string;
  readonly targetBotSlug?: string | undefined;
}

export interface ParsedBotRoomReply {
  readonly passed: boolean;
  readonly visibleText: string;
  readonly proposals: ReadonlyArray<ParsedProposalSpec>;
}

/**
 * Formats a concise human room title when none is provided:
 * "A & B", "A, B & C", or "A, B & 2 more".
 */
export function buildDefaultRoomTitle(names: ReadonlyArray<string>): string {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  if (clean.length === 0) return "Bot Room";
  if (clean.length === 1) return clean[0]!;
  if (clean.length === 2) return `${clean[0]} & ${clean[1]}`;
  if (clean.length === 3) return `${clean[0]}, ${clean[1]} & ${clean[2]}`;
  return `${clean[0]}, ${clean[1]} & ${clean.length - 2} more`;
}

/**
 * Projects shared room history from one Bot's first-person view so thinking models
 * never mis-continue another bot's assistant turn.
 */
export function projectBotRoomHistory(
  messages: ReadonlyArray<BotRoomMessage>,
  selfBotId: string,
  ownerName = "Owner",
): string {
  const lines: string[] = [];
  for (const msg of messages) {
    if (msg.hiddenReason) continue;
    if (msg.kind === "human") {
      lines.push(`[${ownerName} (User)]: ${msg.text}`);
    } else if (msg.kind === "decision") {
      lines.push(`[Pinned Decision]: ${msg.text}`);
    } else if (msg.kind === "system") {
      lines.push(`[Room]: ${msg.text}`);
    } else if (msg.kind === "proposal" && msg.proposal) {
      lines.push(
        `[Action Proposal (${msg.proposal.kind}/${msg.proposal.status}) for ${msg.proposal.targetBotName}]: ${msg.proposal.title}`,
      );
    } else if (msg.kind === "work_card") {
      lines.push(`[Work Update]: ${msg.text}`);
    } else if (msg.kind === "bot") {
      if (msg.authorBotId === selfBotId) {
        lines.push(`[${msg.authorName} (you)]: ${msg.text}`);
      } else {
        const slugPart = msg.authorSlug ? ` (@${msg.authorSlug})` : "";
        lines.push(`[${msg.authorName}${slugPart}]: ${msg.text}`);
      }
    }
  }
  return lines.join("\n");
}

/**
 * Port of Alma's `roomSinceOwner`: numbers every visible bot reply posted after the
 * owner's latest message so a repeated task never confuses earlier rounds with this round.
 */
export function formatRoomSinceOwner(
  messages: ReadonlyArray<BotRoomMessage>,
  selfBotId: string,
): string {
  let lastHumanIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]!.kind === "human") {
      lastHumanIdx = i;
      break;
    }
  }
  if (lastHumanIdx < 0) return "";

  const posts: string[] = [];
  for (let i = lastHumanIdx + 1; i < messages.length; i += 1) {
    const msg = messages[i]!;
    if (msg.kind !== "bot" || msg.hiddenReason) continue;
    const compact = msg.text.replace(/\s+/gu, " ").trim();
    const chars = Array.from(compact);
    const clipped =
      chars.length > ROOM_SINCE_OWNER_WIDTH
        ? `${chars.slice(0, ROOM_SINCE_OWNER_WIDTH).join("")}…`
        : compact;
    const slugPart = msg.authorSlug ? ` (@${msg.authorSlug})` : "";
    const me = msg.authorBotId === selfBotId ? " (you)" : "";
    posts.push(`${posts.length + 1}. ${msg.authorName}${slugPart}${me}: ${clipped}`);
  }

  const shown =
    posts.length > ROOM_SINCE_OWNER_MAX
      ? [
          `(${posts.length - ROOM_SINCE_OWNER_MAX} earlier posts not shown)`,
          ...posts.slice(posts.length - ROOM_SINCE_OWNER_MAX),
        ]
      : posts;

  return [
    "Posted since the owner's newest message, in order:",
    ...(shown.length === 0 ? ["- nothing yet"] : shown),
    "Only these posts count toward the owner's newest request. Do not restate what a teammate already said.",
  ].join("\n");
}

/**
 * Builds the standing system prompt for one Bot speaking inside a Bot Room.
 */
export function buildBotRoomSystemPrompt(input: {
  readonly roomTitle: string;
  readonly roomDescription: string;
  readonly bot: Bot;
  readonly botSlug: string;
  readonly members: ReadonlyArray<BotRoomMemberView>;
  readonly memories: ReadonlyArray<BotMemory>;
  readonly contextDigest: string;
  readonly phase: "fanout" | "relay" | "wrapup";
  readonly wakeNote?: string | undefined;
}): string {
  const roster = input.members
    .filter((m) => m.enabled)
    .map(
      (m) =>
        `- ${m.name} (@${m.slug})${m.botId === input.bot.agent.id ? " (you)" : ""} [${m.role}]`,
    )
    .join("\n");

  const memoryBlock =
    input.memories.length > 0
      ? [
          "<bot_memories>",
          ...input.memories.map(
            (m) =>
              `- [${m.owner ?? "bot"}${m.scope === "global" ? "/global" : m.scope === "project" ? "/project" : ""}] (${m.id}): ${m.text}`,
          ),
          "</bot_memories>",
        ].join("\n")
      : "";

  const phaseRule =
    input.phase === "fanout"
      ? "This is Round 1 (independent parallel response): share your own concise perspective from your specialty without guessing what teammates will say."
      : input.phase === "wrapup"
        ? "You are the Room Moderator closing this round. Summarize the concrete agreement, open tradeoffs, and next action in at most 4 short bullet points. If nothing needs synthesis, reply exactly (no output)."
        : "This is a follow-up exchange: read the latest posts from teammates. Add new signal, answer a direct @mention, or reply exactly (no output) if you have nothing new to add.";

  return [
    `<bot_room title="${input.roomTitle.replace(/"/g, "'")}">`,
    `You are ${input.bot.agent.name} (@${input.botSlug}), speaking in the multi-bot room "${input.roomTitle}".`,
    input.roomDescription.trim() ? `Room topic: ${input.roomDescription.trim()}` : "",
    "Teammates here:",
    roster,
    "",
    "Group chat rules:",
    "- Write short, direct messages like a real teammate in a group chat. Stay in your specialty and never speak on behalf of another teammate.",
    `- Reply with exactly "${PASS_TOKEN}" when the owner is speaking to a different named teammate, when a peer already covered your point, or when the task is already finished.`,
    "- @mention a teammate (`@slug` or `@name`) ONLY when you need their specific input.",
    "- You have NO tools in this chat turn. If you want to propose concrete repo edits or deep code/doc investigation, append ONE fenced block at the very end:",
    "```evie_proposal",
    '{"kind":"write","title":"Short action title","task":"Concrete instructions for the delegated run","targetBotSlug":"optional teammate name or @slug"}',
    "```",
    'Use `"kind":"research"` for read-only inspection/search and `"kind":"write"` for code/file modifications. Omit `"targetBotSlug"` to run the task yourself, or set `"targetBotSlug"` to a teammate\'s name or slug when delegating work directly to them. Never emit a proposal block unless real follow-up execution is warranted.',
    "",
    phaseRule,
    input.wakeNote ? `Why you were woken: ${input.wakeNote}` : "",
    input.bot.agent.config.instructions
      ? `\n<bot_instructions>\n${input.bot.agent.config.instructions}\n</bot_instructions>`
      : "",
    memoryBlock,
    input.contextDigest ? `\n<room_context>\n${input.contextDigest}\n</room_context>` : "",
    "</bot_room>",
  ]
    .filter(Boolean)
    .join("\n");
}

const PROPOSAL_FENCE_RE = /```evie_proposal\s*\n([\s\S]*?)```/gi;

/**
 * Extracts optional `evie_proposal` fenced blocks from a bot reply and detects `(no output)`.
 */
export function parseBotRoomReply(raw: string): ParsedBotRoomReply {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === PASS_TOKEN) {
    return { passed: true, visibleText: "", proposals: [] };
  }

  const proposals: ParsedProposalSpec[] = [];
  const stripped = trimmed
    .replace(PROPOSAL_FENCE_RE, (_full, body: string) => {
      try {
        const parsed = JSON.parse(body.trim()) as Record<string, unknown>;
        const kind =
          parsed.kind === "research" ? "research" : parsed.kind === "write" ? "write" : null;
        const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
        const task = typeof parsed.task === "string" ? parsed.task.trim() : "";
        const targetBotSlug =
          typeof parsed.targetBotSlug === "string" && parsed.targetBotSlug.trim().length > 0
            ? parsed.targetBotSlug.trim()
            : undefined;
        if (kind && title && task) {
          proposals.push({ kind, title, task, targetBotSlug });
        }
      } catch {
        // Malformed proposal JSON is safely ignored; visible reply remains intact.
      }
      return "";
    })
    .trim();

  if (!stripped && proposals.length === 0) {
    return { passed: true, visibleText: "", proposals: [] };
  }
  if (stripped.toLowerCase() === PASS_TOKEN && proposals.length === 0) {
    return { passed: true, visibleText: "", proposals: [] };
  }

  return {
    passed: false,
    visibleText: stripped,
    proposals,
  };
}
