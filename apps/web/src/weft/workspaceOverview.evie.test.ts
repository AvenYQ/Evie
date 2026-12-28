import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import {
  getDedicatedAssistModelSelection,
  resetEvieAssistConfig,
  setDedicatedAssistModelSelection,
} from "./evieAssistConfig";
import {
  addEvieTodo,
  clearCompletedEvieTodos,
  getEvieTodosSnapshot,
  removeEvieTodo,
  resetEvieTodosForTests,
  toggleEvieTodo,
  updateEvieTodo,
} from "./evieTodoStore";
import { resolveWeftMessages } from "./i18n";
import {
  buildTriageFingerprint,
  buildTriagePromptMemory,
  extractDecisionCardModel,
  extractInferredDecisionPrompt,
  resolveOverviewThreadPriority,
} from "./overviewTriage.logic";
import {
  addOverviewTriageRule,
  clearLearnedTriageMemory,
  clearManualThreadPriority,
  getOverviewTriageState,
  resetOverviewTriageStateForTests,
  saveAiTriageResult,
  setManualThreadPriority,
} from "./overviewTriageStore";
import {
  getDeviceLastRoute,
  isGlobalCrossDevicePathname,
  isSavedDeviceRouteStillValid,
  recordDeviceLastRoute,
  resetDeviceLastRoutesForTests,
  resolveDeviceActivityDots,
  resolveDeviceProjectSettingsTarget,
  resolveEnvironmentIdFromLocation,
  resolveSidebarDeviceSplit,
} from "./sidebarDeviceSplit";
import { buildSidebarProjectSnapshots } from "../sidebarProjectGrouping";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { DraftId } from "../composerDraftStore";
import {
  ensureThreadRecap,
  getCachedThreadRecap,
  resetThreadRecapStoreForTests,
} from "./threadRecapStore";
import { setEvieAssistTransportForTest } from "./evieAssistClient";
import {
  buildWorkspaceOverviewSnapshot,
  canRowQuickSettle,
  canStageSettle,
  classifyOverviewThread,
  computeOverviewNavCounts,
  extractProjectionLiveSummary,
  extractShellActivityLine,
  formatCompactAge,
  formatElapsedClock,
  groupDoneThreadsByTime,
  resolveDoneThreadTimestamp,
  resolveOverviewProvider,
  resolveOverviewSelectionKey,
  resolveSelectionAfterRemoval,
  sortDoneThreads,
  type OverviewThreadItem,
} from "./workspaceOverview.logic";

function makeProject(
  environmentId: string,
  id: string,
  title: string,
  options?: { isScratch?: true },
): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make(environmentId),
    title,
    workspaceRoot: `/repos/${title}`,
    ...(options?.isScratch ? { isScratch: true as const } : {}),
    repositoryIdentity: {
      canonicalKey: `github.com/acme/${title.toLowerCase()}`,
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: `https://github.com/acme/${title.toLowerCase()}.git`,
      },
      displayName: `acme/${title.toLowerCase()}`,
      provider: SourceControlProviderKind.make("github"),
      owner: "acme",
      name: title.toLowerCase(),
    },
    defaultModelSelection: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebarDeviceSplit", () => {
  it("stays unsplit when only the primary device exists", () => {
    const primary = EnvironmentId.make("env-mini");
    const split = resolveSidebarDeviceSplit({
      environments: [
        { environmentId: primary, label: "Mac mini", connection: { phase: "connected" } as never },
      ],
      primaryEnvironmentId: primary,
      machineById: new Map<EnvironmentId, EnvironmentMachineKind>([[primary, "mac-mini"]]),
      projects: [],
      threads: [],
    });

    expect(split.isSplit).toBe(false);
    expect(split.primaryDevice?.label).toBe("Mac mini");
    expect(split.remoteDevices).toEqual([]);
  });

  it("splits primary on top and remote devices below in stable order", () => {
    const mini = EnvironmentId.make("env-mini");
    const mbp = EnvironmentId.make("env-mbp");
    const vps = EnvironmentId.make("env-vps");
    const split = resolveSidebarDeviceSplit({
      environments: [
        { environmentId: mini, label: "Mac mini", connection: { phase: "connected" } as never },
        { environmentId: mbp, label: "MacBook Pro", connection: { phase: "connected" } as never },
        { environmentId: vps, label: "Linux VPS", connection: { phase: "disconnected" } as never },
      ],
      primaryEnvironmentId: mini,
      machineById: new Map<EnvironmentId, EnvironmentMachineKind>([
        [mini, "mac-mini"],
        [mbp, "laptop"],
        [vps, "linux"],
      ]),
      projects: [],
      threads: [],
    });

    expect(split.isSplit).toBe(true);
    expect(split.primaryDevice).toMatchObject({
      environmentId: mini,
      label: "Mac mini",
      primary: true,
      status: "online",
    });
    expect(split.remoteDevices.map((d) => [d.label, d.status])).toEqual([
      ["MacBook Pro", "online"],
      ["Linux VPS", "offline"],
    ]);
    expect(split.allDevices.map((d) => [d.label, d.primary, d.status])).toEqual([
      ["Mac mini", true, "online"],
      ["MacBook Pro", false, "online"],
      ["Linux VPS", false, "offline"],
    ]);
  });

  it("classifies global routes, resolves route environments, remembers last routes, and validates saved routes", () => {
    resetDeviceLastRoutesForTests();
    const mini = EnvironmentId.make("env-mini");
    const mbp = EnvironmentId.make("env-mbp");
    const known = new Set<string>([mini, mbp]);

    expect(isGlobalCrossDevicePathname("/")).toBe(true);
    expect(isGlobalCrossDevicePathname("/overview")).toBe(true);
    expect(isGlobalCrossDevicePathname("/todos")).toBe(true);
    expect(isGlobalCrossDevicePathname("/settings/general")).toBe(true);
    expect(isGlobalCrossDevicePathname(`/${mbp}/bot-chat:chief`)).toBe(false);
    expect(isGlobalCrossDevicePathname("/rooms")).toBe(false);
    expect(isGlobalCrossDevicePathname("/draft/d-1")).toBe(false);

    expect(
      resolveEnvironmentIdFromLocation({
        pathname: `/${mbp}/bot-chat:chief`,
        search: {},
        knownEnvironmentIds: known,
      }),
    ).toBe(mbp);
    expect(
      resolveEnvironmentIdFromLocation({
        pathname: "/rooms",
        search: { environment: mini, room: "room-doc" },
        knownEnvironmentIds: known,
      }),
    ).toBe(mini);
    expect(
      resolveEnvironmentIdFromLocation({
        pathname: "/draft/d-42",
        search: {},
        knownEnvironmentIds: known,
        resolveDraftEnvironment: (draftId) => (draftId === ("d-42" as DraftId) ? mini : null),
      }),
    ).toBe(mini);
    expect(
      resolveEnvironmentIdFromLocation({
        pathname: "/overview",
        search: {},
        knownEnvironmentIds: known,
      }),
    ).toBeNull();

    recordDeviceLastRoute(mbp, { pathname: `/${mbp}/bot-chat:chief`, searchStr: "" });
    expect(getDeviceLastRoute(mbp)).toEqual({
      pathname: `/${mbp}/bot-chat:chief`,
      searchStr: "",
    });

    const threadIds = new Set<string>(["t-live"]);
    expect(
      isSavedDeviceRouteStillValid({
        route: { pathname: `/${mbp}/bot-chat:chief`, searchStr: "" },
        environmentId: mbp,
        threadIds,
        hasDraft: () => false,
      }),
    ).toBe(true);
    expect(
      isSavedDeviceRouteStillValid({
        route: { pathname: `/${mbp}/t-live`, searchStr: "" },
        environmentId: mbp,
        threadIds,
        hasDraft: () => false,
      }),
    ).toBe(true);
    expect(
      isSavedDeviceRouteStillValid({
        route: { pathname: `/${mbp}/t-deleted`, searchStr: "" },
        environmentId: mbp,
        threadIds,
        hasDraft: () => false,
      }),
    ).toBe(false);
    expect(
      isSavedDeviceRouteStillValid({
        route: { pathname: "/rooms", searchStr: `?environment=${mini}&room=r1` },
        environmentId: mini,
        threadIds,
        hasDraft: () => false,
      }),
    ).toBe(true);
    expect(
      isSavedDeviceRouteStillValid({
        route: { pathname: "/rooms", searchStr: `?environment=${mbp}&room=r1` },
        environmentId: mini,
        threadIds,
        hasDraft: () => false,
      }),
    ).toBe(false);
    expect(
      isSavedDeviceRouteStillValid({
        route: { pathname: "/draft/d-live", searchStr: "" },
        environmentId: mini,
        threadIds,
        hasDraft: (draftId) => draftId === ("d-live" as DraftId),
      }),
    ).toBe(true);
    expect(
      isSavedDeviceRouteStillValid({
        route: { pathname: "/draft/d-gone", searchStr: "" },
        environmentId: mini,
        threadIds,
        hasDraft: () => false,
      }),
    ).toBe(false);
    resetDeviceLastRoutesForTests();
  });

  it("maps device-separated sidebar project folders back to logical settings keys and scopes to the clicked machine", () => {
    const mbp = EnvironmentId.make("env-mbp");
    const mini = EnvironmentId.make("env-mini");
    const mbpEvie = makeProject(mbp, "proj-mbp-evie", "Evie");
    const miniEvie = makeProject(mini, "proj-mini-evie", "Evie");
    const projects = [mbpEvie, miniEvie];
    const userGroupingSettings = selectProjectGroupingSettings(DEFAULT_CLIENT_SETTINGS);

    const resolveMessage = ((value: unknown) => String(value)) as never;
    const [separatedMbpGroup] = buildSidebarProjectSnapshots(
      {
        projects,
        groupScratchProjects: false,
        settings: {
          ...userGroupingSettings,
          sidebarProjectGroupingMode: "separate",
          sidebarProjectGroupingOverrides: {},
        },
        primaryEnvironmentId: mbp,
        resolveEnvironmentLabel: () => null,
      },
      resolveMessage,
    ).filter((group) => group.environmentId === mbp);

    const settingsGroups = buildSidebarProjectSnapshots(
      {
        projects,
        settings: userGroupingSettings,
        primaryEnvironmentId: mbp,
        resolveEnvironmentLabel: () => null,
      },
      resolveMessage,
    );

    expect(separatedMbpGroup).toBeDefined();
    expect(settingsGroups.map((g) => g.projectKey)).not.toContain(separatedMbpGroup!.projectKey);

    const target = resolveDeviceProjectSettingsTarget({
      group: separatedMbpGroup!,
      settings: userGroupingSettings,
      projects,
      primaryEnvironmentId: mbp,
      scopeToMachine: true,
    });
    expect(settingsGroups.map((g) => g.projectKey)).toContain(target.projectKey);
    expect(target.machine).toBe(mbp);
  });
});

