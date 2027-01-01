import type { TimelineMotionState } from "./timelineMotion";
import {
  computeMaxDescentSpeed,
  computeRevealSpeed,
  REVEAL_FEATHER_CHARS,
} from "./timelineReveal.logic";

const HIGHLIGHT_NAMES = [
  "evie-reveal-wait",
  "evie-reveal-fade-1",
  "evie-reveal-fade-2",
  "evie-reveal-fade-3",
] as const;

/** Extra room below the newest revealed line for line-height descenders or table cell padding. */
const LINE_SLACK_PX = 6;
/** Freshness window for starting a zero-reflow reveal on a newly arrived reply. */
const FRESH_ARRIVAL_MS = 1_000;

interface ReplyRevealEntry {
  body: HTMLElement;
  textNodes: ReadonlyArray<{ readonly node: Text; readonly start: number }>;
  total: number;
  revealed: number;
  speed: number;
  targetSpeed: number;
  receivedAt: number | null;
  finished: boolean;
  bottomPx: number;
  /** Remaining seconds the newly opened line should occupy before advancing further. */
  lineDurationSec: number;
  /** Remaining pause seconds when a new line opens ahead of pace. */
  pauseSec: number;
}

function collectTextNodes(body: HTMLElement) {
  const textNodes: Array<{ node: Text; start: number }> = [];
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let total = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || node.data.length === 0) continue;
    textNodes.push({ node, start: total });
    total += node.data.length;
  }
  return { textNodes, total };
}

export function supportsCssHighlightReveal(): boolean {
  return (
    typeof CSS !== "undefined" &&
    "highlights" in CSS &&
    typeof Highlight !== "undefined" &&
    typeof document !== "undefined"
  );
}

/**
 * Zero-reflow streaming text revealer using the CSS Custom Highlight API.
 * Markdown lays out once without extra DOM spans or React re-renders, while a 3-step alpha
 * feather glides across text nodes at a chunk-paced speed.
 */
