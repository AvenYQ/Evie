import type { ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  MessageCircleIcon,
} from "lucide-react";

import { InlineButton } from "../../../../apps/web/src/components/ui/button.tsx";
import type { ExperimentalWebNotificationCardProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { formatShortTimestamp } from "../../../../apps/web/src/timestampFormat.ts";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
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

/**
 * Inline Bot-to-Bot collaboration cards in the chat stream for `@Bot` exchanges and
 * delegated Bot task runs, each with a 1-click button to inspect the full conversation.
 */
export function BotMentionNotificationCard(props: ExperimentalWebNotificationCardProps) {
  const gt = useGT();
  const { notification } = props;
  const { bots } = useBots(props.environmentId);
  const rawSource: unknown = notification.source;

  const time = (
    <span className="shrink-0 font-mono text-3xs text-muted-foreground/80">
      {formatShortTimestamp(props.createdAt, props.timestampFormat)}
    </span>
  );

  if (isBotMentionSource(rawSource)) {
    const source = rawSource;
    const peerBot =
      bots.find(
        (candidate) =>
          candidate.agent.id === source.agentId || candidate.threadId === source.botThreadId,
      ) ?? null;
    const peerName = peerBot?.agent.name ?? source.name;
    const replied = source.step === "reply" && notification.outcome === "completed";
    const openChat = (
      <InlineButton
        tone="muted"
        aria-label={gt`Open ${{ name: peerName }}'s chat`}
        onClick={() => props.onOpenThread(source.botThreadId)}
      >
        <span>{gt`View chat`}</span>
        <ArrowUpRightIcon aria-hidden className="size-3" />
      </InlineButton>
    );

    if (source.step === "sent") {
      return (
        <div
          data-v2-item-type="notification"
          data-testid="bot-collaboration-card"
          className="flex flex-col gap-1.5 rounded-xl border border-border/60 bg-card/45 px-3 py-2"
        >
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {peerBot ? (
              <BotAvatar botId={peerBot.agent.id} appearance={peerBot.appearance} size={18} />
            ) : (
              <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 truncate font-medium text-foreground/90">
              {gt`Sent to ${{ name: peerName }}`}
            </span>
            {openChat}
            {time}
          </div>
          {notification.detail ? (
            <p className="text-xs whitespace-pre-wrap break-words text-muted-foreground">
              {notification.detail}
            </p>
          ) : null}
        </div>
      );
    }

    return (
      <div
        data-v2-item-type="notification"
        data-testid="bot-collaboration-card"
        className="flex flex-col gap-1.5 rounded-xl border border-border/70 bg-card/55 px-3 py-2.5"
      >
        <div className="flex min-w-0 items-center gap-2 text-xs">
          {source.step === "request" ? (
            <MessageCircleIcon aria-hidden className="size-4 shrink-0 text-amber-500" />
          ) : replied && peerBot ? (
            <BotAvatar botId={peerBot.agent.id} appearance={peerBot.appearance} size={20} />
          ) : replied ? (
            <BotIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <CircleAlertIcon aria-hidden className="size-4 shrink-0 text-destructive" />
          )}
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
            {replied ? peerName : notification.summary}
          </span>
          {openChat}
          {time}
        </div>
        {notification.detail ? (
          replied ? (
            props.renderMarkdown(notification.detail)
          ) : (
            <p className="text-xs whitespace-pre-wrap break-words text-muted-foreground">
              {notification.detail}
            </p>
          )
        ) : null}
      </div>
    );
  }

  if (isTaskAgentRunSource(rawSource)) {
    const source = rawSource;
    const failed = notification.outcome === "failed";
    const completed = notification.outcome === "completed";
    const primaryTask = source.tasks[0];
    const headline =
      source.tasks.length === 1 && primaryTask ? primaryTask.title : notification.summary;

    return (
      <div
        data-v2-item-type="notification"
        data-testid="bot-task-handoff-card"
        className={cn(
          "flex flex-col gap-1.5 rounded-xl border px-3 py-2",
          failed ? "border-destructive/35 bg-destructive/5" : "border-border/65 bg-card/50",
        )}
      >
        <div className="flex min-w-0 items-center gap-2 text-xs">
          {failed ? (
            <CircleAlertIcon aria-hidden className="size-3.5 shrink-0 text-destructive" />
          ) : completed ? (
            <CheckCircle2Icon
              aria-hidden
              className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
            />
          ) : (
            <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{headline}</span>
          {primaryTask?.status ? (
            <span className="shrink-0 rounded-full bg-muted/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {primaryTask.status}
            </span>
          ) : null}
          {source.childThreadId ? (
            <InlineButton
              tone="muted"
              aria-label={gt`View bot conversation`}
              onClick={() => props.onOpenThread(source.childThreadId!)}
            >
              <span>{gt`View chat`}</span>
              <ArrowUpRightIcon aria-hidden className="size-3" />
            </InlineButton>
          ) : null}
          {time}
        </div>
        {notification.detail ? (
          <p className="line-clamp-3 text-xs whitespace-pre-wrap break-words text-muted-foreground">
            {notification.detail}
          </p>
        ) : null}
      </div>
    );
  }

  return null;
}
