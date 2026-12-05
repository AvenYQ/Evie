import { useSyncExternalStore } from "react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";

export type BotConversationDirection = "outgoing" | "incoming";

export interface ActiveBotConversation {
  readonly environmentId: EnvironmentId;
  readonly hostThreadId: ThreadId;
  readonly targetThreadId: ThreadId;
  readonly currentBot: Bot;
  readonly peerBot: Bot | null;
  readonly peerName: string;
  /**
   * Who initiated the target thread relative to `currentBot`:
   * - `"outgoing"`: `currentBot` sent instructions (`user_message`) and `peerBot` replied (`assistant_message`).
   * - `"incoming"`: `peerBot` sent instructions (`user_message`) and `currentBot` replied (`assistant_message`).
   */
  readonly direction?: BotConversationDirection | undefined;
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
