import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  migratePersistedRightPanelState,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "./rightPanelStore";

const envA = EnvironmentId.make("env-a");
const threadA = ThreadId.make("thread-a");
const refA = scopeThreadRef(envA, threadA);
const keyA = scopedThreadKey(refA);

describe("rightPanelStore feature surfaces & v16->v17 migration", () => {
  beforeEach(() => {
    useRightPanelStore.setState({
      byThreadKey: {},
      threadPanelVisibilityByThreadKey: {},
      userActionRevisionByThreadKey: {},
      closeRevisionByThreadKey: {},
    });
  });

  it("opens and deduplicates a feature surface tab beside a thread", () => {
    const store = useRightPanelStore.getState();
    store.openFeature(refA, "tasks");
    store.openFeature(refA, "tasks");
    store.openFeature(refA, "tasks.workers");

    const state = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
    expect(state.isOpen).toBe(true);
    expect(state.activeSurfaceId).toBe("feature:tasks.workers");
    expect(state.surfaces).toEqual([
      { id: "feature:tasks", kind: "feature", featureSurfaceId: "tasks" },
      { id: "feature:tasks.workers", kind: "feature", featureSurfaceId: "tasks.workers" },
    ]);
  });

  it("preserves legacy v16 persisted surfaces when migrating to v17", () => {
    const v16Persisted = {
      byThreadKey: {
        [keyA]: {
          isOpen: true,
          activeSurfaceId: "diff",
          surfaces: [
            { id: "diff", kind: "diff" },
            { id: "files", kind: "files", folderTrail: "src" },
            {
              id: "file:README.md",
              kind: "file",
              relativePath: "README.md",
              revealLine: 12,
              revealRequestId: 1,
            },
          ],
        },
      },
      threadPanelVisibilityByThreadKey: {
        [keyA]: { inlineOpen: false, popoverOpen: true },
      },
    };

    const migrated = migratePersistedRightPanelState(v16Persisted);
    expect(migrated.byThreadKey[keyA]).toEqual({
      isOpen: true,
      activeSurfaceId: "diff",
      surfaces: [
        { id: "diff", kind: "diff" },
        { id: "files", kind: "files", folderTrail: "src" },
        {
          id: "file:README.md",
          kind: "file",
          relativePath: "README.md",
          revealLine: 12,
          revealRequestId: 1,
        },
      ],
    });
    expect(migrated.threadPanelVisibilityByThreadKey[keyA]).toEqual({
      inlineOpen: false,
      popoverOpen: false,
    });
  });

  it("retains valid feature surfaces and drops malformed feature entries on migration", () => {
    const persisted = {
      byThreadKey: {
        [keyA]: {
          isOpen: true,
          activeSurfaceId: "feature:tasks",
          surfaces: [
            { id: "feature:tasks", kind: "feature", featureSurfaceId: "tasks" },
            { id: "feature:mismatch", kind: "feature", featureSurfaceId: "tasks" },
            { id: "feature:", kind: "feature", featureSurfaceId: "" },
            { id: "feature:missing", kind: "feature" },
          ],
        },
      },
    };

    const migrated = migratePersistedRightPanelState(persisted);
    expect(migrated.byThreadKey[keyA]).toEqual({
      isOpen: true,
      activeSurfaceId: "feature:tasks",
      surfaces: [{ id: "feature:tasks", kind: "feature", featureSurfaceId: "tasks" }],
    });
  });

  it("closes legacy auto-opened bot.inspector right panels on v17->v18 migration", () => {
    const persisted = {
      byThreadKey: {
        [keyA]: {
          isOpen: true,
          activeSurfaceId: "feature:bot.inspector",
          surfaces: [
            { id: "feature:bot.inspector", kind: "feature", featureSurfaceId: "bot.inspector" },
          ],
        },
      },
    };

    const migrated = migratePersistedRightPanelState(persisted, 17);
    expect(migrated.byThreadKey[keyA]).toEqual({
      isOpen: false,
      activeSurfaceId: "feature:bot.inspector",
      surfaces: [
        { id: "feature:bot.inspector", kind: "feature", featureSurfaceId: "bot.inspector" },
      ],
    });
  });
});
