import { useParams } from "@tanstack/react-router";
import type { ThreadId } from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
import { BotIcon } from "lucide-react";

import type { ExperimentalWebNotificationCardProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import { openBotConversation } from "./botConversationStore.ts";
import { useBots } from "./botData.tsx";

interface BotMentionNotificationSource {
  readonly kind: "bot_mention";
  readonly step: "sent" | "request" | "reply";
  readonly agentId: string;
  readonly name: string;
  readonly botThreadId: ThreadId;
}

interface TaskAgentRunNotificationSource {
  readonly kind: "task_agent_run";
  readonly tasks: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly status?: string | undefined;
  }>;
  readonly childThreadId?: ThreadId | undefined;
}

function isBotMentionSource(source: unknown): source is BotMentionNotificationSource {
  return (
    typeof source === "object" &&
    source !== null &&
    "kind" in source &&
    (source as { readonly kind?: unknown }).kind === "bot_mention"
  );
}

function isTaskAgentRunSource(source: unknown): source is TaskAgentRunNotificationSource {
  return (
    typeof source === "object" &&
    source !== null &&
    "kind" in source &&
    (source as { readonly kind?: unknown }).kind === "task_agent_run"
  );
}

function PeerChip({ bot, name }: { readonly bot: Bot | null; readonly name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground/85">
      {bot ? (
        <BotAvatar botId={bot.agent.id} appearance={bot.appearance} size={15} />
      ) : (
        <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * Quiet GrokBot-style inline whisper in the chat timeline for Bot-to-Bot exchanges
 * (e.g. "已发消息给 [avatar 历局·徐光启]"); click to open the full conversation on demand.
 */
export function BotMentionNotificationCard(
  props: ExperimentalWebNotificationCardProps & {
    readonly botsOverride?: ReadonlyArray<Bot> | undefined;
  },
) {
  const gt = useGT();
  const params = useParams({ strict: false }) as { readonly threadId?: string };
  const { notification } = props;
  const { bots: liveBots } = useBots(props.environmentId);
  const bots = props.botsOverride ?? liveBots;
  const hostBot =
    params.threadId !== undefined
      ? (bots.find((candidate) => candidate.threadId === params.threadId) ?? null)
      : null;
  const openPeerConversation = (
    targetThreadId: ThreadId,
    peerBot: Bot | null,
    peerName: string,
  ) => {
    if (hostBot !== null) {
      openBotConversation({
        environmentId: props.environmentId,
        hostThreadId: hostBot.threadId,
        targetThreadId,
        currentBot: hostBot,
        peerBot,
        peerName,
      });
      return;
    }
    props.onOpenThread(targetThreadId);
  };
  const rawSource: unknown = notification.source;

  if (isBotMentionSource(rawSource)) {
    const source = rawSource;
    const peerBot =
      bots.find(
        (candidate) =>
          candidate.agent.id === source.agentId || candidate.threadId === source.botThreadId,
      ) ?? null;
    const peerName = peerBot?.agent.name ?? source.name;
    const failed = source.step === "reply" && notification.outcome === "failed";
    const needsAttention = source.step === "request";

    return (
      <div
        data-v2-item-type="notification"
        data-testid="bot-collaboration-whisper"
        className="flex justify-center py-0.5"
      >
        <button
          type="button"
          aria-label={gt`Open ${{ name: peerName }}'s chat`}
          onClick={() => openPeerConversation(source.botThreadId, peerBot, peerName)}
          className={cn(
            "inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring",
            failed
              ? "text-destructive/85 hover:text-destructive"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {source.step === "sent" ? (
            <>
              <span className="shrink-0">{gt`Messaged`}</span>
              <PeerChip bot={peerBot} name={peerName} />
            </>
          ) : needsAttention ? (
            <>
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
              <PeerChip bot={peerBot} name={peerName} />
              <span className="shrink-0">{gt`needs input`}</span>
            </>
          ) : failed ? (
            <>
              <PeerChip bot={peerBot} name={peerName} />
              <span className="shrink-0">{gt`blocked`}</span>
            </>
          ) : (
            <>
              <PeerChip bot={peerBot} name={peerName} />
              <span className="shrink-0">{gt`replied`}</span>
            </>
          )}
        </button>
      </div>
    );
  }

  if (isTaskAgentRunSource(rawSource)) {
    const source = rawSource;
    const failed = notification.outcome === "failed";
    const primaryTask = source.tasks[0];
    const matchedBot =
      bots.find(
        (candidate) =>
          (source.childThreadId !== undefined && candidate.threadId === source.childThreadId) ||
          (candidate.agent.name.length > 0 && notification.summary.includes(candidate.agent.name)),
      ) ?? null;
    const label =
      matchedBot !== null
        ? matchedBot.agent.name
        : source.tasks.length === 1 && primaryTask
          ? primaryTask.title
          : notification.summary;
    const canOpen = source.childThreadId !== undefined;

    return (
      <div
        data-v2-item-type="notification"
        data-testid="bot-task-handoff-whisper"
        className="flex justify-center py-0.5"
      >
        <button
          type="button"
          disabled={!canOpen}
          aria-label={gt`View bot conversation`}
          onClick={() => {
            if (source.childThreadId) openPeerConversation(source.childThreadId, matchedBot, label);
          }}
          className={cn(
            "inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            canOpen ? "cursor-pointer hover:bg-foreground/[0.05]" : "cursor-default",
            failed
              ? "text-destructive/85 hover:text-destructive"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <PeerChip bot={matchedBot} name={label} />
          <span className="shrink-0">{failed ? gt`blocked` : gt`replied`}</span>
        </button>
      </div>
    );
  }

  return null;
}
