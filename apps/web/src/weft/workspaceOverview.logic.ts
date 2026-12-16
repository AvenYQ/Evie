import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts";

import {
  filterSidebarV2VisibleThreads,
  resolveThreadLastVisitedAt,
  resolveWorkingStartedAt,
} from "../components/Sidebar.logic";
import { isSidebarThreadClaimed } from "../product/sidebarThreadClaims";
import type { Project } from "../types";
import type { SidebarSplitDevice } from "./sidebarDeviceSplit";

export type OverviewThreadUrgency =
  | "approval"
  | "input"
  | "request"
  | "failed"
  | "working"
  | "unread"
  | "idle";

export type OverviewFilterMode = "active" | "attention" | "all-projects";

export interface OverviewStatusCounts {
  readonly attention: number;
  readonly working: number;
  readonly unread: number;
  readonly totalActive: number;
}

export interface OverviewThreadItem {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly urgency: OverviewThreadUrgency;
  readonly project: Project | null;
  readonly device: SidebarSplitDevice;
  readonly workingStartedAt: string | null;
  readonly sortTimestampMs: number;
}

export interface OverviewProjectCard {
  readonly key: string;
  readonly project: Project;
  readonly device: SidebarSplitDevice;
  readonly threads: ReadonlyArray<OverviewThreadItem>;
  readonly totalOpenThreadCount: number;
  readonly counts: OverviewStatusCounts;
}

export interface OverviewDeviceSection {
  readonly device: SidebarSplitDevice;
  readonly counts: OverviewStatusCounts;
  readonly projectCards: ReadonlyArray<OverviewProjectCard>;
}

export interface WorkspaceOverviewSnapshot {
  readonly counts: OverviewStatusCounts;
  readonly attentionItems: ReadonlyArray<OverviewThreadItem>;
  readonly deviceSections: ReadonlyArray<OverviewDeviceSection>;
}

const URGENCY_RANK: Readonly<Record<OverviewThreadUrgency, number>> = {
  approval: 0,
  input: 1,
  request: 2,
  failed: 3,
  working: 4,
  unread: 5,
  idle: 6,
};

export function isAttentionUrgency(urgency: OverviewThreadUrgency): boolean {
  return (
    urgency === "approval" || urgency === "input" || urgency === "request" || urgency === "failed"
  );
}

export function isActiveUrgency(urgency: OverviewThreadUrgency): boolean {
  return urgency !== "idle";
}

export function classifyOverviewThread(
  thread: EnvironmentThreadShell,
  localLastVisitedAtById: Readonly<Record<string, string>>,
): OverviewThreadUrgency {
  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const lastVisitedAt = resolveThreadLastVisitedAt(
    thread.lastVisitedAt,
    localLastVisitedAtById[key],
  );
  const resolved = resolveThreadListRowStatus({ ...thread, lastVisitedAt });
  switch (resolved) {
    case "approval":
      return "approval";
    case "input":
      return "input";
    case "request":
      return "request";
    case "failed":
    case "limited":
      return "failed";
    case "working":
    case "preparing":
    case "waiting":
      return "working";
    case "ready":
      return hasUnseenCompletion({ latestRun: thread.latestRun, lastVisitedAt })
        ? "unread"
        : "idle";
    default:
      return "idle";
  }
}

function emptyCounts(): OverviewStatusCounts {
  return { attention: 0, working: 0, unread: 0, totalActive: 0 };
}

function addUrgencyToCounts(
  counts: { attention: number; working: number; unread: number; totalActive: number },
  urgency: OverviewThreadUrgency,
): void {
  if (isAttentionUrgency(urgency)) {
    counts.attention += 1;
    counts.totalActive += 1;
  } else if (urgency === "working") {
    counts.working += 1;
    counts.totalActive += 1;
  } else if (urgency === "unread") {
    counts.unread += 1;
    counts.totalActive += 1;
  }
}

function threadSortMs(thread: EnvironmentThreadShell): number {
  const candidate =
    thread.latestRun?.completedAt ??
    thread.latestRun?.startedAt ??
    thread.latestUserMessageAt ??
    thread.updatedAt ??
    thread.createdAt;
  const parsed = Date.parse(candidate);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareOverviewItems(left: OverviewThreadItem, right: OverviewThreadItem): number {
  const rankDiff = URGENCY_RANK[left.urgency] - URGENCY_RANK[right.urgency];
  if (rankDiff !== 0) return rankDiff;
  const timeDiff = right.sortTimestampMs - left.sortTimestampMs;
  if (timeDiff !== 0) return timeDiff;
  return left.thread.title.localeCompare(right.thread.title);
}

export function computeOverviewNavCounts(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly claimedThreadKeys: ReadonlySet<string>;
  readonly localLastVisitedAtById: Readonly<Record<string, string>>;
  readonly nowIso?: string;
}): OverviewStatusCounts {
  const now = input.nowIso ?? new Date().toISOString();
  const visible = filterSidebarV2VisibleThreads(input.threads, null, input.delegatedUnderParent);
  const counts = { attention: 0, working: 0, unread: 0, totalActive: 0 };
  for (const thread of visible) {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (isSidebarThreadClaimed(input.claimedThreadKeys, thread.environmentId, key)) continue;
    if (thread.settledOverride === "settled") continue;
    if (effectiveSnoozed(thread, { now })) continue;
    const urgency = classifyOverviewThread(thread, input.localLastVisitedAtById);
    addUrgencyToCounts(counts, urgency);
  }
  return counts;
}

