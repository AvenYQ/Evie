import { memo, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useGT } from "gt-react";
import { ImageIcon, MessageSquarePlusIcon, PencilIcon, TextIcon, XIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { useCloseOnBack } from "../ui/open-popups";
import type { ExpandedImageItem, ExpandedImagePreview } from "./ExpandedImagePreview";
import { resolveExternalWebLinkHost } from "./externalLinkContextMenu";
import { useAssetUrlRefresh, useAssetUrlState } from "../../assets/assetUrls";
import { OpenMediaLink } from "../media/OpenMediaLink";
import { MediaActions, type MediaActionSource, useMediaActions } from "../media/MediaActions";
import type { AttachPreviewFile } from "../media/mediaContent";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import { isContextMenuOpen } from "../../contextMenuFallback";
import {
  SnapShotAccessibilityData,
  SnapShotCopyButton,
  SnapShotContentsButton,
  snapShotAccessibilityDetails,
} from "./SnapShotAttachmentDetails";
import { EvieImageArrow, EvieImageHeader, EvieImageNames } from "../../weft/EvieImageGallery";
import {
  captureThumbnailAt,
  createGallerySwipe,
  createImageFlight,
} from "../../weft/evieImageFlight";
import { useStableCallback } from "~/hooks/useStableCallback";
import { ZoomableImage, type ZoomableImageHandle } from "./ZoomableImage";
import {
  type EditedImage,
  ImageAnnotationOverlay,
  type ImageAnnotationStatus,
} from "./ImageAnnotationOverlay";
import { composerFloatingLayerProps } from "./composerEventScope";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { expandedImageKey } from "./ExpandedImagePreview";
import { registerChatOverlay } from "./threadOverlayRetention";
import { mediaReferenceFileName } from "@t3tools/client-runtime/media-reference";
import { mediaMimeType, mediaMimeTypeFromExtension } from "@t3tools/shared/mediaPreview";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useOwnerWindow } from "../../lib/ownerWindow";

interface ExpandedImageDialogProps {
  preview: ExpandedImagePreview;
  thumbnail?: HTMLImageElement | null | undefined;
  onClose: () => void;
  onAttachFile?: AttachPreviewFile | undefined;
}

function AttachPreviewFileButton(props: {
  readonly source: MediaActionSource;
  readonly disabled: boolean;
  readonly onAttach: AttachPreviewFile;
  readonly itemKey: number;
}) {
  const gt = useGT();
  const { readAttachmentFile, canReadMedia } = useMediaActions(props.source);
  const [attachingKeys, setAttachingKeys] = useState<ReadonlySet<number>>(() => new Set());
  const attaching = attachingKeys.has(props.itemKey);
  const disabled = props.disabled || !canReadMedia || attaching;
  const label = gt`Add to chat`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          aria-label={label}
          aria-disabled={disabled}
          onClick={() => {
            if (disabled) return;
            setAttachingKeys((current) => new Set(current).add(props.itemKey));
            void props.onAttach(readAttachmentFile).finally(() => {
              setAttachingKeys((current) => {
                const next = new Set(current);
                next.delete(props.itemKey);
                return next;
              });
            });
          }}
          size="icon"
          variant="media-action"
        />
      }
      label={label}
    >
      <MessageSquarePlusIcon aria-hidden="true" />
    </SharedTooltipTrigger>
  );
}

const EXPANDED_MEDIA_STATE_CLASS_NAME =
  "flex aspect-auto h-48 min-h-0 w-[min(var(--media-width),32rem)] flex-col items-center justify-center gap-3 rounded-lg border border-border/70 bg-black p-6 text-center text-sm text-white shadow-2xl";

function ExpandedMediaFailure({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className={EXPANDED_MEDIA_STATE_CLASS_NAME}>
      {children}
    </div>
  );
}

function itemMimeType(item: ExpandedImageItem): string | undefined {
  if (item.mimeType) return item.mimeType;
  const reference = item.actionsSource?.reference;
  const fileName = reference && mediaReferenceFileName(reference);
  if (fileName) {
    return mediaMimeTypeFromExtension(fileName.slice(fileName.lastIndexOf("."))) ?? undefined;
  }
  return mediaMimeType(item.src ?? "") ?? undefined;
}

