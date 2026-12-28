import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ChatAttachmentId,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type ChatFileAttachment,
  type ChatImageAttachment,
  type UploadChatImageAttachment,
} from "@t3tools/contracts/chatAttachment";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import {
  deletePendingAttachmentUpload,
  runAttachmentUploadCycle,
} from "@t3tools/client-runtime/state/attachments";
import { BOT_ROOM_MAX_MESSAGE_ATTACHMENTS } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";

import {
  classifyComposerAttachmentFile,
  clipboardHtmlImageContent,
  clipboardImageNotReady,
  composerFileAttachmentMimeType,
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
import { appAtomRegistry } from "../../../../../apps/web/src/rpc/atomRegistry.ts";
import { attachmentEnvironment } from "../../../../../apps/web/src/state/attachments.ts";
import {
  readEnvironmentScope,
  readPreparedConnection,
} from "../../../../../apps/web/src/state/session.ts";
import { zhEn } from "../../evieLocale.ts";

export interface BotRoomDraftImage {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly file: File;
  readonly previewUrl: string;
}

export interface BotRoomDraftFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly file: File;
  readonly status: "uploading" | "ready" | "error";
  readonly uploadedAttachmentId?: ChatAttachmentId | undefined;
  readonly errorMessage?: string | undefined;
}

export type BotRoomFileUploadFn = (
  environmentId: EnvironmentId,
  draftFile: BotRoomDraftFile,
  signal: AbortSignal,
) => Promise<
  | { readonly ok: true; readonly attachmentId: ChatAttachmentId }
  | { readonly ok: false; readonly error: string }
>;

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

export type ClipboardAttachmentExtractResult =
  | { readonly kind: "unready" }
  | {
      readonly kind: "attachments";
      readonly images: ReadonlyArray<File>;
      readonly files: ReadonlyArray<File>;
      readonly folders: ReadonlyArray<File>;
      /** True when the clipboard is file/image-only (screenshot, Copy Image, Finder copy) so bare filename text paste should be prevented. */
      readonly preventTextPaste: boolean;
    }
  | { readonly kind: "passthrough" };

