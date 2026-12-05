import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
} from "lucide-react";
import { useGT } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "../../../../apps/web/src/components/ui/popover.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import { formatRelativeTimeLabel } from "../../../../apps/web/src/timestampFormat.ts";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import {
  useBotCollaborations,
  type BotCollaborationItem,
  type BotCollaborationPeerSummary,
  type BotCollaborationStatus,
} from "./botCollaborations.ts";

function collaborationStatusBadge(
  status: BotCollaborationStatus,
  gt: ReturnType<typeof useGT>,
): { readonly label: string; readonly className: string; readonly pulsing: boolean } {
  switch (status) {
    case "live":
      return {
        label: gt`In conversation`,
        className: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
        pulsing: true,
      };
    case "waiting":
      return {
        label: gt`Needs attention`,
        className: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
        pulsing: true,
      };
    case "queued":
      return {
        label: gt`Queued`,
        className: "bg-muted text-muted-foreground",
        pulsing: false,
      };
    case "failed":
      return {
        label: gt`Blocked`,
        className: "bg-destructive/12 text-destructive",
        pulsing: false,
      };
    case "done":
      return {
        label: gt`Replied`,
        className: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
        pulsing: false,
      };
  }
}

/**
 * GrokBot-style chat header pill displaying which peer Bots this Bot is currently talking with.
 * Clicking opens a live directory where any Bot-to-Bot conversation opens side-by-side.
 */
