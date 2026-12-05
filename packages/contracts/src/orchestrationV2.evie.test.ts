import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  OrchestrationV2Command,
  OrchestrationV2NotificationSource,
  OrchestrationV2RunAttempt,
} from "./orchestrationV2.ts";

describe("agent memory, bot mentions and project moves", () => {
  const decodeSource = Schema.decodeUnknownSync(OrchestrationV2NotificationSource);
  const encodeSource = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2NotificationSource));

  it("keeps a memory change and a bot mention as their own notification sources", () => {
    const sources = [
      { kind: "memory" },
      {
        kind: "bot_mention",
        agentId: "bot-1",
        name: "Scout",
        botThreadId: "bot-thread",
        step: "reply",
      },
      {
        kind: "task_agent_run",
        tasks: [{ id: "task-1", title: "Audit text", status: "In Progress" }],
        childThreadId: "run-thread-1",
        step: "sent",
        agentId: "bot-2",
        agentName: "Xu Guangqi",
      },
    ] as const;
    for (const source of sources) {
      const decoded = decodeSource(source);
      expect(decoded).toEqual(source);
      // Older clients fall back to generic background work, so these must not be re-encoded as it.
      expect(encodeSource(decoded)).toEqual(source);
    }
  });

  it("still decodes kinds added by a newer server as generic background work", () => {
    expect(decodeSource({ kind: "workflow", workflowId: "wf-1" })).toEqual({
      kind: "background_task",
    });
  });

  it("carries a thread's move to another project", () => {
    const command = {
      type: "thread.project.move",
      commandId: "command-1",
      threadId: "thread-1",
      projectId: "project-1",
    } as const;
    const decodeCommand = Schema.decodeUnknownSync(OrchestrationV2Command);
    const encodeCommand = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2Command));
    expect(decodeCommand(command)).toEqual(command);
    expect(encodeCommand(decodeCommand(command))).toEqual(command);
    expect(decodeCommand({ ...command, title: "Renamed on the move" })).toMatchObject({
      title: "Renamed on the move",
    });
  });

  it("remembers which notifications and turn context an attempt's prompt carried", () => {
    const attempt = {
      id: "attempt-1",
      runId: "run-1",
      attemptOrdinal: 1,
      rootNodeId: "node-1",
      providerInstanceId: "claudeAgent",
      providerThreadId: "provider-thread-1",
      providerTurnId: null,
      reason: "initial",
      status: "running",
      startedAt: null,
      completedAt: null,
    } as const;
    const decodeAttempt = Schema.decodeUnknownSync(OrchestrationV2RunAttempt);
    // Both fields are optional: attempts written before batch 3 keep decoding.
    expect(decodeAttempt(attempt)).toMatchObject({ id: "attempt-1" });
    expect(
      decodeAttempt({
        ...attempt,
        promptedNotificationIds: ["notification-1"],
        turnContextMarker: "marker-1",
      }),
    ).toMatchObject({
      promptedNotificationIds: ["notification-1"],
      turnContextMarker: "marker-1",
    });
  });
});
