export interface MentionCandidate {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly enabled: boolean;
}

interface MentionSpan {
  readonly at: number;
  readonly end: number;
  readonly all: boolean;
  readonly bots: number[];
}

interface MentionLabel {
  readonly runes: ReadonlyArray<string>;
  readonly botIndex: number; // -1 for @all
}

const WORD_RE = /[\p{L}\p{N}_]/u;
const UNSPACED_SCRIPT_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const EMOJI_STRIP_RE = /[\p{So}\p{Sk}\u200D\u20E3]/gu;
const SPACE_RE = /\s/u;

function isWordRune(ch: string): boolean {
  return WORD_RE.test(ch);
}

function isSpacedWord(ch: string): boolean {
  return isWordRune(ch) && !UNSPACED_SCRIPT_RE.test(ch);
}

function isAsciiWordish(text: string): boolean {
  for (const ch of text) {
    if (!isSpacedWord(ch)) return false;
  }
  return text.length > 0;
}

/**
 * Folds text and names into canonical comparison code points:
 * lowercase, ASCII spaces (keeping newlines), ASCII `@`, no variation selectors (FE00-FE0F).
 */
export function foldMention(input: string): string[] {
  const out: string[] = [];
  for (const raw of input) {
    const code = raw.codePointAt(0) ?? 0;
    if (code >= 0xfe00 && code <= 0xfe0f) continue;
    let ch = raw;
    if (ch === "＠") {
      ch = "@";
    } else if (ch !== "\n" && SPACE_RE.test(ch)) {
      ch = " ";
    } else {
      ch = ch.toLowerCase();
    }
    for (const folded of ch) {
      out.push(folded);
    }
  }
  return out;
}

/** Strips emoji / symbols so `@磐石` matches `磐石 🪨`. */
export function plainMentionName(foldedName: string): string {
  return foldedName.replace(EMOJI_STRIP_RE, "").trim().replace(/\s+/gu, " ");
}

/**
 * Extracts a nickname suffix after `·` / `・` (e.g. `竞品对标·小柴犬` -> `小柴犬`)
 * when it has at least 2 characters, so short-name mentions work alongside full names.
 */
export function shortMentionAlias(foldedName: string): string | null {
  const plain = plainMentionName(foldedName);
  const dotIdx = Math.max(plain.lastIndexOf("·"), plain.lastIndexOf("・"));
  if (dotIdx <= 0 || dotIdx >= plain.length - 1) return null;
  const suffix = plain.slice(dotIdx + 1).trim();
  return Array.from(suffix).length >= 2 ? suffix : null;
}

function mentionStarts(before: ReadonlyArray<string>): boolean {
  if (before.length === 0) return true;
  const prev = before[before.length - 1]!;
  return prev !== "/" && prev !== "@" && !isSpacedWord(prev);
}

function mentionEnds(name: ReadonlyArray<string>, rest: ReadonlyArray<string>): boolean {
  if (rest.length === 0) return true;
  const last = name[name.length - 1]!;
  const next = rest[0]!;
  if (!isSpacedWord(last)) {
    return name.length > 1 || !isWordRune(next);
  }
  if (next === "@") return false;
  if (next === "-" || next === "/") {
    return rest.length === 1 || !isSpacedWord(rest[1]!);
  }
  return !isSpacedWord(next);
}

function runesEqualPrefix(rest: ReadonlyArray<string>, prefix: ReadonlyArray<string>): boolean {
  if (prefix.length > rest.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (rest[i] !== prefix[i]) return false;
  }
  return true;
}

const HUMAN_REPLY_QUOTE_HEADER_RE = /^> (?:回复|Replying to) [^\n]+(?:\n\n|$)/u;
const ALL_MENTION_VARIANTS = ["all", "everyone", "全员", "所有人"] as const;

/** Strips synthetic `> 回复 Author: ...` / `> Replying to Author: ...` quote prefix before parsing inline mentions. */
export function stripHumanReplyQuoteHeader(text: string): string {
  return text.replace(HUMAN_REPLY_QUOTE_HEADER_RE, "");
}

