/**
 * The sidebar's section plan: which sections show, in what order, whether each is open and the
 * rows each lists. Pure data — no React, no DOM, no messages — so the sidebar maps it onto the
 * components it already has. Reads `SidebarSectionsInput`, returns `SidebarSectionPlan`.
 */
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { groupSidebarThreadsByProject } from "../components/Sidebar.logic";
import { holdsAllSidebarThreads, isSidebarThreadClaimed } from "../product/sidebarThreadClaims";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";

/** A section's id: its collapse key, and the key its renderer uses. */
export type SidebarSectionId =
  | "navigation"
  | "computers"
  | "pinned"
  | "projects-group"
  | "chats"
  | "working"
  | "snoozed"
  | "settled"
  | `device:${string}`
  | `feature:${string}`;

/** Open unless listed here: the three shelves start closed, as they do in the sidebar today. */
const DEFAULT_SIDEBAR_SECTION_OPEN: Readonly<Record<string, boolean>> = {
  navigation: true,
  computers: true,
  pinned: true,
  "projects-group": true,
  chats: true,
  working: false,
  snoozed: false,
  settled: false,
};

export interface SidebarNavigationInput {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  /** Position among the rows, as the feature declared it; unordered rows go last. */
  readonly order?: number;
}

export interface SidebarNavigationRowPlan {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly active: boolean;
}

export interface SidebarComputerInput {
  /** `environmentId`. */
  readonly environmentId: string;
  readonly label: string;
  readonly connected: boolean;
  readonly primary: boolean;
  /** On another machine: worth a section even when it is the only one. */
  readonly remote: boolean;
  readonly active: boolean;
}

export interface SidebarComputerRowPlan extends SidebarComputerInput {
  readonly key: string;
}

/** A feature's section: it owns the rows and renders them; the plan places and collapses it. */
export interface SidebarFeatureSectionInput {
  readonly id: string;
  readonly rows: ReadonlyArray<{ readonly key: string; readonly active?: boolean }>;
  /** A section that still shows with no rows. Absent: it hides. */
  readonly showEmpty?: boolean;
}

export interface SidebarFeatureRowPlan {
  readonly key: string;
  readonly active: boolean;
}

/** The thread fields the plan keys threads by and folds into project folders. */
export interface SidebarThreadRow {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly projectId: ProjectId;
}

/** `partitionSidebarThreads()`'s lists, as it names them. */
export interface SidebarThreadListsInput<TThread extends SidebarThreadRow> {
  readonly pinnedThreads: ReadonlyArray<TThread>;
  readonly activeThreads: ReadonlyArray<TThread>;
  readonly workingThreads: ReadonlyArray<TThread>;
  readonly snoozedThreads: ReadonlyArray<TThread>;
  readonly settledThreads: ReadonlyArray<TThread>;
  /** Settled threads not loaded yet, so the Settled header counts them. */
  readonly settledUnloadedCount?: number;
}

export interface SidebarSectionsMode {
  /** The icon rail: nothing collapses. */
  readonly compact?: boolean;
  /** Boring mode: Active threads split into real project folders (`projects-group`) and scratch chats (`chats`). */
  readonly boringSidebar?: boolean;
  /** The Working shelf is on. Its section also needs threads in it. */
  readonly workingShelf?: boolean;
}

/**
 * Everything the plan reads. Each field carries its source, and a missing one reads as "none":
 * no projects, nothing claimed, the default collapse state, a full-width sidebar.
 */
export interface SidebarSectionsInput<TThread extends SidebarThreadRow> {
  /** `WEB_PRODUCT.navigation` rows, the footer placement already dropped. */
  readonly navigation: ReadonlyArray<SidebarNavigationInput>;
  /** The page the router shows; no pathname reads as no active row. */
  readonly pathname?: string;
  /** Machines to switch between; one local machine alone shows no section. */
  readonly computers?: ReadonlyArray<SidebarComputerInput>;
  /** `useSidebarProjectGroups()` snapshots; used to identify scratch vs real projects. */
  readonly projects: ReadonlyArray<SidebarProjectSnapshot>;
  readonly isScratch: (project: SidebarProjectSnapshot) => boolean;
  /** Feature sections with the rows they own: Bots in the future. Hidden when empty unless `showEmpty`. */
  readonly features?: ReadonlyArray<SidebarFeatureSectionInput>;
  /** `partitionSidebarThreads()`, as it names its lists. */
  readonly threads: SidebarThreadListsInput<TThread>;
  /** `useClaimedSidebarThreadKeys()`: a bot's chat leaves the thread lists for Bots. */
  readonly claimedThreadKeys?: ReadonlySet<string>;
  /** Collapse state by section id; `readSidebarSectionsOpen()` holds the stored one. */
  readonly open?: Readonly<Record<string, boolean>>;
  readonly mode?: SidebarSectionsMode;
  /** Boring mode's project groups; absent or null keeps Active threads flat under `chats`. */
  readonly folderGroups?: ReadonlyArray<SidebarProjectSnapshot> | null;
  readonly isFolderOpen?: (project: SidebarProjectSnapshot) => boolean;
  readonly keepEmptyFolder?: (project: SidebarProjectSnapshot) => boolean;
}

