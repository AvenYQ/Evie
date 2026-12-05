import { useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BotIcon,
  MessagesSquareIcon,
} from "lucide-react";
import { useGT } from "gt-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import type { ExperimentalWebThreadAccessoryProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import {
  useBotCollaborations,
  type BotCollaborationItem,
  type BotCollaborationStatus,
} from "./botCollaborations.ts";
import { useBots } from "./botData.tsx";

function chipStatusDotClass(status: BotCollaborationStatus): string | null {
  switch (status) {
    case "live":
      return "animate-pulse bg-sky-500";
    case "waiting":
      return "animate-pulse bg-amber-500";
    case "failed":
      return "bg-destructive";
    case "done":
      return "bg-emerald-500";
    case "queued":
      return "bg-muted-foreground/50";
  }
}

function statusText(status: BotCollaborationStatus, gt: ReturnType<typeof useGT>): string {
  switch (status) {
    case "live":
      return gt`Working`;
    case "waiting":
      return gt`Needs attention`;
    case "queued":
      return gt`Queued`;
    case "failed":
      return gt`Blocked`;
    case "done":
      return gt`Done`;
  }
}

/**
 * Chat subheader strip: shows live peer Bot chips, or expands into a handoff banner
 * when the Bot's own chat is empty while executing delegated work.
 */
