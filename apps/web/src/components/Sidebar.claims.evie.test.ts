/**
 * Evie B6: a feature's own sidebar section lists some threads itself (a bot's chat), and claims
 * them so the Threads list leaves them out. Without claims the sidebar partitions as before.
 */
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { allSidebarThreadsClaimKey } from "../product/sidebarThreadClaims";
import { makeThreadFixture } from "../test-fixtures";
import { partitionSidebarThreads, type SidebarThreadPartitionInput } from "./Sidebar";

const environmentId = EnvironmentId.make("environment-local");
const projectId = ProjectId.make("project-alpha");

function thread(id: string) {
  return makeThreadFixture({ id: ThreadId.make(id), environmentId, projectId, title: id });
}

function partition(
  overrides: Partial<SidebarThreadPartitionInput> = {},
): SidebarThreadPartitionInput {
  return {
    threads: [],
    scopedProjectKeys: null,
    delegatedUnderParent: new Set(),
    serverConfigs: new Set(),
    connectedEnvironmentIds: [],
    optimisticDrop: null,
    renamingRow: null,
    workingShelfEnabled: false,
    sortActiveBySend: false,
    clockKey: "test",
    ...overrides,
  };
}

const ids = (threads: ReadonlyArray<{ readonly id: string }>) =>
  threads.map((it) => it.id).toSorted();

describe("partitionSidebarThreads claims", () => {
  it("partitions every thread when no claim is passed", () => {
    const result = partitionSidebarThreads(
      partition({ threads: [thread("thread-mine"), thread("thread-bot")] }),
    );

    expect(ids(result.activeThreads)).toEqual(["thread-bot", "thread-mine"]);
    expect(ids(result.visibleThreads)).toEqual(["thread-bot", "thread-mine"]);
  });

  it("leaves a claimed thread out of every list", () => {
    const result = partitionSidebarThreads(
      partition({
        threads: [thread("thread-mine"), thread("thread-bot")],
        claimedThreadKeys: new Set([`${environmentId}:thread-bot`]),
      }),
    );

    expect(ids(result.activeThreads)).toEqual(["thread-mine"]);
    expect(ids(result.visibleThreads)).toEqual(["thread-mine"]);
  });

  it("leaves every thread out while a feature holds the whole computer back", () => {
    const result = partitionSidebarThreads(
      partition({
        threads: [thread("thread-mine"), thread("thread-bot")],
        claimedThreadKeys: new Set([allSidebarThreadsClaimKey(environmentId)]),
      }),
    );

    expect(result.activeThreads).toEqual([]);
    expect(result.visibleThreads).toEqual([]);
  });
});
