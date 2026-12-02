import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import "./evie-streaming-reveal.css";
import {
  createMarkdownStream,
  createRevealer,
  splitStreamingRevealBlocks,
  type RevealClock,
  type Revealer,
  type StreamingRevealBlockDescriptor,
} from "./streamingTextReveal";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onStoreChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const media = window.matchMedia(REDUCED_MOTION_QUERY);
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", onStoreChange);
    return () => media.removeEventListener("change", onStoreChange);
  }
  return () => {};
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function getReducedMotionServerSnapshot(): boolean {
  return false;
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );
}

interface SeededState {
  readonly textAtMount: string;
  readonly settledStarts: ReadonlySet<number>;
  readonly tailStart: number | null;
  readonly tailLength: number;
}

function computeSeededState(textAtMount: string): SeededState {
  if (textAtMount.length === 0) {
    return {
      textAtMount,
      settledStarts: new Set<number>(),
      tailStart: null,
      tailLength: 0,
    };
  }
  const initialBlocks = splitStreamingRevealBlocks(textAtMount);
  const settledStarts = new Set<number>();
  for (let i = 0; i < initialBlocks.length - 1; i += 1) {
    settledStarts.add(initialBlocks[i]!.start);
  }
  const last = initialBlocks.at(-1);
  return {
    textAtMount,
    settledStarts,
    tailStart: last ? last.start : null,
    tailLength: last ? last.source.length : 0,
  };
}

function hasOnlySeededContent(block: StreamingRevealBlockDescriptor, seeded: SeededState): boolean {
  if (seeded.tailStart !== block.start) return false;
  if (block.source.length <= seeded.tailLength) return true;
  return block.source.slice(seeded.tailLength).trim().length === 0;
}

function countCharsAfterBlock(
  blocks: ReadonlyArray<StreamingRevealBlockDescriptor>,
  currentIndex: number,
): number {
  let total = 0;
  for (let i = currentIndex + 1; i < blocks.length; i += 1) {
    if (blocks[i]!.kind === "reveal") {
      total += blocks[i]!.source.length;
    }
  }
  return total;
}

interface RevealBlockHostProps {
  readonly source: string;
  readonly initialFlushLength: number;
  readonly blockClosed: boolean;
  readonly globalEnded: boolean;
  readonly queuedBehindChars: number;
  readonly clockRef: RefObject<RevealClock>;
  readonly lineBreaks: boolean;
  readonly headingLevelOffset: number;
  readonly onTextDone: () => void;
  readonly onSettled: () => void;
  readonly onFallbackToMarkdown: () => void;
}

function RevealBlockHost({
  source,
  initialFlushLength,
  blockClosed,
  globalEnded,
  queuedBehindChars,
  clockRef,
  lineBreaks,
  headingLevelOffset,
  onTextDone,
  onSettled,
  onFallbackToMarkdown,
}: RevealBlockHostProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const machineRef = useRef<Revealer | null>(null);
  const initializedRef = useRef(false);
  const fedSourceRef = useRef("");
  const extraPendingRef = useRef(queuedBehindChars);
  const globalEndedRef = useRef(globalEnded);
  const reportedTextDoneRef = useRef(false);
  const reportedSettledRef = useRef(false);

  const notifyTextDone = useEffectEvent(onTextDone);
  const notifySettled = useEffectEvent(onSettled);
  const notifyFallback = useEffectEvent(onFallbackToMarkdown);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the imperative DOM revealer and requestAnimationFrame loop bound to hostRef
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    host.replaceChildren();
    initializedRef.current = false;
    fedSourceRef.current = "";
    reportedTextDoneRef.current = false;
    reportedSettledRef.current = false;

    const decoder = createMarkdownStream(host, {
      lineBreaks,
      headingLevelOffset,
    });
    const revealer = createRevealer(host, {
      decoder,
      clock: clockRef.current,
      getExtraPending: () => extraPendingRef.current,
      isGlobalEnded: () => globalEndedRef.current,
      onFrame(frame) {
        if (frame.textDone && !reportedTextDoneRef.current) {
          reportedTextDoneRef.current = true;
          notifyTextDone();
        }
        if (frame.done && !reportedSettledRef.current) {
          reportedSettledRef.current = true;
          notifySettled();
        }
      },
    });
    machineRef.current = revealer;
    return () => {
      revealer.dispose();
      machineRef.current = null;
      host.replaceChildren();
      initializedRef.current = false;
      fedSourceRef.current = "";
    };
  }, [clockRef, headingLevelOffset, lineBreaks]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes incremental text chunks and end-of-block signals into the imperative DOM revealer
  useEffect(() => {
    extraPendingRef.current = queuedBehindChars;
    globalEndedRef.current = globalEnded;
    const machine = machineRef.current;
    if (!machine) return;

    if (!initializedRef.current) {
      initializedRef.current = true;
      const clampedFlush = Math.min(initialFlushLength, source.length);
      if (clampedFlush > 0) {
        machine.push(source.slice(0, clampedFlush));
        machine.flush();
      }
      const delta = source.slice(clampedFlush);
      if (delta.length > 0) {
        machine.push(delta);
      }
      fedSourceRef.current = source;
    } else if (source !== fedSourceRef.current) {
      if (source.startsWith(fedSourceRef.current)) {
        machine.push(source.slice(fedSourceRef.current.length));
        fedSourceRef.current = source;
      } else if (fedSourceRef.current.startsWith(source)) {
        let trimmedCount = 0;
        for (const _ch of fedSourceRef.current.slice(source.length)) trimmedCount += 1;
        if (machine.trimPendingTail(trimmedCount)) {
          fedSourceRef.current = source;
        } else {
          notifyFallback();
          return;
        }
      } else {
        notifyFallback();
        return;
      }
    }

    if (blockClosed) {
      machine.end();
    }
  }, [blockClosed, globalEnded, initialFlushLength, queuedBehindChars, source]);

  return <div ref={hostRef} data-evie-reveal-block="" />;
}

