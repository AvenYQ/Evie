import { useEffect, useRef, useSyncExternalStore } from "react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import { resolveThreadLastVisitedAt } from "../../../../apps/web/src/components/Sidebar.logic.ts";
import { useMarkThreadVisited } from "../../../../apps/web/src/hooks/useThreadActions.ts";
import { appAtomRegistry } from "../../../../apps/web/src/rpc/atomRegistry.ts";
import {
  readEnvironmentServerConfigLoaded,
  useQuietThreadShell,
} from "../../../../apps/web/src/state/entities.ts";
import { environmentServerConfigsAtom } from "../../../../apps/web/src/state/server.ts";
import { useUiStateStore } from "../../../../apps/web/src/uiStateStore.ts";
import type { BotDialogueState } from "./botConversationMessages.ts";
import type { BotConversationDirection } from "./botConversationStore.ts";
import { isActiveBotTaskRunStatus } from "./botStatus.ts";

function toValidIsoTimestamp(value: string | DateTime.Utc | null | undefined): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 && Number.isFinite(Date.parse(trimmed)) ? trimmed : null;
  }
  try {
    return DateTime.formatIso(value);
  } catch {
    return null;
  }
}

function parseValidTimestampMs(value: string | DateTime.Utc | null | undefined): number | null {
  const iso = toValidIsoTimestamp(value);
  if (iso === null) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

function isActiveProjectionRunStatus(status: string | undefined): boolean {
  return status === "running" || status === "queued" || status === "starting";
}

function pickLatestIsoTimestamp(
  candidates: ReadonlyArray<string | null | undefined>,
): string | null {
  let winnerIso: string | null = null;
  let winnerMs = -Infinity;
  for (const candidate of candidates) {
    const iso = toValidIsoTimestamp(candidate);
    if (iso === null) continue;
    const ms = Date.parse(iso);
    if (ms > winnerMs) {
      winnerMs = ms;
      winnerIso = iso;
    }
  }
  return winnerIso;
}

/**
 * Terminal timestamp for opening a Bot's permanent chat; active runs return `null`.
 */
export function resolveBotRunSeenTimestamp(
  bot: Pick<Bot, "latestTaskRun"> | null | undefined,
): string | null {
  const run = bot?.latestTaskRun;
  if (!run || isActiveBotTaskRunStatus(run.status)) return null;
  return toValidIsoTimestamp(run.completedAt);
}

export interface ResolveBotOverlaySeenInput {
  readonly direction?: BotConversationDirection | undefined;
  readonly targetThreadId: ThreadId | null;
  readonly livePeerBot: Pick<Bot, "threadId" | "latestTaskRun"> | null | undefined;
  readonly dialogue: Pick<
    BotDialogueState,
    | "messages"
    | "isResponderWorking"
    | "closureStatus"
    | "endedWithoutReply"
    | "latestVisibleRunCompletedAt"
  > | null;
  readonly projection?: Pick<OrchestrationV2ThreadProjection, "runs"> | null | undefined;
}

/**
 * Advances `livePeerBot.threadId` only for matching terminal runs or latest visible direct replies,
 * never clearing newer unread runs when viewing an older task card or unrelated private chat.
 */
export function resolveBotOverlaySeenTimestamp(input: ResolveBotOverlaySeenInput): string | null {
  if (input.dialogue === null) return null;
  if (input.direction === "incoming") return null;
  if (!input.livePeerBot || input.targetThreadId === null) return null;
  if (input.dialogue.isResponderWorking) return null;

  const candidates: Array<string> = [];
  const latestTaskRun = input.livePeerBot.latestTaskRun;
  if (
    latestTaskRun != null &&
    !isActiveBotTaskRunStatus(latestTaskRun.status) &&
    input.targetThreadId === latestTaskRun.threadId
  ) {
    const runCompletedIso = toValidIsoTimestamp(latestTaskRun.completedAt);
    if (runCompletedIso !== null) {
      candidates.push(runCompletedIso);
    }
  }

  if (input.targetThreadId === input.livePeerBot.threadId) {
    const latestVisibleResponder = [...input.dialogue.messages]
      .reverse()
      .find((message) => message.role === "responder" && !message.streaming);
    const responderIso =
      latestVisibleResponder?.timestampMs != null &&
      Number.isFinite(latestVisibleResponder.timestampMs)
        ? new Date(latestVisibleResponder.timestampMs).toISOString()
        : null;
    const responderMs = parseValidTimestampMs(responderIso);
    const visibleRunCompletedIso = toValidIsoTimestamp(input.dialogue.latestVisibleRunCompletedAt);
    const visibleRunCompletedMs = parseValidTimestampMs(visibleRunCompletedIso);
    const hasVisibleTerminalReply =
      latestVisibleResponder !== undefined ||
      (visibleRunCompletedIso !== null && input.dialogue.closureStatus !== null);

    if (hasVisibleTerminalReply) {
      const projectionRuns = input.projection?.runs ?? [];
      if (projectionRuns.length > 0) {
        const latestGlobalRun = [...projectionRuns]
          .toSorted((a, b) => a.ordinal - b.ordinal)
          .at(-1)!;
        if (!isActiveProjectionRunStatus(latestGlobalRun.status)) {
          const globalCompletedIso = toValidIsoTimestamp(latestGlobalRun.completedAt);
          const globalCompletedMs = parseValidTimestampMs(globalCompletedIso);
          const coversLatestGlobalRun =
            globalCompletedMs !== null &&
            ((visibleRunCompletedMs !== null && visibleRunCompletedMs >= globalCompletedMs) ||
              (responderMs !== null && responderMs >= globalCompletedMs));
          if (coversLatestGlobalRun) {
            const directSeenIso = pickLatestIsoTimestamp([
              globalCompletedIso,
              visibleRunCompletedIso,
              responderIso,
            ]);
            if (directSeenIso !== null) {
              candidates.push(directSeenIso);
            }
          }
        }
      } else {
        const directSeenIso = pickLatestIsoTimestamp([visibleRunCompletedIso, responderIso]);
        if (directSeenIso !== null) {
          candidates.push(directSeenIso);
        }
      }
    }
  }

  return pickLatestIsoTimestamp(candidates);
}

export function formatBotVisitAckKey(
  environmentId: EnvironmentId,
  botThreadId: ThreadId,
  targetVisitedAt: string,
  mode?: "local" | "server",
): string {
  return mode === undefined
    ? `${environmentId}\n${botThreadId}\n${targetVisitedAt}`
    : `${environmentId}\n${botThreadId}\n${targetVisitedAt}\n${mode}`;
}

export interface ShouldAcknowledgeBotVisitInput {
  readonly targetVisitedAt: string | null | undefined;
  readonly lastVisitedAt: string | null | undefined;
  readonly documentVisible?: boolean | undefined;
  readonly acknowledgedKey?: string | null | undefined;
  readonly currentKey?: string | null | undefined;
}

export function shouldAcknowledgeBotVisit(input: ShouldAcknowledgeBotVisitInput): boolean {
  if (input.documentVisible === false) return false;
  const targetMs = parseValidTimestampMs(input.targetVisitedAt);
  if (targetMs === null) return false;
  if (input.currentKey != null && input.acknowledgedKey === input.currentKey) {
    return false;
  }
  const visitedMs = parseValidTimestampMs(input.lastVisitedAt);
  return visitedMs === null || visitedMs < targetMs;
}

function subscribeDocumentVisibility(listener: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

function readDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

function useDocumentVisible(): boolean {
  return useSyncExternalStore(subscribeDocumentVisibility, readDocumentVisible, () => true);
}

function subscribeServerConfigs(listener: () => void): () => void {
  return appAtomRegistry.subscribe(environmentServerConfigsAtom, listener);
}

function useEnvironmentServerConfigLoaded(environmentId: EnvironmentId): boolean {
  return useSyncExternalStore(
    subscribeServerConfigs,
    () => readEnvironmentServerConfigLoaded(environmentId),
    () => false,
  );
}

/**
 * Advances a Bot chat's `lastVisitedAt` once per `(environmentId, botThreadId, targetVisitedAt, mode)`
 * while visible so cold-start hydration upgrades local fallbacks to server visits while manual
 * mark-unread stays sticky within the mount.
 */
export function useAcknowledgeBotVisit(
  environmentId: EnvironmentId,
  botThreadId: ThreadId | null | undefined,
  targetVisitedAt: string | null | undefined,
): void {
  const chatRef = botThreadId ? scopeThreadRef(environmentId, botThreadId) : null;
  const thread = useQuietThreadShell(chatRef);
  const serverConfigLoaded = useEnvironmentServerConfigLoaded(environmentId);
  const localLastVisitedAt = useUiStateStore((state) =>
    chatRef ? state.threadLastVisitedAtById[scopedThreadKey(chatRef)] : undefined,
  );
  const lastVisitedAt = thread
    ? resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt)
    : localLastVisitedAt;
  const documentVisible = useDocumentVisible();
  const markThreadVisited = useMarkThreadVisited();
  const acknowledgedRef = useRef<{
    threadScopeKey: string | null;
    ackKey: string | null;
  }>({
    threadScopeKey: null,
    ackKey: null,
  });

  const normalizedTarget = toValidIsoTimestamp(targetVisitedAt);
  const threadScopeKey = botThreadId != null ? `${environmentId}\n${botThreadId}` : null;
  const ackMode: "local" | "server" =
    serverConfigLoaded && thread !== null && thread.lastVisitedAt !== undefined
      ? "server"
      : "local";
  const currentKey =
    botThreadId != null && normalizedTarget !== null
      ? formatBotVisitAckKey(environmentId, botThreadId, normalizedTarget, ackMode)
      : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dispatches thread.visit watermark update to server/UI store once when a terminal Bot run or peer reply is viewed
  useEffect(() => {
    if (acknowledgedRef.current.threadScopeKey !== threadScopeKey) {
      acknowledgedRef.current = { threadScopeKey, ackKey: null };
    }
    if (botThreadId == null || normalizedTarget === null || currentKey === null) {
      return;
    }
    if (
      !shouldAcknowledgeBotVisit({
        targetVisitedAt: normalizedTarget,
        lastVisitedAt,
        documentVisible,
        acknowledgedKey: acknowledgedRef.current.ackKey,
        currentKey,
      })
    ) {
      return;
    }
    acknowledgedRef.current = { threadScopeKey, ackKey: currentKey };
    markThreadVisited(scopeThreadRef(environmentId, botThreadId), normalizedTarget);
  }, [
    botThreadId,
    currentKey,
    documentVisible,
    environmentId,
    lastVisitedAt,
    markThreadVisited,
    normalizedTarget,
    threadScopeKey,
  ]);
}
