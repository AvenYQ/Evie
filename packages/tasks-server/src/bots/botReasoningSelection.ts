import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";

const REASONING_OPTION_ID_RE = /^(?:reasoningEffort|effort|thought_level|thinking)$/i;

const LOW_TIER_PREFERENCE = ["low", "minimal", "medium"] as const;
const MAX_WORK_TIER_PREFERENCE = ["xhigh", "max", "high"] as const;

export type BotReasoningTierMode = "low" | "xhigh";
export type BotRoomTurnReasoningMode = "low" | "preserve";

export interface BotRoomTurnReasoningInput {
  /** Room's `fastChat` setting (`false` = always preserve each Bot's configured single-Bot tier). */
  readonly fastChatEnabled: boolean;
  /** True when a Bot is woken via a teammate `@mention` handoff hop inside the room turn. */
  readonly isHandoffRelay: boolean;
  /** Latest human owner message body (stripped of reply-quote header). */
  readonly ownerText: string;
  /** Number of image/file attachments attached to the turn. */
  readonly attachmentCount: number;
  /** Optional room member names/slugs so `@BotName` tokens (even without trailing CJK spaces) don't false-match work keywords. */
  readonly memberTokens?: ReadonlyArray<string> | undefined;
}

const ROOM_FAST_CHAT_MAX_CASUAL_CHARS = 60;
const MENTION_TOKEN_RE = /[@＠][^\s,，。！？!?；;：:、（）()【】[\]<>《》"']+/gu;
const FILE_OR_PATH_RE =
  /(?:^|[\s(`"'【（])(?:~\/|\/[a-zA-Z0-9._\u4e00-\u9fff-]+\/|\.\.?\/)|https?:\/\/|```|\b[a-zA-Z0-9._-]+\.(?:pptx?|docx?|xlsx?|pdf|md|markdown|txt|csv|json|ya?ml|tsx?|jsx?|mjs|cjs|py|sh|html?|css|sql|png|jpe?g|webp|svg|zip)\b/iu;
const DRAFT_VERSION_OR_PAGE_RE = /\bv\d+(?:\.\d+)?\b|第\s*\d+\s*[页轮版棒项条]/iu;
const EXPLICIT_DEPTH_RE =
  /\b(?:xhigh|max|high|deep|thorough|strict)\b|满血|高档|最高档|深度|仔细|认真|全面|逐页|逐条|严格|完整|闭环|实战|独立终审|独立复审/iu;
const WORK_ACTION_ZH_RE =
  /审稿|审核|审校|复审|终审|把关|复核|复查|核查|核验|校验|验证|验收|检查|排查|查一下|查下|查证|双证|修改|改动|改写|改一下|改下|改完|改吧|重制|重写|重构|精修|润色|优化|修复|修一下|修下|修吧|编写|撰写|起草|写一下|写下|写吧|生成|制作|输出|整理|汇总|对比|对标|分析|调研|拆解|评估|设计|规划|实现|开发|部署|发布|打包|测试|回归|实测|执行|运行|跑一遍|跑一下|跑下|跑吧|落地|交付|完稿|定稿|归档|同步|更新|清理|清零|删除|替换|补齐|补测|渲染|导出|截图|录屏|读取|提取|检索|搜索|开工|干活|动手|开干|处理|搞定|推进|跟进|接手|接棒|照办|照做|挑刺|做吧|做一下|做下|开始吧|开始做|(?<!没有|没|未)继续/u;
const WORK_DELIVERABLE_ZH_RE =
  /报告|文档|材料|ppt|表格|代码|脚本|规则|门禁|方案|清单|目录|附件|原件|底稿|终稿|渲染图|参数|术语/iu;
const WORK_ACTION_EN_RE =
  /\b(?:review|audit|verify|validate|check|inspect|investigate|debug|diagnose|fix|patch|edit|rewrite|refactor|implement|build|create|write|draft|generate|produce|deliver|analyze|compare|benchmark|research|test|run|execute|deploy|release|summarize|compile|export|render|extract|update|clean|migrate|proceed|go\s+ahead|do\s+it|work\s+on)\b|(?<!not\s+|didn't\s+|hasn't\s+)\bcontinue\b/iu;

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function stripLeadingAndInlineMentions(
  text: string,
  memberTokens: ReadonlyArray<string> | undefined,
): string {
  let cleaned = text;
  const known = [
    ...new Set((memberTokens ?? []).map((t) => t.trim()).filter((t) => t.length > 0)),
  ].toSorted((a, b) => b.length - a.length);
  if (known.length > 0) {
    const knownPattern = new RegExp(`[@＠](?:${known.map(escapeRegexLiteral).join("|")})`, "giu");
    cleaned = cleaned.replace(knownPattern, " ");
  }
  return cleaned.replace(MENTION_TOKEN_RE, " ").replace(/\s+/gu, " ").trim();
}

/**
 * Decides whether a Bot Room turn should stay at the Bot's configured single-Bot reasoning tier
 * (`"preserve"`) or use shallow `"low"` reasoning for quick casual replies.
 *
 * Biased safely toward `"preserve"`: only short, single-line, attachment-free, non-relay
 * casual/status turns downgrade to `"low"` when the room's `fastChat` toggle is ON.
 */
export function resolveBotRoomTurnReasoningMode(
  input: BotRoomTurnReasoningInput,
): BotRoomTurnReasoningMode {
  if (!input.fastChatEnabled) return "preserve";
  if (input.isHandoffRelay) return "preserve";
  if (input.attachmentCount > 0) return "preserve";

  const trimmed = input.ownerText.trim();
  if (!trimmed) return "low";
  if (/[\r\n]/u.test(trimmed)) return "preserve";
  if (FILE_OR_PATH_RE.test(trimmed)) return "preserve";

  const bodyWithoutMentions = stripLeadingAndInlineMentions(trimmed, input.memberTokens);
  if (!bodyWithoutMentions) return "low";
  if (
    DRAFT_VERSION_OR_PAGE_RE.test(bodyWithoutMentions) ||
    EXPLICIT_DEPTH_RE.test(bodyWithoutMentions) ||
    WORK_ACTION_ZH_RE.test(bodyWithoutMentions) ||
    WORK_DELIVERABLE_ZH_RE.test(bodyWithoutMentions) ||
    WORK_ACTION_EN_RE.test(bodyWithoutMentions)
  ) {
    return "preserve";
  }

  if (Array.from(bodyWithoutMentions).length > ROOM_FAST_CHAT_MAX_CASUAL_CHARS) {
    return "preserve";
  }

  return "low";
}

/**
 * Overrides the reasoning depth option on a Bot's `ModelSelection` while keeping its
 * model and all non-reasoning options intact:
 * - `"low"`: shallow reasoning for snappy multi-bot room discussion (`low` -> `minimal` -> `medium`).
 * - `"xhigh"`: full-power reasoning for actual background task execution (`xhigh` -> `max` -> `high`).
 */
export function overrideBotReasoningSelection(
  base: ModelSelection,
  providers: ReadonlyArray<ServerProvider> | undefined,
  mode: BotReasoningTierMode,
): ModelSelection {
  const preferences = mode === "low" ? LOW_TIER_PREFERENCE : MAX_WORK_TIER_PREFERENCE;
  const provider = providers?.find((p) => p.instanceId === base.instanceId);
  const model = provider?.models.find((m) => m.slug === base.model);
  const descriptors = model?.capabilities?.optionDescriptors;
  const reasoningDescriptor = descriptors?.find(
    (d) => d.type === "select" && (d.role === "reasoning" || REASONING_OPTION_ID_RE.test(d.id)),
  );

  if (reasoningDescriptor && reasoningDescriptor.type === "select") {
    let matchedValue: string | undefined;
    for (const wanted of preferences) {
      const option = reasoningDescriptor.options.find((opt) => opt.id.toLowerCase() === wanted);
      if (option) {
        matchedValue = option.id;
        break;
      }
    }
    if (!matchedValue) return base;

    const remaining = (base.options ?? []).filter(
      (opt) => opt.id !== reasoningDescriptor.id && !REASONING_OPTION_ID_RE.test(opt.id),
    );
    return {
      ...base,
      options: [...remaining, { id: reasoningDescriptor.id, value: matchedValue }],
    };
  }

  // Fallback when provider catalog isn't probed yet: rewrite an already-known reasoning option,
  // or inject Antigravity's `thought_level` so cold-boot Neon rooms still use low/xhigh cleanly.
  const existingOptions = base.options ?? [];
  const existingReasoning = existingOptions.find((opt) => REASONING_OPTION_ID_RE.test(opt.id));
  const fallbackValue = mode === "low" ? "low" : "xhigh";
  if (existingReasoning) {
    return {
      ...base,
      options: existingOptions.map((opt) =>
        opt.id === existingReasoning.id ? { id: opt.id, value: fallbackValue } : opt,
      ),
    };
  }

  const isAntigravity =
    provider?.driver === "antigravity" || base.instanceId.toLowerCase().includes("antigravity");
  if (isAntigravity) {
    return {
      ...base,
      options: [...existingOptions, { id: "thought_level", value: fallbackValue }],
    };
  }

  return base;
}
