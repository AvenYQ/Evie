import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BOTS_RPC_METHODS, type Bot, type BotAppearance } from "@t3tools/tasks-contracts/v1";
import { mSource, msg } from "gt-react";
import { createElement, type ComponentType } from "react";
import {
  readExperimentalFeatureRpcPermission,
  subscribeExperimentalFeatureRpcPermission,
} from "../../../../apps/web/src/extensionApi.ts";
import type {
  ExperimentalWebComposerRecipient,
  ExperimentalWebComposerRecipientContext,
} from "../../../../apps/web/src/product/WebFeature.ts";
import {
  readTasksWebAccess,
  readTasksWebClient,
  subscribeTasksWebAccess,
} from "../environmentApi.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import { botsChanged, readShownBots, subscribeBots } from "./botData.tsx";

/** The bots a chat's `@` offers: all of them but the chat's own bot, which is written to as is. */
export const addressableBots = <B extends Pick<Bot, "threadId">>(
  bots: ReadonlyArray<B>,
  threadId: ThreadId | null,
) => bots.filter((bot) => bot.threadId !== threadId);

const MAX_CACHED_RECIPIENT_AVATARS = 128;
const recipientAvatarComponents = new Map<string, ComponentType<{ readonly className?: string }>>();

function botRecipientIcon(
  botId: string,
  appearance: BotAppearance | null | undefined,
): ComponentType<{ readonly className?: string }> {
  const key = `${botId}:${JSON.stringify(appearance ?? null)}`;
  const cached = recipientAvatarComponents.get(key);
  if (cached !== undefined) return cached;
  if (recipientAvatarComponents.size >= MAX_CACHED_RECIPIENT_AVATARS) {
    const oldest = recipientAvatarComponents.keys().next().value;
    if (oldest !== undefined) recipientAvatarComponents.delete(oldest);
  }
  const IconComponent: ComponentType<{ readonly className?: string }> = ({ className }) =>
    createElement(
      "span",
      {
        "aria-hidden": true,
        "data-evie-bot-recipient-icon": botId,
        className: ["inline-flex shrink-0 items-center justify-center", className]
          .filter(Boolean)
          .join(" "),
      },
      createElement(BotAvatar, {
        botId,
        appearance,
        size: 16,
        state: "idle",
        interactive: false,
      }),
    );
  IconComponent.displayName = `BotRecipientAvatar(${botId})`;
  recipientAvatarComponents.set(key, IconComponent);
  return IconComponent;
}

/**
 * Follows the environment's bot list and delegate/mention permissions while a composer is open,
 * so `@` offers the bots with the sidebar closed or showing other computers, and reacts when
 * session scopes settle. The list is the one the Bots section shares.
 */
export function subscribeBotRecipients(environmentId: EnvironmentId, onChange: () => void) {
  let stopBots: (() => void) | undefined;
  const sync = (notify: boolean) => {
    const canRead = readTasksWebAccess(environmentId).canReadAgents;
    if (canRead && stopBots === undefined) stopBots = subscribeBots(environmentId, onChange);
    if (!canRead && stopBots !== undefined) {
      stopBots();
      stopBots = undefined;
    }
    if (notify) onChange();
  };
  const stopAccess = subscribeTasksWebAccess(() => sync(true));
  const stopDelegatePermission = subscribeExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.delegate,
    onChange,
  );
  const stopMentionPermission = subscribeExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.mention,
    onChange,
  );
  sync(false);
  return () => {
    stopAccess();
    stopDelegatePermission();
    stopMentionPermission();
    stopBots?.();
  };
}

/**
 * Reads the shared bot list, so typing `@` needs no request.
 * - Leading `@Bot <task>` calls `bots.delegate` to launch a Bot-backed native subagent directly
 *   in the active project thread (with attachments/preview annotations) without disturbing the main agent.
 * - Mid-sentence `@Bot` stays in the main chat and supplies structured `bot_delegate` metadata.
 */
export function botComposerRecipients(
  { environmentId, threadId }: ExperimentalWebComposerRecipientContext,
  overrides?: {
    readonly canDelegate?: boolean;
    readonly canMention?: boolean;
    readonly bots?: ReadonlyArray<Bot>;
  },
): ReadonlyArray<ExperimentalWebComposerRecipient> {
  if (!overrides?.bots && !readTasksWebAccess(environmentId).canReadAgents) {
    return [];
  }
  const canDelegate =
    overrides?.canDelegate ??
    readExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.delegate);
  const canMention =
    overrides?.canMention ??
    readExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.mention);
  if (!canDelegate && !canMention) {
    return [];
  }
  const usageHint = mSource(msg("Start message to summon · mention to delegate"));
  const sourceBots = overrides?.bots ?? readShownBots(environmentId) ?? [];
  return addressableBots(sourceBots, threadId).map((bot) => {
    const role = bot.agent.config.role?.trim() || undefined;
    return {
      id: bot.agent.id,
      agentId: bot.agent.id,
      name: bot.agent.name,
      role,
      description: role ? `${role} · ${usageHint}` : usageHint,
      icon: botRecipientIcon(bot.agent.id, bot.appearance),
      chatThreadId: bot.threadId,
      send: async (input) => {
        const originThreadId = input.originThreadId ?? threadId ?? bot.threadId;
        const client = readTasksWebClient(environmentId).bots;
        if (canDelegate && originThreadId !== bot.threadId) {
          await client.delegate({
            agentId: bot.agent.id,
            originThreadId,
            messageId: input.messageId,
            text: input.text,
            ...(input.attachments && input.attachments.length > 0
              ? { attachments: [...input.attachments] }
              : {}),
            ...(input.context !== undefined ? { context: input.context } : {}),
          });
          botsChanged();
          return { repliesHere: true };
        }
        if (
          (input.attachments && input.attachments.length > 0) ||
          (input.context !== undefined && input.context.records.length > 0)
        ) {
          throw new Error(
            mSource(
              msg("This server predates Bot subagents and only accepts plain-text mentions."),
            ),
          );
        }
        return client.mention({
          agentId: bot.agent.id,
          threadId: originThreadId,
          messageId: input.messageId,
          text: input.text,
        });
      },
      open: ({ navigate }) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: bot.threadId },
        }),
    };
  });
}