export interface SidebarFolderPlan {
  readonly key: string;
  readonly displayName: string;
  readonly open: boolean;
  readonly threadKeys: ReadonlyArray<string>;
}

/**
 * One planned section. Rows are data only: copy, icons, selection and drop targets stay in the
 * sidebar. The top fixed region comes first (`navigation`, `computers`), then the thread-list
 * region (`pinned`, `projects-group` in boring mode, `chats`, `feature:…` such as Bots when
 * populated, `working`, `snoozed`, `settled`). Ids are collapse keys and React keys.
 */
export type SidebarSectionPlan =
  | {
      readonly kind: "nav";
      readonly id: "navigation";
      readonly rows: ReadonlyArray<SidebarNavigationRowPlan>;
    }
  | {
      readonly kind: "computers";
      readonly id: "computers";
      readonly open: boolean;
      readonly rows: ReadonlyArray<SidebarComputerRowPlan>;
    }
  | {
      readonly kind: "pinned";
      readonly id: "pinned";
      readonly open: boolean;
      readonly count: number;
      readonly threadKeys: ReadonlyArray<string>;
    }
  | {
      readonly kind: "projects-group";
      readonly id: "projects-group";
      readonly open: boolean;
      readonly count: number;
      readonly threadKeys: ReadonlyArray<string>;
      /** A feature holds every thread of a computer back until it knows its own: say nothing yet. */
      readonly pending: boolean;
      readonly folders: ReadonlyArray<SidebarFolderPlan>;
    }
  | {
      readonly kind: "chats";
      readonly id: "chats";
      readonly open: boolean;
      readonly count: number;
      readonly threadKeys: ReadonlyArray<string>;
      readonly pending: boolean;
    }
  | {
      readonly kind: "feature";
      readonly id: `feature:${string}`;
      readonly featureId: string;
      readonly open: boolean;
      readonly rows: ReadonlyArray<SidebarFeatureRowPlan>;
    }
  | {
      readonly kind: "working";
      readonly id: "working";
      readonly open: boolean;
      readonly count: number;
      readonly threadKeys: ReadonlyArray<string>;
    }
  | {
      readonly kind: "snoozed";
      readonly id: "snoozed";
      readonly open: boolean;
      readonly count: number;
      readonly threadKeys: ReadonlyArray<string>;
    }
  | {
      readonly kind: "settled";
      readonly id: "settled";
      readonly open: boolean;
      readonly count: number;
      readonly threadKeys: ReadonlyArray<string>;
    };

const NO_CLAIMED_THREAD_KEYS: ReadonlySet<string> = new Set();
const NO_OPEN_STATE: Readonly<Record<string, boolean>> = {};
const NO_FEATURES: ReadonlyArray<SidebarFeatureSectionInput> = [];
const NO_COMPUTERS: ReadonlyArray<SidebarComputerInput> = [];
const ALWAYS_CLOSED = () => false;

function isActivePath(path: string, pathname: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function collectScratchProjectRefKeys(
  groups: ReadonlyArray<SidebarProjectSnapshot>,
  isScratch: (project: SidebarProjectSnapshot) => boolean,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const group of groups) {
    if (!isScratch(group)) continue;
    for (const ref of group.memberProjectRefs) {
      keys.add(`${ref.environmentId}:${ref.projectId}`);
    }
  }
  return keys;
}

