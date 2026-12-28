import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, vi } from "vite-plus/test";

import {
  buildLaunchStageHtml,
  handoffEvieLaunchStageToMain,
  resetEvieLaunchStageForTests,
  resolveLaunchStageRect,
  showEvieLaunchStageEarly,
} from "./evieLaunchStage.ts";

describe("evieLaunchStage", () => {
  afterEach(() => {
    resetEvieLaunchStageForTests();
  });

  it("centers first-launch bounds on primary display and honors persisted or maximized display bounds", () => {
    const primary = { workArea: { x: 0, y: 25, width: 1728, height: 1092 } };
    const secondary = { workArea: { x: 1728, y: 0, width: 2560, height: 1415 } };

    expect(
      resolveLaunchStageRect({
        persistedBounds: null,
        maximized: false,
        primaryDisplay: primary,
        allDisplays: [primary, secondary],
      }),
    ).toEqual({ x: 224, y: 141, width: 1280, height: 860 });

    expect(
      resolveLaunchStageRect({
        persistedBounds: { x: 2000, y: 120, width: 1400, height: 900 },
        maximized: false,
        primaryDisplay: primary,
        allDisplays: [primary, secondary],
      }),
    ).toEqual({ x: 2000, y: 120, width: 1400, height: 900 });

    expect(
      resolveLaunchStageRect({
        persistedBounds: { x: 2000, y: 120, width: 1400, height: 900 },
        maximized: true,
        primaryDisplay: primary,
        allDisplays: [primary, secondary],
      }),
    ).toEqual(secondary.workArea);

    // Off-screen persisted bounds safely fall back to centered primary display workArea.
    expect(
      resolveLaunchStageRect({
        persistedBounds: { x: 9999, y: 9999, width: 1200, height: 800 },
        maximized: false,
        primaryDisplay: primary,
        allDisplays: [primary],
      }),
    ).toEqual({ x: 264, y: 171, width: 1200, height: 800 });
  });

  it("builds a transparent standalone Dot-Matrix visor portal stage with pre-baked GPU layers, hardware clip-path, and no opaque white veil", () => {
    const html = buildLaunchStageHtml({ dark: false });
    expect(html).toContain("background: transparent !important");
    expect(html).toContain('data-evie-launch-robot="dot-matrix"');
    expect(html).toContain('id="frame-cutout"');
    expect(html).toContain('id="portal-clip"');
    expect(html).toContain('id="portal-workspace-img"');
    expect(html).toContain('id="dive-frame"');
    expect(html).toContain('id="dive-screen"');
    expect(html).toContain('id="dive-eyes"');
    expect(html).toContain('id="dots"');
    expect(html).toContain('id="dotmask"');
    expect(html).toContain("window.__evieWaitForWake");
    expect(html).toContain("window.__eviePrepareWorkspaceSnapshot");
    expect(html).toContain("window.__eviePortalDive");
    expect(html).toContain("window.__evieRevealWorkspace");
    expect(html).toContain("border-radius: 12px;");
    expect(html).toContain("portalClip.animate(");
    expect(html).not.toContain('id="portal-theme-fill"');
    expect(html).not.toContain('id="stage-portal-mask"');
  });

  it.effect("passes directly through to revealMain when no desktop launch stage is active", () =>
    Effect.gen(function* () {
      const revealSpy = vi.fn();
      showEvieLaunchStageEarly({
        persistedBounds: null,
        maximized: false,
        isPackaged: false,
        platform: "darwin",
      });

      yield* handoffEvieLaunchStageToMain(
        {} as never,
        false,
        Effect.sync(() => {
          revealSpy();
        }),
      );
      expect(revealSpy).toHaveBeenCalledOnce();
    }),
  );
});
