import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";

import {
  filterSidebarV2VisibleThreads,
  resolveThreadLastVisitedAt,
  resolveWorkingStartedAt,
} from "../components/Sidebar.logic";
import { isSidebarThreadClaimed } from "../product/sidebarThreadClaims";
import type { Project } from "../types";
import type { WeftMessages } from "./i18n";
import type { SidebarSplitDevice } from "./sidebarDeviceSplit";

export type OverviewActivityMessages = Pick<
  WeftMessages,
  | "overviewActSubagentApproval"
  | "overviewActSubagentInput"
  | "overviewActRateLimited"
  | "overviewActRunFailed"
  | "overviewActAwaitingApproval"
  | "overviewActAwaitingInput"
  | "overviewActGuestRequest"
  | "overviewActSubagentsWorking"
  | "overviewActWaitingDelegated"
  | "overviewActWorking"
  | "overviewActPlanReady"
  | "overviewActFinishedTurn"
  | "overviewActRunningCmd"
  | "overviewActEditingFile"
  | "overviewActSearchingPattern"
  | "overviewActSearchingWorkspace"
  | "overviewActSearchingWebQuery"
  | "overviewActSearchingWeb"
  | "overviewActSubagentProgress"
  | "overviewActRunningTool"
  | "overviewActThinking"
  | "overviewAgeNow"
  | "overviewAgeMinutes"
  | "overviewAgeHours"
  | "overviewAgeDays"
>;

export type OverviewThreadUrgency =
  | "approval"
  | "input"
  | "request"
  | "failed"
  | "working"
  | "unread"
  | "idle";

export type OverviewFilterMode = "active" | "attention" | "all-projects";

export type OverviewLayoutMode = "split" | "stream" | "projects";

export type OverviewQueueBucket = "all" | "needs-you" | "working" | "done";

export type DoneTimeGroupKey = "today" | "yesterday" | "this-week" | "earlier";

export interface DoneTimeGroup<T> {
  readonly key: DoneTimeGroupKey;
  readonly items: ReadonlyArray<T>;
}

export interface OverviewProjectFilterOption {
  readonly key: string;
  readonly title: string;
  readonly deviceLabel: string;
  readonly count: number;
}

