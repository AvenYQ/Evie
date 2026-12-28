import type {
  Bot,
  BotMemory,
  BotRoomMemberView,
  BotRoomMessage,
  BotRoomWork,
} from "@t3tools/tasks-contracts/v1";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

const ROOM_SINCE_OWNER_MAX = 24;
const ROOM_SINCE_OWNER_WIDTH = 160;

export const PASS_TOKEN = "(no output)";

export type BotRoomDispatchScope = "lead" | "self_only" | "none";

export interface ParsedDispatchSpec {
  readonly kind: "write" | "research";
  readonly title: string;
  readonly brief: string;
  readonly to?: string | undefined;
  readonly followUpOf?: string | undefined;
}

export interface ParsedBotRoomReply {
  readonly passed: boolean;
  readonly visibleText: string;
  readonly dispatches: ReadonlyArray<ParsedDispatchSpec>;
  readonly parseError: string | null;
  readonly rawMalformedBlock: string | null;
}

const RawDispatchItemSchema = Schema.Struct({
  to: Schema.optional(Schema.NullOr(Schema.String)),
  targetBotSlug: Schema.optional(Schema.NullOr(Schema.String)),
  kind: Schema.optional(Schema.Literals(["write", "research"])),
  title: Schema.String,
  brief: Schema.optional(Schema.String),
  task: Schema.optional(Schema.String),
  followUpOf: Schema.optional(Schema.NullOr(Schema.String)),
});

