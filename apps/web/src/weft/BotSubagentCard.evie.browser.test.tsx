import "../index.css";
import "./weft.css";

import {
  EnvironmentId,
  IsoDateTime,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { TaskAgentId, type Bot, type BotMemoryProposal } from "@t3tools/tasks-contracts/v1";
import { BotCockpitContent, invalidateBotMemoryCache } from "@t3tools/tasks-web/botInspector";
import {
  botComposerRecipients,
  resetBotAvatarProximityForTests,
  resetBotsStoreForTests,
  resetBotSubagentProposalsForTests,
  seedTasksWebEnvironmentForTests,
} from "@t3tools/tasks-web/bots";
import type { TasksWebRpcClient } from "@t3tools/tasks-web/rpc";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { ComposerCommandMenu } from "../components/chat/ComposerCommandMenu";
import { TimelineRowCtx, type TimelineRowSharedState } from "../components/chat/timelineRowContext";
import { V2LifecycleRow } from "../components/chat/V2LifecycleRow";
import { TooltipProvider } from "../components/ui/tooltip";
import { composerRecipientItems } from "../composerRecipients/composerRecipients";
import { environmentThreadDetails } from "../state/threads";

const envId = EnvironmentId.make("local");
const parentThreadId = ThreadId.make("thread-ppt-project");
const childThreadId = ThreadId.make("thread-owl-subagent-1");

function makeOwlBot(): Bot {
  const agentId = TaskAgentId.make("bot:0632bce6-7355-4649-ab23-e160b11f9a1c");
  const projectId = ProjectId.make("proj-owl-home");
  return {
    agent: {
      id: agentId,
      projectId,
      name: "鹰眼挑刺·猫头鹰",
      enabled: true,
      startStatuses: ["To Do"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: "测试与视觉挑刺专家",
        instructions: "专挑 PPT 与前端排版瑕疵。",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex-main"),
          model: "gpt-5.4",
        },
      },
      createdAt: IsoDateTime.make("2026-12-21T01:00:00.000Z"),
      updatedAt: IsoDateTime.make("2026-12-21T01:00:00.000Z"),
      archivedAt: null,
    },
    threadId: ThreadId.make("bot-chat:owl"),
    projectId,
    allowedProjectIds: [projectId],
    appearance: {
      shape: "capsule",
      color: "blue",
      accessory: "none",
      avatarEngine: "openbot-glass",
      avatarIcon: "cloud",
      avatarColor: "#3B82F6",
    },
    memoryMode: "evie",
  };
}

function setupBotSubagentTestScope(initialProposals: ReadonlyArray<BotMemoryProposal> = []) {
  resetBotAvatarProximityForTests();
  resetBotsStoreForTests();
  resetBotSubagentProposalsForTests();

  const bots = [makeOwlBot()];
  invalidateBotMemoryCache(envId, bots[0]!.agent.id);
  let proposals = [...initialProposals];
  const acceptProposal = vi.fn(async ({ id }: { readonly id: string }) => {
    proposals = proposals.filter((proposal) => proposal.id !== id);
    return undefined;
  });
  const rejectProposal = vi.fn(async ({ id }: { readonly id: string }) => {
    proposals = proposals.filter((proposal) => proposal.id !== id);
    return undefined;
  });
  const cancelDelegate = vi.fn(async () => ({
    childThreadId,
    originThreadId: parentThreadId,
    taskId: NodeId.make("node-owl-subagent-1"),
    cancelled: true,
  }));

  const client = {
    bots: {
      list: async () => bots,
      privateWorkspaces: async () => [],
      memory: async () => [],
      proposals: async () => proposals,
      acceptProposal,
      rejectProposal,
      cancelDelegate,
    },
    tasks: {
      threadTasks: async () => ({ tasks: [] }),
      search: async () => ({ tasks: [] }),
      subscribe: (_onChange: unknown, onReady?: () => void) => {
        onReady?.();
        return () => undefined;
      },
    },
    agents: {
      searchRuns: async () => ({ runs: [] }),
    },
  } as unknown as TasksWebRpcClient;

  const stack = new DisposableStack();
  stack.use(seedTasksWebEnvironmentForTests(envId, client, "enabled"));
  stack.defer(() => {
    invalidateBotMemoryCache(envId, bots[0]!.agent.id);
    resetBotAvatarProximityForTests();
    resetBotsStoreForTests();
    resetBotSubagentProposalsForTests();
  });

  return {
    stack,
    bots,
    setProposals: (next: ReadonlyArray<BotMemoryProposal>) => {
      proposals = [...next];
    },
    acceptProposal,
    rejectProposal,
    cancelDelegate,
  };
}

