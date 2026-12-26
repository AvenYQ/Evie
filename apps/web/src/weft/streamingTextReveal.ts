export const REVEAL_RATE = 40;
export const REVEAL_RAMP_MS = 700;
export const REVEAL_MAX_BOOST = 6;
const REVEAL_BACKLOG_THRESHOLD_SEC = 0.8;
const REVEAL_BACKLOG_SLOPE = 0.9;
const REVEAL_SLOW_TAIL_CHARS = 6;
const REVEAL_SLOW_FLOOR = 0.25;
const REVEAL_SETTLE_MS = 440;
const REVEAL_SETTLE_GRACE_MS = 300;
const MAX_LINK_LABEL_LOOKAHEAD = 120;
const CJK_CLOSING_PUNCT_PATTERN = /^[，。！？；：、）》」】”’]$/;

type RevealBlockKind = "reveal" | "markdown";

export interface StreamingRevealBlockDescriptor {
  readonly start: number;
  readonly end: number;
  readonly source: string;
  readonly kind: RevealBlockKind;
}

export interface RevealClock {
  t0: number | null;
}

interface RevealToken {
  readonly ch: string;
  readonly el: HTMLElement;
}

type MarkdownStreamTakeResult = RevealToken | "hold" | "skip" | null;

interface MarkdownStreamDecoder {
  feed(text: string): void;
  take(): MarkdownStreamTakeResult;
  readonly pending: number;
  finish(): void;
  resume(): void;
  /** Drops unrendered tail characters when a split boundary peels a held fence prefix into the next block. */
  trimPendingTail(count: number): boolean;
}

interface MarkdownStreamOptions {
  readonly lineBreaks?: boolean | undefined;
  readonly headingLevelOffset?: number | undefined;
}

interface RevealFrameState {
  readonly active: number;
  readonly revealed: number;
  readonly queued: number;
  readonly textDone: boolean;
  readonly done: boolean;
}

interface RevealerOptions {
  readonly rate?: number | undefined;
  readonly rampMs?: number | undefined;
  readonly maxBoost?: number | undefined;
  readonly decoder?: MarkdownStreamDecoder | null | undefined;
  readonly clock?: RevealClock | undefined;
  readonly getExtraPending?: (() => number) | undefined;
  readonly isGlobalEnded?: (() => boolean) | undefined;
  readonly onFrame?: ((frame: RevealFrameState) => void) | undefined;
}

export interface Revealer {
  push(chunk: string): void;
  end(): void;
  flush(): void;
  trimPendingTail(count: number): boolean;
  dispose(): void;
}

