/**
 * Why a run ended, decided where it ends. Free text (a blocker, a provider
 * error) stays in the task's history; only these codes are structured.
 */
export type AgentRunReasonCode =
  // The run released its task with task_update, or ended with a task_agent_result.
  | "released"
  | "released_blocked"
  | "result"
  | "result_blocked"
  // A person, a task or agent change, or the end of its v2 turn stopped it.
  | "stop_requested"
  | "session_stopped"
  | "turn_interrupted"
  | "task_archived"
  | "task_deleted"
  | "agent_disabled"
  | "agent_archived"
  | "agent_deleted"
  // A stop or failure a restart found half written and finished.
  | "finalization_resumed"
  | "finalization_incomplete"
  | "thread_missing"
  | "start_timeout"
  | "startup_failed"
  | "startup_interrupted"
  | "continuation_failed"
  | "continuation_interrupted"
  | "provider_failed"
  | "no_result";
