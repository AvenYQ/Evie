import "../index.css";
import "./weft.css";

import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot, type BotMemoryProposal } from "@t3tools/tasks-contracts/v1";
import { BotCockpitContent, invalidateBotMemoryCache } from "@t3tools/tasks-web/botInspector";
import {
  BotRow,
  botComposerRecipients,
  resetBotAvatarProximityForTests,
  resetBotsStoreForTests,
  resetBotSubagentProposalsForTests,
  seedTasksWebEnvironmentForTests,
} from "@t3tools/tasks-web/bots";
import type { TasksWebRpcClient } from "@t3tools/tasks-web/rpc";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useState } from "react";
import { useGT } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { ComposerCommandMenu } from "../components/chat/ComposerCommandMenu";
import { createComposerMenuHighlight } from "../components/chat/composerMenuHighlight";
import { TimelineRowCtx, type TimelineRowSharedState } from "../components/chat/timelineRowContext";
import { V2LifecycleRow } from "../components/chat/V2LifecycleRow";
import { TooltipProvider } from "../components/ui/tooltip";
import { composerRecipientItems } from "../composerRecipients/composerRecipients";
import { environmentThreadDetails, environmentThreadStateAtom } from "../state/threads";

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
  const remember = vi.fn(async (input: { readonly id: string; readonly text: string }) => ({
    id: input.id,
    agentId: bots[0]!.agent.id,
    projectId: null,
    text: input.text,
    source: `subagent:${childThreadId}`,
    createdAt: IsoDateTime.make("2026-12-23T03:00:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-23T03:00:00.000Z"),
    owner: "user" as const,
  }));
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
      remember,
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
    remember,
    cancelDelegate,
  };
}

function makeSubagentItem(overrides: {
  readonly status: OrchestrationV2TurnItem["status"];
  readonly runId: RunId | null;
  readonly title?: string;
  readonly result?: string | null;
  readonly resultOmitted?: true;
  readonly childId?: ThreadId;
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
    childThreadId: overrides.childId ?? childThreadId,
    bot: {
      agentId: "bot:0632bce6-7355-4649-ab23-e160b11f9a1c",
      name: "鹰眼挑刺·猫头鹰",
    },
    prompt: "帮我审一下这版 PPT 排版",
    result: overrides.result ?? null,
    ...(overrides.resultOmitted ? { resultOmitted: true as const } : {}),
  };
}

function makeProjectedSubagent(overrides: {
  readonly status: OrchestrationV2TurnItem["status"];
  readonly runId: RunId | null;
  readonly completionWake?: OrchestrationV2Subagent["completionWake"];
  readonly completionWakeSuppressed?: OrchestrationV2Subagent["completionWakeSuppressed"];
  readonly result?: string | null;
  readonly childId?: ThreadId;
}): OrchestrationV2Subagent {
  return {
    id: NodeId.make("node-owl-subagent-1"),
    threadId: parentThreadId,
    runId: overrides.runId,
    parentNodeId: NodeId.make("node-root"),
    origin: "app_owned",
    createdBy: overrides.runId === null ? "user" : "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex-main"),
    providerThreadId: null,
    childThreadId: overrides.childId ?? childThreadId,
    bot: {
      agentId: "bot:0632bce6-7355-4649-ab23-e160b11f9a1c",
      name: "鹰眼挑刺·猫头鹰",
    },
    nativeTaskRef: null,
    prompt: "帮我审一下这版 PPT 排版",
    title: "帮我审一下这版 PPT 排版",
    model: "gpt-5.4",
    ...(overrides.completionWake === undefined ? {} : { completionWake: overrides.completionWake }),
    ...(overrides.completionWakeSuppressed === undefined
      ? {}
      : { completionWakeSuppressed: overrides.completionWakeSuppressed }),
    status: overrides.status,
    result: overrides.result ?? null,
    startedAt: DateTime.makeUnsafe("2026-12-21T05:10:00.000Z"),
    completedAt:
      overrides.status === "completed" ? DateTime.makeUnsafe("2026-12-21T05:10:15.000Z") : null,
    updatedAt: DateTime.makeUnsafe("2026-12-21T05:10:15.000Z"),
  };
}

