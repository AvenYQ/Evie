import { ComposerContextId, type UnknownContextRecord } from "@t3tools/contracts/composerContext";
import {
  collectInlineContextIds,
  formatInlineContextReference,
} from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";

const MAX_MENU_RECIPIENTS = 8;

export interface NamedRecipient {
  readonly id?: string | undefined;
  readonly agentId?: string | undefined;
  readonly name: string;
  readonly role?: string | undefined;
}

const fold = (text: string) => text.normalize("NFC").toLowerCase();
const sameName = (left: string, right: string) => fold(left) === fold(right);

/**
 * The recipients an `@` query names, best first: names that start with it, then names with a
 * word that does, then names that contain it. Ties keep the given order.
 */
export function matchComposerRecipients<R extends NamedRecipient>(
  recipients: ReadonlyArray<R>,
  query: string,
): R[] {
  const needle = fold(query.trim());
  const rank = (name: string) => {
    const lower = fold(name);
    if (lower.startsWith(needle)) return 0;
    if (lower.split(/\s+/u).some((word) => word.startsWith(needle))) return 1;
    return lower.includes(needle) ? 2 : null;
  };
  return recipients
    .flatMap((recipient, index) => {
      const score = rank(recipient.name);
      return score === null ? [] : [{ recipient, score, index }];
    })
    .toSorted((left, right) => left.score - right.score || left.index - right.index)
    .slice(0, MAX_MENU_RECIPIENTS)
    .map(({ recipient }) => recipient);
}

/**
 * Leaves out the environment's threads that are a recipient's own chat, so the `@` menu offers
 * that name once, as the recipient, and never as a thread to attach.
 */
export function withoutComposerRecipientChats<
  S extends { readonly environmentId: string; readonly id: string },
>(
  shells: ReadonlyArray<S>,
  environmentId: string,
  recipients: ReadonlyArray<{ readonly chatThreadId?: string | undefined }>,
): ReadonlyArray<S> {
  const chats = new Set(recipients.flatMap((recipient) => recipient.chatThreadId ?? []));
  if (chats.size === 0) return shells;
  return shells.filter((shell) => shell.environmentId !== environmentId || !chats.has(shell.id));
}

/**
 * What the composer writes for a chosen recipient: quoted when the token has a space, slash, or
 * quote, as the editor's `@"…"` mention, so the whole token shows as one chip.
 */
