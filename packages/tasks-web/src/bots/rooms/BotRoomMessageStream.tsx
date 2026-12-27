import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotRoomDetail, BotRoomMessage, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import { useLocale } from "gt-react";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  AtSignIcon,
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  CornerUpLeftIcon,
  CrownIcon,
  PinIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";

import ChatMarkdown from "../../../../../apps/web/src/components/ChatMarkdown.tsx";
import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { cleanTimelinePreviewText } from "../BotTimelineExchangeCard.tsx";
import { formatDialogueTimestamp, shouldShowTimestampDivider } from "../botConversationMessages.ts";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { BotRoomEmptyRoundtable } from "./BotRoomStage.tsx";
import {
  extractHandoffMentions,
  parseHumanReplyEnvelope,
  resolveMemberAccent,
  type BotRoomReplyTarget,
} from "./botRoomUtils.ts";

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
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

export interface BotRoomMessageStreamProps {
  readonly environmentId: EnvironmentId;
  readonly detail: BotRoomDetail;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly onSelectTargetBot: (botId: TaskAgentId) => void;
  readonly onPickStarter: (prompt: string) => void;
  readonly onReplyMessage: (target: BotRoomReplyTarget) => void;
  readonly onPinDecision: (msg: BotRoomMessage) => void;
  readonly onCrystallizeMessage: (msg: BotRoomMessage) => void;
  readonly onDispatchProposal: (messageId: BotRoomMessage["id"]) => void;
  readonly onDismissProposal: (messageId: BotRoomMessage["id"]) => void;
  readonly onOpenThread?: ((threadId: ThreadId) => void) | undefined;
}