describe("evieTodoStore", () => {
  beforeEach(() => {
    resetEvieTodosForTests();
  });

  it("adds, updates, toggles, links threads, and clears completed items", () => {
    const ref = {
      environmentId: EnvironmentId.make("env-mini"),
      projectId: ProjectId.make("proj-pane"),
    };
    const first = addEvieTodo({
      title: "  Ship sidebar split  ",
      note: "Verify mobile",
      projectRef: ref,
    });
    expect(first).not.toBeNull();
    expect(first?.title).toBe("Ship sidebar split");
    expect(first?.note).toBe("Verify mobile");
    expect(first?.projectRef).toEqual(ref);

    const blank = addEvieTodo({ title: "   " });
    expect(blank).toBeNull();

    const second = addEvieTodo({ title: "Clean old themes" })!;
    expect(getEvieTodosSnapshot().map((item) => item.id)).toEqual([second.id, first!.id]);

    updateEvieTodo(first!.id, {
      title: "Ship sidebar v2",
      linkedThreadRef: {
        environmentId: ref.environmentId,
        threadId: ThreadId.make("thread-1"),
      },
    });
    expect(getEvieTodosSnapshot().find((item) => item.id === first!.id)?.title).toBe(
      "Ship sidebar v2",
    );
    expect(
      getEvieTodosSnapshot().find((item) => item.id === first!.id)?.linkedThreadRef?.threadId,
    ).toBe("thread-1");

    toggleEvieTodo(second.id);
    expect(getEvieTodosSnapshot().find((item) => item.id === second.id)?.completed).toBe(true);

    clearCompletedEvieTodos();
    expect(getEvieTodosSnapshot().map((item) => item.id)).toEqual([first!.id]);

    removeEvieTodo(first!.id);
    expect(getEvieTodosSnapshot()).toEqual([]);
  });
});

