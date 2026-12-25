import {
  botMemoryContext,
  type BotMemory,
  type BotMemoryAuditResult,
  type BotMemoryDuplicateCluster,
  type BotMemorySearchHit,
  type BotMemorySearchResult,
} from "@t3tools/tasks-contracts/v1";

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/u;

/** Tokenizes mixed CJK + Latin text into lowercase words and CJK character bigrams. */
export function tokenizeMemoryText(text: string): ReadonlySet<string> {
  const tokens = new Set<string>();
  const lower = text.toLowerCase();

  for (const match of lower.matchAll(/[a-z0-9_./-]{2,}/g)) {
    tokens.add(match[0]);
  }

  let cjkRun = "";
  const flushRun = () => {
    if (cjkRun.length === 0) return;
    if (cjkRun.length === 1) {
      tokens.add(cjkRun);
    } else {
      for (let i = 0; i < cjkRun.length - 1; i += 1) {
        tokens.add(cjkRun.slice(i, i + 2));
      }
    }
    cjkRun = "";
  };

  for (const ch of lower) {
    if (CJK_RE.test(ch)) {
      cjkRun += ch;
    } else {
      flushRun();
    }
  }
  flushRun();
  return tokens;
}

function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const tok of a) {
    if (b.has(tok)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Searches a bot's memories using pure local CJK-bigram + Latin IDF weighting.
 * Works with zero embedding model dependencies and surfaces truncated out-of-context memories.
 */
export function searchBotMemories(input: {
  readonly memories: ReadonlyArray<BotMemory>;
  readonly query: string;
  readonly onlyOutOfContext?: boolean | undefined;
  readonly limit?: number | undefined;
}): BotMemorySearchResult {
  const ctx = botMemoryContext(input.memories);
  const inContextIds = new Set(ctx.selected.map((entry) => entry.id));
  const truncatedCount = Math.max(0, ctx.entries.length - ctx.selected.length);

  const queryLower = input.query.trim().toLowerCase();
  const queryTokens = tokenizeMemoryText(queryLower);
  const limit = Math.max(1, Math.min(input.limit ?? 20, 50));

  const candidates = input.onlyOutOfContext
    ? ctx.entries.filter((entry) => !inContextIds.has(entry.id))
    : ctx.entries;

  if (queryTokens.size === 0 && queryLower.length === 0) {
    return {
      totalMemories: ctx.entries.length,
      inContextCount: ctx.selected.length,
      truncatedCount,
      hits: [],
    };
  }

  const docTokenSets = candidates.map((entry) => ({
    entry,
    tokens: tokenizeMemoryText(`${entry.id} ${entry.text} ${entry.source}`),
  }));

  const docFreq = new Map<string, number>();
  for (const { tokens } of docTokenSets) {
    for (const tok of queryTokens) {
      if (tokens.has(tok)) {
        docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
      }
    }
  }

  const totalDocs = Math.max(1, candidates.length);
  const scored: Array<BotMemorySearchHit> = [];

  for (const { entry, tokens } of docTokenSets) {
    let score = 0;
    const textLower = `${entry.id} ${entry.text}`.toLowerCase();
    if (queryLower.length >= 2 && textLower.includes(queryLower)) {
      score += 3;
    }
    for (const tok of queryTokens) {
      if (!tokens.has(tok)) continue;
      const df = docFreq.get(tok) ?? 1;
      score += Math.log(1 + totalDocs / df);
    }
    if (score <= 0) continue;
    // Slight preference for user-authored authoritative entries on ties.
    if (entry.owner === "user") score += 0.15;
    scored.push({
      entry,
      score: Math.round(score * 1000) / 1000,
      inContext: inContextIds.has(entry.id),
    });
  }

  scored.sort(
    (left, right) =>
      right.score - left.score || right.entry.updatedAt.localeCompare(left.entry.updatedAt),
  );

  return {
    totalMemories: ctx.entries.length,
    inContextCount: ctx.selected.length,
    truncatedCount,
    hits: scored.slice(0, limit),
  };
}

/**
 * Selects a compact, relevant memory slice for tool-less BotVoice calls (Consult & Rooms):
 * always keeps user-owned memories up to budget, then fills remaining budget with
 * query-relevant + most recent bot-owned memories.
 */
export function selectRelevantBotMemories(input: {
  readonly memories: ReadonlyArray<BotMemory>;
  readonly query: string;
  readonly maxBotChars?: number | undefined;
}): ReadonlyArray<BotMemory> {
  const maxBotChars = input.maxBotChars ?? 4_000;
  const userOwned = input.memories
    .filter((entry) => entry.owner === "user")
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const botOwned = input.memories.filter((entry) => entry.owner !== "user");

  const rankedBotHits =
    input.query.trim().length > 0
      ? searchBotMemories({ memories: botOwned, query: input.query, limit: 20 }).hits.map(
          (hit) => hit.entry,
        )
      : [];
  const rankedIds = new Set(rankedBotHits.map((entry) => entry.id));
  const recentRemaining = botOwned
    .filter((entry) => !rankedIds.has(entry.id))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const pickedBot: BotMemory[] = [];
  let chars = 0;
  for (const entry of [...rankedBotHits, ...recentRemaining]) {
    const cost = entry.id.length + entry.text.length + 32;
    if (chars + cost > maxBotChars) continue;
    chars += cost;
    pickedBot.push(entry);
  }

  return [...userOwned, ...pickedBot];
}

/**
 * Finds near-duplicate bot memory clusters using local CJK-bigram + Latin Jaccard similarity.
 * Never mutates memories; callers may turn clusters into user-reviewable merge proposals.
 */
export function findDuplicateMemoryClusters(
  memories: ReadonlyArray<BotMemory>,
  threshold = 0.62,
): Omit<BotMemoryAuditResult, "proposalsCreated"> {
  const ctx = botMemoryContext(memories);
  const truncatedCount = Math.max(0, ctx.entries.length - ctx.selected.length);
  const tokenized = ctx.entries.map((entry) => ({
    entry,
    tokens: tokenizeMemoryText(entry.text),
  }));

  const assigned = new Set<string>();
  const clusters: BotMemoryDuplicateCluster[] = [];

  for (let i = 0; i < tokenized.length; i += 1) {
    const seed = tokenized[i]!;
    if (assigned.has(seed.entry.id) || seed.tokens.size < 3) continue;
    const dupes: Array<{ readonly entry: BotMemory; readonly sim: number }> = [];
    for (let j = i + 1; j < tokenized.length; j += 1) {
      const other = tokenized[j]!;
      if (assigned.has(other.entry.id) || other.tokens.size < 3) continue;
      // Never auto-merge a user-owned entry into a bot-owned duplicate.
      if (seed.entry.owner !== "user" && other.entry.owner === "user") continue;
      const sim = jaccardSimilarity(seed.tokens, other.tokens);
      if (sim >= threshold) {
        dupes.push({ entry: other.entry, sim });
      }
    }
    if (dupes.length === 0) continue;
    assigned.add(seed.entry.id);
    for (const d of dupes) assigned.add(d.entry.id);
    const bestSim = Math.max(...dupes.map((d) => d.sim));
    clusters.push({
      keepId: seed.entry.id,
      duplicateIds: dupes.map((d) => d.entry.id),
      similarity: Math.round(bestSim * 1000) / 1000,
      mergedPreview: seed.entry.text,
    });
  }

  return {
    totalMemories: ctx.entries.length,
    inContextCount: ctx.selected.length,
    truncatedCount,
    clusters,
  };
}
