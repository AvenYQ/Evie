import { MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ProviderAdapterEvent } from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { makeAssistantStreamingFilter } from "./assistantStreaming.ts";

const now = DateTime.makeUnsafe(0);
const driver = ProviderDriverKind.make("codex");
const threadId = ThreadId.make("thread");
const messageId = MessageId.make("message");

function textSnapshot(
  kind: "message" | "assistant_message" | "reasoning",
  text: string,
  streaming = true,
): ProviderAdapterEvent {
  if (kind === "message") {
    return {
      type: "message.updated",
      driver,
      message: {
        id: messageId,
        threadId,
        runId: null,
        nodeId: null,
        role: "assistant",
        createdBy: "agent",
        creationSource: "provider",
        text,
        attachments: [],
        streaming,
        createdAt: now,
        updatedAt: now,
      },
    };
  }
  return {
    type: "turn_item.updated",
    driver,
    turnItem: {
      id: TurnItemId.make("item"),
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: streaming ? "running" : "completed",
      title: "",
      startedAt: now,
      completedAt: streaming ? null : now,
      updatedAt: now,
      text,
      streaming,
      ...(kind === "assistant_message" ? { type: kind, messageId } : { type: kind }),
    },
  };
}

it.each(["message", "assistant_message", "reasoning"] as const)(
  "delivers live %s snapshots at the 100ms cadence and flushes the latest tail",
  (kind) => {
    const filter = makeAssistantStreamingFilter("live");
    const first = textSnapshot(kind, "```ts\nx");
    expect(filter.filter(first, 0)).toBe(first);

    expect(filter.filter(textSnapshot(kind, "```ts\nx("), 10)).toBeNull();
    expect(filter.filter(textSnapshot(kind, "```ts\nx()"), 80)).toBeNull();
    expect(filter.nextIdleFlushAt()).toBe(100);
    expect(filter.takeIdleFlushes(99)).toEqual([]);

    const atDeadline = textSnapshot(kind, "```ts\nx()\n");
    expect(filter.filter(atDeadline, 100)).toBe(atDeadline);
    expect(filter.takeIdleFlushes(100)).toEqual([]);

    expect(filter.filter(textSnapshot(kind, "```ts\nx()\ny"), 130)).toBeNull();
    const tail = textSnapshot(kind, "```ts\nx()\ny()");
    expect(filter.filter(tail, 199)).toBeNull();
    expect(filter.nextIdleFlushAt()).toBe(200);
    expect(filter.takeIdleFlushes(200)).toEqual([tail]);
    expect(filter.nextIdleFlushAt()).toBeNull();

    expect(filter.filter(textSnapshot(kind, "```ts\nx()\ny()\n"), 210)).toBeNull();
    const completed = textSnapshot(kind, "```ts\nx()\ny()\n```", false);
    expect(filter.filter(completed, 211)).toBe(completed);
    expect(filter.takeIdleFlushes(300)).toEqual([]);
  },
);