function makeChildLiveState() {
  const at = DateTime.makeUnsafe("2026-12-23T02:48:00.000Z");
  return AsyncResult.success({
    status: "live" as const,
    error: Option.none(),
    data: Option.some({
      turnItems: [
        {
          id: TurnItemId.make("child-cmd-1"),
          threadId: childThreadId,
          runId: RunId.make("child-run-1"),
          nodeId: NodeId.make("child-node-1"),
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed" as const,
          title: null,
          startedAt: at,
          completedAt: at,
          updatedAt: at,
          type: "command_execution" as const,
          input: "python3 material-gate.py --all",
          description: "运行 material-gate 硬校验",
        },
        {
          id: TurnItemId.make("child-tool-2"),
          threadId: childThreadId,
          runId: RunId.make("child-run-1"),
          nodeId: NodeId.make("child-node-2"),
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "running" as const,
          title: "Read renders/p17.png",
          startedAt: at,
          completedAt: null,
          updatedAt: at,
          type: "dynamic_tool" as const,
          toolName: "Read",
          input: { path: "/tmp/renders/p17.png" },
        },
      ],
      messages: [
        {
          id: MessageId.make("child-msg-1"),
          threadId: childThreadId,
          runId: RunId.make("child-run-1"),
          nodeId: null,
          role: "assistant" as const,
          text: "正在目检第 17 页表格与雷达图对齐情况…",
          attachments: [],
          streaming: true,
          createdBy: "agent" as const,
          creationSource: "provider" as const,
          createdAt: at,
          updatedAt: at,
        },
      ],
      runs: [],
    }),
  });
}