function ExpandedVideo({ item }: { readonly item: ExpandedImageItem }) {
  const asset = item.actionsSource?.asset;
  const assetUrl = useAssetUrlState(asset?.environmentId ?? null, asset?.resource ?? null);
  const refreshAssetUrl = useAssetUrlRefresh(asset?.environmentId ?? null, asset?.resource ?? null);
  const src = asset
    ? assetUrl._tag === "Success"
      ? assetUrl.url + (item.srcFragment ?? "")
      : null
    : item.src;
  return (
    <MediaVideoPlayer
      src={src}
      label={item.name}
      sourceFailed={assetUrl._tag === "Failure"}
      originalUrl={item.originalUrl}
      preload="metadata"
      autoPlay={item.autoPlay ?? true}
      className="block max-h-[var(--media-height)] max-w-[var(--media-width)] text-center"
      videoClassName="aspect-auto max-h-[var(--media-height)] w-auto max-w-[var(--media-width)] rounded-lg border border-border/70 shadow-2xl"
      stateClassName={EXPANDED_MEDIA_STATE_CLASS_NAME}
      onRetry={asset ? refreshAssetUrl : undefined}
    />
  );
}

export const ExpandedImageDialog = memo(function ExpandedImageDialog({
  preview,
  thumbnail,
  onClose,
  onAttachFile,
}: ExpandedImageDialogProps) {
  const gt = useGT();
  const [index, setIndex] = useState(preview.index);
  const [fittedIndex, setFittedIndex] = useState<number | null>(null);
  const [failedImageSrc, setFailedImageSrc] = useState<string | null>(null);
  const [accessibilityDetailsSrc, setAccessibilityDetailsSrc] = useState<string | null>(null);
  const zoomableImageRef = useRef<ZoomableImageHandle>(null);
  // Drawing happens in place over the current image, so the preview around it never moves.
  const [editing, setEditing] = useState(false);
  const [editStatus, setEditStatus] = useState<ImageAnnotationStatus>({
    dirty: false,
    saving: false,
  });
  // A saved edit replaces the draft's bytes; show them here without reopening the preview.
  const [editedImages, setEditedImages] = useState<Readonly<Record<number, EditedImage>>>({});
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const ownerWindow = useOwnerWindow();
  const [returnFocus] = useState(() => {
    const target = ownerWindow.document.activeElement as HTMLElement | null;
    return { target, focusVisible: target?.matches(":focus-visible") ?? false };
  });
  // The host unmounts the dialog outright, so Base UI never runs finalFocus. Without
  // this, focus stays on the removed dialog, and the composer that owned the opener
  // reads that as a blur and rests. Preserve mouse focus when Escape closes it.
  const finishClose = () => {
    flushSync(onClose);
    const { target, focusVisible } = returnFocus;
    if (target?.isConnected) target.focus({ preventScroll: true, focusVisible });
  };
  const [flight] = useState(() =>
    createImageFlight(thumbnail ?? null, preview.index, preview.images.length),
  );
  const close = () => flight.leave(finishClose);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  // Only a press that starts and ends on the empty area closes; a drag across it does not.
  const emptyAreaPressRef = useRef(false);
  const imageCount = preview.images.length;
  const previewItem = preview.images[index];
  const editedImage = editedImages[index];
  const item =
    previewItem && editedImage
      ? {
          ...previewItem,
          src: editedImage.src,
          name: editedImage.file.name,
          mimeType: editedImage.file.type,
          ...(previewItem.edit
            ? {
                edit: {
                  ...previewItem.edit,
                  file: editedImage.file,
                  name: editedImage.file.name,
                  mimeType: editedImage.file.type,
                },
              }
            : {}),
        }
      : previewItem;
  const source: MediaActionSource = item?.actionsSource ?? {
    kind: item?.type === "video" ? "video" : "image",
    name: item?.name ?? gt`Media`,
    src: item?.src ?? null,
  };
  const openFile = source.onOpenFile;
  const actionsSource: MediaActionSource = openFile
    ? {
        ...source,
        onOpenFile: () => {
          openFile();
          close();
        },
      }
    : source;

  const exitEdit = () => {
    // Commit the exit before focusing so the hidden header and its draw button show again.
    flushSync(() => {
      setEditing(false);
      setEditStatus({ dirty: false, saving: false });
    });
    editButtonRef.current?.focus({ preventScroll: true });
  };
  const cancelEdit = () => {
    if (!editStatus.saving) exitEdit();
  };
  // Drawing is a layer of its own: Back leaves it first, then closes the preview.
  useCloseOnBack(editing && !editStatus.saving, exitEdit);
  // A save cannot be cancelled. Its own watcher takes that Back, so drawing watches again if it fails.
  useCloseOnBack(editStatus.saving, () => {});

  const canShow = (next: number) =>
    next >= 0 && next < imageCount && !(editing && editStatus.dirty);
  const showImage = (next: number) => {
    if (next === index || !canShow(next)) return;
    if (editing) exitEdit();
    flight.depart(next);
    setIndex(next);
  };
  const showImageStable = useStableCallback((direction: -1 | 1) => showImage(index + direction));
  const [handleGallerySwipe] = useState(() => createGallerySwipe(showImageStable));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isContextMenuOpen() || event.target instanceof HTMLVideoElement)
      return;
    if (!editing && zoomableImageRef.current?.pan(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (imageCount <= 1) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      showImage(index - 1);
      return;
    }
    if (event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    showImage(index + 1);
  };

  if (!item) return null;
  const isVideo = item.type === "video";
  const editTarget = editing && !isVideo ? item.edit : undefined;
  const imageUnavailable = item.src === null || failedImageSrc === item.src;
  const openOriginalLink =
    item.originalUrl && resolveExternalWebLinkHost(item.originalUrl) !== null ? (
      <OpenMediaLink originalUrl={item.originalUrl} />
    ) : null;
  const accessibilityDetails = item.source ? snapShotAccessibilityDetails(item.source) : undefined;
  const showingAccessibilityDetails =
    Boolean(accessibilityDetails) && accessibilityDetailsSrc === item.src;
  const contentsLabel = showingAccessibilityDetails
    ? gt`Show screenshot`
    : accessibilityDetails?.format === "json"
      ? gt`Show accessibility JSON`
      : gt`Show extracted text`;

  return (
    <Dialog
      open
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Escape belongs to an open context menu first.
        if (eventDetails.reason === "escape-key" && isContextMenuOpen()) {
          eventDetails.cancel();
          return;
        }
        // While drawing, Escape cancels the drawing and nothing else closes the preview.
        if (editing) {
          eventDetails.cancel();
          if (eventDetails.reason === "escape-key") {
            // Base UI skips preventDefault on a cancelled close. Chromium would also fire the preview's CloseWatcher.
            eventDetails.event.preventDefault();
            cancelEdit();
          }
          return;
        }
        close();
      }}
    >
      <DialogPopup
        {...composerFloatingLayerProps}
        variant="media"
        mediaControlsPlacement="inside"
        showCloseButton={false}
        bottomStickOnMobile={false}
        data-evie-media-lightbox="true"
        data-image-flight={flight.fromThumbnail ? "" : undefined}
        className="row-start-1 h-full max-h-none w-full max-w-none items-center justify-center overflow-visible [--media-width:92vw] [--media-height:min(calc((100vh-var(--native-titlebar-height,0px))*0.86),calc(100vh-var(--native-titlebar-height,0px)-160px))] sm:[--media-width:calc(92vw-96px)]"
        onKeyDown={onKeyDown}
        onWheel={(event) => {
          const zoomed = event.target instanceof Element && event.target.closest('[role="region"]');
          if (!editing && !(zoomed && zoomed.scrollWidth > zoomed.clientWidth)) {
            handleGallerySwipe(event);
          }
        }}
        initialFocus={() =>
          closeButtonRef.current?.closest<HTMLElement>(
            '[data-slot="media-dialog-popup"], [data-slot="dialog-popup"]',
          ) ?? true
        }
        finalFocus={() => returnFocus.target}
        onPointerDown={(event) => {
          emptyAreaPressRef.current = event.target === event.currentTarget;
        }}
        // A press released on the image still clicks the popup, their common ancestor.
        onPointerUp={(event) => {
          if (event.target !== event.currentTarget) emptyAreaPressRef.current = false;
        }}
        onClick={(event) => {
          if (emptyAreaPressRef.current && event.target === event.currentTarget && !editing)
            close();
          emptyAreaPressRef.current = false;
        }}
      >
        <DialogTitle className="sr-only">
          {isVideo ? gt`Expanded video preview` : gt`Expanded image preview`}
        </DialogTitle>
        {editing && (
          <div className="absolute end-0 top-0 z-20">
            <Button
              type="button"
              size="icon"
              variant="media-action"
              onClick={cancelEdit}
              aria-label={gt`Cancel drawing`}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </div>
        )}
        <div
          data-media-chrome=""
          className={cn(
            "absolute end-0 top-0 z-20 flex max-w-full items-center gap-1",
            editing && "invisible",
          )}
        >
          <span className="sr-only" aria-live="polite" aria-atomic="true">
            {item.name}
          </span>
          <Button
            type="button"
            ref={closeButtonRef}
            size="icon"
            variant="media-action"
            onClick={close}
            aria-label={isVideo ? gt`Close video preview` : gt`Close image preview`}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
        <MediaActions source={actionsSource} showTooltip={false}>
          <div
            data-image-slide=""
            className="relative isolate z-10 flex max-h-full max-w-[var(--media-width)] flex-col items-center"
          >
            <EvieImageHeader
              name={item.name}
              index={index}
              count={imageCount}
              ready={isVideo || imageUnavailable || fittedIndex === index}
              hidden={editing}
            >
              {accessibilityDetails && item.source ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      aria-label={contentsLabel}
                      aria-pressed={showingAccessibilityDetails}
                      onClick={() =>
                        setAccessibilityDetailsSrc(showingAccessibilityDetails ? null : item.src)
                      }
                      size="icon"
                      variant="media-action"
                    />
                  }
                  label={contentsLabel}
                >
                  {showingAccessibilityDetails ? (
                    <ImageIcon aria-hidden="true" />
                  ) : (
                    <TextIcon aria-hidden="true" />
                  )}
                </SharedTooltipTrigger>
              ) : item.source ? (
                <SnapShotContentsButton source={item.source} expanded />
              ) : null}
              {item.onCopySnapshot && <SnapShotCopyButton onCopy={item.onCopySnapshot} expanded />}
              {onAttachFile ? (
                <AttachPreviewFileButton
                  source={actionsSource}
                  itemKey={index}
                  disabled={
                    (item.src === null && actionsSource.asset === undefined) ||
                    (!isVideo && failedImageSrc === item.src)
                  }
                  onAttach={onAttachFile}
                />
              ) : null}
              {item.edit && !isVideo ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      ref={editButtonRef}
                      aria-label={gt`Draw on image`}
                      disabled={showingAccessibilityDetails || imageUnavailable}
                      onClick={() => {
                        zoomableImageRef.current?.rememberPan();
                        setEditing(true);
                      }}
                      size="icon"
                      variant="media-action"
                    />
                  }
                  label={gt`Draw on image`}
                >
                  <PencilIcon aria-hidden="true" />
                </SharedTooltipTrigger>
              ) : null}
            </EvieImageHeader>
            {item.type === "video" ? (
              <ExpandedVideo key={index} item={item} />
            ) : showingAccessibilityDetails ? (
              accessibilityDetails ? (
                <SnapShotAccessibilityData
                  details={accessibilityDetails}
                  className="h-[min(var(--media-height),40rem)] w-[min(var(--media-width),42rem)] transition-opacity duration-140 ease-out starting:opacity-0 rounded-lg border border-border/70 bg-background p-4 text-xs leading-5 shadow-2xl motion-reduce:transition-none"
                />
              ) : null
            ) : item.src === null || failedImageSrc === item.src ? (
              <ExpandedMediaFailure>
                <p>
                  {openOriginalLink
                    ? gt`This image could not be loaded.`
                    : gt`Image unavailable. The file may have been moved or deleted.`}
                </p>
                {openOriginalLink}
              </ExpandedMediaFailure>
            ) : (
              <ZoomableImage
                ref={zoomableImageRef}
                key={`${index}:${item.src}`}
                src={item.src}
                name={item.name}
                mimeType={itemMimeType(item)}
                onFitted={(viewport) => {
                  setFittedIndex(index);
                  flight.arrive(viewport);
                }}
                reservedHeight={imageCount > 1 ? 232 : 160}
                onError={() => {
                  setFailedImageSrc(item.src);
                  setEditing(false);
                  setEditStatus({ dirty: false, saving: false });
                }}
                overlay={
                  editTarget ? (
                    <ImageAnnotationOverlay
                      target={editTarget}
                      onStatusChange={setEditStatus}
                      onSaved={(edited) => {
                        setEditedImages((current) => ({ ...current, [index]: edited }));
                        exitEdit();
                      }}
                      onExit={exitEdit}
                    />
                  ) : undefined
                }
              />
            )}
          </div>
        </MediaActions>
        {imageCount > 1 && (
          <>
            <EvieImageArrow
              side="left"
              label={gt`Previous media`}
              disabled={!canShow(index - 1)}
              onClick={() => showImage(index - 1)}
            />
            <EvieImageArrow
              side="right"
              label={gt`Next media`}
              disabled={!canShow(index + 1)}
              onClick={() => showImage(index + 1)}
            />
            {editing ? null : (
              <EvieImageNames
                names={preview.images.map((image) => image.name)}
                index={index}
                onSelect={showImage}
              />
            )}
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
});

