import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  SourceControlProviderKind,
  ThreadId,
  type EnvironmentMachineKind,
} from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import {
  addEvieTodo,
  clearCompletedEvieTodos,
  getEvieTodosSnapshot,
  removeEvieTodo,
  resetEvieTodosForTests,
  toggleEvieTodo,
  updateEvieTodo,
} from "./evieTodoStore";
import { resolveSidebarDeviceSplit } from "./sidebarDeviceSplit";
import {
  buildWorkspaceOverviewSnapshot,
  classifyOverviewThread,
  computeOverviewNavCounts,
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
    expect(navCounts).toEqual({ attention: 1, working: 1, unread: 0, totalActive: 2 });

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
  });
});
