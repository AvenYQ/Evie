import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import {
  BOT_MENTION_CONTEXT_KIND,
  composerRecipientMention,
  findComposerRecipient,
  findComposerRecipientChip,
  hasNonContextRecipientText,
  matchComposerRecipients,
  parseComposerRecipientMessage,
  prepareInlineComposerRecipientMentions,
  withoutComposerRecipientChats,
} from "./composerRecipients.logic";

const release = { name: "Release helper" };
const releaseNotes = { name: "Release" };
const inbox = { name: "Inbox manager" };
const research = { name: "Research assistant" };

describe("matchComposerRecipients", () => {
  it("ranks a name start over a word start over text inside the name", () => {
    const helper = { name: "Helper" };
    const shell = { name: "Shell" };
    expect(matchComposerRecipients([shell, release, helper], "hel")).toEqual([
      helper,
      release,
      shell,
    ]);
  });

  it("matches without case and keeps the given order on ties", () => {
    expect(matchComposerRecipients([research, release, inbox], "RE")).toEqual([research, release]);
  });

  it("offers every recipient for a bare @, up to the menu's cap", () => {
    const many = Array.from({ length: 10 }, (_, index) => ({ name: `Bot ${index}` }));
    expect(matchComposerRecipients(many, "")).toEqual(many.slice(0, 8));
  });

  it("offers nobody the query does not name", () => {
    expect(matchComposerRecipients([release, inbox], "zzz")).toEqual([]);
  });
});