interface StreamingRevealMarkdownProps {
  readonly text: string;
  /** Text already on screen before this mount (a remount); new replies pass "" so their first chunk animates too. */
  readonly shownText: string;
  readonly isStreaming: boolean;
  readonly lineBreaks: boolean;
  readonly headingLevelOffset: number;
  readonly renderMarkdownBlock: (source: string, cache: boolean, key: string) => ReactNode;
}

export function StreamingRevealMarkdown({
  text,
  shownText,
  isStreaming,
  lineBreaks,
  headingLevelOffset,
  renderMarkdownBlock,
}: StreamingRevealMarkdownProps) {
  const [seeded] = useState<SeededState>(() => computeSeededState(shownText));
  const [settledStarts, setSettledStarts] = useState<ReadonlySet<number>>(
    () => seeded.settledStarts,
  );
  const [textDoneStarts, setTextDoneStarts] = useState<ReadonlySet<number>>(
    () => seeded.settledStarts,
  );
  const clockRef = useRef<RevealClock>({ t0: null });

  const markTextDone = (start: number) => {
    setTextDoneStarts((previous) => {
      if (previous.has(start)) return previous;
      const next = new Set(previous);
      next.add(start);
      return next;
    });
  };

  const markSettled = (start: number) => {
    setTextDoneStarts((previous) => {
      if (previous.has(start)) return previous;
      const next = new Set(previous);
      next.add(start);
      return next;
    });
    setSettledStarts((previous) => {
      if (previous.has(start)) return previous;
      const next = new Set(previous);
      next.add(start);
      return next;
    });
  };

  const blocks = splitStreamingRevealBlocks(text);

  const isBlockAlreadySettled = (block: StreamingRevealBlockDescriptor, index: number): boolean => {
    if (block.kind === "markdown") return true;
    if (settledStarts.has(block.start)) return true;
    // A remounted tail that gained no new prose stays directly on formal Markdown.
    if (hasOnlySeededContent(block, seeded) && (index < blocks.length - 1 || !isStreaming)) {
      return true;
    }
    return false;
  };

  // Once streaming finishes and every reveal block has drained, hand the full text back to one
  // MarkdownSource so document-wide heading slugs, reference links, and footnotes match stock rendering.
  const allDrained =
    !isStreaming && blocks.every((block, index) => isBlockAlreadySettled(block, index));
  if (allDrained) {
    return <>{renderMarkdownBlock(text, true, "final")}</>;
  }

  let cursor = blocks.length;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    if (block.kind === "markdown") {
      if (i === blocks.length - 1 && isStreaming) {
        cursor = i;
        break;
      }
      continue;
    }
    if (isBlockAlreadySettled(block, i) || textDoneStarts.has(block.start)) {
      continue;
    }
    // Wait without spawning spans while the remounted tail still equals the mounted snapshot.
    if (hasOnlySeededContent(block, seeded) && text === seeded.textAtMount) {
      cursor = i;
      break;
    }
    cursor = i;
    break;
  }

  const visibleCount = Math.min(blocks.length, cursor + 1);

  return (
    <>
      {blocks.slice(0, visibleCount).map((block, index) => {
        const blockKey = `r-${block.start}`;
        const isLast = index === blocks.length - 1;
        if (block.kind === "markdown") {
          return renderMarkdownBlock(block.source, !isStreaming || !isLast, blockKey);
        }
        if (isBlockAlreadySettled(block, index)) {
          return renderMarkdownBlock(block.source, true, blockKey);
        }
        if (hasOnlySeededContent(block, seeded)) {
          return renderMarkdownBlock(block.source, false, blockKey);
        }
        const initialFlushLength = seeded.tailStart === block.start ? seeded.tailLength : 0;
        return (
          <RevealBlockHost
            key={blockKey}
            source={block.source}
            initialFlushLength={initialFlushLength}
            blockClosed={!isLast || !isStreaming}
            globalEnded={!isStreaming}
            queuedBehindChars={countCharsAfterBlock(blocks, index)}
            clockRef={clockRef}
            lineBreaks={lineBreaks}
            headingLevelOffset={headingLevelOffset}
            onTextDone={() => markTextDone(block.start)}
            onSettled={() => markSettled(block.start)}
            onFallbackToMarkdown={() => markSettled(block.start)}
          />
        );
      })}
    </>
  );
}