const FENCE_OPENER_PATTERN = /^ {0,3}(`{3,}(?![^`\n]*`)|~{3,})/;
const INSIGHT_OPEN_PATTERN = /^( {0,3})(`?)★ Insight[ \t]+─{3,}\2[ \t]*$/u;
const INSIGHT_CLOSE_PATTERN = /^( {0,3})(`?)─{3,}\2[ \t]*$/u;
const DISPLAY_MATH_OPEN_PATTERN = /^ {0,3}\$\$[ \t]*$/;
const DIRECTIVE_OPEN_PATTERN = /^ {0,3}:{3,}[^:\n]*$/;
const DIRECTIVE_CLOSE_PATTERN = /^ {0,3}:{3,}[ \t]*$/;
const INDENTED_CONTINUATION_PATTERN = /^[ \t]/;

const COMPLEX_BLOCK_PATTERNS: ReadonlyArray<RegExp> = [
  /^[ \t]{0,3}(?:`{3,}(?![^`\n]*`)|~{3,})/m,
  /^[ \t]{0,3}`?★ Insight[ \t]+─{3,}/mu,
  /^[ \t]{0,3}>/m,
  /^[ \t]*\|/m,
  /^[ \t]*:?-{3,}:?[ \t]*\|/m,
  /^[ \t]{0,3}\d{1,9}[.)][ \t]/m,
  /^[ \t]{0,3}[-*+][ \t]+\[[ xX]\]/m,
  /^[ \t]{2,}[-*+][ \t]/m,
  /^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|=+)[ \t]*$/m,
  /^[ \t]{0,3}<[A-Za-z!?/]/m,
  /^[ \t]{0,3}(?::::|\$\$)/m,
  /^[ \t]{0,3}\[[^\]\n]+\]:|\[\^/m,
  /^(?: {4}|\t)\S/m,
  /!\[/,
];

export function classifyRevealBlock(source: string): RevealBlockKind {
  if (source.trim().length === 0) return "markdown";
  for (const pattern of COMPLEX_BLOCK_PATTERNS) {
    if (pattern.test(source)) return "markdown";
  }
  return "reveal";
}

/**
 * Splits streamed markdown monotonically at top-level block boundaries so completed prose blocks
 * can settle into full Markdown while fences, tables, and callouts stay on MarkdownSource.
 */
export function splitStreamingRevealBlocks(
  text: string,
): ReadonlyArray<StreamingRevealBlockDescriptor> {
  if (text.length === 0) return [];
  const blocks: Array<StreamingRevealBlockDescriptor> = [];
  let blockStart = 0;
  let blockHasContent = false;
  let afterBlankLine = false;
  let fence: { char: string; length: number } | null = null;
  let insightIndent: string | null = null;
  let inDisplayMath = false;
  let inDirective = false;

  const pushBlock = (end: number) => {
    if (end <= blockStart) return;
    const source = text.slice(blockStart, end);
    blocks.push({
      start: blockStart,
      end,
      source,
      kind: classifyRevealBlock(source),
    });
    blockStart = end;
    blockHasContent = false;
    afterBlankLine = false;
  };

  let cursor = 0;
  while (cursor < text.length) {
    const newlineIdx = text.indexOf("\n", cursor);
    const lineEnd = newlineIdx === -1 ? text.length : newlineIdx + 1;
    const rawLine =
      newlineIdx === -1
        ? text.slice(cursor)
        : text.slice(cursor, text[newlineIdx - 1] === "\r" ? newlineIdx - 1 : newlineIdx);
    const trimmed = rawLine.trim();

    if (fence !== null) {
      const closeOpener = FENCE_OPENER_PATTERN.exec(rawLine)?.[1];
      if (
        closeOpener &&
        closeOpener[0] === fence.char &&
        closeOpener.length >= fence.length &&
        trimmed === closeOpener
      ) {
        fence = null;
      }
      blockHasContent = true;
      cursor = lineEnd;
      continue;
    }

    if (insightIndent !== null) {
      if (INSIGHT_CLOSE_PATTERN.exec(rawLine)?.[1] === insightIndent) {
        insightIndent = null;
      }
      blockHasContent = true;
      cursor = lineEnd;
      continue;
    }

    if (inDisplayMath) {
      if (DISPLAY_MATH_OPEN_PATTERN.test(rawLine)) {
        inDisplayMath = false;
      }
      blockHasContent = true;
      cursor = lineEnd;
      continue;
    }

    if (inDirective) {
      if (DIRECTIVE_CLOSE_PATTERN.test(rawLine)) {
        inDirective = false;
      }
      blockHasContent = true;
      cursor = lineEnd;
      continue;
    }

    if (trimmed.length === 0) {
      if (blockHasContent) afterBlankLine = true;
      cursor = lineEnd;
      continue;
    }

    const opener = FENCE_OPENER_PATTERN.exec(rawLine)?.[1];
    const insightMatch = INSIGHT_OPEN_PATTERN.exec(rawLine);
    const opensDisplayMath = DISPLAY_MATH_OPEN_PATTERN.test(rawLine);
    const opensDirective = DIRECTIVE_OPEN_PATTERN.test(rawLine);
    const opensCompound =
      opener !== undefined || insightMatch !== null || opensDisplayMath || opensDirective;

    if (
      blockHasContent &&
      (opensCompound || (afterBlankLine && !INDENTED_CONTINUATION_PATTERN.test(rawLine)))
    ) {
      pushBlock(cursor);
    }

    if (opener !== undefined) {
      fence = { char: opener[0]!, length: opener.length };
    } else if (insightMatch !== null) {
      insightIndent = insightMatch[1] ?? "";
    } else if (opensDisplayMath) {
      inDisplayMath = true;
    } else if (opensDirective) {
      inDirective = true;
    }

    blockHasContent = true;
    afterBlankLine = false;
    cursor = lineEnd;
  }

  pushBlock(text.length);
  return blocks;
}

function smoothstep(edge: number): number {
  return edge * edge * (3 - 2 * edge);
}

export function computeRevealSpeed(input: {
  readonly elapsedMs: number;
  readonly pendingChars: number;
  readonly ended: boolean;
  readonly rate?: number | undefined;
  readonly rampMs?: number | undefined;
  readonly maxBoost?: number | undefined;
}): number {
  const rate = input.rate ?? REVEAL_RATE;
  const rampMs = input.rampMs ?? REVEAL_RAMP_MS;
  const maxBoost = input.maxBoost ?? REVEAL_MAX_BOOST;
  const e = Math.min(1, Math.max(0, input.elapsedMs / rampMs));
  let speed = rate * (0.35 + 0.65 * smoothstep(e));
  const backlog = input.pendingChars / rate;
  if (backlog > REVEAL_BACKLOG_THRESHOLD_SEC) {
    speed *= Math.min(
      maxBoost,
      1 + (backlog - REVEAL_BACKLOG_THRESHOLD_SEC) * REVEAL_BACKLOG_SLOPE,
    );
  }
  const slow = input.ended
    ? 1
    : Math.min(1, input.pendingChars / REVEAL_SLOW_TAIL_CHARS + REVEAL_SLOW_FLOOR);
  return speed * slow;
}

const HEADING_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
const LINE_MARKERS: ReadonlyArray<
  readonly [string, "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "li", number]
> = [
  ["###### ", "h6", 6],
  ["##### ", "h5", 5],
  ["#### ", "h4", 4],
  ["### ", "h3", 3],
  ["## ", "h2", 2],
  ["# ", "h1", 1],
  ["- ", "li", 0],
  ["* ", "li", 0],
];

const PENDING_FENCE_PREFIX_PATTERN = /^ {0,3}(?:`{1,2}|~{1,2})$/;