export function buildWorkspaceOverviewSnapshot(input: {
  readonly devices: ReadonlyArray<SidebarSplitDevice>;
  readonly projects: ReadonlyArray<Project>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly claimedThreadKeys: ReadonlySet<string>;
  readonly localLastVisitedAtById: Readonly<Record<string, string>>;
  readonly filter: OverviewFilterMode;
  readonly deviceFilter: EnvironmentId | "all";
  readonly nowIso?: string;
}): WorkspaceOverviewSnapshot {
  const now = input.nowIso ?? new Date().toISOString();
  const deviceById = new Map(
    input.devices.map((device) => [device.environmentId, device] as const),
  );
  const projectByKey = new Map<string, Project>(
    input.projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );

  const visibleThreads = filterSidebarV2VisibleThreads(
    input.threads,
    null,
    input.delegatedUnderParent,
  ).filter((thread) => {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (isSidebarThreadClaimed(input.claimedThreadKeys, thread.environmentId, key)) return false;
    if (thread.settledOverride === "settled") return false;
    if (effectiveSnoozed(thread, { now })) return false;
    return true;
  });

  const globalCounts = { attention: 0, working: 0, unread: 0, totalActive: 0 };
  const itemsByProjectKey = new Map<string, OverviewThreadItem[]>();
  const attentionItems: OverviewThreadItem[] = [];

  for (const thread of visibleThreads) {
    const device = deviceById.get(thread.environmentId);
    if (!device) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const urgency = classifyOverviewThread(thread, input.localLastVisitedAtById);
    addUrgencyToCounts(globalCounts, urgency);

    if (input.deviceFilter !== "all" && thread.environmentId !== input.deviceFilter) continue;

    const projectKey = `${thread.environmentId}:${thread.projectId}`;
    const project = projectByKey.get(projectKey) ?? null;
    const item: OverviewThreadItem = {
      key,
      thread,
      urgency,
      project,
      device,
      workingStartedAt: resolveWorkingStartedAt(thread),
      sortTimestampMs: threadSortMs(thread),
    };

    if (isAttentionUrgency(urgency)) {
      attentionItems.push(item);
    }

    const bucket = itemsByProjectKey.get(projectKey);
    if (bucket) bucket.push(item);
    else itemsByProjectKey.set(projectKey, [item]);
  }

  attentionItems.sort(compareOverviewItems);

  const activeDevices =
    input.deviceFilter === "all"
      ? input.devices
      : input.devices.filter((device) => device.environmentId === input.deviceFilter);

  const deviceSections: OverviewDeviceSection[] = [];
  for (const device of activeDevices) {
    const deviceProjects = input.projects.filter(
      (project) => project.environmentId === device.environmentId && project.archivedAt == null,
    );
    const deviceCounts = { attention: 0, working: 0, unread: 0, totalActive: 0 };
    const projectCards: OverviewProjectCard[] = [];

    for (const project of deviceProjects) {
      const projectKey = `${project.environmentId}:${project.id}`;
      const allProjectItems = (itemsByProjectKey.get(projectKey) ?? []).toSorted(
        compareOverviewItems,
      );
      const cardCounts = { attention: 0, working: 0, unread: 0, totalActive: 0 };
      for (const item of allProjectItems) {
        addUrgencyToCounts(cardCounts, item.urgency);
        addUrgencyToCounts(deviceCounts, item.urgency);
      }

      const shownItems =
        input.filter === "attention"
          ? allProjectItems.filter((item) => isAttentionUrgency(item.urgency))
          : input.filter === "active"
            ? allProjectItems.filter((item) => isActiveUrgency(item.urgency))
            : allProjectItems;

      const keepCard =
        input.filter === "all-projects"
          ? !project.isScratch || allProjectItems.length > 0
          : shownItems.length > 0;
      if (!keepCard) continue;

      projectCards.push({
        key: projectKey,
        project,
        device,
        threads: shownItems,
        totalOpenThreadCount: allProjectItems.length,
        counts: cardCounts,
      });
    }

    // Sort cards: attention first, then working, then unread, then most recent thread, then name.
    projectCards.sort((left, right) => {
      if (left.counts.attention !== right.counts.attention) {
        return right.counts.attention - left.counts.attention;
      }
      if (left.counts.working !== right.counts.working) {
        return right.counts.working - left.counts.working;
      }
      if (left.counts.unread !== right.counts.unread) {
        return right.counts.unread - left.counts.unread;
      }
      const leftLatest = left.threads[0]?.sortTimestampMs ?? 0;
      const rightLatest = right.threads[0]?.sortTimestampMs ?? 0;
      if (leftLatest !== rightLatest) return rightLatest - leftLatest;
      return left.project.title.localeCompare(right.project.title);
    });

    if (projectCards.length > 0 || input.filter === "all-projects") {
      deviceSections.push({
        device,
        counts: deviceCounts.totalActive > 0 ? deviceCounts : emptyCounts(),
        projectCards,
      });
    }
  }

  return {
    counts: globalCounts,
    attentionItems,
    deviceSections,
  };
}
