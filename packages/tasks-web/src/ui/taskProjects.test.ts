import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { describe, expect, it } from "vite-plus/test";

import { buildSidebarProjectSnapshots } from "../../../../apps/web/src/sidebarProjectGrouping.ts";
import type { Project } from "../../../../apps/web/src/types.ts";
import {
  pickerProjectFor,
  pickerProjects,
  sameProjectGroup,
  taskProjectsOf,
} from "./taskProjects.ts";

const LOCAL = EnvironmentId.make("local");
const REMOTE = EnvironmentId.make("remote");

const repository = (owner: string, name: string) => ({
  canonicalKey: `github.com/${owner}/${name}`.toLowerCase(),
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: `https://github.com/${owner}/${name}.git`,
  },
  provider: SourceControlProviderKind.make("github"),
  owner,
  name,
  displayName: `${owner}/${name}`,
});

function project(
  id: string,
  title: string,
  workspaceRoot: string,
  overrides: Partial<Project> = {},
): Project {
  return {
    environmentId: LOCAL,
    id: ProjectId.make(id),
    title,
    workspaceRoot,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

const evie = repository("krl-gr", "evie");
const cssynthesizer = repository("krl-gr", "CSSynthesizer");
const PROJECTS = [
  project("evie", "evie", "/p/evie", { repositoryIdentity: evie }),
  project("server", "server", "/p/worktrees/human-tasks/apps/server", {
    repositoryIdentity: evie,
  }),
  project("CSSynthesizer", "CSSynthesizer", "/p/CSSynthesizer", {
    repositoryIdentity: cssynthesizer,
  }),
  project("cssynthesizer", "cssynthesizer", "/p/cssynthesizer", {
    repositoryIdentity: cssynthesizer,
  }),
  project("english", "English", "/home/.evie/projects/english"),
  project("remote-evie", "evie", "/srv/evie", {
    environmentId: REMOTE,
    repositoryIdentity: evie,
  }),
];

const taskProjects = () =>
  taskProjectsOf(
    buildSidebarProjectSnapshots({
      projects: PROJECTS,
      settings: { sidebarProjectGroupingMode: "repository", sidebarProjectGroupingOverrides: {} },
      primaryEnvironmentId: LOCAL,
      resolveEnvironmentLabel: () => null,
    }),
  );

describe("taskProjectsOf", () => {
  it("names every member by its sidebar group, and offers one entry per group and environment", () => {
    const projects = taskProjects();
    expect(projects.map(({ id, name }) => [id, name])).toEqual([
      ["evie", "krl-gr/evie"],
      ["server", "krl-gr/evie"],
      ["remote-evie", "krl-gr/evie"],
      ["CSSynthesizer", "krl-gr/CSSynthesizer"],
      ["cssynthesizer", "krl-gr/CSSynthesizer"],
      ["english", "English"],
    ]);
    // A picker lists the member the sidebar's picker opens, once per environment.
    expect(pickerProjects(projects).map(({ id }) => id)).toEqual([
      "evie",
      "remote-evie",
      "CSSynthesizer",
      "english",
    ]);
  });

  it("shows a task in any member as its group's entry", () => {
    const projects = taskProjects();
    const options = pickerProjects(projects);
    const server = projects.find(({ id }) => id === "server")!;
    expect(pickerProjectFor(options, server)?.id).toBe("evie");
    expect(server.favicon.workspaceRoot).toBe("/p/evie");
    // A picker whose list lost the group's own entry still offers the group once.
    expect(pickerProjects(projects.filter(({ id }) => id !== "evie")).map(({ id }) => id)).toEqual([
      "server",
      "remote-evie",
      "CSSynthesizer",
      "english",
    ]);
  });

  it("treats the members of one group as one project for bulk changes", () => {
    const projects = taskProjects();
    const same = (a: string | null, b: string | null) => sameProjectGroup(projects, a, b);
    // Two checkouts of one repository read the same: not mixed, and choosing the group moves neither.
    expect(same("server", "evie")).toBe(true);
    // The same repository on another computer is another group.
    expect(same("remote-evie", "evie")).toBe(false);
    expect(same("english", "evie")).toBe(false);
    // A project the list does not know matches only itself.
    expect(same("gone", "gone")).toBe(true);
    expect(same("gone", "evie")).toBe(false);
    expect(same(null, "evie")).toBe(false);
  });
});
