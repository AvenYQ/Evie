import type {
  Bot,
  BotMemory,
  BotRoomMemberView,
  BotRoomMessage,
} from "@t3tools/tasks-contracts/v1";

const ROOM_SINCE_OWNER_MAX = 24;
const ROOM_SINCE_OWNER_WIDTH = 200;

export const PASS_TOKEN = "(no output)";
export const ROOM_TURN_THREAD_PREFIX = "room-turn-";

export function isRoomTurnThreadId(threadId: string): boolean {
  return threadId.startsWith(ROOM_TURN_THREAD_PREFIX);
}

export interface CleanedBotRoomReply {
  readonly passed: boolean;
  readonly visibleText: string;
}

const LEGACY_PROTOCOL_FENCE_RE =
  /(?:~~~|```)(?:evie_dispatch|evie_proposal|task_agent_result)\s*\n[\s\S]*?(?:~~~|```)/gi;
const UNCLOSED_PROTOCOL_FENCE_RE =
  /(?:~~~|```)(?:evie_dispatch|evie_proposal|task_agent_result)[\s\S]*$/im;
const INTERNAL_TAG_RE =
  /<(?:evie_bot|bot_mention|thread_context|context)\b[^>]*>[\s\S]*?<\/(?:evie_bot|bot_mention|thread_context|context)>/gi;

/**
 * Strips any legacy internal fences or wrapper tags while preserving 100% of
 * natural Markdown structure (headings, lists, code blocks, tables, file links).
 */
export function stripLegacyRoomProtocolArtifacts(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(LEGACY_PROTOCOL_FENCE_RE, "")
    .replace(UNCLOSED_PROTOCOL_FENCE_RE, "")
    .replace(INTERNAL_TAG_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function cleanBotRoomReply(raw: string): CleanedBotRoomReply {
  const cleaned = stripLegacyRoomProtocolArtifacts(raw);
  if (!cleaned || cleaned.toLowerCase() === PASS_TOKEN) {
    return { passed: true, visibleText: "" };
  }
  return { passed: false, visibleText: cleaned };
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
 * Projects shared room dialogue from one Bot's first-person view.
 * Only pure conversation items (`human`, `bot`, `decision`, `system`) enter the prompt;
 * legacy ticket/card artifacts are ignored so historical noise never leaks forward.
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
      const imageNames = (msg.attachments ?? [])
        .filter((attachment) => attachment.type === "image")
        .map((attachment) => attachment.name.trim())
        .filter(Boolean);
      const fileNames = (msg.attachments ?? [])
        .filter((attachment) => attachment.type === "file")
        .map((attachment) => attachment.name.trim())
        .filter(Boolean);
      const attachmentNotes: string[] = [];
      if (imageNames.length > 0) {
        attachmentNotes.push(`[Attached images: ${imageNames.join(", ")}]`);
      }
      if (fileNames.length > 0) {
        attachmentNotes.push(`[Attached files: ${fileNames.join(", ")}]`);
      }
      const body = [msg.text.trim(), ...attachmentNotes].filter(Boolean).join("\n");
      lines.push(`[${ownerName} (User)]: ${body}`);
    } else if (msg.kind === "decision") {
      lines.push(`[Pinned Decision]: ${msg.text}`);
    } else if (msg.kind === "system") {
      lines.push(`[Room]: ${msg.text}`);
    } else if (msg.kind === "bot") {
      const cleanText = stripLegacyRoomProtocolArtifacts(msg.text);
      if (!cleanText) continue;
      if (msg.authorBotId === selfBotId) {
        lines.push(`[${msg.authorName} (you)]: ${cleanText}`);
      } else {
        const slugPart = msg.authorSlug ? ` (@${msg.authorSlug})` : "";
        lines.push(`[${msg.authorName}${slugPart}]: ${cleanText}`);
      }
    }
  }
  return lines.join("\n\n");
}

/**
 * Numbers every visible bot reply posted after the owner's latest message so a
 * multi-hop relay never confuses earlier rounds with the current round.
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
    const compact = stripLegacyRoomProtocolArtifacts(msg.text).replace(/\s+/gu, " ").trim();
    if (!compact) continue;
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
    "Messages posted in this round since the owner's latest message:",
    ...(shown.length === 0 ? ["- none yet (you are the first responder)"] : shown),
    "Do not repeat or restate conclusions a teammate already delivered above.",
  ].join("\n");
}

export interface BuildBotRoomSystemPromptInput {
  readonly roomTitle: string;
  readonly roomDescription: string;
  readonly bot: Bot;
  readonly botSlug: string;
  readonly isLead: boolean;
  readonly allowHandoff: boolean;
  readonly members: ReadonlyArray<BotRoomMemberView>;
  readonly memories: ReadonlyArray<BotMemory>;
  readonly contextDigest: string;
  readonly workspaceNote?: string | undefined;
}

/**
 * Standing system prompt for a real, tool-equipped Bot speaking directly inside a Bot Room.
 */
export function buildBotRoomSystemPrompt(input: BuildBotRoomSystemPromptInput): string {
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

  const handoffRules = input.allowHandoff
    ? [
        "Teammate handoff (`@Name`):",
        "- Writing `@TeammateName` in your reply ACTUALLY wakes that teammate right after your turn to take the next step.",
        "- Single owner per stage: use `@TeammateName` ONLY when you genuinely need that teammate to act next (for example, handing a task to a specialist, passing a newly saved file to a reviewer, or sending concrete review fixes back to the author).",
        "- When the work is complete and ready for the human owner, DO NOT write `@TeammateName`; refer to teammates by plain name without `@` so you do not trigger redundant follow-up turns.",
      ]
    : [
        "Roundtable turn:",
        "- Every targeted teammate is already queued to speak in this round; share your own direct findings or output `(no output)` if already covered.",
      ];

  const roleGuidance = input.isLead
    ? "Your role: Room Lead. If you can answer or execute the request directly with your tools, do it now and deliver the result. If a specialist teammate in the room is better suited for a stage (such as authoring or strict review), state the concrete plan briefly and `@mention` that one specialist to execute it."
    : "Your role: Specialist member. Execute your craft directly using your tools right now, then report your concrete result or review findings plainly.";

  return [
    `<bot_room title="${input.roomTitle.replace(/"/g, "'")}">`,
    `You are ${input.bot.agent.name} (@${input.botSlug}), collaborating with the human owner and your teammates in the group chat "${input.roomTitle}".`,
    input.roomDescription.trim() ? `Room goal: ${input.roomDescription.trim()}` : "",
    roleGuidance,
    input.workspaceNote?.trim() ? `\nWorkspace:\n${input.workspaceNote.trim()}` : "",
    "\nTeammates in this room:",
    roster,
    "",
    "Core group chat rules:",
    "1. Do the work NOW, then reply ONCE: You have real file, search, and command tools in this turn. When asked to inspect, review, edit, or verify something, actually run your tools and complete the work right now; NEVER post a hollow '收到，我马上去查' placeholder without doing the work.",
    "2. Speak plain, direct human language: Put your clear conclusion first, followed by clean, well-structured Markdown findings or changes. Link created, modified, or reviewed files as clickable Markdown links `[filename](/absolute/path/to/file)` so the owner can open them with one click.",
    "3. Zero system/ticket jargon: Never emit `evie_dispatch`, `evie_proposal`, `task_agent_result`, task IDs/UUIDs, `To Verify`, or internal tool protocol talk. Never try to spawn background tickets outside this chat.",
    `4. Stay quiet when covered: If a teammate already answered or delivered the final result and you have nothing genuinely new or corrective to add, output exactly "${PASS_TOKEN}". Never post a duplicate delivery confirmation.`,
    "",
    ...handoffRules,
    input.bot.agent.config.instructions
      ? `\n<bot_instructions>\n${input.bot.agent.config.instructions}\n</bot_instructions>`
      : "",
    memoryBlock ? `\n${memoryBlock}` : "",
    input.contextDigest ? `\n<room_context>\n${input.contextDigest}\n</room_context>` : "",
    "</bot_room>",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildBotRoomTurnPrompt(input: {
  readonly systemPrompt: string;
  readonly historyText: string;
  readonly sinceOwnerText: string;
  readonly botName: string;
  readonly botSlug: string;
}): string {
  return [
    input.systemPrompt,
    "",
    "<room_conversation>",
    input.historyText || "(conversation just started)",
    "</room_conversation>",
    input.sinceOwnerText ? `\n${input.sinceOwnerText}` : "",
    `\nRespond now as ${input.botName} (@${input.botSlug}) directly to the group chat (execute any needed file/command tools first, then write your natural human reply), or output exactly ${PASS_TOKEN} to stay silent.`,
  ]
    .filter(Boolean)
    .join("\n");
}
