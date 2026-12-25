import { useSyncExternalStore } from "react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/tasks-contracts/v1";

export type BotConversationDirection = "outgoing" | "incoming";

export interface PendingBotTaskBrief {
  readonly taskId?: string | undefined;
  readonly title: string;
  readonly description: string | null;
  readonly statusLabel: string;
  readonly blockedReason?: string | null | undefined;
  readonly updatedAt?: string | null | undefined;
}

export interface ActiveBotConversation {
  readonly environmentId: EnvironmentId;
  readonly hostThreadId: ThreadId;
  readonly targetThreadId: ThreadId | null;
  readonly currentBot: Bot;
  readonly peerBot: Bot | null;
  readonly peerName: string;
  /**
   * Who initiated the target thread relative to `currentBot`:
   * - `"outgoing"`: `currentBot` sent instructions (`user_message`) and `peerBot` replied (`assistant_message`).
   * - `"incoming"`: `peerBot` sent instructions (`user_message`) and `currentBot` replied (`assistant_message`).
   */
  readonly direction?: BotConversationDirection | undefined;
  /**
   * Read-only task brief shown when a delegated task has not yet spawned a run thread
   * (`targetThreadId === null`), so opening the card never hijacks a main Bot chat.
   */
  readonly pendingTaskBrief?: PendingBotTaskBrief | null | undefined;
  /**
   * Whitelisted origin thread IDs when viewing an incoming direct-message conversation on a
   * permanent Bot main chat (e.g. a peer Bot's permanent chat plus its background task run threads).
   */
  readonly allowedOriginThreadIds?: ReadonlyArray<ThreadId> | null | undefined;
  /**
   * Optional message id to scroll to when opening a historical exchange card from the timeline.
   */
  readonly focusMessageId?: string | undefined;
}

const listeners = new Set<() => void>();
let currentConversation: ActiveBotConversation | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ActiveBotConversation | null {
  return currentConversation;
}

export function openBotConversation(conversation: ActiveBotConversation): void {
  currentConversation = conversation;
  notify();
}

export function closeBotConversation(): void {
  if (currentConversation === null) return;
  currentConversation = null;
  notify();
}

export function useActiveBotConversation(
  environmentId: EnvironmentId,
  hostThreadId: ThreadId,
): ActiveBotConversation | null {
  const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (active === null) return null;
  const hostKey = scopedThreadKey(scopeThreadRef(environmentId, hostThreadId));
  const activeKey = scopedThreadKey(scopeThreadRef(active.environmentId, active.hostThreadId));
  return hostKey === activeKey ? active : null;
}
