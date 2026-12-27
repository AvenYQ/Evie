import { describe, expect, it } from "vite-plus/test";

import { parseEvieRoutineToolEntry } from "../../../../apps/web/src/weft/EvieRoutineToolCard.tsx";
import type { TimelineWorkEntry } from "../../../../apps/web/src/components/chat/timelineRowContext.ts";
import {
  buildConversationalCharterInstructions,
  composeThreePartCharter,
  DEFAULT_BOT_CHARTER_PARTS,
  parseThreePartCharter,
} from "./botBlueprints.ts";
import {
  botRoomOrderKey,
  EMPTY_BOT_ORGANIZATION,
  mergePinnedStageEntries,
  mergeSidebarBotAndRoomEntries,
  partitionRooms,
  reorderBotInGroup,
  reorderOrderedKeys,
  reorderPinnedBots,
  reorderSidebarBotsAndRooms,
  togglePinBot,
} from "./botOrganization.ts";
import { parseDeliveryReceipt } from "./honestReceipt.ts";
import { resolveReorderTargetIndex, shiftedSlotIndexFor } from "./useBotLongPressReorder.ts";

describe("Evie Bot Upgrades (Reorder, Room Pinning, Routines, Receipts, Charter)", () => {
  it("reorders pinned bots/rooms, groups, and room lists cleanly", () => {
    const kBot1 = "env-1\tbot-1";
    const kBot2 = "env-1\tbot-2";
    const kRoom1 = botRoomOrderKey("env-1", "room-1");

    let state = EMPTY_BOT_ORGANIZATION;
    state = togglePinBot(state, kBot1);
    state = togglePinBot(state, kRoom1);
    state = togglePinBot(state, kBot2);
    expect(state.pinnedKeys).toEqual([kBot1, kRoom1, kBot2]);

    const reorderedPinned = reorderPinnedBots(state, kRoom1, kBot1);
    expect(reorderedPinned.pinnedKeys).toEqual([kRoom1, kBot1, kBot2]);

    const rooms = [
      { id: "room-1", env: "env-1" },
      { id: "room-2", env: "env-1" },
    ];
    const part = partitionRooms(rooms, (r) => botRoomOrderKey(r.env, r.id), reorderedPinned);
    expect(part.pinned.map((r) => r.id)).toEqual(["room-1"]);
    expect(part.unpinned.map((r) => r.id)).toEqual(["room-2"]);

    const merged = mergePinnedStageEntries(
      [
        { id: "bot-1", key: kBot1 },
        { id: "bot-2", key: kBot2 },
      ],
      part.pinned,
      (b) => b.key,
      (r) => botRoomOrderKey(r.env, r.id),
      reorderedPinned,
    );
    expect(merged.map((entry) => `${entry.kind}:${entry.key}`)).toEqual([
      `room:${kRoom1}`,
      `bot:${kBot1}`,
      `bot:${kBot2}`,
    ]);

    const withGroup = {
      ...reorderedPinned,
      groups: [{ id: "g1", name: "Core", collapsed: false, botKeys: [kBot1, kBot2] }],
    };
    const reorderedGroup = reorderBotInGroup(withGroup, "g1", kBot2, kBot1);
    expect(reorderedGroup.groups[0]?.botKeys).toEqual([kBot2, kBot1]);

    expect(reorderOrderedKeys([], ["r1", "r2", "r3"], "r3", "r1")).toEqual(["r3", "r1", "r2"]);

    // Unified Bots + Rooms drag ordering works even with a single room and preserves other machines' order.
    const kMiniRoom = botRoomOrderKey("env-mini", "room-doc");
    const kMiniBot1 = "env-mini:bot-1";
    const kMiniBot2 = "env-mini:bot-2";
    const kMiniBot3 = "env-mini:bot-3";
    const kMbpBot = "env-mbp:bot-chief";
    const miniRooms = [{ id: "room-doc", env: "env-mini" }];
    const miniBots = [
      { id: "bot-1", key: kMiniBot1 },
      { id: "bot-2", key: kMiniBot2 },
      { id: "bot-3", key: kMiniBot3 },
    ];
    const initialOrder = [kMbpBot, kMiniBot1, kMiniBot2, kMiniBot3];
    const beforeDrag = mergeSidebarBotAndRoomEntries(
      miniRooms,
      miniBots,
      (r) => botRoomOrderKey(r.env, r.id),
      (b) => b.key,
      initialOrder,
    );
    expect(beforeDrag.map((e) => e.key)).toEqual([kMiniRoom, kMiniBot1, kMiniBot2, kMiniBot3]);

    const afterRoomMovedDown = reorderSidebarBotsAndRooms({
      order: initialOrder,
      currentOrderedKeys: beforeDrag.map((e) => e.key),
      activeKey: kMiniRoom,
      overKey: kMiniBot2,
    });
    expect(afterRoomMovedDown).toEqual([kMbpBot, kMiniBot1, kMiniBot2, kMiniRoom, kMiniBot3]);
    expect(
      mergeSidebarBotAndRoomEntries(
        miniRooms,
        miniBots,
        (r) => botRoomOrderKey(r.env, r.id),
        (b) => b.key,
        afterRoomMovedDown,
      ).map((e) => e.key),
    ).toEqual([kMiniBot1, kMiniBot2, kMiniRoom, kMiniBot3]);

    // Newly created unranked room appears cleanly at top without disturbing existing interleaved items.
    const kMiniRoomNew = botRoomOrderKey("env-mini", "room-new");
    expect(
      mergeSidebarBotAndRoomEntries(
        [...miniRooms, { id: "room-new", env: "env-mini" }],
        miniBots,
        (r) => botRoomOrderKey(r.env, r.id),
        (b) => b.key,
        afterRoomMovedDown,
      ).map((e) => e.key),
    ).toEqual([kMiniRoomNew, kMiniBot1, kMiniBot2, kMiniRoom, kMiniBot3]);
  });

  it("computes smooth target indices and sibling displacement for long-press reorder", () => {
    const rects = [
      { key: "a", left: 0, top: 0, width: 200, height: 34, cx: 100, cy: 17 },
      { key: "b", left: 0, top: 36, width: 200, height: 34, cx: 100, cy: 53 },
      { key: "c", left: 0, top: 72, width: 200, height: 34, cx: 100, cy: 89 },
    ];
    expect(
      resolveReorderTargetIndex({
        rects,
        originIndex: 0,
        currentTargetIndex: 0,
        pointerCenterX: 100,
        pointerCenterY: 85,
        axis: "y",
      }),
    ).toBe(2);

    expect(shiftedSlotIndexFor(0, 0, 2)).toBe(2);
    expect(shiftedSlotIndexFor(1, 0, 2)).toBe(0);
    expect(shiftedSlotIndexFor(2, 0, 2)).toBe(1);
    expect(shiftedSlotIndexFor(1, 2, 0)).toBe(2);
  });

  it("parses completed schedule_task tool calls for inline Routine cards", () => {
    const makeEntry = (overrides: Partial<TimelineWorkEntry>): TimelineWorkEntry =>
      ({
        id: "work-1",
        createdAt: "2026-12-27T05:00:00Z",
        label: "Scheduled 1 task",
        tone: "tool",
        toolLifecycleStatus: "completed",
        structuredPayload: {
          type: "dynamic_tool",
          toolName: "t3-code:schedule_task",
          input: {
            title: "每周一竞品简报",
            prompt: "汇总竞品更新并给出来源链接",
            schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
          },
          output: JSON.stringify({
            scheduledTaskId: "sched-123",
            title: "每周一竞品简报",
            enabled: true,
            nextRunAt: "2026-12-28T01:00:00Z",
          }),
        },
        ...overrides,
      }) as unknown as TimelineWorkEntry;

    const created = parseEvieRoutineToolEntry(makeEntry({}));
    expect(created).not.toBeNull();
    expect(created?.action).toBe("created");
    expect(created?.scheduledTaskId).toBe("sched-123");
    expect(created?.title).toBe("每周一竞品简报");
    expect(created?.schedule?.type).toBe("fixed_time");

    // Failed or in-progress calls fall back to standard work log rows
    expect(parseEvieRoutineToolEntry(makeEntry({ toolLifecycleStatus: "failed" }))).toBeNull();
    expect(parseEvieRoutineToolEntry(makeEntry({ toolLifecycleStatus: "inProgress" }))).toBeNull();
  });

  it("parses Show-You-the-Tape delivery receipts with artifacts, verified checks, caveats, and skips", () => {
    const report = [
      "### 1. 交付产物",
      "- 交互稿：[annual-plan-3page-demo.html](/Users/demo/annual-plan-3page-demo.html)",
      "- 原图：`assets/v9.png`",
      "- 参考链接：[官网](https://example.com/report.html)",
      "",
      "### 2. 已验证项",
      "- `check_demo_copy.py` 实跑通过，0 禁用词",
      "",
      "### 3. 未核实 / 假设项",
      "- P18 左下角 ICD 框在 Windows 125% 缩放下尚未实测",
      "",
      "### 4. 跳过项及原因",
      "- 跳过推送远端：等待老大确认视觉定调后再发版",
    ].join("\n");

    const receipt = parseDeliveryReceipt(report);
    expect(receipt.hasTape).toBe(true);
    expect(receipt.artifacts.map((a) => `${a.kind}:${a.label}`)).toEqual([
      "html:annual-plan-3page-demo.html",
      "image:v9.png",
      "code:check_demo_copy.py",
    ]);
    expect(receipt.verifiedItems).toHaveLength(1);
    expect(receipt.unverifiedItems[0]).toContain("Windows 125%");
    expect(receipt.skippedItems[0]).toContain("跳过推送远端");
  });

  it("composes and round-trips 3-Part Bot Charters and builds conversational interview instructions", () => {
    const composed = composeThreePartCharter({
      ...DEFAULT_BOT_CHARTER_PARTS,
      mission: "负责汽车开关年度规划的视觉打样与质量终审。",
    });
    const parsed = parseThreePartCharter(composed);
    expect(parsed.mission).toBe("负责汽车开关年度规划的视觉打样与质量终审。");
    expect(parsed.autonomousZone).toBe(DEFAULT_BOT_CHARTER_PARTS.autonomousZone);
    expect(parsed.deliverableStandards).toBe(DEFAULT_BOT_CHARTER_PARTS.deliverableStandards);
    expect(parsed.stopBoundaries).toBe(DEFAULT_BOT_CHARTER_PARTS.stopBoundaries);

    const interview = buildConversationalCharterInstructions(
      "每周一盯竞品更新并输出对比简报",
      "竞品哨兵",
    );
    expect(interview).toContain("竞品哨兵");
    expect(interview).toContain("bot_update");
    expect(interview).toContain("自主可逆区");
  });
});
