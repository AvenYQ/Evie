import {
  resolveViewedImageAsset,
  type ViewedImage,
} from "@t3tools/client-runtime/work-log/presentation";
import { memo, use } from "react";

import { ChatMarkdownAssetImage } from "../components/chat/ChatMarkdownMedia";
import { TimelineRowCtx } from "../components/chat/timelineRowContext";

const INLINE_VIEWED_THUMBNAIL_STYLE = {
  width: "2.25rem",
  maxWidth: "none",
  height: "1.375rem",
  maxHeight: "none",
  minHeight: 0,
} as const;

/**
 * Compact inline strip of images read by an agent tool group or folded turn.
 * Shows up to four landscape thumbnails on the same line while keeping the entire group
 * accessible inside the expanded image gallery; missing/deleted files vanish cleanly.
 */
export const EvieViewedImageThumbnails = memo(function EvieViewedImageThumbnails({
  images,
}: {
  readonly images: ReadonlyArray<ViewedImage>;
}) {
  const { threadRef, workspaceRoot, onImageExpand } = use(TimelineRowCtx);
  if (!threadRef || images.length === 0) return null;
  return (
    <div
      data-evie-inline-viewed-images=""
      data-image-gallery
      className="flex h-5.5 max-w-39 shrink-0 justify-end gap-1 overflow-hidden *:shrink-0"
    >
      {images.map(({ path, dimensions }) => {
        const image = resolveViewedImageAsset(path, {
          threadId: threadRef.threadId,
          workspaceRoot,
        });
        return image ? (
          <ChatMarkdownAssetImage
            key={path}
            environmentId={threadRef.environmentId}
            resource={image.resource}
            alt={image.alt}
            srcFragment={image.srcFragment}
            knownSize={dimensions}
            workspaceRoot={workspaceRoot}
            hideUnavailable
            style={INLINE_VIEWED_THUMBNAIL_STYLE}
            className="rounded-sm object-cover object-top"
            onImageExpand={onImageExpand}
          />
        ) : null;
      })}
    </div>
  );
});
