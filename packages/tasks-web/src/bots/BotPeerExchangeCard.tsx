import { useMemo } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";

import type { ExperimentalWebPeerExchangeCardProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { useQuietThreadShellSelector } from "../../../../apps/web/src/state/entities.ts";
import { openBotConversation } from "./botConversationStore.ts";
import { useBots } from "./botData.tsx";
import { BotTimelineExchangeCard } from "./BotTimelineExchangeCard.tsx";

/**
 * Renders a collapsed direct Bot-to-Bot exchange (`t3_thread_send` / peer agent turn)
 * on a Bot's main chat timeline using the exact same `BotTimelineExchangeCard` as delegated
 * tasks — keeping the main chat strictly Human ↔ Bot while every Bot-to-Bot discussion stays
 * visible in chronological order.
 */
export function BotPeerExchangeCard(props: ExperimentalWebPeerExchangeCardProps) {
  const gt = useGT();
  const { bots } = useBots(props.environmentId);

  const hostBot = useMemo(
    () => bots.find((candidate) => candidate.threadId === props.threadId) ?? null,
    [bots, props.threadId],
  );

  const peerBot = useMemo(() => {
    const matched =
      bots.find(
        (candidate) =>
          candidate.threadId === props.senderThreadId ||
          candidate.latestTaskRun?.threadId === props.senderThreadId ||
          candidate.activeTaskRunThreadIds?.includes(props.senderThreadId),
      ) ?? null;
    if (matched !== null && hostBot !== null && matched.agent.id === hostBot.agent.id) {
      return null;
    }
    return matched;
  }, [bots, hostBot, props.senderThreadId]);

  const senderRef = useMemo(
    () => (peerBot === null ? scopeThreadRef(props.environmentId, props.senderThreadId) : null),
    [peerBot, props.environmentId, props.senderThreadId],
  );
  const senderShellTitle = useQuietThreadShellSelector(senderRef, (shell) => shell?.title ?? "");
  const peerName = peerBot?.agent.name ?? (senderShellTitle.trim() || gt`Peer agent`);

  const allowedOriginThreadIds = useMemo(() => {
    const ids: ThreadId[] = [];
    const seen = new Set<ThreadId>();
    const add = (id: ThreadId | null | undefined) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      ids.push(id);
    };
    add(props.senderThreadId);
    add(peerBot?.threadId);
    add(peerBot?.latestTaskRun?.threadId);
    for (const runThreadId of peerBot?.activeTaskRunThreadIds ?? []) {
      add(runThreadId);
    }
    return ids;
  }, [peerBot, props.senderThreadId]);

  const handleOpen = () => {
    if (hostBot !== null) {
      openBotConversation({
        environmentId: props.environmentId,
        hostThreadId: hostBot.threadId,
        targetThreadId: hostBot.threadId,
        currentBot: hostBot,
        peerBot,
        peerName,
        direction: "incoming",
        allowedOriginThreadIds,
        focusMessageId: props.messageId,
      });
      return;
    }
    props.onOpenThread(props.senderThreadId);
  };

  return (
    <BotTimelineExchangeCard
      testId="bot-peer-exchange-card"
      initiator={{ bot: peerBot, name: peerName }}
      responder={{
        bot: hostBot,
        name: hostBot?.agent.name ?? gt`Bot`,
      }}
      status={props.status}
      topicPreview={props.promptText}
      replyPreview={props.replyText}
      currentAction={props.currentAction}
      stepCount={props.stepCount}
      exchangeCount={props.exchangeCount}
      timestampIso={props.updatedAt || props.startedAt}
      timestampFormat={props.timestampFormat}
      canOpen
      onOpen={handleOpen}
    />
  );
}