export function createMarkdownStream(
  root: HTMLElement,
  options: MarkdownStreamOptions = {},
): MarkdownStreamDecoder {
  const lineBreaks = options.lineBreaks ?? false;
  const headingLevelOffset = options.headingLevelOffset ?? 0;

  let raw: Array<string> = [];
  let head = 0;
  let block: HTMLElement | null = null;
  let blockIsHeading = false;
  let list: HTMLElement | null = null;
  let inline: HTMLElement | null = null;
  let inlineKind: "code" | "strong" | null = null;
  let linkEl: HTMLElement | null = null;
  let linkLabelRemaining = 0;
  let skipLinkCloseChar: ")" | "]" | null = null;
  let skipParenDepth = 0;
  let lineStart = true;
  let strict = true;

  const remaining = () => raw.length - head;
  const peek = (offset = 0) => raw[head + offset];
  const shift = () => {
    const ch = raw[head]!;
    head += 1;
    if (head >= 256 && head * 2 >= raw.length) {
      raw = raw.slice(head);
      head = 0;
    }
    return ch;
  };
  const drop = (count: number) => {
    head += count;
    if (head >= 256 && head * 2 >= raw.length) {
      raw = raw.slice(head);
      head = 0;
    }
  };
  const peekSlice = (maxLen: number) => raw.slice(head, head + maxLen).join("");

  const make = (tag: string) => document.createElement(tag);

  const closeLink = () => {
    linkEl = null;
    linkLabelRemaining = 0;
  };
  const closeInline = () => {
    closeLink();
    inline = null;
    inlineKind = null;
  };
  const closeBlock = () => {
    closeInline();
    block = null;
    blockIsHeading = false;
  };
  const closeList = () => {
    closeBlock();
    list = null;
  };
  const openBlock = (tag: string, headingLevel = 0) => {
    closeBlock();
    const node = make(tag);
    if (headingLevel > 0 && headingLevelOffset > 0) {
      node.setAttribute("aria-level", String(Math.min(headingLevel + headingLevelOffset, 6)));
    }
    (list ?? root).appendChild(node);
    block = node;
    blockIsHeading = headingLevel > 0;
  };
  const openItem = () => {
    closeBlock();
    if (!list) {
      list = make("ul");
      root.appendChild(list);
    }
    const li = make("li");
    list.appendChild(li);
    block = li;
    blockIsHeading = false;
  };

  const nextLineMarkerLookahead = (offset: number): "match" | "hold" | false => {
    const slice = raw.slice(head + offset, head + offset + 8).join("");
    const rem = raw.length - (head + offset);
    if (rem <= 0) return strict ? "hold" : false;
    const isBoldStart = slice.startsWith("**");
    for (const [marker] of LINE_MARKERS) {
      if (isBoldStart && marker === "* ") continue;
      if (slice.startsWith(marker)) return "match";
      if (strict && rem < marker.length && marker.startsWith(slice)) return "hold";
    }
    if (strict && rem <= 5 && PENDING_FENCE_PREFIX_PATTERN.test(slice)) return "hold";
    return false;
  };

  const matchLineMarker = (): "hold" | "skip" | false => {
    const headText = peekSlice(8);
    // Double asterisk starts bold text rather than a bullet list item.
    const isBoldStart = headText.startsWith("**");
    for (const [marker, tag, headingLevel] of LINE_MARKERS) {
      if (isBoldStart && marker === "* ") continue;
      if (headText.startsWith(marker)) {
        drop(marker.length);
        if (tag === "li") openItem();
        else {
          list = null;
          openBlock(HEADING_TAGS[headingLevel - 1]!, headingLevel);
        }
        lineStart = false;
        return "skip";
      }
      if (strict && remaining() > 0 && remaining() < marker.length && marker.startsWith(headText)) {
        return "hold";
      }
    }
    // Hold 1-2 leading backticks or tildes at stream end until we know whether a fence opens.
    if (
      strict &&
      remaining() > 0 &&
      remaining() <= 5 &&
      PENDING_FENCE_PREFIX_PATTERN.test(headText)
    ) {
      return "hold";
    }
    return false;
  };

  const tryOpenLink = (): "hold" | "skip" | false => {
    const limit = Math.min(raw.length, head + MAX_LINK_LABEL_LOOKAHEAD);
    let closeBracket = -1;
    for (let idx = head + 1; idx < limit; idx += 1) {
      const ch = raw[idx];
      if (ch === "\n" || ch === "[") return false;
      if (ch === "]") {
        closeBracket = idx;
        break;
      }
    }
    if (closeBracket === -1) {
      if (strict && raw.length - head < MAX_LINK_LABEL_LOOKAHEAD) return "hold";
      return false;
    }
    if (closeBracket + 1 >= raw.length) {
      return strict ? "hold" : false;
    }
    const opener = raw[closeBracket + 1];
    if (opener !== "(" && opener !== "[") return false;
    const labelLen = closeBracket - (head + 1);
    if (labelLen <= 0) return false;
    // Consume '[' and stream only the visible label into a styled inline span.
    shift();
    const span = make("span");
    span.dataset.evieRevealLink = "";
    (inline ?? block ?? root).appendChild(span);
    linkEl = span;
    linkLabelRemaining = labelLen;
    skipLinkCloseChar = opener === "(" ? ")" : "]";
    skipParenDepth = 0;
    return "skip";
  };

  return {
    feed(text) {
      for (const ch of text) raw.push(ch);
    },
    take(): MarkdownStreamTakeResult {
      if (remaining() === 0) return null;

      if (skipLinkCloseChar !== null && linkLabelRemaining === 0) {
        while (remaining() > 0) {
          const next = peek();
          if (next === "\n") {
            skipLinkCloseChar = null;
            skipParenDepth = 0;
            return "skip";
          }
          const consumed = shift();
          if (skipParenDepth === 0) {
            // First consume ']' then '(' or '[' before scanning the destination.
            if (consumed === "]") continue;
            if (
              (skipLinkCloseChar === ")" && consumed === "(") ||
              (skipLinkCloseChar === "]" && consumed === "[")
            ) {
              skipParenDepth = 1;
              continue;
            }
            skipLinkCloseChar = null;
            return "skip";
          }
          if (skipLinkCloseChar === ")" && consumed === "(") {
            skipParenDepth += 1;
          } else if (consumed === skipLinkCloseChar) {
            skipParenDepth -= 1;
            if (skipParenDepth <= 0) {
              skipLinkCloseChar = null;
              skipParenDepth = 0;
              return "skip";
            }
          }
        }
        return strict ? "hold" : null;
      }

      if (lineStart) {
        if (peek() === "\r") {
          shift();
          return "skip";
        }
        const marker = matchLineMarker();
        if (marker === "hold") return "hold";
        if (marker === "skip") return "skip";
        if (peek() === "\n") {
          shift();
          closeList();
          return "skip";
        }
        if (block === null) openBlock("p");
        lineStart = false;
      }

      if (linkLabelRemaining > 0) {
        const ch = shift();
        linkLabelRemaining -= 1;
        const target = linkEl ?? inline ?? block ?? root;
        if (linkLabelRemaining === 0) linkEl = null;
        return { ch, el: target };
      }

      if (peek() === "\r") {
        shift();
        return "skip";
      }

      if (peek() === "\n") {
        if (blockIsHeading) {
          shift();
          closeBlock();
          lineStart = true;
          return "skip";
        }
        // Hold a trailing newline until we know if a blank line or new block marker follows.
        if (strict && remaining() === 1) return "hold";
        const nextLine = peek(1);
        if (nextLine === "\n" || nextLine === "\r" || nextLine === undefined) {
          shift();
          lineStart = true;
          closeInline();
          return "skip";
        }
        const markerAhead = nextLineMarkerLookahead(1);
        if (markerAhead === "hold") return "hold";
        shift();
        lineStart = true;
        closeInline();
        if (markerAhead === "match") {
          return "skip";
        }
        if (lineBreaks && block !== null) {
          block.appendChild(make("br"));
          return "skip";
        }
        return { ch: "\n", el: block ?? root };
      }

      const c = shift();

      if (c === "`") {
        if (inlineKind === "code") closeInline();
        else {
          closeInline();
          inline = make("code");
          (block ?? root).appendChild(inline);
          inlineKind = "code";
        }
        return "skip";
      }

      if (inlineKind !== "code") {
        if (c === "*") {
          if (peek() === "*") {
            shift();
            if (inlineKind === "strong") closeInline();
            else {
              closeInline();
              inline = make("strong");
              (block ?? root).appendChild(inline);
              inlineKind = "strong";
            }
            return "skip";
          }
          if (strict && remaining() === 0) {
            head -= 1;
            return "hold";
          }
        }

        if (c === "[") {
          head -= 1;
          const linkResult = tryOpenLink();
          if (linkResult === "hold") return "hold";
          if (linkResult === "skip") return "skip";
          shift();
        }
      }

      // Attach trailing CJK closing punctuation already in the buffer to the preceding char
      // so punctuation never pops in as an orphaned blurred glyph.
      let tokenText = c;
      if (inlineKind !== "code" && c !== " " && c !== "\t" && c !== "\n") {
        while (remaining() > 0) {
          const next = peek();
          if (next === undefined || !CJK_CLOSING_PUNCT_PATTERN.test(next)) break;
          tokenText += shift();
        }
      }

      return { ch: tokenText, el: inline ?? block ?? root };
    },
    get pending() {
      return remaining();
    },
    finish() {
      strict = false;
    },
    resume() {
      strict = true;
    },
    trimPendingTail(count) {
      if (count <= 0) return true;
      if (count > remaining()) return false;
      raw.length -= count;
      return true;
    },
  };
}