describe("parseComposerRecipientMessage (1A leading vs mid-sentence routing)", () => {
  it("sends the text after a leading @name to that recipient", () => {
    expect(
      parseComposerRecipientMessage("@Release helper prepare version 2.1", [inbox, release]),
    ).toEqual({ recipient: release, text: "prepare version 2.1" });
  });

  it("reads the longest name, so a shorter name that starts it does not win", () => {
    expect(
      parseComposerRecipientMessage("@release helper ship it", [releaseNotes, release]),
    ).toEqual({ recipient: release, text: "ship it" });
    expect(parseComposerRecipientMessage("@Release ship it", [releaseNotes, release])).toEqual({
      recipient: releaseNotes,
      text: "ship it",
    });
  });

  it("reads the quoted mention the menu writes when placed at the start of the message", () => {
    const quoted = { name: 'Say "hi"' };
    for (const recipient of [release, inbox, releaseNotes, quoted]) {
      expect(
        parseComposerRecipientMessage(`${composerRecipientMention(recipient.name)}go`, [
          release,
          inbox,
          releaseNotes,
          quoted,
        ]),
      ).toEqual({ recipient, text: "go" });
    }
    expect(composerRecipientMention("Release helper")).toBe('@"Release helper" ');
    expect(composerRecipientMention("Nova")).toBe("@Nova ");
  });

  it("treats a leading @Bot after inline attachment or preview-annotation chips as leading and preserves the chips", () => {
    const owl = {
      id: "feature:evie.tasks.web:bot:owl",
      agentId: "bot:owl",
      name: "鹰眼挑刺·猫头鹰",
    };
    const annotationChip = "[Slide 3](t3-context://v1/preview-annotation/preview-annotation_ann-1)";
    const imageChip = "![slide-3.png](t3-context://v1/image/image_img-1)";
    expect(
      parseComposerRecipientMessage(
        `${annotationChip} ${imageChip} ${composerRecipientMention(owl.id)}帮我审一下这版 PPT 排版`,
        [owl],
      ),
    ).toEqual({
      recipient: owl,
      text: `${annotationChip} ${imageChip} 帮我审一下这版 PPT 排版`,
    });
    expect(hasNonContextRecipientText(`${annotationChip} ${imageChip}`)).toBe(false);
    expect(hasNonContextRecipientText(`${annotationChip} 审一下`)).toBe(true);
  });

  it("keeps the message's own lines and ignores space before the mention", () => {
    expect(parseComposerRecipientMessage("  @Inbox manager\nfirst\nsecond ", [inbox])).toEqual({
      recipient: inbox,
      text: "first\nsecond",
    });
  });

  it("returns an empty message for a mention alone, so the send can check for attachments or ask for text", () => {
    expect(parseComposerRecipientMessage("@Inbox manager", [inbox])).toEqual({
      recipient: inbox,
      text: "",
    });
  });

  it("does NOT intercept mid-sentence @Bot mentions (typed or menu-picked chip) so main chat orchestrates them", () => {
    const cerbero = { name: "Cérbero" };
    const nova = { id: "feature:tasks:bot:nova", agentId: "bot:nova", name: "Nova" };
    const owl = {
      id: "feature:evie.tasks.web:bot:owl",
      agentId: "bot:owl",
      name: "鹰眼挑刺·猫头鹰",
    };
    expect(
      parseComposerRecipientMessage("oi @Cérbero, o que está fazendo?", [inbox, cerbero]),
    ).toBeNull();
    expect(
      parseComposerRecipientMessage(
        `please check this, ${composerRecipientMention(nova.id)}and reply`,
        [nova],
      ),
    ).toBeNull();
    expect(
      parseComposerRecipientMessage(
        `把第 3-5 页改完后，叫 ${composerRecipientMention(owl.id)}复审一轮`,
        [owl],
      ),
    ).toBeNull();
    expect(parseComposerRecipientMessage("See the comment from @Inbox manager", [inbox])).toBe(
      null,
    );
    expect(parseComposerRecipientMessage('thanks (@"Release helper")', [release])).toBeNull();
  });

  it("reads a mention followed by punctuation, dropping it when the mention opens the message", () => {
    const cerbero = { name: "Cérbero" };
    for (const prompt of [
      "@Cérbero , o que esta fazendo agora?",
      "@Cérbero, o que esta fazendo agora?",
      "@cérbero: o que esta fazendo agora?",
      "@Ce\u0301rbero, o que esta fazendo agora?",
    ]) {
      expect(parseComposerRecipientMessage(prompt, [cerbero])).toEqual({
        recipient: cerbero,
        text: "o que esta fazendo agora?",
      });
    }
    expect(parseComposerRecipientMessage("is it done @Cérbero?", [cerbero])).toBeNull();
  });

  it("dispatches to the opening @Bot and rewrites any mid-body menu chips to readable @Name", () => {
    const nova = { id: "feature:tasks:bot:nova", agentId: "bot:nova", name: "Nova" };
    expect(parseComposerRecipientMessage("@Inbox manager tell @Inbox manager hi", [inbox])).toEqual(
      { recipient: inbox, text: "tell @Inbox manager hi" },
    );
    expect(
      parseComposerRecipientMessage("@Inbox manager ask @Research assistant", [
        inbox,
        research,
        release,
      ]),
    ).toEqual({ recipient: inbox, text: "ask @Research assistant" });
    expect(
      parseComposerRecipientMessage(`@Inbox manager ask ${composerRecipientMention(nova.id)}hi`, [
        inbox,
        nova,
      ]),
    ).toEqual({ recipient: inbox, text: "ask @Nova hi" });
  });

  it("dispatches to multiple distinct bots chained at the opening (English & Chinese conjunctions) and strips the leading mentions cleanly", () => {
    const first = { id: "feature:evie.tasks.web:bot:nova-1", name: "Nova" };
    const second = { id: "feature:evie.tasks.web:bot:nova-2", name: "Nova" };
    const cat = { id: "feature:evie.tasks.web:bot:cat", name: "小猫咪" };
    const owl = { id: "feature:evie.tasks.web:bot:owl", name: "猫头鹰" };
    expect(findComposerRecipient([first, second], second.id)).toBe(second);
    expect(findComposerRecipientChip([first, second], second.id)).toBe(second);
    expect(findComposerRecipientChip([first, second], "Nova")).toBeUndefined();
    expect(
      parseComposerRecipientMessage(`${composerRecipientMention(second.id)}check staging`, [
        first,
        second,
      ]),
    ).toEqual({ recipient: second, text: "check staging" });
    expect(
      parseComposerRecipientMessage(
        `${composerRecipientMention(first.id)}and ${composerRecipientMention(second.id)}hi`,
        [first, second],
      ),
    ).toEqual({ recipients: [first, second], text: "hi" });
    expect(
      parseComposerRecipientMessage("@小猫咪 和 @猫头鹰 帮我看下这版汇报开头", [cat, owl]),
    ).toEqual({ recipients: [cat, owl], text: "帮我看下这版汇报开头" });
    expect(composerRecipientMention("team/bot")).toBe('@"team/bot" ');
  });

  it("matches NFD-stored bot names unquoted with punctuation", () => {
    const nfdCerbero = { id: "bot:cerbero", name: "Ce\u0301rbero" };
    expect(parseComposerRecipientMessage("@Cérbero, o que está fazendo?", [nfdCerbero])).toEqual({
      recipient: nfdCerbero,
      text: "o que está fazendo?",
    });
    expect(parseComposerRecipientMessage("oi @Cérbero!", [nfdCerbero])).toBeNull();
  });

  it("leaves other prompts for the open chat", () => {
    expect(parseComposerRecipientMessage("@Inbox managers are busy", [inbox])).toBeNull();
    expect(parseComposerRecipientMessage("@Inbox manager-bot hi", [inbox])).toBeNull();
    expect(parseComposerRecipientMessage("@src/index.ts explain", [inbox])).toBeNull();
    expect(parseComposerRecipientMessage("mail me@Nova.dev", [{ name: "Nova" }])).toBeNull();
    expect(parseComposerRecipientMessage("open @Nova.ts", [{ name: "Nova" }])).toBeNull();
    expect(parseComposerRecipientMessage("@Inbox manager hi", [])).toBeNull();
    expect(parseComposerRecipientMessage('@"Inbox" hi', [inbox])).toBeNull();
  });
});

