import {
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type ChatImageAttachment,
  type UploadChatImageAttachment,
} from "@t3tools/contracts/chatAttachment";
import { BOT_ROOM_MAX_MESSAGE_ATTACHMENTS } from "@t3tools/tasks-contracts/v1";

import {
  classifyComposerAttachmentFile,
  clipboardHtmlImageContent,
  clipboardImageNotReady,
  imagesToAttachBesidePastedText,
  normalizeComposerImageFileMimeType,
  shouldHandleComposerAttachmentPaste,
} from "../../../../../apps/web/src/components/chat/composerAttachmentFiles.ts";
import { splitTransferredFiles } from "../../../../../apps/web/src/components/chat/workspaceFileDrop.ts";
import { readResizeImageAttachments } from "../../../../../apps/web/src/hooks/useResizeImageAttachments.ts";
import {
  MAX_COMPRESSIBLE_SOURCE_BYTES,
  prepareImageForAttachment,
  readFileAsDataUrl,
} from "../../../../../apps/web/src/lib/imageCompression.ts";
import { randomUUID } from "../../../../../apps/web/src/lib/utils.ts";
import { zhEn } from "../../evieLocale.ts";

export interface BotRoomDraftImage {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly file: File;
  readonly previewUrl: string;
}

export interface BotRoomImageLightboxItem {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly src: string;
}

export interface BotRoomImageLightboxState {
  readonly items: ReadonlyArray<BotRoomImageLightboxItem>;
  readonly index: number;
}

export type ClipboardImageExtractResult =
  | { readonly kind: "unready" }
  | {
      readonly kind: "images";
      readonly files: ReadonlyArray<File>;
      /** True when the clipboard is image-only (screenshot, Copy Image, Finder copy) so default text paste should be prevented. */
      readonly preventTextPaste: boolean;
    }
  | { readonly kind: "passthrough" };

function isImageCandidate(file: File): boolean {
  const kind = classifyComposerAttachmentFile(file);
  return kind === "image" || kind === "unsupported-image";
}

function defaultPastedImageName(file: File): string {
  if (file.name.trim().length > 0) return file.name.trim();
  const mime = file.type.toLowerCase();
  if (mime === "image/jpeg" || mime === "image/jpg") return "image.jpg";
  if (mime === "image/webp") return "image.webp";
  if (mime === "image/gif") return "image.gif";
  return "image.png";
}

function ensureNamedImageFile(file: File): File {
  const normalized = normalizeComposerImageFileMimeType(file);
  if (normalized.name.trim().length > 0) return normalized;
  return new File([normalized], defaultPastedImageName(normalized), {
    type: normalized.type || "image/png",
    lastModified: normalized.lastModified,
  });
}

/**
 * Inspects a clipboard DataTransfer and decides whether image(s) should be attached to the
 * Bot Room composer, matching regular chat's handling of screenshots, browser Copy Image,
 * Finder copies, QQ/WeChat text+image copies, and macOS Universal Clipboard.
 */
export function extractClipboardImageFiles(
  clipboardData: DataTransfer | null | undefined,
): ClipboardImageExtractResult {
  if (!clipboardData) return { kind: "passthrough" };

  const { files, folders, unreadyImages } = splitTransferredFiles(clipboardData);
  if (clipboardImageNotReady({ types: clipboardData.types, files, folders, unreadyImages })) {
    return { kind: "unready" };
  }

  const imageFiles = files.filter(isImageCandidate);
  if (imageFiles.length === 0) {
    return { kind: "passthrough" };
  }

  const plainText = clipboardData.getData("text/plain");
  const htmlImageContent =
    plainText.length > 0 ? clipboardHtmlImageContent(clipboardData.getData("text/html")) : "none";

  if (
    shouldHandleComposerAttachmentPaste({
      files: imageFiles,
      plainText,
      htmlIsOnlyImage: htmlImageContent === "only-image",
    })
  ) {
    return {
      kind: "images",
      files: imageFiles.map(ensureNamedImageFile),
      preventTextPaste: true,
    };
  }

  const besideText = imagesToAttachBesidePastedText({
    files: imageFiles,
    plainText,
    htmlHasImageAndText: htmlImageContent === "image-and-text",
  });
  if (besideText.length > 0) {
    return {
      kind: "images",
      files: besideText.map(ensureNamedImageFile),
      preventTextPaste: false,
    };
  }

  return { kind: "passthrough" };
}