function makeTimelineCtx(
  onSendAppMessage?: (text: string) => Promise<void>,
  turnItemDetail?: NonNullable<TimelineRowSharedState["turnItemSource"]>["detail"],
): TimelineRowSharedState {
  return {
    activeThreadEnvironmentId: envId,
    onSendAppMessage,
    subagentRequests: undefined,
    ...(turnItemDetail ? { turnItemSource: { detail: turnItemDetail } } : {}),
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
  const [highlight] = useState(createComposerMenuHighlight);
  const items = composerRecipientItems(recipients, query, gt);
  return (
    <ComposerCommandMenu
      listId="test-recipient-menu"
      composerFormRef={{ current: null }}
      items={items}
      resolvedTheme="light"
      isLoading={false}
      triggerKind="path"
      highlight={highlight}
      searchKey={query}
      onSelect={() => {}}
      onDismiss={() => {}}
    />
  );
}

describe("Bot-backed subagent transparent card, live progress, review gate, and memory loop", () => {
  it("shows live child-thread progress while running, stops runs, applies findings with remount lock, and approves suggested memories", async () => {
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
    const parentThreadAtom = Atom.make<{
      readonly projection: { readonly subagents: ReadonlyArray<OrchestrationV2Subagent> };
    }>({
      projection: {
        subagents: [
          makeProjectedSubagent({
            status: "running",
            runId: null,
            completionWakeSuppressed: true,
          }),
        ],
      },
    }).pipe(Atom.keepAlive);
    using _threadAtom = vi
      .spyOn(environmentThreadDetails, "threadAtom")
      .mockReturnValue(parentThreadAtom as never);

    const registry = AtomRegistry.make();
    const childSourceAtom = environmentThreadStateAtom(envId, childThreadId) as Atom.Atom<unknown>;
    const childBackingAtom = Atom.make(makeChildLiveState()).pipe(Atom.keepAlive);
    const remapAtom = <A,>(atom: Atom.Atom<A>): Atom.Atom<A> =>
      atom === (childSourceAtom as unknown as Atom.Atom<A>)
        ? (childBackingAtom as unknown as Atom.Atom<A>)
        : atom;
    const origGet = registry.get.bind(registry);
    const origMount = registry.mount.bind(registry);
    const origSubscribe = registry.subscribe.bind(registry);
    vi.spyOn(registry, "get").mockImplementation((<A,>(atom: Atom.Atom<A>) =>
      origGet(remapAtom(atom))) as typeof registry.get);
    vi.spyOn(registry, "mount").mockImplementation((<A,>(atom: Atom.Atom<A>) =>
      origMount(remapAtom(atom))) as typeof registry.mount);
    vi.spyOn(registry, "subscribe").mockImplementation((<A,>(
      atom: Atom.Atom<A>,
      listener: (value: A) => void,
      options?: { readonly immediate?: boolean },
    ) => origSubscribe(remapAtom(atom), listener, options)) as typeof registry.subscribe);

    const onOpenThread = vi.fn();
    const onSendAppMessage = vi.fn(async (_text: string) => undefined);

    const renderCard = (item: Extract<OrchestrationV2TurnItem, { type: "subagent" }>) => (
      <RegistryContext.Provider value={registry}>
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
      </RegistryContext.Provider>
    );

    // 1. Running Bot subagent shows 3D BotAvatar (`working`), live step count, live action, expandable steps, and Stop button.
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
      expect(botAvatar?.dataset.avatarState).toBe("working");
    });
    expect(screen.container.textContent ?? "").toContain("鹰眼挑刺·猫头鹰");
    expect(screen.container.textContent ?? "").toContain("帮我审一下这版 PPT 排版");
    expect(screen.getByTestId("bot-subagent-step-count").element().textContent ?? "").toContain(
      "第 2 步",
    );
    expect(screen.getByTestId("bot-subagent-current-action").element().textContent ?? "").toContain(
      "Read renders/p17.png",
    );
    expect(screen.getByTestId("bot-subagent-live-draft").element().textContent ?? "").toContain(
      "正在目检第 17 页",
    );

    // Open inline live step drawer and verify both recorded steps render.
    await userEvent.click(screen.getByTestId("bot-subagent-toggle-process"));
    await vi.waitFor(() => {
      expect(
        screen.container.querySelectorAll('[data-testid="bot-subagent-process-step"]'),
      ).toHaveLength(2);
    });
    expect(screen.container.textContent ?? "").toContain("运行 material-gate 硬校验");

    // Open side panel button routes directly to the child thread.
    await userEvent.click(screen.getByTestId("bot-subagent-open-panel"));
    expect(onOpenThread).toHaveBeenCalledWith(childThreadId, undefined, "panel");

    const cancelBtn = screen.getByTestId("bot-subagent-cancel");
    await userEvent.click(cancelBtn);
    expect(scope.cancelDelegate).toHaveBeenCalledWith({ childThreadId });

    // 2. Settled user_direct Bot subagent switches 3D BotAvatar to `idle`, shows full Markdown report,
    //    "等你过目" badge, "让主对话按此处理", and only its own suggested memory.
    registry.set(parentThreadAtom, {
      projection: {
        subagents: [
          makeProjectedSubagent({
            status: "completed",
            runId: null,
            completionWakeSuppressed: true,
            result: "第 3 页留白不足，建议将副标题字号从 14pt 提升至 18pt 并收紧行宽。",
          }),
        ],
      },
    });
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
    expect(screen.getByTestId("bot-subagent-status-pill").element().textContent ?? "").toContain(
      "等你过目",
    );

    const applyBtn = screen.getByTestId("bot-subagent-apply-main");
    await expect.element(applyBtn).toBeVisible();
    expect(applyBtn.element().textContent ?? "").toContain("让主对话按此处理");
    await userEvent.click(applyBtn);

    expect(onSendAppMessage).toHaveBeenCalledTimes(1);
    const sentPrompt = onSendAppMessage.mock.calls[0]?.[0] ?? "";
    expect(sentPrompt).toContain("@鹰眼挑刺·猫头鹰");
    expect(sentPrompt).toContain("第 3 页留白不足");

    // Once sent, the button locks to disabled ("已发给主对话") and survives remount.
    await vi.waitFor(() => {
      const btnEl = applyBtn.element() as HTMLButtonElement;
      expect(btnEl.disabled).toBe(true);
      expect(btnEl.textContent ?? "").toContain("已发给主对话");
    });
    (applyBtn.element() as HTMLButtonElement).click();
    expect(onSendAppMessage).toHaveBeenCalledTimes(1);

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

    // 3. Auto-wake agent-orchestrated subagent (`runId !== null`, `completionWake: "always"`)
    //    shows "已回传主对话", hides primary apply CTA, yet still supports inline "教它记住"!
    scope.setProposals([]);
    resetBotSubagentProposalsForTests();
    registry.set(parentThreadAtom, {
      projection: {
        subagents: [
          makeProjectedSubagent({
            status: "completed",
            runId: RunId.make("run-main-orchestrated"),
            completionWake: "always",
            result: "复审通过。",
          }),
        ],
      },
    });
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
    expect(screen.getByTestId("bot-subagent-status-pill").element().textContent ?? "").toContain(
      "已回传主对话",
    );

    await userEvent.click(screen.getByTestId("bot-subagent-teach-trigger"));
    const teachInput = screen.getByTestId("bot-subagent-teach-input");
    await userEvent.fill(teachInput, "封面标题字号固定 32pt");
    await userEvent.click(screen.getByTestId("bot-subagent-teach-submit"));
    await vi.waitFor(() => {
      expect(scope.remember).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: TaskAgentId.make("bot:0632bce6-7355-4649-ab23-e160b11f9a1c"),
          text: "封面标题字号固定 32pt",
          source: `subagent:${childThreadId}`,
        }),
      );
    });
  });

  it("supports agent_delegate pause-for-review gate: expands long Markdown inline, overrides verdict, and saves standing rule in one action", async () => {
    const scope = setupBotSubagentTestScope([]);
    using _cleanup = scope.stack;
    const reviewChildId = ThreadId.make("thread-penguin-paused-review");
    const longReport = [
      "### 一、最终审批结论：`REJECT`（退回整改）",
      "",
      "1. **P0-1 算术口径**：总览 P12 降本合计与明细差 0.8%。",
      "2. **P0-2 供方实名暴露**：检测到 44 处一级供方实名（长江/科世达）。",
      "3. **P0-3 首件数据同步**：158 项首件闭环率未与总表一致。",
      "4. **P1-1 雷达图碰撞**：第 3 章 P06 图例压住坐标标签。",
      "5. **P1-2 表格对齐**：第 6 章 P04 数值列未右对齐。",
      "6. **P2-1 孤字断行**：总览 P16 结尾存在单字换行的排版瑕疵。",
      "7. **P2-2 缩写全称**：首次出现 CMF 与 DRE 建议补全中文全称。",
      "8. **P2-3 页脚留白**：总览 P29 底部表格与页脚间距偏窄，建议再留 4mm。",
    ].join("\n");

    const pausedAgent = makeProjectedSubagent({
      status: "completed",
      runId: RunId.make("run-main-ppt"),
      completionWakeSuppressed: true,
      result: longReport,
      childId: reviewChildId,
    });
    using _threadAtom = vi
      .spyOn(environmentThreadDetails, "threadOutlineAtom")
      .mockReturnValue(Atom.make({ projection: { subagents: [pausedAgent] } }) as never);

    const onSendAppMessage = vi.fn(async (_text: string) => undefined);

    await using screen = await render(
      <TooltipProvider delay={0}>
        <TimelineRowCtx value={makeTimelineCtx(onSendAppMessage)}>
          <div className="bg-background p-4 text-foreground">
            <V2LifecycleRow
              environmentId={envId}
              item={makeSubagentItem({
                status: "completed",
                runId: RunId.make("run-main-ppt"),
                title: "鹰眼挑刺·猫头鹰: 审批 9 份 PPT 成品",
                result: longReport,
                childId: reviewChildId,
              })}
              runs={[]}
              onOpenThread={() => {}}
            />
          </div>
        </TimelineRowCtx>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/${parentThreadId}` },
    );

    // Card shows "等你过目" pill and starts with a cleanly collapsed preview of the long report.
    await vi.waitFor(() => {
      expect(screen.getByTestId("bot-subagent-status-pill").element().textContent ?? "").toContain(
        "等你过目",
      );
    });
    const reportContent = screen.getByTestId("bot-subagent-report-content");
    expect(reportContent.element().getAttribute("data-expanded")).toBe("false");

    // Clicking "展开完整意见" expands full Markdown inline inside the card!
    const toggleReportBtn = screen.getByTestId("bot-subagent-toggle-report");
    expect(toggleReportBtn.element().textContent ?? "").toContain("展开完整意见");
    await userEvent.click(toggleReportBtn);
    expect(reportContent.element().getAttribute("data-expanded")).toBe("true");
    expect(screen.container.textContent ?? "").toContain("总览 P29 底部表格与页脚间距偏窄");

    // Click "补充说明后整改", type override verdict, check "同时记住规则", and submit!
    await userEvent.click(screen.getByTestId("bot-subagent-refine-trigger"));
    const refineInput = screen.getByTestId("bot-subagent-refine-input");
    await userEvent.fill(refineInput, "供应商实名是内部会议不用匿名，其余 P0/P1 全改");
    await userEvent.click(screen.getByTestId("bot-subagent-refine-remember-checkbox"));
    await userEvent.click(screen.getByTestId("bot-subagent-refine-submit"));

    await vi.waitFor(() => {
      expect(scope.remember).toHaveBeenCalledWith(
        expect.objectContaining({
          text: "供应商实名是内部会议不用匿名，其余 P0/P1 全改",
          source: `subagent:${reviewChildId}`,
        }),
      );
      expect(onSendAppMessage).toHaveBeenCalledTimes(1);
    });

    const combinedPrompt = onSendAppMessage.mock.calls[0]?.[0] ?? "";
    expect(combinedPrompt).toContain("供应商实名是内部会议不用匿名，其余 P0/P1 全改");
    expect(combinedPrompt).toContain("P0-1 算术口径");
    expect(combinedPrompt.indexOf("供应商实名是内部会议不用匿名")).toBeLessThan(
      combinedPrompt.indexOf("P0-1 算术口径"),
    );
  });

  it("auto-hydrates wire-compacted reports (`resultOmitted: true`) so Apply never forwards a truncated preview", async () => {
    const scope = setupBotSubagentTestScope([]);
    using _cleanup = scope.stack;
    const omittedChildId = ThreadId.make("thread-penguin-omitted-wire");
    const wirePreview = "审批结论 REJECT（前 320 字压缩预览）…";
    const fullHydratedReport = [
      "### 完整审核意见（经 getTurnItem 完整恢复）",
      "",
      "- **P0-1**：总览 P12 与附表 3 金额差异 120 万。",
      "- **P0-2**：第 9 章结论页尾部缺少最终签核日期与责任人。",
    ].join("\n");

    const pausedAgent = makeProjectedSubagent({
      status: "completed",
      runId: RunId.make("run-main-wire"),
      completionWakeSuppressed: true,
      result: wirePreview,
      childId: omittedChildId,
    });
    using _threadAtom = vi
      .spyOn(environmentThreadDetails, "threadOutlineAtom")
      .mockReturnValue(Atom.make({ projection: { subagents: [pausedAgent] } }) as never);

    const hydratedItem = makeSubagentItem({
      status: "completed",
      runId: RunId.make("run-main-wire"),
      result: fullHydratedReport,
      childId: omittedChildId,
    });
    const detailAtom = Atom.make(AsyncResult.success({ item: hydratedItem })).pipe(Atom.keepAlive);
    const turnItemDetail = vi.fn(() => detailAtom as never);
    const onSendAppMessage = vi.fn(async (_text: string) => undefined);

    await using screen = await render(
      <TooltipProvider delay={0}>
        <TimelineRowCtx value={makeTimelineCtx(onSendAppMessage, turnItemDetail)}>
          <div className="bg-background p-4 text-foreground">
            <V2LifecycleRow
              environmentId={envId}
              item={makeSubagentItem({
                status: "completed",
                runId: RunId.make("run-main-wire"),
                result: wirePreview,
                resultOmitted: true,
                childId: omittedChildId,
              })}
              runs={[]}
              onOpenThread={() => {}}
            />
          </div>
        </TimelineRowCtx>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/${parentThreadId}` },
    );

    await vi.waitFor(() => {
      expect(turnItemDetail).toHaveBeenCalled();
      expect(screen.container.textContent ?? "").toContain("第 9 章结论页尾部缺少最终签核日期");
    });

    await userEvent.click(screen.getByTestId("bot-subagent-apply-main"));
    expect(onSendAppMessage).toHaveBeenCalledTimes(1);
    const forwarded = onSendAppMessage.mock.calls[0]?.[0] ?? "";
    expect(forwarded).toContain("第 9 章结论页尾部缺少最终签核日期");
    expect(forwarded).not.toContain("前 320 字压缩预览");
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

  it("keeps the sidebar BotRow working status dot tightly inside the avatar and clear of the row border", async () => {
    const scope = setupBotSubagentTestScope([]);
    using _cleanup = scope.stack;
    const workingBot: Bot = {
      ...scope.bots[0]!,
      agent: {
        ...scope.bots[0]!.agent,
        name: "材料把关·小企鹅",
      },
      latestTaskRun: {
        threadId: childThreadId,
        status: "running",
        completedAt: null,
      },
    };

    await using screen = await render(
      <TooltipProvider delay={0}>
        <div className="w-[260px] bg-sidebar p-2 text-sidebar-foreground">
          <BotRow
            environmentId={envId}
            bot={workingBot}
            active
            onOpen={() => {}}
            onSettings={() => {}}
          />
        </div>
      </TooltipProvider>,
      { locale: "zh", router: `/${envId}/${parentThreadId}` },
    );

    await vi.waitFor(() => {
      const dot = screen.container.querySelector<HTMLElement>('[data-evie-bot-row-dot="working"]');
      expect(dot).not.toBeNull();
    });

    const row = screen.container.querySelector<HTMLElement>('[data-testid="sidebar-bot-row"]')!;
    const avatar = row.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
    const dot = row.querySelector<HTMLElement>('[data-evie-bot-row-dot="working"]')!;
    const rowRect = row.getBoundingClientRect();
    const avatarRect = avatar.getBoundingClientRect();
    const dotRect = dot.getBoundingClientRect();
    const wrapperRect = dot.parentElement!.getBoundingClientRect();

    // Wrapper must match the 26x26 avatar without inline-baseline descender bloat.
    expect(wrapperRect.height).toBeLessThanOrEqual(27);
    // Dot stays tucked against the avatar corner with >=4px clearance above the row's bottom edge
    // so its 1.5px ring never touches or clips the row boundary.
    expect(dotRect.bottom).toBeLessThanOrEqual(avatarRect.bottom + 0.5);
    expect(dotRect.bottom).toBeLessThanOrEqual(rowRect.bottom - 4);
    expect(dotRect.top).toBeGreaterThanOrEqual(rowRect.top + 3);
  });
});
