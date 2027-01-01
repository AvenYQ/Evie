import {
  workEntriesViewedImages,
  type ViewedImage,
} from "@t3tools/client-runtime/work-log/presentation";
import type { ToolCallVisibility } from "@t3tools/contracts/settings";

import {
  timelineEntryRunId,
  type MessagesTimelineRow,
} from "../components/chat/MessagesTimeline.logic";
import type { TimelineEntry, WorkLogEntry } from "../session-logic";

export interface InlineViewedImagesResult {
  readonly rows: MessagesTimelineRow[];
  readonly viewedImagesByRowId: ReadonlyMap<string, ReadonlyArray<ViewedImage>>;
}

const EMPTY_IMAGES_MAP: ReadonlyMap<string, ReadonlyArray<ViewedImage>> = new Map();

/**
 * Folds standalone `viewed-images` timeline rows onto the trailing edge of the work row that
 * read them, and attaches completed viewed images to collapsed `turn-fold` headers so read
 * screenshots stay one click away without adding extra vertical rows.
 */
export function inlineViewedImageRows(input: {
  readonly rows: MessagesTimelineRow[];
  readonly timelineEntries: ReadonlyArray<TimelineEntry>;
  readonly toolCallVisibility?: ToolCallVisibility | undefined;
  readonly enabled: boolean;
}): InlineViewedImagesResult {
  const { rows, timelineEntries, toolCallVisibility = "showAll", enabled } = input;
  if (!enabled || rows.length === 0) {
    return { rows, viewedImagesByRowId: EMPTY_IMAGES_MAP };
  }

  let hasViewedImagesRow = false;
  let hasCollapsedTurnFold = false;
  for (const row of rows) {
    if (row.kind === "viewed-images") hasViewedImagesRow = true;
    else if (row.kind === "turn-fold" && !row.expanded) hasCollapsedTurnFold = true;
  }
  if (!hasViewedImagesRow && (!hasCollapsedTurnFold || toolCallVisibility !== "showAll")) {
    return { rows, viewedImagesByRowId: EMPTY_IMAGES_MAP };
  }

  const viewedImagesByRowId = new Map<string, ReadonlyArray<ViewedImage>>();
  const nextRows: MessagesTimelineRow[] = [];

  for (const row of rows) {
    if (row.kind === "viewed-images") {
      const readyImages = row.images.filter((image) => !image.pending);
      if (readyImages.length > 0 && nextRows.length > 0) {
        const prev = nextRows.at(-1);
        // Expanded work groups render their details directly after their header row; attach
        // thumbnails to the header row so they stay pinned at the top right.
        const targetIndex =
          nextRows.length - (prev?.kind === "work" && prev.isExpandedToolGroup ? 2 : 1);
        const target = nextRows[targetIndex];
        if (target) {
          viewedImagesByRowId.set(target.id, readyImages);
        }
      }
      continue;
    }
    nextRows.push(row);
  }

  if (hasCollapsedTurnFold && toolCallVisibility === "showAll") {
    const workEntriesByRunId = new Map<string, WorkLogEntry[]>();
    for (const entry of timelineEntries) {
      if (entry.kind !== "work") continue;
      const runId = timelineEntryRunId(entry);
      if (runId === null) continue;
      const bucket = workEntriesByRunId.get(runId);
      if (bucket) bucket.push(entry.entry);
      else workEntriesByRunId.set(runId, [entry.entry]);
    }

    for (const row of nextRows) {
      if (row.kind !== "turn-fold" || row.expanded) continue;
      const entries = workEntriesByRunId.get(row.runId);
      if (!entries || entries.length === 0) continue;
      const readyImages = workEntriesViewedImages(entries).filter((image) => !image.pending);
      if (readyImages.length > 0) {
        viewedImagesByRowId.set(row.id, readyImages);
      }
    }
  }

  return {
    rows: hasViewedImagesRow ? nextRows : rows,
    viewedImagesByRowId,
  };
}
