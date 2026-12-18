import "../index.css";
import evieCraftSkinCss from "../../../../weft/themes/evie-craft/skin.css?raw";
import { describe, expect, it, vi } from "vite-plus/test";
import { startComposerAtmosphere } from "./composerAtmosphere";
import {
  resetComposerAtmosphereConfigForTests,
  updateComposerAtmosphereConfig,
} from "./composerAtmosphereConfig";
import { setLiveWeatherSnapshotForTests } from "./composerWeatherService";
import { OUTER_SKY_ABOVE } from "./windowPaneRenderer";

function createAtmosphereFixture(options?: { readonly centered?: boolean }): {
  readonly overlay: HTMLDivElement;
  readonly stack: HTMLDivElement;
  readonly shell: HTMLDivElement;
  readonly host: HTMLDivElement;
  readonly form: HTMLFormElement;
  readonly mainSurface: HTMLDivElement;
  readonly contextStrip: HTMLDivElement;
  readonly actionButton: HTMLButtonElement;
  readonly stop: () => void;
  [Symbol.dispose](): void;
} {
  resetComposerAtmosphereConfigForTests();
  setLiveWeatherSnapshotForTests(null);
  document.documentElement.dataset.weft = "";
  document.documentElement.removeAttribute("data-theme-id");
  document.documentElement.classList.remove("dark");

  const overlay = document.createElement("div");
  overlay.dataset.chatComposerOverlay = "true";
  overlay.className = options?.centered ? "inset-0" : "";
  overlay.style.position = "relative";
  overlay.style.width = "760px";
  overlay.style.paddingBottom = "36px";

  const stack = document.createElement("div");
  stack.dataset.chatComposerStack = "true";
  stack.dataset.weftThreadKey = "env:thread-1";
  stack.style.position = "relative";
  stack.style.zIndex = "10";

  const shell = document.createElement("div");
  shell.dataset.slot = "composer-shell";
  shell.style.width = "640px";
  shell.style.paddingTop = "140px";

  const host = document.createElement("div");
  host.dataset.slot = "composer-host";

  const form = document.createElement("form");
  form.dataset.chatComposerForm = "true";

  const mainSurface = document.createElement("div");
  mainSurface.dataset.chatComposerMainSurface = "true";
  mainSurface.style.position = "relative";
  mainSurface.style.width = "640px";
  mainSurface.style.height = "108px";

  const surface = document.createElement("div");
  surface.dataset.chatComposerSurface = "true";
  surface.dataset.chatComposerMobileCollapsed = "false";
  surface.style.padding = "12px 16px";

  const editor = document.createElement("div");
  editor.className = "composer-tiptap";
  editor.contentEditable = "true";
  editor.textContent = "Hello Evie";

  const actionButton = document.createElement("button");
  actionButton.type = "button";
  actionButton.dataset.composerAction = "send";

  const contextStrip = document.createElement("div");
  contextStrip.dataset.slot = "composer-context-strip";
  contextStrip.className = "surface-glass";
  contextStrip.style.height = "28px";
  contextStrip.textContent = "Local · main · Full access";

  surface.append(editor, actionButton);
  mainSurface.appendChild(surface);
  form.appendChild(mainSurface);
  host.appendChild(form);
  shell.append(host, contextStrip);
  stack.appendChild(shell);
  overlay.appendChild(stack);
  document.body.appendChild(overlay);

  let stopFn: (() => void) | null = startComposerAtmosphere(document);
  const stop = () => {
    stopFn?.();
    stopFn = null;
  };

  return {
    overlay,
    stack,
    shell,
    host,
    form,
    mainSurface,
    contextStrip,
    actionButton,
    stop,
    [Symbol.dispose]() {
      stop();
      overlay.remove();
      delete document.documentElement.dataset.weft;
      document.documentElement.removeAttribute("data-theme-id");
      document.documentElement.classList.remove("dark");
      resetComposerAtmosphereConfigForTests();
      setLiveWeatherSnapshotForTests(null);
    },
  };
}

function hasNonTransparentPixels(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width === 0 || canvas.height === 0) return false;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 3; i < data.length; i += 16) {
    if ((data[i] ?? 0) > 0) return true;
  }
  return false;
}