export function planSidebarSections<TThread extends SidebarThreadRow>(
  input: SidebarSectionsInput<TThread>,
): ReadonlyArray<SidebarSectionPlan> {
  const compact = input.mode?.compact === true;
  const open = input.open ?? NO_OPEN_STATE;
  const isOpen = (id: SidebarSectionId): boolean =>
    compact || (open[id] ?? DEFAULT_SIDEBAR_SECTION_OPEN[id] ?? true);
  const claimed = input.claimedThreadKeys ?? NO_CLAIMED_THREAD_KEYS;
  const pending = holdsAllSidebarThreads(claimed);
  const threadKey = (thread: TThread) =>
    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  // A claimed thread belongs to the feature that lists it (a bot's chat), not to the thread lists.
  const listedThreads = (threads: ReadonlyArray<TThread>): ReadonlyArray<TThread> =>
    threads.filter(
      (thread) => !isSidebarThreadClaimed(claimed, thread.environmentId, threadKey(thread)),
    );

  const sections: SidebarSectionPlan[] = [];

  const navigation = input.navigation
    .toSorted((left, right) => {
      const leftOrder = left.order ?? Number.POSITIVE_INFINITY;
      const rightOrder = right.order ?? Number.POSITIVE_INFINITY;
      return leftOrder === rightOrder ? 0 : leftOrder < rightOrder ? -1 : 1;
    })
    .map((row): SidebarNavigationRowPlan => ({
      id: row.id,
      label: row.label,
      path: row.path,
      active: input.pathname !== undefined && isActivePath(row.path, input.pathname),
    }));
  if (navigation.length > 0) {
    sections.push({ kind: "nav", id: "navigation", rows: navigation });
  }

  const computers = input.computers ?? NO_COMPUTERS;
  // One machine alone needs no switcher; a remote one still earns the section.
  if (computers.length > 1 || computers.some((row) => row.remote)) {
    sections.push({
      kind: "computers",
      id: "computers",
      open: isOpen("computers"),
      rows: computers.map((row) => ({ ...row, key: row.environmentId })),
    });
  }

  const pinnedKeys = listedThreads(input.threads.pinnedThreads).map(threadKey);
  if (pinnedKeys.length > 0) {
    sections.push({
      kind: "pinned",
      id: "pinned",
      open: isOpen("pinned"),
      count: pinnedKeys.length,
      threadKeys: pinnedKeys,
    });
  }

  const activeThreads = listedThreads(input.threads.activeThreads);
  const folderGroups = input.folderGroups ?? null;
  const isBoringMode = input.mode?.boringSidebar === true && folderGroups !== null;

  if (isBoringMode) {
    const scratchRefKeys = collectScratchProjectRefKeys(
      [...input.projects, ...folderGroups],
      input.isScratch,
    );
    const realFolderGroups = folderGroups.filter((group) => !input.isScratch(group));
    const realActiveThreads: TThread[] = [];
    const scratchActiveThreads: TThread[] = [];
    for (const thread of activeThreads) {
      if (scratchRefKeys.has(`${thread.environmentId}:${thread.projectId}`)) {
        scratchActiveThreads.push(thread);
      } else {
        realActiveThreads.push(thread);
      }
    }
    const folders = groupSidebarThreadsByProject(
      realFolderGroups,
      realActiveThreads,
      input.keepEmptyFolder ?? ALWAYS_CLOSED,
    ).map((folder): SidebarFolderPlan => ({
      key: folder.group.projectKey,
      displayName: folder.group.displayName,
      open: input.isFolderOpen?.(folder.group) ?? true,
      threadKeys: folder.threads.map(threadKey),
    }));
    const projectThreadKeys = folders.flatMap((folder) => folder.threadKeys);
    sections.push({
      kind: "projects-group",
      id: "projects-group",
      open: isOpen("projects-group"),
      count: projectThreadKeys.length,
      threadKeys: projectThreadKeys,
      pending,
      folders,
    });
    const chatThreadKeys = scratchActiveThreads.map(threadKey);
    sections.push({
      kind: "chats",
      id: "chats",
      open: isOpen("chats"),
      count: chatThreadKeys.length,
      threadKeys: chatThreadKeys,
      pending,
    });
  } else {
    // Flat mode: no Projects header; every active thread sits directly under Chats.
    const chatThreadKeys = activeThreads.map(threadKey);
    sections.push({
      kind: "chats",
      id: "chats",
      open: isOpen("chats"),
      count: chatThreadKeys.length,
      threadKeys: chatThreadKeys,
      pending,
    });
  }

  // Feature sections (e.g. Bots) sit as peer sections after Chats; hidden when empty.
  for (const feature of input.features ?? NO_FEATURES) {
    const rows: ReadonlyArray<SidebarFeatureRowPlan> = feature.rows.map((row) => ({
      key: row.key,
      active: row.active === true,
    }));
    if (rows.length === 0 && feature.showEmpty !== true) continue;
    sections.push({
      kind: "feature",
      id: `feature:${feature.id}`,
      featureId: feature.id,
      open: isOpen(`feature:${feature.id}`),
      rows,
    });
  }

  const workingKeys = listedThreads(input.threads.workingThreads).map(threadKey);
  if (input.mode?.workingShelf !== false && workingKeys.length > 0) {
    sections.push({
      kind: "working",
      id: "working",
      open: isOpen("working"),
      count: workingKeys.length,
      threadKeys: workingKeys,
    });
  }

  const snoozedKeys = listedThreads(input.threads.snoozedThreads).map(threadKey);
  if (snoozedKeys.length > 0) {
    sections.push({
      kind: "snoozed",
      id: "snoozed",
      open: isOpen("snoozed"),
      count: snoozedKeys.length,
      threadKeys: snoozedKeys,
    });
  }

  // The settled shelf keeps its header at zero, as the sidebar shows it today.
  const settledKeys = listedThreads(input.threads.settledThreads).map(threadKey);
  sections.push({
    kind: "settled",
    id: "settled",
    open: isOpen("settled"),
    count: settledKeys.length + Math.max(0, input.threads.settledUnloadedCount ?? 0),
    threadKeys: settledKeys,
  });

  return sections;
}
