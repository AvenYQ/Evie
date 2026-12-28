import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatFileAttachment, ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import type {
  Bot,
  BotRoomActiveTurn,
  BotRoomDetail,
  BotRoomMessage,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import * as Option from "effect/Option";
import { useGT, useLocale } from "gt-react";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  AtSignIcon,
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CopyIcon,
  CornerUpLeftIcon,
  CrownIcon,
  FileIcon,
  FileTextIcon,
  PinIcon,
  SearchIcon,
  SparklesIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { useAssetUrls } from "../../../../../apps/web/src/assets/assetUrls.ts";
import ChatMarkdown from "../../../../../apps/web/src/components/ChatMarkdown.tsx";
import { AttachmentImage } from "../../../../../apps/web/src/components/media/AttachmentImage.tsx";
import { Spinner } from "../../../../../apps/web/src/components/ui/spinner.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { useEnvironmentThread } from "../../../../../apps/web/src/state/threads.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { cleanTimelinePreviewText } from "../BotTimelineExchangeCard.tsx";
import { formatDialogueTimestamp, shouldShowTimestampDivider } from "../botConversationMessages.ts";
import {
  deriveBotSubagentLiveActivity,
  summarizeTurnItem,
  type BotSubagentActivityKind,
  type BotSubagentActivityStep,
} from "../botSubagentActivity.ts";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { BotRoomEmptyRoundtable } from "./BotRoomStage.tsx";
import {
  formatRoomFileSize,
  isRoomFileAttachment,
  isRoomImageAttachment,
  type BotRoomImageLightboxItem,
  type BotRoomImageLightboxState,
} from "./botRoomImages.ts";
import {
  extractHandoffMentions,
  parseHumanReplyEnvelope,
  resolveMemberAccent,
  type BotRoomReplyTarget,
} from "./botRoomUtils.ts";

const LEGACY_CARD_KINDS = new Set(["work", "proposal", "work_card"]);
const LEGACY_FENCE_STRIP_RE =
  /(?:~~~|```)(?:evie_dispatch|evie_proposal|task_agent_result)\s*\n[\s\S]*?(?:~~~|```)/gi;

function sanitizeRoomBotProse(raw: string): string {
  return raw.replace(LEGACY_FENCE_STRIP_RE, "").trim();
}

function shortBotMentionLabel(name: string): string {
  const trimmed = name.trim();
  const dotIdx = Math.max(trimmed.lastIndexOf("·"), trimmed.lastIndexOf("・"));
  if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
    return trimmed.slice(dotIdx + 1).trim();
  }
  return trimmed;
}

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatTurnElapsed(
  startedAt: string | null | undefined,
  completedAt: string | null | undefined,
  nowMs: number,
  isZh: boolean,
): string | null {
  const startMs = parseIsoMs(startedAt);
  if (startMs === null) return null;
  const endMs = parseIsoMs(completedAt) ?? nowMs;
  const secs = Math.max(0, Math.round((endMs - startMs) / 1000));
  if (secs < 1) return null;
  if (secs < 60) return isZh ? `${secs} 秒` : `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return isZh
    ? rem > 0
      ? `${mins} 分 ${rem} 秒`
      : `${mins} 分`
    : rem > 0
      ? `${mins}m ${rem}s`
      : `${mins}m`;
}

function formatSettledTurnElapsed(
  startedAt: string | null | undefined,
  completedAt: string | null | undefined,
  isZh: boolean,
): string | null {
  const endMs = parseIsoMs(completedAt);
  if (endMs === null) return null;
  return formatTurnElapsed(startedAt, completedAt, endMs, isZh);
}

function ActivityStepIcon({ kind }: { readonly kind: BotSubagentActivityKind }) {
  switch (kind) {
    case "command":
      return <TerminalIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
    case "file":
      return <FileTextIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
    case "search":
      return <SearchIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
    case "reasoning":
      return <BrainIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
    default:
      return <WrenchIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  }
}

function InlineStepsList({ steps }: { readonly steps: ReadonlyArray<BotSubagentActivityStep> }) {
  return (
    <ul
      data-testid="bot-room-turn-steps"
      className="mt-1.5 mb-2 max-w-xl space-y-1 border-l-2 border-border/60 pl-3 text-[11.5px] text-muted-foreground"
    >
      {steps.map((step) => (
        <li key={step.id} className="flex items-center gap-1.5 min-w-0 leading-snug">
          <ActivityStepIcon kind={step.kind} />
          <span className="min-w-0 flex-1 truncate text-foreground/80">{step.label}</span>
          {step.status === "running" ? (
            <Spinner size="xs" />
          ) : step.status === "failed" ? (
            <AlertCircleIcon aria-hidden className="size-3 shrink-0 text-destructive" />
          ) : (
            <CheckIcon
              aria-hidden
              className="size-3 shrink-0 text-emerald-600/75 dark:text-emerald-400/75"
            />
          )}
        </li>
      ))}
    </ul>
  );
}

function SettledBotTurnStepsLoader({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const threadState = useEnvironmentThread(environmentId, threadId);
  const projection = Option.getOrNull(threadState.data);

  const steps = useMemo<ReadonlyArray<BotSubagentActivityStep>>(() => {
    if (!projection) return [];
    const sorted = [...projection.turnItems].toSorted((a, b) => a.ordinal - b.ordinal);
    const out: BotSubagentActivityStep[] = [];
    for (const item of sorted) {
      const step = summarizeTurnItem(item, gt);
      if (step !== null) out.push(step);
    }
    return out;
  }, [gt, projection]);

  if (steps.length === 0) return null;
  return <InlineStepsList steps={steps} />;
}

function LegacySettledBotTurnActivity({
  environmentId,
  threadId,
  startedAt,
  completedAt,
  isZh,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly startedAt?: string | null | undefined;
  readonly completedAt?: string | null | undefined;
  readonly isZh: boolean;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const threadState = useEnvironmentThread(environmentId, threadId);
  const projection = Option.getOrNull(threadState.data);

  const steps = useMemo<ReadonlyArray<BotSubagentActivityStep>>(() => {
    if (!projection) return [];
    const sorted = [...projection.turnItems].toSorted((a, b) => a.ordinal - b.ordinal);
    const out: BotSubagentActivityStep[] = [];
    for (const item of sorted) {
      const step = summarizeTurnItem(item, gt);
      if (step !== null) out.push(step);
    }
    return out;
  }, [gt, projection]);

  if (steps.length === 0) return null;

  const elapsed = formatSettledTurnElapsed(startedAt, completedAt, isZh);
  const summaryLabel = zhEn(
    isZh,
    `已执行 ${steps.length} 步${elapsed ? ` · ${elapsed}` : ""}`,
    `Worked ${steps.length} ${steps.length === 1 ? "step" : "steps"}${elapsed ? ` · ${elapsed}` : ""}`,
  );

  return (
    <div className="mb-1.5">
      <button
        type="button"
        data-testid="bot-room-settled-activity-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex cursor-pointer items-center gap-1 rounded-md py-0.5 pr-1.5 text-[11.5px] text-muted-foreground/80 transition-colors hover:text-foreground"
      >
        {expanded ? (
          <ChevronDownIcon className="size-3 shrink-0" aria-hidden />
        ) : (
          <ChevronRightIcon className="size-3 shrink-0" aria-hidden />
        )}
        <span className="tabular-nums">{summaryLabel}</span>
      </button>
      {expanded ? <InlineStepsList steps={steps} /> : null}
    </div>
  );
}

/**
 * Whisper-quiet 1-line inline tool disclosure shown above a settled Bot reply ONLY when
 * the Bot actually executed tool/file/command steps during that turn (0 steps -> renders null).
 * When `stepCount` is persisted in metadata, renders immediately on frame 0 without opening any
 * WebSocket thread subscription until the user clicks to expand.
 */
function SettledBotTurnActivity({
  environmentId,
  threadId,
  stepCount,
  startedAt,
  completedAt,
  isZh,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly stepCount?: number | null | undefined;
  readonly startedAt?: string | null | undefined;
  readonly completedAt?: string | null | undefined;
  readonly isZh: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  if (stepCount === 0) return null;
  if (stepCount == null) {
    return (
      <LegacySettledBotTurnActivity
        environmentId={environmentId}
        threadId={threadId}
        startedAt={startedAt}
        completedAt={completedAt}
        isZh={isZh}
      />
    );
  }

  const elapsed = formatSettledTurnElapsed(startedAt, completedAt, isZh);
  const summaryLabel = zhEn(
    isZh,
    `已执行 ${stepCount} 步${elapsed ? ` · ${elapsed}` : ""}`,
    `Worked ${stepCount} ${stepCount === 1 ? "step" : "steps"}${elapsed ? ` · ${elapsed}` : ""}`,
  );

  return (
    <div className="mb-1.5">
      <button
        type="button"
        data-testid="bot-room-settled-activity-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex cursor-pointer items-center gap-1 rounded-md py-0.5 pr-1.5 text-[11.5px] text-muted-foreground/80 transition-colors hover:text-foreground"
      >
        {expanded ? (
          <ChevronDownIcon className="size-3 shrink-0" aria-hidden />
        ) : (
          <ChevronRightIcon className="size-3 shrink-0" aria-hidden />
        )}
        <span className="tabular-nums">{summaryLabel}</span>
      </button>
      {expanded ? (
        <SettledBotTurnStepsLoader environmentId={environmentId} threadId={threadId} />
      ) : null}
    </div>
  );
}

/**
 * Live in-stream Bot message rendered while a Bot is actively working on its turn:
 * streams real-time tool steps and live Markdown prose directly in the conversation lane.
 */
function LiveBotTurnMessage({
  environmentId,
  botId,
  bot,
  name,
  isLead,
  accent,
  activeTurn,
  cwd,
  isZh,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: TaskAgentId;
  readonly bot: Bot | undefined;
  readonly name: string;
  readonly isLead: boolean;
  readonly accent: string;
  readonly activeTurn: BotRoomActiveTurn | undefined;
  readonly cwd: string | undefined;
  readonly isZh: boolean;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks live elapsed duration once per second only while this Bot turn is actively running
  useEffect(() => {
    if (!activeTurn) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeTurn]);

  const threadState = useEnvironmentThread(
    environmentId,
    activeTurn?.threadId ?? bot?.threadId ?? ("room-turn-idle" as ThreadId),
  );
  const projection = activeTurn ? Option.getOrNull(threadState.data) : null;
  const activity = useMemo(() => deriveBotSubagentLiveActivity(projection, gt), [gt, projection]);
  const elapsed = activeTurn ? formatTurnElapsed(activeTurn.startedAt, null, nowMs, isZh) : null;
  const streamingText = activity.latestAssistantText
    ? sanitizeRoomBotProse(activity.latestAssistantText)
    : "";
  const threadRef = activeTurn ? scopeThreadRef(environmentId, activeTurn.threadId) : undefined;

  const statusText = activity.currentAction
    ? activity.currentAction
    : zhEn(isZh, "正在思考…", "Thinking…");
  const metaSuffix = [
    activity.stepCount > 0
      ? zhEn(isZh, `${activity.stepCount} 步`, `${activity.stepCount} steps`)
      : null,
    elapsed,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      data-testid="bot-room-thinking-bubble"
      data-bot-id={botId}
      className="flex items-start gap-3"
    >
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center">
        <BotAvatar botId={botId} appearance={bot?.appearance} size={26} state="thinking" live />
      </div>
      <div className="flex min-w-0 flex-1 flex-col items-start">
        <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
          <span
            className="font-medium"
            style={{
              color: `color-mix(in srgb, ${accent} 78%, var(--foreground))`,
            }}
          >
            {name}
          </span>
          {isLead ? (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              <CrownIcon className="size-2.5" aria-hidden />
              {zhEn(isZh, "组长", "Lead")}
            </span>
          ) : null}
        </div>

        {activity.recentSteps.length > 0 ? (
          <div className="w-full">
            <button
              type="button"
              data-testid="bot-room-live-activity-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <Spinner size="xs" />
              <span className="truncate">{statusText}</span>
              {metaSuffix ? (
                <span className="shrink-0 tabular-nums opacity-75">· {metaSuffix}</span>
              ) : null}
              {expanded ? (
                <ChevronDownIcon className="size-3 shrink-0 opacity-70" aria-hidden />
              ) : (
                <ChevronRightIcon className="size-3 shrink-0 opacity-70" aria-hidden />
              )}
            </button>
            {expanded ? <InlineStepsList steps={activity.recentSteps} /> : null}
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 py-0.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1" aria-hidden>
              <span className="size-1.5 animate-pulse rounded-full bg-primary/80" />
              <span
                className="size-1.5 animate-pulse rounded-full bg-primary/55"
                style={{ animationDelay: "160ms" }}
              />
              <span
                className="size-1.5 animate-pulse rounded-full bg-primary/35"
                style={{ animationDelay: "320ms" }}
              />
            </span>
            <span>{statusText}</span>
            {elapsed ? <span className="tabular-nums opacity-75">· {elapsed}</span> : null}
          </div>
        )}

        {streamingText ? (
          <div className="mt-1.5 min-w-0 w-full text-foreground">
            <ChatMarkdown
              text={streamingText}
              cwd={cwd}
              threadRef={threadRef}
              isStreaming
              renderInsights
              previewMarkdownFences
              lineBreaks={shouldPreserveAssistantLineBreaks(streamingText)}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CopyMessageButton({ text, isZh }: { readonly text: string; readonly isZh: boolean }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).catch(() => {});
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      }}
      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      {copied ? (
        <CheckIcon className="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden />
      ) : (
        <CopyIcon className="size-3" aria-hidden />
      )}
      <span>{copied ? zhEn(isZh, "已复制", "Copied") : zhEn(isZh, "复制", "Copy")}</span>
    </button>
  );
}

const LONG_BOT_MSG_CHAR_THRESHOLD = 3800;
const LONG_BOT_MSG_LINE_THRESHOLD = 72;

function CollapsibleBotProse({
  text,
  cwd,
  threadRef,
  isZh,
}: {
  readonly text: string;
  readonly cwd: string | undefined;
  readonly threadRef: ReturnType<typeof scopeThreadRef> | undefined;
  readonly isZh: boolean;
}) {
  const isLong =
    text.length > LONG_BOT_MSG_CHAR_THRESHOLD ||
    text.split(/\r?\n/u).length > LONG_BOT_MSG_LINE_THRESHOLD;
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <div className={cn("relative", isLong && !expanded && "max-h-[34rem] overflow-hidden")}>
        <ChatMarkdown
          text={text}
          cwd={cwd}
          threadRef={threadRef}
          isStreaming={false}
          renderInsights
          previewMarkdownFences
          lineBreaks={shouldPreserveAssistantLineBreaks(text)}
        />
        {isLong && !expanded ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-background via-background/85 to-transparent"
          />
        ) : null}
      </div>
      {isLong ? (
        <button
          type="button"
          data-testid="bot-room-expand-prose"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {expanded ? (
            <>
              <ChevronUpIcon className="size-3" aria-hidden />
              <span>{zhEn(isZh, "收起", "Show less")}</span>
            </>
          ) : (
            <>
              <ChevronDownIcon className="size-3" aria-hidden />
              <span>{zhEn(isZh, "展开全文", "Read full message")}</span>
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}

function HumanMessageImages({
  environmentId,
  images,
  hasTextBelow,
  localPreviewUrlByAttachmentId,
  isZh,
  onExpandImages,
}: {
  readonly environmentId: EnvironmentId;
  readonly images: ReadonlyArray<ChatImageAttachment>;
  readonly hasTextBelow: boolean;
  readonly localPreviewUrlByAttachmentId?: ReadonlyMap<string, string> | undefined;
  readonly isZh: boolean;
  readonly onExpandImages?: ((preview: BotRoomImageLightboxState) => void) | undefined;
}) {
  const resources = useMemo(
    () =>
      images.map((image) => ({
        _tag: "attachment" as const,
        attachmentId: image.id,
      })),
    [images],
  );
  const signedUrls = useAssetUrls(environmentId, resources);

  const resolvedImages = useMemo(
    () =>
      images.map((image, index) => ({
        image,
        src: signedUrls[index] ?? localPreviewUrlByAttachmentId?.get(image.id) ?? null,
      })),
    [images, localPreviewUrlByAttachmentId, signedUrls],
  );

  const openLightbox = (clickedId: string) => {
    if (!onExpandImages) return;
    const lightboxItems: BotRoomImageLightboxItem[] = [];
    let clickedIndex = 0;
    for (const entry of resolvedImages) {
      if (!entry.src) continue;
      if (entry.image.id === clickedId) clickedIndex = lightboxItems.length;
      lightboxItems.push({
        id: entry.image.id,
        name: entry.image.name,
        mimeType: entry.image.mimeType,
        src: entry.src,
      });
    }
    if (lightboxItems.length > 0) {
      onExpandImages({ items: lightboxItems, index: clickedIndex });
    }
  };

  const single = resolvedImages.length === 1;

  return (
    <div
      data-testid="bot-room-human-images"
      className={cn(
        hasTextBelow && "mb-2",
        single ? "inline-block max-w-full" : "grid max-w-sm grid-cols-2 gap-1.5",
      )}
    >
      {resolvedImages.map(({ image, src }) => (
        <div
          key={image.id}
          data-testid={`bot-room-human-image-${image.id}`}
          className={cn(
            "relative overflow-hidden rounded-xl bg-background/60 ring-1 ring-inset ring-black/10 dark:ring-white/12",
            !single && "aspect-[4/3]",
          )}
        >
          {src ? (
            <button
              type="button"
              onClick={() => openLightbox(image.id)}
              aria-label={zhEn(isZh, `查看大图 ${image.name}`, `Preview ${image.name}`)}
              className="block size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <AttachmentImage
                name={image.name}
                mimeType={image.mimeType}
                src={src}
                alt={image.name}
                decoding="async"
                loading="lazy"
                className={cn(
                  "block transform-gpu",
                  single ? "max-h-64 max-w-full object-contain" : "size-full object-cover",
                )}
              />
            </button>
          ) : (
            <div
              className={cn(
                "flex min-h-[72px] items-center justify-center px-3 py-4 text-center text-[11px] text-muted-foreground",
                single && "w-48 max-w-full",
              )}
            >
              <span className="truncate">{image.name}</span>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function HumanMessageFiles({
  environmentId,
  files,
  hasTextBelow,
  isZh,
}: {
  readonly environmentId: EnvironmentId;
  readonly files: ReadonlyArray<ChatFileAttachment>;
  readonly hasTextBelow: boolean;
  readonly isZh: boolean;
}) {
  const resources = useMemo(
    () =>
      files.map((file) => ({
        _tag: "attachment" as const,
        attachmentId: file.id,
      })),
    [files],
  );
  const signedUrls = useAssetUrls(environmentId, resources);

  return (
    <div
      data-testid="bot-room-human-files"
      className={cn("flex flex-wrap items-center gap-1.5", hasTextBelow && "mb-2")}
    >
      {files.map((file, index) => {
        const href = signedUrls[index];
        const chipClass =
          "inline-flex max-w-64 items-center gap-1.5 rounded-xl bg-background/70 px-2.5 py-1.5 text-xs text-foreground ring-1 ring-inset ring-black/8 dark:ring-white/12";
        const content = (
          <>
            <FileIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 truncate font-medium">{file.name}</span>
            <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">
              {formatRoomFileSize(file.sizeBytes)}
            </span>
          </>
        );
        return href ? (
          <a
            key={file.id}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            download={file.name}
            data-testid={`bot-room-human-file-${file.id}`}
            aria-label={zhEn(isZh, `打开附件 ${file.name}`, `Open attachment ${file.name}`)}
            className={cn(chipClass, "transition-colors hover:bg-background/95")}
          >
            {content}
          </a>
        ) : (
          <div key={file.id} data-testid={`bot-room-human-file-${file.id}`} className={chipClass}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

export interface BotRoomMessageStreamProps {
  readonly environmentId: EnvironmentId;
  readonly detail: BotRoomDetail;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly projectCwdById?: ReadonlyMap<ProjectId, string> | undefined;
  readonly topClearancePx?: number | undefined;
  readonly hydrating?: boolean | undefined;
  readonly localPreviewUrlByAttachmentId?: ReadonlyMap<string, string> | undefined;
  readonly onExpandImages?: ((preview: BotRoomImageLightboxState) => void) | undefined;
  readonly onSelectTargetBot: (botId: TaskAgentId) => void;
  readonly onPickStarter: (prompt: string) => void;
  readonly onReplyMessage: (target: BotRoomReplyTarget) => void;
  readonly onPinDecision: (msg: BotRoomMessage) => void;
  readonly onCrystallizeMessage: (msg: BotRoomMessage) => void;
}

export function BotRoomMessageStream({
  environmentId,
  detail,
  botById,
  projectCwdById,
  topClearancePx = 86,
  hydrating = false,
  localPreviewUrlByAttachmentId,
  onExpandImages,
  onSelectTargetBot,
  onPickStarter,
  onReplyMessage,
  onPinDecision,
  onCrystallizeMessage,
}: BotRoomMessageStreamProps) {
  const isZh = useIsZhLocale();
  const locale = useLocale();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const laneRef = useRef<HTMLDivElement | null>(null);
  const lastRoomIdRef = useRef<string | null>(null);
  const lastScrollKeyRef = useRef<string | null>(null);
  const lastHumanMessageIdRef = useRef<string | null>(null);
  const lastAutoScrollAtRef = useRef<number>(0);
  const lastClientHeightRef = useRef<number>(0);
  const wasNearBottomRef = useRef(true);

  const { room } = detail;
  const boundRoomProjectCwd = useMemo(() => {
    if (!projectCwdById) return undefined;
    for (const ref of room.contextRefs) {
      if (ref.kind === "project") {
        const cwd = projectCwdById.get(ref.id as ProjectId);
        if (cwd) return cwd;
      }
    }
    return undefined;
  }, [projectCwdById, room.contextRefs]);

  const visibleMessages = useMemo(
    () => detail.messages.filter((msg) => !msg.hiddenReason && !LEGACY_CARD_KINDS.has(msg.kind)),
    [detail.messages],
  );

  const latestHumanMessageId = useMemo(() => {
    for (let idx = visibleMessages.length - 1; idx >= 0; idx -= 1) {
      if (visibleMessages[idx]!.kind === "human") {
        return visibleMessages[idx]!.id;
      }
    }
    return null;
  }, [visibleMessages]);

  const rt = room.runtime;
  const rtActiveRef = useRef(rt.active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes latest active turn status to the persistent ResizeObserver callback without re-subscribing
  useEffect(() => {
    rtActiveRef.current = rt.active;
  }, [rt.active]);
  const activeTurnByBotId = useMemo(() => {
    const map = new Map<string, BotRoomActiveTurn>();
    for (const turn of rt.activeTurns ?? []) {
      map.set(turn.botId, turn);
    }
    return map;
  }, [rt.activeTurns]);

  const liveBotIds = useMemo(() => {
    if (!rt.active) return [] as TaskAgentId[];
    const ids = new Set<TaskAgentId>(rt.thinkingBotIds);
    for (const turn of rt.activeTurns ?? []) {
      ids.add(turn.botId);
    }
    return [...ids];
  }, [rt.active, rt.activeTurns, rt.thinkingBotIds]);

  const queuedBotIds = rt.active ? rt.queuedBotIds : [];
  const hasTranscriptLane = visibleMessages.length > 0 || rt.active;
  const scrollTriggerKey = `${room.id}:${visibleMessages.length}:${liveBotIds.length}:${queuedBotIds.length}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-scrolls the transcript to bottom on room open, new user messages, and new Bot replies when pinned near bottom
  useEffect(() => {
    if (hydrating) return;
    const el = scrollRef.current;
    if (!el) return;
    const isRoomSwitch = lastRoomIdRef.current !== room.id;
    const isNewHumanMessage =
      !isRoomSwitch &&
      latestHumanMessageId !== null &&
      latestHumanMessageId !== lastHumanMessageIdRef.current;
    if (!isRoomSwitch && !isNewHumanMessage && lastScrollKeyRef.current === scrollTriggerKey) {
      return;
    }
    lastRoomIdRef.current = room.id;
    lastScrollKeyRef.current = scrollTriggerKey;
    lastHumanMessageIdRef.current = latestHumanMessageId;
    if (isRoomSwitch || isNewHumanMessage || wasNearBottomRef.current) {
      wasNearBottomRef.current = true;
      lastAutoScrollAtRef.current = performance.now();
      el.scrollTop = el.scrollHeight;
      lastClientHeightRef.current = el.clientHeight;
    }
  }, [hydrating, latestHumanMessageId, room.id, scrollTriggerKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps viewport pinned to bottom across async Markdown/step layout after turn settlement and when composer height changes
  useEffect(() => {
    if (hydrating) return;
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    lastClientHeightRef.current = el.clientHeight;
    const observer = new ResizeObserver(() => {
      const currEl = scrollRef.current;
      if (!currEl) return;
      const prevClientHeight = lastClientHeightRef.current;
      const nextClientHeight = currEl.clientHeight;
      lastClientHeightRef.current = nextClientHeight;
      const containerResized = prevClientHeight > 0 && nextClientHeight !== prevClientHeight;
      const settlingNewMessage = performance.now() - lastAutoScrollAtRef.current < 1800;
      if (
        wasNearBottomRef.current &&
        (rtActiveRef.current || settlingNewMessage || containerResized)
      ) {
        currEl.scrollTop = currEl.scrollHeight;
      }
    });
    observer.observe(el);
    const lane = hasTranscriptLane ? laneRef.current : null;
    if (lane) observer.observe(lane);
    return () => observer.disconnect();
  }, [hasTranscriptLane, hydrating]);

  const stageClearanceFadeStart = Math.max(24, topClearancePx - 28);
  const stageClearanceFadeMid = Math.max(stageClearanceFadeStart + 8, topClearancePx - 12);
  const stageClearanceFadeEnd = topClearancePx + 4;
  const stageScrollMask = `linear-gradient(to bottom, transparent 0px, transparent ${stageClearanceFadeStart}px, rgb(0 0 0 / 28%) ${stageClearanceFadeMid}px, rgb(0 0 0 / 78%) ${topClearancePx - 2}px, black ${stageClearanceFadeEnd}px), linear-gradient(black, black)`;
  const scrollStreamStyle: CSSProperties = {
    paddingTop: topClearancePx,
    WebkitMaskImage: stageScrollMask,
    maskImage: stageScrollMask,
    WebkitMaskPosition: "top left, top right",
    maskPosition: "top left, top right",
    WebkitMaskRepeat: "no-repeat",
    maskRepeat: "no-repeat",
    WebkitMaskSize:
      "calc(100% - var(--app-scrollbar-width, 10px)) 100%, var(--app-scrollbar-width, 10px) 100%",
    maskSize:
      "calc(100% - var(--app-scrollbar-width, 10px)) 100%, var(--app-scrollbar-width, 10px) 100%",
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        ref={scrollRef}
        data-testid="bot-room-message-stream"
        style={scrollStreamStyle}
        onScroll={(e) => {
          const el = e.currentTarget;
          lastClientHeightRef.current = el.clientHeight;
          wasNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
        }}
        className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 pb-8 sm:px-8"
      >
        {hydrating ? null : visibleMessages.length === 0 && !rt.active ? (
          <BotRoomEmptyRoundtable
            room={room}
            botById={botById}
            onSelectBot={onSelectTargetBot}
            onPickStarter={onPickStarter}
          />
        ) : (
          <div ref={laneRef} className="chat-content-lane flex flex-col gap-5">
            {visibleMessages.map((msg, index) => {
              const previous = index > 0 ? visibleMessages[index - 1]! : null;
              const prevMs = parseIsoMs(previous?.createdAt);
              const currMs = parseIsoMs(msg.createdAt);
              const showTimeDivider = shouldShowTimestampDivider(prevMs, currMs);

              const timeDivider =
                showTimeDivider && currMs !== null ? (
                  <div className="py-1.5 text-center text-[11px] tabular-nums text-muted-foreground/70">
                    {formatDialogueTimestamp(currMs, locale)}
                  </div>
                ) : null;

              if (msg.kind === "system") {
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div className="flex justify-center py-0.5">
                      <span className="rounded-full bg-muted/55 px-3 py-0.5 text-[11px] text-muted-foreground">
                        {msg.text}
                      </span>
                    </div>
                  </Fragment>
                );
              }

              if (msg.kind === "decision") {
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div
                      data-bot-room-compact-markdown=""
                      className="flex w-full items-start gap-2.5 rounded-2xl border border-primary/20 bg-primary/[0.04] px-4 py-3 text-xs"
                    >
                      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
                        <PinIcon className="size-3.5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <span className="text-[11px] font-semibold tracking-wide text-primary">
                          {zhEn(isZh, "已固定群决议", "Pinned Room Decision")}
                        </span>
                        <ChatMarkdown
                          text={msg.text}
                          cwd={undefined}
                          isStreaming={false}
                          lineBreaks
                          className="text-foreground/95"
                        />
                      </div>
                    </div>
                  </Fragment>
                );
              }

              if (msg.kind === "human") {
                const parsedHuman = parseHumanReplyEnvelope(msg.text);
                const humanImages = (msg.attachments ?? []).filter(isRoomImageAttachment);
                const humanFiles = (msg.attachments ?? []).filter(isRoomFileAttachment);
                const hasBodyText = parsedHuman.body.trim().length > 0;
                const explicitIds = msg.mentionedBotIds ?? [];
                const calledTargets =
                  explicitIds.length > 0
                    ? explicitIds.map((botId) => {
                        const bot = botById.get(botId);
                        const member = room.members.find((m) => m.botId === botId);
                        return {
                          botId,
                          name: bot?.agent.name ?? member?.name ?? botId,
                          bot,
                        };
                      })
                    : extractHandoffMentions(parsedHuman.body, room.members, null).map((m) => ({
                        botId: m.botId,
                        name: m.name,
                        bot: botById.get(m.botId),
                      }));

                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div className="flex justify-end" data-message-role="user">
                      <div
                        data-user-message-bubble=""
                        className="relative min-w-0 max-w-[80%] rounded-2xl bg-message p-3 text-message-foreground"
                      >
                        {calledTargets.length > 0 ? (
                          <div
                            data-testid="bot-room-human-mentions"
                            className="mb-1.5 flex flex-wrap items-center gap-1.5"
                          >
                            {calledTargets.map((target) => (
                              <button
                                key={target.botId}
                                type="button"
                                aria-label={target.name}
                                data-testid={`bot-room-human-mention-${target.botId}`}
                                onClick={() => onSelectTargetBot(target.botId)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-background/65 py-0.5 pr-2 pl-1 text-xs font-medium text-foreground/85 transition-colors hover:bg-background/90"
                              >
                                <span className="pl-0.5 text-[11px] text-muted-foreground/85">
                                  @
                                </span>
                                <BotAvatar
                                  botId={target.botId}
                                  appearance={target.bot?.appearance}
                                  size={16}
                                  state="idle"
                                />
                                <span>{shortBotMentionLabel(target.name)}</span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                        {parsedHuman.replyAuthor ? (
                          <div className="mb-2 flex items-center gap-1.5 rounded-lg bg-background/55 px-2.5 py-1 text-xs text-muted-foreground">
                            <CornerUpLeftIcon className="size-3 shrink-0" aria-hidden />
                            <span className="shrink-0 font-medium text-foreground/85">
                              {parsedHuman.replyAuthor}
                            </span>
                            {parsedHuman.replySnippet ? (
                              <span className="truncate">{parsedHuman.replySnippet}</span>
                            ) : null}
                          </div>
                        ) : null}
                        {humanImages.length > 0 ? (
                          <HumanMessageImages
                            environmentId={environmentId}
                            images={humanImages}
                            hasTextBelow={humanFiles.length > 0 || hasBodyText}
                            localPreviewUrlByAttachmentId={localPreviewUrlByAttachmentId}
                            isZh={isZh}
                            onExpandImages={onExpandImages}
                          />
                        ) : null}
                        {humanFiles.length > 0 ? (
                          <HumanMessageFiles
                            environmentId={environmentId}
                            files={humanFiles}
                            hasTextBelow={hasBodyText}
                            isZh={isZh}
                          />
                        ) : null}
                        {hasBodyText ? (
                          <ChatMarkdown
                            text={parsedHuman.body}
                            cwd={undefined}
                            isStreaming={false}
                            lineBreaks
                            parseRawHtml={false}
                            className="text-message-foreground user-message-markdown"
                          />
                        ) : null}
                      </div>
                    </div>
                  </Fragment>
                );
              }

              // Pure editorial Bot dialogue unified 1:1 with Evie regular chat typography (zero card soup)
              const cleanProse = sanitizeRoomBotProse(msg.text);
              if (!cleanProse) return null;

              const bot = msg.authorBotId ? botById.get(msg.authorBotId) : undefined;
              const isLead = msg.authorBotId !== null && room.leadBotId === msg.authorBotId;
              const accent = resolveMemberAccent(msg.authorBotId ?? msg.authorName, bot);
              const sameSpeakerAsPrev =
                !showTimeDivider &&
                previous?.kind === "bot" &&
                previous.authorBotId === msg.authorBotId;
              const handoffs = extractHandoffMentions(cleanProse, room.members, msg.authorBotId);
              const msgThreadId = msg.workThreadId ?? bot?.threadId ?? null;
              const msgThreadRef = msgThreadId
                ? scopeThreadRef(environmentId, msgThreadId)
                : undefined;
              const msgCwd =
                boundRoomProjectCwd ??
                (bot?.projectId ? projectCwdById?.get(bot.projectId) : undefined);

              return (
                <Fragment key={msg.id}>
                  {timeDivider}
                  <div
                    data-testid="bot-room-bot-message"
                    data-message-role="assistant"
                    data-bot-id={msg.authorBotId ?? undefined}
                    className={cn("group flex items-start gap-3", sameSpeakerAsPrev && "-mt-2.5")}
                  >
                    <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center">
                      {!sameSpeakerAsPrev ? (
                        <button
                          type="button"
                          aria-label={zhEn(
                            isZh,
                            `点名 ${msg.authorName}`,
                            `Target ${msg.authorName}`,
                          )}
                          onClick={() => {
                            if (msg.authorBotId) onSelectTargetBot(msg.authorBotId);
                          }}
                          className="cursor-pointer rounded-full outline-none transition-transform duration-150 hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <BotAvatar
                            botId={msg.authorBotId ?? "bot"}
                            appearance={bot?.appearance}
                            state="idle"
                            size={26}
                            interactive
                          />
                        </button>
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      {!sameSpeakerAsPrev || handoffs.length > 0 ? (
                        <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
                          {!sameSpeakerAsPrev ? (
                            <>
                              <span
                                className="font-medium"
                                style={{
                                  color: `color-mix(in srgb, ${accent} 78%, var(--foreground))`,
                                }}
                              >
                                {msg.authorName}
                              </span>
                              {isLead ? (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                  <CrownIcon className="size-2.5" aria-hidden />
                                  {zhEn(isZh, "组长", "Lead")}
                                </span>
                              ) : null}
                            </>
                          ) : null}
                          {handoffs.length > 0 ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                              <ArrowRightIcon className="size-3 opacity-65" aria-hidden />
                              {handoffs.map((target) => (
                                <button
                                  key={target.botId}
                                  type="button"
                                  onClick={() => onSelectTargetBot(target.botId)}
                                  className="cursor-pointer rounded-full bg-muted/75 px-1.5 py-0.5 text-[10.5px] font-medium text-foreground/85 transition-colors hover:bg-accent"
                                >
                                  @{target.name}
                                </button>
                              ))}
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      {msg.workThreadId && msg.workStepCount !== 0 ? (
                        <SettledBotTurnActivity
                          environmentId={environmentId}
                          threadId={msg.workThreadId}
                          stepCount={msg.workStepCount}
                          startedAt={msg.workStartedAt}
                          completedAt={msg.workCompletedAt}
                          isZh={isZh}
                        />
                      ) : null}

                      <div className="min-w-0 text-foreground">
                        <CollapsibleBotProse
                          text={cleanProse}
                          cwd={msgCwd}
                          threadRef={msgThreadRef}
                          isZh={isZh}
                        />
                      </div>

                      {/* Subtle hover action bar aligned to prose rail */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-0.5 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100">
                        <button
                          type="button"
                          data-testid={`bot-room-reply-btn-${msg.id}`}
                          onClick={() =>
                            onReplyMessage({
                              messageId: msg.id,
                              botId: msg.authorBotId,
                              authorName: msg.authorName,
                              snippet:
                                cleanTimelinePreviewText(cleanProse, 120) ??
                                cleanProse.slice(0, 120),
                            })
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <CornerUpLeftIcon className="size-3" aria-hidden />
                          <span>{zhEn(isZh, "回复", "Reply")}</span>
                        </button>
                        {msg.authorBotId ? (
                          <button
                            type="button"
                            onClick={() => onSelectTargetBot(msg.authorBotId!)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            <AtSignIcon className="size-3" aria-hidden />
                            <span>{zhEn(isZh, "点名追问", "Target")}</span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onPinDecision(msg)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <PinIcon className="size-3" aria-hidden />
                          <span>{zhEn(isZh, "固定决议", "Pin")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCrystallizeMessage(msg)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <SparklesIcon className="size-3" aria-hidden />
                          <span>{zhEn(isZh, "沉淀资产", "Crystallize")}</span>
                        </button>
                        <CopyMessageButton text={cleanProse} isZh={isZh} />
                      </div>
                    </div>
                  </div>
                </Fragment>
              );
            })}

            {/* Live Active Bot Turn Messages (inline real-time steps + streaming Markdown) */}
            {rt.active && liveBotIds.length === 0 ? (
              <div
                data-testid="bot-room-waking-indicator"
                className="flex items-center justify-center py-1"
              >
                <span className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/75 px-3 py-1 text-[11px] text-muted-foreground">
                  <span className="size-1.5 animate-pulse rounded-full bg-primary/80" aria-hidden />
                  <span>{zhEn(isZh, "正在唤醒群内 Bot…", "Waking Bots in room…")}</span>
                </span>
              </div>
            ) : null}

            {liveBotIds.map((botId) => {
              const bot = botById.get(botId);
              const member = room.members.find((m) => m.botId === botId);
              const name = bot?.agent.name ?? member?.name ?? botId;
              const isLead = room.leadBotId === botId;
              const accent = resolveMemberAccent(botId, bot);
              const activeTurn = activeTurnByBotId.get(botId);
              const botCwd =
                boundRoomProjectCwd ??
                (bot?.projectId ? projectCwdById?.get(bot.projectId) : undefined);
              return (
                <LiveBotTurnMessage
                  key={`live:${botId}`}
                  environmentId={environmentId}
                  botId={botId}
                  bot={bot}
                  name={name}
                  isLead={isLead}
                  accent={accent}
                  activeTurn={activeTurn}
                  cwd={botCwd}
                  isZh={isZh}
                />
              );
            })}

            {/* Queued Next Bots Strip */}
            {queuedBotIds.length > 0 ? (
              <div
                data-testid="bot-room-queued-strip"
                className="flex flex-wrap items-center justify-center gap-2 py-1 text-[11px] text-muted-foreground"
              >
                <span>{zhEn(isZh, "接下来：", "Next:")}</span>
                {queuedBotIds.map((botId) => {
                  const bot = botById.get(botId);
                  const member = room.members.find((m) => m.botId === botId);
                  const name = bot?.agent.name ?? member?.name ?? botId;
                  return (
                    <span
                      key={`queued:${botId}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/75 px-2.5 py-0.5 text-foreground/85"
                    >
                      <BotAvatar
                        botId={botId}
                        appearance={bot?.appearance}
                        size={16}
                        state="working"
                      />
                      <span>{name}</span>
                    </span>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
