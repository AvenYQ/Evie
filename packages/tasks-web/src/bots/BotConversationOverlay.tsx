import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import * as Option from "effect/Option";
import { useGT, useLocale } from "gt-react";
import { BotIcon } from "lucide-react";
import ChatMarkdown from "../../../../apps/web/src/components/ChatMarkdown.tsx";
import { Spinner } from "../../../../apps/web/src/components/ui/spinner.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { useEnvironmentThread } from "../../../../apps/web/src/state/threads.ts";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import type { ActiveBotConversation } from "./botConversationStore.ts";
import { useBots } from "./botData.tsx";
import {
  buildBotDialogueState,
  buildPendingTaskDialogueState,
  formatDialogueTimestamp,
  shouldShowTimestampDivider,
  type BotDialogueSpeaker,
} from "./botConversationMessages.ts";
import { resolveBotOverlaySeenTimestamp, useAcknowledgeBotVisit } from "./botTaskSeen.ts";

/**
 * Presentational shell for the Grok/WeChat-style in-place Bot-to-Bot conversation view:
 * serene scrollable two-person chat canvas with soft top fade + ONE centered "关闭聊天" pill at bottom.
 */
export function BotConversationOverlayView({
  onClose,
  children,
}: {
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape closes the in-place Bot-to-Bot overlay
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      data-bot-conversation-overlay="true"
      data-testid="bot-conversation-overlay"
      className="absolute inset-0 z-30 flex min-h-0 flex-col bg-background"
    >
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Soft top fade scrim so messages glide cleanly beneath the frosted top dual-pill */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-7 bg-gradient-to-b from-background via-background/75 to-transparent"
        />
        {children}
      </div>
      <div className="flex shrink-0 items-center justify-center border-t border-border/35 bg-background/90 px-4 py-3 backdrop-blur-md">
        <button
          type="button"
          data-testid="bot-conversation-close"
          onClick={onClose}
          className="inline-flex h-8 cursor-pointer items-center justify-center rounded-full border border-border/75 bg-card/85 px-5 text-xs font-medium text-foreground shadow-2xs outline-none transition-colors hover:border-border hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          {gt`Close chat`}
        </button>
      </div>
    </div>
  );
}

function SpeakerAvatar({
  speaker,
  working = false,
}: {
  readonly speaker: BotDialogueSpeaker;
  readonly working?: boolean;
}) {
  return (
    <span
      data-testid="bot-dialogue-avatar"
      className="mb-1 flex size-6 shrink-0 items-center justify-center"
    >
      {speaker.bot ? (
        <BotAvatar
          botId={speaker.bot.agent.id}
          appearance={speaker.bot.appearance}
          size={22}
          state={working ? "working" : "idle"}
          live={working}
        />
      ) : (
        <span className="flex size-5 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <BotIcon aria-hidden className="size-3.5" />
        </span>
      )}
    </span>
  );
}