export function BotRoomMessageStream({
  detail,
  botById,
  onSelectTargetBot,
  onPickStarter,
  onReplyMessage,
  onPinDecision,
  onCrystallizeMessage,
  onDispatchProposal,
  onDismissProposal,
  onOpenThread,
}: BotRoomMessageStreamProps) {
  const isZh = useIsZhLocale();
  const locale = useLocale();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastRoomIdRef = useRef<string | null>(null);
  const lastScrollKeyRef = useRef<string | null>(null);

  const { room, messages } = detail;
  const rt = room.runtime;
  const thinkingBotIds = rt.active ? rt.thinkingBotIds : [];
  const queuedBotIds = rt.active ? rt.queuedBotIds : [];
  const scrollTriggerKey = `${room.id}:${messages.length}:${thinkingBotIds.length}:${queuedBotIds.length}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-scrolls the transcript to bottom on room switch and when new messages or live thinking bubbles arrive near bottom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || lastScrollKeyRef.current === scrollTriggerKey) return;
    lastScrollKeyRef.current = scrollTriggerKey;
    const isRoomSwitch = lastRoomIdRef.current !== room.id;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (isRoomSwitch || distanceFromBottom < 140) {
      el.scrollTop = el.scrollHeight;
      lastRoomIdRef.current = room.id;
    }
  }, [room.id, scrollTriggerKey]);

  const thinkingPhaseText =
    rt.phase === "wrapup"
      ? zhEn(isZh, "主持人正在汇总本轮决议…", "Summarizing room decisions…")
      : rt.phase === "relay"
        ? zhEn(isZh, "被 @ 点名，正在接力回复…", "Responding to @mention…")
        : zhEn(isZh, "正在首轮独立思考…", "Thinking independently…");

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Soft GrokBot top scrim so scrolled messages glide cleanly beneath the room bar */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-gradient-to-b from-background via-background/70 to-transparent"
      />
      <div
        ref={scrollRef}
        data-testid="bot-room-message-stream"
        className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 pt-5 pb-8 sm:px-8"
      >
        {messages.length === 0 && !rt.active ? (
          <BotRoomEmptyRoundtable
            room={room}
            botById={botById}
            onSelectBot={onSelectTargetBot}
            onPickStarter={onPickStarter}
          />
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-3.5">
            {messages.map((msg, index) => {
              const previous = index > 0 ? messages[index - 1]! : null;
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
                    <div className="mx-auto flex w-full max-w-xl items-start gap-2.5 rounded-2xl border border-primary/20 bg-primary/[0.05] px-4 py-3 text-xs">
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
                          className="text-xs leading-relaxed text-foreground/95"
                        />
                      </div>
                    </div>
                  </Fragment>
                );
              }

              if (msg.kind === "proposal" && msg.proposal) {
                const prop = msg.proposal;
                const targetBot = botById.get(prop.targetBotId);
                const statusBadgeLabel =
                  prop.status === "pending"
                    ? zhEn(isZh, "待确认", "Pending")
                    : prop.status === "dispatched"
                      ? zhEn(isZh, "已派发", "Dispatched")
                      : prop.status === "dismissed"
                        ? zhEn(isZh, "已忽略", "Dismissed")
                        : prop.status === "completed"
                          ? zhEn(isZh, "已完成", "Completed")
                          : zhEn(isZh, "失败", "Failed");
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div
                      data-testid={`bot-room-proposal-${prop.proposalId}`}
                      className="mx-auto w-full max-w-xl space-y-2.5 rounded-2xl border border-border/80 bg-card/90 p-4 text-xs shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <BotAvatar
                            botId={prop.targetBotId}
                            appearance={targetBot?.appearance}
                            size={24}
                            state={prop.status === "dispatched" ? "working" : "idle"}
                          />
                          <div className="min-w-0">
                            <span className="block truncate font-semibold text-foreground">
                              {prop.targetBotName}
                            </span>
                            <span className="text-[10.5px] text-muted-foreground">
                              {prop.kind === "write"
                                ? zhEn(isZh, "代码/文件变更建议", "Write Action Proposal")
                                : zhEn(isZh, "只读深度调研建议", "Research Proposal")}
                            </span>
                          </div>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium",
                            prop.status === "pending"
                              ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                              : prop.status === "dispatched" || prop.status === "completed"
                                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                : "bg-muted text-muted-foreground",
                          )}
                        >
                          {statusBadgeLabel}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-foreground">{prop.title}</p>
                      <ChatMarkdown
                        text={prop.task}
                        cwd={undefined}
                        isStreaming={false}
                        lineBreaks
                        className="text-xs leading-relaxed text-muted-foreground"
                      />
                      {prop.status === "pending" && prop.readOnlyFallbackReason ? (
                        <p className="rounded-lg border border-border/60 bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                          {zhEn(
                            isZh,
                            "当前模型暂不支持免确认自动只读运行，请点击下方「一键派发执行」手动启动。",
                            "This model does not support unattended read-only auto-run. Click Dispatch Task below to start it manually.",
                          )}
                        </p>
                      ) : null}
                      {prop.status === "pending" ? (
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => onDismissProposal(msg.id)}
                          >
                            {zhEn(isZh, "忽略", "Dismiss")}
                          </Button>
                          <Button size="xs" onClick={() => onDispatchProposal(msg.id)}>
                            <CheckCircle2Icon className="mr-1 size-3" aria-hidden />
                            {zhEn(isZh, "一键派发执行", "Dispatch Task")}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </Fragment>
                );
              }

              if (msg.kind === "work_card") {
                const workerBot = msg.authorBotId ? botById.get(msg.authorBotId) : undefined;
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/65 px-3.5 py-2.5 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        {msg.authorBotId ? (
                          <BotAvatar
                            botId={msg.authorBotId}
                            appearance={workerBot?.appearance}
                            size={20}
                            state="working"
                          />
                        ) : (
                          <WrenchIcon
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                        )}
                        <span className="truncate text-foreground/85">{msg.text}</span>
                      </div>
                      {msg.workThreadId && onOpenThread ? (
                        <button
                          type="button"
                          onClick={() => onOpenThread(msg.workThreadId!)}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/70 bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          <span>{zhEn(isZh, "查看执行", "Open")}</span>
                          <ArrowUpRightIcon className="size-3" aria-hidden />
                        </button>
                      ) : null}
                    </div>
                  </Fragment>
                );
              }

              if (msg.kind === "human") {
                const parsedHuman = parseHumanReplyEnvelope(msg.text);
                return (
                  <Fragment key={msg.id}>
                    {timeDivider}
                    <div className="flex justify-end">
                      <div className="flex max-w-[82%] flex-col items-end gap-1 sm:max-w-[74%]">
                        <div className="w-fit max-w-full rounded-2xl rounded-br-sm border border-primary/20 bg-[color-mix(in_srgb,var(--primary)_10%,var(--card))] px-4 py-2.5 text-sm leading-relaxed text-foreground shadow-2xs dark:border-primary/25 dark:bg-[color-mix(in_srgb,var(--primary)_18%,var(--card))]">
                          {parsedHuman.replyAuthor ? (
                            <div className="mb-1.5 flex items-center gap-1.5 rounded-lg border border-border/45 bg-background/55 px-2.5 py-1 text-[11px] text-muted-foreground">
                              <CornerUpLeftIcon className="size-3 shrink-0" aria-hidden />
                              <span className="shrink-0 font-medium text-foreground/85">
                                {parsedHuman.replyAuthor}
                              </span>
                              {parsedHuman.replySnippet ? (
                                <span className="truncate">{parsedHuman.replySnippet}</span>
                              ) : null}
                            </div>
                          ) : null}
                          <div className="whitespace-pre-wrap break-words">{parsedHuman.body}</div>
                        </div>
                      </div>
                    </div>
                  </Fragment>
                );
              }

              // Bot message bubble (GrokBot multi-Bot group chat craft)
              const bot = msg.authorBotId ? botById.get(msg.authorBotId) : undefined;
              const isLead = msg.authorBotId !== null && room.leadBotId === msg.authorBotId;
              const accent = resolveMemberAccent(msg.authorBotId ?? msg.authorName, bot);
              const sameSpeakerAsPrev =
                !showTimeDivider &&
                previous?.kind === "bot" &&
                previous.authorBotId === msg.authorBotId;
              const handoffs = extractHandoffMentions(msg.text, room.members, msg.authorBotId);

              return (
                <Fragment key={msg.id}>
                  {timeDivider}
                  <div
                    data-testid="bot-room-bot-message"
                    data-bot-id={msg.authorBotId ?? undefined}
                    className={cn("group flex items-start gap-2.5", sameSpeakerAsPrev && "-mt-2")}
                  >
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center">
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
                            size={30}
                            interactive
                          />
                        </button>
                      ) : null}
                    </div>

                    <div className="flex min-w-0 max-w-[84%] flex-col items-start sm:max-w-[78%]">
                      {!sameSpeakerAsPrev ? (
                        <div className="mb-1 flex flex-wrap items-center gap-1.5 pl-1 text-xs">
                          <span
                            className="font-semibold"
                            style={{
                              color: `color-mix(in srgb, ${accent} 76%, var(--foreground))`,
                            }}
                          >
                            {msg.authorName}
                          </span>
                          {isLead ? (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                              <CrownIcon className="size-2.5" aria-hidden />
                              {zhEn(isZh, "主持人", "Lead")}
                            </span>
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

                      <div
                        className="w-fit max-w-full rounded-2xl rounded-tl-sm border px-4 py-3 text-sm leading-relaxed text-foreground/95 shadow-2xs"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${accent} 5.5%, var(--card))`,
                          borderColor: `color-mix(in srgb, ${accent} 20%, var(--border))`,
                        }}
                      >
                        <ChatMarkdown
                          text={msg.text}
                          cwd={undefined}
                          isStreaming={false}
                          lineBreaks
                          className="text-sm leading-relaxed text-foreground/95"
                        />
                      </div>

                      {/* GrokBot Hover Action Bar */}
                      <div className="mt-1 flex flex-wrap items-center gap-0.5 pl-1 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100">
                        <button
                          type="button"
                          data-testid={`bot-room-reply-btn-${msg.id}`}
                          onClick={() =>
                            onReplyMessage({
                              messageId: msg.id,
                              botId: msg.authorBotId,
                              authorName: msg.authorName,
                              snippet:
                                cleanTimelinePreviewText(msg.text, 120) ?? msg.text.slice(0, 120),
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
                        <CopyMessageButton text={msg.text} isZh={isZh} />
                      </div>
                    </div>
                  </div>
                </Fragment>
              );
            })}

            {/* Live Multi-Bot Thinking Bubbles (GrokBot live presence inside transcript) */}
            {rt.active && thinkingBotIds.length === 0 ? (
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

            {thinkingBotIds.map((botId) => {
              const bot = botById.get(botId);
              const member = room.members.find((m) => m.botId === botId);
              const name = bot?.agent.name ?? member?.name ?? botId;
              const accent = resolveMemberAccent(botId, bot);
              return (
                <div
                  key={`thinking:${botId}`}
                  data-testid="bot-room-thinking-bubble"
                  data-bot-id={botId}
                  className="flex items-start gap-2.5"
                >
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center">
                    <BotAvatar
                      botId={botId}
                      appearance={bot?.appearance}
                      size={30}
                      state="thinking"
                      live
                    />
                  </div>
                  <div className="flex flex-col items-start">
                    <span
                      className="mb-1 pl-1 text-xs font-semibold"
                      style={{
                        color: `color-mix(in srgb, ${accent} 76%, var(--foreground))`,
                      }}
                    >
                      {name}
                    </span>
                    <div
                      className="inline-flex items-center gap-2.5 rounded-2xl rounded-tl-sm border px-4 py-2.5 text-xs text-muted-foreground shadow-2xs"
                      style={{
                        backgroundColor: `color-mix(in srgb, ${accent} 5.5%, var(--card))`,
                        borderColor: `color-mix(in srgb, ${accent} 22%, var(--border))`,
                      }}
                    >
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
                      <span>{thinkingPhaseText}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Queued Next Bots Strip */}
            {queuedBotIds.length > 0 ? (
              <div
                data-testid="bot-room-queued-strip"
                className="flex flex-wrap items-center justify-center gap-2 py-1 text-[11px] text-muted-foreground"
              >
                <span>{zhEn(isZh, "排队接力：", "Up next:")}</span>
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
