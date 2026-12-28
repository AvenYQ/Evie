import type { Bot, BotRoomMemberView, TaskAgentId } from "@t3tools/tasks-contracts/v1";

import { resolveBotAvatarConfig } from "../avatar/avatarCatalog.ts";
import { zhEn } from "../../evieLocale.ts";

export interface BotRoomReplyTarget {
  readonly messageId: string;
  readonly botId: TaskAgentId | null;
  readonly authorName: string;
  readonly snippet: string;
}

export interface ActiveAtTrigger {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

export interface BotRoomStarterPrompt {
  readonly id: string;
  readonly icon: "review" | "brainstorm" | "split" | "audit";
  readonly titleZh: string;
  readonly titleEn: string;
  readonly subtitleZh: string;
  readonly subtitleEn: string;
  readonly promptZh: string;
  readonly promptEn: string;
}

export interface BotRoomCreatePreset {
  readonly id: string;
  readonly titleZh: string;
  readonly titleEn: string;
  readonly descZh: string;
  readonly descEn: string;
  readonly moderatorWrapUp: boolean;
}

export const BOT_ROOM_STARTERS: ReadonlyArray<BotRoomStarterPrompt> = [
  {
    id: "parallel-review",
    icon: "review",
    titleZh: "并发盲答评审",
    titleEn: "Parallel critique",
    subtitleZh: "先独立亮观点，避免互相带节奏",
    subtitleEn: "Independent takes before cross-talk",
    promptZh: "请大家先各自从自己的专长出发，独立评审这个方案的核心优势、盲区和最大风险：",
    promptEn:
      "Share your independent take on the strengths, blind spots, and top risks of this plan: ",
  },
  {
    id: "brainstorm",
    icon: "brainstorm",
    titleZh: "方案头脑风暴",
    titleEn: "Brainstorm options",
    subtitleZh: "各出一条落地路径，互相 @ 追问",
    subtitleEn: "Compare concrete approaches & debate",
    promptZh: "围绕当前目标，请每位成员提出一个你认为最优的落地思路，并在必要时 @ 队友补充：",
    promptEn:
      "Propose your best concrete approach for this goal and @mention teammates where tradeoffs overlap: ",
  },
  {
    id: "split-work",
    icon: "split",
    titleZh: "拆解分工接力",
    titleEn: "Split & collaborate",
    subtitleZh: "明确步骤与分工，直接在群里接力完成",
    subtitleEn: "Clarify owners and execute step-by-step in chat",
    promptZh: "帮我把这件事拆成清晰的执行步骤，明确各位的分工，并直接在群里接力推进：",
    promptEn:
      "Break this down into clear steps with owners and collaborate directly in chat to complete it: ",
  },
  {
    id: "cross-check",
    icon: "audit",
    titleZh: "交叉把关挑刺",
    titleEn: "Red-team & verify",
    subtitleZh: "抓遗漏、查边界、核对交付质量",
    subtitleEn: "Catch edge cases and quality gaps",
    promptZh: "请结合群里绑定的上下文，重点帮我挑刺：有没有遗漏前提、逻辑漏洞或体验硬伤？",
    promptEn:
      "Using the room context, red-team this carefully for missing assumptions, edge cases, or rough UX: ",
  },
];

export const BOT_ROOM_CREATE_PRESETS: ReadonlyArray<BotRoomCreatePreset> = [
  {
    id: "review",
    titleZh: "方案评审团",
    titleEn: "Architecture Review",
    descZh: "首轮独立评估设计取舍与风险，再由主持人收敛结论",
    descEn: "Independent design critique followed by a crisp moderator synthesis.",
    moderatorWrapUp: true,
  },
  {
    id: "delivery",
    titleZh: "文档交付组",
    titleEn: "Doc Delivery Squad",
    descZh: "主笔起草、把关核对、体验打磨协同交付高质量文档",
    descEn: "Drafting, fact-checking, and polish across specialized Bots.",
    moderatorWrapUp: true,
  },
  {
    id: "redblue",
    titleZh: "红蓝对抗挑刺",
    titleEn: "Red / Blue Critique",
    descZh: "多视角互挑漏洞与边界条件，快速暴露隐藏问题",
    descEn: "Adversarial stress-testing to surface edge cases early.",
    moderatorWrapUp: false,
  },
  {
    id: "open",
    titleZh: "自由圆桌脑暴",
    titleEn: "Open Roundtable",
    descZh: "自由发散创意、随时 @ 点名追问或打断切换话题",
    descEn: "Free-form ideation with instant @mention directing.",
    moderatorWrapUp: false,
  },
];

export function resolveMemberAccent(botId: string, bot?: Bot | null): string {
  return resolveBotAvatarConfig(botId, bot?.appearance).color;
}

const INVALID_AT_PREFIX_RE = /[A-Za-z0-9._+-]/u;

/**
 * Finds an active `@mention` query right before `cursor` in the composer input.
 * Supports ASCII `@`, full-width `＠`, and CJK without spaces (`请@小企鹅`), while ignoring emails.
 */
export function findActiveAtTrigger(value: string, cursor: number): ActiveAtTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursor, value.length));
  let idx = safeCursor - 1;
  while (idx >= 0) {
    const ch = value[idx]!;
    if (ch === "\n" || ch === "\r" || ch === " " || ch === "\t") {
      return null;
    }
    if (ch === "@" || ch === "＠") {
      const prev = idx > 0 ? value[idx - 1]! : "";
      if (idx > 0 && INVALID_AT_PREFIX_RE.test(prev)) {
        return null;
      }
      const query = value.slice(idx + 1, safeCursor);
      if (query.length > 32) return null;
      return { start: idx, end: safeCursor, query };
    }
    idx -= 1;
  }
  return null;
}

