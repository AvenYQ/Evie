/**
 * Evie B6: the sidebar's section plan. The plan says which sections show, in what order, whether
 * each is open and which rows it lists; the sidebar keeps its own markup, motion and drop targets.
 * These tests fix that contract, including the claim that keeps a bot's chat out of Threads.
 */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { allSidebarThreadsClaimKey } from "../product/sidebarThreadClaims";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { ALL_PROJECTS_ROW_KEY } from "../sidebarProjects/sidebarProjects.logic";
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
    isScratch: () => false,
    isPrimary: () => true,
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
  it("lists the fixed region before the thread region, in the sidebar's order", () => {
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
      projects: [projectGroup({ projectKey: "project-alpha" })],
      features: [{ id: "bots", rows: [{ key: "bot-1" }] }],
      threads: {
        pinnedThreads: [thread("thread-pinned")],
        activeThreads: [thread("thread-active")],
        workingThreads: [thread("thread-working")],
        snoozedThreads: [thread("thread-snoozed")],
        settledThreads: [thread("thread-settled")],
      },
      mode: { workingShelf: true },
    });

    expect(sectionIds(sections)).toEqual([
      "navigation",
      "computers",
      "projects",
      "feature:bots",
      "pinned",
      "threads",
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
  });

  it("keeps the navigation and computers sections away when there is nothing to switch to", () => {
    expect(sectionIds(planSidebarSections(baseInput()))).toEqual(["threads", "settled"]);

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
    const sections = planSidebarSections({
      ...baseInput(),
      projects: [projectGroup({ projectKey: "project-alpha" })],
      features: [{ id: "bots", rows: [{ key: "bot-1" }] }],
      threads: {
        pinnedThreads: [thread("thread-pinned")],
        activeThreads: [thread("thread-active")],
        workingThreads: [thread("thread-working")],
        snoozedThreads: [thread("thread-snoozed")],
        settledThreads: [thread("thread-settled")],
      },
      open: {
        projects: false,
        threads: false,
        working: true,
        settled: true,
        "feature:bots": false,
      },
      mode: { workingShelf: true },
    });

    expect(section(sections, "projects").open).toBe(false);
    expect(section(sections, "feature").open).toBe(false);
    expect(section(sections, "threads").open).toBe(false);
    expect(section(sections, "working").open).toBe(true);
    expect(section(sections, "settled").open).toBe(true);
    // Untouched sections keep their defaults: Pinned open, Snoozed closed with the other shelves.
    expect(section(sections, "pinned").open).toBe(true);
    expect(section(sections, "snoozed").open).toBe(false);
  });

  it("selects the project row the scope names, and All projects for a key it cannot place", () => {
    const projects = [
      projectGroup({ projectKey: "project-alpha" }),
      projectGroup({ projectKey: "project-beta" }),
      projectGroup({ projectKey: "project-archived", archived: true }),
    ];
    const selected = (scopeKeys: ReadonlyArray<string>) =>
      section(planSidebarSections({ ...baseInput(), projects, scopeKeys }), "projects").selectedKey;

    expect(selected([])).toBe(ALL_PROJECTS_ROW_KEY);
    expect(selected(["project-beta"])).toBe("project-beta");
    // An archived project reads as All projects, as Threads does.
    expect(selected(["project-archived"])).toBe(ALL_PROJECTS_ROW_KEY);
    expect(selected(["project-gone"])).toBe(ALL_PROJECTS_ROW_KEY);

    const listedKeys = section(
      planSidebarSections({ ...baseInput(), projects, scopeKeys: ["project-beta"] }),
      "projects",
    );
    expect([...listedKeys.preview, ...listedKeys.overflow].map((row) => row.key)).toEqual([
      ALL_PROJECTS_ROW_KEY,
      "project-alpha",
      "project-beta",
    ]);
  });

  it("places All projects in a manual project order", () => {
    const sections = planSidebarSections({
      ...baseInput(),
      // A manual order arrives as groups already in it; All projects' index counts those before it.
      projects: [
        projectGroup({ projectKey: "project-beta" }),
        projectGroup({ projectKey: "project-alpha" }),
      ],
      projectSortOrder: "manual",
      projectOrder: ["project-beta", ALL_PROJECTS_ROW_KEY, "project-alpha"],
    });

    expect(
      [...section(sections, "projects").preview, ...section(sections, "projects").overflow].map(
        (row) => row.key,
      ),
    ).toEqual(["project-beta", ALL_PROJECTS_ROW_KEY, "project-alpha"]);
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

    expect(section(sections, "threads").threadKeys).toEqual([threadKey("thread-active")]);
    expect(section(sections, "threads").count).toBe(1);
    expect(section(sections, "threads").pending).toBe(false);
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

    expect(section(sections, "threads").threadKeys).toEqual([]);
    expect(section(sections, "threads").pending).toBe(true);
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

  it("folds boring mode's Active threads into project folders, claims first", () => {
    const alpha = projectGroup({ projectKey: "project-alpha", displayName: "Alpha" });
    const beta = projectGroup({ projectKey: "project-beta", displayName: "Beta" });
    const sections = planSidebarSections({
      ...baseInput(),
      projects: [alpha, beta],
      folderGroups: [alpha, beta],
      isFolderOpen: (project) => project.projectKey !== "project-alpha",
      mode: { boringSidebar: true },
      threads: {
        ...baseInput().threads,
        activeThreads: [
          thread("thread-alpha"),
          thread("thread-bot"),
          thread("thread-beta", "project-beta"),
        ],
      },
      claimedThreadKeys: new Set([threadKey("thread-bot")]),
    });

    expect(section(sections, "threads").folders).toEqual([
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
  });

  it("opens into an icon rail when compact: nothing collapses, every project row shows", () => {
    const projects = Array.from({ length: 5 }, (_, index) =>
      projectGroup({ projectKey: `project-${index}` }),
    );
    const input = {
      ...baseInput(),
      projects,
      threads: { ...baseInput().threads, activeThreads: [thread("thread-active")] },
      open: { projects: false, threads: false },
    } satisfies Parameters<typeof planSidebarSections<SidebarThreadRow>>[0];

    const wide = planSidebarSections(input);
    expect(section(wide, "projects").preview).toHaveLength(3);
    expect(section(wide, "projects").overflow).toHaveLength(3);
    expect(section(wide, "threads").open).toBe(false);

    const compact = planSidebarSections({ ...input, mode: { compact: true } });
    expect(section(compact, "projects").open).toBe(true);
    expect(section(compact, "projects").preview).toHaveLength(6);
    expect(section(compact, "projects").overflow).toEqual([]);
    expect(section(compact, "threads").open).toBe(true);
  });
});

describe("sidebar section open state", () => {
  it("has nothing stored without a window", () => {
    expect(readSidebarSectionsOpen()).toEqual({});
    expect(() => writeSidebarSectionsOpen({ projects: false })).not.toThrow();
    expect(() => setSidebarSectionOpen("threads", false)).not.toThrow();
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
      expect(setSidebarSectionOpen("projects", false)).toEqual({ projects: false });
      expect(setSidebarSectionOpen("threads", true)).toEqual({ projects: false, threads: true });
      expect(readSidebarSectionsOpen()).toEqual({ projects: false, threads: true });

      store.set("evie:sidebar:sections-open", "{not json");
      expect(readSidebarSectionsOpen()).toEqual({});
      store.set("evie:sidebar:sections-open", JSON.stringify({ projects: "no", settled: true }));
      expect(readSidebarSectionsOpen()).toEqual({ settled: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