export function BotCollaborationStripView({
  currentBot,
  items,
  isEmptyMainChat,
  openSideThreadId,
  onOpenThread,
  onOpenBotChat,
}: {
  readonly currentBot: Bot;
  readonly items: ReadonlyArray<BotCollaborationItem>;
  readonly isEmptyMainChat: boolean;
  readonly openSideThreadId: ThreadId | null;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenBotChat: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  if (items.length === 0) return null;

  const primary = items[0]!;
  const hasIncomingOrLive = primary.direction === "incoming" || primary.status === "live";
  const showExpandedEmptyCard = isEmptyMainChat && hasIncomingOrLive;
  const remainingCount = items.length - 1;

  if (showExpandedEmptyCard) {
    const isLive = primary.status === "live" || primary.status === "waiting";
    const preview = primary.replyPreview ?? primary.sentPreview;
    return (
      <div
        data-testid="bot-collaboration-empty-banner"
        className="mx-auto w-full max-w-3xl px-4 pt-4 pb-1"
      >
        <div
          className={cn(
            "flex flex-col gap-3 rounded-2xl border p-4 shadow-2xs transition-colors",
            isLive ? "border-sky-500/30 bg-sky-500/[0.06]" : "border-border/70 bg-card/60",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex shrink-0 items-center gap-1.5">
                {primary.peerBot ? (
                  <BotAvatar
                    botId={primary.peerBot.agent.id}
                    appearance={primary.peerBot.appearance}
                    size={28}
                    state="idle"
                  />
                ) : (
                  <span className="inline-flex size-7 items-center justify-center rounded-xl bg-muted">
                    <BotIcon aria-hidden className="size-4 text-muted-foreground" />
                  </span>
                )}
                {primary.direction === "incoming" ? (
                  <ArrowRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
                ) : (
                  <ArrowLeftIcon aria-hidden className="size-3.5 text-muted-foreground" />
                )}
                <BotAvatar
                  botId={currentBot.agent.id}
                  appearance={currentBot.appearance}
                  size={30}
                  state={isLive ? "working" : "idle"}
                  live={isLive}
                />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-foreground">
                    {primary.direction === "incoming"
                      ? gt`Task from ${{ name: primary.peerName }}`
                      : gt`Collaborating with ${{ name: primary.peerName }}`}
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium",
                      isLive
                        ? "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {isLive ? (
                      <span className="size-1.5 animate-pulse rounded-full bg-sky-500" />
                    ) : null}
                    {statusText(primary.status, gt)}
                  </span>
                  {remainingCount > 0 ? (
                    <span className="rounded-full bg-muted/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {gt`+${{ count: remainingCount }} more`}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 truncate text-sm font-medium text-foreground">
                  {primary.title}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {primary.peerChatThreadId && primary.peerChatThreadId !== primary.targetThreadId ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => onOpenBotChat(primary.peerChatThreadId!)}
                >
                  {gt`Open ${{ name: primary.peerName }}`}
                </Button>
              ) : null}
              {primary.targetThreadId ? (
                <Button
                  size="xs"
                  data-testid="bot-collaboration-open-live"
                  onClick={() => onOpenThread(primary.targetThreadId!)}
                >
                  <span>{isLive ? gt`Watch live work` : gt`View conversation`}</span>
                  <ArrowUpRightIcon className="size-3.5" />
                </Button>
              ) : null}
            </div>
          </div>

          {preview ? (
            <p className="line-clamp-2 rounded-xl bg-background/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              {preview}
            </p>
          ) : null}

          {items.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/45 pt-2.5">
              {items.slice(1, 5).map((item) => {
                const dotClass = chipStatusDotClass(item.status);
                const selected =
                  openSideThreadId !== null && item.targetThreadId === openSideThreadId;
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={item.targetThreadId === null}
                    onClick={() => {
                      if (item.targetThreadId) onOpenThread(item.targetThreadId);
                    }}
                    className={cn(
                      "inline-flex max-w-64 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors disabled:cursor-default disabled:opacity-65",
                      selected
                        ? "border-foreground/25 bg-accent text-foreground"
                        : "border-border/60 bg-background/70 text-foreground/85 hover:border-border hover:bg-accent/55",
                    )}
                  >
                    {dotClass ? (
                      <span className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
                    ) : null}
                    <span className="truncate font-medium">{item.title}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {statusText(item.status, gt)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="bot-collaboration-strip"
      className="flex shrink-0 items-center gap-2 border-b border-border/50 bg-muted/20 px-3 py-1.5"
    >
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-muted-foreground">
        <MessagesSquareIcon aria-hidden className="size-3" />
        <span>{gt`Bot chats`}</span>
      </span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {items.slice(0, 6).map((item) => {
          const dotClass = chipStatusDotClass(item.status);
          const isLive = item.status === "live" || item.status === "waiting";
          const selected = openSideThreadId !== null && item.targetThreadId === openSideThreadId;
          const canOpen = item.targetThreadId !== null;
          return (
            <button
              key={item.key}
              type="button"
              data-testid="bot-collaboration-chip"
              disabled={!canOpen}
              onClick={() => {
                if (item.targetThreadId) onOpenThread(item.targetThreadId);
              }}
              className={cn(
                "inline-flex h-7 max-w-72 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                canOpen ? "cursor-pointer" : "cursor-default opacity-70",
                selected
                  ? "border-foreground/25 bg-accent text-foreground shadow-2xs"
                  : isLive
                    ? "border-sky-500/35 bg-sky-500/10 text-foreground hover:bg-sky-500/15"
                    : "border-border/60 bg-background/75 text-foreground/85 hover:border-border hover:bg-accent/55 hover:text-foreground",
              )}
            >
              {item.peerBot ? (
                <BotAvatar
                  botId={item.peerBot.agent.id}
                  appearance={item.peerBot.appearance}
                  size={16}
                  state={item.status === "live" ? "working" : "idle"}
                  live={item.status === "live"}
                />
              ) : (
                <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              {dotClass ? (
                <span className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
              ) : null}
              <span className="shrink-0 font-medium">
                {item.direction === "incoming"
                  ? gt`From ${{ name: item.peerName }}`
                  : item.peerName}
              </span>
              <span className="truncate text-muted-foreground">· {item.title}</span>
              {canOpen ? (
                <ArrowUpRightIcon aria-hidden className="size-3 shrink-0 opacity-60" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Mounted automatically in `ChatView` via `TASKS_WEB_FEATURE.chatSubheader`. */
export function BotCollaborationStrip({
  environmentId,
  threadId,
}: ExperimentalWebThreadAccessoryProps) {
  const { bots, loaded, enabled } = useBots(environmentId);
  const bot = useMemo(
    () =>
      enabled && loaded
        ? (bots.find((candidate) => candidate.threadId === threadId) ?? null)
        : null,
    [bots, enabled, loaded, threadId],
  );
  if (bot === null) return null;
  return <BotCollaborationStripConnected environmentId={environmentId} bot={bot} bots={bots} />;
}

function BotCollaborationStripConnected({
  environmentId,
  bot,
  bots,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const navigate = useNavigate();
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId),
    [environmentId, bot.threadId],
  );
  const chatKey = scopedThreadKey(threadRef);
  const openThread = useRightPanelStore((state) => state.openThread);
  const openSideThreadId = useRightPanelStore((state) => {
    const panel = state.byThreadKey[chatKey];
    if (!panel?.isOpen || !panel.activeSurfaceId) return null;
    const active = panel.surfaces.find((surface) => surface.id === panel.activeSurfaceId);
    return active?.kind === "thread" ? active.threadId : null;
  });
  const { items, isEmptyMainChat } = useBotCollaborations(environmentId, bot, { bots });

  return (
    <BotCollaborationStripView
      currentBot={bot}
      items={items}
      isEmptyMainChat={isEmptyMainChat}
      openSideThreadId={openSideThreadId}
      onOpenThread={(targetThreadId) => openThread(threadRef, targetThreadId)}
      onOpenBotChat={(peerThreadId) => {
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: peerThreadId },
        });
      }}
    />
  );
}