// Keep preview state outside ChatView to isolate dialog renders.
type ExpandedImagePreviewState = {
  readonly threadKey: string;
  readonly preview: ExpandedImagePreview;
  readonly thumbnail: HTMLImageElement | null;
  readonly fromTimeline: boolean;
} | null;

const expandedImagePreviewAtom = Atom.make<ExpandedImagePreviewState>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("chat:expanded-image-preview"),
);

function ownedSrc(state: ExpandedImagePreviewState): string | null {
  const item = state?.preview.images[state.preview.index];
  return item?.ownsSrc === true ? item.src : null;
}

// The preview owns a blob URL made for it, so whatever replaces it releases that URL.
function setExpandedImagePreview(next: ExpandedImagePreviewState): void {
  const previous = ownedSrc(appAtomRegistry.get(expandedImagePreviewAtom));
  appAtomRegistry.set(expandedImagePreviewAtom, next);
  if (previous !== null && previous !== ownedSrc(next)) URL.revokeObjectURL(previous);
}

export function openExpandedImagePreview(
  threadKey: string,
  preview: ExpandedImagePreview,
  fromTimeline = false,
): void {
  const thumbnail =
    captureThumbnailAt(window.event?.target) ?? captureThumbnailAt(document.activeElement);
  setExpandedImagePreview({ threadKey, preview, thumbnail, fromTimeline });
}

function closeExpandedImagePreview(): void {
  setExpandedImagePreview(null);
}

// Leaving the thread's route (or the chat view) drops its preview.
registerChatOverlay((shown) => {
  const current = appAtomRegistry.get(expandedImagePreviewAtom);
  if (current !== null && !shown(current.threadKey)) closeExpandedImagePreview();
});

export function ExpandedImageDialogHost({
  threadKey,
  onAttachFile,
}: {
  readonly threadKey: string;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}) {
  const state = useAtomValue(expandedImagePreviewAtom);
  if (state?.threadKey !== threadKey) return null;
  const { preview, thumbnail, fromTimeline } = state;
  return (
    <ExpandedImageDialog
      key={expandedImageKey(preview)}
      preview={preview}
      thumbnail={thumbnail}
      onClose={closeExpandedImagePreview}
      onAttachFile={fromTimeline ? onAttachFile : undefined}
    />
  );
}