export interface OverviewProviderFilterOption {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

export interface OverviewStatusCounts {
  readonly attention: number;
  readonly working: number;
  readonly unread: number;
  readonly open: number;
  readonly needsYou: number;
  readonly totalActive: number;
  readonly totalOpen: number;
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
  readonly workingItems: ReadonlyArray<OverviewThreadItem>;
  readonly unreadItems: ReadonlyArray<OverviewThreadItem>;
  readonly idleItems: ReadonlyArray<OverviewThreadItem>;
  /** Unsettled threads awaiting human attention or unseen-completion review (excludes idle and working). */
  readonly needsYouItems: ReadonlyArray<OverviewThreadItem>;
  /** Currently selected thread kept visible in Needs-you after transitioning to working so the stage never jumps away. */
  readonly pinnedWorkingItem: OverviewThreadItem | null;
  /** Keys that should stay in sessionReviewedKeys so ThreadVisitWatermark doesn't vanish an unread thread mid-review. */
  readonly nextReviewedKeys: ReadonlyArray<string>;
  readonly orderedQueueItems: ReadonlyArray<OverviewThreadItem>;
  readonly activeCountByDeviceId: Readonly<Record<string, number>>;
  readonly openCountByDeviceId: Readonly<Record<string, number>>;
  readonly needsYouCountByDeviceId: Readonly<Record<string, number>>;
  readonly workingCountByDeviceId: Readonly<Record<string, number>>;
  readonly projectFilterOptions: ReadonlyArray<OverviewProjectFilterOption>;
  readonly providerFilterOptions: ReadonlyArray<OverviewProviderFilterOption>;
  readonly deviceSections: ReadonlyArray<OverviewDeviceSection>;
}

export interface OverviewLiveSummary {
  readonly verb: string;
  readonly latestAssistantText: string | null;
  readonly diffAdditions: number;
  readonly diffDeletions: number;
  readonly hasDiff: boolean;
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

/** Row-level hover quick-settle applies to finished, read, or failed items (avoiding accidental settles on live approvals). */
export function canRowQuickSettle(urgency: OverviewThreadUrgency): boolean {
  return urgency === "unread" || urgency === "idle" || urgency === "failed";
}

/** Stage header, inline panel, and keyboard triage allow settling any non-working thread. */
export function canStageSettle(urgency: OverviewThreadUrgency): boolean {
  return urgency !== "working";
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

/** Canonical provider family key + short label for cross-device Overview filtering. */
export function resolveOverviewProvider(
  thread: Pick<EnvironmentThreadShell, "providerInstanceId" | "runtime">,
  fallbackLabel = "",
): { readonly id: string; readonly label: string } {
  const raw = (thread.runtime?.providerName ?? thread.providerInstanceId ?? "").trim();
  const lower = raw.toLowerCase();
  if (lower.includes("claude")) return { id: "claude", label: "Claude" };
  if (lower.includes("codex")) return { id: "codex", label: "Codex" };
  if (lower.includes("antigravity")) return { id: "antigravity", label: "Antigravity" };
  if (lower.includes("cursor")) return { id: "cursor", label: "Cursor" };
  if (lower.includes("opencode")) return { id: "opencode", label: "OpenCode" };
  if (lower.includes("kiro")) return { id: "kiro", label: "Kiro" };
  if (lower.includes("grok")) return { id: "grok", label: "Grok Build" };
  if (lower === "pi" || lower.startsWith("pi-") || lower.startsWith("pi_")) {
    return { id: "pi", label: "Pi" };
  }
  if (!raw) return { id: "other", label: fallbackLabel };
  const label = raw
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  return { id: lower, label };
}

function emptyCounts(): OverviewStatusCounts {
  return {
    attention: 0,
    working: 0,
    unread: 0,
    open: 0,
    needsYou: 0,
    totalActive: 0,
    totalOpen: 0,
  };
}

function addUrgencyToCounts(
  counts: {
    attention: number;
    working: number;
    unread: number;
    open: number;
    needsYou: number;
    totalActive: number;
    totalOpen: number;
  },
  urgency: OverviewThreadUrgency,
): void {
  counts.totalOpen += 1;
  if (isAttentionUrgency(urgency)) {
    counts.attention += 1;
    counts.needsYou += 1;
    counts.totalActive += 1;
  } else if (urgency === "working") {
    counts.working += 1;
    counts.totalActive += 1;
  } else if (urgency === "unread") {
    counts.unread += 1;
    counts.needsYou += 1;
    counts.totalActive += 1;
  } else {
    counts.open += 1;
  }
}

/**
 * Returns a settled thread's real last task activity timestamp (latest user message or run),
 * falling back to createdAt rather than settledAt/updatedAt so manually settling an old
 * thread today never stamps it as today or floats it above recent work.
 */
export function resolveDoneThreadTimestamp(
  thread: Pick<
    EnvironmentThreadShell,
    "latestUserMessageAt" | "latestRun" | "createdAt" | "settledAt" | "updatedAt"
  >,
): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const candidate of [
    thread.latestUserMessageAt,
    thread.latestRun?.requestedAt,
    thread.latestRun?.startedAt,
    thread.latestRun?.completedAt,
  ]) {
    if (candidate == null) continue;
    const parsed = Date.parse(candidate);
    if (!Number.isNaN(parsed) && parsed > latestMs) {
      latest = candidate;
      latestMs = parsed;
    }
  }
  if (latest !== null) return latest;
  for (const fallback of [thread.createdAt, thread.settledAt, thread.updatedAt]) {
    if (fallback != null && !Number.isNaN(Date.parse(fallback))) return fallback;
  }
  return null;
}

export function sortDoneThreads<
  T extends Pick<
    EnvironmentThreadShell,
    "id" | "latestUserMessageAt" | "latestRun" | "createdAt" | "settledAt" | "updatedAt"
  >,
>(threads: ReadonlyArray<T>): T[] {
  return threads
    .map((thread) => {
      const activityTs = resolveDoneThreadTimestamp(thread);
      const activityMs = activityTs === null ? 0 : Date.parse(activityTs);
      const settledMs = thread.settledAt != null ? Date.parse(thread.settledAt) : 0;
      return {
        thread,
        activityMs: Number.isNaN(activityMs) ? 0 : activityMs,
        settledMs: Number.isNaN(settledMs) ? 0 : settledMs,
      };
    })
    .toSorted(
      (left, right) =>
        right.activityMs - left.activityMs ||
        right.settledMs - left.settledMs ||
        (left.thread.id < right.thread.id ? -1 : left.thread.id > right.thread.id ? 1 : 0),
    )
    .map(({ thread }) => thread);
}

/**
 * Partitions already-sorted completed threads into Today / Yesterday / This week / Earlier
 * calendar buckets in local time so long completed histories stay scannable in the split rail.
 */
export function groupDoneThreadsByTime<
  T extends Pick<
    EnvironmentThreadShell,
    "latestUserMessageAt" | "latestRun" | "createdAt" | "settledAt" | "updatedAt"
  >,
>(threads: ReadonlyArray<T>, nowMs: number): ReadonlyArray<DoneTimeGroup<T>> {
  const nowDate = new Date(nowMs);
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;

  const buckets: Record<DoneTimeGroupKey, T[]> = {
    today: [],
    yesterday: [],
    "this-week": [],
    earlier: [],
  };

  for (const thread of threads) {
    const ts = resolveDoneThreadTimestamp(thread);
    const ms = ts !== null ? Date.parse(ts) : Number.NaN;
    if (Number.isNaN(ms) || ms < startOfWeek) {
      buckets.earlier.push(thread);
    } else if (ms >= startOfToday) {
      buckets.today.push(thread);
    } else if (ms >= startOfYesterday) {
      buckets.yesterday.push(thread);
    } else {
      buckets["this-week"].push(thread);
    }
  }

  return (["today", "yesterday", "this-week", "earlier"] as const)
    .map((key) => ({ key, items: buckets[key] }))
    .filter((group) => group.items.length > 0);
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

function compareOverviewItems(
  left: OverviewThreadItem,
  right: OverviewThreadItem,
  priorityScoreByKey?: Readonly<Record<string, number>>,
): number {
  if (priorityScoreByKey) {
    const leftScore = priorityScoreByKey[left.key] ?? 0;
    const rightScore = priorityScoreByKey[right.key] ?? 0;
    if (leftScore !== rightScore) return rightScore - leftScore;
  }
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
  const counts = {
    attention: 0,
    working: 0,
    unread: 0,
    open: 0,
    needsYou: 0,
    totalActive: 0,
    totalOpen: 0,
  };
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
  readonly bucket?: OverviewQueueBucket;
  readonly projectFilter?: string | null;
  readonly providerFilter?: string | null;
  /** Unsettled keys previously seen as unread in this Overview mount so viewing them in Split Inbox doesn't vanish them before settling. */
  readonly retainedReviewedKeys?: ReadonlySet<string>;
  /** Currently viewed thread key pinned inside the Needs-you bucket even after the user replies and it starts working. */
  readonly pinnedNeedsYouKey?: string | null;
  /** Optional resolved 4-level priority scores keyed by scoped thread key (higher sorts earlier within each group). */
  readonly priorityScoreByKey?: Readonly<Record<string, number>>;
  readonly scratchProjectLabel?: string;
  readonly otherProviderLabel?: string;
  readonly nowIso?: string;
}): WorkspaceOverviewSnapshot {
  const now = input.nowIso ?? new Date().toISOString();
  const activeBucket = input.bucket ?? "all";
  const projectFilter = input.projectFilter ?? null;
  const providerFilter = input.providerFilter ?? null;
  const retainedReviewedKeys = input.retainedReviewedKeys;
  const pinnedNeedsYouKey = activeBucket === "needs-you" ? (input.pinnedNeedsYouKey ?? null) : null;
  const scratchLabel = input.scratchProjectLabel ?? "Quick Chats";
  const otherProviderLabel = input.otherProviderLabel ?? "";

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

  const globalCounts = {
    attention: 0,
    working: 0,
    unread: 0,
    open: 0,
    needsYou: 0,
    totalActive: 0,
    totalOpen: 0,
  };
  const activeCountByDeviceId: Record<string, number> = {};
  const openCountByDeviceId: Record<string, number> = {};
  const needsYouCountByDeviceId: Record<string, number> = {};
  const workingCountByDeviceId: Record<string, number> = {};
  for (const device of input.devices) {
    activeCountByDeviceId[device.environmentId] = 0;
    openCountByDeviceId[device.environmentId] = 0;
    needsYouCountByDeviceId[device.environmentId] = 0;
    workingCountByDeviceId[device.environmentId] = 0;
  }

  const projectCountsForMenu = new Map<
    string,
    { title: string; deviceLabel: string; count: number }
  >();
  const providerCountsForMenu = new Map<string, { label: string; count: number }>();

  const itemsByProjectKey = new Map<string, OverviewThreadItem[]>();
  const attentionItems: OverviewThreadItem[] = [];
  const workingItems: OverviewThreadItem[] = [];
  const unreadItems: OverviewThreadItem[] = [];
  const idleItems: OverviewThreadItem[] = [];
  const nextReviewedKeys: string[] = [];
  let pinnedWorkingItem: OverviewThreadItem | null = null;

  for (const thread of visibleThreads) {
    const device = deviceById.get(thread.environmentId);
    if (!device) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const rawUrgency = classifyOverviewThread(thread, input.localLastVisitedAtById);
    const retainedAsUnread = rawUrgency === "idle" && retainedReviewedKeys?.has(key) === true;
    const urgency: OverviewThreadUrgency = retainedAsUnread ? "unread" : rawUrgency;
    if (rawUrgency === "unread" || retainedAsUnread) {
      nextReviewedKeys.push(key);
    }
    const provider = resolveOverviewProvider(thread, otherProviderLabel);
    const projectKey = `${thread.environmentId}:${thread.projectId}`;
    const project = projectByKey.get(projectKey) ?? null;

    addUrgencyToCounts(globalCounts, urgency);
    openCountByDeviceId[thread.environmentId] =
      (openCountByDeviceId[thread.environmentId] ?? 0) + 1;
    if (urgency === "working") {
      workingCountByDeviceId[thread.environmentId] =
        (workingCountByDeviceId[thread.environmentId] ?? 0) + 1;
    } else if (isAttentionUrgency(urgency) || urgency === "unread") {
      needsYouCountByDeviceId[thread.environmentId] =
        (needsYouCountByDeviceId[thread.environmentId] ?? 0) + 1;
    }
    if (isActiveUrgency(urgency)) {
      activeCountByDeviceId[thread.environmentId] =
        (activeCountByDeviceId[thread.environmentId] ?? 0) + 1;
    }

    if (input.deviceFilter !== "all" && thread.environmentId !== input.deviceFilter) continue;

    const isPinnedWorking =
      pinnedNeedsYouKey !== null && key === pinnedNeedsYouKey && urgency === "working";
    const matchesBucket =
      input.filter === "all-projects" ||
      (activeBucket === "all"
        ? isActiveUrgency(urgency)
        : activeBucket === "working"
          ? urgency === "working"
          : isAttentionUrgency(urgency) || urgency === "unread" || isPinnedWorking);

    if (matchesBucket) {
      // Honest cross-filter counts: project counts apply providerFilter (not projectFilter);
      // provider counts apply projectFilter (not providerFilter).
      if (providerFilter === null || provider.id === providerFilter) {
        const prev = projectCountsForMenu.get(projectKey);
        if (prev) {
          prev.count += 1;
        } else {
          projectCountsForMenu.set(projectKey, {
            title: project ? (project.isScratch ? scratchLabel : project.title) : scratchLabel,
            deviceLabel: device.label,
            count: 1,
          });
        }
      }
      if (projectFilter === null || projectKey === projectFilter) {
        const prev = providerCountsForMenu.get(provider.id);
        if (prev) {
          prev.count += 1;
        } else {
          providerCountsForMenu.set(provider.id, { label: provider.label, count: 1 });
        }
      }
    }

    if (projectFilter !== null && projectKey !== projectFilter) continue;
    if (providerFilter !== null && provider.id !== providerFilter) continue;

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
    } else if (urgency === "working") {
      workingItems.push(item);
      if (isPinnedWorking) {
        pinnedWorkingItem = item;
      }
    } else if (urgency === "unread") {
      unreadItems.push(item);
    } else {
      idleItems.push(item);
    }

    const bucket = itemsByProjectKey.get(projectKey);
    if (bucket) bucket.push(item);
    else itemsByProjectKey.set(projectKey, [item]);
  }