interface ActiveRevealSpan {
  readonly span: HTMLSpanElement;
  readonly host: HTMLElement;
  readonly ch: string;
  readonly deadline: number;
}

function isSelectionInsideNode(node: Node): boolean {
  if (typeof window === "undefined") return false;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return false;
  try {
    return selection.containsNode(node, true);
  } catch {
    return false;
  }
}

export function createRevealer(el: HTMLElement, options: RevealerOptions = {}): Revealer {
  const rate = options.rate ?? REVEAL_RATE;
  const rampMs = options.rampMs ?? REVEAL_RAMP_MS;
  const maxBoost = options.maxBoost ?? REVEAL_MAX_BOOST;
  const decoder = options.decoder ?? null;
  const clock = options.clock;
  const getExtraPending = options.getExtraPending;
  const isGlobalEnded = options.isGlobalEnded;
  const onFrame = options.onFrame;

  const queue: Array<RevealToken> = [];
  let queueHead = 0;
  let acc = 0;
  let localT0: number | null = null;
  let last: number | null = null;
  let ended = false;
  let held = false;
  let raf = 0;
  let disposed = false;
  let active = 0;
  let revealed = 0;
  const dirty = new Set<HTMLElement>();
  const activeSpans = new Map<HTMLSpanElement, ActiveRevealSpan>();

  const pending = () => (decoder ? decoder.pending : queue.length - queueHead);

  const compact = () => {
    if (dirty.size === 0) return;
    for (const node of dirty) {
      if (!node.isConnected) {
        dirty.delete(node);
        continue;
      }
      if (isSelectionInsideNode(node)) continue;
      node.normalize();
      dirty.delete(node);
    }
  };

  const settleSpan = (span: HTMLSpanElement) => {
    const entry = activeSpans.get(span);
    if (!entry) return;
    activeSpans.delete(span);
    active -= 1;
    if (entry.span.isConnected) {
      entry.span.replaceWith(document.createTextNode(entry.ch));
      dirty.add(entry.host);
    }
    if (raf === 0) compact();
    if (ended && pending() === 0 && active === 0 && !disposed) {
      kick();
    }
  };

  const put = (item: RevealToken, delayMs: number, frameNow: number) => {
    const host = item.el;
    if (item.ch === " " || item.ch === "\n" || item.ch === "\t") {
      host.appendChild(document.createTextNode(item.ch));
      dirty.add(host);
      return;
    }
    const span = document.createElement("span");
    span.className = "dsr_tk";
    span.textContent = item.ch;
    span.style.animationDelay = `${delayMs}ms, ${delayMs}ms`;
    span.addEventListener("animationend", (event) => {
      if (event.animationName !== "dsrFade") return;
      settleSpan(span);
    });
    span.addEventListener("animationcancel", () => {
      settleSpan(span);
    });
    activeSpans.set(span, {
      span,
      host,
      ch: item.ch,
      deadline: frameNow + REVEAL_SETTLE_MS + Math.min(0, delayMs) + REVEAL_SETTLE_GRACE_MS,
    });
    active += 1;
    host.appendChild(span);
  };

  const expireStaleSpans = (frameNow: number) => {
    if (activeSpans.size === 0) return;
    for (const entry of activeSpans.values()) {
      if (frameNow >= entry.deadline) {
        settleSpan(entry.span);
      }
    }
  };

  const shiftQueue = (): RevealToken | null => {
    if (queueHead >= queue.length) return null;
    const item = queue[queueHead]!;
    queueHead += 1;
    if (queueHead >= 256 && queueHead * 2 >= queue.length) {
      queue.splice(0, queueHead);
      queueHead = 0;
    }
    return item;
  };

  const step = (frameNow: number) => {
    raf = 0;
    if (disposed) return;

    const currentT0 = clock ? (clock.t0 ??= frameNow) : (localT0 ??= frameNow);
    const prevLast = last ?? frameNow;
    const dt = Math.min(0.05, Math.max(0, (frameNow - prevLast) / 1000));
    last = frameNow;

    const totalPending = pending() + (getExtraPending?.() ?? 0);
    const effectiveEnded = ended && (isGlobalEnded ? isGlobalEnded() : true);
    const v = computeRevealSpeed({
      elapsedMs: frameNow - currentT0,
      pendingChars: totalPending,
      ended: effectiveEnded,
      rate,
      rampMs,
      maxBoost,
    });
    acc += v * dt;

    held = false;
    while (acc >= 1) {
      const item = decoder ? decoder.take() : shiftQueue();
      if (item === null) {
        acc = 0;
        break;
      }
      if (item === "hold") {
        held = true;
        acc = 0;
        break;
      }
      if (item === "skip") continue;
      acc -= 1;
      put(item, Math.round(-(acc / Math.max(v, 1e-6)) * 1000), frameNow);
      revealed += 1;
    }

    expireStaleSpans(frameNow);
    compact();

    const textDone = ended && pending() === 0;
    const done = textDone && active === 0;
    if (onFrame) onFrame({ active, revealed, queued: pending(), textDone, done });

    if ((!held && pending() > 0) || (ended && active > 0)) {
      raf = requestAnimationFrame(step);
    }
  };

  const kick = () => {
    if (raf === 0 && !disposed) raf = requestAnimationFrame(step);
  };

  return {
    push(chunk) {
      if (!chunk || disposed) return;
      held = false;
      if (decoder) decoder.feed(chunk);
      else for (const ch of chunk) queue.push({ ch, el });
      kick();
    },
    end() {
      if (ended || disposed) return;
      ended = true;
      held = false;
      if (decoder) decoder.finish();
      kick();
    },
    flush() {
      if (raf !== 0) cancelAnimationFrame(raf);
      raf = 0;
      acc = 0;
      for (;;) {
        const item = decoder ? decoder.take() : shiftQueue();
        if (item === null || item === "hold") break;
        if (item === "skip") continue;
        item.el.appendChild(document.createTextNode(item.ch));
        dirty.add(item.el);
        revealed += 1;
      }
      compact();
    },
    trimPendingTail(count) {
      if (count <= 0) return true;
      if (decoder) return decoder.trimPendingTail(count);
      if (count > queue.length - queueHead) return false;
      queue.length -= count;
      return true;
    },
    dispose() {
      disposed = true;
      if (raf !== 0) cancelAnimationFrame(raf);
      raf = 0;
      activeSpans.clear();
      dirty.clear();
      active = 0;
    },
  };
}