function makeSubagentItem(overrides: {
  readonly status: OrchestrationV2TurnItem["status"];
  readonly runId: RunId | null;
  readonly title?: string;
  readonly result?: string | null;
}): Extract<OrchestrationV2TurnItem, { type: "subagent" }> {
  return {
    id: TurnItemId.make("item-owl-subagent-1"),
    threadId: parentThreadId,
    runId: overrides.runId,
    nodeId: NodeId.make("node-owl-subagent-1"),
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: overrides.status,
    title: overrides.title ?? "帮我审一下这版 PPT 排版",
    startedAt: DateTime.makeUnsafe("2026-12-21T05:10:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-21T05:10:15.000Z"),
    completedAt:
      overrides.status === "completed" ? DateTime.makeUnsafe("2026-12-21T05:10:15.000Z") : null,
    type: "subagent",
    subagentId: NodeId.make("node-owl-subagent-1"),
    origin: "app_owned",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex-main"),
    childThreadId,
    bot: {
      agentId: "bot:0632bce6-7355-4649-ab23-e160b11f9a1c",
      name: "鹰眼挑刺·猫头鹰",
    },
    prompt: "帮我审一下这版 PPT 排版",
    result: overrides.result ?? null,
  };
}

function makeTimelineCtx(
  onSendAppMessage?: (text: string) => Promise<void>,
): TimelineRowSharedState {
  return {
    activeThreadEnvironmentId: envId,
    onSendAppMessage,
    subagentRequests: undefined,
  } as unknown as TimelineRowSharedState;
}

function RecipientMenuHarness({
  bots,
  query,
}: {
  readonly bots: ReadonlyArray<Bot>;
  readonly query: string;
}) {
  const gt = useGT();
  const recipients = botComposerRecipients(
    { environmentId: envId, threadId: parentThreadId },
    { canDelegate: true, bots },
  ).map((recipient) => ({ ...recipient, id: `feature:evie.tasks.web:${recipient.id}` }));
  const items = composerRecipientItems(recipients, query, gt);
  return (
    <ComposerCommandMenu
      listId="test-recipient-menu"
      items={items}
      resolvedTheme="light"
      isLoading={false}
      triggerKind="path"
      activeItemId={items[0]?.id ?? null}
      onHighlightedItemChange={() => {}}
      onSelect={() => {}}
    />
  );
}

