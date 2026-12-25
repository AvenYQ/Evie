import { describe, expect, it } from "vite-plus/test";

import type { ExperimentalWebFeatureContribution } from "../../../apps/web/src/product/WebFeature.ts";
import { TASKS_WEB_FEATURE } from "./feature.tsx";

describe("TASKS_WEB_FEATURE (Evie Bots UI registration)", () => {
  it("hides Tasks and Workers nav while registering Bots studio, sidebar, and inspector workbench", () => {
    const feature: ExperimentalWebFeatureContribution = TASKS_WEB_FEATURE;
    expect((feature.routes ?? []).map((route) => route.path)).toEqual([
      "/tasks",
      "/workers",
      "/agents",
      "/bots",
      "/rooms",
      "/prompt-apps",
    ]);
    expect(
      (feature.rightPanelSurfaces ?? []).map((surface) => [surface.id, surface.shortcut]),
    ).toEqual([["bot.inspector", "O"]]);
    expect((feature.navigation ?? []).map((item) => item.path)).toEqual([]);
    expect(feature.sidebarSection).toBeDefined();
    expect(feature.chatHeaderAccessory).toBeDefined();
    expect(feature.chatSubheader).toBeDefined();
    expect(feature.threadActions).toBeDefined();
    expect(feature.composerRecipients).toBeDefined();
    expect(feature.subscribeComposerRecipients).toBeDefined();
    expect(feature.notificationCard?.kinds).toEqual(["bot_mention", "task_agent_run"]);
    expect(feature.settings).toBeUndefined();
    expect(feature.coordinator).toBeUndefined();
  });
});
