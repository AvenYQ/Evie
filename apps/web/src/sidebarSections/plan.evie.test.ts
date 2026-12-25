/**
 * Evie B6: the sidebar's section plan. The plan says which sections show, in what order, whether
 * each is open and which rows it lists; the sidebar keeps its own markup, motion and drop targets.
 * These tests fix that contract, including the split between real project folders (`projects-group`)
 * and scratch/flat chats (`chats`), and the claim that keeps a bot's chat out of thread lists.
 */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import { allSidebarThreadsClaimKey } from "../product/sidebarThreadClaims";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { planSidebarSections, type SidebarSectionPlan, type SidebarThreadRow } from "./plan";
import {
  readSidebarSectionsOpen,
  setSidebarSectionOpen,
  writeSidebarSectionsOpen,
} from "./sectionOpenStore";

const environmentId = EnvironmentId.make("environment-local");

function projectGroup(input: {
  readonly projectKey: string;
  readonly displayName?: string;
  readonly archived?: boolean;
  readonly isScratch?: boolean;
  readonly physicalProjectKeys?: ReadonlyArray<string>;
}): SidebarProjectSnapshot {
  const displayName = input.displayName ?? input.projectKey;
  return {
    projectKey: input.projectKey,
    displayName,
    archived: input.archived ?? false,
    isScratch: input.isScratch ?? false,
    pinned: false,
    memberProjects: (input.physicalProjectKeys ?? [input.projectKey]).map((physicalProjectKey) => ({
      physicalProjectKey,
      environmentLabel: null,
    })),
    // Folders map a thread's project to its group, so the fixture's member ref carries its key.
    memberProjectRefs: [scopeProjectRef(environmentId, ProjectId.make(input.projectKey))],
  } as unknown as SidebarProjectSnapshot;
}

function thread(id: string, projectKey = "project-alpha"): SidebarThreadRow {
  return {
    environmentId,
    id: ThreadId.make(id),
    projectId: ProjectId.make(projectKey),
  };
}

const threadKey = (id: string) => `${environmentId}:${id}`;

function baseInput(): Parameters<typeof planSidebarSections<SidebarThreadRow>>[0] {
  return {
    navigation: [],
    computers: [],
    projects: [],
    isScratch: (project) => project.isScratch === true,
    threads: {
      pinnedThreads: [],
      activeThreads: [],
      workingThreads: [],
      snoozedThreads: [],
      settledThreads: [],
    },
    mode: {},
  };
}

function section<TKind extends SidebarSectionPlan["kind"]>(
  sections: ReadonlyArray<SidebarSectionPlan>,
  kind: TKind,
): Extract<SidebarSectionPlan, { kind: TKind }> {
  const found = sections.find((candidate) => candidate.kind === kind);
  if (found === undefined) throw new Error(`No ${kind} section in the plan.`);
  return found as Extract<SidebarSectionPlan, { kind: TKind }>;
}

const sectionIds = (sections: ReadonlyArray<SidebarSectionPlan>) => sections.map((it) => it.id);