export function insertMentionAtTrigger(
  value: string,
  trigger: Pick<ActiveAtTrigger, "start" | "end">,
  mentionLabel: string,
): { readonly nextValue: string; readonly nextCursor: number } {
  const before = value.slice(0, trigger.start);
  const after = value.slice(trigger.end);
  const insertion = `@${mentionLabel} `;
  const nextValue = `${before}${insertion}${after}`;
  return {
    nextValue,
    nextCursor: before.length + insertion.length,
  };
}

export function appendMentionToDraft(draft: string, mentionLabel: string): string {
  const token = `@${mentionLabel}`;
  if (draft.includes(token)) {
    return draft.endsWith(" ") ? draft : `${draft} `;
  }
  const sep = draft.length > 0 && !/\s$/u.test(draft) ? " " : "";
  return `${draft}${sep}${token} `;
}

export function formatRelativeRoomTime(iso: string, isZh: boolean, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return zhEn(isZh, "刚刚", "Just now");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin}分钟前` : `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return isZh ? `${diffHr}小时前` : `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return zhEn(isZh, "昨天", "Yesterday");
  if (diffDay < 7) return isZh ? `${diffDay}天前` : `${diffDay}d`;
  const date = new Date(ts);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function uniqueShortMemberAlias(
  name: string,
  allMembers: ReadonlyArray<BotRoomMemberView>,
): string | null {
  const extractSuffix = (raw: string): string | null => {
    const trimmed = raw.trim();
    const dotIdx = Math.max(trimmed.lastIndexOf("·"), trimmed.lastIndexOf("・"));
    if (dotIdx <= 0 || dotIdx >= trimmed.length - 1) return null;
    const suffix = trimmed
      .slice(dotIdx + 1)
      .trim()
      .toLowerCase();
    return Array.from(suffix).length >= 2 ? suffix : null;
  };
  const suffix = extractSuffix(name);
  if (!suffix) return null;
  let count = 0;
  for (const member of allMembers) {
    if (extractSuffix(member.name) === suffix) count += 1;
  }
  return count === 1 ? suffix : null;
}

/**
 * Extracts explicit teammate `@mentions` from a Bot message so the transcript can surface
 * clean GrokBot-style handoff pills (`→ @Teammate`).
 */
export function extractHandoffMentions(
  text: string,
  members: ReadonlyArray<BotRoomMemberView>,
  authorBotId: TaskAgentId | null,
): ReadonlyArray<BotRoomMemberView> {
  if (!text) return [];
  const lower = text.toLowerCase();
  const matched: BotRoomMemberView[] = [];
  const seen = new Set<string>();
  for (const member of members) {
    if (member.botId === authorBotId || seen.has(member.botId)) continue;
    const byName = `@${member.name.toLowerCase()}`;
    const byFullWidthName = `＠${member.name.toLowerCase()}`;
    const bySlug = `@${member.slug.toLowerCase()}`;
    const alias = uniqueShortMemberAlias(member.name, members);
    const byAlias = alias ? `@${alias}` : null;
    const byFullWidthAlias = alias ? `＠${alias}` : null;
    if (
      lower.includes(byName) ||
      lower.includes(byFullWidthName) ||
      lower.includes(bySlug) ||
      (byAlias !== null && lower.includes(byAlias)) ||
      (byFullWidthAlias !== null && lower.includes(byFullWidthAlias))
    ) {
      seen.add(member.botId);
      matched.push(member);
    }
  }
  return matched;
}

/**
 * Strips synthetic `[回复 xxx]: "..."` quote line for compact display while preserving the reply
 * context cleanly in the bubble header.
 */
export function parseHumanReplyEnvelope(text: string): {
  readonly replyAuthor: string | null;
  readonly replySnippet: string | null;
  readonly body: string;
} {
  const match = /^> (?:回复|Replying to) ([^:：\n]+)[：:]\s*([^\n]+)(?:\n\n([\s\S]*)|$)/u.exec(
    text,
  );
  if (!match) {
    return { replyAuthor: null, replySnippet: null, body: text };
  }
  return {
    replyAuthor: match[1]?.trim() ?? null,
    replySnippet: match[2]?.trim() ?? null,
    body: match[3]?.trim() ?? "",
  };
}

export function buildHumanReplyPayload(
  draft: string,
  replyTarget: BotRoomReplyTarget | null,
  isZh: boolean,
): string {
  const trimmed = draft.trim();
  if (!replyTarget) return trimmed;
  const cleanSnippet = replyTarget.snippet.replace(/\s+/gu, " ").trim().slice(0, 90);
  const header = isZh
    ? `> 回复 ${replyTarget.authorName}：${cleanSnippet}`
    : `> Replying to ${replyTarget.authorName}: ${cleanSnippet}`;
  return trimmed.length > 0 ? `${header}\n\n${trimmed}` : header;
}

export const MAX_ROOM_FLOATING_AVATARS = 3;

export interface RoomStageSelection {
  readonly hero: BotRoomMemberView | null;
  readonly leftFlanker: BotRoomMemberView | null;
  readonly rightFlanker: BotRoomMemberView | null;
  readonly visibleMembers: ReadonlyArray<BotRoomMemberView>;
  readonly overflowCount: number;
  readonly activeBotIds: ReadonlySet<string>;
}

/**
 * Selects at most 3 members for the floating Group Chat ensemble so multi-Bot identity stays
 * compact (~100px wide) and never sprawls horizontally across the reading column.
 * Priority: thinking -> running work -> queued -> room lead -> latest speaker -> roster order.
 */
export function selectRoomStageMembers(
  members: ReadonlyArray<BotRoomMemberView>,
  options: {
    readonly leadBotId?: TaskAgentId | null | undefined;
    readonly thinkingBotIds?: ReadonlyArray<TaskAgentId> | undefined;
    readonly runningWorkBotIds?: ReadonlyArray<TaskAgentId> | undefined;
    readonly queuedBotIds?: ReadonlyArray<TaskAgentId> | undefined;
    readonly recentSpeakerBotId?: TaskAgentId | null | undefined;
  } = {},
): RoomStageSelection {
  if (members.length === 0) {
    return {
      hero: null,
      leftFlanker: null,
      rightFlanker: null,
      visibleMembers: [],
      overflowCount: 0,
      activeBotIds: new Set<string>(),
    };
  }

  const memberById = new Map<string, BotRoomMemberView>(members.map((m) => [m.botId as string, m]));
  const thinkingIds = options.thinkingBotIds ?? [];
  const runningIds = options.runningWorkBotIds ?? [];
  const queuedIds = options.queuedBotIds ?? [];
  const activeBotIds = new Set<string>([...thinkingIds, ...runningIds]);

  const ordered: BotRoomMemberView[] = [];
  const seen = new Set<string>();
  const pushById = (botId: string | null | undefined) => {
    if (!botId || seen.has(botId)) return;
    const matched = memberById.get(botId);
    if (!matched) return;
    seen.add(botId);
    ordered.push(matched);
  };

  for (const id of thinkingIds) pushById(id);
  for (const id of runningIds) pushById(id);
  for (const id of queuedIds) pushById(id);
  pushById(options.leadBotId);
  pushById(options.recentSpeakerBotId);
  for (const member of members) pushById(member.botId);

  const visibleMembers = ordered.slice(0, MAX_ROOM_FLOATING_AVATARS);
  const hero = visibleMembers[0] ?? null;
  const leftFlanker = visibleMembers.length >= 3 ? (visibleMembers[1] ?? null) : null;
  const rightFlanker =
    visibleMembers.length >= 3
      ? (visibleMembers[2] ?? null)
      : visibleMembers.length === 2
        ? (visibleMembers[1] ?? null)
        : null;

  return {
    hero,
    leftFlanker,
    rightFlanker,
    visibleMembers,
    overflowCount: Math.max(0, members.length - visibleMembers.length),
    activeBotIds,
  };
}