/**
 * Extracts supported image files from a drag-and-drop DataTransfer.
 */
export function extractDroppedImageFiles(dataTransfer: DataTransfer | null | undefined): {
  readonly files: ReadonlyArray<File>;
  readonly unreadyImages: number;
  readonly skippedNonImages: number;
} {
  if (!dataTransfer) return { files: [], unreadyImages: 0, skippedNonImages: 0 };
  const { files, unreadyImages } = splitTransferredFiles(dataTransfer);
  const images: File[] = [];
  let skippedNonImages = 0;
  for (const file of files) {
    if (isImageCandidate(file)) {
      images.push(ensureNamedImageFile(file));
    } else {
      skippedNonImages += 1;
    }
  }
  return { files: images, unreadyImages, skippedNonImages };
}

/**
 * Validates, compresses (including HEIC decode & max-edge downscale), and stages image files
 * as Bot Room draft thumbnails ready for preview and sending.
 */
export async function prepareBotRoomImageFiles(
  rawFiles: ReadonlyArray<File>,
  existingCount: number,
  isZh: boolean,
): Promise<{
  readonly images: ReadonlyArray<BotRoomDraftImage>;
  readonly errors: ReadonlyArray<string>;
}> {
  const images: BotRoomDraftImage[] = [];
  const errors: string[] = [];
  let remaining = Math.max(0, BOT_ROOM_MAX_MESSAGE_ATTACHMENTS - existingCount);
  const resize = readResizeImageAttachments();

  for (const rawFile of rawFiles) {
    const file = ensureNamedImageFile(rawFile);
    const kind = classifyComposerAttachmentFile(file);
    if (kind === "unsupported-image") {
      errors.push(
        zhEn(isZh, `不支持的图片格式：${file.name}`, `Unsupported image format: ${file.name}`),
      );
      continue;
    }
    if (kind !== "image") {
      errors.push(
        zhEn(
          isZh,
          `群聊暂只支持直接粘贴图片（已跳过 ${file.name}）`,
          `Only images can be attached directly here (skipped ${file.name})`,
        ),
      );
      continue;
    }
    if (remaining <= 0) {
      errors.push(
        zhEn(
          isZh,
          `单条消息最多附带 ${BOT_ROOM_MAX_MESSAGE_ATTACHMENTS} 张图片`,
          `Up to ${BOT_ROOM_MAX_MESSAGE_ATTACHMENTS} images per message`,
        ),
      );
      break;
    }
    if (file.size === 0) {
      errors.push(zhEn(isZh, `无法读取图片 ${file.name}`, `Could not read image ${file.name}`));
      continue;
    }
    if (file.size > MAX_COMPRESSIBLE_SOURCE_BYTES) {
      errors.push(zhEn(isZh, `图片 ${file.name} 体积过大`, `Image ${file.name} is too large`));
      continue;
    }

    const prepared = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, {
      resize,
    });
    if (!prepared.ok) {
      errors.push(
        prepared.reason === "too-large"
          ? zhEn(isZh, `图片 ${file.name} 超过 10MB 限制`, `Image ${file.name} exceeds 10MB limit`)
          : zhEn(isZh, `无法解析图片 ${file.name}`, `Could not decode image ${file.name}`),
      );
      continue;
    }

    const finalFile = prepared.file;
    const previewUrl = URL.createObjectURL(finalFile);
    images.push({
      id: randomUUID(),
      name: finalFile.name.trim() || "image.png",
      mimeType: finalFile.type || "image/png",
      sizeBytes: finalFile.size,
      file: finalFile,
      previewUrl,
    });
    remaining -= 1;
  }

  return { images, errors };
}

export async function encodeBotRoomImagesForSend(
  images: ReadonlyArray<BotRoomDraftImage>,
): Promise<ReadonlyArray<UploadChatImageAttachment>> {
  return Promise.all(
    images.map(async (image) => ({
      type: "image" as const,
      name: image.name,
      mimeType: image.mimeType,
      sizeBytes: image.sizeBytes,
      dataUrl: await readFileAsDataUrl(image.file),
    })),
  );
}

export function isRoomImageAttachment(attachment: {
  readonly type: string;
}): attachment is ChatImageAttachment {
  return attachment.type === "image";
}
