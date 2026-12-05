import "../index.css";
import "../weft/weft.css";

import {
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import {
  BotCollaborationStripView,
  BotConversationOverlayView,
  BotHeaderPill,
  BotMentionNotificationCard,
} from "@t3tools/tasks-web/bots";
import { BotCockpitContent } from "@t3tools/tasks-web/botInspector";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { TooltipProvider } from "../components/ui/tooltip";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { initializeI18n } from "../i18n/initializeI18n";
import { selectThreadPanelOpen, useRightPanelStore } from "../rightPanelStore";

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
      color: "blue",
      accessory: "none",
      avatarEngine,
      avatarIcon,
      avatarColor,
    },
  };
}

describe("Evie GrokBot assistant posture & in-place Bot-to-Bot conversations", () => {
  it("renders serene single-pill Bot header, quiet timeline whispers, in-place dual-Bot overlay, and on-demand 4-tab Cockpit", async () => {
    await page.viewport(1280, 900);
    document.documentElement.classList.add("dark");

    const envId = EnvironmentId.make("env-local");
    const zhang = makeBot(
      "bot:zhang",
      "内阁首辅·张居正",
      "统筹协调与考成督办",
      "thread-zhang",
      "official-hat",
      "#8B6CE8",
      "openbot-fluffy",
    );
    const xu = makeBot(
      "bot:xu",
      "历局·徐光启",
      "AI 工具与软件工程师",
      "thread-xu",
      "jade-seal",
      "#2FA4A9",
      "openbot-glass",
    );
    const tang = makeBot(
      "bot:tang",
      "翰林院·唐寅",
      "文稿润色与汇报撰拟",
      "thread-tang",
      "puppy",
      "#E09F3E",
      "openbot-fluffy",
    );
    const runThread1 = ThreadId.make("thread-run-stage-1");

    const outgoingItems = [
      {
        key: "task:stage-1",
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
    ];

    const onToggleInspector = vi.fn();
    const onOpenThread = vi.fn();
    const onOpenItem = vi.fn();
    const onCloseOverlay = vi.fn();

    const sentNotification = {
      id: TurnItemId.make("notif-sent-1"),
      threadId: zhang.threadId,
      runId: null,
      type: "notification" as const,
      outcome: "completed" as const,
      summary: "Sent to 历局·徐光启",
      detail: "请开始阶段 1 盘点。",
      source: {
        kind: "bot_mention" as const,
        step: "sent" as const,
        agentId: xu.agent.id,
        name: xu.agent.name,
        botThreadId: xu.threadId,
      },
      startedAt: IsoDateTime.make("2026-12-05T11:30:00.000Z"),
      updatedAt: IsoDateTime.make("2026-12-05T11:30:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-05T11:30:00.000Z"),
    } as unknown as Parameters<typeof BotMentionNotificationCard>[0]["notification"];

    const replyNotification = {
      id: TurnItemId.make("notif-reply-1"),
      threadId: zhang.threadId,
      runId: null,
      type: "notification" as const,
      outcome: "completed" as const,
      summary: "翰林院·唐寅 replied",
      detail: "汇报摘要已整理完毕。",
      source: {
        kind: "bot_mention" as const,
        step: "reply" as const,
        agentId: tang.agent.id,
        name: tang.agent.name,
        botThreadId: tang.threadId,
      },
      startedAt: IsoDateTime.make("2026-12-05T11:20:00.000Z"),
      updatedAt: IsoDateTime.make("2026-12-05T11:20:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-05T11:20:00.000Z"),
    } as unknown as Parameters<typeof BotMentionNotificationCard>[0]["notification"];

    try {
      await using screen = await render(
        <TooltipProvider>
          <div
            style={{ width: 1240, minHeight: 860 }}
            className="grid grid-cols-[1fr_410px] gap-4 bg-background p-4 text-foreground"
          >
            {/* Left column: Top = serene Bot main chat; Bottom = in-place dual-Bot overlay (Scheme A) */}
            <div className="flex flex-col gap-4">
              <section className="overflow-hidden rounded-2xl border border-border bg-card">
                <div className="flex h-12 items-center border-b border-border/60 px-3">
                  <WorkspaceBreadcrumb ariaLabel="Thread breadcrumb" className="flex-1">
                    <WorkspaceBreadcrumbItem>
                      <WorkspaceBreadcrumbText>Desktop</WorkspaceBreadcrumbText>
                    </WorkspaceBreadcrumbItem>
                    <WorkspaceBreadcrumbSeparator />
                    <WorkspaceBreadcrumbItem current className="flex-1">
                      <button type="button">内阁首辅·张居正</button>
                      <BotHeaderPill
                        bot={zhang}
                        avatarState="idle"
                        inspectorOpen={false}
                        activeConversation={null}
                        workbenchLabel="Bot 设定与工作台"
                        onToggleInspector={onToggleInspector}
                        onCloseConversation={onCloseOverlay}
                      />
                    </WorkspaceBreadcrumbItem>
                  </WorkspaceBreadcrumb>
                </div>

                {/* Non-empty active chat renders NO second bar */}
                <BotCollaborationStripView
                  items={outgoingItems}
                  isEmptyMainChat={false}
                  onOpenItem={onOpenItem}
                />

                <div className="flex flex-col gap-3 px-5 py-4">
                  <div className="max-w-lg rounded-2xl bg-muted/50 px-3.5 py-2.5 text-xs leading-relaxed text-foreground/90">
                    微臣已将文本审计分阶段派发给徐光启，各阶段交卷后会自动汇报内阁。
                  </div>

                  {/* Quiet GrokBot-style centered 1-line whispers */}
                  <BotMentionNotificationCard
                    environmentId={envId}
                    notification={sentNotification}
                    createdAt="2026-12-05T11:30:00.000Z"
                    timestampFormat="24-hour"
                    onOpenThread={onOpenThread}
                    renderMarkdown={(text) => <span>{text}</span>}
                    botsOverride={[zhang, xu, tang]}
                  />
                  <BotMentionNotificationCard
                    environmentId={envId}
                    notification={replyNotification}
                    createdAt="2026-12-05T11:20:00.000Z"
                    timestampFormat="24-hour"
                    onOpenThread={onOpenThread}
                    renderMarkdown={(text) => <span>{text}</span>}
                    botsOverride={[zhang, xu, tang]}
                  />

                  {/* Receiver Bot empty chat quiet whisper */}
                  <div className="mt-1 border-t border-border/40 pt-3">
                    <BotCollaborationStripView
                      items={incomingItems}
                      isEmptyMainChat
                      onOpenItem={onOpenItem}
                    />
                  </div>
                </div>
              </section>

              {/* Scheme A: In-place Bot-to-Bot Conversation Overlay */}
              <section className="relative flex h-80 flex-col overflow-hidden rounded-2xl border border-border bg-background">
                <div className="flex h-12 shrink-0 items-center justify-center border-b border-border/60 px-3">
                  <BotHeaderPill
                    bot={zhang}
                    avatarState="idle"
                    inspectorOpen={false}
                    activeConversation={{ peerBot: xu, peerName: xu.agent.name }}
                    workbenchLabel="Bot 设定与工作台"
                    onToggleInspector={onToggleInspector}
                    onCloseConversation={onCloseOverlay}
                  />
                </div>
                <div className="relative min-h-0 flex-1">
                  <BotConversationOverlayView onClose={onCloseOverlay}>
                    <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
                      <div className="space-y-1">
                        <div className="text-2xs font-medium text-muted-foreground">
                          内阁首辅·张居正
                        </div>
                        <div className="max-w-lg rounded-2xl bg-muted/55 px-3.5 py-2.5 text-xs leading-relaxed text-foreground/90">
                          请先完成 Evie 文本审计阶段 1 全量盘点，把约束直接转化为可执行测试与 lint
                          门禁。
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="text-2xs font-medium text-muted-foreground">
                          历局·徐光启
                        </div>
                        <div className="max-w-lg rounded-2xl bg-muted/55 px-3.5 py-2.5 text-xs leading-relaxed text-foreground/90">
                          已接令开工，已完成首轮盘点并登记 18 组消融方案，执行完毕后立即回禀内阁。
                        </div>
                      </div>
                    </div>
                  </BotConversationOverlayView>
                </div>
              </section>
            </div>

            {/* Right column (Scheme A + Option 2): Clean 4-tab Bot Cockpit opened on demand */}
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
        { locale: "zh", router: `/${envId}/project-thread` },
      );

      // 1. Top header shows ONLY the clean centered Bot pill (engineering Desktop / breadcrumb hidden by CSS!).
      const headerTrigger = screen.getByTestId("bot-chat-header-workbench-toggle");
      await expect.element(headerTrigger).toBeVisible();
      expect(headerTrigger.element().textContent ?? "").toContain("内阁首辅·张居正");
      expect(screen.container.querySelector('[data-testid="bot-collaboration-strip"]')).toBeNull();
      const desktopBreadcrumb = screen.container.querySelector(
        '[data-slot="workspace-breadcrumb"] > ol > li:first-child',
      );
      expect(desktopBreadcrumb ? getComputedStyle(desktopBreadcrumb).display : "").toBe("none");

      await userEvent.click(headerTrigger);
      expect(onToggleInspector).toHaveBeenCalledOnce();

      // 2. Timeline whispers are quiet, centered, and open conversation on click.
      const whispers = screen.container.querySelectorAll(
        '[data-testid="bot-collaboration-whisper"]',
      );
      expect(whispers).toHaveLength(2);
      expect(whispers[0]?.textContent ?? "").toContain("历局·徐光启");
      expect(whispers[1]?.textContent ?? "").toContain("翰林院·唐寅");

      // 3. Receiver Bot empty-chat whisper opens live task cleanly.
      const emptyBanner = screen.getByTestId("bot-collaboration-empty-banner");
      await expect.element(emptyBanner).toBeVisible();
      expect(emptyBanner.element().textContent ?? "").toContain("内阁首辅·张居正");
      await userEvent.click(screen.getByTestId("bot-collaboration-open-live"));
      expect(onOpenItem).toHaveBeenCalledOnce();

      // 4. Dual-Bot overlay shows [Bot A ⇄ Bot B] pill and centered "关闭聊天" button.
      await expect.element(screen.getByTestId("bot-chat-header-dual-pill")).toBeVisible();
      const closeBtn = screen.getByTestId("bot-conversation-close");
      await expect.element(closeBtn).toBeVisible();

      // 5. On-demand 4-tab Cockpit removes redundant Chats tab & keeps quiet 1-line overview rows.
      expect(screen.container.querySelector('[data-testid="bot-inspector-tab-chats"]')).toBeNull();
      const overviewCollabCard = screen.getByTestId("bot-overview-collaborations-card");
      await expect.element(overviewCollabCard).toBeVisible();
      const overviewRows = screen.container.querySelectorAll(
        '[data-testid="bot-overview-collaboration-row"]',
      );
      expect(overviewRows).toHaveLength(2);
      expect(overviewRows[0]?.textContent ?? "").toContain("历局·徐光启");
      expect(overviewRows[0]?.textContent ?? "").not.toContain("正在对话");
      expect(overviewRows[0]?.textContent ?? "").not.toContain("全量盘点");
      expect(overviewRows[1]?.textContent ?? "").toContain("翰林院·唐寅");

      await userEvent.click(closeBtn);
      expect(onCloseOverlay).toHaveBeenCalledOnce();
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("resolves task_agent_run whispers to the minister Bot name and keeps all 3 top-right controls functional with ThreadDetailsCard closed by default on Bot chats", async () => {
    const envId = EnvironmentId.make("local");
    const runThreadId = ThreadId.make("thread-run-stage2");
    const xuWithRun: Bot = {
      ...makeBot(
        "agent-xu-run",
        "历局·徐光启",
        "数据审计",
        "thread-xu-run",
        "owl",
        "#22d3ee",
        "openbot-glass",
      ),
      latestTaskRun: {
        threadId: runThreadId,
        status: "completed",
        completedAt: "2026-12-06T00:10:00.000Z",
      },
    };
    const taskHandoffNotification = {
      id: TurnItemId.make("notif-task-run-1"),
      threadId: ThreadId.make("thread-zhang"),
      runId: null,
      type: "notification" as const,
      outcome: "completed" as const,
      summary: 'Task "[Evie文本审计-阶段2]18组盲法消融独立重复实验与盲化打包" completed',
      source: {
        kind: "task_agent_run" as const,
        tasks: [
          {
            id: "task-stage-2",
            title: "[Evie文本审计-阶段2]18组盲法消融独立重复实验与盲化打包",
            status: "Needs Review",
          },
        ],
        childThreadId: runThreadId,
      },
      startedAt: IsoDateTime.make("2026-12-06T00:10:00.000Z"),
      updatedAt: IsoDateTime.make("2026-12-06T00:10:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-06T00:10:00.000Z"),
    } as unknown as Parameters<typeof BotMentionNotificationCard>[0]["notification"];

    useRightPanelStore.setState({ threadPanelVisibilityByThreadKey: {} });
    const botThreadRef = { environmentId: envId, threadId: xuWithRun.threadId };

    await using screen = await render(
      <TooltipProvider>
        <div data-chat-workspace-layout="">
          <div data-workspace-titlebar-controls="">Top-right controls</div>
          <div data-chat-column="">
            <div data-chat-header="">
              <BotHeaderPill
                bot={xuWithRun}
                avatarState="idle"
                inspectorOpen={false}
                activeConversation={null}
                workbenchLabel="Bot 设定与工作台"
                onToggleInspector={() => {}}
                onCloseConversation={() => {}}
              />
            </div>
            <aside data-thread-details-panel="inline">MacBook</aside>
            <BotMentionNotificationCard
              environmentId={envId}
              notification={taskHandoffNotification}
              createdAt="2026-12-06T00:10:00.000Z"
              timestampFormat="24-hour"
              onOpenThread={() => {}}
              renderMarkdown={(text) => <span>{text}</span>}
              botsOverride={[xuWithRun]}
            />
          </div>
        </div>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/thread-zhang` },
    );

    const whisper = screen.getByTestId("bot-task-handoff-whisper");
    await expect.element(whisper).toBeVisible();
    expect(whisper.element().textContent ?? "").toContain("历局·徐光启");
    expect(whisper.element().textContent ?? "").not.toContain("18组盲法消融独立重复实验与盲化打包");
    const whisperButton = whisper.element().querySelector("button");
    expect(whisperButton?.getAttribute("data-task-title")).toBe(
      "[Evie文本审计-阶段2]18组盲法消融独立重复实验与盲化打包",
    );

    // Top-right 3 controls & inline details panel are never CSS-hidden on Bot chats.
    const controls = screen.container.querySelector<HTMLElement>(
      "[data-workspace-titlebar-controls]",
    );
    const inlineDetails = screen.container.querySelector<HTMLElement>(
      '[data-thread-details-panel="inline"]',
    );
    expect(controls ? getComputedStyle(controls).display : "").not.toBe("none");
    expect(inlineDetails ? getComputedStyle(inlineDetails).display : "").not.toBe("none");

    // Bot chats default inline ThreadDetailsCard to closed, and clicking the top-right toggle opens & closes it.
    expect(
      selectThreadPanelOpen(
        useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
        botThreadRef,
        "inline",
        false,
      ),
    ).toBe(false);
    useRightPanelStore.getState().toggleThreadPanel(botThreadRef, "inline", false);
    expect(
      selectThreadPanelOpen(
        useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
        botThreadRef,
        "inline",
        false,
      ),
    ).toBe(true);
    useRightPanelStore.getState().toggleThreadPanel(botThreadRef, "inline", false);
    expect(
      selectThreadPanelOpen(
        useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
        botThreadRef,
        "inline",
        false,
      ),
    ).toBe(false);
  });
});