describe("workspaceOverview.logic", () => {
  it("classifies urgency accurately and separates same-name repos by physical device", () => {
    const mini = EnvironmentId.make("env-mini");
    const mbp = EnvironmentId.make("env-mbp");
    const devices = resolveSidebarDeviceSplit({
      environments: [
        { environmentId: mini, label: "Mac mini", connection: { phase: "connected" } as never },
        { environmentId: mbp, label: "MacBook Pro", connection: { phase: "connected" } as never },
      ],
      primaryEnvironmentId: mini,
      machineById: new Map<EnvironmentId, EnvironmentMachineKind>([
        [mini, "mac-mini"],
        [mbp, "laptop"],
      ]),
      projects: [],
      threads: [],
    }).allDevices;

    const miniPane = makeProject("env-mini", "p-pane", "Pane");
    const mbpPane = makeProject("env-mbp", "p-pane", "Pane");
    const miniIdle = makeProject("env-mini", "p-idle", "Docs");

    const approvalThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-approval"),
      projectId: miniPane.id,
      title: "Deploy release",
      hasPendingApprovals: true,
    });
    const workingThread = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("t-working"),
      projectId: mbpPane.id,
      title: "Refactor renderer",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        status: "running",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
    });
    const settledWorking = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-settled"),
      projectId: miniPane.id,
      title: "Old settled run",
      hasPendingApprovals: true,
      settledOverride: "settled",
    });
    const botClaimed = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-bot"),
      projectId: miniPane.id,
      title: "Bot chat",
      hasPendingApprovals: true,
    });
    const idleThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-idle"),
      projectId: miniIdle.id,
      title: "Quiet doc tweak",
    });

    const allThreads = [approvalThread, workingThread, settledWorking, botClaimed, idleThread];
    const claimed = new Set([`${mini}:${botClaimed.id}`]);

    expect(classifyOverviewThread(approvalThread, {})).toBe("approval");
    expect(classifyOverviewThread(workingThread, {})).toBe("working");
    expect(classifyOverviewThread(idleThread, {})).toBe("idle");

    const navCounts = computeOverviewNavCounts({
      threads: allThreads,
      delegatedUnderParent: new Set(),
      claimedThreadKeys: claimed,
      localLastVisitedAtById: {},
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(navCounts).toEqual({
      attention: 1,
      working: 1,
      unread: 0,
      open: 1,
      needsYou: 1,
      totalActive: 2,
      totalOpen: 3,
    });
    expect(navCounts.totalActive).toBe(navCounts.needsYou + navCounts.working);

    const activeSnapshot = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [miniPane, mbpPane, miniIdle],
      threads: allThreads,
      delegatedUnderParent: new Set(),
      claimedThreadKeys: claimed,
      localLastVisitedAtById: {},
      filter: "active",
      deviceFilter: "all",
      nowIso: "2026-12-14T10:05:00.000Z",
    });

    expect(activeSnapshot.attentionItems.map((i) => i.thread.id)).toEqual([approvalThread.id]);
    expect(activeSnapshot.deviceSections).toHaveLength(2);
    expect(activeSnapshot.deviceSections[0]!.device.label).toBe("Mac mini");
    expect(activeSnapshot.deviceSections[0]!.projectCards.map((c) => c.key)).toEqual([
      `${mini}:${miniPane.id}`,
    ]);
    expect(activeSnapshot.deviceSections[1]!.device.label).toBe("MacBook Pro");
    expect(activeSnapshot.deviceSections[1]!.projectCards.map((c) => c.key)).toEqual([
      `${mbp}:${mbpPane.id}`,
    ]);

    const allProjectsSnapshot = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [miniPane, mbpPane, miniIdle],
      threads: allThreads,
      delegatedUnderParent: new Set(),
      claimedThreadKeys: claimed,
      localLastVisitedAtById: {},
      filter: "all-projects",
      deviceFilter: mini,
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(allProjectsSnapshot.deviceSections).toHaveLength(1);
    expect(allProjectsSnapshot.deviceSections[0]!.projectCards.map((c) => c.project.title)).toEqual(
      ["Pane", "Docs"],
    );
    expect(activeSnapshot.idleItems.map((i) => i.thread.id)).toEqual([idleThread.id]);
    // Stale already-read idle threads are excluded from Needs you and All active queues.
    expect(activeSnapshot.needsYouItems.map((i) => i.thread.id)).toEqual([approvalThread.id]);
    expect(activeSnapshot.workingItems.map((i) => i.thread.id)).toEqual([workingThread.id]);
    // Default bucket ("all") shows needs-you followed by running tasks, matching sidebar badge count.
    expect(activeSnapshot.orderedQueueItems.map((i) => i.thread.id)).toEqual([
      approvalThread.id,
      workingThread.id,
    ]);
    expect(activeSnapshot.activeCountByDeviceId).toEqual({
      [mini]: 1,
      [mbp]: 1,
    });
    expect(activeSnapshot.openCountByDeviceId).toEqual({
      [mini]: 2,
      [mbp]: 1,
    });
    expect(activeSnapshot.needsYouCountByDeviceId).toEqual({
      [mini]: 1,
      [mbp]: 0,
    });
    expect(activeSnapshot.workingCountByDeviceId).toEqual({
      [mini]: 0,
      [mbp]: 1,
    });

    const needsYouBucketSnapshot = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [miniPane, mbpPane, miniIdle],
      threads: allThreads,
      delegatedUnderParent: new Set(),
      claimedThreadKeys: claimed,
      localLastVisitedAtById: {},
      filter: "active",
      bucket: "needs-you",
      deviceFilter: "all",
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(needsYouBucketSnapshot.orderedQueueItems.map((i) => i.thread.id)).toEqual([
      approvalThread.id,
    ]);

    const workingBucketSnapshot = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [miniPane, mbpPane, miniIdle],
      threads: allThreads,
      delegatedUnderParent: new Set(),
      claimedThreadKeys: claimed,
      localLastVisitedAtById: {},
      filter: "active",
      bucket: "working",
      deviceFilter: "all",
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(workingBucketSnapshot.orderedQueueItems.map((i) => i.thread.id)).toEqual([
      workingThread.id,
    ]);
  });

  it("retains reviewed unseen completions until settled and pins a replied Needs-you thread while running", () => {
    const mini = EnvironmentId.make("env-mini");
    const devices = resolveSidebarDeviceSplit({
      environments: [
        { environmentId: mini, label: "Mac mini", connection: { phase: "connected" } as never },
      ],
      primaryEnvironmentId: mini,
      machineById: new Map<EnvironmentId, EnvironmentMachineKind>([[mini, "mac-mini"]]),
      projects: [],
      threads: [],
    }).allDevices;
    const proj = makeProject("env-mini", "p-1", "Evie");

    const finishedThread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-finished"),
      projectId: proj.id,
      title: "Finished run",
      lastVisitedAt: "2026-12-14T09:50:00.000Z",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        status: "completed",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-fin"),
        status: "completed",
        requestedAt: "2026-12-14T09:50:00.000Z",
        startedAt: "2026-12-14T09:50:01.000Z",
        completedAt: "2026-12-14T10:00:00.000Z",
        assistantMessageId: MessageId.make("msg-fin"),
      },
    });
    const finishedKey = `${mini}:${finishedThread.id}`;

    // 1. Before visiting, finishedThread is unread and reported in nextReviewedKeys.
    const initial = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [proj],
      threads: [finishedThread],
      delegatedUnderParent: new Set(),
      claimedThreadKeys: new Set(),
      localLastVisitedAtById: {},
      filter: "active",
      bucket: "all",
      deviceFilter: "all",
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(initial.unreadItems.map((i) => i.thread.id)).toEqual([finishedThread.id]);
    expect(initial.nextReviewedKeys).toEqual([finishedKey]);

    // 2. After Split Inbox opens it and ThreadVisitWatermark marks it visited, retaining it in
    // sessionReviewedKeys keeps it visible in unreadItems so the user can review and mark Done.
    const visitedFinishedThread = {
      ...finishedThread,
      lastVisitedAt: "2026-12-14T10:01:00.000Z",
    };
    const afterVisit = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [proj],
      threads: [visitedFinishedThread],
      delegatedUnderParent: new Set(),
      claimedThreadKeys: new Set(),
      localLastVisitedAtById: { [finishedKey]: "2026-12-14T10:01:00.000Z" },
      filter: "active",
      bucket: "all",
      deviceFilter: "all",
      retainedReviewedKeys: new Set(initial.nextReviewedKeys),
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(afterVisit.unreadItems.map((i) => i.thread.id)).toEqual([finishedThread.id]);
    expect(afterVisit.orderedQueueItems.map((i) => i.thread.id)).toEqual([finishedThread.id]);

    // 3. On a fresh Overview visit (empty retainedReviewedKeys), the already-visited thread is gone.
    const freshVisit = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [proj],
      threads: [visitedFinishedThread],
      delegatedUnderParent: new Set(),
      claimedThreadKeys: new Set(),
      localLastVisitedAtById: { [finishedKey]: "2026-12-14T10:01:00.000Z" },
      filter: "active",
      bucket: "all",
      deviceFilter: "all",
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(freshVisit.orderedQueueItems).toEqual([]);

    // 4. In Needs-you bucket, replying to the focused thread turns it into working, yet pinning its
    // key keeps it in orderedQueueItems so the right-hand stage never teleports away.
    const nowWorking = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-replied"),
      projectId: proj.id,
      title: "Replied thread",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        status: "running",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-14T10:02:00.000Z",
      },
    });
    const otherApproval = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-other"),
      projectId: proj.id,
      title: "Other approval",
      hasPendingApprovals: true,
    });
    const repliedKey = `${mini}:${nowWorking.id}`;
    const pinnedSnapshot = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [proj],
      threads: [nowWorking, otherApproval],
      delegatedUnderParent: new Set(),
      claimedThreadKeys: new Set(),
      localLastVisitedAtById: {},
      filter: "active",
      bucket: "needs-you",
      deviceFilter: "all",
      pinnedNeedsYouKey: repliedKey,
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(pinnedSnapshot.pinnedWorkingItem?.key).toBe(repliedKey);
    expect(pinnedSnapshot.orderedQueueItems.map((i) => i.key)).toEqual([
      `${mini}:${otherApproval.id}`,
      repliedKey,
    ]);
    expect(pinnedSnapshot.counts.needsYou).toBe(1);
    expect(pinnedSnapshot.counts.working).toBe(1);
    expect(pinnedSnapshot.counts.totalActive).toBe(2);
  });

  it("normalizes provider families and builds honest cross-filter project/provider options", () => {
    const mini = EnvironmentId.make("env-mini");
    const devices = resolveSidebarDeviceSplit({
      environments: [
        { environmentId: mini, label: "Mac mini", connection: { phase: "connected" } as never },
      ],
      primaryEnvironmentId: mini,
      machineById: new Map<EnvironmentId, EnvironmentMachineKind>([[mini, "mac-mini"]]),
      projects: [],
      threads: [],
    }).allDevices;

    const projAlpha = makeProject("env-mini", "p-alpha", "Alpha");
    const projBeta = makeProject("env-mini", "p-beta", "Beta");

    const tClaudeAlpha = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-claude-a"),
      projectId: projAlpha.id,
      title: "Claude on Alpha",
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      hasPendingApprovals: true,
    });
    const tCodexAlpha = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-codex-a"),
      projectId: projAlpha.id,
      title: "Codex on Alpha",
      providerInstanceId: ProviderInstanceId.make("codex"),
      hasPendingApprovals: true,
    });
    const tCodexBeta = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-codex-b"),
      projectId: projBeta.id,
      title: "Codex on Beta",
      providerInstanceId: ProviderInstanceId.make("codex"),
      hasPendingApprovals: true,
    });
    const tAntigravityBeta = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-agy-b"),
      projectId: projBeta.id,
      title: "Antigravity on Beta",
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      hasPendingApprovals: true,
    });

    expect(resolveOverviewProvider(tClaudeAlpha)).toEqual({ id: "claude", label: "Claude" });
    expect(resolveOverviewProvider(tCodexAlpha)).toEqual({ id: "codex", label: "Codex" });
    expect(resolveOverviewProvider(tAntigravityBeta)).toEqual({
      id: "antigravity",
      label: "Antigravity",
    });
    expect(
      resolveOverviewProvider({
        providerInstanceId: ProviderInstanceId.make("pi-cli"),
        runtime: null,
      }),
    ).toEqual({ id: "pi", label: "Pi" });
    expect(
      resolveOverviewProvider({
        providerInstanceId: ProviderInstanceId.make("myCustom_agent"),
        runtime: null,
      }),
    ).toEqual({ id: "mycustom_agent", label: "My Custom Agent" });

    const allThreads = [tClaudeAlpha, tCodexAlpha, tCodexBeta, tAntigravityBeta];

    // Filtering by provider=codex narrows rows while keeping both projects visible in project options
    // and keeping all providers visible in provider options.
    const byProvider = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [projAlpha, projBeta],
      threads: allThreads,
      delegatedUnderParent: new Set(),
      claimedThreadKeys: new Set(),
      localLastVisitedAtById: {},
      filter: "active",
      bucket: "needs-you",
      deviceFilter: "all",
      providerFilter: "codex",
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(byProvider.orderedQueueItems.map((i) => i.thread.id)).toEqual([
      tCodexAlpha.id,
      tCodexBeta.id,
    ]);
    expect(byProvider.projectFilterOptions.map((o) => [o.title, o.count])).toEqual([
      ["Alpha", 1],
      ["Beta", 1],
    ]);
    expect(byProvider.providerFilterOptions.map((o) => [o.id, o.count])).toEqual([
      ["codex", 2],
      ["antigravity", 1],
      ["claude", 1],
    ]);

    // Filtering by project=Alpha narrows provider counts to Alpha's two providers (Claude + Codex).
    const byProject = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [projAlpha, projBeta],
      threads: allThreads,
      delegatedUnderParent: new Set(),
      claimedThreadKeys: new Set(),
      localLastVisitedAtById: {},
      filter: "active",
      bucket: "needs-you",
      deviceFilter: "all",
      projectFilter: `${mini}:${projAlpha.id}`,
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(byProject.orderedQueueItems.map((i) => i.thread.id)).toEqual([
      tClaudeAlpha.id,
      tCodexAlpha.id,
    ]);
    expect(byProject.providerFilterOptions.map((o) => [o.id, o.count])).toEqual([
      ["claude", 1],
      ["codex", 1],
    ]);
  });

  it("exposes settle eligibility and advances selection to immediate neighbor on settle", () => {
    expect(canRowQuickSettle("unread")).toBe(true);
    expect(canRowQuickSettle("idle")).toBe(true);
    expect(canRowQuickSettle("failed")).toBe(true);
    expect(canRowQuickSettle("working")).toBe(false);
    expect(canRowQuickSettle("approval")).toBe(false);
    expect(canStageSettle("working")).toBe(false);
    expect(canStageSettle("idle")).toBe(true);
    expect(canStageSettle("failed")).toBe(true);
    expect(canStageSettle("approval")).toBe(true);

    const mini = EnvironmentId.make("env-mini");
    const device = {
      environmentId: mini,
      label: "Mac mini",
      machine: "mac-mini" as const,
      primary: true,
      status: "online" as const,
    };
    const mk = (id: string, urgency: OverviewThreadItem["urgency"]): OverviewThreadItem => ({
      key: `${mini}:${id}`,
      thread: makeThreadFixture({
        environmentId: mini,
        id: ThreadId.make(id),
        projectId: ProjectId.make("p-1"),
        title: id,
      }),
      urgency,
      project: null,
      device,
      workingStartedAt: null,
      sortTimestampMs: 1000,
    });
    const workA = mk("work-a", "working");
    const idleB = mk("idle-b", "idle");
    const idleC = mk("idle-c", "idle");
    const orderedItems = [workA, idleB, idleC];

    // Settling a middle item advances to its next neighbor instead of jumping to queue head.
    expect(
      resolveSelectionAfterRemoval({
        removedKey: idleB.key,
        currentSelectedKey: idleB.key,
        orderedItems,
      }),
    ).toEqual({ key: idleC.key, followAttention: false, index: 1 });

    // Settling the last item steps back to the previous neighbor.
    expect(
      resolveSelectionAfterRemoval({
        removedKey: idleC.key,
        currentSelectedKey: idleC.key,
        orderedItems,
      }),
    ).toEqual({ key: idleB.key, followAttention: false, index: 1 });

    // Settling a non-selected item leaves current focus untouched.
    expect(
      resolveSelectionAfterRemoval({
        removedKey: idleC.key,
        currentSelectedKey: workA.key,
        orderedItems,
      }),
    ).toBeNull();
  });

  it("derives split-inbox selection with attention auto-advance and working-focus preservation", () => {
    const mini = EnvironmentId.make("env-mini");
    const device = {
      environmentId: mini,
      label: "Mac mini",
      machine: "mac-mini" as const,
      primary: true,
      status: "online" as const,
    };
    const mkItem = (id: string, urgency: OverviewThreadItem["urgency"]): OverviewThreadItem => ({
      key: `${mini}:${id}`,
      thread: makeThreadFixture({
        environmentId: mini,
        id: ThreadId.make(id),
        projectId: ProjectId.make("p-1"),
        title: id,
      }),
      urgency,
      project: null,
      device,
      workingStartedAt: null,
      sortTimestampMs: 1000,
    });

    const attA = mkItem("att-a", "approval");
    const attB = mkItem("att-b", "input");
    const workC = mkItem("work-c", "working");
    const doneD = mkItem("done-d", "unread");

    // Empty queue → null.
    expect(
      resolveOverviewSelectionKey({ selection: null, attentionItems: [], orderedItems: [] }),
    ).toBeNull();

    // Default (no explicit pick) picks top of ordered queue.
    expect(
      resolveOverviewSelectionKey({
        selection: null,
        attentionItems: [attA, attB],
        orderedItems: [attA, attB, workC],
      }),
    ).toBe(attA.key);

    // Explicit attention pick stays put while still awaiting.
    expect(
      resolveOverviewSelectionKey({
        selection: { key: attB.key, followAttention: true },
        attentionItems: [attA, attB],
        orderedItems: [attA, attB, workC],
      }),
    ).toBe(attB.key);

    // Replying/approving the open thread moves it to working inside orderedItems,
    // and selection stays locked on it instead of yanking the user away.
    expect(
      resolveOverviewSelectionKey({
        selection: { key: attB.key, followAttention: true },
        attentionItems: [attA],
        orderedItems: [attA, workC, attB],
      }),
    ).toBe(attB.key);

    // Once the open thread actually leaves orderedItems (e.g. settled), fall back to queue head.
    expect(
      resolveOverviewSelectionKey({
        selection: { key: attB.key, followAttention: true },
        attentionItems: [],
        orderedItems: [workC, doneD],
      }),
    ).toBe(workC.key);

    // Explicit focus on a working item is NOT yanked when a new approval arrives on top.
    expect(
      resolveOverviewSelectionKey({
        selection: { key: workC.key, followAttention: false },
        attentionItems: [attA],
        orderedItems: [attA, workC, doneD],
      }),
    ).toBe(workC.key);

    // When the focused item leaves the bucket (e.g. user replied and it moved to working),
    // advance to the item now occupying its former slot index instead of jumping back to index 0.
    const idleE = mkItem("idle-e", "idle");
    const idleF = mkItem("idle-f", "idle");
    expect(
      resolveOverviewSelectionKey({
        selection: { key: doneD.key, followAttention: false, index: 1 },
        attentionItems: [],
        orderedItems: [workC, idleE, idleF],
      }),
    ).toBe(idleE.key);

    // When the focused last item leaves the bucket, clamp to the new last item.
    expect(
      resolveOverviewSelectionKey({
        selection: { key: idleF.key, followAttention: false, index: 2 },
        attentionItems: [],
        orderedItems: [workC, idleE],
      }),
    ).toBe(idleE.key);
  });

  it("formats elapsed clocks and compact ages accurately in EN and ZH", () => {
    const en = resolveWeftMessages("en");
    const zh = resolveWeftMessages("zh");
    const baseMs = Date.parse("2026-12-14T10:00:00.000Z");

    expect(formatElapsedClock(null, baseMs)).toBeNull();
    expect(formatElapsedClock("not-a-date", baseMs)).toBeNull();
    expect(formatElapsedClock("2026-12-14T10:00:05.000Z", baseMs)).toBe("00:00");
    expect(formatElapsedClock("2026-12-14T09:55:28.000Z", baseMs)).toBe("04:32");
    expect(formatElapsedClock("2026-12-14T08:57:51.000Z", baseMs)).toBe("1:02:09");

    expect(formatCompactAge(0, baseMs, en)).toBe("");
    expect(formatCompactAge(baseMs - 20_000, baseMs, en)).toBe("now");
    expect(formatCompactAge(baseMs - 20_000, baseMs, zh)).toBe("刚刚");
    expect(formatCompactAge(baseMs - 5 * 60_000, baseMs, en)).toBe("5m");
    expect(formatCompactAge(baseMs - 5 * 60_000, baseMs, zh)).toBe("5分");
    expect(formatCompactAge(baseMs - 3 * 3_600_000, baseMs, en)).toBe("3h");
    expect(formatCompactAge(baseMs - 3 * 3_600_000, baseMs, zh)).toBe("3时");
    expect(formatCompactAge(baseMs - 2 * 86_400_000, baseMs, en)).toBe("2d");
    expect(formatCompactAge(baseMs - 2 * 86_400_000, baseMs, zh)).toBe("2天");
  });

  it("extracts localized shell activity lines across urgency and goal/subagent signals", () => {
    const en = resolveWeftMessages("en");
    const zh = resolveWeftMessages("zh");
    const mini = EnvironmentId.make("env-mini");

    const subApproval = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-sub-app"),
      projectId: ProjectId.make("p-1"),
      pendingSubagentRequest: "approval",
    });
    expect(extractShellActivityLine(subApproval, "approval", en)).toBe(
      "Subagent awaiting approval",
    );
    expect(extractShellActivityLine(subApproval, "approval", zh)).toBe("子智能体等待审批放行");

    const goalWorking = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-goal"),
      projectId: ProjectId.make("p-1"),
      goal: { objective: "Verify `overview` multi-theme CSS", status: "active" },
    });
    expect(extractShellActivityLine(goalWorking, "working", en)).toBe(
      "Verify overview multi-theme CSS",
    );

    const swarmWorking = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-swarm"),
      projectId: ProjectId.make("p-1"),
      runningSubagentCount: 3,
    });
    expect(extractShellActivityLine(swarmWorking, "working", en)).toBe("3 subagents working");
    expect(extractShellActivityLine(swarmWorking, "working", zh)).toBe("3 个子智能体并行协作中");

    const planUnread = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-plan"),
      projectId: ProjectId.make("p-1"),
      hasActionableProposedPlan: true,
    });
    expect(extractShellActivityLine(planUnread, "unread", zh)).toBe("已生成执行计划，待确认");
  });

  it("extracts projection live verbs, latest assistant text, and diff totals", () => {
    const en = resolveWeftMessages("en");
    const runId = RunId.make("run-1");
    const baseProjection = {
      thread: makeThreadFixture({
        environmentId: EnvironmentId.make("env-mini"),
        id: ThreadId.make("t-live"),
        projectId: ProjectId.make("p-1"),
      }),
      runs: [{ id: runId }],
      turnItems: [
        {
          id: TurnItemId.make("i-1"),
          runId,
          type: "assistant_message",
          text: "Checked all six themes and verified the CSS cascade.",
          streaming: false,
        },
        {
          id: TurnItemId.make("i-2"),
          runId,
          type: "file_change",
          fileName: "apps/web/src/weft/WorkspaceOverviewPage.tsx",
          additions: 42,
          deletions: 7,
        },
        {
          id: TurnItemId.make("i-3"),
          runId,
          type: "command_execution",
          input: "vp test run src/weft/workspaceOverview.evie.test.ts",
        },
      ],
    } as unknown as OrchestrationV2ThreadProjection;

    const workingSummary = extractProjectionLiveSummary(baseProjection, "working", en);
    expect(workingSummary).toEqual({
      verb: "Running vp test run src/weft/workspaceOverview.evie.test.ts",
      latestAssistantText: "Checked all six themes and verified the CSS cascade.",
      diffAdditions: 42,
      diffDeletions: 7,
      hasDiff: true,
    });

    const unreadSummary = extractProjectionLiveSummary(baseProjection, "unread", en);
    expect(unreadSummary?.verb).toBe("Checked all six themes and verified the CSS cascade.");
  });

  it("sorts completed threads by real last task activity instead of manual click-to-settle order", () => {
    const mini = EnvironmentId.make("env-mini");
    const oldChatSettledLast = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-nov25"),
      projectId: ProjectId.make("p-1"),
      title: "Nov 25 old thread settled last",
      createdAt: "2026-11-25T07:36:00.000Z",
      updatedAt: "2026-12-18T06:37:41.000Z",
      settledOverride: "settled",
      settledAt: "2026-12-18T06:37:41.000Z",
      latestRun: {
        runId: RunId.make("run-old"),
        status: "completed",
        requestedAt: "2026-11-25T13:40:00.000Z",
        startedAt: "2026-11-25T13:40:01.000Z",
        completedAt: "2026-11-25T13:42:36.000Z",
        assistantMessageId: MessageId.make("msg-old"),
      },
    });
    const todayChatSettledFirst = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-dec18"),
      projectId: ProjectId.make("p-1"),
      title: "Dec 18 recent thread settled first",
      createdAt: "2026-12-18T01:45:00.000Z",
      updatedAt: "2026-12-18T06:37:20.000Z",
      settledOverride: "settled",
      settledAt: "2026-12-18T06:37:20.000Z",
      latestRun: {
        runId: RunId.make("run-new"),
        status: "completed",
        requestedAt: "2026-12-18T04:30:00.000Z",
        startedAt: "2026-12-18T04:30:01.000Z",
        completedAt: "2026-12-18T04:35:08.000Z",
        assistantMessageId: MessageId.make("msg-new"),
      },
    });
    const emptyOldChat = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-empty-nov20"),
      projectId: ProjectId.make("p-1"),
      title: "Empty Nov 20 chat settled today",
      createdAt: "2026-11-20T09:00:00.000Z",
      updatedAt: "2026-12-18T06:37:50.000Z",
      settledOverride: "settled",
      settledAt: "2026-12-18T06:37:50.000Z",
    });

    expect(resolveDoneThreadTimestamp(todayChatSettledFirst)).toBe("2026-12-18T04:35:08.000Z");
    expect(resolveDoneThreadTimestamp(oldChatSettledLast)).toBe("2026-11-25T13:42:36.000Z");
    expect(resolveDoneThreadTimestamp(emptyOldChat)).toBe("2026-11-20T09:00:00.000Z");

    expect(
      sortDoneThreads([emptyOldChat, oldChatSettledLast, todayChatSettledFirst]).map((t) => t.id),
    ).toEqual([todayChatSettledFirst.id, oldChatSettledLast.id, emptyOldChat.id]);
  });

  it("enforces manual > keyword > AI > learned-project > default priority precedence and sorts queue accordingly", () => {
    resetOverviewTriageStateForTests();
    const mini = EnvironmentId.make("env-mini");
    const devices = resolveSidebarDeviceSplit({
      environments: [
        { environmentId: mini, label: "Mac mini", connection: { phase: "connected" } as never },
      ],
      primaryEnvironmentId: mini,
      machineById: new Map<EnvironmentId, EnvironmentMachineKind>([[mini, "mac-mini"]]),
      projects: [],
      threads: [],
    }).allDevices;
    const projEvie = makeProject("env-mini", "p-evie", "Evie");
    const projLab = makeProject("env-mini", "p-lab", "Lab");
    const evieProjectKey = `${mini}:${projEvie.id}`;
    const labProjectKey = `${mini}:${projLab.id}`;

    const tA = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-a"),
      projectId: projEvie.id,
      title: "Routine UI tweak",
      lastVisitedAt: "2026-12-14T09:00:00.000Z",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        status: "completed",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-a"),
        status: "completed",
        requestedAt: "2026-12-14T09:50:00.000Z",
        startedAt: "2026-12-14T09:50:01.000Z",
        completedAt: "2026-12-14T10:00:00.000Z",
        assistantMessageId: MessageId.make("msg-a"),
      },
    });
    const tB = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-b"),
      projectId: projEvie.id,
      title: "Hotfix release crash",
      lastVisitedAt: "2026-12-14T09:00:00.000Z",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        status: "completed",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-14T09:55:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-b"),
        status: "completed",
        requestedAt: "2026-12-14T09:50:00.000Z",
        startedAt: "2026-12-14T09:50:01.000Z",
        completedAt: "2026-12-14T09:55:00.000Z",
        assistantMessageId: MessageId.make("msg-b"),
      },
    });
    const tC = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-c"),
      projectId: projLab.id,
      title: "Background experiment",
      lastVisitedAt: "2026-12-14T09:00:00.000Z",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "claudeAgent",
        status: "completed",
        activeRunId: null,
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-14T10:02:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-c"),
        status: "completed",
        requestedAt: "2026-12-14T09:50:00.000Z",
        startedAt: "2026-12-14T09:50:01.000Z",
        completedAt: "2026-12-14T10:02:00.000Z",
        assistantMessageId: MessageId.make("msg-c"),
      },
    });

    const keyA = `${mini}:${tA.id}`;
    const keyB = `${mini}:${tB.id}`;
    const keyC = `${mini}:${tC.id}`;

    // 1. Add a keyword rule for "hotfix, release" -> high.
    addOverviewTriageRule({
      kind: "keyword",
      label: "hotfix, release",
      pattern: "hotfix, release",
      targetLevel: "high",
    });

    // 2. Save AI score for tC -> low, and for tA -> medium with a distilled headline.
    saveAiTriageResult({
      threadKey: keyC,
      level: "low",
      headline: "Exploration benchmark complete",
      reason: "Routine lab experiment",
      fingerprint: buildTriageFingerprint({
        urgency: "unread",
        latestRunId: "run-c",
        updatedAt: tC.updatedAt,
        rulesRevision: 1,
      }),
    });
    saveAiTriageResult({
      threadKey: keyA,
      level: "medium",
      headline: "Ready to review header padding",
      reason: "Minor visual tweak",
      fingerprint: buildTriageFingerprint({
        urgency: "unread",
        latestRunId: "run-a",
        updatedAt: tA.updatedAt,
        rulesRevision: 1,
      }),
    });

    // 3. User promotes two distinct threads in Evie to urgent/high -> synthesizes learned project rule!
    setManualThreadPriority({
      threadKey: keyA,
      level: "urgent",
      previousLevel: "medium",
      threadTitle: tA.title,
      projectKey: evieProjectKey,
      projectTitle: "Evie",
      providerId: "codex",
      urgency: "unread",
    });
    setManualThreadPriority({
      threadKey: `${mini}:other-evie-thread`,
      level: "high",
      previousLevel: "medium",
      threadTitle: "Another Evie task",
      projectKey: evieProjectKey,
      projectTitle: "Evie",
      providerId: "codex",
      urgency: "unread",
    });

    const state = getOverviewTriageState();
    expect(
      state.rules.some(
        (rule) =>
          rule.kind === "project" &&
          rule.source === "learned" &&
          rule.projectKey === evieProjectKey &&
          rule.targetLevel === "high",
      ),
    ).toBe(true);

    // Manual urgent overrides AI for tA while keeping AI's distilled headline.
    const resolvedA = resolveOverviewThreadPriority({
      key: keyA,
      urgency: "unread",
      threadTitle: tA.title,
      projectKey: evieProjectKey,
      projectTitle: "Evie",
      state,
    });
    expect(resolvedA).toMatchObject({
      level: "urgent",
      score: 9,
      source: "user",
      headline: "Ready to review header padding",
    });

    // Keyword rule elevates tB to high.
    const resolvedB = resolveOverviewThreadPriority({
      key: keyB,
      urgency: "unread",
      threadTitle: tB.title,
      projectKey: evieProjectKey,
      projectTitle: "Evie",
      state,
    });
    expect(resolvedB).toMatchObject({ level: "high", score: 7, source: "rule" });

    // AI score demotes tC to low.
    const resolvedC = resolveOverviewThreadPriority({
      key: keyC,
      urgency: "unread",
      threadTitle: tC.title,
      projectKey: labProjectKey,
      projectTitle: "Lab",
      state,
    });
    expect(resolvedC).toMatchObject({ level: "low", score: 2, source: "ai" });

    // Clearing manual priority falls back to AI/rule seamlessly.
    clearManualThreadPriority(keyA);
    expect(
      resolveOverviewThreadPriority({
        key: keyA,
        urgency: "unread",
        threadTitle: tA.title,
        projectKey: evieProjectKey,
        projectTitle: "Evie",
        state: getOverviewTriageState(),
      }).source,
    ).toBe("ai");

    // Snapshot sorts by priorityScoreByKey (urgent A > high B > low C) even though C is newest!
    const sorted = buildWorkspaceOverviewSnapshot({
      devices,
      projects: [projEvie, projLab],
      threads: [tA, tB, tC],
      delegatedUnderParent: new Set(),
      claimedThreadKeys: new Set(),
      localLastVisitedAtById: {},
      filter: "active",
      bucket: "needs-you",
      deviceFilter: "all",
      priorityScoreByKey: {
        [keyA]: resolvedA.score,
        [keyB]: resolvedB.score,
        [keyC]: resolvedC.score,
      },
      nowIso: "2026-12-14T10:05:00.000Z",
    });
    expect(sorted.unreadItems.map((item) => item.thread.id)).toEqual([tA.id, tB.id, tC.id]);

    // Prompt memory exports both rules and recent corrections; reset clears learned rules while keeping user rules.
    const memory = buildTriagePromptMemory(state);
    expect(memory.learnedRules.length).toBeGreaterThanOrEqual(2);
    expect(memory.recentCorrections.length).toBe(2);
    clearLearnedTriageMemory();
    const afterReset = getOverviewTriageState();
    expect(afterReset.corrections).toEqual([]);
    expect(afterReset.rules.some((rule) => rule.source === "learned")).toBe(false);
    expect(afterReset.rules.some((rule) => rule.kind === "keyword")).toBe(true);
    resetOverviewTriageStateForTests();
  });

  it("extracts single-card decision model with earlier message count, latest answer, and changed files", () => {
    const en = resolveWeftMessages("en");
    const run1 = RunId.make("run-1");
    const run2 = RunId.make("run-2");
    const projection = {
      thread: makeThreadFixture({
        environmentId: EnvironmentId.make("env-mini"),
        id: ThreadId.make("t-card"),
        projectId: ProjectId.make("p-1"),
      }),
      runs: [{ id: run1 }, { id: run2 }],
      turnItems: [
        {
          id: TurnItemId.make("u-1"),
          runId: run1,
          type: "user_message",
          text: "First request",
        },
        {
          id: TurnItemId.make("a-1"),
          runId: run1,
          type: "assistant_message",
          text: "First answer",
          streaming: false,
        },
        {
          id: TurnItemId.make("u-2"),
          runId: run2,
          type: "user_message",
          text: "Polish the Overview decision card",
        },
        {
          id: TurnItemId.make("a-2"),
          runId: run2,
          type: "assistant_message",
          text: "Implemented the single-card decision view and floating action capsule.",
          streaming: false,
        },
        {
          id: TurnItemId.make("cp-1"),
          runId: run2,
          type: "checkpoint",
          files: [
            { path: "apps/web/src/weft/OverviewDecisionCard.tsx", additions: 120, deletions: 4 },
            { path: "apps/web/src/weft/WorkspaceOverviewPage.tsx", additions: 45, deletions: 12 },
          ],
          filesTotal: { additions: 165, deletions: 16 },
        },
      ],
    } as unknown as OrchestrationV2ThreadProjection;

    const model = extractDecisionCardModel(projection, { urgency: "unread" }, en);
    expect(model.totalMessageCount).toBe(4);
    expect(model.earlierMessageCount).toBe(3);
    expect(model.latestUserPrompt).toBe("Polish the Overview decision card");
    expect(model.latestAssistantMarkdown).toBe(
      "Implemented the single-card decision view and floating action capsule.",
    );
    expect(model.changedFiles).toEqual([
      { path: "apps/web/src/weft/OverviewDecisionCard.tsx", additions: 120, deletions: 4 },
      { path: "apps/web/src/weft/WorkspaceOverviewPage.tsx", additions: 45, deletions: 12 },
    ]);
    expect(model.diffAdditions).toBe(165);
    expect(model.diffDeletions).toBe(16);
  });

  it("persists per-environment dedicated triage model selections and updates triage fingerprint", () => {
    resetEvieAssistConfig();
    const envMini = EnvironmentId.make("env-mini");
    const envMbp = EnvironmentId.make("env-mbp");
    const selection = {
      instanceId: ProviderInstanceId.make("gemini"),
      model: "gemini-3.5-flash-lite",
    };

    const updated = setDedicatedAssistModelSelection("triage", envMini, selection);
    expect(getDedicatedAssistModelSelection(updated, "triage", envMini)).toEqual(selection);
    expect(getDedicatedAssistModelSelection(updated, "triage", envMbp)).toBeNull();

    const cleared = setDedicatedAssistModelSelection("triage", envMini, null);
    expect(getDedicatedAssistModelSelection(cleared, "triage", envMini)).toBeNull();

    const fpAuto = buildTriageFingerprint({
      urgency: "unread",
      latestRunId: "run-1",
      updatedAt: "2026-12-18T10:00:00.000Z",
      rulesRevision: 0,
    });
    const fpPinned = buildTriageFingerprint({
      urgency: "unread",
      latestRunId: "run-1",
      updatedAt: "2026-12-18T10:00:00.000Z",
      rulesRevision: 0,
      modelKey: "gemini:gemini-3.5-flash-lite",
    });
    expect(fpPinned).not.toBe(fpAuto);
    resetEvieAssistConfig();
  });

  it("never leaks prior completed turn answers or diffs into a newly running turn's decision card", () => {
    const en = resolveWeftMessages("en");
    const run1 = RunId.make("run-prev");
    const run2 = RunId.make("run-active");
    const projection = {
      thread: makeThreadFixture({
        environmentId: EnvironmentId.make("env-mini"),
        id: ThreadId.make("t-working-new-turn"),
        projectId: ProjectId.make("p-1"),
        runtime: {
          providerInstanceId: ProviderInstanceId.make("antigravity"),
          providerName: "antigravity",
          status: "running",
          activeRunId: run2,
          lastError: null,
          lastErrorClass: null,
          updatedAt: "2026-12-19T01:13:00.000Z",
        },
      }),
      runs: [{ id: run1 }, { id: run2 }],
      turnItems: [
        {
          id: TurnItemId.make("u-1"),
          runId: run1,
          type: "user_message",
          text: "Ship the release",
        },
        {
          id: TurnItemId.make("a-1"),
          runId: run1,
          type: "assistant_message",
          text: "Published release v0.1.17-nightly.20261218.82922 successfully!",
          streaming: false,
        },
        {
          id: TurnItemId.make("cp-1"),
          runId: run1,
          type: "checkpoint",
          files: [{ path: "apps/web/src/weft/OldFile.tsx", additions: 99, deletions: 12 }],
          filesTotal: { additions: 99, deletions: 12 },
        },
        {
          id: TurnItemId.make("u-2"),
          runId: run2,
          type: "user_message",
          text: "Can I configure the triage model here?",
        },
        {
          id: TurnItemId.make("fc-2"),
          runId: run2,
          type: "file_change",
          fileName: "apps/web/src/weft/i18n.ts",
          additions: 12,
          deletions: 2,
          status: "completed",
        },
        {
          id: TurnItemId.make("cmd-2"),
          runId: run2,
          type: "command_execution",
          input: "vp test run workspaceOverview.evie.test.ts",
          status: "running",
        },
      ],
    } as unknown as OrchestrationV2ThreadProjection;

    const card = extractDecisionCardModel(projection, { urgency: "working" }, en);
    // Must NOT leak run1's published release reply or OldFile.tsx diff into active run2!
    expect(card.latestAssistantMarkdown).toBeNull();
    expect(card.latestUserPrompt).toBe("Can I configure the triage model here?");
    expect(card.changedFiles).toEqual([
      { path: "apps/web/src/weft/i18n.ts", additions: 12, deletions: 2 },
    ]);
    expect(card.diffAdditions).toBe(12);
    expect(card.diffDeletions).toBe(2);
    expect(card.currentRunSteps.map((step) => [step.label, step.active])).toEqual([
      ["Editing i18n.ts", false],
      ["Running vp test run workspaceOverview.evie.test.ts", true],
    ]);

    const live = extractProjectionLiveSummary(projection, "working", en);
    expect(live?.latestAssistantText).toBeNull();
    expect(live?.diffAdditions).toBe(12);
    expect(live?.diffDeletions).toBe(2);
  });

  it("extracts clickable decision options for closing questions while ignoring plain reports and code", () => {
    // 1. Real Chinese binary choice from completed turn.
    const zhBinary = extractInferredDecisionPrompt(
      "### 已验证结果\n- 全部通过。\n\n要现在直接提交并发布新版吗？还是先看看还有没有其他体验问题一起打包发？",
    );
    expect(zhBinary).not.toBeNull();
    expect(zhBinary?.options.map((opt) => opt.label)).toEqual([
      "现在直接提交并发布新版",
      "先看看还有没有其他体验问题一起打包发",
    ]);

    // 2. Chinese markdown bold binary choice with parenthetical aside.
    const zhBold = extractInferredDecisionPrompt(
      "接下来你想先 **本地打包 + 后台替换体验一下**（顺手看看实际手感再调细节），还是直接提交发布？",
    );
    expect(zhBold?.options.map((opt) => opt.label)).toEqual([
      "先本地打包 + 后台替换体验一下",
      "直接提交发布",
    ]);

    // 3. Preceding numbered plan options + closing choice question.
    const numbered = extractInferredDecisionPrompt(
      "给你两个方案：\n\n1. **保留侧边栏入口**：继续从侧边栏切换。\n2. **合并到总览顶栏**：减少侧边栏层级。\n\n你更倾向哪种方案？",
    );
    expect(numbered?.options.map((opt) => opt.label)).toEqual(["保留侧边栏入口", "合并到总览顶栏"]);

    // 4. English binary choice.
    const enBinary = extractInferredDecisionPrompt(
      "All unit tests pass.\n\nShould I merge this PR now, or run the full staging suite first?",
    );
    expect(enBinary?.options.map((opt) => opt.label)).toEqual([
      "Merge this PR now",
      "Run the full staging suite first",
    ]);

    // 5. Plain summary report or ternary inside fenced code -> null (zero false positives).
    expect(
      extractInferredDecisionPrompt("所有 16 项测试和治理门禁均已通过，结果已保存。"),
    ).toBeNull();
    expect(
      extractInferredDecisionPrompt("```ts\nconst mode = ok ? 'a' : 'b';\n```\n\n改动已完成。"),
    ).toBeNull();
  });

  it("groups completed threads into Today / Yesterday / This week / Earlier calendar buckets", () => {
    const now = new Date(2026, 11, 26, 15, 0, 0).getTime();
    const todayThread = makeThreadFixture({
      id: ThreadId.make("t-today"),
      latestUserMessageAt: new Date(2026, 11, 26, 10, 0, 0).toISOString(),
    });
    const yesterdayThread = makeThreadFixture({
      id: ThreadId.make("t-yesterday"),
      latestUserMessageAt: new Date(2026, 11, 25, 18, 0, 0).toISOString(),
    });
    const weekThread = makeThreadFixture({
      id: ThreadId.make("t-week"),
      latestUserMessageAt: new Date(2026, 11, 22, 12, 0, 0).toISOString(),
    });
    const earlierThread = makeThreadFixture({
      id: ThreadId.make("t-earlier"),
      latestUserMessageAt: new Date(2026, 11, 10, 12, 0, 0).toISOString(),
    });

    const groups = groupDoneThreadsByTime(
      [todayThread, yesterdayThread, weekThread, earlierThread],
      now,
    );
    expect(groups.map((group) => [group.key, group.items.map((item) => item.id)])).toEqual([
      ["today", ["t-today"]],
      ["yesterday", ["t-yesterday"]],
      ["this-week", ["t-week"]],
      ["earlier", ["t-earlier"]],
    ]);
  });

  it("caches and deduplicates completed thread recaps in threadRecapStore", async () => {
    resetThreadRecapStoreForTests();
    let calls = 0;
    setEvieAssistTransportForTest({
      enhancePrompt: async () => ({ enhanced: "", contextTags: [] }),
      translate: async () => ({ translated: "" }),
      recapThread: async () => {
        calls += 1;
        return {
          summary: `Summary v${calls}`,
          bullets: ["Completed unified workbench"],
          anchorMessageId: "m-1",
          generatedAt: "2026-12-26T07:00:00.000Z",
          cached: false,
        };
      },
    });
    try {
      const envId = EnvironmentId.make("env-recap-unit");
      const threadId = ThreadId.make("thread-recap-unit");
      const first = await ensureThreadRecap({
        environmentId: envId,
        threadId,
        locale: "zh-CN",
      });
      const second = await ensureThreadRecap({
        environmentId: envId,
        threadId,
        locale: "zh",
      });
      expect(calls).toBe(1);
      expect(first?.summary).toBe("Summary v1");
      expect(second?.summary).toBe("Summary v1");
      expect(getCachedThreadRecap(`${envId}:${threadId}`, "zh")?.summary).toBe("Summary v1");

      const refreshed = await ensureThreadRecap({
        environmentId: envId,
        threadId,
        locale: "zh",
        force: true,
      });
      expect(calls).toBe(2);
      expect(refreshed?.summary).toBe("Summary v2");
    } finally {
      setEvieAssistTransportForTest(null);
      resetThreadRecapStoreForTests();
    }
  });

  it("excludes sidebarHidden worker runs, archived, delegated, bot-claimed, settled, and snoozed threads from device switcher dots", () => {
    const mini = EnvironmentId.make("env-mini-dot");
    const mbp = EnvironmentId.make("env-mbp-dot");
    const nowIso = "2026-12-28T09:30:00.000Z";

    const hiddenFailedWorker = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("task-agent-hidden-failed"),
      projectId: ProjectId.make("p-mini"),
      title: "Background worker failed",
      sidebarHidden: true,
      runtime: {
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        providerName: "antigravity",
        status: "failed",
        activeRunId: null,
        lastError: "Worker failed",
        lastErrorClass: null,
        updatedAt: "2026-12-28T02:06:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-hidden-failed"),
        status: "failed",
        requestedAt: "2026-12-28T02:00:00.000Z",
        startedAt: "2026-12-28T02:00:05.000Z",
        completedAt: "2026-12-28T02:06:00.000Z",
        assistantMessageId: null,
      },
    });
    const archivedApproval = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-archived-approval"),
      projectId: ProjectId.make("p-mini"),
      title: "Archived approval",
      hasPendingApprovals: true,
      archivedAt: "2026-12-27T10:00:00.000Z",
    });
    const delegatedChild = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-delegated-child"),
      projectId: ProjectId.make("p-mini"),
      title: "Delegated subagent",
      hasPendingApprovals: true,
    });
    const botClaimed = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-bot-claimed"),
      projectId: ProjectId.make("p-mini"),
      title: "Bot chat",
      hasPendingApprovals: true,
    });
    const snoozedInput = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-snoozed-input"),
      projectId: ProjectId.make("p-mini"),
      title: "Snoozed thread",
      hasPendingUserInput: true,
      snoozedUntil: "2026-12-29T09:30:00.000Z",
      snoozedAt: "2026-12-28T09:00:00.000Z",
      pendingUserInputAt: "2026-12-28T08:00:00.000Z",
    });
    const settledFailed = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-settled-failed"),
      projectId: ProjectId.make("p-mini"),
      title: "Settled failure",
      settledOverride: "settled",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        providerName: "antigravity",
        status: "failed",
        activeRunId: null,
        lastError: "Old error",
        lastErrorClass: null,
        updatedAt: "2026-12-28T02:06:00.000Z",
      },
    });
    const visibleWorkingOnMini = makeThreadFixture({
      environmentId: mini,
      id: ThreadId.make("t-visible-working"),
      projectId: ProjectId.make("p-mini"),
      title: "Live active run",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        providerName: "antigravity",
        status: "running",
        activeRunId: RunId.make("run-live"),
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-28T09:29:00.000Z",
      },
    });
    const visibleFailedOnMbp = makeThreadFixture({
      environmentId: mbp,
      id: ThreadId.make("t-mbp-failed"),
      projectId: ProjectId.make("p-mbp"),
      title: "Visible failure on MBP",
      runtime: {
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        providerName: "antigravity",
        status: "failed",
        activeRunId: null,
        lastError: "Build failed",
        lastErrorClass: null,
        updatedAt: "2026-12-28T09:10:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-mbp-failed"),
        status: "failed",
        requestedAt: "2026-12-28T09:05:00.000Z",
        startedAt: "2026-12-28T09:05:05.000Z",
        completedAt: "2026-12-28T09:10:00.000Z",
        assistantMessageId: null,
      },
    });

    const allThreads = [
      hiddenFailedWorker,
      archivedApproval,
      delegatedChild,
      botClaimed,
      snoozedInput,
      settledFailed,
      visibleWorkingOnMini,
      visibleFailedOnMbp,
    ];
    const delegatedUnderParent = new Set([`${mini}\u0000${delegatedChild.id}`]);
    const claimedThreadKeys = new Set([`${mini}:${botClaimed.id}`]);

    // Before visiting MBP's visible failed thread: Mini shows blue (working, never yellow from hidden worker),
    // and MBP shows yellow (unseen visible failure).
    const beforeVisit = resolveDeviceActivityDots({
      devices: [{ environmentId: mini }, { environmentId: mbp }],
      activeEnvironmentId: mini,
      threads: allThreads,
      delegatedUnderParent,
      claimedThreadKeys,
      localLastVisitedAtById: {},
      nowIso,
    });
    expect(beforeVisit.dotByDevice.get(String(mini))).toBe("working");
    expect(beforeVisit.dotByDevice.get(String(mbp))).toBe("attention");
    expect(beforeVisit.otherDeviceDot).toBe("attention");

    // Matches In Progress nav counts identically on the same thread list.
    const navCounts = computeOverviewNavCounts({
      threads: allThreads,
      delegatedUnderParent,
      claimedThreadKeys,
      localLastVisitedAtById: {},
      nowIso,
    });
    expect(navCounts.attention).toBe(1);
    expect(navCounts.working).toBe(1);

    // Once MBP's visible failure is visited, MBP clears to null and Mini stays clean blue (or null without working).
    const afterVisit = resolveDeviceActivityDots({
      devices: [{ environmentId: mini }, { environmentId: mbp }],
      activeEnvironmentId: mbp,
      threads: allThreads,
      delegatedUnderParent,
      claimedThreadKeys,
      localLastVisitedAtById: {
        [`${mbp}:${visibleFailedOnMbp.id}`]: "2026-12-28T09:15:00.000Z",
      },
      nowIso,
    });
    expect(afterVisit.dotByDevice.get(String(mbp))).toBeNull();
    expect(afterVisit.dotByDevice.get(String(mini))).toBe("working");
    expect(afterVisit.otherDeviceDot).toBe("working");

    // Without the visible working thread, Mini has zero dot despite all 6 hidden/excluded threads.
    const hiddenOnly = resolveDeviceActivityDots({
      devices: [{ environmentId: mini }, { environmentId: mbp }],
      activeEnvironmentId: mbp,
      threads: [
        hiddenFailedWorker,
        archivedApproval,
        delegatedChild,
        botClaimed,
        snoozedInput,
        settledFailed,
      ],
      delegatedUnderParent,
      claimedThreadKeys,
      localLastVisitedAtById: {},
      nowIso,
    });
    expect(hiddenOnly.dotByDevice.get(String(mini))).toBeNull();
    expect(hiddenOnly.otherDeviceDot).toBeNull();
  });
});