export type ClipboardImageExtractResult =
  | { readonly kind: "unready" }
  | {
      readonly kind: "images";
      readonly files: ReadonlyArray<File>;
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
 * Inspects a clipboard DataTransfer and extracts pasted images, files, and folders identically
 * to 1:1 Bot / ChatComposer paste handling (including blocking macOS Finder filename pastes).
 */
export function extractClipboardAttachments(
  clipboardData: DataTransfer | null | undefined,
): ClipboardAttachmentExtractResult {
  if (!clipboardData) return { kind: "passthrough" };

  const { files, folders, unreadyImages } = splitTransferredFiles(clipboardData);
  if (clipboardImageNotReady({ types: clipboardData.types, files, folders, unreadyImages })) {
    return { kind: "unready" };
  }

  if (files.length === 0 && folders.length === 0) {
    return { kind: "passthrough" };
  }

  const plainText = clipboardData.getData("text/plain");
  const htmlImageContent =
    files.length > 0 && plainText.length > 0
      ? clipboardHtmlImageContent(clipboardData.getData("text/html"))
      : "none";

  if (
    folders.length > 0 ||
    shouldHandleComposerAttachmentPaste({
      files,
      plainText,
      htmlIsOnlyImage: htmlImageContent === "only-image",
    })
  ) {
    const { images, files: otherFiles } = splitPickedAttachments(files);
    return {
      kind: "attachments",
      images,
      files: otherFiles,
      folders,
      preventTextPaste: true,
    };
  }

  const besideText = imagesToAttachBesidePastedText({
    files,
    plainText,
    htmlHasImageAndText: htmlImageContent === "image-and-text",
  });
  if (besideText.length > 0) {
    return {
      kind: "attachments",
      images: besideText.map(ensureNamedImageFile),
      files: [],
      folders: [],
      preventTextPaste: false,
    };
  }

  return { kind: "passthrough" };
}

export function extractClipboardImageFiles(
  clipboardData: DataTransfer | null | undefined,
): ClipboardImageExtractResult {
  const result = extractClipboardAttachments(clipboardData);
  if (result.kind === "unready") return { kind: "unready" };
  if (result.kind === "attachments" && result.images.length > 0) {
    return {
      kind: "images",
      files: result.images,
      preventTextPaste: result.preventTextPaste,
    };
  }
  return { kind: "passthrough" };
}

export function splitPickedAttachments(rawFiles: ReadonlyArray<File>): {
  readonly images: ReadonlyArray<File>;
  readonly files: ReadonlyArray<File>;
} {
  const images: File[] = [];
  const files: File[] = [];
  for (const file of rawFiles) {
    if (isImageCandidate(file)) {
      images.push(ensureNamedImageFile(file));
    } else {
      files.push(file);
    }
  }
  return { images, files };
}

/**
 * Extracts dropped images, non-image files, and folders from a drag-and-drop DataTransfer.
 */
export function extractDroppedAttachments(dataTransfer: DataTransfer | null | undefined): {
  readonly images: ReadonlyArray<File>;
  readonly files: ReadonlyArray<File>;
  readonly folders: ReadonlyArray<File>;
  readonly unreadyImages: number;
} {
  if (!dataTransfer) return { images: [], files: [], folders: [], unreadyImages: 0 };
  const { files: allFiles, folders, unreadyImages } = splitTransferredFiles(dataTransfer);
  const { images, files } = splitPickedAttachments(allFiles);
  return { images, files, folders, unreadyImages };
}

export function extractDroppedImageFiles(dataTransfer: DataTransfer | null | undefined): {
  readonly files: ReadonlyArray<File>;
  readonly unreadyImages: number;
  readonly skippedNonImages: number;
} {
  const dropped = extractDroppedAttachments(dataTransfer);
  return {
    files: dropped.images,
    unreadyImages: dropped.unreadyImages,
    skippedNonImages: dropped.files.length,
  };
}

export function formatRoomFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  const kb = sizeBytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

/**
 * Validates and stages non-image files for immediate upload via the server attachment endpoint.
 */
export function stageBotRoomFileAttachments(
  rawFiles: ReadonlyArray<File>,
  existingAttachmentCount: number,
  isZh: boolean,
): {
  readonly files: ReadonlyArray<BotRoomDraftFile>;
  readonly errors: ReadonlyArray<string>;
} {
  const staged: BotRoomDraftFile[] = [];
  const errors: string[] = [];
  let remaining = Math.max(0, BOT_ROOM_MAX_MESSAGE_ATTACHMENTS - existingAttachmentCount);

  for (const rawFile of rawFiles) {
    if (remaining <= 0) {
      errors.push(
        zhEn(
          isZh,
          `单条消息最多附带 ${BOT_ROOM_MAX_MESSAGE_ATTACHMENTS} 个附件`,
          `Up to ${BOT_ROOM_MAX_MESSAGE_ATTACHMENTS} attachments per message`,
        ),
      );
      break;
    }
    const name = rawFile.name.trim() || "file";
    if (rawFile.size <= 0) {
      errors.push(
        zhEn(isZh, `文件 ${name} 为空或无法读取`, `File ${name} is empty or could not be read`),
      );
      continue;
    }
    if (rawFile.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
      errors.push(
        zhEn(isZh, `文件 ${name} 超过 50MB 大小限制`, `File ${name} exceeds the 50 MB size limit`),
      );
      continue;
    }
    const mimeType = composerFileAttachmentMimeType(rawFile);
    const normalizedFile =
      rawFile.type === mimeType
        ? rawFile
        : new File([rawFile], name, { type: mimeType, lastModified: rawFile.lastModified });
    staged.push({
      id: randomUUID(),
      name,
      mimeType,
      sizeBytes: normalizedFile.size,
      file: normalizedFile,
      status: "uploading",
    });
    remaining -= 1;
  }

  return { files: staged, errors };
}

async function postFileUploadBytes(input: {
  readonly url: string;
  readonly file: File;
  readonly mimeType: string;
  readonly signal: AbortSignal;
}): Promise<void> {
  const response = await fetch(input.url, {
    method: "POST",
    headers: { "Content-Type": input.mimeType },
    body: input.file,
    signal: input.signal,
  });
  if (!response.ok) {
    throw new Error(`Upload rejected (${response.status})`);
  }
}

export async function uploadBotRoomDraftFile(
  environmentId: EnvironmentId,
  draftFile: BotRoomDraftFile,
  signal: AbortSignal,
  isZh = true,
): Promise<
  | { readonly ok: true; readonly attachmentId: ChatAttachmentId }
  | { readonly ok: false; readonly error: string }
> {
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
    return {
      ok: false,
      error: zhEn(isZh, "当前连接无上传附件权限", "This connection cannot upload attachments."),
    };
  }
  const result = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId,
      upload: {
        type: "file",
        name: draftFile.name,
        mimeType: draftFile.mimeType,
        sizeBytes: draftFile.sizeBytes,
      },
      resolveUploadUrl: (relativeUrl) => {
        if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return null;
        const connection = readPreparedConnection(environmentId);
        return connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
      },
      transport: (url) =>
        Effect.tryPromise({
          try: (innerSignal) =>
            postFileUploadBytes({
              url,
              file: draftFile.file,
              mimeType: draftFile.mimeType,
              signal: AbortSignal.any([signal, innerSignal]),
            }),
          catch: attachmentUploadError,
        }),
    }),
  );

  if (result.status === "uploaded") {
    return { ok: true, attachmentId: ChatAttachmentId.make(result.attachmentId) };
  }
  const reason =
    result.error instanceof Error && result.error.message
      ? result.error.message
      : result.step === "resolve-url"
        ? zhEn(isZh, "未连接到目标环境", "Not connected to target environment")
        : zhEn(isZh, "附件上传失败", "Upload failed");
  return { ok: false, error: reason };
}

export function deleteBotRoomPendingUpload(
  environmentId: EnvironmentId,
  attachmentId: string,
): void {
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
  deletePendingAttachmentUpload({
    registry: appAtomRegistry,
    remove: attachmentEnvironment.remove,
    environmentId,
    attachmentId,
  });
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

export function isRoomFileAttachment(attachment: {
  readonly type: string;
}): attachment is ChatFileAttachment {
  return attachment.type === "file";
}
