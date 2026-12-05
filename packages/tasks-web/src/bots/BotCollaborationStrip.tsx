import { useMemo } from "react";
import { BotIcon } from "lucide-react";
import { useGT } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import type { ExperimentalWebThreadAccessoryProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { useQuietThreadProjection } from "../../../../apps/web/src/state/entities.ts";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import { useBotCollaborations, type BotCollaborationItem } from "./botCollaborations.ts";
import { BotConversationOverlay } from "./BotConversationOverlay.tsx";
import {
  closeBotConversation,
  openBotConversation,
  useActiveBotConversation,
} from "./botConversationStore.ts";
import { useBots } from "./botData.tsx";

/**
 * Renders ONE quiet centered whisper ONLY when a receiver Bot's own chat is empty while it is
 * actively handling delegated work. Active chats render nothing at all.
 */
export function BotCollaborationStripView({
  items,
  isEmptyMainChat,
  onOpenItem,
}: {
  readonly items: ReadonlyArray<BotCollaborationItem>;
  readonly isEmptyMainChat: boolean;
  readonly onOpenItem: (item: BotCollaborationItem) => void;
}) {
  const gt = useGT();
  if (items.length === 0 || !isEmptyMainChat) return null;

  const primary = items[0]!;
  const hasIncomingOrLive = primary.direction === "incoming" || primary.status === "live";
  if (!hasIncomingOrLive) return null;

  const isLive = primary.status === "live" || primary.status === "waiting";
  const canOpen = primary.targetThreadId !== null;
  const remainingCount = items.length - 1;

  return (
    <div
      data-testid="bot-collaboration-empty-banner"
      className="flex justify-center px-4 pt-4 pb-1"
    >
      <button
        type="button"
        data-testid="bot-collaboration-open-live"
        disabled={!canOpen}
        onClick={() => {
          if (canOpen) onOpenItem(primary);
        }}
        className={cn(
          "inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/55 bg-card/55 px-3 py-1.5 text-xs text-muted-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          canOpen
            ? "cursor-pointer hover:border-border hover:bg-accent/55 hover:text-foreground"
            : "cursor-default",
        )}
      >
        {isLive ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
        <span className="shrink-0">
          {primary.direction === "incoming" ? gt`Handling task from` : gt`Collaborating with`}
        </span>
        <span className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground/90">
          {primary.peerBot ? (
            <BotAvatar
              botId={primary.peerBot.agent.id}
              appearance={primary.peerBot.appearance}
              size={15}
              state="idle"
            />
          ) : (
            <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">{primary.peerName}</span>
        </span>
        {remainingCount > 0 ? (
          <span className="shrink-0 tabular-nums text-muted-foreground/80">+{remainingCount}</span>
        ) : null}
      </button>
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
  const activeConversation = useActiveBotConversation(environmentId, bot.threadId);
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId),
    [environmentId, bot.threadId],
  );
  const thread = useQuietThreadProjection(threadRef);
  const isEmptyChat = (thread?.projection.turnItems.length ?? 0) === 0;
  // Non-empty chats never render the incoming whisper banner, so skip the 4-RPC snapshot and live
  // subscription completely unless this receiver chat is actually empty.
  const { items, isEmptyMainChat } = useBotCollaborations(environmentId, bot, {
    bots,
    enabled: activeConversation === null && isEmptyChat,
  });

  if (activeConversation !== null) {
    return (
      <BotConversationOverlay conversation={activeConversation} onClose={closeBotConversation} />
    );
  }

  return (
    <BotCollaborationStripView
      items={items}
      isEmptyMainChat={isEmptyMainChat}
      onOpenItem={(item) => {
        if (!item.targetThreadId) return;
        openBotConversation({
          environmentId,
          hostThreadId: bot.threadId,
          targetThreadId: item.targetThreadId,
          currentBot: bot,
          peerBot: item.peerBot,
          peerName: item.peerName,
        });
      }}
    />
  );
}
