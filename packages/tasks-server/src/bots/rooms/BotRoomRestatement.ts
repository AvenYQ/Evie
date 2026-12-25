export interface RoomRestatementLine {
  readonly id: string;
  readonly kind: string;
  readonly authorBotId: string | null;
  readonly text: string;
}

const ROOM_RESTATE_RUN = 6;
const ROOM_RESTATE_SHARE = 0.6;
const MAX_COMPARED_RUNES = 4_000;
const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u;

function normalizeSpaces(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/gu, " ");
}

function extractLetters(text: string): string[] {
  const out: string[] = [];
  for (const ch of text.toLowerCase()) {
    if (LETTER_OR_DIGIT_RE.test(ch)) {
      out.push(ch);
      if (out.length >= MAX_COMPARED_RUNES) break;
    }
  }
  return out;
}

function longestCommonRun(a: ReadonlyArray<string>, b: ReadonlyArray<string>): number {
  if (a.length === 0 || b.length === 0) return 0;
  let best = 0;
  let prev = new Int32Array(b.length + 1);
  let cur = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    const ai = a[i - 1]!;
    for (let j = 1; j <= b.length; j += 1) {
      if (ai === b[j - 1]) {
        const len = prev[j - 1]! + 1;
        cur[j] = len;
        if (len > best) best = len;
      } else {
        cur[j] = 0;
      }
    }
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return best;
}

/**
 * Port of Alma's `roomRestates`: detects when a bot's reply merely carries a peer's
 * message over (≥6 shared consecutive letters/digits covering ≥60% of the shorter text,
 * ignoring spaces, punctuation, and emoji).
 */
export function roomRestates(peer: string, reply: string): boolean {
  const a = extractLetters(peer);
  const b = extractLetters(reply);
  const shorter = Math.min(a.length, b.length);
  if (shorter < ROOM_RESTATE_RUN) return false;
  const run = longestCommonRun(a, b);
  return run >= ROOM_RESTATE_RUN && run >= ROOM_RESTATE_SHARE * shorter;
}

/**
 * Returns the id of a peer bot message posted since the owner's latest message
 * that `replyText` merely repeats or restates, or `null` when novel.
 */
export function findRepeatedPeerMessageId(
  log: ReadonlyArray<RoomRestatementLine>,
  speakerBotId: string,
  replyText: string,
): string | null {
  const want = normalizeSpaces(replyText);
  if (!want) return null;

  let lastHumanIdx = -1;
  for (let i = log.length - 1; i >= 0; i -= 1) {
    if (log[i]!.kind === "human") {
      lastHumanIdx = i;
      break;
    }
  }

  for (let i = lastHumanIdx + 1; i < log.length; i += 1) {
    const line = log[i]!;
    if (line.kind !== "bot" || line.authorBotId === speakerBotId) continue;
    if (normalizeSpaces(line.text) === want) return line.id;
    if (roomRestates(line.text, replyText)) return line.id;
  }
  return null;
}
