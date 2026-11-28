import { describe, expect, it } from "vite-plus/test";

import type { ExperimentalWebFeatureContribution } from "../../../apps/web/src/product/WebFeature.ts";
import { TASKS_WEB_FEATURE } from "./feature.tsx";

describe("TASKS_WEB_FEATURE (Batch 3 registration)", () => {
  it("registers tasks, workers, and bots contributions while leaving Batch 4 unregistered", () => {
    const feature: ExperimentalWebFeatureContribution = TASKS_WEB_FEATURE;
    expect((feature.routes ?? []).map((route) => route.path)).toEqual([
      "/tasks",
      "/workers",
      "/agents",
      "/bots",
    ]);
    expect(
      (feature.rightPanelSurfaces ?? []).map((surface) => [surface.id, surface.shortcut]),
    ).toEqual([
      ["tasks", "K"],
      ["tasks.mine", "Y"],
      ["tasks.workers", "W"],
    ]);
    expect((feature.navigation ?? []).map((item) => item.path)).toEqual(["/tasks", "/workers"]);
    expect(feature.sidebarSection).toBeDefined();
    expect(feature.chatHeaderAccessory).toBeDefined();
    expect(feature.threadActions).toBeDefined();
    expect(feature.composerRecipients).toBeDefined();
    expect(feature.subscribeComposerRecipients).toBeDefined();
    expect(feature.notificationCard?.kinds).toEqual(["bot_mention"]);
    // Batch 4 stays deferred.
    expect(feature.settings).toBeUndefined();
    expect(feature.coordinator).toBeUndefined();
  });
});