describe("Bot-backed subagent timeline card, @ menu 3D avatar, and suggested memory approval", () => {
  it("renders 3D BotAvatar (working -> idle), stops user_direct runs, applies completed findings to main chat, and approves/dismisses suggested memories", async () => {
    const scope = setupBotSubagentTestScope([
      {
        id: "prop-ppt-contrast",
        targetId: "ppt-contrast-rule",
        agentId: TaskAgentId.make("bot:0632bce6-7355-4649-ab23-e160b11f9a1c"),
        projectId: null,
        text: "汇报 PPT 正文字号不低于 18pt，深浅对比度至少 4.5:1。",
        source: `subagent:${childThreadId}`,
        createdAt: IsoDateTime.make("2026-12-21T05:10:12.000Z"),
        updatedAt: IsoDateTime.make("2026-12-21T05:10:12.000Z"),
        owner: "bot",
      },
      {
        id: "prop-other-subagent",
        targetId: "unrelated",
        agentId: TaskAgentId.make("bot:0632bce6-7355-4649-ab23-e160b11f9a1c"),
        projectId: null,
        text: "其他线程的提案不应混入当前卡片。",
        source: "subagent:thread-unrelated",
        createdAt: IsoDateTime.make("2026-12-21T05:09:00.000Z"),
        updatedAt: IsoDateTime.make("2026-12-21T05:09:00.000Z"),
        owner: "bot",
      },
    ]);
    using _cleanup = scope.stack;
    using _threadAtom = vi
      .spyOn(environmentThreadDetails, "threadAtom")
      .mockReturnValue(Atom.make({ projection: { subagents: [] } }) as never);

    const onOpenThread = vi.fn();
    const onSendAppMessage = vi.fn(async (_text: string) => undefined);

    const renderCard = (item: Extract<OrchestrationV2TurnItem, { type: "subagent" }>) => (
      <TooltipProvider delay={0}>
        <TimelineRowCtx value={makeTimelineCtx(onSendAppMessage)}>
          <div className="bg-background p-4 text-foreground">
            <V2LifecycleRow
              environmentId={envId}
              item={item}
              runs={[]}
              onOpenThread={onOpenThread}
            />
          </div>
        </TimelineRowCtx>
      </TooltipProvider>
    );

    // 1. Running user_direct Bot subagent shows 3D BotAvatar in `working` state + Bot name + Stop action.
    await using screen = await render(
      renderCard(makeSubagentItem({ status: "running", runId: null })),
      { locale: "zh", router: `/${envId}/${parentThreadId}` },
    );

    await vi.waitFor(() => {
      const avatarHost = screen.container.querySelector<HTMLElement>(
        '[data-evie-subagent-bot-id="bot:0632bce6-7355-4649-ab23-e160b11f9a1c"]',
      );
      expect(avatarHost).not.toBeNull();
      expect(avatarHost?.dataset.evieSubagentAvatarState).toBe("working");
      const botAvatar = avatarHost?.querySelector<HTMLElement>("[data-evie-bot-avatar]");
      expect(botAvatar).not.toBeNull();
      expect(botAvatar?.dataset.avatarState).toBe("working");
    });
    expect(screen.container.textContent ?? "").toContain(
      "鹰眼挑刺·猫头鹰 · 帮我审一下这版 PPT 排版",
    );

    const cancelBtn = screen.getByTestId("bot-subagent-cancel");
    await userEvent.click(cancelBtn);
    expect(scope.cancelDelegate).toHaveBeenCalledWith({ childThreadId });

    // 2. Settled user_direct Bot subagent switches 3D BotAvatar to `idle`, offers "让主对话按此处理", and shows only its own suggested memory.
    await screen.rerender(
      renderCard(
        makeSubagentItem({
          status: "completed",
          runId: null,
          result: "第 3 页留白不足，建议将副标题字号从 14pt 提升至 18pt 并收紧行宽。",
        }),
      ),
    );

    await vi.waitFor(() => {
      const avatarHost = screen.container.querySelector<HTMLElement>(
        '[data-evie-subagent-bot-id="bot:0632bce6-7355-4649-ab23-e160b11f9a1c"]',
      );
      expect(avatarHost?.dataset.evieSubagentAvatarState).toBe("idle");
      const botAvatar = avatarHost?.querySelector<HTMLElement>("[data-evie-bot-avatar]");
      expect(botAvatar?.dataset.avatarState).toBe("idle");
    });

    const applyBtn = screen.getByTestId("bot-subagent-apply-main");
    await expect.element(applyBtn).toBeVisible();
    expect(applyBtn.element().textContent ?? "").toContain("让主对话按此处理");
    await userEvent.click(applyBtn);

    expect(onSendAppMessage).toHaveBeenCalledTimes(1);
    const sentPrompt = onSendAppMessage.mock.calls[0]?.[0] ?? "";
    expect(sentPrompt).toContain("@鹰眼挑刺·猫头鹰");
    expect(sentPrompt).toContain("第 3 页留白不足");

    // Once sent, the button locks to disabled ("已发给主对话" / "Sent to main chat") and ignores repeat clicks or remounts!
    await vi.waitFor(() => {
      const btnEl = applyBtn.element() as HTMLButtonElement;
      expect(btnEl.disabled).toBe(true);
      expect(btnEl.textContent ?? "").toContain("已发给主对话");
    });
    (applyBtn.element() as HTMLButtonElement).click();
    expect(onSendAppMessage).toHaveBeenCalledTimes(1);

    // Unmount and remount the settled card (simulating timeline virtual scroll) -> applied lock persists via module cache!
    await screen.rerender(<div />);
    await screen.rerender(
      renderCard(
        makeSubagentItem({
          status: "completed",
          runId: null,
          result: "第 3 页留白不足，建议将副标题字号从 14pt 提升至 18pt 并收紧行宽。",
        }),
      ),
    );
    const remountedApplyBtn = screen.getByTestId("bot-subagent-apply-main");
    expect((remountedApplyBtn.element() as HTMLButtonElement).disabled).toBe(true);
    expect(onSendAppMessage).toHaveBeenCalledTimes(1);

    // Proposal linked to `subagent:${childThreadId}` appears; unrelated proposal is excluded.
    await vi.waitFor(() => {
      const items = screen.container.querySelectorAll(
        '[data-testid="bot-subagent-memory-proposal-item"]',
      );
      expect(items).toHaveLength(1);
    });
    expect(screen.container.textContent ?? "").toContain("汇报 PPT 正文字号不低于 18pt");
    expect(screen.container.textContent ?? "").not.toContain("其他线程的提案不应混入当前卡片");

    const approveBtn = screen.getByTestId("bot-subagent-approve-memory");
    await userEvent.click(approveBtn);
    expect(scope.acceptProposal).toHaveBeenCalledWith({
      agentId: TaskAgentId.make("bot:0632bce6-7355-4649-ab23-e160b11f9a1c"),
      id: "prop-ppt-contrast",
    });

    // 3. Agent-orchestrated subagent (`runId !== null`) hides "让主对话按此处理" since main agent automatically wakes.
    scope.setProposals([]);
    resetBotSubagentProposalsForTests();
    await screen.rerender(
      renderCard(
        makeSubagentItem({
          status: "completed",
          runId: RunId.make("run-main-orchestrated"),
          result: "复审通过。",
        }),
      ),
    );
    expect(screen.container.querySelector('[data-testid="bot-subagent-apply-main"]')).toBeNull();
  });

  it("renders 3D BotAvatar and role subtitle inside the @ completion menu", async () => {
    const scope = setupBotSubagentTestScope();
    using _cleanup = scope.stack;
    await using screen = await render(
      <TooltipProvider delay={0}>
        <div className="bg-background p-4 text-foreground">
          <RecipientMenuHarness bots={scope.bots} query="猫头鹰" />
        </div>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/${parentThreadId}` },
    );

    await vi.waitFor(() => {
      const iconHost = screen.container.querySelector<HTMLElement>(
        '[data-evie-bot-recipient-icon="bot:0632bce6-7355-4649-ab23-e160b11f9a1c"]',
      );
      expect(iconHost).not.toBeNull();
      expect(iconHost?.querySelector("[data-evie-bot-avatar]")).not.toBeNull();
    });
    expect(screen.container.textContent ?? "").toContain("鹰眼挑刺·猫头鹰");
    expect(screen.container.textContent ?? "").toContain("测试与视觉挑刺专家");
    expect(screen.container.textContent ?? "").toContain("句首直派子智能体 · 句中交主对话编排");
  });

  it("synchronizes suggested memory approvals two-way with BotInspectorPanel and auto-refreshes stale proposals on failure", async () => {
    const proposalA: BotMemoryProposal = {
      id: "prop-sync-a",
      targetId: "rule-a",
      agentId: TaskAgentId.make("bot:0632bce6-7355-4649-ab23-e160b11f9a1c"),
      projectId: null,
      text: "双向同步规则 A：封面留白至少 32px。",
      source: `subagent:${childThreadId}`,
      createdAt: IsoDateTime.make("2026-12-21T05:12:00.000Z"),
      updatedAt: IsoDateTime.make("2026-12-21T05:12:00.000Z"),
      owner: "bot",
    };
    const proposalB: BotMemoryProposal = {
      id: "prop-sync-b",
      targetId: "rule-b",
      agentId: TaskAgentId.make("bot:0632bce6-7355-4649-ab23-e160b11f9a1c"),
      projectId: null,
      text: "双向同步规则 B：图表配色禁用纯红纯绿混搭。",
      source: `subagent:${childThreadId}`,
      createdAt: IsoDateTime.make("2026-12-21T05:12:05.000Z"),
      updatedAt: IsoDateTime.make("2026-12-21T05:12:05.000Z"),
      owner: "bot",
    };
    const proposalStale: BotMemoryProposal = {
      id: "prop-stale-c",
      targetId: "rule-c",
      agentId: TaskAgentId.make("bot:0632bce6-7355-4649-ab23-e160b11f9a1c"),
      projectId: null,
      text: "陈旧提案 C：已被其他面板处理。",
      source: `subagent:${childThreadId}`,
      createdAt: IsoDateTime.make("2026-12-21T05:12:10.000Z"),
      updatedAt: IsoDateTime.make("2026-12-21T05:12:10.000Z"),
      owner: "bot",
    };

    const scope = setupBotSubagentTestScope([proposalA, proposalB, proposalStale]);
    using _cleanup = scope.stack;
    using _threadAtom = vi
      .spyOn(environmentThreadDetails, "threadAtom")
      .mockReturnValue(Atom.make({ projection: { subagents: [] } }) as never);

    const settledItem = makeSubagentItem({
      status: "completed",
      runId: null,
      result: "审查完毕。",
    });

    await using screen = await render(
      <TooltipProvider delay={0}>
        <TimelineRowCtx value={makeTimelineCtx(async () => undefined)}>
          <div className="grid grid-cols-2 gap-4 bg-background p-4 text-foreground">
            <div data-testid="timeline-host">
              <V2LifecycleRow
                environmentId={envId}
                item={settledItem}
                runs={[]}
                onOpenThread={() => {}}
              />
            </div>
            <div data-testid="inspector-host" className="h-[520px]">
              <BotCockpitContent environmentId={envId} bot={scope.bots[0]!} bots={scope.bots} />
            </div>
          </div>
        </TimelineRowCtx>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/${parentThreadId}` },
    );

    const timelineHost = () => screen.container.querySelector('[data-testid="timeline-host"]')!;
    const inspectorHost = () => screen.container.querySelector('[data-testid="inspector-host"]')!;

    await vi.waitFor(() => {
      expect(
        timelineHost().querySelectorAll('[data-testid="bot-subagent-memory-proposal-item"]'),
      ).toHaveLength(3);
      expect(inspectorHost().textContent ?? "").toContain("双向同步规则 A");
    });

    // 1) Approve proposalA in BotSubagentCard -> BotInspectorPanel automatically refreshes and drops proposalA!
    const cardApproveBtnA = timelineHost().querySelector<HTMLButtonElement>(
      '[data-proposal-id="prop-sync-a"] [data-testid="bot-subagent-approve-memory"]',
    )!;
    await userEvent.click(cardApproveBtnA);

    await vi.waitFor(() => {
      expect(
        timelineHost().querySelectorAll('[data-testid="bot-subagent-memory-proposal-item"]'),
      ).toHaveLength(2);
      expect(inspectorHost().textContent ?? "").not.toContain("双向同步规则 A");
      expect(inspectorHost().textContent ?? "").toContain("双向同步规则 B");
    });

    // 2) Switch BotInspectorPanel to Memory tab and dismiss proposalB -> BotSubagentCard automatically refreshes and drops proposalB!
    const memoryTabBtn = screen.getByTestId("bot-inspector-tab-memory");
    await userEvent.click(memoryTabBtn);
    await vi.waitFor(() => {
      expect(inspectorHost().textContent ?? "").toContain("双向同步规则 B");
    });
    const inspectorDismissButtons = Array.from(
      inspectorHost().querySelectorAll<HTMLButtonElement>("button"),
    ).filter(
      (btn) =>
        (btn.textContent ?? "").includes("忽略") || (btn.textContent ?? "").includes("Dismiss"),
    );
    expect(inspectorDismissButtons.length).toBeGreaterThan(0);
    await userEvent.click(inspectorDismissButtons[0]!);

    await vi.waitFor(() => {
      expect(
        timelineHost().querySelectorAll('[data-testid="bot-subagent-memory-proposal-item"]'),
      ).toHaveLength(1);
      expect(timelineHost().textContent ?? "").not.toContain("双向同步规则 B");
      expect(timelineHost().textContent ?? "").toContain("陈旧提案 C");
    });

    // 3) Simulate proposalStale already cleared server-side; clicking approve on card rejects, and catch auto-refreshes away the stale item!
    scope.setProposals([]);
    scope.acceptProposal.mockRejectedValueOnce(new Error("Memory suggestion was not found."));
    const cardApproveStaleBtn = timelineHost().querySelector<HTMLButtonElement>(
      '[data-proposal-id="prop-stale-c"] [data-testid="bot-subagent-approve-memory"]',
    )!;
    await userEvent.click(cardApproveStaleBtn);

    await vi.waitFor(() => {
      expect(
        timelineHost().querySelectorAll('[data-testid="bot-subagent-memory-proposal-item"]'),
      ).toHaveLength(0);
      expect(timelineHost().textContent ?? "").not.toContain("陈旧提案 C");
    });
  });
});
