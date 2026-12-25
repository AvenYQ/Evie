import { describe, expect, it } from "vite-plus/test";
import type { BotMemory } from "@t3tools/tasks-contracts/v1";

import {
  findDuplicateMemoryClusters,
  searchBotMemories,
  selectRelevantBotMemories,
  tokenizeMemoryText,
} from "./BotMemorySearch.ts";

function makeMemory(
  id: string,
  text: string,
  owner: "user" | "bot" = "bot",
  updatedAt = "2026-12-25T10:00:00.000Z",
): BotMemory {
  return {
    id,
    text,
    owner,
    projectId: null,
    source: "chat:test",
    updatedAt,
  };
}

describe("BotMemorySearch", () => {
  it("tokenizes mixed CJK bigrams and Latin terms", () => {
    const tokens = tokenizeMemoryText("Evie 使用 SQLite 持久化部署");
    expect(tokens.has("evie")).toBe(true);
    expect(tokens.has("sqlite")).toBe(true);
    expect(tokens.has("使用")).toBe(true);
    expect(tokens.has("持久")).toBe(true);
    expect(tokens.has("化部")).toBe(true);
  });

  it("finds truncated out-of-context memories by CJK & Latin query", () => {
    const filler = "背景说明一二三四五六七八九十 ".repeat(220);
    const memories: BotMemory[] = [
      makeMemory("recent-1", `${filler} 最新记录一`, "bot", "2026-12-25T12:00:00.000Z"),
      makeMemory("recent-2", `${filler} 最新记录二`, "bot", "2026-12-25T11:59:00.000Z"),
      makeMemory("recent-3", `${filler} 最新记录三`, "bot", "2026-12-25T11:58:00.000Z"),
      makeMemory("recent-4", `${filler} 最新记录四`, "bot", "2026-12-25T11:57:00.000Z"),
      makeMemory("recent-5", `${filler} 最新记录五`, "bot", "2026-12-25T11:56:00.000Z"),
      makeMemory("recent-6", `${filler} 最新记录六`, "bot", "2026-12-25T11:55:00.000Z"),
      makeMemory("recent-7", `${filler} 最新记录七`, "bot", "2026-12-25T11:54:00.000Z"),
      makeMemory("recent-8", `${filler} 最新记录八`, "bot", "2026-12-25T11:53:00.000Z"),
      makeMemory(
        "old-feishu",
        `飞书文档一律通过 lark-cli 只读拉取，绝不写入远端知识库。${"附注说明 ".repeat(500)}`,
        "bot",
        "2026-12-01T08:00:00.000Z",
      ),
    ];

    const outOfContext = searchBotMemories({
      memories,
      query: "飞书 lark-cli",
      onlyOutOfContext: true,
    });
    expect(outOfContext.truncatedCount).toBeGreaterThan(0);
    expect(outOfContext.hits.length).toBe(1);
    expect(outOfContext.hits[0]?.entry.id).toBe("old-feishu");
    expect(outOfContext.hits[0]?.inContext).toBe(false);
  });

  it("keeps user-owned memories and picks query-relevant bot memories in selectRelevantBotMemories", () => {
    const memories: BotMemory[] = [
      makeMemory(
        "user-rule",
        "Always reply in concise Chinese",
        "user",
        "2026-12-01T00:00:00.000Z",
      ),
      makeMemory(
        "bot-deploy",
        "Mac mini signing uses team 8U2RPM5LV6",
        "bot",
        "2026-12-02T00:00:00.000Z",
      ),
      makeMemory("bot-unrelated", "Unrelated note ".repeat(400), "bot", "2026-12-25T00:00:00.000Z"),
    ];

    const selected = selectRelevantBotMemories({
      memories,
      query: "Mac mini signing team",
      maxBotChars: 300,
    });
    expect(selected.map((m) => m.id)).toContain("user-rule");
    expect(selected.map((m) => m.id)).toContain("bot-deploy");
    expect(selected.map((m) => m.id)).not.toContain("bot-unrelated");
  });

  it("detects near-duplicate bot memory clusters without merging user memories into bot entries", () => {
    const memories: BotMemory[] = [
      makeMemory(
        "mem-a",
        "Always run ./weft/verify.sh before handoff and never push unasked to origin.",
        "bot",
        "2026-12-25T10:00:00.000Z",
      ),
      makeMemory(
        "mem-b",
        "Always run ./weft/verify.sh before handoff and never push unasked to origin!",
        "bot",
        "2026-12-24T10:00:00.000Z",
      ),
      makeMemory(
        "mem-c",
        "Feishu wiki documents stay read-only via local MCP or lark-cli.",
        "bot",
        "2026-12-23T10:00:00.000Z",
      ),
    ];

    const audit = findDuplicateMemoryClusters(memories);
    expect(audit.clusters).toHaveLength(1);
    expect(audit.clusters[0]?.keepId).toBe("mem-a");
    expect(audit.clusters[0]?.duplicateIds).toEqual(["mem-b"]);
  });
});