function buildLabels(candidates: ReadonlyArray<MentionCandidate>): MentionLabel[] {
  const labels: MentionLabel[] = ALL_MENTION_VARIANTS.map((word) => ({
    runes: Array.from(word),
    botIndex: -1,
  }));
  const aliasCounts = new Map<string, number>();
  const aliases = candidates.map((candidate) => {
    const foldedName = foldMention(candidate.name.trim()).join("");
    const alias = shortMentionAlias(foldedName);
    if (alias) aliasCounts.set(alias, (aliasCounts.get(alias) ?? 0) + 1);
    return { foldedName, alias };
  });

  candidates.forEach((candidate, botIndex) => {
    const { foldedName, alias } = aliases[botIndex]!;
    const foldedSlug = foldMention(candidate.slug.trim()).join("");
    const plain = plainMentionName(foldedName);
    const uniqueAlias = alias && aliasCounts.get(alias) === 1 ? alias : "";
    const unique = new Set(
      [foldedSlug, foldedName, plain, uniqueAlias].filter((s) => s.length > 0),
    );
    for (const variant of unique) {
      labels.push({ runes: Array.from(variant), botIndex });
    }
  });
  return labels;
}

function findMentions(
  runes: ReadonlyArray<string>,
  candidates: ReadonlyArray<MentionCandidate>,
): MentionSpan[] {
  if (!runes.includes("@")) return [];
  const labels = buildLabels(candidates);
  const spans: MentionSpan[] = [];

  for (let i = 0; i < runes.length; i += 1) {
    if (runes[i] !== "@" || !mentionStarts(runes.slice(0, i))) continue;
    const rest = runes.slice(i + 1);
    let longest = 0;
    let span: MentionSpan = { at: i, end: i, all: false, bots: [] };

    for (const label of labels) {
      const len = label.runes.length;
      if (len < longest || len > rest.length) continue;
      if (!runesEqualPrefix(rest, label.runes)) continue;
      if (!mentionEnds(label.runes, rest.slice(len))) continue;

      if (len > longest) {
        longest = len;
        span = { at: i, end: i + 1 + len, all: false, bots: [] };
      }
      if (label.botIndex < 0) {
        span = { ...span, all: true };
      } else if (!span.bots.includes(label.botIndex)) {
        span.bots.push(label.botIndex);
      }
    }

    if (longest > 0) {
      spans.push(span);
    }
  }
  return spans;
}

