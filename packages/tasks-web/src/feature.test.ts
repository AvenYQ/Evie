import { describe, expect, it } from "vite-plus/test";

import type { ExperimentalWebFeatureContribution } from "../../../apps/web/src/product/WebFeature.ts";
import { TASKS_WEB_FEATURE } from "./feature.tsx";

describe("TASKS_WEB_FEATURE (Batch 2 registration)", () => {
  it("registers tasks and workers routes and right-panel surfaces while leaving deferred batches unregistered", () => {
    const feature: ExperimentalWebFeatureContribution = TASKS_WEB_FEATURE;
    expect((feature.routes ?? []).map((route) => route.path)).toEqual([
      "/tasks",
      "/workers",
      "/agents",
    ]);
    expect(
      (feature.rightPanelSurfaces ?? []).map((surface) => [surface.id, surface.shortcut]),
    ).toEqual([
      ["tasks", "K"],
      ["tasks.mine", "Y"],
      ["tasks.workers", "W"],
    ]);
    expect((feature.navigation ?? []).map((item) => item.path)).toEqual(["/tasks", "/workers"]);
    expect(feature.sidebarSection).toBeUndefined();
    expect(feature.settings).toBeUndefined();
    expect(feature.coordinator).toBeUndefined();
    expect(feature.notificationCard).toBeUndefined();
  });
});