describe("composerAtmosphere", () => {
  it("applies the concentric double-bezel shell on default and evie themes, and yields to evie-craft", () => {
    using fixture = createAtmosphereFixture();

    const defaultStyle = window.getComputedStyle(fixture.mainSurface);
    expect(defaultStyle.borderTopLeftRadius).toBe("22px");
    expect(defaultStyle.boxShadow).not.toBe("none");

    document.documentElement.setAttribute("data-theme-id", "evie");
    expect(window.getComputedStyle(fixture.mainSurface).borderTopLeftRadius).toBe("22px");

    // Non-Evie / craft themes keep their own composer geometry without forcing the 22px bezel.
    document.documentElement.setAttribute("data-theme-id", "evie-craft");
    expect(window.getComputedStyle(fixture.mainSurface).borderTopLeftRadius).not.toBe("22px");
  });

  it("mounts all 3 optical planes (sky, glass back/mid, bezel, floor) across weathers and cleans up on dispose", async () => {
    using fixture = createAtmosphereFixture();
    updateComposerAtmosphereConfig({ weatherMode: "snow", timeOverrideHour: 15.4 });

    const sky = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-sky]");
    const glass = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-glass]");
    const glassMid = fixture.mainSurface.querySelector<HTMLCanvasElement>(
      "[data-weft-atmo-glass-mid]",
    );
    const inner = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-inner]");
    const floor = fixture.shell.querySelector<HTMLCanvasElement>("[data-weft-atmo-floor]");
    expect(sky).not.toBeNull();
    expect(glass).not.toBeNull();
    expect(glassMid).not.toBeNull();
    expect(inner).not.toBeNull();
    expect(floor).not.toBeNull();
    expect(fixture.mainSurface.dataset.weftAtmosphereScene).toBe("snow");
    expect(fixture.mainSurface.dataset.weftAtmosphereHour).toBe("15.40");

    await vi.waitFor(() => {
      expect(hasNonTransparentPixels(sky!)).toBe(true);
      expect(hasNonTransparentPixels(glass!)).toBe(true);
      expect(hasNonTransparentPixels(inner!)).toBe(true);
      expect(hasNonTransparentPixels(floor!)).toBe(true);
    });

    // Switch to clear sunset and verify clear glass reflection + sky + bezel + floor render cleanly.
    updateComposerAtmosphereConfig({ weatherMode: "clear", timeOverrideHour: 17.8 });
    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftAtmosphereScene).toBe("clear");
      expect(hasNonTransparentPixels(sky!)).toBe(true);
      expect(hasNonTransparentPixels(glassMid!)).toBe(true);
      expect(hasNonTransparentPixels(floor!)).toBe(true);
    });

    // Switch to rain and fog to verify dynamic mist/drop planes render without error.
    updateComposerAtmosphereConfig({ weatherMode: "rain", timeOverrideHour: 19.3 });
    await vi.waitFor(() => {
      expect(hasNonTransparentPixels(glass!)).toBe(true);
      expect(hasNonTransparentPixels(glassMid!)).toBe(true);
    });

    updateComposerAtmosphereConfig({ weatherMode: "fog", timeOverrideHour: 7.0 });
    await vi.waitFor(() => {
      expect(hasNonTransparentPixels(glass!)).toBe(true);
      expect(hasNonTransparentPixels(glassMid!)).toBe(true);
    });

    fixture.stop();
    expect(fixture.mainSurface.querySelector("[data-weft-atmo-sky]")).toBeNull();
    expect(fixture.mainSurface.querySelector("[data-weft-atmo-glass]")).toBeNull();
    expect(fixture.mainSurface.querySelector("[data-weft-atmo-glass-mid]")).toBeNull();
    expect(fixture.mainSurface.querySelector("[data-weft-atmo-inner]")).toBeNull();
    expect(fixture.shell.querySelector("[data-weft-atmo-floor]")).toBeNull();
    expect(fixture.shell.dataset.weftFloorActive).toBeUndefined();
    expect(fixture.mainSurface.dataset.weftAtmosphereScene).toBeUndefined();
    expect(fixture.mainSurface.dataset.weftAtmosphereHour).toBeUndefined();
  });

  it("toggles data-weft-floor-active, strips .surface-glass on composer-context-strip when active, and applies edgeless bottom fade only in docked mode", () => {
    using fixture = createAtmosphereFixture();

    updateComposerAtmosphereConfig({ weatherMode: "off" });
    const offHeight = fixture.overlay.getBoundingClientRect().height;
    expect(fixture.shell.dataset.weftFloorActive).toBeUndefined();
    const offStripStyle = window.getComputedStyle(fixture.contextStrip);
    expect(offStripStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(offStripStyle.backdropFilter).toContain("blur(");
    expect(window.getComputedStyle(fixture.overlay, "::before").content).toBe("none");

    // Enabling a weather scene activates data-weft-floor-active, clears .surface-glass on the strip,
    // and enables the docked overlay ::before gradient fade without shifting layout height.
    updateComposerAtmosphereConfig({ weatherMode: "clear", timeOverrideHour: 12.25 });
    expect(fixture.shell.dataset.weftFloorActive).toBe("true");
    const activeStripStyle = window.getComputedStyle(fixture.contextStrip);
    expect(activeStripStyle.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(activeStripStyle.backdropFilter).toBe("none");

    const dockedFade = window.getComputedStyle(fixture.overlay, "::before");
    expect(dockedFade.content).not.toBe("none");
    expect(dockedFade.backgroundImage).toContain("linear-gradient");
    expect(dockedFade.zIndex).toBe("0");
    expect(dockedFade.pointerEvents).toBe("none");
    expect(fixture.overlay.getBoundingClientRect().height).toBeCloseTo(offHeight, 2);

    // Centered New Thread overlays (.inset-0) keep a pure clean background with no fade pseudo-element.
    fixture.overlay.classList.add("inset-0");
    expect(window.getComputedStyle(fixture.overlay, "::before").content).toBe("none");
    fixture.overlay.classList.remove("inset-0");
    expect(window.getComputedStyle(fixture.overlay, "::before").content).not.toBe("none");

    // Turning atmosphere back off restores original .surface-glass and removes the fade layer.
    updateComposerAtmosphereConfig({ weatherMode: "off" });
    expect(fixture.shell.dataset.weftFloorActive).toBeUndefined();
    const restoredStripStyle = window.getComputedStyle(fixture.contextStrip);
    expect(restoredStripStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(restoredStripStyle.backdropFilter).toContain("blur(");
    expect(window.getComputedStyle(fixture.overlay, "::before").content).toBe("none");
  });

  it("elevates sky, glass, and bezel canvases onto the fused form when an attached full-width banner appears while keeping floor in composer-shell", async () => {
    using fixture = createAtmosphereFixture();
    updateComposerAtmosphereConfig({ weatherMode: "snow" });

    const sky = fixture.form.querySelector<HTMLCanvasElement>("[data-weft-atmo-sky]");
    const glass = fixture.form.querySelector<HTMLCanvasElement>("[data-weft-atmo-glass]");
    const glassMid = fixture.form.querySelector<HTMLCanvasElement>("[data-weft-atmo-glass-mid]");
    const inner = fixture.form.querySelector<HTMLCanvasElement>("[data-weft-atmo-inner]");
    const floor = fixture.shell.querySelector<HTMLCanvasElement>("[data-weft-atmo-floor]");
    expect(sky?.parentElement).toBe(fixture.mainSurface);
    expect(glass?.parentElement).toBe(fixture.mainSurface);
    expect(glassMid?.parentElement).toBe(fixture.mainSurface);
    expect(inner?.parentElement).toBe(fixture.mainSurface);
    expect(floor?.parentElement).toBe(fixture.shell);

    const attachment = document.createElement("div");
    attachment.dataset.slot = "composer-banner-attachment";
    const banner = document.createElement("div");
    banner.dataset.composerBannerSurface = "attached";
    banner.dataset.composerBannerWidth = "fill";
    attachment.appendChild(banner);
    fixture.form.insertBefore(attachment, fixture.mainSurface);

    await vi.waitFor(() => {
      expect(sky?.parentElement).toBe(fixture.form);
      expect(glass?.parentElement).toBe(fixture.form);
      expect(glassMid?.parentElement).toBe(fixture.form);
      expect(inner?.parentElement).toBe(fixture.form);
      expect(floor?.parentElement).toBe(fixture.shell);
    });

    attachment.remove();
    await vi.waitFor(() => {
      expect(sky?.parentElement).toBe(fixture.mainSurface);
      expect(glass?.parentElement).toBe(fixture.mainSurface);
      expect(glassMid?.parentElement).toBe(fixture.mainSurface);
      expect(inner?.parentElement).toBe(fixture.mainSurface);
    });
  });

  it("orbits the running border glow dynamically when active or previewed and supports palette switches", async () => {
    using fixture = createAtmosphereFixture();
    updateComposerAtmosphereConfig({
      weatherMode: "off",
      glowEnabled: true,
      glowPalette: "gemini",
      glowSpeed: 1.2,
      glowPreview: false,
    });

    expect(fixture.mainSurface.dataset.weftGlowActive).toBe("false");

    // Switching action button to stop activates the rotating border glow.
    fixture.actionButton.dataset.composerAction = "stop";
    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftGlowActive).toBe("true");
    });

    const inner = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-inner]")!;
    await vi.waitFor(() => {
      expect(hasNonTransparentPixels(inner)).toBe(true);
    });

    // Verify pixel changes across rAF ticks to prove the light wave orbits rather than staying fixed.
    const ctx = inner.getContext("2d")!;
    const frameA = new Uint8ClampedArray(ctx.getImageData(0, 0, inner.width, inner.height).data);
    await vi.waitFor(() => {
      const frameB = ctx.getImageData(0, 0, inner.width, inner.height).data;
      let diffCount = 0;
      for (let i = 0; i < frameA.length; i += 16) {
        if (Math.abs((frameA[i] ?? 0) - (frameB[i] ?? 0)) > 8) {
          diffCount += 1;
        }
      }
      expect(diffCount).toBeGreaterThan(20);
    });

    // Idle disables the glow unless glowPreview is turned on.
    fixture.actionButton.dataset.composerAction = "send";
    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftGlowActive).toBe("false");
    });

    updateComposerAtmosphereConfig({ glowPreview: true, glowPalette: "aurora" });
    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftGlowActive).toBe("true");
      expect(fixture.mainSurface.dataset.weftGlowPalette).toBe("aurora");
    });
  });

  it("switches to the champagne approval arc, triggers a slow completion bloom on finish, and renders the idle context horizon", async () => {
    using fixture = createAtmosphereFixture();
    updateComposerAtmosphereConfig({
      weatherMode: "off",
      glowEnabled: true,
      glowThickness: 45,
      glowContextHorizon: true,
      glowPreview: false,
    });

    const inner = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-inner]")!;

    // 1. Live approval card switches glow state to approval and renders warm seam arc pixels.
    const approvalCard = document.createElement("div");
    approvalCard.dataset.weftChildApprovalCard = "live";
    fixture.stack.insertBefore(approvalCard, fixture.shell);

    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftGlowState).toBe("approval");
      expect(hasNonTransparentPixels(inner)).toBe(true);
    });

    // 2. Approving returns to working, and finishing on the same thread fires the completion bloom.
    approvalCard.remove();
    fixture.actionButton.dataset.composerAction = "stop";
    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftGlowState).toBe("working");
    });

    fixture.actionButton.dataset.composerAction = "send";
    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftGlowState).toBe("completing");
      expect(hasNonTransparentPixels(inner)).toBe(true);
    });

    // Switching threads while running must NOT trigger a false completion bloom on the new idle thread.
    fixture.actionButton.dataset.composerAction = "stop";
    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftGlowState).toBe("working");
    });
    fixture.stack.dataset.weftThreadKey = "env:thread-2";
    fixture.actionButton.dataset.composerAction = "send";
    await vi.waitFor(() => {
      expect(fixture.mainSurface.dataset.weftGlowState).toBe("idle");
    });

    // 3. Idle context horizon renders along the bottom edge and clears when toggled off.
    fixture.stack.dataset.weftContextPercent = "78";
    await vi.waitFor(() => {
      expect(hasNonTransparentPixels(inner)).toBe(true);
    });

    updateComposerAtmosphereConfig({ glowContextHorizon: false });
    await vi.waitFor(() => {
      expect(hasNonTransparentPixels(inner)).toBe(false);
    });
  });

  it("renders clearly contrasted cool-toned exterior rain, snow, and fog in light daytime while keeping dark mode luminous", async () => {
    using fixture = createAtmosphereFixture();
    const sky = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-sky]")!;

    const sampleUpperSky = () => {
      const ctx = sky.getContext("2d")!;
      const cropH = Math.max(1, Math.floor(sky.height * 0.72));
      const data = ctx.getImageData(0, 0, sky.width, cropH).data;
      let maxAlpha = 0;
      let visibleCount = 0;
      let lumSum = 0;
      let alphaWeightSum = 0;
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3] ?? 0;
        if (a > maxAlpha) maxAlpha = a;
        if (a >= 24) {
          visibleCount += 1;
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          lumSum += (0.299 * r + 0.587 * g + 0.114 * b) * a;
          alphaWeightSum += a;
        }
      }
      return {
        maxAlpha,
        visibleCount,
        meanLuminance: alphaWeightSum > 0 ? lumSum / alphaWeightSum : 0,
      };
    };

    // Midday rain in light mode must stay visibly darkened & contrasted against bright/warm paper.
    updateComposerAtmosphereConfig({ weatherMode: "rain", timeOverrideHour: 12.3 });
    let lightRain = { maxAlpha: 0, visibleCount: 0, meanLuminance: 0 };
    await vi.waitFor(() => {
      lightRain = sampleUpperSky();
      expect(lightRain.visibleCount).toBeGreaterThan(20);
      expect(lightRain.maxAlpha).toBeGreaterThanOrEqual(70);
    });
    expect(lightRain.meanLuminance).toBeLessThan(175);

    // Midday snow & fog in light mode also render distinct visible contrast above the top bezel.
    updateComposerAtmosphereConfig({ weatherMode: "snow", timeOverrideHour: 12.3 });
    await vi.waitFor(() => {
      const lightSnow = sampleUpperSky();
      expect(lightSnow.visibleCount).toBeGreaterThan(20);
      expect(lightSnow.maxAlpha).toBeGreaterThanOrEqual(70);
    });

    updateComposerAtmosphereConfig({ weatherMode: "fog", timeOverrideHour: 12.3 });
    await vi.waitFor(() => {
      const lightFog = sampleUpperSky();
      expect(lightFog.visibleCount).toBeGreaterThan(100);
      expect(lightFog.maxAlpha).toBeGreaterThanOrEqual(40);
    });

    // Dark mode rain preserves bright luminous cool-ice streaks (zero regression).
    document.documentElement.classList.add("dark");
    updateComposerAtmosphereConfig({ weatherMode: "rain", timeOverrideHour: 12.3 });
    await vi.waitFor(() => {
      const darkRain = sampleUpperSky();
      expect(darkRain.visibleCount).toBeGreaterThan(10);
      expect(darkRain.meanLuminance).toBeGreaterThan(lightRain.meanLuminance + 30);
    });
  });

  it("renders evie-craft snow glass seamlessly to the top edge without a 22px horizontal seam", async () => {
    using fixture = createAtmosphereFixture();
    document.documentElement.setAttribute("data-theme-id", "evie-craft");
    fixture.mainSurface.style.borderRadius = "14px";
    updateComposerAtmosphereConfig({ weatherMode: "snow", timeOverrideHour: 15.4 });

    const glass = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-glass]")!;
    const hasTopStripFrost = () => {
      const ctx = glass.getContext("2d");
      if (!ctx || glass.width === 0 || glass.height === 0) return false;
      const dpr = Math.max(1, glass.width / Math.max(1, fixture.mainSurface.clientWidth));
      const xStart = Math.floor(glass.width * 0.72);
      const yLimit = Math.max(1, Math.floor(14 * dpr));
      const data = ctx.getImageData(xStart, 0, glass.width - xStart, yLimit).data;
      for (let i = 3; i < data.length; i += 4) {
        if ((data[i] ?? 0) > 8) return true;
      }
      return false;
    };

    await vi.waitFor(() => {
      expect(hasNonTransparentPixels(glass)).toBe(true);
      expect(hasTopStripFrost()).toBe(true);
    });
  });

  it("aligns evie-craft snow ridge and bezel ring onto the outer 4px hardware cradle rim (not trapped inside the groove)", async () => {
    using fixture = createAtmosphereFixture();
    const style = document.createElement("style");
    style.textContent = evieCraftSkinCss;
    document.head.appendChild(style);
    using _cleanup = { [Symbol.dispose]: () => style.remove() };

    document.documentElement.setAttribute("data-theme-id", "evie-craft");
    fixture.mainSurface.style.width = "100%";
    updateComposerAtmosphereConfig({ weatherMode: "snow", timeOverrideHour: 15.4 });

    const sky = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-sky]")!;
    const inner = fixture.mainSurface.querySelector<HTMLCanvasElement>("[data-weft-atmo-inner]")!;

    await vi.waitFor(() => {
      expect(sky.style.left).toBe("-38px");
      expect(sky.style.bottom).toBe("calc(100% - 20px)");
      expect(inner.style.inset).toBe("-4px");
      expect(inner.style.borderRadius).toBe("18px");
    });

    // Snow ridge baseline (OUTER_SKY_ABOVE inside sky canvas) must land flush on the outer cradle top edge.
    const hostRect = fixture.host.getBoundingClientRect();
    const skyRect = sky.getBoundingClientRect();
    const innerRect = inner.getBoundingClientRect();
    expect(Math.abs(skyRect.top + OUTER_SKY_ABOVE - hostRect.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(innerRect.top - hostRect.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(innerRect.left - hostRect.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(innerRect.right - hostRect.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(innerRect.bottom - hostRect.bottom)).toBeLessThanOrEqual(1);

    // Switching to a theme without cradle padding resets bezelOut back to 0 cleanly.
    style.remove();
    document.documentElement.setAttribute("data-theme-id", "dune-halftone");
    await vi.waitFor(() => {
      expect(sky.style.left).toBe("-34px");
      expect(sky.style.bottom).toBe("calc(100% - 24px)");
      expect(inner.style.inset).toBe("0px");
    });
  });

  it("clamps the docked floor canvas inside the chat canvas so it never overflows into a second scrollbar", async () => {
    using fixture = createAtmosphereFixture();
    // Simulate a docked composer inside [data-chat-column] with 20px bottom clearance (no context strip).
    fixture.contextStrip.remove();
    fixture.overlay.style.position = "absolute";
    fixture.overlay.style.insetInline = "0";
    fixture.overlay.style.bottom = "0";
    fixture.overlay.style.paddingBottom = "20px";
    fixture.shell.style.paddingTop = "0";

    const column = document.createElement("div");
    column.style.position = "relative";
    column.style.width = "800px";
    column.style.height = "320px";
    column.style.overflowX = "hidden";

    const canvas = document.createElement("div");
    canvas.dataset.chatCanvas = "";
    canvas.style.position = "relative";
    canvas.style.height = "100%";
    canvas.appendChild(fixture.overlay);
    column.appendChild(canvas);
    document.body.appendChild(column);

    try {
      updateComposerAtmosphereConfig({ weatherMode: "clear", timeOverrideHour: 12.5 });
      const floor = fixture.shell.querySelector<HTMLCanvasElement>("[data-weft-atmo-floor]")!;
      await vi.waitFor(() => {
        expect(hasNonTransparentPixels(floor)).toBe(true);
        const floorRect = floor.getBoundingClientRect();
        const canvasRect = canvas.getBoundingClientRect();
        expect(floorRect.bottom).toBeLessThanOrEqual(canvasRect.bottom + 0.5);
        expect(column.scrollHeight).toBeLessThanOrEqual(column.clientHeight);
      });
    } finally {
      column.remove();
    }
  });
});
