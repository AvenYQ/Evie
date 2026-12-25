// Adapted from Up.computer (MIT).
import {
  isDeliveredProviderTurn,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";

type Notification = Extract<OrchestrationV2TurnItem, { type: "notification" }>;

/** A prepared attempt alone proves nothing. Count prompts kept by the provider, except after rollback. */
export function deliveredRecordedNotificationIds(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status">>,
  attempts: ReadonlyArray<
    Pick<OrchestrationV2RunAttempt, "id" | "runId" | "promptedNotificationIds">
  >,
  turns: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "runAttemptId" | "promptDropped">>,
) {
  const deliveredAttempts = new Set(
    turns.filter(isDeliveredProviderTurn).map((turn) => turn.runAttemptId),
  );
  const rolledBack = new Set(
    runs.filter((run) => run.status === "rolled_back").map((run) => run.id),
  );
  return attempts.flatMap((attempt) =>
    deliveredAttempts.has(attempt.id) && !rolledBack.has(attempt.runId)
      ? (attempt.promptedNotificationIds ?? [])
      : [],
  );
}

export function recordedNotificationsNote(items: ReadonlyArray<Notification>): string {
  if (items.length === 0) return "";
  return [
    "Note: these notifications were shown in this thread since your last turn. You were not asked to act on them then:",
    ...items.map((item) => {
      const detail = item.detail?.trim();
      if (!detail) return `- ${item.summary}`;
      const clipped = detail.length > 2000 ? `${detail.slice(0, 1999)}…` : detail;
      return `- ${item.summary}\n  ${clipped.replaceAll("\n", "\n  ")}`;
    }),
  ].join("\n");
}
