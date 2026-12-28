import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, vi } from "vite-plus/test";

import {
  attachEvieLaunchStageToMainWindow,
  buildLaunchStageHtml,
  dismissEvieLaunchStage,
  handoffEvieLaunchStageToMain,
  isEvieLaunchStageBlockingReveal,
  resetEvieLaunchStageForTests,
  resolveLaunchStageRect,
  showEvieLaunchStageEarly,
} from "./evieLaunchStage.ts";

const WORK_AREA = { x: 0, y: 30, width: 2560, height: 1336 };

class SimpleEmitter {
  private readonly onceListeners = new Map<string, Array<(...args: Array<unknown>) => void>>();
  once(event: string, listener: (...args: Array<unknown>) => void) {
    const list = this.onceListeners.get(event) ?? [];
    list.push(listener);
    this.onceListeners.set(event, list);
    return this;
  }
  emit(event: string, ...args: Array<unknown>) {
    const list = this.onceListeners.get(event);
    if (!list) return false;
    this.onceListeners.delete(event);
    for (const listener of list) listener(...args);
    return true;
  }
}

class FakeBrowserWindow extends SimpleEmitter {
  destroyed = false;
  visible = false;
  bounds: { x: number; y: number; width: number; height: number };
  webContents = Object.assign(new SimpleEmitter(), {
    executeJavaScript: vi.fn(async (_code: string): Promise<unknown> => true),
    capturePage: vi.fn(async () => ({
      isEmpty: () => false,
      toJPEG: () => Buffer.from("fake-jpeg"),
    })),
  });
  setIgnoreMouseEvents = vi.fn();
  showInactive = vi.fn(() => {
    this.visible = true;
  });
  show = vi.fn(() => {
    this.visible = true;
  });
  maximize = vi.fn(() => {
    this.visible = true;
    this.bounds = { ...WORK_AREA };
  });
  setOpacity = vi.fn();
  setBounds = vi.fn((rect: { x: number; y: number; width: number; height: number }) => {
    this.bounds = { ...rect };
  });
  getBounds = vi.fn(() => ({ ...this.bounds }));
  getContentBounds = vi.fn(() => ({ ...this.bounds }));
  isVisible = vi.fn(() => this.visible);
  isDestroyed = vi.fn(() => this.destroyed);
  destroy = vi.fn(() => {
    this.destroyed = true;
    this.emit("closed");
  });
  loadURL = vi.fn(async () => {
    queueMicrotask(() => {
      if (!this.destroyed) this.emit("ready-to-show");
    });
  });

  constructor(opts: { x?: number; y?: number; width?: number; height?: number } = {}) {
    super();
    this.bounds = {
      x: opts.x ?? 0,
      y: opts.y ?? 0,
      width: opts.width ?? 1280,
      height: opts.height ?? 860,
    };
  }
}

function installFakeRuntime() {
  const createdStages: Array<FakeBrowserWindow> = [];
  resetEvieLaunchStageForTests({
    createStageWindow: (options) => {
      const stage = new FakeBrowserWindow({
        x: options.x ?? 0,
        y: options.y ?? 0,
        width: options.width ?? 1280,
        height: options.height ?? 860,
      });
      createdStages.push(stage);
      return stage as never;
    },
    getPrimaryDisplay: () => ({ workArea: WORK_AREA }),
    getAllDisplays: () => [{ workArea: WORK_AREA }],
    getDisplayMatching: () => ({ workArea: WORK_AREA }),
    shouldUseDarkColors: () => false,
    prefersReducedMotion: () => false,
  });
  return { createdStages };
}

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

  it("builds a transparent standalone Dot-Matrix visor portal stage with full-viewport clearance and depth entry", () => {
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
    expect(html).toContain("Math.min(hw / (vw / 2), hh / (vh / 2))");
    expect(html).toContain("scale(0.86)");
    expect(html).toContain("offset: 0.88");
    expect(html).not.toContain("Math.min(14.5");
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

  it.effect(
    "keeps mainWindow unshown and blocks concurrent reveals until __eviePortalDive finishes",
    () =>
      Effect.gen(function* () {
        const { createdStages } = installFakeRuntime();
        const mainWin = new FakeBrowserWindow({
          x: 120,
          y: 120,
          width: 1280,
          height: 860,
        });
        const events: Array<string> = [];

        mainWin.webContents.executeJavaScript.mockImplementation(async (code: string) => {
          if (code.includes("PRIMARY_CHROME")) {
            events.push("main:probe");
            expect(isEvieLaunchStageBlockingReveal(mainWin as never)).toBe(true);
            return { bg: "rgb(247, 247, 245)", immediate: false };
          }
          return true;
        });

        attachEvieLaunchStageToMainWindow(mainWin as never, {
          persistedBounds: { x: 120, y: 120, width: 1280, height: 860 },
          maximized: true,
          isPackaged: true,
          platform: "darwin",
        });

        expect(isEvieLaunchStageBlockingReveal(mainWin as never)).toBe(true);
        const stageWin = createdStages[0];
        expect(stageWin).toBeDefined();

        stageWin!.webContents.executeJavaScript.mockImplementation(async (code: string) => {
          if (code.includes("__evieWaitForWake")) {
            events.push("stage:wake");
            expect(mainWin.isVisible()).toBe(false);
            expect(isEvieLaunchStageBlockingReveal(mainWin as never)).toBe(true);
          } else if (code.includes("__eviePrepareWorkspaceSnapshot")) {
            events.push("stage:snapshot");
            expect(mainWin.isVisible()).toBe(false);
          } else if (code.includes("__eviePortalDive")) {
            events.push("stage:dive");
            expect(mainWin.isVisible()).toBe(false);
            expect(mainWin.show).not.toHaveBeenCalled();
            expect(mainWin.showInactive).not.toHaveBeenCalled();
            expect(mainWin.maximize).not.toHaveBeenCalled();
            expect(isEvieLaunchStageBlockingReveal(mainWin as never)).toBe(true);
          } else if (code.includes("__evieRevealWorkspace")) {
            events.push("stage:dissolve");
          }
          return true;
        });

        yield* handoffEvieLaunchStageToMain(
          mainWin as never,
          true,
          Effect.sync(() => {
            expect(isEvieLaunchStageBlockingReveal(mainWin as never)).toBe(false);
            events.push("main:reveal");
            mainWin.maximize();
            mainWin.show();
          }),
        );

        expect(mainWin.showInactive).not.toHaveBeenCalled();
        expect(mainWin.setOpacity).not.toHaveBeenCalled();
        expect(mainWin.setBounds).toHaveBeenCalledWith(WORK_AREA);
        expect(mainWin.webContents.capturePage).toHaveBeenCalledOnce();
        expect(isEvieLaunchStageBlockingReveal(mainWin as never)).toBe(false);
        expect(events).toEqual([
          "main:probe",
          "stage:wake",
          "stage:snapshot",
          "stage:dive",
          "main:reveal",
          "stage:dissolve",
        ]);
      }),
  );

  it("releases the reveal block whenever the launch stage is dismissed early", () => {
    installFakeRuntime();
    const mainWin = new FakeBrowserWindow({
      x: 120,
      y: 120,
      width: 1280,
      height: 860,
    });
    attachEvieLaunchStageToMainWindow(mainWin as never, {
      persistedBounds: null,
      maximized: false,
      isPackaged: true,
      platform: "darwin",
    });

    expect(isEvieLaunchStageBlockingReveal(mainWin as never)).toBe(true);
    dismissEvieLaunchStage();
    expect(isEvieLaunchStageBlockingReveal(mainWin as never)).toBe(false);
  });
});