export function BotCollaborationsHeaderPill({
  items,
  peers,
  activeCount,
  onOpenThread,
  onOpenBotChat,
  defaultOpen = false,
}: {
  readonly items: ReadonlyArray<BotCollaborationItem>;
  readonly peers: ReadonlyArray<BotCollaborationPeerSummary>;
  readonly activeCount: number;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenBotChat?: ((threadId: ThreadId) => void) | undefined;
  readonly defaultOpen?: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(defaultOpen);

  if (items.length === 0) return null;

  const firstPeerName = peers[0]?.peerName ?? items[0]?.peerName ?? "";
  const pillLabel =
    activeCount > 0
      ? peers.length === 1
        ? gt`Talking with ${{ name: firstPeerName }}`
        : gt`Talking with ${{ count: peers.length }} bots`
      : peers.length === 1
        ? gt`Chat with ${{ name: firstPeerName }}`
        : gt`Bot chats · ${{ count: items.length }}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-testid="bot-collaborations-header-pill"
            className={cn(
              "inline-flex h-7 max-w-60 cursor-pointer items-center gap-1.5 rounded-full border px-2 text-xs font-medium outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-ring",
              activeCount > 0
                ? "border-sky-500/35 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300"
                : "border-border/70 bg-background/70 text-foreground/85 hover:border-border hover:bg-accent/55 hover:text-foreground",
            )}
          />
        }
      >
        <span className="flex shrink-0 items-center -space-x-1.5">
          {peers.slice(0, 3).map((peer) => (
            <span
              key={peer.key}
              className="relative inline-flex size-4.5 items-center justify-center rounded-full bg-background ring-1 ring-border/80"
            >
              {peer.peerBot ? (
                <BotAvatar
                  botId={peer.peerBot.agent.id}
                  appearance={peer.peerBot.appearance}
                  size={15}
                  state={peer.active ? "working" : "idle"}
                  live={peer.active}
                />
              ) : (
                <BotIcon aria-hidden className="size-3 text-muted-foreground" />
              )}
            </span>
          ))}
        </span>
        {activeCount > 0 ? (
          <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-sky-500" />
        ) : null}
        <span className="truncate text-[11px]">{pillLabel}</span>
        <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-65" />
      </PopoverTrigger>

      <PopoverPopup
        align="end"
        padding="none"
        className="w-88 overflow-hidden rounded-2xl"
        data-testid="bot-collaborations-popover"
      >
        <div className="flex items-center justify-between border-b border-border/60 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <MessagesSquareIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span>{gt`Bot-to-Bot Chats`}</span>
          </span>
          {activeCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/12 px-2 py-0.5 text-[10px] font-medium text-sky-600 dark:text-sky-400">
              <span className="size-1.5 animate-pulse rounded-full bg-sky-500" />
              {gt`${{ count: activeCount }} active`}
            </span>
          ) : (
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {gt`${{ count: items.length }} threads`}
            </span>
          )}
        </div>

        <div className="flex max-h-80 flex-col divide-y divide-border/45 overflow-y-auto">
          {items.map((item) => {
            const badge = collaborationStatusBadge(item.status, gt);
            const preview = item.replyPreview ?? item.sentPreview;
            const canOpen = item.targetThreadId !== null;
            const showMainChatLink =
              onOpenBotChat !== undefined &&
              item.peerChatThreadId !== null &&
              item.peerChatThreadId !== item.targetThreadId;
            return (
              <div
                key={item.key}
                data-testid="bot-collaboration-popover-row"
                className="group/collab-row flex items-start gap-2.5 px-3 py-2.5 transition-colors hover:bg-accent/45"
              >
                <button
                  type="button"
                  disabled={!canOpen}
                  onClick={() => {
                    if (!item.targetThreadId) return;
                    onOpenThread(item.targetThreadId);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex min-w-0 flex-1 items-start gap-2.5 text-left outline-none",
                    canOpen ? "cursor-pointer" : "cursor-default",
                  )}
                >
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-xl bg-muted/65">
                    {item.peerBot ? (
                      <BotAvatar
                        botId={item.peerBot.agent.id}
                        appearance={item.peerBot.appearance}
                        size={24}
                        state={
                          item.status === "live"
                            ? "working"
                            : item.status === "waiting"
                              ? "waiting"
                              : "idle"
                        }
                        live={item.status === "live"}
                      />
                    ) : (
                      <BotIcon aria-hidden className="size-4 text-muted-foreground" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-foreground">
                        {item.direction === "incoming"
                          ? gt`From ${{ name: item.peerName }}`
                          : item.peerName}
                      </span>
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.25 text-[10px] font-medium",
                          badge.className,
                        )}
                      >
                        {badge.pulsing ? (
                          <span className="size-1 animate-pulse rounded-full bg-current" />
                        ) : null}
                        {badge.label}
                      </span>
                      {item.updatedAt ? (
                        <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                          {formatRelativeTimeLabel(item.updatedAt)}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-[11px] font-medium text-foreground/80">
                      {item.title}
                    </div>
                    {preview ? (
                      <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                        {preview}
                      </p>
                    ) : null}
                  </div>
                </button>
                <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                  {canOpen ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            aria-label={gt`Inspect conversation with ${{ name: item.peerName }}`}
                            onClick={() => {
                              if (!item.targetThreadId) return;
                              onOpenThread(item.targetThreadId);
                              setOpen(false);
                            }}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          />
                        }
                      >
                        <ArrowUpRightIcon aria-hidden className="size-3.5" />
                      </TooltipTrigger>
                      <TooltipPopup side="top">{gt`Open side-by-side`}</TooltipPopup>
                    </Tooltip>
                  ) : null}
                  {showMainChatLink ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            aria-label={gt`Open ${{ name: item.peerName }}'s main chat`}
                            onClick={() => {
                              if (!item.peerChatThreadId) return;
                              onOpenBotChat(item.peerChatThreadId);
                              setOpen(false);
                            }}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          />
                        }
                      >
                        <MessageSquareIcon aria-hidden className="size-3" />
                      </TooltipTrigger>
                      <TooltipPopup side="top">{gt`Go to bot chat`}</TooltipPopup>
                    </Tooltip>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        <div className="border-t border-border/50 bg-muted/25 px-3.5 py-2 text-[10.5px] text-muted-foreground">
          {gt`Click any conversation to inspect it side-by-side.`}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Connected chat header widget for a Bot's permanent thread. */
export function BotCollaborationsHeader({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const navigate = useNavigate();
  const openThread = useRightPanelStore((state) => state.openThread);
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId),
    [environmentId, bot.threadId],
  );
  const { items, peers, activeCount } = useBotCollaborations(environmentId, bot);

  return (
    <BotCollaborationsHeaderPill
      items={items}
      peers={peers}
      activeCount={activeCount}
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
