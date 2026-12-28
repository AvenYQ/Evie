import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { TaskAgentId, type BotRoomMemberView } from "@t3tools/tasks-contracts/v1";
import { describe, expect, it } from "vite-plus/test";

import {
  appendMentionToDraft,
  buildHumanReplyPayload,
  extractHandoffMentions,
  findActiveAtTrigger,
  formatRelativeRoomTime,
  insertMentionAtTrigger,
  parseHumanReplyEnvelope,
  selectRoomStageMembers,
} from "./botRoomUtils.ts";

const MEMBERS: ReadonlyArray<BotRoomMemberView> = [
  {
    botId: TaskAgentId.make("penguin"),
    name: TrimmedNonEmptyString.make("材料把关·小企鹅"),
    slug: TrimmedNonEmptyString.make("penguin"),
    role: "lead",
    enabled: true,
    joinedAt: "2026-12-26T00:00:00.000Z",
  },
  {
    botId: TaskAgentId.make("panda"),
    name: TrimmedNonEmptyString.make("材料主笔·小熊猫"),
    slug: TrimmedNonEmptyString.make("panda"),
    role: "member",
    enabled: true,
    joinedAt: "2026-12-26T00:00:00.000Z",
  },
];

describe("botRoomUtils", () => {
  it("detects active @ and full-width ＠ mention triggers while ignoring emails", () => {
    expect(findActiveAtTrigger("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(findActiveAtTrigger("帮我看下 @小企鹅", 9)).toEqual({
      start: 5,
      end: 9,
      query: "小企鹅",
    });
    expect(findActiveAtTrigger("麻烦＠panda", 8)).toEqual({ start: 2, end: 8, query: "panda" });
    expect(findActiveAtTrigger("mail me@evie.dev", 16)).toBeNull();
    expect(findActiveAtTrigger("@小企鹅 已经结束", 9)).toBeNull();
  });

  it("inserts mentions cleanly at trigger range and deduplicates appendMentionToDraft", () => {
    const trigger = findActiveAtTrigger("请 @小", 4)!;
    const inserted = insertMentionAtTrigger("请 @小 看看", trigger, "材料把关·小企鹅");
    expect(inserted.nextValue).toBe("请 @材料把关·小企鹅  看看");
    expect(inserted.nextCursor).toBe("请 @材料把关·小企鹅 ".length);

    const once = appendMentionToDraft("", "材料主笔·小熊猫");
    expect(once).toBe("@材料主笔·小熊猫 ");
    expect(appendMentionToDraft(once, "材料主笔·小熊猫")).toBe("@材料主笔·小熊猫 ");
  });

  it("extracts teammate handoffs including unique short nicknames while excluding self and ambiguous suffixes", () => {
    const handoffs = extractHandoffMentions(
      "我先起草完毕，请 @材料把关·小企鹅 帮忙审一下，顺便 @panda 自己忽略。",
      MEMBERS,
      TaskAgentId.make("panda"),
    );
    expect(handoffs.map((m) => m.botId)).toEqual(["penguin"]);

    const shortHandoffs = extractHandoffMentions(
      "请 @小企鹅 看下，＠小熊猫 不用管自己。",
      MEMBERS,
      TaskAgentId.make("panda"),
    );
    expect(shortHandoffs.map((m) => m.botId)).toEqual(["penguin"]);

    const ambiguousMembers: ReadonlyArray<BotRoomMemberView> = [
      {
        ...MEMBERS[0]!,
        botId: TaskAgentId.make("a"),
        name: TrimmedNonEmptyString.make("前端·小猫"),
        slug: TrimmedNonEmptyString.make("a"),
      },
      {
        ...MEMBERS[1]!,
        botId: TaskAgentId.make("b"),
        name: TrimmedNonEmptyString.make("后端·小猫"),
        slug: TrimmedNonEmptyString.make("b"),
      },
    ];
    expect(extractHandoffMentions("@小猫 看下", ambiguousMembers, null)).toEqual([]);

    const payload = buildHumanReplyPayload(
      "能展开讲下第二点风险吗？",
      {
        messageId: "m-1",
        botId: TaskAgentId.make("penguin"),
        authorName: "材料把关·小企鹅",
        snippet: "这里有两个明显的边界风险",
      },
      true,
    );
    const parsed = parseHumanReplyEnvelope(payload);
    expect(parsed.replyAuthor).toBe("材料把关·小企鹅");
    expect(parsed.replySnippet).toBe("这里有两个明显的边界风险");
    expect(parsed.body).toBe("能展开讲下第二点风险吗？");

    const attachmentOnlyPayload = buildHumanReplyPayload(
      "",
      {
        messageId: "m-2",
        botId: TaskAgentId.make("penguin"),
        authorName: "材料把关·小企鹅",
        snippet: "请对照 @材料主笔·小熊猫 的表格",
      },
      true,
    );
    const parsedEmptyBody = parseHumanReplyEnvelope(attachmentOnlyPayload.trim());
    expect(parsedEmptyBody.replyAuthor).toBe("材料把关·小企鹅");
    expect(parsedEmptyBody.replySnippet).toBe("请对照 @材料主笔·小熊猫 的表格");
    expect(parsedEmptyBody.body).toBe("");
  });

  it("formats relative room timestamps cleanly", () => {
    const now = Date.parse("2026-12-26T12:00:00.000Z");
    expect(formatRelativeRoomTime("2026-12-26T11:59:40.000Z", true, now)).toBe("刚刚");
    expect(formatRelativeRoomTime("2026-12-26T11:55:00.000Z", true, now)).toBe("5分钟前");
    expect(formatRelativeRoomTime("2026-12-26T10:00:00.000Z", false, now)).toBe("2h");
  });

  it("caps floating group stage avatars at 3 and dynamically spotlights active speakers", () => {
    const fiveMembers: ReadonlyArray<BotRoomMemberView> = [
      ...MEMBERS,
      {
        ...MEMBERS[1]!,
        botId: TaskAgentId.make("whale"),
        name: TrimmedNonEmptyString.make("项目经理·小鲸鱼"),
        slug: TrimmedNonEmptyString.make("whale"),
      },
      {
        ...MEMBERS[1]!,
        botId: TaskAgentId.make("fox"),
        name: TrimmedNonEmptyString.make("超级人力·小狐狸"),
        slug: TrimmedNonEmptyString.make("fox"),
      },
      {
        ...MEMBERS[1]!,
        botId: TaskAgentId.make("owl"),
        name: TrimmedNonEmptyString.make("鹰眼挑刺·猫头鹰"),
        slug: TrimmedNonEmptyString.make("owl"),
      },
    ];

    const idle = selectRoomStageMembers(fiveMembers, {
      leadBotId: TaskAgentId.make("whale"),
    });
    expect(idle.hero?.botId).toBe("whale");
    expect(idle.visibleMembers).toHaveLength(3);
    expect(idle.overflowCount).toBe(2);
    expect(idle.leftFlanker?.botId).toBe("penguin");
    expect(idle.rightFlanker?.botId).toBe("panda");

    const live = selectRoomStageMembers(fiveMembers, {
      leadBotId: TaskAgentId.make("whale"),
      thinkingBotIds: [TaskAgentId.make("owl")],
      runningWorkBotIds: [TaskAgentId.make("fox")],
    });
    expect(live.hero?.botId).toBe("owl");
    expect(live.leftFlanker?.botId).toBe("fox");
    expect(live.rightFlanker?.botId).toBe("whale");
    expect(live.overflowCount).toBe(2);
    expect(live.activeBotIds.has("owl")).toBe(true);
    expect(live.activeBotIds.has("fox")).toBe(true);

    const duo = selectRoomStageMembers(MEMBERS, { leadBotId: TaskAgentId.make("penguin") });
    expect(duo.hero?.botId).toBe("penguin");
    expect(duo.leftFlanker).toBeNull();
    expect(duo.rightFlanker?.botId).toBe("panda");
    expect(duo.overflowCount).toBe(0);
  });
});