describe("prepareInlineComposerRecipientMentions (mid-sentence bot_delegate metadata)", () => {
  const owl = {
    id: "feature:evie.tasks.web:bot:0632bce6-7355-4649-ab23-e160b11f9a1c",
    agentId: "bot:0632bce6-7355-4649-ab23-e160b11f9a1c",
    name: "鹰眼挑刺·猫头鹰",
    role: "测试与视觉挑刺专家",
  };
  const octopus = {
    id: "feature:evie.tasks.web:bot:85c0a3ea-38ee-4002-97e8-432acdcbacf0",
    agentId: "bot:85c0a3ea-38ee-4002-97e8-432acdcbacf0",
    name: "八爪码农·小章鱼",
    role: "主力开发工程师",
  };

  it("rewrites mid-sentence @Bot chips and typed mentions into structured bot_delegate context records", () => {
    const raw = `把第 3-5 页改完后，叫 ${composerRecipientMention(owl.id)}复审一轮，再让 @八爪码农·小章鱼 修掉问题`;
    const prepared = prepareInlineComposerRecipientMentions(raw, [owl, octopus]);

    expect(prepared.mentioned).toEqual([owl, octopus]);
    expect(prepared.contextRecords).toHaveLength(2);
    expect(prepared.contextRecords[0]).toMatchObject({
      version: 1,
      kind: BOT_MENTION_CONTEXT_KIND,
      label: "@鹰眼挑刺·猫头鹰",
      payload: {
        agentId: owl.agentId,
        name: owl.name,
        role: owl.role,
        tool: "bot_delegate",
      },
    });
    expect(prepared.prompt).not.toContain("feature:evie.tasks.web:");

    const providerPrompt = projectComposerContextForProvider({
      text: prepared.prompt,
      records: prepared.contextRecords,
    });
    expect(providerPrompt).toContain(`"agentId":"${owl.agentId}"`);
    expect(providerPrompt).toContain(`"role":"${owl.role}"`);
    expect(providerPrompt).toContain('"tool":"bot_delegate"');
  });

  it("leaves @Name inside inline code spans and fenced code blocks untouched", () => {
    const raw = "Explain `@鹰眼挑刺·猫头鹰` in\n```\n@八爪码农·小章鱼\n```";
    const prepared = prepareInlineComposerRecipientMentions(raw, [owl, octopus]);
    expect(prepared.mentioned).toEqual([]);
    expect(prepared.contextRecords).toEqual([]);
    expect(prepared.prompt).toBe(raw);
  });
});

describe("withoutComposerRecipientChats", () => {
  it("leaves out a recipient's own chat on the composer's computer only", () => {
    const botChat = { environmentId: "here", id: "bot-chat:nova" };
    const chat = { environmentId: "here", id: "thread-1" };
    const elsewhere = { environmentId: "linked", id: "bot-chat:nova" };
    expect(
      withoutComposerRecipientChats([botChat, chat, elsewhere], "here", [
        { chatThreadId: "bot-chat:nova" },
        {},
      ]),
    ).toEqual([chat, elsewhere]);
  });
});