  const sortComparator = (left: OverviewThreadItem, right: OverviewThreadItem) =>
    compareOverviewItems(left, right, input.priorityScoreByKey);

  attentionItems.sort(sortComparator);
  workingItems.sort(sortComparator);
  unreadItems.sort(sortComparator);
  idleItems.sort(sortComparator);

  const needsYouItems: ReadonlyArray<OverviewThreadItem> = [...attentionItems, ...unreadItems];

  const orderedQueueItems: ReadonlyArray<OverviewThreadItem> =
    input.filter === "attention"
      ? attentionItems
      : activeBucket === "working"
        ? workingItems
        : activeBucket === "needs-you"
          ? pinnedWorkingItem
            ? [...needsYouItems, pinnedWorkingItem]
            : needsYouItems
          : [...attentionItems, ...unreadItems, ...workingItems];

  const projectFilterOptions: ReadonlyArray<OverviewProjectFilterOption> = [
    ...projectCountsForMenu.entries(),
  ]
    .map(([key, value]) => ({ key, ...value }))
    .toSorted((left, right) => right.count - left.count || left.title.localeCompare(right.title));

  const providerFilterOptions: ReadonlyArray<OverviewProviderFilterOption> =
    providerCountsForMenu.size > 1 || providerFilter !== null
      ? [...providerCountsForMenu.entries()]
          .map(([id, value]) => ({ id, ...value }))
          .toSorted(
            (left, right) => right.count - left.count || left.label.localeCompare(right.label),
          )
      : [];

