import "../index.css";
import "../weft/weft.css";

import {
  EnvironmentId,
  IsoDateTime,
  NodeId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot, type BotSubagentRunSummary } from "@t3tools/tasks-contracts/v1";
import {
  BotCollaborationStripView,
  BotConversationOverlay,
  BotConversationOverlayView,
  BotDialogueStream,
  BotHeaderPill,
  BotMentionNotificationCard,
  BotSubagentLiveStripView,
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

describe("Evie GrokBot assistant posture & left-right in-place Bot-to-Bot conversations", () => {
  it("renders serene single-pill Bot header, chronological timeline exchange cards, left-right GrokBot overlay with expandable work steps, and on-demand 4-tab Cockpit", async () => {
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

                {/* Non-empty active chat renders NO pinned top strip */}
                <BotCollaborationStripView
                  currentBot={zhang}
                  items={outgoingItems}
                  isEmptyMainChat={false}
                  onOpenItem={onOpenItem}
                />

                <div className="flex flex-col gap-3 px-5 py-4">
                  <div className="max-w-lg rounded-2xl bg-muted/50 px-3.5 py-2.5 text-xs leading-relaxed text-foreground/90">
                    微臣已将文本审计分阶段派发给徐光启，各阶段交卷后会自动汇报内阁。
                  </div>

                  {/* Unified chronological Bot-to-Bot timeline cards */}
                  <BotMentionNotificationCard
                    environmentId={envId}
                    notification={sentNotification}
                    createdAt="2026-12-05T11:30:00.000Z"
                    timestampFormat="24-hour"
                    onOpenThread={onOpenThread}
                    renderMarkdown={(text) => <span>{text}</span>}
                    botsOverride={[zhang, xu, tang]}
                    hostBotOverride={zhang}
                  />
                  <BotMentionNotificationCard
                    environmentId={envId}
                    notification={replyNotification}
                    createdAt="2026-12-05T11:20:00.000Z"
                    timestampFormat="24-hour"
                    onOpenThread={onOpenThread}
                    renderMarkdown={(text) => <span>{text}</span>}
                    botsOverride={[zhang, xu, tang]}
                    hostBotOverride={zhang}
                  />

                  {/* In-timeline fallback card for an unmatched live incoming task */}
                  <div className="mt-1 border-t border-border/40 pt-3">
                    <BotCollaborationStripView
                      currentBot={xu}
                      items={incomingItems}
                      isEmptyMainChat
                      onOpenItem={onOpenItem}
                    />
                  </div>
                </div>
              </section>

              {/* Left-Right GrokBot-style Bot-to-Bot Conversation Overlay (Option A: Initiator Left, Responder Right) */}
              <section className="relative flex h-96 flex-col overflow-hidden rounded-2xl border border-border bg-background">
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
                    <BotDialogueStream
                      dialogue={{
                        initiator: { bot: zhang, name: zhang.agent.name, accentColor: "#4A86E8" },
                        responder: { bot: xu, name: xu.agent.name, accentColor: "#4E9A74" },
                        messages: [
                          {
                            id: "d-1",
                            role: "initiator",
                            speaker: { bot: zhang, name: zhang.agent.name, accentColor: "#4A86E8" },
                            text: "**Evie 文本审计阶段 1**\n\n请先完成全量盘点，把约束直接转化为可执行测试与 lint 门禁。",
                            timestampMs: new Date(2026, 11, 6, 4, 49).getTime(),
                            streaming: false,
                          },
                          {
                            id: "d-2",
                            role: "responder",
                            speaker: { bot: xu, name: xu.agent.name, accentColor: "#4E9A74" },
                            text: "已接令开工，已完成首轮盘点并登记 18 组消融方案，执行完毕后立即回禀内阁。",
                            timestampMs: new Date(2026, 11, 6, 4, 51).getTime(),
                            streaming: false,
                            activity: {
                              durationMs: 109_000,
                              currentAction: "Updated rules/core.yaml",
                              counts: { commands: 1, files: 1, searches: 1, tools: 0 },
                              steps: [
                                {
                                  id: "step-1",
                                  kind: "search",
                                  label: "Searching files: core.yaml",
                                  status: "completed",
                                },
                                {
                                  id: "step-2",
                                  kind: "command",
                                  label: "vp test run .evie.test",
                                  status: "completed",
                                },
                                {
                                  id: "step-3",
                                  kind: "file",
                                  label: "Updated rules/core.yaml",
                                  status: "completed",
                                },
                              ],
                            },
                          },
                        ],
                        isResponderWorking: false,
                        endedWithoutReply: null,
                        closureStatus: "replied",
                      }}
                    />
                  </BotConversationOverlayView>
                </div>
              </section>
            </div>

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

      // 1. Top header shows ONLY the clean centered Bot pill.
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

      // 2. Chronological timeline exchange cards render both participants and previews.
      const whispers = screen.container.querySelectorAll(
        '[data-testid="bot-collaboration-whisper"]',
      );
      expect(whispers).toHaveLength(2);
      expect(whispers[0]?.textContent ?? "").toContain("历局·徐光启");
      expect(whispers[1]?.textContent ?? "").toContain("翰林院·唐寅");

      // 3. In-timeline fallback card opens live incoming task cleanly.
      const fallbackContainer = screen.getByTestId("bot-collaboration-timeline-fallback");
      await expect.element(fallbackContainer).toBeVisible();
      expect(fallbackContainer.element().textContent ?? "").toContain("内阁首辅·张居正");
      await userEvent.click(
        screen.container.querySelector('[data-testid="bot-collaboration-open-live"] button')!,
      );
      expect(onOpenItem).toHaveBeenCalledOnce();

      // 4. Dual-Bot overlay: Option A left-right bubbles (Initiator LEFT, Responder RIGHT) + expandable "what was done" steps.
      await expect.element(screen.getByTestId("bot-chat-header-dual-pill")).toBeVisible();
      const dialogueBubbles = screen.container.querySelectorAll<HTMLElement>(
        '[data-testid="bot-dialogue-bubble"]',
      );
      expect(dialogueBubbles).toHaveLength(2);
      expect(dialogueBubbles[0]?.getAttribute("data-speaker")).toBe("内阁首辅·张居正");
      expect(dialogueBubbles[0]?.getAttribute("data-side")).toBe("left");
      expect(dialogueBubbles[1]?.getAttribute("data-speaker")).toBe("历局·徐光启");
      expect(dialogueBubbles[1]?.getAttribute("data-side")).toBe("right");

      // Verify actual horizontal separation in DOM layout: responder sits to the right of initiator.
      const leftCard = dialogueBubbles[0]!.querySelector<HTMLElement>(".rounded-2xl")!;
      const rightCard = dialogueBubbles[1]!.querySelector<HTMLElement>(".rounded-2xl")!;
      const leftRect = leftCard.getBoundingClientRect();
      const rightRect = rightCard.getBoundingClientRect();
      expect(rightRect.left).toBeGreaterThan(leftRect.left);
      expect(rightRect.right).toBeGreaterThan(leftRect.right);

      // Expandable work-step disclosure reveals what the responder actually did.
      const activityToggle = screen.getByTestId("bot-dialogue-activity-toggle");
      await expect.element(activityToggle).toBeVisible();
      expect(
        screen.container.querySelector('[data-testid="bot-dialogue-activity-steps"]'),
      ).toBeNull();
      await userEvent.click(activityToggle);
      const activitySteps = screen.getByTestId("bot-dialogue-activity-steps");
      await expect.element(activitySteps).toBeVisible();
      expect(activitySteps.element().textContent ?? "").toContain("vp test run .evie.test");
      expect(activitySteps.element().textContent ?? "").toContain("Updated rules/core.yaml");

      expect(screen.container.querySelectorAll('[data-testid="bot-dialogue-avatar"]')).toHaveLength(
        2,
      );
      expect(
        screen.container.querySelector('[data-testid="bot-dialogue-timestamp"]')?.textContent,
      ).toBe("12月6日周日 04:49");
      const dialogueClosure = screen.getByTestId("bot-dialogue-closure");
      await expect.element(dialogueClosure).toBeVisible();
      expect(dialogueClosure.element().textContent ?? "").toContain("已回复");
      expect(dialogueClosure.element().textContent ?? "").toContain("内阁首辅·张居正");
      const closeBtn = screen.getByTestId("bot-conversation-close");
      await expect.element(closeBtn).toBeVisible();

      // 5. On-demand 4-tab Cockpit keeps quiet 1-line overview rows.
      expect(screen.container.querySelector('[data-testid="bot-inspector-tab-chats"]')).toBeNull();
      const overviewCollabCard = screen.getByTestId("bot-overview-collaborations-card");
      await expect.element(overviewCollabCard).toBeVisible();
      const overviewRows = screen.container.querySelectorAll(
        '[data-testid="bot-overview-collaboration-row"]',
      );
      expect(overviewRows).toHaveLength(2);
      expect(overviewRows[0]?.textContent ?? "").toContain("历局·徐光启");
      expect(overviewRows[1]?.textContent ?? "").toContain("翰林院·唐寅");

      await userEvent.click(closeBtn);
      expect(onCloseOverlay).toHaveBeenCalledOnce();
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("resolves task_agent_run timeline cards to the minister Bot name and hides top-right controls and ThreadDetailsCard on Bot chats", async () => {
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

    await using screen = await render(
      <TooltipProvider>
        <div data-chat-workspace-layout="">
          <div data-workspace-titlebar-controls="">Top-right controls</div>
          <div data-chat-column="">
            <div data-chat-header="">
              <BotHeaderPill
                bot={xuWithRun}
                machineLabel="Mac mini"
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
    const whisperButton = whisper.element().querySelector("button");
    expect(whisperButton?.getAttribute("data-task-title")).toBe(
      "[Evie文本审计-阶段2]18组盲法消融独立重复实验与盲化打包",
    );

    const pillTrigger = screen.getByTestId("bot-chat-header-workbench-toggle");
    await expect.element(pillTrigger).toBeVisible();
    expect(pillTrigger.element().textContent ?? "").not.toContain("Mac mini");
    await userEvent.hover(pillTrigger);
    await expect.element(screen.getByText("Mac mini").first()).toBeVisible();

    const controls = screen.container.querySelector<HTMLElement>(
      "[data-workspace-titlebar-controls]",
    );
    const inlineDetails = screen.container.querySelector<HTMLElement>(
      '[data-thread-details-panel="inline"]',
    );
    expect(controls ? getComputedStyle(controls).display : "").toBe("none");
    expect(inlineDetails ? getComputedStyle(inlineDetails).display : "").toBe("none");
  });

  it("renders multi-peer grouped 'Messaged A and B' task_agent_run sent card and keeps initiator-first dual pill order", async () => {
    const envId = EnvironmentId.make("local");
    const zhang = makeBot(
      "agent-zhang-2",
      "内阁首辅·张居正",
      "统揽政务",
      "thread-zhang-2",
      "round",
      "#4A86E8",
      "openbot-fluffy",
    );
    const xu = makeBot(
      "agent-xu-2",
      "历局·徐光启",
      "研发主官",
      "thread-xu-2",
      "owl",
      "#4E9A74",
      "openbot-glass",
    );
    const lu = makeBot(
      "agent-lu-2",
      "锦衣卫指挥使·陆炳",
      "代码审阅",
      "thread-lu-2",
      "shield",
      "#D97757",
      "openbot-glass",
    );
    const onOpenThread = vi.fn();

    const sentXu = {
      id: TurnItemId.make("notif-sent-xu"),
      threadId: zhang.threadId,
      runId: null,
      type: "notification" as const,
      outcome: "updated" as const,
      summary: "Messaged 历局·徐光启",
      source: {
        kind: "task_agent_run" as const,
        step: "sent" as const,
        agentId: xu.agent.id,
        agentName: xu.agent.name,
        childThreadId: ThreadId.make("run-thread-xu"),
        tasks: [{ id: "task-xu", title: "合流提交", status: "In Progress" }],
      },
      startedAt: IsoDateTime.make("2026-12-06T04:49:00.000Z"),
      updatedAt: IsoDateTime.make("2026-12-06T04:49:00.000Z"),
      completedAt: IsoDateTime.make("2026-12-06T04:49:00.000Z"),
    } as unknown as Parameters<typeof BotMentionNotificationCard>[0]["notification"];

    const sentLu = {
      id: TurnItemId.make("notif-sent-lu"),
      threadId: zhang.threadId,
      runId: null,
      type: "notification" as const,
      outcome: "updated" as const,
      summary: "Messaged 锦衣卫指挥使·陆炳",
      source: {
        kind: "task_agent_run" as const,
        step: "sent" as const,
        agentId: lu.agent.id,
        agentName: lu.agent.name,
        childThreadId: ThreadId.make("run-thread-lu"),
        tasks: [{ id: "task-lu", title: "终审复核", status: "In Progress" }],
      },
      startedAt: IsoDateTime.make("2026-12-06T04:49:01.000Z"),
      updatedAt: IsoDateTime.make("2026-12-06T04:49:01.000Z"),
      completedAt: IsoDateTime.make("2026-12-06T04:49:01.000Z"),
    } as unknown as Parameters<typeof BotMentionNotificationCard>[0]["notification"];

    await using screen = await render(
      <TooltipProvider>
        <div className="flex flex-col gap-4 bg-background p-4 text-foreground">
          <BotHeaderPill
            bot={xu}
            avatarState="idle"
            inspectorOpen={false}
            activeConversation={{
              peerBot: zhang,
              peerName: zhang.agent.name,
              direction: "incoming",
            }}
            workbenchLabel="Bot 设定与工作台"
            onToggleInspector={() => {}}
            onCloseConversation={() => {}}
          />
          <BotMentionNotificationCard
            environmentId={envId}
            notification={sentXu}
            groupedNotifications={[sentXu, sentLu]}
            createdAt="2026-12-06T04:49:00.000Z"
            timestampFormat="24-hour"
            onOpenThread={onOpenThread}
            renderMarkdown={(text) => <span>{text}</span>}
            botsOverride={[zhang, xu, lu]}
          />
        </div>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/project-thread` },
    );

    // Dual-pill keeps initiator (首辅) on the left and responder (徐光启) on the right even when opened from 徐光启.
    const dualPillText =
      screen.getByTestId("bot-chat-header-dual-pill").element().textContent ?? "";
    expect(dualPillText.indexOf("内阁首辅·张居正")).toBeGreaterThanOrEqual(0);
    expect(dualPillText.indexOf("历局·徐光启")).toBeGreaterThan(
      dualPillText.indexOf("内阁首辅·张居正"),
    );

    const whisper = screen.getByTestId("bot-collaboration-whisper");
    await expect.element(whisper).toBeVisible();
    const whisperText = whisper.element().textContent ?? "";
    expect(whisperText).toContain("已发消息给");
    expect(whisperText).toContain("历局·徐光启");
    expect(whisperText).toContain("和");
    expect(whisperText).toContain("锦衣卫指挥使·陆炳");

    const peerButtons = whisper.element().querySelectorAll("button");
    expect(peerButtons).toHaveLength(2);
    await userEvent.click(peerButtons[1]!);
    expect(onOpenThread).toHaveBeenCalledWith("run-thread-lu");
  });

  it("shows closed-loop '已回复' timeline cards when all incoming tasks are done and shows live cards when running", async () => {
    const envId = EnvironmentId.make("local");
    const zhang = makeBot(
      "bot:zhang-closure",
      "内阁首辅·张居正",
      "统筹协调",
      "thread-zhang-closure",
      "official-hat",
      "#8B6CE8",
      "openbot-fluffy",
    );
    const xu = makeBot(
      "bot:xu-closure",
      "历局·徐光启",
      "研发主官",
      "thread-xu-closure",
      "jade-seal",
      "#2FA4A9",
      "openbot-glass",
    );
    const doneItem1 = {
      key: "task:done-1",
      kind: "delegated_task" as const,
      direction: "incoming" as const,
      status: "done" as const,
      peerBot: zhang,
      peerName: zhang.agent.name,
      title: "正式发版",
      sentPreview: "执行发版",
      replyPreview: "已正式发版上线",
      targetThreadId: ThreadId.make("run-done-1"),
      peerChatThreadId: zhang.threadId,
      exchangeCount: 1,
      updatedAt: "2026-12-06T01:33:00.000Z",
    };
    const doneItem2 = {
      ...doneItem1,
      key: "task:done-2",
      targetThreadId: ThreadId.make("run-done-2"),
      updatedAt: "2026-12-06T01:20:00.000Z",
    };
    const liveItem = {
      ...doneItem1,
      key: "task:live-1",
      status: "live" as const,
      targetThreadId: ThreadId.make("run-live-1"),
      updatedAt: "2026-12-06T01:40:00.000Z",
    };
    const failedItem = {
      ...doneItem1,
      key: "task:failed-1",
      status: "failed" as const,
      targetThreadId: ThreadId.make("run-failed-1"),
      updatedAt: "2026-12-06T01:35:00.000Z",
    };

    await using screen = await render(
      <TooltipProvider>
        <div className="flex flex-col gap-3 bg-background p-4 text-foreground">
          <div data-testid="case-all-done">
            <BotCollaborationStripView
              currentBot={xu}
              items={[doneItem1, doneItem2]}
              isEmptyMainChat
              onOpenItem={() => {}}
            />
          </div>
          <div data-testid="case-one-live-plus-done">
            <BotCollaborationStripView
              currentBot={xu}
              items={[liveItem, doneItem1, doneItem2]}
              isEmptyMainChat
              onOpenItem={() => {}}
            />
          </div>
          <div data-testid="case-failed">
            <BotCollaborationStripView
              currentBot={xu}
              items={[failedItem]}
              isEmptyMainChat
              onOpenItem={() => {}}
            />
          </div>
        </div>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/thread-xu` },
    );

    const allDoneText = screen.getByTestId("case-all-done").element().textContent ?? "";
    expect(allDoneText).toContain("已回复");
    expect(allDoneText).toContain("内阁首辅·张居正");
    expect(allDoneText).toContain("历局·徐光启");
    expect(
      screen
        .getByTestId("case-all-done")
        .element()
        .querySelector('[data-exchange-status="replied"]'),
    ).not.toBeNull();

    const livePlusDoneText =
      screen.getByTestId("case-one-live-plus-done").element().textContent ?? "";
    expect(livePlusDoneText).toContain("处理中");
    expect(livePlusDoneText).toContain("内阁首辅·张居正");
    expect(
      screen
        .getByTestId("case-one-live-plus-done")
        .element()
        .querySelector('[data-exchange-status="live"]'),
    ).not.toBeNull();

    const failedText = screen.getByTestId("case-failed").element().textContent ?? "";
    expect(failedText).toContain("已阻塞");
    expect(failedText).toContain("内阁首辅·张居正");
  });

  it("opens unstarted queued or permission-blocked tasks in a clean left-aligned brief overlay without loading any Bot main chat", async () => {
    const envId = EnvironmentId.make("local");
    const pm = makeBot(
      "bot:pm-whale",
      "项目经理·小鲸鱼",
      "项目经理",
      "bot-chat:pm-whale",
      "cloud",
      "#38BDF8",
      "openbot-fluffy",
    );
    const coder = makeBot(
      "bot:coder-octo",
      "八爪码农·小章鱼",
      "主力开发",
      "bot-chat:coder-octo",
      "shield",
      "#8B6CE8",
      "openbot-glass",
    );
    const onOpenItem = vi.fn();

    const unstartedIncomingItem = {
      key: "task:unstarted-1",
      kind: "delegated_task" as const,
      direction: "incoming" as const,
      status: "failed" as const,
      peerBot: pm,
      peerName: pm.agent.name,
      title: "修复侧边栏忙碌动效与协作防串台",
      sentPreview: "请一次性修复 5 项协作可视化缺口。",
      replyPreview: null,
      targetThreadId: null,
      peerChatThreadId: pm.threadId,
      pendingTaskBrief: {
        taskId: "task-unstarted-1",
        title: "修复侧边栏忙碌动效与协作防串台",
        description: "请一次性修复 5 项协作可视化缺口。",
        statusLabel: "To Do",
        blockedReason:
          "This is a bot, and this task's project is not one of its projects. Add the project in the bot's settings.",
        updatedAt: "2026-12-21T02:30:00.000Z",
      },
      exchangeCount: 1,
      updatedAt: "2026-12-21T02:30:00.000Z",
    };

    await using screen = await render(
      <TooltipProvider>
        <div className="flex flex-col gap-4 bg-background p-4 text-foreground">
          <BotCollaborationStripView
            currentBot={coder}
            items={[unstartedIncomingItem]}
            isEmptyMainChat
            onOpenItem={onOpenItem}
          />
          <BotCockpitContent
            environmentId={envId}
            bot={pm}
            bots={[pm, coder]}
            initialCollaborations={[
              {
                ...unstartedIncomingItem,
                direction: "outgoing",
                peerBot: coder,
                peerName: coder.agent.name,
                peerChatThreadId: coder.threadId,
              },
            ]}
          />
          <div className="relative h-72 overflow-hidden rounded-2xl border border-border">
            <BotConversationOverlay
              conversation={{
                environmentId: envId,
                hostThreadId: coder.threadId,
                targetThreadId: null,
                currentBot: coder,
                peerBot: pm,
                peerName: pm.agent.name,
                direction: "incoming",
                pendingTaskBrief: unstartedIncomingItem.pendingTaskBrief,
              }}
              onClose={() => {}}
            />
          </div>
        </div>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/${coder.threadId}` },
    );

    const stripButton = screen.container.querySelector<HTMLButtonElement>(
      '[data-testid="bot-collaboration-open-live"] button',
    )!;
    expect(stripButton.disabled).toBe(false);
    await userEvent.click(stripButton);
    expect(onOpenItem).toHaveBeenCalledOnce();

    const cockpitRow = screen.getByTestId("bot-overview-collaboration-row");
    expect((cockpitRow.element() as HTMLButtonElement).disabled).toBe(false);

    const bubbles = screen.container.querySelectorAll('[data-testid="bot-dialogue-bubble"]');
    expect(bubbles).toHaveLength(1);
    expect(bubbles[0]?.getAttribute("data-speaker")).toBe("项目经理·小鲸鱼");
    expect(bubbles[0]?.getAttribute("data-side")).toBe("left");
    expect(bubbles[0]?.textContent ?? "").toContain("修复侧边栏忙碌动效与协作防串台");
    expect(screen.container.querySelector('[data-testid="bot-dialogue-typing"]')).toBeNull();
    const pendingStatus = screen.getByTestId("bot-dialogue-pending-status");
    await expect.element(pendingStatus).toBeVisible();
    expect(pendingStatus.element().getAttribute("data-pending-blocked")).toBe("true");
    expect(pendingStatus.element().textContent ?? "").toContain("未启动");
  });

  it("surfaces running and historical cross-thread @Bot subagent runs in the Bot timeline footer and Cockpit Overview/Tasks tabs", async () => {
    const envId = EnvironmentId.make("local");
    const whale = makeBot(
      "bot:pm-whale-cross",
      "项目经理·小鲸鱼",
      "项目统筹",
      "bot-chat:pm-whale-cross",
      "cloud",
      "#38BDF8",
      "openbot-fluffy",
    );
    const liveChildId = ThreadId.make("thread:subagent-live");
    const liveOriginId = ThreadId.make("thread:origin-v9");
    const doneChildId = ThreadId.make("thread:subagent-done");
    const doneOriginId = ThreadId.make("thread:origin-deleted");

    const subagentRuns: ReadonlyArray<BotSubagentRunSummary> = [
      {
        childThreadId: liveChildId,
        originThreadId: liveOriginId,
        projectId: ProjectId.make("proj-v9"),
        triggerKind: "user_direct",
        taskId: NodeId.make("node:sub-live"),
        status: "running",
        startedAt: IsoDateTime.make("2026-12-25T06:30:00.000Z"),
        completedAt: null,
        originTitle: "智界V9低压开关竞品调研",
        projectTitle: "EHV 开关调研",
        taskTitle: "项目经理·小鲸鱼: 确认各车型是否需要车主手册复核",
        promptPreview: "你来处理这个事情，确认各车型是否需要车主手册复核",
        resultPreview: null,
      },
      {
        childThreadId: doneChildId,
        originThreadId: doneOriginId,
        projectId: ProjectId.make("proj-v9"),
        triggerKind: "agent_delegate",
        taskId: NodeId.make("node:sub-done"),
        status: "completed",
        startedAt: IsoDateTime.make("2026-12-25T05:00:00.000Z"),
        completedAt: IsoDateTime.make("2026-12-25T05:12:00.000Z"),
        originTitle: null,
        originDeleted: true,
        projectTitle: "EHV 开关调研",
        taskTitle: "整理极氪009手册清单",
        promptPreview: "整理极氪009手册清单",
        resultPreview: "极氪009手册清单已整理完毕。",
      },
    ];

    const onOpenChildThread = vi.fn();
    const onOpenOriginThread = vi.fn();

    await using screen = await render(
      <TooltipProvider>
        <div className="grid grid-cols-[1fr_410px] gap-4 bg-background p-4 text-foreground">
          <div className="flex flex-col gap-3">
            {/* Non-empty main chat shows ONLY active cross-thread subagent card */}
            <BotSubagentLiveStripView
              currentBot={whale}
              runs={subagentRuns}
              isEmptyMainChat={false}
              onOpenChildThread={onOpenChildThread}
              onOpenOriginThread={onOpenOriginThread}
            />
          </div>
          <div className="overflow-hidden rounded-2xl border border-border bg-background">
            <BotCockpitContent
              environmentId={envId}
              bot={whale}
              bots={[whale]}
              initialSubagentRuns={subagentRuns}
            />
          </div>
        </div>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/${whale.threadId}` },
    );

    // 1. Main chat live footer renders ONLY the active cross-thread run with Chinese labels and both actions.
    const liveCards = screen.container.querySelectorAll('[data-testid="bot-subagent-live-card"]');
    expect(liveCards).toHaveLength(1);
    const liveCardText = liveCards[0]?.textContent ?? "";
    expect(liveCardText).toContain("智界V9低压开关竞品调研");
    expect(liveCardText).toContain("确认各车型是否需要车主手册复核");
    expect(liveCardText).toContain("处理中");
    expect(liveCardText).toContain("原对话");

    await userEvent.click(screen.getByTestId("bot-subagent-open-child"));
    expect(onOpenChildThread).toHaveBeenCalledWith(liveChildId);

    await userEvent.click(screen.getByTestId("bot-subagent-open-origin"));
    expect(onOpenOriginThread).toHaveBeenCalledWith(liveOriginId);

    // 2. Cockpit Overview tab shows Cross-thread tasks card with both active & historical runs.
    const overviewCard = screen.getByTestId("bot-overview-subagent-runs-card");
    await expect.element(overviewCard).toBeVisible();
    expect(overviewCard.element().textContent ?? "").toContain("跨对话任务");
    const overviewRows = screen.container.querySelectorAll(
      '[data-testid="bot-overview-subagent-run-row"]',
    );
    expect(overviewRows).toHaveLength(2);
    expect(overviewRows[0]?.textContent ?? "").toContain("确认各车型是否需要车主手册复核");
    expect(overviewRows[0]?.textContent ?? "").toContain("智界V9低压开关竞品调研");
    expect(overviewRows[1]?.textContent ?? "").toContain("整理极氪009手册清单");
    expect(overviewRows[1]?.textContent ?? "").toContain("来自其他对话");
    // Deleted origin hides the jump-to-origin button while live origin keeps it.
    expect(
      screen.container.querySelectorAll('[data-testid="bot-overview-subagent-open-origin"]'),
    ).toHaveLength(1);

    // 3. Tasks tab badge counts the active cross-thread subagent and auto-expands Background runs.
    const tasksTab = screen.getByTestId("bot-inspector-tab-tasks");
    expect(tasksTab.element().textContent ?? "").toContain("1");
    await userEvent.click(tasksTab);

    const runsToggle = screen.getByTestId("bot-tasks-background-runs-toggle");
    await expect.element(runsToggle).toBeVisible();
    expect(runsToggle.element().getAttribute("aria-expanded")).toBe("true");
    const taskSubagentRows = screen.container.querySelectorAll(
      '[data-testid="bot-tasks-subagent-run-row"]',
    );
    expect(taskSubagentRows).toHaveLength(2);
    expect(taskSubagentRows[0]?.textContent ?? "").toContain("确认各车型是否需要车主手册复核");
    expect(taskSubagentRows[1]?.textContent ?? "").toContain("整理极氪009手册清单");
  });

  it("matches legacy subagent-titled incoming peerName to the real Bot and strips raw markdown links in timeline previews", async () => {
    const envId = EnvironmentId.make("local");
    const whale = makeBot(
      "bot-whale-legacy",
      "项目经理·小鲸鱼",
      "项目管理",
      "bot-chat:bot-whale-legacy",
      "whale",
      "#3b82f6",
      "openbot-fluffy",
    );
    const panda = makeBot(
      "bot-panda-legacy",
      "材料主笔·小熊猫",
      "文档撰写",
      "bot-chat:bot-panda-legacy",
      "panda",
      "#52525b",
      "openbot-fluffy",
    );
    const runThreadId = ThreadId.make("thread:run-9ppt");

    const legacyIncomingNotification = {
      id: TurnItemId.make("notif-legacy-subagent-incoming"),
      threadId: panda.threadId,
      runId: null,
      type: "notification" as const,
      outcome: "completed" as const,
      summary: "Task from 项目经理·小鲸鱼: 你来处理这个事情",
      detail:
        "已核实 [core.yaml](file:///Users/yiqian_chen/.evie/tools/material-gate/rules/core.yaml) 的新增禁词",
      source: {
        kind: "task_agent_run" as const,
        step: "reply" as const,
        direction: "incoming" as const,
        agentId: panda.agent.id,
        agentName: panda.agent.name,
        childThreadId: runThreadId,
        peerName: "项目经理·小鲸鱼: 你来处理这个事情，怎么做",
        peerThreadId: ThreadId.make("thread:delegated-task:bot%3Auser-delegate%3Alegacy"),
        tasks: [{ id: "task-9ppt", title: "精修智界整车开关年度规划全套9份PPT", status: "Done" }],
      },
      startedAt: IsoDateTime.make("2026-12-25T06:42:57.795Z"),
      updatedAt: IsoDateTime.make("2026-12-25T06:42:57.795Z"),
      completedAt: IsoDateTime.make("2026-12-25T06:42:57.795Z"),
    } as unknown as Parameters<typeof BotMentionNotificationCard>[0]["notification"];

    await using screen = await render(
      <TooltipProvider>
        <div className="bg-background p-4 text-foreground">
          <BotMentionNotificationCard
            environmentId={envId}
            notification={legacyIncomingNotification}
            createdAt="2026-12-25T06:42:57.795Z"
            timestampFormat="24-hour"
            onOpenThread={vi.fn()}
            renderMarkdown={(text) => <span>{text}</span>}
            botsOverride={[whale, panda]}
            hostBotOverride={panda}
          />
        </div>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/${panda.threadId}` },
    );

    const card = screen.getByTestId("bot-task-handoff-whisper");
    await expect.element(card).toBeVisible();
    const text = card.element().textContent ?? "";
    expect(text).toContain("项目经理·小鲸鱼");
    expect(text).not.toContain("你来处理这个事情");
    expect(text).toContain("已核实 core.yaml 的新增禁词");
    expect(text).not.toContain("file:///");
    // Both participants render real Bot avatars rather than the fallback robot icon.
    expect(screen.container.querySelectorAll("svg.lucide-bot")).toHaveLength(0);
  });
});