describe("planSidebarSections", () => {
  it("lists navigation before the thread sections in boring mode: projects-group, chats, then features and shelves", () => {
    const alpha = projectGroup({ projectKey: "project-alpha", displayName: "Alpha" });
    const scratch = projectGroup({
      projectKey: "project-scratch",
      displayName: "Scratch",
      isScratch: true,
    });
    const sections = planSidebarSections({
      ...baseInput(),
      navigation: [
        { id: "workers", label: "Workers", path: "/workers", order: 30 },
        { id: "tasks", label: "Tasks", path: "/tasks", order: 20 },
      ],
      pathname: "/tasks/thread-1",
      computers: [
        {
          environmentId: "environment-local",
          label: "This Mac",
          connected: true,
          primary: true,
          remote: false,
          active: true,
        },
        {
          environmentId: "environment-vps",
          label: "Build box",
          connected: true,
          primary: false,
          remote: true,
          active: false,
        },
      ],
      projects: [alpha, scratch],
      folderGroups: [alpha, scratch],
      features: [{ id: "bots", rows: [{ key: "bot-1" }] }],
      threads: {
        pinnedThreads: [thread("thread-pinned")],
        activeThreads: [
          thread("thread-alpha", "project-alpha"),
          thread("thread-scratch", "project-scratch"),
        ],
        workingThreads: [thread("thread-working")],
        snoozedThreads: [thread("thread-snoozed")],
        settledThreads: [thread("thread-settled")],
      },
      mode: { boringSidebar: true, workingShelf: true },
    });

    expect(sectionIds(sections)).toEqual([
      "navigation",
      "computers",
      "pinned",
      "projects-group",
      "chats",
      "feature:bots",
      "working",
      "snoozed",
      "settled",
    ]);
    expect(section(sections, "nav").rows.map((row) => row.id)).toEqual(["tasks", "workers"]);
    expect(section(sections, "nav").rows.map((row) => row.active)).toEqual([true, false]);
    expect(section(sections, "computers").rows.map((row) => row.key)).toEqual([
      "environment-local",
      "environment-vps",
    ]);
    expect(section(sections, "projects-group").folders).toEqual([
      {
        key: "project-alpha",
        displayName: "Alpha",
        open: true,
        threadKeys: [threadKey("thread-alpha")],
      },
    ]);
    expect(section(sections, "chats").threadKeys).toEqual([threadKey("thread-scratch")]);
  });

  it("omits projects-group in flat mode and lists every active thread under chats", () => {
    const alpha = projectGroup({ projectKey: "project-alpha", displayName: "Alpha" });
    const scratch = projectGroup({
      projectKey: "project-scratch",
      displayName: "Scratch",
      isScratch: true,
    });
    const sections = planSidebarSections({
      ...baseInput(),
      projects: [alpha, scratch],
      folderGroups: null,
      mode: { boringSidebar: false },
      threads: {
        ...baseInput().threads,
        activeThreads: [
          thread("thread-alpha", "project-alpha"),
          thread("thread-scratch", "project-scratch"),
        ],
      },
    });

    expect(sectionIds(sections)).toEqual(["chats", "settled"]);
    expect(section(sections, "chats").threadKeys).toEqual([
      threadKey("thread-alpha"),
      threadKey("thread-scratch"),
    ]);
    expect(section(sections, "chats").count).toBe(2);
  });

  it("keeps the navigation and computers sections away when there is nothing to switch to", () => {
    expect(sectionIds(planSidebarSections(baseInput()))).toEqual(["chats", "settled"]);

    const oneMachine = planSidebarSections({
      ...baseInput(),
      computers: [
        {
          environmentId: "environment-local",
          label: "This Mac",
          connected: true,
          primary: true,
          remote: false,
          active: true,
        },
      ],
    });
    expect(sectionIds(oneMachine)).not.toContain("computers");
  });

  it("reads each section's open flag from the stored state, falling back to its default", () => {
    const alpha = projectGroup({ projectKey: "project-alpha" });
    const sections = planSidebarSections({
      ...baseInput(),
      projects: [alpha],
      folderGroups: [alpha],
      features: [{ id: "bots", rows: [{ key: "bot-1" }] }],
      threads: {
        pinnedThreads: [thread("thread-pinned")],
        activeThreads: [thread("thread-active")],
        workingThreads: [thread("thread-working")],
        snoozedThreads: [thread("thread-snoozed")],
        settledThreads: [thread("thread-settled")],
      },
      open: {
        "projects-group": false,
        chats: false,
        working: true,
        settled: true,
        "feature:bots": false,
      },
      mode: { boringSidebar: true, workingShelf: true },
    });

    expect(section(sections, "projects-group").open).toBe(false);
    expect(section(sections, "chats").open).toBe(false);
    expect(section(sections, "feature").open).toBe(false);
    expect(section(sections, "working").open).toBe(true);
    expect(section(sections, "settled").open).toBe(true);
    // Untouched sections keep their defaults: Pinned open, Snoozed closed with the other shelves.
    expect(section(sections, "pinned").open).toBe(true);
    expect(section(sections, "snoozed").open).toBe(false);
  });

  it("keeps a feature's claimed threads out of the thread lists", () => {
    const sections = planSidebarSections({
      ...baseInput(),
      threads: {
        pinnedThreads: [thread("thread-pinned")],
        activeThreads: [thread("thread-active"), thread("thread-bot")],
        workingThreads: [],
        snoozedThreads: [],
        settledThreads: [thread("thread-bot")],
      },
      claimedThreadKeys: new Set([threadKey("thread-bot"), threadKey("thread-pinned")]),
    });

    expect(section(sections, "chats").threadKeys).toEqual([threadKey("thread-active")]);
    expect(section(sections, "chats").count).toBe(1);
    expect(section(sections, "chats").pending).toBe(false);
    expect(section(sections, "settled").threadKeys).toEqual([]);
    expect(section(sections, "settled").count).toBe(0);
    // A claim that empties Pinned takes the section away, as no pins does.
    expect(sectionIds(sections)).not.toContain("pinned");
  });

  it("says nothing yet while a feature holds every thread of a computer back", () => {
    const sections = planSidebarSections({
      ...baseInput(),
      threads: { ...baseInput().threads, activeThreads: [thread("thread-bot")] },
      claimedThreadKeys: new Set([allSidebarThreadsClaimKey(environmentId)]),
    });

    expect(section(sections, "chats").threadKeys).toEqual([]);
    expect(section(sections, "chats").pending).toBe(true);
  });

  it("shows the Bots section only while a feature has rows to list", () => {
    expect(sectionIds(planSidebarSections(baseInput()))).not.toContain("feature:bots");
    expect(
      sectionIds(planSidebarSections({ ...baseInput(), features: [{ id: "bots", rows: [] }] })),
    ).not.toContain("feature:bots");
    expect(
      sectionIds(
        planSidebarSections({
          ...baseInput(),
          features: [{ id: "bots", rows: [], showEmpty: true }],
        }),
      ),
    ).toContain("feature:bots");
  });

  it("folds boring mode's real project threads into projects-group and routes scratch threads to chats, claims first", () => {
    const alpha = projectGroup({ projectKey: "project-alpha", displayName: "Alpha" });
    const beta = projectGroup({ projectKey: "project-beta", displayName: "Beta" });
    const scratch = projectGroup({
      projectKey: "project-scratch",
      displayName: "Scratch",
      isScratch: true,
    });
    const sections = planSidebarSections({
      ...baseInput(),
      projects: [alpha, beta, scratch],
      folderGroups: [alpha, beta, scratch],
      isFolderOpen: (project) => project.projectKey !== "project-alpha",
      mode: { boringSidebar: true },
      threads: {
        ...baseInput().threads,
        activeThreads: [
          thread("thread-alpha", "project-alpha"),
          thread("thread-bot", "project-alpha"),
          thread("thread-beta", "project-beta"),
          thread("thread-scratch-1", "project-scratch"),
          thread("thread-scratch-2", "project-scratch"),
        ],
      },
      claimedThreadKeys: new Set([threadKey("thread-bot")]),
    });

    expect(section(sections, "projects-group").folders).toEqual([
      {
        key: "project-alpha",
        displayName: "Alpha",
        open: false,
        threadKeys: [threadKey("thread-alpha")],
      },
      {
        key: "project-beta",
        displayName: "Beta",
        open: true,
        threadKeys: [threadKey("thread-beta")],
      },
    ]);
    expect(section(sections, "chats").threadKeys).toEqual([
      threadKey("thread-scratch-1"),
      threadKey("thread-scratch-2"),
    ]);
  });

  it("opens every section when compact", () => {
    const alpha = projectGroup({ projectKey: "project-alpha" });
    const input = {
      ...baseInput(),
      projects: [alpha],
      folderGroups: [alpha],
      threads: { ...baseInput().threads, activeThreads: [thread("thread-active")] },
      open: { "projects-group": false, chats: false },
      mode: { boringSidebar: true },
    } satisfies Parameters<typeof planSidebarSections<SidebarThreadRow>>[0];

    const wide = planSidebarSections(input);
    expect(section(wide, "projects-group").open).toBe(false);
    expect(section(wide, "chats").open).toBe(false);

    const compact = planSidebarSections({
      ...input,
      mode: { boringSidebar: true, compact: true },
    });
    expect(section(compact, "projects-group").open).toBe(true);
    expect(section(compact, "chats").open).toBe(true);
  });
});

describe("sidebar section open state", () => {
  it("has nothing stored without a window", () => {
    expect(readSidebarSectionsOpen()).toEqual({});
    expect(() => writeSidebarSectionsOpen({ "projects-group": false })).not.toThrow();
    expect(() => setSidebarSectionOpen("chats", false)).not.toThrow();
  });

  it("round-trips booleans and drops what it cannot read", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    try {
      expect(setSidebarSectionOpen("projects-group", false)).toEqual({ "projects-group": false });
      expect(setSidebarSectionOpen("chats", true)).toEqual({
        "projects-group": false,
        chats: true,
      });
      expect(readSidebarSectionsOpen()).toEqual({ "projects-group": false, chats: true });

      store.set("evie:sidebar:sections-open", "{not json");
      expect(readSidebarSectionsOpen()).toEqual({});
      store.set(
        "evie:sidebar:sections-open",
        JSON.stringify({ "projects-group": "no", settled: true }),
      );
      expect(readSidebarSectionsOpen()).toEqual({ settled: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
