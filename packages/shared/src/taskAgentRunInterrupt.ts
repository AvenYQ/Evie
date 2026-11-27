// Adapted from Up.computer (MIT).
/**
 * The interrupt reason the tasks server sends when it stops a thread's turn
 * because the thread's task-agent run ended. The thread timeline reads it back
 * to show the run's end instead of a user interruption. Keep the format: it is
 * stored in existing threads.
 */
export function taskAgentRunEndInterruptReason(status: string): string {
  return `Task-agent run ${status}.`;
}
