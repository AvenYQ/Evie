import { MessageId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { assert, describe, it } from "@effect/vitest";

import { applyLowAssistReasoning } from "./evieAssistFeature.ts";
import { parseEvieThreadRecapResponse, parseEvieTodoExtractResponse } from "./evieAssistPrompts.ts";
import { extractThreadResourcesFromData } from "./threadResources.ts";

describe("threadResources extractor", () => {
  it("extracts modified files, denoised local dev URLs, web sources, and attachments", () => {
    const turnItems: Array<OrchestrationV2TurnItem> = [
      {
        id: TurnItemId.make("ti-1"),
        threadId: ThreadId.make("t-1"),
        runId: RunId.make("r-1"),
        ordinal: 1,
        type: "file_change",
        status: "completed",
        fileName: "apps/web/src/weft/WorkspaceOverviewPage.tsx",
        operation: "modify",
        additions: 12,
        deletions: 3,
        createdAt: "2026-12-26T00:00:00.000Z",
        updatedAt: "2026-12-26T00:01:00.000Z",
      } as unknown as OrchestrationV2TurnItem,
      {
        id: TurnItemId.make("ti-2"),
        threadId: ThreadId.make("t-1"),
        runId: RunId.make("r-1"),
        ordinal: 2,
        type: "command_execution",
        status: "completed",
        input: "vp run dev",
        output:
          "Local: http://0.0.0.0:5173/\nHealth: http://localhost:5173/api/health\nMetrics: http://127.0.0.1:5173/metrics",
        createdAt: "2026-12-26T00:01:10.000Z",
        updatedAt: "2026-12-26T00:01:10.000Z",
      } as unknown as OrchestrationV2TurnItem,
      {
        id: TurnItemId.make("ti-3"),
        threadId: ThreadId.make("t-1"),
        runId: RunId.make("r-1"),
        ordinal: 3,
        type: "command_execution",
        status: "completed",
        input: "curl -s http://localhost:9999/debug",
        output: "Connected to http://localhost:9999/debug",
        createdAt: "2026-12-26T00:01:20.000Z",
        updatedAt: "2026-12-26T00:01:20.000Z",
      } as unknown as OrchestrationV2TurnItem,
      {
        id: TurnItemId.make("ti-4"),
        threadId: ThreadId.make("t-1"),
        runId: RunId.make("r-1"),
        ordinal: 4,
        type: "command_execution",
        status: "completed",
        input: "pnpm install",
        output:
          "http://localhost:3001 http://localhost:3002 http://localhost:3003 http://localhost:3004",
        createdAt: "2026-12-26T00:01:30.000Z",
        updatedAt: "2026-12-26T00:01:30.000Z",
      } as unknown as OrchestrationV2TurnItem,
      {
        id: TurnItemId.make("ti-5"),
        threadId: ThreadId.make("t-1"),
        runId: RunId.make("r-1"),
        ordinal: 5,
        type: "web_search",
        status: "completed",
        results: [
          {
            title: "Effect Docs",
            url: "https://effect.website/docs",
          },
        ],
        createdAt: "2026-12-26T00:01:40.000Z",
        updatedAt: "2026-12-26T00:01:40.000Z",
      } as unknown as OrchestrationV2TurnItem,
    ];

    const result = extractThreadResourcesFromData({
      turnItems,
      messages: [
        {
          id: MessageId.make("m-1"),
          threadId: ThreadId.make("t-1"),
          runId: null,
          role: "user",
          text: "Check https://github.com/AvenYQ/Evie",
          attachments: [
            {
              id: "att-1",
              type: "file",
              name: "spec.pdf",
              mimeType: "application/pdf",
              sizeBytes: 1024,
            },
          ],
        } as never,
      ],
    });

    assert.strictEqual(result.files.length, 1);
    assert.strictEqual(result.files[0]?.path, "apps/web/src/weft/WorkspaceOverviewPage.tsx");
    assert.strictEqual(result.files[0]?.additions, 12);

    // 0.0.0.0 rewritten to localhost; /api/health, /metrics, curl cmd, and 4-URL burst filtered out.
    const localUrls = result.urls.filter((u) => u.kind === "local").map((u) => u.url);
    assert.deepStrictEqual(localUrls, ["http://localhost:5173/"]);

    const webUrls = result.urls.filter((u) => u.kind === "web").map((u) => u.url);
    assert.include(webUrls, "https://effect.website/docs");
    assert.include(webUrls, "https://github.com/AvenYQ/Evie");

    assert.strictEqual(result.attachments.length, 1);
    assert.strictEqual(result.attachments[0]?.name, "spec.pdf");
  });
});

describe("EvieAssist low reasoning + quote-verified todos + recap parser", () => {
  it("clamps auxiliary model selection to lowest supported reasoning option", () => {
    const clamped = applyLowAssistReasoning({
      selection: { instanceId: "antigravity" as never, model: "gemini-4-neon" },
      purpose: "translate",
      providers: [
        {
          instanceId: "antigravity" as never,
          models: [
            {
              slug: "gemini-4-neon",
              capabilities: {
                optionDescriptors: [
                  {
                    id: "thought_level",
                    label: "Thought level",
                    type: "select",
                    role: "reasoning",
                    options: [
                      { id: "low", label: "Low" },
                      { id: "high", label: "High" },
                      { id: "xhigh", label: "XHigh" },
                    ],
                  },
                ],
              },
            },
          ],
        } as never,
      ],
    });

    assert.deepStrictEqual(clamped.options, [{ id: "thought_level", value: "low" }]);
  });

  it("drops extracted todos whose quote does not appear in a real user message", () => {
    const parsed = parseEvieTodoExtractResponse({
      raw: JSON.stringify({
        todos: [
          {
            title: "补齐发布说明",
            note: "发版前完成",
            quote: "明天我把发布说明补齐再推 tag",
            sourceMessageId: "u-1",
          },
          {
            title: "捏造的待办",
            note: "模型自己编的",
            quote: "我下周重写整个数据库",
            sourceMessageId: "u-1",
          },
        ],
      }),
      userMessages: [{ id: "u-1", text: "今天先这样，明天我把发布说明补齐再推 tag。" }],
      threadId: ThreadId.make("thread-1"),
    });

    assert.strictEqual(parsed.todos.length, 1);
    assert.strictEqual(parsed.todos[0]?.title, "补齐发布说明");
    assert.strictEqual(parsed.todos[0]?.sourceMessageId, "u-1");
    assert.strictEqual(parsed.rejectedUnverifiedCount, 1);
  });

  it("parses thread recap JSON cleanly", () => {
    const recap = parseEvieThreadRecapResponse(
      JSON.stringify({
        summary: "已完成 Phase 0 治理门禁，正在推进 Phase 1。",
        bullets: ["补齐 orchestration-v2 漂移检查", "新增 9 条单测全绿"],
      }),
    );
    assert.strictEqual(recap.summary, "已完成 Phase 0 治理门禁，正在推进 Phase 1。");
    assert.strictEqual(recap.bullets.length, 2);
  });
});