const decodeRawDispatchList = Schema.decodeUnknownExit(Schema.Array(RawDispatchItemSchema));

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
  worksById?: ReadonlyMap<string, BotRoomWork>,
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
    } else if (msg.kind === "work") {
      const work = msg.workId ? worksById?.get(msg.workId) : undefined;
      if (work) {
        const tail = work.summary
          ? ` | Summary: ${work.summary}`
          : work.errorText
            ? ` | Error: ${work.errorText}`
            : "";
        lines.push(
          `[Work ${work.id} (${work.status}) -> ${work.targetBotName}: ${work.title}${tail}]`,
        );
      } else {
        lines.push(`[Work]: ${msg.text}`);
      }
    } else if (msg.kind === "proposal" && msg.proposal) {
      lines.push(
        `[Action (${msg.proposal.kind}/${msg.proposal.status}) for ${msg.proposal.targetBotName}]: ${msg.proposal.title}`,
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
 * Numbers every visible bot reply posted after the owner's latest message so a
 * repeated task never confuses earlier rounds with this round.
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
 * Enforces concise human-like dialogue in the transcript and Gentle Star dispatch authority.
 */
export function buildBotRoomSystemPrompt(input: {
  readonly roomTitle: string;
  readonly roomDescription: string;
  readonly bot: Bot;
  readonly botSlug: string;
  readonly members: ReadonlyArray<BotRoomMemberView>;
  readonly memories: ReadonlyArray<BotMemory>;
  readonly contextDigest: string;
  readonly dispatchScope: BotRoomDispatchScope;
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

  const dispatchRules =
    input.dispatchScope === "lead"
      ? [
          "Lead coordination & dispatch:",
          "- You are the Room Lead. Decide who should do hands-on work, keep your visible reply short and human (2 to 4 natural sentences), and put all detailed paths, checklists, and acceptance criteria inside the hidden `brief` field so the chat stays clean.",
          "- Body `@Name` mentions are display-only and NEVER wake or assign teammates. To actually start hands-on work (for one or more teammates in parallel, or for yourself to run a final verification), append ONE fenced `evie_dispatch` JSON array at the very end of your reply:",
          "```evie_dispatch",
          '[{"to":"Teammate name or slug","kind":"write","title":"Short human task title","brief":"Self-contained instructions, file paths, and acceptance criteria (the worker cannot see chat history)","followUpOf":"optional prior workId when reworking"}]',
          "```",
          '- Use `"kind":"research"` for read-only inspection and `"kind":"write"` for file/code modifications. Multiple items in the array run in parallel across different teammates and wake you ONCE when the whole batch finishes.',
          "- Never emit `evie_dispatch` when you are simply answering a question, asking the owner for a decision, or wrapping up finished work.",
          "- Never instruct workers to call `task_create`, `bot_assign`, or `t3_thread_send` to bypass this room.",
        ]
      : input.dispatchScope === "self_only"
        ? [
            "Direct request handling:",
            `- The owner addressed you directly. Keep your visible reply short and human (2 to 4 natural sentences).`,
            `- If the owner's request requires concrete hands-on file/code/research execution by YOU, append ONE fenced \`evie_dispatch\` JSON array targeting ONLY yourself (\`"to":"${input.bot.agent.name}"\`):`,
            "```evie_dispatch",
            `[{"to":"${input.bot.agent.name}","kind":"write","title":"Short human task title","brief":"Self-contained instructions and paths"}]`,
            "```",
            "- You may ONLY dispatch work to yourself; never assign work to another teammate (mention the Lead if another teammate is needed).",
          ]
        : [
            "Member role:",
            "- Share your concise perspective in 2 to 4 natural sentences, or reply exactly (no output) if you have nothing new to add.",
            "- Do NOT emit any dispatch/proposal block or assign tasks. If hands-on follow-up is needed, state briefly what you recommend so the Lead can coordinate it.",
          ];

  return [
    `<bot_room title="${input.roomTitle.replace(/"/g, "'")}">`,
    `You are ${input.bot.agent.name} (@${input.botSlug}), speaking in the group chat "${input.roomTitle}".`,
    input.roomDescription.trim() ? `Room topic: ${input.roomDescription.trim()}` : "",
    "Teammates here:",
    roster,
    "",
    "Group chat style rules:",
    "- Talk like a real human colleague in a work chat: concise, direct, natural (usually 2 to 4 sentences, max 6 short lines). Reply in the user's language.",
    "- Keep the chat clean: never dump walls of checklists, raw absolute paths, CLI flags, or internal system jargon (`evie_dispatch`, `work_card`, `proposal`, `relay`, `task_create`) in your visible message.",
    `- Reply with exactly "${PASS_TOKEN}" when you have nothing new to add or when the request is already covered.`,
    "- Body `@Name` mentions are display-only; they never wake another teammate.",
    "",
    ...dispatchRules,
    input.wakeNote ? `\nWhy you were woken: ${input.wakeNote}` : "",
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

export function buildDispatchRepairPrompt(input: {
  readonly rawMalformedBlock: string;
  readonly parseError: string;
  readonly allowedTargets: ReadonlyArray<string>;
}): string {
  return [
    "Your previous `evie_dispatch` block failed strict JSON schema validation.",
    `Validation error: ${input.parseError}`,
    `Allowed target names: ${input.allowedTargets.join(", ")}`,
    "Malformed block:",
    input.rawMalformedBlock,
    "",
    "Return ONLY one valid fenced `evie_dispatch` JSON array matching this exact schema (no extra prose):",
    "```evie_dispatch",
    '[{"to":"Target name","kind":"write","title":"Short task title","brief":"Self-contained task brief","followUpOf":null}]',
    "```",
  ].join("\n");
}

const DISPATCH_FENCE_RE = /```(?:evie_dispatch|evie_proposal)\s*\n([\s\S]*?)```/gi;

/**
 * Strictly parses `evie_dispatch` (and legacy `evie_proposal`) fenced blocks via Effect Schema.
 * Never swallows malformed dispatch JSON: returns `parseError` + `rawMalformedBlock` for repair retry.
 */
export function parseBotRoomReply(raw: string): ParsedBotRoomReply {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === PASS_TOKEN) {
    return {
      passed: true,
      visibleText: "",
      dispatches: [],
      parseError: null,
      rawMalformedBlock: null,
    };
  }

  const dispatches: ParsedDispatchSpec[] = [];
  const errors: string[] = [];
  let firstMalformed: string | null = null;

  const stripped = trimmed
    .replace(DISPATCH_FENCE_RE, (full, body: string) => {
      const candidateJson = body.trim();
      let parsedUnknown: unknown;
      try {
        parsedUnknown = JSON.parse(candidateJson);
      } catch (err) {
        errors.push(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
        if (firstMalformed === null) firstMalformed = full;
        return "";
      }

      const normalizedList = Array.isArray(parsedUnknown) ? parsedUnknown : [parsedUnknown];
      const decoded = decodeRawDispatchList(normalizedList);
      if (Exit.isFailure(decoded)) {
        errors.push(`Invalid dispatch schema: ${String(decoded.cause)}`);
        if (firstMalformed === null) firstMalformed = full;
        return "";
      }

      for (const item of decoded.value) {
        const title = item.title.trim();
        const brief = (item.brief ?? item.task ?? "").trim();
        if (!title || !brief) {
          errors.push("Each dispatch requires non-empty `title` and `brief`.");
          if (firstMalformed === null) firstMalformed = full;
          continue;
        }
        const toRaw = (item.to ?? item.targetBotSlug ?? "").trim();
        const followUpRaw = (item.followUpOf ?? "").trim();
        dispatches.push({
          kind: item.kind === "research" ? "research" : "write",
          title,
          brief,
          ...(toRaw ? { to: toRaw } : {}),
          ...(followUpRaw ? { followUpOf: followUpRaw } : {}),
        });
      }
      return "";
    })
    .trim();

  const parseError = errors.length > 0 ? errors.join("; ") : null;

  if (!stripped && dispatches.length === 0 && parseError === null) {
    return {
      passed: true,
      visibleText: "",
      dispatches: [],
      parseError: null,
      rawMalformedBlock: null,
    };
  }
  if (stripped.toLowerCase() === PASS_TOKEN && dispatches.length === 0 && parseError === null) {
    return {
      passed: true,
      visibleText: "",
      dispatches: [],
      parseError: null,
      rawMalformedBlock: null,
    };
  }

  return {
    passed: false,
    visibleText: stripped,
    dispatches,
    parseError,
    rawMalformedBlock: firstMalformed,
  };
}
