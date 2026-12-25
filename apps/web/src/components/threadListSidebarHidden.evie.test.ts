/**
 * Evie: a worker run thread (`sidebarHidden`) belongs to its task, so neither the
 * sidebar's thread lists nor the command palette's thread search shows a row for it.
 * The task UI links to it instead.
 */
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { buildThreadActionItems } from "./CommandPalette.logic";
import { filterSidebarV2VisibleThreads } from "./Sidebar.logic";
import { makeThreadFixture } from "../test-fixtures";
import type { Thread } from "../types";

const environmentId = EnvironmentId.make("environment-local");
const projectId = ProjectId.make("project-tasks");

function makeThread(id: string, sidebarHidden?: boolean): Thread {
  return makeThreadFixture({
    id: ThreadId.make(id),
    environmentId,
    projectId,
    title: id,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    runtime: null,
    messages: [],
    proposedPlans: [],
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    latestRun: null,
    branch: null,
    worktreePath: null,
    ...(sidebarHidden === undefined ? {} : { sidebarHidden }),
  });
}

describe("worker run threads", () => {
  const visible = makeThread("thread-visible");
  const workerRun = makeThread("thread-worker-run", true);

  it("stay out of the sidebar's thread list", () => {
    expect(filterSidebarV2VisibleThreads([workerRun, visible], null, new Set())).toEqual([visible]);
  });

  it("stay out of the command palette's thread search", () => {
    const items = buildThreadActionItems({
      threads: [workerRun, visible],
      projectByKey: new Map([[`${environmentId}:${projectId}`, { title: "Tasks" }]]),
      icon: null,
      runThread: async () => undefined,
    });

    expect(items.map((item) => item.value)).toEqual([`thread:${environmentId}:thread-visible`]);
  });
});