function findBareMention(
  runes: ReadonlyArray<string>,
  needle: ReadonlyArray<string>,
  wordBounded: boolean,
): number {
  if (needle.length === 0 || needle.length > runes.length) return -1;
  for (let i = 0; i <= runes.length - needle.length; i += 1) {
    if (wordBounded && i > 0 && isSpacedWord(runes[i - 1]!)) continue;
    let ok = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (runes[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const afterIdx = i + needle.length;
    if (wordBounded && afterIdx < runes.length && isSpacedWord(runes[afterIdx]!)) continue;
    return i;
  }
  return -1;
}

/**
 * Extracts ordered, deduplicated bots mentioned in `text`.
 * Ported from Alma's `mentions.go`: supports CJK without spaces (`@磐石你看下`),
 * emoji-stripped names (`@磐石` for `磐石 🪨`), variation-selector folding,
 * full-width `＠`, longest-prefix disambiguation, `@all`, and excludes email/URL/package `@`s.
 */
export function extractMentionedBots<T extends MentionCandidate>(
  text: string,
  candidates: ReadonlyArray<T>,
  options?: {
    readonly excludeBotId?: string | undefined;
    readonly maxCount?: number | undefined;
    readonly matchBareName?: boolean | undefined;
  },
): T[] {
  if (!text.trim() || candidates.length === 0) return [];
  const maxCount = Math.max(1, options?.maxCount ?? 8);
  const excludeBotId = options?.excludeBotId ?? "";
  const matchBareName = options?.matchBareName ?? false;

  const usable = (bot: T) => bot.enabled && (!excludeBotId || bot.id !== excludeBotId);
  const runes = foldMention(text);
  const found = findMentions(runes, candidates);

  if (found.some((span) => span.all)) {
    return candidates.filter(usable).slice(0, maxCount);
  }

  const hits: Array<{ readonly idx: number; readonly bot: T }> = [];
  const seen = new Set<string>();

  for (const span of found) {
    for (const botIdx of span.bots) {
      const bot = candidates[botIdx];
      if (bot && usable(bot) && !seen.has(bot.id)) {
        seen.add(bot.id);
        hits.push({ idx: span.at, bot });
      }
    }
  }

  if (matchBareName) {
    const masked = [...runes];
    for (const span of found) {
      for (let i = span.at; i < span.end; i += 1) {
        masked[i] = "\n";
      }
    }
    for (const bot of candidates) {
      if (!usable(bot) || seen.has(bot.id)) continue;
      const slugRunes = foldMention(bot.slug.trim());
      let idx = findBareMention(masked, slugRunes, true);
      if (idx < 0) {
        const plain = plainMentionName(foldMention(bot.name.trim()).join(""));
        const nameRunes = Array.from(plain);
        if (nameRunes.length >= 2) {
          idx = findBareMention(masked, nameRunes, isAsciiWordish(plain));
        }
      }
      if (idx >= 0) {
        seen.add(bot.id);
        hits.push({ idx, bot });
      }
    }
  }

  hits.sort((left, right) => left.idx - right.idx);
  return hits.slice(0, maxCount).map((hit) => hit.bot);
}

/** Reports whether `text` explicitly invokes `@all` (not colliding with a bot named e.g. `All Star`). */
export function mentionsAllBots(
  text: string,
  candidates: ReadonlyArray<MentionCandidate>,
): boolean {
  return findMentions(foldMention(text), candidates).some((span) => span.all);
}

/**
 * Resolves a proposal's `targetBotSlug` flexibly against enabled room members:
 * exact botId / slug (with or without `@` or `bot:` prefix), full display name,
 * emoji-stripped name, or unique `·`/`・` nickname suffix.
 */
export function resolveProposalTargetCandidate<T extends MentionCandidate>(
  rawTarget: string | undefined,
  candidates: ReadonlyArray<T>,
): T | null {
  const cleaned = rawTarget
    ?.trim()
    .replace(/^[@＠]+/u, "")
    .trim();
  if (!cleaned) return null;

  const enabled = candidates.filter((c) => c.enabled);
  if (enabled.length === 0) return null;

  const lower = cleaned.toLowerCase();
  const strippedBotPrefix = cleaned
    .replace(/^bot[:_-]?/i, "")
    .trim()
    .toLowerCase();

  for (const c of enabled) {
    if (c.id.toLowerCase() === lower) return c;
  }
  for (const c of enabled) {
    const slugLower = c.slug.toLowerCase();
    const idStripped = c.id
      .replace(/^bot[:_-]?/i, "")
      .trim()
      .toLowerCase();
    if (
      slugLower === lower ||
      slugLower === strippedBotPrefix ||
      idStripped === strippedBotPrefix
    ) {
      return c;
    }
  }

  const folded = foldMention(cleaned).join("");
  const plainTarget = plainMentionName(folded);

  for (const c of enabled) {
    const foldedName = foldMention(c.name.trim()).join("");
    if (foldedName === folded || plainMentionName(foldedName) === plainTarget) {
      return c;
    }
  }

  const aliasMatches = enabled.filter((c) => {
    const alias = shortMentionAlias(foldMention(c.name.trim()).join(""));
    return alias !== null && (alias === folded || alias === plainTarget);
  });
  return aliasMatches.length === 1 ? aliasMatches[0]! : null;
}
