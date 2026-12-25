// Browser regressions for Bot permanent-chat and collaboration-overlay terminal status clearing.
import { RegistryContext } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import {
  BotConversationOverlay,
  BotHeader,
  BotsSection,
  botsChanged,
  resetBotAvatarProximityForTests,
  resetBotOrganizationCacheForTests,
  resetBotsStoreForTests,
  seedTasksWebEnvironmentForTests,
} from "@t3tools/tasks-web/bots";
import type { TasksWebRpcClient } from "@t3tools/tasks-web/rpc";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { setSidebarCompactForTests } from "../adaptiveSidebar/adaptiveSidebar";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import {
  environmentThreadShells,
  environmentThreadStateAtom,
  threadEnvironment,
} from "../state/threads";
import { makeThreadFixture } from "../test-fixtures";
import { useUiStateStore } from "../uiStateStore";

function makeBot(input: {
  readonly id: string;
  readonly name: string;
  readonly threadId: string;
  readonly latestTaskRun?: Bot["latestTaskRun"];
}): Bot {
  const agentId = TaskAgentId.make(input.id);
  const projectId = ProjectId.make("proj-bot-visit");
  return {
    agent: {
      id: agentId,
      projectId,
      name: input.name,
      enabled: true,
      startStatuses: ["To Do"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: input.name,
        instructions: "Execute tasks cleanly.",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
        },
        runtimeMode: "auto",
      },
      createdAt: "2026-12-21T00:00:00.000Z",
      updatedAt: "2026-12-21T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make(input.threadId),
    projectId,
    allowedProjectIds: [projectId],
    appearance: {
      shape: "circle",
      color: "blue",
      accessory: "none",
      avatarEngine: "openbot-glass",
      avatarIcon: "shield",
      avatarColor: "#6366F1",
    },
    memoryMode: "evie",
    ...(input.latestTaskRun !== undefined ? { latestTaskRun: input.latestTaskRun } : {}),
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

function makeTaskRunProjection(
  threadId: ThreadId,
  promptText: string,
  replyText: string,
  completedAtIso: string,
): OrchestrationV2ThreadProjection {
  const startedAt = DateTime.makeUnsafe("2026-12-21T08:00:00.000Z");
  const completedAt = DateTime.makeUnsafe(completedAtIso);
  const providerInstanceId = ProviderInstanceId.make("codex");
  const runId = RunId.make(`run:${threadId}`);
  const userMsgId = MessageId.make(`msg:user:${threadId}`);
  const replyMsgId = MessageId.make(`msg:reply:${threadId}`);
  return {
    thread: {
      id: threadId,
      projectId: ProjectId.make("proj-bot-visit"),
      title: "Task Agent Run",
      providerInstanceId,
      modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "agent",
      creationSource: "web",
      createdAt: startedAt,
      updatedAt: completedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    runs: [
      {
        id: runId,
        threadId,
        ordinal: 1,
        status: "completed",
        userMessageId: userMsgId,
        requestedAt: startedAt,
        startedAt,
        completedAt,
        updatedAt: completedAt,
      } as unknown as OrchestrationV2ThreadProjection["runs"][number],
    ],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [
      {
        id: userMsgId,
        threadId,
        runId,
        nodeId: null,
        role: "user",
        text: promptText,
        attachments: [],
        streaming: false,
        createdBy: "agent",
        creationSource: "web",
        createdAt: startedAt,
        updatedAt: startedAt,
      } as unknown as OrchestrationV2ThreadProjection["messages"][number],
      {
        id: replyMsgId,
        threadId,
        runId,
        nodeId: null,
        role: "assistant",
        text: replyText,
        attachments: [],
        streaming: false,
        createdBy: "agent",
        creationSource: "provider",
        createdAt: completedAt,
        updatedAt: completedAt,
      } as unknown as OrchestrationV2ThreadProjection["messages"][number],
    ],
    plans: [],
    turnItems: [
      {
        id: TurnItemId.make(`item:user:${threadId}`),
        threadId,
        runId,
        ordinal: 1,
        type: "user_message",
        messageId: userMsgId,
        text: promptText,
        attachments: [],
        startedAt: startedAt,
        updatedAt: startedAt,
        completedAt: startedAt,
      } as unknown as OrchestrationV2ThreadProjection["turnItems"][number],
      {
        id: TurnItemId.make(`item:reply:${threadId}`),
        threadId,
        runId,
        ordinal: 2,
        type: "assistant_message",
        messageId: replyMsgId,
        text: replyText,
        streaming: false,
        startedAt: completedAt,
        updatedAt: completedAt,
        completedAt: completedAt,
      } as unknown as OrchestrationV2ThreadProjection["turnItems"][number],
    ],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: [],
    updatedAt: completedAt,
  };
}

function setupBotVisitHarness(
  envId: EnvironmentId,
  initialBots: ReadonlyArray<Bot>,
  projections: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly projection: OrchestrationV2ThreadProjection | null;
  }> = [],
) {
  resetBotAvatarProximityForTests();
  resetBotOrganizationCacheForTests();
  resetBotsStoreForTests();
  setSidebarCompactForTests(false);
  useUiStateStore.setState({ threadLastVisitedAtById: {} });

  let currentBots = [...initialBots];
  const shellAtoms = new Map<string, Atom.Writable<EnvironmentThreadShell | null>>();
  const ensureShellAtom = (ref: ScopedThreadRef) => {
    const key = scopedThreadKey(ref);
    let existing = shellAtoms.get(key);
    if (!existing) {
      existing = Atom.make<EnvironmentThreadShell | null>(null).pipe(Atom.keepAlive);
      shellAtoms.set(key, existing);
    }
    return existing;
  };

  const registry = AtomRegistry.make();
  const projectionAtoms = new Map<
    Atom.Atom<unknown>,
    Atom.Writable<ReturnType<typeof AsyncResult.initial> | ReturnType<typeof AsyncResult.success>>
  >();
  const setProjection = (
    threadId: ThreadId,
    projection: OrchestrationV2ThreadProjection | null,
  ) => {
    const sourceAtom = environmentThreadStateAtom(envId, threadId) as Atom.Atom<unknown>;
    const nextValue =
      projection === null
        ? AsyncResult.initial()
        : AsyncResult.success({
            status: "live" as const,
            sequence: 1,
            data: Option.some({
              environmentId: envId,
              ...projection,
            } as never),
            error: Option.none(),
          });
    let backing = projectionAtoms.get(sourceAtom);
    if (!backing) {
      backing = Atom.make<
        ReturnType<typeof AsyncResult.initial> | ReturnType<typeof AsyncResult.success>
      >(nextValue).pipe(Atom.keepAlive);
      projectionAtoms.set(sourceAtom, backing);
    }
    registry.set(backing, nextValue);
  };
  for (const entry of projections) {
    setProjection(entry.threadId, entry.projection);
  }
  const remapAtom = <A,>(atom: Atom.Atom<A>): Atom.Atom<A> =>
    (projectionAtoms.get(atom as Atom.Atom<unknown>) as unknown as Atom.Atom<A> | undefined) ??
    atom;
  const origRegGet = registry.get.bind(registry);
  vi.spyOn(registry, "get").mockImplementation((<A,>(atom: Atom.Atom<A>) =>
    origRegGet(remapAtom(atom))) as typeof registry.get);
  const origRegMount = registry.mount.bind(registry);
  vi.spyOn(registry, "mount").mockImplementation((<A,>(atom: Atom.Atom<A>) =>
    origRegMount(remapAtom(atom))) as typeof registry.mount);
  const origRegSubscribe = registry.subscribe.bind(registry);
  vi.spyOn(registry, "subscribe").mockImplementation((<A,>(
    atom: Atom.Atom<A>,
    listener: (value: A) => void,
    options?: { readonly immediate?: boolean },
  ) => origRegSubscribe(remapAtom(atom), listener, options)) as typeof registry.subscribe);

  const setShell = (
    threadId: ThreadId,
    input: { updatedAt: string; lastVisitedAt: string | null },
  ) => {
    const ref: ScopedThreadRef = { environmentId: envId, threadId };
    const shell = makeThreadFixture({
      id: threadId,
      environmentId: envId,
      projectId: ProjectId.make("proj-bot-visit"),
      updatedAt: input.updatedAt,
      lastVisitedAt: input.lastVisitedAt,
    }) as unknown as EnvironmentThreadShell;
    const withAuthoritativeVisit: EnvironmentThreadShell = {
      ...shell,
      lastVisitedAt: input.lastVisitedAt,
    };
    const atom = ensureShellAtom(ref);
    appAtomRegistry.set(atom, withAuthoritativeVisit);
    registry.set(atom, withAuthoritativeVisit);
  };

  const visitCalls: Array<{ readonly threadId: ThreadId; readonly visitedAt: string }> = [];
  const stack = new DisposableStack();

  const originalRegistryGet = appAtomRegistry.get.bind(appAtomRegistry);
  const getSpy = vi.spyOn(appAtomRegistry, "get").mockImplementation(((
    atom: Atom.Atom<unknown>,
  ) => {
    if (atom === environmentServerConfigsAtom) {
      return new Map([[envId, {} as ServerConfig]]);
    }
    return originalRegistryGet(atom);
  }) as typeof appAtomRegistry.get);
  stack.defer(() => getSpy.mockRestore());

  const quietShellSpy = vi
    .spyOn(environmentThreadShells, "quietThreadShellAtom")
    .mockImplementation((ref) => ensureShellAtom(ref));
  stack.defer(() => quietShellSpy.mockRestore());

  const liveShellSpy = vi
    .spyOn(environmentThreadShells, "threadShellAtom")
    .mockImplementation((ref) => ensureShellAtom(ref));
  stack.defer(() => liveShellSpy.mockRestore());

  const visitSpy = vi.spyOn(threadEnvironment.visit, "run").mockImplementation((_reg, target) =>
    Effect.sync(() => {
      const { threadId, visitedAt } = target.input;
      visitCalls.push({ threadId, visitedAt });
      const atom = ensureShellAtom({ environmentId: target.environmentId, threadId });
      const prev = registry.get(atom) ?? appAtomRegistry.get(atom);
      if (prev !== null) {
        const updated: EnvironmentThreadShell = { ...prev, lastVisitedAt: visitedAt };
        appAtomRegistry.set(atom, updated);
        registry.set(atom, updated);
      }
      return { sequence: visitCalls.length };
    }),
  );
  stack.defer(() => visitSpy.mockRestore());

  const client = {
    bots: {
      list: async () => currentBots,
      privateWorkspaces: async () => [],
      listMentionOrigins: async () => ({ origins: [] }),
    },
    tasks: {
      subscribe: (_onChange: unknown, onReady?: () => void) => {
        onReady?.();
        return () => undefined;
      },
    },
  } as unknown as TasksWebRpcClient;

  stack.use(seedTasksWebEnvironmentForTests(envId, client, "enabled"));
  stack.defer(() => {
    registry.dispose();
    resetBotAvatarProximityForTests();
    resetBotOrganizationCacheForTests();
    resetBotsStoreForTests();
    setSidebarCompactForTests(false);
    useUiStateStore.setState({ threadLastVisitedAtById: {} });
  });

  return {
    stack,
    registry,
    visitCalls,
    setShell,
    setProjection,
    setBots: async (nextBots: ReadonlyArray<Bot>) => {
      currentBots = [...nextBots];
      botsChanged();
    },
  };
}

describe("Evie Bot terminal status auto-acknowledgement", () => {
  it("clears stuck Completed/Failed/Blocked sidebar status on entering the Bot's permanent chat and never pre-marks running work", async () => {
    await page.viewport(1280, 800);
    const envId = EnvironmentId.make("local");
    const completedAt = IsoDateTime.make("2026-12-21T08:30:00.000Z");

    const octoDone = makeBot({
      id: "bot:octo-visit",
      name: "八爪码农·小章鱼",
      threadId: "bot-chat:octo-visit",
      latestTaskRun: {
        threadId: ThreadId.make("task-agent-octo-done"),
        status: "completed",
        completedAt,
      },
    });
    const owlRunning = makeBot({
      id: "bot:owl-running",
      name: "鹰眼挑刺·猫头鹰",
      threadId: "bot-chat:owl-running",
      latestTaskRun: {
        threadId: ThreadId.make("task-agent-owl-running"),
        status: "running",
        completedAt: null,
      },
    });

    const harness = setupBotVisitHarness(envId, [octoDone, owlRunning]);
    using _cleanup = harness.stack;
    // Permanent chat updatedAt & lastVisitedAt are older than the background task's completedAt!
    harness.setShell(octoDone.threadId, {
      updatedAt: "2026-12-21T07:00:00.000Z",
      lastVisitedAt: "2026-12-21T07:00:00.000Z",
    });
    harness.setShell(owlRunning.threadId, {
      updatedAt: "2026-12-21T07:00:00.000Z",
      lastVisitedAt: "2026-12-21T07:00:00.000Z",
    });

    const renderView = (openThreadId: ThreadId | null, bots: ReadonlyArray<Bot>) => (
      <RegistryContext.Provider value={harness.registry}>
        <SidebarProvider>
          <TooltipProvider>
            <div className="flex gap-4">
              <div style={{ width: 260 }}>
                <BotsSection lists={[{ environmentId: envId, bots, loaded: true }]} />
              </div>
              {openThreadId !== null ? (
                <BotHeader environmentId={envId} threadId={openThreadId} />
              ) : null}
            </div>
          </TooltipProvider>
        </SidebarProvider>
      </RegistryContext.Provider>
    );

    await using screen = await render(renderView(null, [octoDone, owlRunning]), {
      locale: "zh",
      router: "/",
    });

    // Before entering chat: sidebar row displays `done` (`已完成`) emerald status!
    const getRow = (botId: string) =>
      Array.from(
        screen.container.querySelectorAll<HTMLElement>('[data-testid="sidebar-bot-row"]'),
      ).find((el) => el.dataset.botId === botId)!;

    expect(
      getRow(octoDone.agent.id)
        .querySelector('[data-testid="sidebar-row-status"]')
        ?.getAttribute("data-status"),
    ).toBe("done");
    expect(harness.visitCalls).toEqual([]);

    // Opening a running Bot's chat MUST NOT dispatch a premature `thread.visit`.
    await screen.rerender(renderView(owlRunning.threadId, [octoDone, owlRunning]));
    await expect.element(screen.getByTestId("bot-chat-header-badge")).toBeVisible();
    expect(harness.visitCalls).toEqual([]);

    // Entering octo's permanent chat immediately dispatches `thread.visit(visitedAt = completedAt)`
    // and clears `已完成` back to idle!
    await screen.rerender(renderView(octoDone.threadId, [octoDone, owlRunning]));
    await vi.waitFor(() => {
      expect(harness.visitCalls).toEqual([{ threadId: octoDone.threadId, visitedAt: completedAt }]);
      expect(
        getRow(octoDone.agent.id).querySelector('[data-testid="sidebar-row-status"]'),
      ).toBeNull();
      expect(getRow(octoDone.agent.id).querySelector("[data-evie-bot-row-dot]")).toBeNull();
    });
  });

  it("clears peer Bot sidebar status when viewing its reply in BotConversationOverlay (including live useBots updates) and protects newer unread tasks from historical cards", async () => {
    await page.viewport(1280, 800);
    const envId = EnvironmentId.make("local");
    const runOldId = ThreadId.make("task-agent-old-card");
    const runNewId = ThreadId.make("task-agent-new-card");
    const oldCompletedAt = IsoDateTime.make("2026-12-21T08:10:00.000Z");
    const newCompletedAt = IsoDateTime.make("2026-12-21T08:45:00.000Z");

    const whale = makeBot({
      id: "bot:pm-whale",
      name: "项目经理·小鲸鱼",
      threadId: "bot-chat:pm-whale",
    });
    const staleRunningOcto = makeBot({
      id: "bot:coder-octo",
      name: "八爪码农·小章鱼",
      threadId: "bot-chat:coder-octo",
      latestTaskRun: {
        threadId: runNewId,
        status: "running",
        completedAt: null,
      },
    });
    const liveCompletedOcto = makeBot({
      id: "bot:coder-octo",
      name: "八爪码农·小章鱼",
      threadId: "bot-chat:coder-octo",
      latestTaskRun: {
        threadId: runNewId,
        status: "completed",
        completedAt: newCompletedAt,
      },
    });

    const harness = setupBotVisitHarness(
      envId,
      [whale, liveCompletedOcto],
      [
        {
          threadId: runOldId,
          projection: makeTaskRunProjection(
            runOldId,
            "历史任务：第一版静态草稿",
            "第一版草稿已交付。",
            oldCompletedAt,
          ),
        },
        {
          threadId: runNewId,
          projection: null,
        },
      ],
    );
    using _cleanup = harness.stack;
    harness.setShell(liveCompletedOcto.threadId, {
      updatedAt: "2026-12-21T07:30:00.000Z",
      lastVisitedAt: "2026-12-21T07:30:00.000Z",
    });

    const renderOverlayCase = (targetThreadId: ThreadId) => (
      <RegistryContext.Provider value={harness.registry}>
        <SidebarProvider>
          <TooltipProvider>
            <div className="flex gap-4">
              <div style={{ width: 260 }}>
                <BotsSection
                  lists={[{ environmentId: envId, bots: [whale, liveCompletedOcto], loaded: true }]}
                />
              </div>
              <div className="relative h-80 w-[520px]">
                <BotConversationOverlay
                  conversation={{
                    environmentId: envId,
                    hostThreadId: whale.threadId,
                    targetThreadId,
                    currentBot: whale,
                    // Pass a stale `running` snapshot to prove ConnectedBotThreadDialogue reads live `useBots`!
                    peerBot: staleRunningOcto,
                    peerName: staleRunningOcto.agent.name,
                    direction: "outgoing",
                  }}
                  onClose={() => {}}
                />
              </div>
            </div>
          </TooltipProvider>
        </SidebarProvider>
      </RegistryContext.Provider>
    );

    // 1) Opening an older historical task card (`runOldId !== latestTaskRun.threadId`) MUST NOT clear the newer unread task!
    await using screen = await render(renderOverlayCase(runOldId), {
      locale: "zh",
      router: `/${envId}/${whale.threadId}`,
    });

    await expect.element(screen.getByTestId("bot-dialogue-scroll")).toBeVisible();
    const getOctoRow = () =>
      Array.from(
        screen.container.querySelectorAll<HTMLElement>('[data-testid="sidebar-bot-row"]'),
      ).find((el) => el.dataset.botId === liveCompletedOcto.agent.id)!;

    expect(harness.visitCalls).toEqual([]);
    expect(
      getOctoRow().querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("done");

    // 2) Switching to `runNewId` while its dialogue is still `Loading conversation…` (`projection === null`)
    // MUST NOT prematurely clear the peer Bot's status; once the projection loads, live `useBots` resolves
    // `liveCompletedOcto` (ignoring the stale `running` snapshot) and immediately clears `已完成`!
    await screen.rerender(renderOverlayCase(runNewId));
    expect(harness.visitCalls).toEqual([]);
    expect(
      getOctoRow().querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("done");

    await act(() => {
      harness.setProjection(
        runNewId,
        makeTaskRunProjection(
          runNewId,
          "最新任务：修复侧边栏绿点卡住",
          "热修已完成并通过验证。",
          newCompletedAt,
        ),
      );
    });
    await vi.waitFor(() => {
      expect(harness.visitCalls).toEqual([
        { threadId: liveCompletedOcto.threadId, visitedAt: newCompletedAt },
      ]);
      expect(getOctoRow().querySelector('[data-testid="sidebar-row-status"]')).toBeNull();
    });
  });

  it("defers acknowledgement while visibilityState is hidden, flushes on visibilitychange, and respects manual mark-unread within the same mount", async () => {
    await page.viewport(1280, 800);
    const envId = EnvironmentId.make("local");
    const run1At = IsoDateTime.make("2026-12-21T09:00:00.000Z");
    const run2At = IsoDateTime.make("2026-12-21T09:10:00.000Z");

    let visibility: DocumentVisibilityState = "hidden";
    using _visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => visibility);

    const botRun1 = makeBot({
      id: "bot:dino-release",
      name: "发版护航·小恐龙",
      threadId: "bot-chat:dino-release",
      latestTaskRun: {
        threadId: ThreadId.make("task-agent-dino-1"),
        status: "failed",
        completedAt: run1At,
      },
    });

    const harness = setupBotVisitHarness(envId, [botRun1]);
    using _cleanup = harness.stack;
    harness.setShell(botRun1.threadId, {
      updatedAt: "2026-12-21T08:00:00.000Z",
      lastVisitedAt: "2026-12-21T08:00:00.000Z",
    });

    const renderScreen = (bots: ReadonlyArray<Bot>) => (
      <RegistryContext.Provider value={harness.registry}>
        <SidebarProvider>
          <TooltipProvider>
            <div className="flex gap-4">
              <div style={{ width: 260 }}>
                <BotsSection lists={[{ environmentId: envId, bots, loaded: true }]} />
              </div>
              <BotHeader environmentId={envId} threadId={botRun1.threadId} />
            </div>
          </TooltipProvider>
        </SidebarProvider>
      </RegistryContext.Provider>
    );

    await using screen = await render(renderScreen([botRun1]), {
      locale: "zh",
      router: `/${envId}/${botRun1.threadId}`,
    });

    await expect.element(screen.getByTestId("bot-chat-header-badge")).toBeVisible();
    const getDinoRow = () =>
      screen.container.querySelector<HTMLElement>('[data-testid="sidebar-bot-row"]')!;

    // 1) Hidden document: does NOT mark visited early; failed badge stays visible.
    expect(harness.visitCalls).toEqual([]);
    expect(
      getDinoRow().querySelector('[data-testid="sidebar-row-status"]')?.getAttribute("data-status"),
    ).toBe("failed");

    // 2) Tab becomes visible -> `visibilitychange` fires `thread.visit` once and clears `failed`!
    await act(() => {
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await vi.waitFor(() => {
      expect(harness.visitCalls).toEqual([{ threadId: botRun1.threadId, visitedAt: run1At }]);
      expect(getDinoRow().querySelector('[data-testid="sidebar-row-status"]')).toBeNull();
    });

    // 3) User manually selects "Mark as unread" while still mounted in the chat (`lastVisitedAt` rewinds):
    // must NOT be overwritten by an immediate auto-visit loop!
    await act(() => {
      harness.setShell(botRun1.threadId, {
        updatedAt: "2026-12-21T08:00:00.000Z",
        lastVisitedAt: "2026-12-21T08:00:00.000Z",
      });
    });
    await vi.waitFor(() => {
      expect(
        getDinoRow()
          .querySelector('[data-testid="sidebar-row-status"]')
          ?.getAttribute("data-status"),
      ).toBe("failed");
    });
    expect(harness.visitCalls).toHaveLength(1);

    // 4) A newer background task run finishes (`run2At > run1At`) while viewing -> acknowledged cleanly!
    const botRun2: Bot = {
      ...botRun1,
      latestTaskRun: {
        threadId: ThreadId.make("task-agent-dino-2"),
        status: "completed",
        completedAt: run2At,
      },
    };
    await act(async () => {
      await harness.setBots([botRun2]);
    });
    await screen.rerender(renderScreen([botRun2]));
    await vi.waitFor(() => {
      expect(harness.visitCalls).toEqual([
        { threadId: botRun1.threadId, visitedAt: run1At },
        { threadId: botRun1.threadId, visitedAt: run2At },
      ]);
      expect(getDinoRow().querySelector('[data-testid="sidebar-row-status"]')).toBeNull();
    });
  });
});