export const composerRecipientMention = (value: string) =>
  /^[^\s@"/]+$/u.test(value) ? `@${value} ` : `@"${value.replace(/["\\]/gu, "\\$&")}" `;

const sameId = (recipient: NamedRecipient, key: string) =>
  recipient.id !== undefined && recipient.id.normalize("NFC") === key.normalize("NFC");

/** The recipient a mention names, by id first so duplicate names stay distinct, then by name. */
export const findComposerRecipient = <R extends NamedRecipient>(
  recipients: ReadonlyArray<R>,
  key: string,
) =>
  recipients.find((recipient) => sameId(recipient, key)) ??
  recipients.find((recipient) => sameName(recipient.name, key.normalize("NFC")));

/**
 * The recipient a mention chip shows: only one picked from the `@` menu, which writes its id.
 * A typed `@Name` stays an ordinary mention.
 */
export const findComposerRecipientChip = <R extends NamedRecipient>(
  recipients: ReadonlyArray<R>,
  key: string,
) => recipients.find((recipient) => sameId(recipient, key));

const QUOTED_NAME = /^"((?:\\.|[^"\\])*)"/u;
const WORD_CHARACTER = /[\p{L}\p{N}\p{M}_]/u;
// Punctuation that ends a sentence after the mention, unless a word follows it, as in a file name.
const JOINING_PUNCTUATION = /[./\\]/u;
// What follows a mention that opens the message, such as "@Nova, check the build".
const LEADING_SEPARATOR = /^[\s,;:.!?、，；：。！？]*/u;
// Connectors that join multiple leading `@Bot` mentions before any task prose (e.g. "@BotA, @BotB hi", "@BotA and @BotB hi", "@小猫咪 和 @猫头鹰 帮我看下").
const LEADING_CONJUNCTION = /^(?:[\s,;+&、，；]+|\s*(?:and|or|和|与|跟|及)\s*)$/iu;

const startsMention = (text: string, at: number) =>
  text.charAt(at) === "@" && (at === 0 || !WORD_CHARACTER.test(text.charAt(at - 1)));

const endsMention = (text: string, at: number) => {
  const next = text.charAt(at);
  if (next === "") return true;
  if (WORD_CHARACTER.test(next) || next === "-") return false;
  return !(JOINING_PUNCTUATION.test(next) && WORD_CHARACTER.test(text.charAt(at + 1)));
};

interface Mention<R> {
  readonly recipient: R;
  readonly start: number;
  readonly end: number;
  /** Written by the `@` menu as the recipient's id, so it shows as a chip. */
  readonly picked: boolean;
}

/** The recipient mentioned at `at`, quoted or not; unquoted, the longest NFC token wins. */
function mentionAt<R extends NamedRecipient>(
  text: string,
  at: number,
  recipients: ReadonlyArray<R>,
): Mention<R> | null {
  const quoted = QUOTED_NAME.exec(text.slice(at + 1));
  if (quoted) {
    const end = at + 1 + quoted[0].length;
    const key = quoted[1]!.replace(/\\(.)/gu, "$1");
    const recipient = findComposerRecipient(recipients, key);
    return recipient === undefined || !endsMention(text, end)
      ? null
      : { recipient, start: at, end, picked: sameId(recipient, key) };
  }
  const matches: Array<{ readonly recipient: R; readonly length: number; readonly byId: boolean }> =
    [];
  for (const candidate of recipients) {
    if (candidate.id !== undefined) {
      const normalizedId = candidate.id.normalize("NFC");
      const idEnd = at + 1 + normalizedId.length;
      if (text.slice(at + 1, idEnd) === normalizedId && endsMention(text, idEnd)) {
        matches.push({ recipient: candidate, length: normalizedId.length, byId: true });
        continue;
      }
    }
    const normalizedName = candidate.name.normalize("NFC");
    const nameEnd = at + 1 + normalizedName.length;
    if (sameName(text.slice(at + 1, nameEnd), normalizedName) && endsMention(text, nameEnd)) {
      matches.push({ recipient: candidate, length: normalizedName.length, byId: false });
    }
  }
  const best = matches.toSorted(
    (left, right) => right.length - left.length || Number(right.byId) - Number(left.byId),
  )[0];
  return best === undefined
    ? null
    : { recipient: best.recipient, start: at, end: at + 1 + best.length, picked: best.byId };
}

/** Removes inline `t3-context://v1/...` attachment/annotation links so leading chips don't mask a leading `@Bot` or empty prompt. */
export function stripInlineContextReferencesText(text: string): string {
  const occurrences = collectComposerContextReferences(text);
  if (occurrences.length === 0) return text;
  let stripped = "";
  let cursor = 0;
  for (const occurrence of occurrences) {
    stripped += text.slice(cursor, occurrence.start);
    cursor = occurrence.end;
  }
  return stripped + text.slice(cursor);
}

/** True when `text` contains user prose beyond `t3-context://v1/...` attachment/annotation chips. */
export const hasNonContextRecipientText = (text: string): boolean =>
  stripInlineContextReferencesText(text).trim().length > 0;

/** Ranges where `@` tokens must not be treated as live bot mentions (code spans/fences and markdown links). */
function protectedMarkdownRanges(
  text: string,
): ReadonlyArray<{ readonly start: number; readonly end: number }> {
  const ranges: Array<{ readonly start: number; readonly end: number }> = [];
  for (const occurrence of collectComposerContextReferences(text)) {
    ranges.push({ start: occurrence.start, end: occurrence.end });
  }
  // Fenced code blocks ```...``` and inline code `...`
  const codePattern = /```[\s\S]*?(?:```|$)|`+[^`\r\n]*`+/gu;
  for (const match of text.matchAll(codePattern)) {
    const start = match.index ?? 0;
    ranges.push({ start, end: start + match[0].length });
  }
  // Ordinary markdown links `[label](url)`
  const linkPattern = /!?\[[^\]\r\n]*\]\([^)\r\n]*\)/gu;
  for (const match of text.matchAll(linkPattern)) {
    const start = match.index ?? 0;
    ranges.push({ start, end: start + match[0].length });
  }
  return ranges;
}

function scanRecipientMentions<R extends NamedRecipient>(
  text: string,
  recipients: ReadonlyArray<R>,
): Array<Mention<R>> {
  const protectedRanges = protectedMarkdownRanges(text);
  const isProtected = (index: number) =>
    protectedRanges.some((range) => index >= range.start && index < range.end);
  const mentions: Array<Mention<R>> = [];
  for (let at = text.indexOf("@"); at !== -1; at = text.indexOf("@", at + 1)) {
    if (isProtected(at) || !startsMention(text, at)) continue;
    const mention = mentionAt(text, at, recipients);
    if (mention === null) continue;
    mentions.push(mention);
    at = mention.end - 1;
  }
  return mentions;
}

export type ComposerRecipientMessage<R> =
  | { readonly recipient: R; readonly text: string }
  /** Two or more leading recipients addressed in parallel before the task body. */
  | { readonly recipients: ReadonlyArray<R>; readonly text: string };

/**
 * Leading `@Bot` (single or multiple chained `@BotA @BotB`) intercepts send for direct subagent
 * dispatch (`user_direct`). Mid-sentence `@Bot` returns `null` so the main agent orchestrates it
 * via `bot_delegate`.
 */
export function parseComposerRecipientMessage<R extends NamedRecipient>(
  prompt: string,
  recipients: ReadonlyArray<R>,
): ComposerRecipientMessage<R> | null {
  if (recipients.length === 0) return null;
  const text = prompt.normalize("NFC");
  const mentions = scanRecipientMentions(text, recipients);
  const first = mentions[0];
  if (first === undefined) return null;
  // Leading attachment/annotation chips (e.g. `[Slide 3](t3-context://v1/...) @Owl review this`)
  // count as attached context, not prose before the opening `@Bot`.
  if (stripInlineContextReferencesText(text.slice(0, first.start)).trim() !== "") {
    return null;
  }

  const openingMentions: Array<Mention<R>> = [first];
  for (let index = 1; index < mentions.length; index += 1) {
    const previous = openingMentions[openingMentions.length - 1]!;
    const candidate = mentions[index]!;
    const between = text.slice(previous.end, candidate.start);
    if (!LEADING_CONJUNCTION.test(between)) break;
    openingMentions.push(candidate);
  }
  const openingRecipients = [...new Set(openingMentions.map((mention) => mention.recipient))];

  let message = text.slice(0, first.start);
  const lastOpening = openingMentions[openingMentions.length - 1]!;
  let from = lastOpening.end + LEADING_SEPARATOR.exec(text.slice(lastOpening.end))![0].length;

  // Any mid-sentence menu chips (`@"feature:..."`) inside the task body become readable `@Name`.
  for (const mention of mentions.slice(openingMentions.length)) {
    if (!mention.picked) continue;
    message += text.slice(from, mention.start);
    message += `@${mention.recipient.name}`;
    from = mention.end;
  }
  const cleanedText = (message + text.slice(from)).trim();
  if (openingRecipients.length > 1) {
    return { recipients: openingRecipients, text: cleanedText };
  }
  return { recipient: openingRecipients[0]!, text: cleanedText };
}

export const BOT_MENTION_CONTEXT_KIND = "bot-mention";

export interface PreparedInlineRecipientMentions<R> {
  readonly prompt: string;
  readonly mentioned: ReadonlyArray<R>;
  readonly contextRecords: ReadonlyArray<UnknownContextRecord>;
}

function sanitizeContextIdSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (cleaned || "bot").slice(0, 64);
}

/**
 * Rewrites mid-sentence `@Bot` mentions into `bot-mention` inline context references and
 * `UnknownContextRecord` entries carrying `bot_delegate` metadata for the main agent.
 */
export function prepareInlineComposerRecipientMentions<R extends NamedRecipient>(
  prompt: string,
  recipients: ReadonlyArray<R>,
  reservedContextIds?: Iterable<string> | undefined,
): PreparedInlineRecipientMentions<R> {
  if (recipients.length === 0 || !prompt.includes("@")) {
    return { prompt, mentioned: [], contextRecords: [] };
  }
  const text = prompt.normalize("NFC");
  const mentions = scanRecipientMentions(text, recipients);
  if (mentions.length === 0) {
    return { prompt, mentioned: [], contextRecords: [] };
  }

  const usedIds = new Set<string>(collectInlineContextIds(text));
  if (reservedContextIds) {
    for (const id of reservedContextIds) usedIds.add(id);
  }

  const recordByRecipient = new Map<
    R,
    { readonly contextId: ComposerContextId; readonly record: UnknownContextRecord }
  >();
  const mentioned: R[] = [];
  const contextRecords: UnknownContextRecord[] = [];

  for (const mention of mentions) {
    if (recordByRecipient.has(mention.recipient)) continue;
    const rawAgentId = (
      mention.recipient.agentId ??
      mention.recipient.id ??
      mention.recipient.name
    ).trim();
    const baseSegment = sanitizeContextIdSegment(rawAgentId);
    let candidateId = `bot-mention_${baseSegment}`;
    let suffix = 2;
    while (usedIds.has(candidateId)) {
      candidateId = `bot-mention_${baseSegment}_${suffix}`;
      suffix += 1;
    }
    usedIds.add(candidateId);
    const contextId = ComposerContextId.make(candidateId);
    const role = mention.recipient.role?.trim();
    const record: UnknownContextRecord = {
      version: 1,
      contextId,
      kind: BOT_MENTION_CONTEXT_KIND,
      label: `@${mention.recipient.name}`,
      payload: {
        agentId: rawAgentId,
        name: mention.recipient.name,
        ...(role ? { role } : {}),
        tool: "bot_delegate",
        // oxlint-disable-next-line t3code/no-untranslated-copy -- machine-facing provider context hint for the main agent's bot_delegate tool, never shown in UI
        hint: `The user mentioned @${mention.recipient.name} mid-sentence for orchestration. Call bot_delegate({ agentId: ${JSON.stringify(rawAgentId)}, task: "..." }) at the appropriate step to run this Bot as a subagent in the current project. By default Evie displays the bot's live progress and full report in the chat and pauses for the user to review before proceeding, so end your turn concisely after delegating in async mode.`,
      },
    };
    recordByRecipient.set(mention.recipient, { contextId, record });
    mentioned.push(mention.recipient);
    contextRecords.push(record);
  }

  let rewritten = "";
  let cursor = 0;
  for (const mention of mentions) {
    const entry = recordByRecipient.get(mention.recipient)!;
    rewritten += text.slice(cursor, mention.start);
    rewritten += formatInlineContextReference({
      kind: BOT_MENTION_CONTEXT_KIND,
      contextId: entry.contextId,
      label: `@${mention.recipient.name}`,
    });
    cursor = mention.end;
  }
  rewritten += text.slice(cursor);

  return {
    prompt: rewritten,
    mentioned,
    contextRecords,
  };
}