function DialogueBubbleRow({
  speaker,
  showName,
  showAvatar,
  working = false,
  children,
}: {
  readonly speaker: BotDialogueSpeaker;
  readonly showName: boolean;
  readonly showAvatar: boolean;
  readonly working?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      data-testid="bot-dialogue-bubble"
      data-speaker={speaker.name}
      className="flex items-end gap-2.5"
    >
      {showAvatar ? (
        <SpeakerAvatar speaker={speaker} working={working} />
      ) : (
        <span aria-hidden className="size-6 shrink-0" />
      )}
      <div className="min-w-0 max-w-2xl flex-1">
        {showName ? (
          <div
            data-testid="bot-dialogue-speaker-name"
            className={cn(
              "mb-1.5 pl-1 text-xs font-medium",
              speaker.accentColor === null && "text-muted-foreground",
            )}
            style={speaker.accentColor ? { color: speaker.accentColor } : undefined}
          >
            {speaker.name}
          </div>
        ) : null}
        <div className="rounded-2xl border border-border/50 bg-card/85 px-4 py-3 text-sm leading-relaxed text-foreground/95 shadow-2xs">
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * Pure presentational WeChat/Grok-style two-person chat list (shared by live overlay and browser tests).
 */
export function BotDialogueStream({
  dialogue,
  scrollRef,
}: {
  readonly dialogue: ReturnType<typeof buildBotDialogueState>;
  readonly scrollRef?: RefObject<HTMLDivElement | null> | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <div
      ref={scrollRef}
      data-testid="bot-dialogue-scroll"
      className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-6 pb-8 sm:px-8"
    >
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
        {dialogue.messages.map((message, index) => {
          const previous = index > 0 ? dialogue.messages[index - 1]! : null;
          const next = index + 1 < dialogue.messages.length ? dialogue.messages[index + 1]! : null;
          const showTimestamp = shouldShowTimestampDivider(
            previous?.timestampMs ?? null,
            message.timestampMs,
          );
          const nextShowsTimestamp =
            next !== null && shouldShowTimestampDivider(message.timestampMs, next.timestampMs);
          const sameAsPrev = previous !== null && previous.role === message.role && !showTimestamp;
          const sameAsNext = next !== null && next.role === message.role && !nextShowsTimestamp;
          return (
            <Fragment key={message.id}>
              {showTimestamp && message.timestampMs !== null ? (
                <div
                  data-testid="bot-dialogue-timestamp"
                  className="py-1.5 text-center text-xs text-muted-foreground/70 tabular-nums"
                >
                  {formatDialogueTimestamp(message.timestampMs, locale)}
                </div>
              ) : null}
              <DialogueBubbleRow
                speaker={message.speaker}
                showName={!sameAsPrev}
                showAvatar={!sameAsNext}
                working={message.streaming}
              >
                <ChatMarkdown
                  text={message.text}
                  cwd={undefined}
                  isStreaming={message.streaming}
                  streamingId={message.id}
                  lineBreaks
                  className="text-sm leading-relaxed text-foreground/95"
                />
              </DialogueBubbleRow>
            </Fragment>
          );
        })}

        {dialogue.isResponderWorking ? (
          <DialogueBubbleRow
            speaker={dialogue.responder}
            showName={dialogue.messages.at(-1)?.role !== "responder"}
            showAvatar
            working
          >
            <div
              data-testid="bot-dialogue-typing"
              className="inline-flex items-center gap-2 text-xs text-muted-foreground"
            >
              <span className="inline-flex items-center gap-1" aria-hidden>
                <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground/70" />
                <span
                  className="size-1.5 animate-pulse rounded-full bg-muted-foreground/50"
                  style={{ animationDelay: "150ms" }}
                />
                <span
                  className="size-1.5 animate-pulse rounded-full bg-muted-foreground/35"
                  style={{ animationDelay: "300ms" }}
                />
              </span>
              <span>{gt`Working…`}</span>
            </div>
          </DialogueBubbleRow>
        ) : null}

        {dialogue.closureStatus === "replied" ? (
          <div
            data-testid="bot-dialogue-closure"
            data-closure-status="replied"
            className="flex items-center justify-center gap-1.5 py-2 text-xs text-muted-foreground/85"
          >
            <span className="shrink-0">{gt`Replied to`}</span>
            <span className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground/85">
              {dialogue.initiator.bot ? (
                <BotAvatar
                  botId={dialogue.initiator.bot.agent.id}
                  appearance={dialogue.initiator.bot.appearance}
                  size={15}
                  state="idle"
                />
              ) : (
                <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate">{dialogue.initiator.name}</span>
            </span>
          </div>
        ) : dialogue.closureStatus === "blocked" || dialogue.closureStatus === "cancelled" ? (
          <div
            data-testid="bot-dialogue-closure"
            data-closure-status={dialogue.closureStatus}
            className="py-2 text-center text-xs text-muted-foreground/75"
          >
            {dialogue.closureStatus === "blocked" ? gt`blocked` : gt`Cancelled`}
          </div>
        ) : dialogue.endedWithoutReply !== null ? (
          <div
            data-testid="bot-dialogue-closure"
            data-closure-status={dialogue.endedWithoutReply === "failed" ? "blocked" : "cancelled"}
            className="py-2 text-center text-xs text-muted-foreground/75"
          >
            {dialogue.endedWithoutReply === "failed" ? gt`blocked` : gt`Cancelled`}
          </div>
        ) : dialogue.pendingFooter ? (
          <div
            data-testid="bot-dialogue-pending-status"
            data-pending-blocked={dialogue.pendingFooter.blockedReason ? "true" : "false"}
            className={cn(
              "mx-auto flex max-w-xl items-start justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed",
              dialogue.pendingFooter.blockedReason
                ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : "border-border/50 bg-card/60 text-muted-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "mt-1.5 size-1.5 shrink-0 rounded-full",
                dialogue.pendingFooter.blockedReason ? "bg-amber-500" : "bg-muted-foreground/65",
              )}
            />
            <span>
              {dialogue.pendingFooter.blockedReason
                ? dialogue.pendingFooter.blockedReason.includes(
                    "task's project is not one of its projects",
                  )
                  ? gt`Not started: this task's project isn't in the bot's allowed projects. Add it in Bot settings.`
                  : gt`Not started: ${{ reason: dialogue.pendingFooter.blockedReason }}`
                : dialogue.pendingFooter.statusLabel
                  ? gt`Queued, waiting to start (${{ status: dialogue.pendingFooter.statusLabel }})`
                  : gt`Queued, waiting to start`}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const EMPTY_MENTION_ORIGINS: ReadonlyMap<string, ThreadId> = new Map();

function sameMentionOrigins(
  a: ReadonlyMap<string, ThreadId>,
  b: ReadonlyMap<string, ThreadId>,
): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

function ConnectedBotThreadDialogue({
  environmentId,
  targetThreadId,
  conversation,
}: {
  readonly environmentId: EnvironmentId;
  readonly targetThreadId: ThreadId;
  readonly conversation: ActiveBotConversation;
}) {
  const gt = useGT();
  const threadState = useEnvironmentThread(environmentId, targetThreadId);
  const projection = Option.getOrNull(threadState.data);
  const access = useTasksWebAccess(environmentId);
  const { bots } = useBots(environmentId);
  const livePeerBot = useMemo(() => {
    if (conversation.peerBot !== null) {
      return (
        bots.find((candidate) => candidate.agent.id === conversation.peerBot!.agent.id) ??
        conversation.peerBot
      );
    }
    return bots.find((candidate) => candidate.threadId === targetThreadId) ?? null;
  }, [bots, conversation.peerBot, targetThreadId]);
  const effectiveConversation = useMemo(
    () =>
      livePeerBot === conversation.peerBot
        ? conversation
        : { ...conversation, peerBot: livePeerBot },
    [conversation, livePeerBot],
  );
  const isPermanentBotChat =
    targetThreadId === conversation.currentBot.threadId || targetThreadId === livePeerBot?.threadId;
  const targetKey = isPermanentBotChat ? `${environmentId}\n${targetThreadId}` : null;
  const [mentionOriginsState, setMentionOriginsState] = useState<{
    readonly loadedForKey: string | null;
    readonly origins: ReadonlyMap<string, ThreadId>;
  }>({
    loadedForKey: null,
    origins: EMPTY_MENTION_ORIGINS,
  });
  const lastFetchedCountsRef = useRef<{
    key: string;
    canReadAgents: boolean;
    messageCount: number;
    runCount: number;
  } | null>(null);
  const messageCount = projection?.messages.length ?? 0;
  const runCount = projection?.runs.length ?? 0;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledTargetRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads @Bot mention origins before initial permanent-chat paint and silently refreshes on new messages without flashing
  useEffect(() => {
    if (targetKey === null) {
      lastFetchedCountsRef.current = null;
      return;
    }

    const previous = lastFetchedCountsRef.current;
    const isNewTarget = previous?.key !== targetKey;
    const accessJustEnabled = access.canReadAgents && previous?.canReadAgents === false;
    const hasNewActivity =
      previous !== null &&
      previous.key === targetKey &&
      (messageCount > previous.messageCount || runCount > previous.runCount);

    if (!isNewTarget && !accessJustEnabled && !hasNewActivity) {
      return;
    }

    let cancelled = false;
    let loadingFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const settle = (nextOrigins: ReadonlyMap<string, ThreadId>) => {
      if (cancelled) return;
      setMentionOriginsState((prev) => {
        if (prev.loadedForKey === targetKey && sameMentionOrigins(prev.origins, nextOrigins)) {
          return prev;
        }
        return { loadedForKey: targetKey, origins: nextOrigins };
      });
    };

    const client = readTasksWebClient(environmentId);
    const listMentionOrigins = client?.bots?.listMentionOrigins;
    if (typeof listMentionOrigins !== "function" || access.availability === "unavailable") {
      lastFetchedCountsRef.current = {
        key: targetKey,
        canReadAgents: access.canReadAgents,
        messageCount,
        runCount,
      };
      settle(EMPTY_MENTION_ORIGINS);
      return;
    }

    lastFetchedCountsRef.current = {
      key: targetKey,
      canReadAgents: access.canReadAgents,
      messageCount,
      runCount,
    };

    void Promise.resolve(listMentionOrigins({ botThreadId: targetThreadId }))
      .then((result) => {
        const next =
          result?.origins && result.origins.length > 0
            ? new Map(
                result.origins.map((entry) => [String(entry.messageId), entry.originThreadId]),
              )
            : EMPTY_MENTION_ORIGINS;
        settle(next);
      })
      .catch(() => {
        if (access.availability === "loading" && !access.canReadAgents) {
          // Hold `Loading conversation…` briefly while the Tasks capability probe completes so @Bot
          // mentions do not pop in late, while degrading cleanly to an empty map in offline tests.
          lastFetchedCountsRef.current = {
            key: targetKey,
            canReadAgents: false,
            messageCount,
            runCount,
          };
          loadingFallbackTimer = setTimeout(() => {
            settle(EMPTY_MENTION_ORIGINS);
          }, 250);
          return;
        }
        settle(EMPTY_MENTION_ORIGINS);
      });

    return () => {
      cancelled = true;
      if (loadingFallbackTimer !== null) clearTimeout(loadingFallbackTimer);
    };
  }, [
    access.availability,
    access.canReadAgents,
    environmentId,
    messageCount,
    runCount,
    targetKey,
    targetThreadId,
  ]);

  const mentionOriginsReady = targetKey === null || mentionOriginsState.loadedForKey === targetKey;

  const dialogue = useMemo(
    () =>
      projection === null || !mentionOriginsReady
        ? null
        : buildBotDialogueState(
            projection,
            effectiveConversation,
            isPermanentBotChat
              ? { mentionOriginByMessageId: mentionOriginsState.origins }
              : undefined,
          ),
    [
      effectiveConversation,
      isPermanentBotChat,
      mentionOriginsReady,
      mentionOriginsState.origins,
      projection,
    ],
  );

  const targetVisitedAt = useMemo(
    () =>
      resolveBotOverlaySeenTimestamp({
        direction: conversation.direction,
        targetThreadId,
        livePeerBot,
        dialogue,
        projection,
      }),
    [conversation.direction, dialogue, livePeerBot, projection, targetThreadId],
  );
  useAcknowledgeBotVisit(environmentId, livePeerBot?.threadId ?? null, targetVisitedAt);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-scrolls the chat record on initial load and when new messages arrive near bottom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || dialogue === null) return;
    const isInitialForTarget = lastScrolledTargetRef.current !== targetThreadId;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (isInitialForTarget || distanceFromBottom < 120) {
      el.scrollTop = el.scrollHeight;
      lastScrolledTargetRef.current = targetThreadId;
    }
  }, [dialogue, targetThreadId]);

  if (dialogue === null) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
        <Spinner size="sm" />
        <span>{gt`Loading conversation…`}</span>
      </div>
    );
  }
  return <BotDialogueStream dialogue={dialogue} scrollRef={scrollRef} />;
}

/**
 * In-place Bot-to-Bot chat overlay; when `targetThreadId === null`, renders the pending task brief
 * directly without subscribing to any Bot's permanent main chat.
 */
export function BotConversationOverlay({
  conversation,
  onClose,
}: {
  readonly conversation: ActiveBotConversation;
  readonly onClose: () => void;
}) {
  const pendingDialogue = useMemo(
    () =>
      conversation.targetThreadId === null ? buildPendingTaskDialogueState(conversation) : null,
    [conversation],
  );

  return (
    <BotConversationOverlayView onClose={onClose}>
      {conversation.targetThreadId === null ? (
        <BotDialogueStream dialogue={pendingDialogue!} />
      ) : (
        <ConnectedBotThreadDialogue
          key={`${conversation.environmentId}:${conversation.targetThreadId}`}
          environmentId={conversation.environmentId}
          targetThreadId={conversation.targetThreadId}
          conversation={conversation}
        />
      )}
    </BotConversationOverlayView>
  );
}