export function createTimelineRevealer(scroller: HTMLElement) {
  const entries = new Map<string, ReplyRevealEntry>();
  /** Replies already shown to completion never re-dim when virtualized scroll remounts them. */
  const settledIds = new Set<string>();
  const highlights = supportsCssHighlightReveal()
    ? HIGHLIGHT_NAMES.map(() => new Highlight())
    : null;
  let rafId = 0;
  let lastFrameAt = 0;
  let activeReply: { readonly body: HTMLElement; readonly topInFlow: number } | null = null;

  const topInFlow = (body: HTMLElement) => body.getBoundingClientRect().top + scroller.scrollTop;

  const releaseBody = (entry: ReplyRevealEntry) => {
    if (!entry.body.hasAttribute("data-evie-reveal")) return;
    entry.body.removeAttribute("data-evie-reveal");
    entry.body.style.maxHeight = "";
  };

  const locateOffset = (
    entry: ReplyRevealEntry,
    offset: number,
  ): readonly [Text, number] | null => {
    const { textNodes } = entry;
    if (textNodes.length === 0) return null;
    let low = 0;
    let high = textNodes.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (textNodes[mid]!.start <= offset) low = mid;
      else high = mid - 1;
    }
    const match = textNodes[low];
    if (!match?.node.isConnected) return null;
    const localOffset = Math.max(0, offset - match.start);
    return [match.node, Math.min(match.node.data.length, localOffset)];
  };

  const makeRange = (entry: ReplyRevealEntry, from: number, to: number): Range | null => {
    const start = locateOffset(entry, Math.max(0, from));
    const end = locateOffset(entry, Math.min(entry.total, to));
    if (!start || !end) return null;
    const range = new Range();
    range.setStart(start[0], start[1]);
    range.setEnd(end[0], end[1]);
    return range;
  };

  const paintEntry = (entry: ReplyRevealEntry) => {
    if (!highlights || entry.total === 0) return;
    const cursor = Math.floor(entry.revealed);
    const step = REVEAL_FEATHER_CHARS / 3;
    const bands = [
      [cursor, entry.total],
      [cursor - step, cursor],
      [cursor - 2 * step, cursor - step],
      [cursor - 3 * step, cursor - 2 * step],
    ] as const;

    bands.forEach(([from, to], index) => {
      if (to <= 0 || from >= entry.total) return;
      const range = makeRange(entry, from, to);
      if (range) highlights[index]!.add(range);
    });

    const probeRange = makeRange(entry, Math.min(cursor, entry.total - 1), cursor + 1);
    const rect = probeRange?.getBoundingClientRect();
    if (rect && rect.height > 0) {
      const bottom = rect.bottom - entry.body.getBoundingClientRect().top + LINE_SLACK_PX;
      const descent = Math.ceil(bottom) - entry.bottomPx;
      if (descent > 0) {
        const maxSpeed = computeMaxDescentSpeed({
          remainingHeightPx: entry.body.scrollHeight - entry.bottomPx,
          finished: entry.finished,
        });
        entry.pauseSec = Math.max(0, entry.lineDurationSec);
        entry.lineDurationSec = entry.pauseSec + (entry.bottomPx > 0 ? descent / maxSpeed : 0);
        entry.bottomPx += descent;
      }
    }

    const nextMaxHeight = cursor >= entry.total ? "" : `${entry.bottomPx}px`;
    if (entry.body.style.maxHeight !== nextMaxHeight) {
      entry.body.style.maxHeight = nextMaxHeight;
    }
  };

  const paintAll = (): boolean => {
    if (!highlights) return false;
    for (const highlight of highlights) highlight.clear();
    let anyActive = false;
    for (const [id, entry] of entries) {
      if (entry.revealed >= entry.total + REVEAL_FEATHER_CHARS) {
        releaseBody(entry);
        if (entry.finished) {
          settledIds.add(id);
          entries.delete(id);
        }
      } else {
        anyActive = true;
        if (!entry.body.hasAttribute("data-evie-reveal")) {
          entry.body.dataset.evieReveal = "";
        }
        paintEntry(entry);
        activeReply = { body: entry.body, topInFlow: topInFlow(entry.body) };
      }
    }
    if (anyActive) {
      HIGHLIGHT_NAMES.forEach((name, index) => CSS.highlights.set(name, highlights[index]!));
    } else {
      for (const name of HIGHLIGHT_NAMES) CSS.highlights.delete(name);
    }
    scroller.toggleAttribute("data-evie-revealing", anyActive);
    return anyActive;
  };

  const tick = (now: number) => {
    const dt = Math.min(0.1, Math.max(0, now - lastFrameAt) / 1_000);
    lastFrameAt = now;
    for (const entry of entries.values()) {
      if (entry.revealed >= entry.total + REVEAL_FEATHER_CHARS) continue;
      entry.speed += (entry.targetSpeed - entry.speed) * (1 - Math.exp(-dt / 0.12));
      entry.pauseSec -= dt;
      entry.lineDurationSec -= dt;
      if (entry.pauseSec <= 0 || entry.revealed >= entry.total) {
        entry.revealed += entry.speed * dt;
      }
    }
    rafId = paintAll() ? requestAnimationFrame(tick) : 0;
  };

  const revealAllNow = () => {
    cancelAnimationFrame(rafId);
    rafId = 0;
    for (const [id, entry] of entries) {
      entry.revealed = entry.total + REVEAL_FEATHER_CHARS;
      releaseBody(entry);
      if (entry.finished) {
        settledIds.add(id);
        entries.delete(id);
      }
    }
    if (highlights) {
      for (const name of HIGHLIGHT_NAMES) CSS.highlights.delete(name);
    }
    scroller.removeAttribute("data-evie-revealing");
  };

  /** Immediately completes finished replies when the reader starts scrolling so text never dims mid-scroll. */
  const snapFinished = () => {
    let snapped = false;
    for (const [id, entry] of entries) {
      if (!entry.finished) continue;
      entry.revealed = entry.total + REVEAL_FEATHER_CHARS;
      releaseBody(entry);
      settledIds.add(id);
      entries.delete(id);
      snapped = true;
    }
    if (!snapped) return;
    if (!paintAll() && rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const sync = (state: TimelineMotionState) => {
    if (!highlights) return;
    if (!state.revealEnabled || !state.animate || document.hidden) {
      if (rafId !== 0 || scroller.hasAttribute("data-evie-revealing")) revealAllNow();
      if (!state.revealEnabled || !state.animate) return;
    }

    const now = performance.now();
    const replyNodes = [
      ...scroller.querySelectorAll<HTMLElement>('[data-message-role="assistant"]'),
    ].map((row) => ({
      id: row.dataset.timelineRowId,
      body: row.querySelector<HTMLElement>(".chat-markdown"),
    }));

    let changed = false;
    const seen = new Set<string>();
    for (const { id, body } of replyNodes) {
      if (id === undefined || !body) continue;
      const existing = entries.get(id);
      const finished = !body.hasAttribute("data-streaming");

      if (!existing) {
        if (settledIds.has(id) && finished) continue;
        const arrivedAt = state.arrivals.get(id);
        const isFreshArrival = arrivedAt !== undefined && now - arrivedAt < FRESH_ARRIVAL_MS;
        const shouldHideInitially =
          !settledIds.has(id) &&
          !document.hidden &&
          arrivedAt !== undefined &&
          (!finished || isFreshArrival);

        if (!shouldHideInitially && finished) {
          settledIds.add(id);
          continue;
        }

        const { textNodes, total } = collectTextNodes(body);
        seen.add(id);
        const initialSpeed = computeRevealSpeed({
          remainingChars: total,
          gapMs: null,
          finished,
        });
        entries.set(id, {
          body,
          textNodes,
          total,
          revealed: shouldHideInitially ? 0 : total + REVEAL_FEATHER_CHARS,
          speed: initialSpeed,
          targetSpeed: initialSpeed,
          receivedAt: now,
          finished,
          bottomPx: 0,
          lineDurationSec: 0,
          pauseSec: 0,
        });
        changed = true;
        continue;
      }

      seen.add(id);
      const { textNodes, total } = collectTextNodes(body);

      if (existing.body !== body) {
        releaseBody(existing);
        existing.body = body;
        existing.bottomPx = 0;
      }

      const grew = total > existing.total;
      if (grew || finished !== existing.finished) {
        if (grew) existing.revealed = Math.min(existing.revealed, existing.total);
        existing.targetSpeed = computeRevealSpeed({
          remainingChars: total - existing.revealed,
          gapMs: existing.receivedAt === null ? null : now - existing.receivedAt,
          finished,
        });
        if (grew) existing.receivedAt = now;
        existing.finished = finished;
      }
      existing.textNodes = textNodes;
      existing.total = total;
      if (document.hidden) existing.revealed = total + REVEAL_FEATHER_CHARS;
      changed = true;
    }

    for (const [id, entry] of entries) {
      if (seen.has(id)) continue;
      releaseBody(entry);
      if (entry.finished) settledIds.add(id);
      entries.delete(id);
    }

    if (!changed || !paintAll() || rafId !== 0) return;
    lastFrameAt = now;
    rafId = requestAnimationFrame(tick);
  };

  const onVisibilityChange = () => {
    if (document.hidden) revealAllNow();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  return {
    isActive: () => rafId !== 0,
    /** Whether earlier content shifted the active reply since the last painted frame. */
    wasPushed: () =>
      activeReply !== null &&
      activeReply.body.isConnected &&
      Math.abs(topInFlow(activeReply.body) - activeReply.topInFlow) >= 1,
    sync,
    snapFinished,
    forget: () => {
      revealAllNow();
      entries.clear();
      settledIds.clear();
      activeReply = null;
    },
    isOwnMutation: ({ type, target }: MutationRecord) =>
      type === "attributes" && target instanceof HTMLElement && target.matches(".chat-markdown"),
    stop: () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      revealAllNow();
    },
  };
}
