import "../index.css";
import "../weft/weft.css";

import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import { BotCollaborationsHeaderPill, BotCollaborationStripView } from "@t3tools/tasks-web/bots";
import { BotCockpitContent } from "@t3tools/tasks-web/botInspector";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { TooltipProvider } from "../components/ui/tooltip";
import { initializeI18n } from "../i18n/initializeI18n";

initializeI18n();

function makeBot(
  id: string,
  name: string,
  role: string,
  threadId: string,
  avatarIcon: string,
  avatarColor: string,
  avatarEngine: "openbot-fluffy" | "openbot-glass" = "openbot-fluffy",
): Bot {
  const agentId = TaskAgentId.make(id);
  const projectId = ProjectId.make("proj-desktop");
  return {
    agent: {
      id: agentId,
      projectId,
      name,
      enabled: true,
      startStatuses: ["todo"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role,
        instructions: "协助推进核心研发、文本审计与统筹汇报。",
        modelSelection: {
          instanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
        },
        runtimeMode: "full-access",
      },
      createdAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make(threadId),
    projectId,
    allowedProjectIds: [projectId],
    appearance: {
      shape: "capsule",
      color: "purple",
      accessory: "none",
      avatarEngine,
      avatarIcon,
      avatarColor,
    },
    memoryMode: "evie",
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

describe("Evie GrokBot-style Bot-to-Bot conversations UI", () => {
  it("renders receiver Bot live incoming handoff card, sender Bot strip & header popover, and Cockpit Chats tab in Chinese", async () => {
    await page.viewport(1240, 860);
    document.documentElement.classList.add("dark");

    const envId = EnvironmentId.make("local");
    const zhang = makeBot(
      "bot:zhang",
      "内阁首辅·张居正",
      "统筹协调与考成督办",
      "thread-zhang",
      "bull",
      "#5C6BC0",
      "openbot-glass",
    );
    const xu = makeBot(
      "bot:xu",
      "历局·徐光启",
      "AI 工具与软件工程官",
      "thread-xu",
      "cat",
      "#2FA4A9",
      "openbot-glass",
    );
    const tang = makeBot(
      "bot:tang",
      "翰林院·唐寅",
      "文稿润色与汇报撰拟",
      "thread-tang",
      "bunny",
      "#E09F3E",
      "openbot-fluffy",
    );

    const runThread1 = ThreadId.make("thread-run-stage-1");
    const outgoingItems = [
      {
        key: `thread:${runThread1}`,
        kind: "delegated_task" as const,
        direction: "outgoing" as const,
        status: "live" as const,
        peerBot: xu,
        peerName: xu.agent.name,
        title: "[Evie文本审计-阶段1] 全量盘点、可执行约束替换与消融方案预登记",
        sentPreview: "请全量盘点所有提示词和说明文字，将约束替换为可执行测试与 lint 门禁。",
        replyPreview: null,
        targetThreadId: runThread1,
        peerChatThreadId: xu.threadId,
        exchangeCount: 1,
        updatedAt: "2026-12-05T11:30:00.000Z",
      },
      {
        key: `thread:${tang.threadId}`,
        kind: "mention" as const,
        direction: "outgoing" as const,
        status: "done" as const,
        peerBot: tang,
        peerName: tang.agent.name,
        title: "阶段 4 汇报奏折润色",
        sentPreview: "请根据评分卡整理一份简明结论摘要。",
        replyPreview: "已完成汇报摘要并同步至工作区文档。",
        targetThreadId: tang.threadId,
        peerChatThreadId: tang.threadId,
        exchangeCount: 2,
        updatedAt: "2026-12-05T11:20:00.000Z",
      },
    ];

    const incomingItems = [
      {
        ...outgoingItems[0]!,
        direction: "incoming" as const,
        peerBot: zhang,
        peerName: zhang.agent.name,
        peerChatThreadId: zhang.threadId,
      },
      {
        key: "task:stage-2",
        kind: "delegated_task" as const,
        direction: "incoming" as const,
        status: "queued" as const,
        peerBot: zhang,
        peerName: zhang.agent.name,
        title: "[Evie文本审计-阶段2] 18组盲法消融独立重复实验与盲化打包",
        sentPreview: "待阶段 1 验收通过后自动启动。",
        replyPreview: null,
        targetThreadId: zhang.threadId,
        peerChatThreadId: zhang.threadId,
        exchangeCount: 1,
        updatedAt: "2026-12-05T11:29:00.000Z",
      },
    ];

    const onOpenThread = vi.fn();
    const onOpenBotChat = vi.fn();

    try {
      await using screen = await render(
        <TooltipProvider>
          <div
            style={{ width: 1200, minHeight: 820 }}
            className="grid grid-cols-[1fr_410px] gap-4 bg-background p-4 text-foreground"
          >
            {/* Left column: Sender Bot header+strip (top) and Receiver Bot empty-chat live handoff (bottom) */}
            <div className="flex flex-col gap-4">
              <section className="overflow-hidden rounded-2xl border border-border bg-card">
                <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
                  <span className="text-xs font-semibold text-foreground">
                    Desktop / 内阁首辅·张居正
                  </span>
                  <BotCollaborationsHeaderPill
                    items={outgoingItems}
                    peers={[
                      { key: xu.agent.id, peerBot: xu, peerName: xu.agent.name, active: true },
                      {
                        key: tang.agent.id,
                        peerBot: tang,
                        peerName: tang.agent.name,
                        active: false,
                      },
                    ]}
                    activeCount={1}
                    onOpenThread={onOpenThread}
                    onOpenBotChat={onOpenBotChat}
                  />
                </div>
                <BotCollaborationStripView
                  currentBot={zhang}
                  items={outgoingItems}
                  isEmptyMainChat={false}
                  openSideThreadId={null}
                  onOpenThread={onOpenThread}
                  onOpenBotChat={onOpenBotChat}
                />
                <div className="px-4 py-3 text-xs text-muted-foreground">
                  徐光启已接令开工，各阶段交卷后会自动回报内阁。
                </div>
              </section>

              <section className="overflow-hidden rounded-2xl border border-border bg-card">
                <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
                  <span className="text-xs font-semibold text-foreground">
                    Desktop / 历局·徐光启（空会话页不再空空如也）
                  </span>
                </div>
                <BotCollaborationStripView
                  currentBot={xu}
                  items={incomingItems}
                  isEmptyMainChat
                  openSideThreadId={null}
                  onOpenThread={onOpenThread}
                  onOpenBotChat={onOpenBotChat}
                />
                <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                  发送一条消息开始对话。
                </div>
              </section>
            </div>

            {/* Right column: Bot Cockpit with Overview Bot-to-Bot card & dedicated 协作 tab */}
            <div className="overflow-hidden rounded-2xl border border-border bg-background">
              <BotCockpitContent
                environmentId={envId}
                bot={zhang}
                bots={[zhang, xu, tang]}
                initialCollaborations={outgoingItems}
              />
            </div>
          </div>
        </TooltipProvider>,
        { locale: "zh", router: `/${envId}/${zhang.threadId}` },
      );

      // 1. Sender Bot header pill & strip show real peer names and open side-by-side on click.
      const headerPill = screen.getByTestId("bot-collaborations-header-pill");
      await expect.element(headerPill).toBeVisible();
      expect(headerPill.element().textContent ?? "").toContain("与 2 个 Bot 对话中");

      const strip = screen.getByTestId("bot-collaboration-strip");
      await expect.element(strip).toBeVisible();
      expect(strip.element().textContent ?? "").toContain("历局·徐光启");

      // 2. Receiver Bot (徐光启) empty-chat screen shows immediate live incoming handoff card.
      const emptyBanner = screen.getByTestId("bot-collaboration-empty-banner");
      await expect.element(emptyBanner).toBeVisible();
      const emptyBannerText = emptyBanner.element().textContent ?? "";
      expect(emptyBannerText).toContain("来自 内阁首辅·张居正 的任务");
      expect(emptyBannerText).toContain("查看实时进度");
      expect(emptyBannerText).toContain("[Evie文本审计-阶段1]");

      await userEvent.click(screen.getByTestId("bot-collaboration-open-live"));
      expect(onOpenThread).toHaveBeenCalledWith(runThread1);

      // 3. Cockpit Overview shows Bot-to-Bot card and switches cleanly to dedicated 协作 tab.
      await expect.element(screen.getByTestId("bot-overview-collaborations-card")).toBeVisible();
      await userEvent.click(screen.getByTestId("bot-inspector-tab-chats"));
      const collabTab = screen.getByTestId("bot-collaborations-tab");
      await expect.element(collabTab).toBeVisible();
      const collabText = collabTab.element().textContent ?? "";
      expect(collabText).toContain("正在对话 (1)");
      expect(collabText).toContain("协作记录 (1)");
      expect(collabText).toContain("历局·徐光启");
      expect(collabText).toContain("翰林院·唐寅");
      expect(collabText).not.toContain("#bot:bot:");
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });
});