  const activeDevices =
    input.deviceFilter === "all"
      ? input.devices
      : input.devices.filter((device) => device.environmentId === input.deviceFilter);

  const deviceSections: OverviewDeviceSection[] = [];
  for (const device of activeDevices) {
    const deviceProjects = input.projects.filter(
      (project) =>
        project.environmentId === device.environmentId &&
        project.archivedAt == null &&
        (projectFilter === null || `${project.environmentId}:${project.id}` === projectFilter),
    );
    const deviceCounts = {
      attention: 0,
      working: 0,
      unread: 0,
      open: 0,
      needsYou: 0,
      totalActive: 0,
      totalOpen: 0,
    };
    const projectCards: OverviewProjectCard[] = [];

    for (const project of deviceProjects) {
      const projectKey = `${project.environmentId}:${project.id}`;
      const allProjectItems = (itemsByProjectKey.get(projectKey) ?? []).toSorted(sortComparator);
      const cardCounts = {
        attention: 0,
        working: 0,
        unread: 0,
        open: 0,
        needsYou: 0,
        totalActive: 0,
        totalOpen: 0,
      };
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
          ? providerFilter !== null
            ? allProjectItems.length > 0
            : !project.isScratch || allProjectItems.length > 0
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

    if (projectCards.length > 0 || (input.filter === "all-projects" && projectFilter === null)) {
      deviceSections.push({
        device,
        counts: deviceCounts.totalOpen > 0 ? deviceCounts : emptyCounts(),
        projectCards,
      });
    }
  }

  return {
    counts: globalCounts,
    attentionItems,
    workingItems,
    unreadItems,
    idleItems,
    needsYouItems,
    pinnedWorkingItem,
    nextReviewedKeys,
    orderedQueueItems,
    activeCountByDeviceId,
    openCountByDeviceId,
    needsYouCountByDeviceId,
    workingCountByDeviceId,
    projectFilterOptions,
    providerFilterOptions,
    deviceSections,
  };
}

export interface OverviewSelectionState {
  readonly key: string;
  readonly followAttention: boolean;
  /** Former slot index in the rendered queue so removing/replying advances to its immediate neighbor. */
  readonly index?: number;
}

/**
 * Derives the focused Split Inbox key: keeps the user's open thread rock-solid while
 * it remains in the visible queue (never yanking away when they approve or reply and it
 * begins running), and advances to its former slot's immediate neighbor once it actually
 * leaves the queue (e.g. explicitly settled).
 */
export function resolveOverviewSelectionKey(input: {
  readonly selection: OverviewSelectionState | null;
  readonly attentionItems: ReadonlyArray<OverviewThreadItem>;
  readonly orderedItems: ReadonlyArray<OverviewThreadItem>;
}): string | null {
  const { selection, orderedItems } = input;
  if (orderedItems.length === 0) return null;
  if (selection === null) {
    return orderedItems[0]!.key;
  }

  if (orderedItems.some((item) => item.key === selection.key)) {
    return selection.key;
  }

  if (selection.index !== undefined) {
    const clamped = Math.max(0, Math.min(selection.index, orderedItems.length - 1));
    return orderedItems[clamped]!.key;
  }

  return orderedItems[0]!.key;
}

/**
 * Computes the next Split Inbox selection after removing (e.g. settling) a thread,
 * advancing to its immediate neighbor rather than jumping back to the top of the list.
 */
export function resolveSelectionAfterRemoval(input: {
  readonly removedKey: string;
  readonly currentSelectedKey: string | null;
  readonly orderedItems: ReadonlyArray<OverviewThreadItem>;
}): OverviewSelectionState | null {
  if (input.currentSelectedKey !== input.removedKey) return null;
  const index = input.orderedItems.findIndex((item) => item.key === input.removedKey);
  if (index < 0) return null;
  const next = input.orderedItems[index + 1] ?? input.orderedItems[index - 1] ?? null;
  if (!next) return null;
  const nextIndex = index + 1 < input.orderedItems.length ? index : Math.max(0, index - 1);
  return {
    key: next.key,
    followAttention: isAttentionUrgency(next.urgency),
    index: nextIndex,
  };
}

function compactSingleLine(raw: string, maxLen = 84): string {
  const normalized = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1).trimEnd()}…`;
}

function shortFileBase(fileName: string): string {
  const trimmed = fileName.trim();
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

export function formatElapsedClock(startedAt: string | null, nowMs: number): string | null {
  if (!startedAt) return null;
  const startedMs = Date.parse(startedAt);
  if (Number.isNaN(startedMs)) return null;
  const totalSec = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatCompactAge(
  timestampMs: number,
  nowMs: number,
  messages: Pick<
    OverviewActivityMessages,
    "overviewAgeNow" | "overviewAgeMinutes" | "overviewAgeHours" | "overviewAgeDays"
  >,
): string {
  if (!(timestampMs > 0)) return "";
  const deltaSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (deltaSec < 60) return messages.overviewAgeNow;
  const mins = Math.floor(deltaSec / 60);
  if (mins < 60) return messages.overviewAgeMinutes(mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return messages.overviewAgeHours(hours);
  const days = Math.floor(hours / 24);
  return messages.overviewAgeDays(days);
}

export function extractShellActivityLine(
  thread: EnvironmentThreadShell,
  urgency: OverviewThreadUrgency,
  messages: OverviewActivityMessages,
): string {
  if (thread.pendingSubagentRequest === "approval") {
    return messages.overviewActSubagentApproval;
  }
  if (thread.pendingSubagentRequest === "user_input") {
    return messages.overviewActSubagentInput;
  }
  if (urgency === "failed") {
    const err = thread.runtime?.lastError?.trim();
    if (err) return compactSingleLine(err, 72);
    if (thread.runtime?.usageLimitResetAt || thread.limitRecovery) {
      return messages.overviewActRateLimited;
    }
    return messages.overviewActRunFailed;
  }
  if (urgency === "approval") {
    return messages.overviewActAwaitingApproval;
  }
  if (urgency === "input") {
    return messages.overviewActAwaitingInput;
  }
  if (urgency === "request") {
    return messages.overviewActGuestRequest;
  }
  if (urgency === "working") {
    if ((thread.runningSubagentCount ?? 0) > 0) {
      return messages.overviewActSubagentsWorking(thread.runningSubagentCount!);
    }
    if (thread.blockedOnThreadWait) {
      return messages.overviewActWaitingDelegated;
    }
    if (thread.goal?.objective?.trim()) {
      return compactSingleLine(thread.goal.objective, 72);
    }
    return messages.overviewActWorking;
  }
  if (urgency === "unread") {
    if (thread.hasActionableProposedPlan) {
      return messages.overviewActPlanReady;
    }
    return messages.overviewActFinishedTurn;
  }
  return "";
}

export function extractProjectionLiveSummary(
  projection: OrchestrationV2ThreadProjection | null,
  urgency: OverviewThreadUrgency,
  messages: OverviewActivityMessages,
): OverviewLiveSummary | null {
  if (!projection) return null;

  const items = projection.turnItems;
  let latestAssistantText: string | null = null;
  let liveVerb: string | null = null;
  let diffAdditions = 0;
  let diffDeletions = 0;
  let hasDiff = false;

  const latestRunId = projection.runs.at(-1)?.id ?? null;
  let lastUserMessageIndex = -1;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const entry = items[i]!;
    if (entry.type === "user_message" && entry.text.trim()) {
      lastUserMessageIndex = i;
      break;
    }
  }
  const isCurrentTurnItem = (index: number, runId: string | null | undefined): boolean =>
    index > lastUserMessageIndex && (latestRunId === null || runId === latestRunId);

  // Prefer the current turn's checkpoint totals; otherwise sum file_change items in the current turn.
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]!;
    if (!isCurrentTurnItem(i, item.runId)) continue;
    if (item.type === "checkpoint") {
      if (item.filesTotal) {
        diffAdditions = item.filesTotal.additions;
        diffDeletions = item.filesTotal.deletions;
        hasDiff = diffAdditions > 0 || diffDeletions > 0;
        break;
      }
      if (item.files.length > 0) {
        let add = 0;
        let del = 0;
        for (const f of item.files) {
          add += f.additions;
          del += f.deletions;
        }
        diffAdditions = add;
        diffDeletions = del;
        hasDiff = add > 0 || del > 0;
        break;
      }
    }
  }

  if (!hasDiff) {
    let add = 0;
    let del = 0;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i]!;
      if (!isCurrentTurnItem(i, item.runId)) continue;
      if (item.type === "file_change") {
        add += item.additions ?? 0;
        del += item.deletions ?? 0;
      }
    }
    if (add > 0 || del > 0) {
      diffAdditions = add;
      diffDeletions = del;
      hasDiff = true;
    }
  }

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]!;
    if (!isCurrentTurnItem(i, item.runId)) continue;
    if (latestAssistantText === null && item.type === "assistant_message" && item.text.trim()) {
      latestAssistantText = compactSingleLine(item.text, 120);
    }

    if (liveVerb !== null) continue;

    if (urgency === "approval" && item.type === "approval_request" && item.status !== "completed") {
      const detail = item.prompt?.trim() || item.reason?.trim();
      if (detail) {
        liveVerb = compactSingleLine(detail, 68);
        continue;
      }
    }

    if (urgency === "input" && item.type === "user_input_request" && item.status !== "completed") {
      const firstQuestion = item.questions[0]?.question?.trim();
      if (firstQuestion) {
        liveVerb = compactSingleLine(firstQuestion, 68);
        continue;
      }
    }

    if (urgency === "failed" && item.type === "error" && item.failure.message.trim()) {
      liveVerb = compactSingleLine(item.failure.message, 68);
      continue;
    }

    if (urgency === "working") {
      if (item.type === "command_execution" && item.input.trim()) {
        liveVerb = messages.overviewActRunningCmd(compactSingleLine(item.input, 52));
      } else if (item.type === "file_change") {
        liveVerb = messages.overviewActEditingFile(shortFileBase(item.fileName));
      } else if (item.type === "file_search") {
        const pat = item.pattern ? compactSingleLine(item.pattern, 36) : "";
        liveVerb = pat
          ? messages.overviewActSearchingPattern(pat)
          : messages.overviewActSearchingWorkspace;
      } else if (item.type === "web_search") {
        const query = item.patterns?.[0] ? compactSingleLine(item.patterns[0], 36) : "";
        liveVerb = query
          ? messages.overviewActSearchingWebQuery(query)
          : messages.overviewActSearchingWeb;
      } else if (item.type === "subagent") {
        const subTitle = item.title?.trim() || item.progress?.trim();
        if (subTitle) {
          liveVerb = messages.overviewActSubagentProgress(compactSingleLine(subTitle, 44));
        }
      } else if (item.type === "dynamic_tool" && item.toolName) {
        liveVerb = messages.overviewActRunningTool(compactSingleLine(item.toolName, 44));
      } else if (item.type === "reasoning" && item.streaming) {
        liveVerb = messages.overviewActThinking;
      } else if (item.type === "assistant_message" && item.streaming && item.text.trim()) {
        liveVerb = compactSingleLine(item.text, 68);
      }
    }
  }

  if (liveVerb === null && urgency === "unread" && latestAssistantText !== null) {
    liveVerb = compactSingleLine(latestAssistantText, 72);
  }

  if (liveVerb === null && latestAssistantText === null && !hasDiff) return null;

  return {
    verb: liveVerb ?? "",
    latestAssistantText,
    diffAdditions,
    diffDeletions,
    hasDiff,
  };
}
