import "./composer-atmosphere.css";
import { observeResize } from "../lib/observeResize";
import {
  getComposerAtmosphereConfig,
  subscribeComposerAtmosphereConfig,
  type ComposerAtmosphereConfig,
  type ComposerGlowPalette,
} from "./composerAtmosphereConfig";
import {
  getLiveWeatherSnapshot,
  refreshLiveWeather,
  resolveEffectiveAtmosphere,
  subscribeLiveWeather,
  type EffectiveAtmosphereState,
} from "./composerWeatherService";
import { appliedThemeId, EVIE_CRAFT_THEME_ID } from "./evieThemes";
import { evaluateSky, getLocalClockHour } from "./solarSky";
import {
  observeWeftThemeChanges,
  resolveThemeColorRgb,
  type Rgb,
  WEFT_SUGGESTION_ACCENT_PROPS,
} from "./themeTokens";
import {
  OUTER_CANVAS_H,
  OUTER_OVERLAP_BELOW,
  OUTER_PAD_X,
  traceRoundedRect,
  WindowPaneRenderer,
  type WindowPaneFrameInput,
  type WindowPaneGeometry,
} from "./windowPaneRenderer";

const SURFACE_SELECTOR = '[data-chat-composer-main-surface="true"]';
const STACK_SELECTOR = '[data-chat-composer-stack="true"]';
const SHELL_SELECTOR = '[data-slot="composer-shell"]';
const HOST_SELECTOR = '[data-slot="composer-host"]';
const OVERLAY_SELECTOR = '[data-chat-composer-overlay="true"]';
const CANVAS_SELECTOR = "[data-chat-canvas]";
const RUNNING_ACTION_SELECTOR =
  'button[data-composer-action="stop"], button[data-composer-action="steer"], button[data-composer-action="queue"]';
const APPROVAL_SELECTOR =
  '[data-weft-approval-card="live"], [data-weft-child-approval-card="live"], [data-chat-composer-top-drawer="true"]';
const FUSED_BANNER_SELECTOR =
  ':scope > [data-slot="composer-banner-attachment"] [data-composer-banner-surface="attached"][data-composer-banner-width="fill"]';

const AMBIENT_FRAME_MS = 1000 / 30;
const ACTIVE_FRAME_MS = 1000 / 60;
const COMPLETION_BLOOM_DURATION_S = 1.38;
const WEATHER_REFRESH_INTERVAL_MS = 35 * 60 * 1000;
const CLOCK_REFRESH_INTERVAL_MS = 30 * 1000;

const PALETTE_STOPS: Readonly<Record<Exclude<ComposerGlowPalette, "theme">, readonly Rgb[]>> = {
  gemini: [
    { r: 99, g: 102, b: 241 },
    { r: 147, g: 112, b: 245 },
    { r: 225, g: 75, b: 128 },
    { r: 249, g: 108, b: 62 },
    { r: 245, g: 180, b: 42 },
    { r: 125, g: 211, b: 160 },
    { r: 56, g: 189, b: 248 },
  ],
  aurora: [
    { r: 34, g: 211, b: 238 },
    { r: 52, g: 211, b: 153 },
    { r: 96, g: 165, b: 250 },
    { r: 167, g: 139, b: 250 },
    { r: 45, g: 212, b: 191 },
  ],
  prism: [
    { r: 56, g: 189, b: 248 },
    { r: 129, g: 140, b: 248 },
    { r: 244, g: 114, b: 182 },
    { r: 251, g: 146, b: 60 },
    { r: 250, g: 204, b: 21 },
    { r: 74, g: 222, b: 128 },
  ],
  neon: [
    { r: 6, g: 182, b: 212 },
    { r: 236, g: 72, b: 153 },
    { r: 168, g: 85, b: 247 },
    { r: 59, g: 130, b: 246 },
  ],
};

function interpolateStops(stops: readonly Rgb[], t: number): Rgb {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx]!;
  const b = stops[idx + 1]!;
  return {
    r: Math.round(a.r + (b.r - a.r) * frac),
    g: Math.round(a.g + (b.g - a.g) * frac),
    b: Math.round(a.b + (b.b - a.b) * frac),
  };
}

function resolveGlowStops(
  palette: ComposerGlowPalette,
  isCraft: boolean,
  isDark: boolean,
): readonly Rgb[] {
  if (palette !== "theme") {
    return PALETTE_STOPS[palette];
  }
  if (isCraft) {
    return isDark
      ? [
          { r: 190, g: 160, b: 118 },
          { r: 242, g: 218, b: 175 },
          { r: 224, g: 194, b: 146 },
        ]
      : [
          { r: 168, g: 128, b: 74 },
          { r: 214, g: 166, b: 98 },
          { r: 184, g: 142, b: 84 },
        ];
  }
  const accent = resolveThemeColorRgb(WEFT_SUGGESTION_ACCENT_PROPS, "composer-atmo-glow");
  const bright: Rgb = {
    r: Math.min(255, Math.round(accent.r + (255 - accent.r) * 0.48)),
    g: Math.min(255, Math.round(accent.g + (255 - accent.g) * 0.48)),
    b: Math.min(255, Math.round(accent.b + (255 - accent.b) * 0.48)),
  };
  const deep: Rgb = {
    r: Math.max(0, Math.round(accent.r * 0.78)),
    g: Math.max(0, Math.round(accent.g * 0.78)),
    b: Math.max(0, Math.round(accent.b * 0.88)),
  };
  return [deep, accent, bright, accent];
}

function watchReducedMotion(onChange: (reduced: boolean) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    onChange(false);
    return () => {};
  }
  let query: MediaQueryList | null = null;
  try {
    query = window.matchMedia("(prefers-reduced-motion: reduce)");
  } catch {
    onChange(false);
    return () => {};
  }
  if (!query) {
    onChange(false);
    return () => {};
  }
  const update = () => onChange(query.matches);
  if (typeof query.addEventListener === "function") query.addEventListener("change", update);
  else if (typeof query.addListener === "function") query.addListener(update);
  update();
  return () => {
    if (typeof query.removeEventListener === "function") {
      query.removeEventListener("change", update);
    } else if (typeof query.removeListener === "function") {
      query.removeListener(update);
    }
  };
}

class ComposerAtmosphereInstance {
  private readonly outerCanvas: HTMLCanvasElement;
  private readonly glassBackCanvas: HTMLCanvasElement;
  private readonly glassMidCanvas: HTMLCanvasElement;
  private readonly bezelCanvas: HTMLCanvasElement;
  private readonly floorCanvas: HTMLCanvasElement;

  private readonly oCtx: CanvasRenderingContext2D | null;
  private readonly gbCtx: CanvasRenderingContext2D | null;
  private readonly gmCtx: CanvasRenderingContext2D | null;
  private readonly bCtx: CanvasRenderingContext2D | null;
  private readonly fCtx: CanvasRenderingContext2D | null;

  private readonly renderer = new WindowPaneRenderer();
  private readonly unobserveSurface: () => void;
  private readonly unwatchReduced: () => void;

  private roofHost: HTMLElement;
  private innerHost: HTMLElement;
  private floorHost: HTMLElement | null = null;
  private form: HTMLFormElement | null = null;
  private unobserveRoof: (() => void) | null = null;
  private unobserveFloorHost: (() => void) | null = null;

  private geom: WindowPaneGeometry = {
    dpr: 1,
    outerW: 0,
    outerH: OUTER_CANVAS_H,
    cardW: 0,
    cardH: 0,
    cardRadius: 22,
    bezelOut: 0,
    isDark: false,
    isCraft: false,
    isDoubleBezel: true,
    topSafe: 0,
    floorW: 0,
    floorH: 0,
    floorWinL: 0,
    floorWinW: 0,
    floorWinBot: 24,
    floorContainerBottom: 132,
  };

  private isRunning = false;
  private isApproval = false;
  private isFocused = false;
  private contextPercent: number | null = null;
  private lastThreadKey: string | null = null;
  private hasSyncedInitialState = false;
  private reducedMotion = false;
  private config: ComposerAtmosphereConfig;
  private atmosphere: EffectiveAtmosphereState;
  private disposed = false;

  private glowPhase = 0.72;
  private glowOpacity = 0;
  private approvalOpacity = 0;
  private bloomProgress = 1;
  private bloomStartPhase = 0.72;

  private rafId: number | null = null;
  private lastTickAt = 0;

  constructor(private readonly surface: HTMLElement) {
    this.config = getComposerAtmosphereConfig();
    this.atmosphere = resolveEffectiveAtmosphere(this.config, getLiveWeatherSnapshot());
    this.roofHost = surface;
    this.innerHost = surface;

    // Plane 1: Exterior sky
    this.outerCanvas = document.createElement("canvas");
    this.outerCanvas.className = "weft-atmo-sky-canvas";
    this.outerCanvas.dataset.weftAtmoSky = "true";
    this.outerCanvas.setAttribute("aria-hidden", "true");

    // Plane 2: Glass surface (back cached/tinted plate + live mid optics, z-0 below text/toolbar)
    this.glassBackCanvas = document.createElement("canvas");
    this.glassBackCanvas.className = "weft-atmo-glass-canvas";
    this.glassBackCanvas.dataset.weftAtmoGlass = "true";
    this.glassBackCanvas.setAttribute("aria-hidden", "true");

    this.glassMidCanvas = document.createElement("canvas");
    this.glassMidCanvas.className = "weft-atmo-glass-mid-canvas";
    this.glassMidCanvas.dataset.weftAtmoGlassMid = "true";
    this.glassMidCanvas.setAttribute("aria-hidden", "true");

    // Plane 2: Solid window frame bezel ring (evenodd clipped) + Evie working/approval/horizon glow
    this.bezelCanvas = document.createElement("canvas");
    this.bezelCanvas.className = "weft-atmo-inner-canvas";
    this.bezelCanvas.dataset.weftAtmoInner = "true";
    this.bezelCanvas.setAttribute("aria-hidden", "true");

    // Plane 3: Indoor floor / desk projection behind composer bezel
    this.floorCanvas = document.createElement("canvas");
    this.floorCanvas.className = "weft-atmo-floor-canvas";
    this.floorCanvas.dataset.weftAtmoFloor = "true";
    this.floorCanvas.setAttribute("aria-hidden", "true");

    this.oCtx = this.outerCanvas.getContext("2d");
    this.gbCtx = this.glassBackCanvas.getContext("2d");
    this.gmCtx = this.glassMidCanvas.getContext("2d");
    this.bCtx = this.bezelCanvas.getContext("2d");
    this.fCtx = this.floorCanvas.getContext("2d");

    this.syncThemeAndState();
    this.syncHosts();

    this.unwatchReduced = watchReducedMotion((reduced) => {
      this.reducedMotion = reduced;
      this.syncLoopAndRepaint();
    });
    this.unobserveSurface = observeResize(this.surface, () => {
      this.syncDimensions();
      this.paintOnce();
    });
    this.surface.addEventListener("focusin", this.onFocusChange);
    this.surface.addEventListener("focusout", this.onFocusChange);
    window.addEventListener("resize", this.onWindowResize, { passive: true });
    document.addEventListener("visibilitychange", this.onVisibilityChange);

    this.syncDimensions();
    this.renderer.resetForScene(this.atmosphere.scene, this.geom, this.atmosphere.windSpeedKmh);
    this.syncLoopAndRepaint();
  }

  ownsNode(node: Node): boolean {
    return (
      node === this.outerCanvas ||
      node === this.glassBackCanvas ||
      node === this.glassMidCanvas ||
      node === this.bezelCanvas ||
      node === this.floorCanvas ||
      this.outerCanvas.contains(node) ||
      this.glassBackCanvas.contains(node) ||
      this.glassMidCanvas.contains(node) ||
      this.bezelCanvas.contains(node) ||
      this.floorCanvas.contains(node)
    );
  }

  syncExternalState(config: ComposerAtmosphereConfig, atmosphere: EffectiveAtmosphereState): void {
    const prevScene = this.atmosphere.scene;
    const prevTime = this.config.timeOverrideHour;
    this.config = config;
    this.atmosphere = atmosphere;
    this.syncThemeAndState();
    this.syncDimensions();
    if (prevScene !== atmosphere.scene) {
      this.renderer.resetForScene(atmosphere.scene, this.geom, atmosphere.windSpeedKmh);
    } else if (prevTime !== config.timeOverrideHour) {
      this.renderer.invalidatePlates();
    }
    this.syncLoopAndRepaint();
  }

  syncDomStructure(): void {
    this.syncThemeAndState();
    this.syncHosts();
    this.syncDimensions();
    this.syncLoopAndRepaint();
  }

  syncTheme(): void {
    this.syncThemeAndState();
    this.renderer.invalidatePlates();
    this.syncDimensions();
    this.syncLoopAndRepaint();
  }

  syncClock(): void {
    if (this.disposed || document.hidden) return;
    if (this.config.timeOverrideHour !== null) return;
    this.paintOnce();
  }

  private resolveActiveHour(): number {
    return this.config.timeOverrideHour !== null
      ? this.config.timeOverrideHour
      : getLocalClockHour(new Date());
  }

  private syncThemeAndState(): void {
    const isDark = document.documentElement.classList.contains("dark");
    const themeId = appliedThemeId();
    const isCraft = themeId === EVIE_CRAFT_THEME_ID;
    const isDoubleBezel = !isCraft && (themeId === null || themeId === "evie");

    this.form = this.surface.closest<HTMLFormElement>("form");
    const stack = this.surface.closest<HTMLElement>(STACK_SELECTOR);
    const searchRoot = stack ?? this.form ?? this.surface;
    const actionRoot = this.form ?? this.surface;
    const threadKey = stack?.dataset.weftThreadKey ?? null;

    const rawContext =
      stack?.dataset.weftContextPercent ?? this.surface.dataset.weftContextPercent ?? "";
    const parsedContext = rawContext !== "" ? Number.parseFloat(rawContext) : Number.NaN;
    this.contextPercent =
      Number.isFinite(parsedContext) && parsedContext > 0
        ? Math.min(100, Math.max(0, parsedContext))
        : null;

    const nextRunning =
      this.surface.dataset.chatComposerRunning === "true" ||
      actionRoot.querySelector(RUNNING_ACTION_SELECTOR) !== null;
    const nextApproval = searchRoot.querySelector(APPROVAL_SELECTOR) !== null;

    if (this.hasSyncedInitialState && threadKey === this.lastThreadKey) {
      if (nextRunning || nextApproval) {
        this.bloomProgress = 1;
      } else if (
        this.isRunning &&
        !this.isApproval &&
        this.config.glowEnabled &&
        !this.reducedMotion
      ) {
        this.bloomProgress = 0;
        this.bloomStartPhase = this.glowPhase;
      }
    } else if (this.hasSyncedInitialState && threadKey !== this.lastThreadKey) {
      this.bloomProgress = 1;
      this.glowOpacity = nextRunning && !nextApproval && this.config.glowEnabled ? 1 : 0;
      this.approvalOpacity = nextApproval && this.config.glowEnabled ? 1 : 0;
    }

    this.isRunning = nextRunning;
    this.isApproval = nextApproval;
    this.isFocused = this.surface.contains(document.activeElement);
    this.lastThreadKey = threadKey;
    this.hasSyncedInitialState = true;

    this.geom = {
      ...this.geom,
      isDark,
      isCraft,
      isDoubleBezel,
    };

    this.surface.dataset.weftAtmosphereScene = this.atmosphere.scene;
    this.surface.dataset.weftAtmosphereHour = this.resolveActiveHour().toFixed(2);
    const glowActive = this.isGlowTargetActive();
    this.surface.dataset.weftGlowActive = glowActive ? "true" : "false";
    this.surface.dataset.weftGlowState = this.resolveGlowStateLabel();
    this.surface.dataset.weftGlowPalette = this.config.glowPalette;
    this.syncFloorActiveAttribute();
  }

  private syncFloorActiveAttribute(): void {
    if (!this.floorHost) return;
    if (this.atmosphere.scene !== "none") {
      this.floorHost.dataset.weftFloorActive = "true";
    } else {
      delete this.floorHost.dataset.weftFloorActive;
    }
  }

  private resolveGlowStateLabel(): "working" | "approval" | "completing" | "idle" {
    if (this.bloomProgress < 1) return "completing";
    if (this.isApprovalGlowTargetActive()) return "approval";
    if (this.isWorkingGlowTargetActive()) return "working";
    return "idle";
  }

  private isWorkingGlowTargetActive(): boolean {
    if (!this.config.glowEnabled || this.isApproval) return false;
    return this.isRunning || this.config.glowPreview;
  }

  private isApprovalGlowTargetActive(): boolean {
    return this.config.glowEnabled && this.isApproval;
  }

  private isGlowTargetActive(): boolean {
    return this.isWorkingGlowTargetActive() || this.isApprovalGlowTargetActive();
  }

  private isHighContextPulsing(): boolean {
    return (
      this.config.glowEnabled &&
      this.config.glowContextHorizon &&
      !this.isGlowTargetActive() &&
      this.contextPercent !== null &&
      this.contextPercent >= 85 &&
      !this.reducedMotion
    );
  }

  private hasActiveGlowAnimation(): boolean {
    return (
      this.isGlowTargetActive() ||
      this.glowOpacity > 0.004 ||
      this.approvalOpacity > 0.004 ||
      this.bloomProgress < 1 ||
      this.isHighContextPulsing()
    );
  }

  private syncHosts(): void {
    const form = this.surface.closest<HTMLFormElement>('[data-chat-composer-form="true"]');
    const hasFusedBanner = form !== null && form.querySelector(FUSED_BANNER_SELECTOR) !== null;
    const nextHost = hasFusedBanner && form ? form : this.surface;

    if (
      nextHost !== this.roofHost ||
      this.outerCanvas.parentElement !== nextHost ||
      this.glassBackCanvas.parentElement !== nextHost ||
      this.glassMidCanvas.parentElement !== nextHost ||
      this.bezelCanvas.parentElement !== nextHost
    ) {
      this.unobserveRoof?.();
      this.roofHost = nextHost;
      this.innerHost = nextHost;
      if (window.getComputedStyle(nextHost).position === "static") {
        nextHost.style.position = "relative";
      }
      nextHost.appendChild(this.outerCanvas);
      nextHost.appendChild(this.glassBackCanvas);
      nextHost.appendChild(this.glassMidCanvas);
      nextHost.appendChild(this.bezelCanvas);
      this.renderer.invalidatePlates();
      this.unobserveRoof =
        nextHost !== this.surface
          ? observeResize(nextHost, () => {
              this.syncDimensions();
              this.paintOnce();
            })
          : null;
    }

    const nextFloorHost =
      this.surface.closest<HTMLElement>(SHELL_SELECTOR) ?? nextHost.parentElement ?? nextHost;

    if (nextFloorHost !== this.floorHost || this.floorCanvas.parentElement !== nextFloorHost) {
      if (this.floorHost && this.floorHost !== nextFloorHost) {
        delete this.floorHost.dataset.weftFloorActive;
      }
      this.unobserveFloorHost?.();
      this.floorHost = nextFloorHost;
      if (window.getComputedStyle(nextFloorHost).position === "static") {
        nextFloorHost.style.position = "relative";
      }
      // Insert as first child at z-index: -1 inside composer-shell's isolated stacking context
      nextFloorHost.insertBefore(this.floorCanvas, nextFloorHost.firstChild);
      this.unobserveFloorHost =
        nextFloorHost !== this.surface && nextFloorHost !== nextHost
          ? observeResize(nextFloorHost, () => {
              this.syncDimensions();
              this.paintOnce();
            })
          : null;
    }
    this.syncFloorActiveAttribute();
  }

  private resolveBezelOut(): { readonly bezelOut: number; readonly host: HTMLElement | null } {
    if (this.geom.isDoubleBezel && this.roofHost === this.surface) {
      return { bezelOut: 6, host: null };
    }
    const host = this.roofHost.closest<HTMLElement>(HOST_SELECTOR);
    if (!host) return { bezelOut: 0, host: null };
    const hostStyle = window.getComputedStyle(host);
    const padTop = Math.round(Number.parseFloat(hostStyle.paddingTop) || 0);
    const padLeft = Math.round(Number.parseFloat(hostStyle.paddingLeft) || 0);
    const padRight = Math.round(Number.parseFloat(hostStyle.paddingRight) || 0);
    const padBottom = Math.round(Number.parseFloat(hostStyle.paddingBottom) || 0);
    if (padTop <= 0 || padTop !== padLeft || padTop !== padRight || padTop !== padBottom) {
      return { bezelOut: 0, host };
    }
    const hostRect = host.getBoundingClientRect();
    const roofRect = this.roofHost.getBoundingClientRect();
    if (
      hostRect.width > 0 &&
      roofRect.width > 0 &&
      Math.abs(roofRect.top - hostRect.top - padTop) > 1.5
    ) {
      return { bezelOut: 0, host };
    }
    return { bezelOut: padTop, host };
  }

  private syncDimensions(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { bezelOut, host: cradleHost } = this.resolveBezelOut();

    const cardW = Math.max(0, Math.round(this.innerHost.clientWidth));
    const cardH = Math.max(0, Math.round(this.innerHost.clientHeight));
    const radiusRaw = Number.parseFloat(
      window.getComputedStyle(this.innerHost).borderTopLeftRadius,
    );
    let cardRadius = Number.isFinite(radiusRaw) ? radiusRaw : this.geom.isCraft ? 14 : 22;
    if (bezelOut > 0 && cardRadius <= 0 && cradleHost) {
      const hostRadius = Number.parseFloat(window.getComputedStyle(cradleHost).borderTopLeftRadius);
      if (Number.isFinite(hostRadius) && hostRadius > bezelOut) {
        cardRadius = hostRadius - bezelOut;
      }
    }

    const outerW = Math.max(0, cardW + bezelOut * 2 + OUTER_PAD_X * 2);
    const outerH = OUTER_CANVAS_H;

    // Keep Plane 1 & Plane 2 bezel CSS offsets locked to the resolved bezelOut (single source of truth).
    this.outerCanvas.style.left = `${-(OUTER_PAD_X + bezelOut)}px`;
    this.outerCanvas.style.width = `calc(100% + ${(OUTER_PAD_X + bezelOut) * 2}px)`;
    this.outerCanvas.style.bottom = `calc(100% - ${OUTER_OVERLAP_BELOW - bezelOut}px)`;

    this.bezelCanvas.style.inset = `${-bezelOut}px`;
    this.bezelCanvas.style.width = `calc(100% + ${bezelOut * 2}px)`;
    this.bezelCanvas.style.height = `calc(100% + ${bezelOut * 2}px)`;
    this.bezelCanvas.style.borderRadius = `${Math.max(0, cardRadius + bezelOut)}px`;

    // Resize Plane 1 canvas
    const targetOuterPxW = Math.max(1, Math.round(outerW * dpr));
    const targetOuterPxH = Math.max(1, Math.round(outerH * dpr));
    if (this.outerCanvas.width !== targetOuterPxW || this.outerCanvas.height !== targetOuterPxH) {
      this.outerCanvas.width = targetOuterPxW;
      this.outerCanvas.height = targetOuterPxH;
    }

    // Resize Plane 2 glass canvases
    const targetCardPxW = Math.max(1, Math.round(cardW * dpr));
    const targetCardPxH = Math.max(1, Math.round(cardH * dpr));
    if (
      this.glassBackCanvas.width !== targetCardPxW ||
      this.glassBackCanvas.height !== targetCardPxH
    ) {
      this.glassBackCanvas.width = targetCardPxW;
      this.glassBackCanvas.height = targetCardPxH;
      this.renderer.invalidatePlates();
    }
    if (
      this.glassMidCanvas.width !== targetCardPxW ||
      this.glassMidCanvas.height !== targetCardPxH
    ) {
      this.glassMidCanvas.width = targetCardPxW;
      this.glassMidCanvas.height = targetCardPxH;
    }

    // Resize Plane 2 bezel canvas (includes 6px outer channel on unfused double-bezel themes)
    const bezelTotalW = cardW + bezelOut * 2;
    const bezelTotalH = cardH + bezelOut * 2;
    const targetBezelPxW = Math.max(1, Math.round(bezelTotalW * dpr));
    const targetBezelPxH = Math.max(1, Math.round(bezelTotalH * dpr));
    if (this.bezelCanvas.width !== targetBezelPxW || this.bezelCanvas.height !== targetBezelPxH) {
      this.bezelCanvas.width = targetBezelPxW;
      this.bezelCanvas.height = targetBezelPxH;
    }

    // Measure Plane 3 floor projection canvas relative to floorHost & visible viewport bounds
    let floorW = Math.max(0, cardW + bezelOut * 2);
    let floorH = 140;
    let floorWinL = 0;
    let floorWinW = Math.max(0, cardW + bezelOut * 2);
    const floorWinBot = 24;
    let floorContainerBottom = 132;

    if (this.floorHost && cardW > 0 && cardH > 0) {
      const roofRect = this.roofHost.getBoundingClientRect();
      const hostRect = this.floorHost.getBoundingClientRect();
      const overlayRect = this.surface
        .closest<HTMLElement>(OVERLAY_SELECTOR)
        ?.getBoundingClientRect();
      const canvasRect = this.surface
        .closest<HTMLElement>(CANVAS_SELECTOR)
        ?.getBoundingClientRect();

      let containerLeft = 0;
      let containerRight = window.innerWidth || 1280;
      let containerBottom = window.innerHeight || 800;

      if (overlayRect && overlayRect.width > 0 && overlayRect.height > 0) {
        containerLeft = Math.max(containerLeft, overlayRect.left);
        containerRight = Math.min(containerRight, overlayRect.right);
        containerBottom = Math.min(containerBottom, overlayRect.bottom);
      }
      if (canvasRect && canvasRect.width > 0 && canvasRect.height > 0) {
        containerLeft = Math.max(containerLeft, canvasRect.left);
        containerRight = Math.min(containerRight, canvasRect.right);
        containerBottom = Math.min(containerBottom, canvasRect.bottom);
      }

      const winLeftAbs = roofRect.left - bezelOut;
      const winRightAbs = roofRect.right + bezelOut;
      const winBottomAbs = roofRect.bottom + bezelOut;
      const relLeft = winLeftAbs - hostRect.left;
      const relBot = winBottomAbs - hostRect.top;

      const padLeft = Math.max(0, Math.min(168, Math.floor(winLeftAbs - containerLeft)));
      const padRight = Math.max(0, Math.min(168, Math.floor(containerRight - winRightAbs)));
      // Clamp strictly inside containerBottom so the floor canvas never pushes an ancestor into vertical overflow.
      const spaceBelowWindow = Math.max(0, Math.floor(containerBottom - winBottomAbs));

      floorWinW = Math.max(0, Math.round(roofRect.width + bezelOut * 2));
      floorWinL = padLeft;
      floorW = Math.max(1, Math.round(floorWinW + padLeft + padRight));
      floorH = Math.max(floorWinBot, Math.min(180, floorWinBot + spaceBelowWindow));
      floorContainerBottom = floorH;

      this.floorCanvas.style.left = `${Math.round(relLeft - padLeft)}px`;
      this.floorCanvas.style.top = `${Math.round(relBot - floorWinBot)}px`;
      this.floorCanvas.style.width = `${floorW}px`;
      this.floorCanvas.style.height = `${floorH}px`;
    }

    const targetFloorPxW = Math.max(1, Math.round(floorW * dpr));
    const targetFloorPxH = Math.max(1, Math.round(floorH * dpr));
    if (this.floorCanvas.width !== targetFloorPxW || this.floorCanvas.height !== targetFloorPxH) {
      this.floorCanvas.width = targetFloorPxW;
      this.floorCanvas.height = targetFloorPxH;
    }

    const topSafe = 0;
    this.geom = {
      ...this.geom,
      dpr,
      outerW,
      outerH,
      cardW,
      cardH,
      cardRadius,
      bezelOut,
      topSafe,
      floorW,
      floorH,
      floorWinL,
      floorWinW,
      floorWinBot,
      floorContainerBottom,
    };
  }

  private needsContinuousLoop(): boolean {
    if (this.disposed || document.hidden) return false;
    const glowRunning = this.hasActiveGlowAnimation();
    if (this.reducedMotion) {
      const targetWorking = this.isWorkingGlowTargetActive() ? 1 : 0;
      const targetApproval = this.isApprovalGlowTargetActive() ? 1 : 0;
      return this.glowOpacity !== targetWorking || this.approvalOpacity !== targetApproval;
    }
    if (glowRunning) return true;
    return this.atmosphere.scene !== "none";
  }

  private syncLoopAndRepaint(): void {
    this.paintOnce();
    if (this.needsContinuousLoop()) {
      if (this.rafId === null) {
        this.lastTickAt = performance.now();
        this.rafId = window.requestAnimationFrame(this.onFrame);
      }
    } else if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private paintOnce(): void {
    const nowSec = performance.now() / 1000;
    this.renderAllPlanes(nowSec, 0);
  }

  private readonly onFrame = (now: number): void => {
    this.rafId = null;
    if (this.disposed || document.hidden) return;

    const highFreq = this.hasActiveGlowAnimation() || this.renderer.hasHighFreqMotion();
    const minInterval = highFreq ? ACTIVE_FRAME_MS : AMBIENT_FRAME_MS;
    const elapsed = now - this.lastTickAt;
    if (elapsed >= minInterval - 1) {
      const dt = Math.min(0.06, Math.max(0, elapsed / 1000));
      this.lastTickAt = now;
      this.renderAllPlanes(now / 1000, dt);
    }

    if (this.needsContinuousLoop()) {
      this.rafId = window.requestAnimationFrame(this.onFrame);
    }
  };

  private renderAllPlanes(nowSec: number, dt: number): void {
    const activeHour = this.resolveActiveHour();
    const sky = evaluateSky(activeHour);
    this.surface.dataset.weftAtmosphereHour = activeHour.toFixed(2);

    const frame: WindowPaneFrameInput = {
      scene: this.atmosphere.scene,
      sky,
      geom: this.geom,
      windSpeedKmh: this.atmosphere.windSpeedKmh,
      isFocused: this.isFocused,
      reducedMotion: this.reducedMotion,
      nowSec,
      dt,
    };

    // Advance unified 3-plane simulation
    this.renderer.stepSimulation(frame);

    // Plane 1: Exterior Sky
    if (this.oCtx) {
      this.renderer.renderOuterSky(this.oCtx, frame);
    }

    // Plane 2B: Transparent Glass Surface (back plate + live mid optics)
    if (this.gbCtx && this.gmCtx) {
      this.renderer.renderGlassLayers(this.gbCtx, this.gmCtx, frame);
    }

    // Plane 2A: Solid Window Frame Bezel Ring + Evie Working/Approval/Bloom/Horizon Glow
    this.renderBezelAndGlow(frame);

    // Plane 3: Indoor Floor / Desk Projection
    if (this.fCtx) {
      this.renderer.renderFloor(this.fCtx, frame);
    }
  }

  private renderBezelAndGlow(frame: WindowPaneFrameInput): void {
    const ctx = this.bCtx;
    const { dpr, cardW, cardH, bezelOut } = this.geom;
    if (!ctx || cardW <= 0 || cardH <= 0) return;

    const totalW = cardW + bezelOut * 2;
    const totalH = cardH + bezelOut * 2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, totalW, totalH);

    // 1. Weather Window Frame Bezel Ring (strictly clipped to bezel ring via evenodd)
    if (frame.scene !== "none") {
      this.renderer.renderBezelRing(ctx, frame);
    }

    // 2. Evie's existing working/approval/completion/context-horizon perimeter glow
    const { dt, nowSec } = frame;
    const targetWorking = this.isWorkingGlowTargetActive() ? 1 : 0;
    const targetApproval = this.isApprovalGlowTargetActive() ? 1 : 0;
    if (dt > 0) {
      const workRate = targetWorking > this.glowOpacity ? 3.2 : 2.6;
      this.glowOpacity += (targetWorking - this.glowOpacity) * Math.min(1, dt * workRate);
      if (Math.abs(targetWorking - this.glowOpacity) < 0.004) {
        this.glowOpacity = targetWorking;
      }

      const approvalRate = targetApproval > this.approvalOpacity ? 4.2 : 3.2;
      this.approvalOpacity +=
        (targetApproval - this.approvalOpacity) * Math.min(1, dt * approvalRate);
      if (Math.abs(targetApproval - this.approvalOpacity) < 0.004) {
        this.approvalOpacity = targetApproval;
      }
    } else {
      if (targetWorking === 1 && this.glowOpacity === 0) this.glowOpacity = 1;
      if (targetApproval === 1 && this.approvalOpacity === 0) this.approvalOpacity = 1;
    }

    if (this.bloomProgress < 1 && dt > 0) {
      this.bloomProgress = Math.min(1, this.bloomProgress + dt / COMPLETION_BLOOM_DURATION_S);
      if (this.bloomProgress >= 1) {
        this.surface.dataset.weftGlowState = this.resolveGlowStateLabel();
      }
    }

    ctx.save();
    ctx.translate(bezelOut, bezelOut);

    if (this.glowOpacity > 0.004) {
      if (!this.reducedMotion && dt > 0) {
        const lapsPerSec = this.config.glowSpeed * 0.32;
        this.glowPhase = (this.glowPhase + dt * lapsPerSec) % 1;
      }
      this.drawOrbitingGlowRibbon(ctx, this.glowOpacity);
    }

    if (this.approvalOpacity > 0.004) {
      this.drawChampagneApprovalArc(ctx, this.approvalOpacity, nowSec);
    }

    if (this.bloomProgress < 1) {
      this.drawCompletionBloom(ctx, this.bloomProgress);
    }

    if (
      this.config.glowEnabled &&
      this.config.glowContextHorizon &&
      this.contextPercent !== null &&
      this.contextPercent > 0
    ) {
      const idleStrength = Math.max(
        0,
        1 - this.glowOpacity - this.approvalOpacity - (this.bloomProgress < 1 ? 0.85 : 0),
      );
      if (idleStrength > 0.02) {
        this.drawIdleContextHorizon(ctx, this.contextPercent, idleStrength, nowSec);
      }
    }

    ctx.restore();
  }

  private drawOrbitingGlowRibbon(
    ctx: CanvasRenderingContext2D,
    opacity: number,
    overrideStops?: readonly Rgb[],
    overridePhase?: number,
    overrideArcSpan?: number,
  ): void {
    const w = this.geom.cardW;
    const h = this.geom.cardH;
    if (w <= 4 || h <= 4) return;
    const r = Math.max(0, Math.min(this.geom.cardRadius, w * 0.5, h * 0.5));
    const stops =
      overrideStops ??
      resolveGlowStops(this.config.glowPalette, this.geom.isCraft, this.geom.isDark);
    const phase = overridePhase ?? this.glowPhase;
    const orbitAngle = phase * Math.PI * 2;
    const aspectY = h / w;
    const fillSpan = Math.max(w, h) * 1.6;
    const arcSpan = overrideArcSpan ?? 0.46;
    const thicknessScale = 0.45 + (this.config.glowThickness / 100) * 1.25;

    const buildConicGradient = (alphaScale: number): CanvasGradient => {
      const grad = ctx.createConicGradient(orbitAngle, 0, 0);
      const samples = 24;
      const first = stops[0]!;
      const last = stops[stops.length - 1]!;
      grad.addColorStop(0, `rgba(${first.r}, ${first.g}, ${first.b}, 0)`);
      for (let i = 1; i < samples; i += 1) {
        const u = i / samples;
        const env = Math.pow(Math.sin(u * Math.PI), 0.78);
        const alpha = env * opacity * alphaScale;
        const c = interpolateStops(stops, u);
        grad.addColorStop(u * arcSpan, `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha.toFixed(3)})`);
      }
      grad.addColorStop(arcSpan, `rgba(${last.r}, ${last.g}, ${last.b}, 0)`);
      grad.addColorStop(1, `rgba(${first.r}, ${first.g}, ${first.b}, 0)`);
      return grad;
    };

    const fillBorderRing = (ringWidth: number, alphaScale: number, blurPx: number): void => {
      const innerR = Math.max(0, r - ringWidth);
      ctx.save();
      ctx.beginPath();
      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.clip();

      if (blurPx > 0) {
        ctx.filter = `blur(${blurPx}px)`;
      }

      ctx.beginPath();
      traceRoundedRect(ctx, 0, 0, w, h, r);
      traceRoundedRect(
        ctx,
        ringWidth,
        ringWidth,
        Math.max(1, w - ringWidth * 2),
        Math.max(1, h - ringWidth * 2),
        innerR,
      );
      ctx.clip("evenodd");

      ctx.translate(w * 0.5, h * 0.5);
      ctx.scale(1, aspectY);
      ctx.fillStyle = buildConicGradient(alphaScale);
      ctx.fillRect(-fillSpan, -fillSpan, fillSpan * 2, fillSpan * 2);
      ctx.restore();
    };

    fillBorderRing(5.4 * thicknessScale, this.geom.isDark ? 0.62 : 0.48, 7.6 * thicknessScale);
    fillBorderRing(2.95 * thicknessScale, this.geom.isDark ? 0.52 : 0.42, 2.8 * thicknessScale);
    fillBorderRing(2.3 * thicknessScale, 0.96, 0);
  }

  private drawChampagneApprovalArc(
    ctx: CanvasRenderingContext2D,
    opacity: number,
    nowSec: number,
  ): void {
    const w = this.geom.cardW;
    const h = this.geom.cardH;
    if (w <= 24 || h <= 16) return;
    const r = Math.max(0, Math.min(this.geom.cardRadius, w * 0.5, h * 0.5));
    const breath = this.reducedMotion ? 0.85 : 0.58 + 0.42 * Math.sin(nowSec * 2.4);
    const a = opacity * breath;
    if (a <= 0.01) return;

    const span = Math.max(48, Math.min(w - r * 2.2, w * 0.56));
    const x0 = w * 0.5 - span * 0.5;
    const x1 = w * 0.5 + span * 0.5;
    let seamY = 1.5;
    if (this.innerHost !== this.surface) {
      const relativeTop =
        this.surface.getBoundingClientRect().top - this.innerHost.getBoundingClientRect().top;
      if (relativeTop > 8 && relativeTop < h - 12) {
        seamY = relativeTop + 0.5;
      }
    }

    const isDark = this.geom.isDark;
    const edgeR = isDark ? 238 : 223;
    const edgeG = isDark ? 178 : 146;
    const edgeB = isDark ? 82 : 32;
    const coreR = isDark ? 255 : 245;
    const coreG = isDark ? 232 : 192;
    const coreB = isDark ? 186 : 102;

    ctx.save();
    ctx.beginPath();
    traceRoundedRect(ctx, 0, 0, w, h, r);
    ctx.clip();

    const haloGrad = ctx.createLinearGradient(x0, seamY, x1, seamY);
    haloGrad.addColorStop(0, `rgba(${edgeR}, ${edgeG}, ${edgeB}, 0)`);
    haloGrad.addColorStop(
      0.25,
      `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${(a * (isDark ? 0.44 : 0.3)).toFixed(3)})`,
    );
    haloGrad.addColorStop(
      0.5,
      `rgba(${coreR}, ${coreG}, ${coreB}, ${(a * (isDark ? 0.68 : 0.48)).toFixed(3)})`,
    );
    haloGrad.addColorStop(
      0.75,
      `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${(a * (isDark ? 0.44 : 0.3)).toFixed(3)})`,
    );
    haloGrad.addColorStop(1, `rgba(${edgeR}, ${edgeG}, ${edgeB}, 0)`);
    ctx.filter = "blur(5.5px)";
    ctx.strokeStyle = haloGrad;
    ctx.lineWidth = 4.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, seamY + 0.4);
    ctx.lineTo(x1, seamY + 0.4);
    ctx.stroke();

    ctx.filter = "none";
    const coreGrad = ctx.createLinearGradient(x0 + span * 0.08, seamY, x1 - span * 0.08, seamY);
    coreGrad.addColorStop(0, `rgba(${edgeR}, ${edgeG}, ${edgeB}, 0)`);
    coreGrad.addColorStop(
      0.3,
      `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${(a * (isDark ? 0.86 : 0.74)).toFixed(3)})`,
    );
    coreGrad.addColorStop(
      0.5,
      `rgba(${coreR}, ${coreG}, ${coreB}, ${(a * (isDark ? 0.98 : 0.9)).toFixed(3)})`,
    );
    coreGrad.addColorStop(
      0.7,
      `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${(a * (isDark ? 0.86 : 0.74)).toFixed(3)})`,
    );
    coreGrad.addColorStop(1, `rgba(${edgeR}, ${edgeG}, ${edgeB}, 0)`);
    ctx.strokeStyle = coreGrad;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(x0 + span * 0.08, seamY);
    ctx.lineTo(x1 - span * 0.08, seamY);
    ctx.stroke();
    ctx.restore();
  }

  private drawCompletionBloom(ctx: CanvasRenderingContext2D, p: number): void {
    const w = this.geom.cardW;
    const h = this.geom.cardH;
    if (w <= 24 || h <= 16) return;
    const r = Math.max(0, Math.min(this.geom.cardRadius, w * 0.5, h * 0.5));
    const easeOut = 1 - Math.pow(1 - p, 3);
    const isDark = this.geom.isDark;

    if (p < 0.54) {
      const sub = p / 0.54;
      const easedSub = 1 - Math.pow(1 - sub, 2.4);
      const targetPhase = 0.71;
      let delta = targetPhase - this.bloomStartPhase;
      if (delta < 0) delta += 1;
      const phase = (this.bloomStartPhase + delta * easedSub) % 1;
      const arcSpan = Math.max(0.1, 0.36 * (1 - easedSub * 0.68));
      const fade = Math.sin(sub * Math.PI);
      const pearlStops: readonly Rgb[] = [
        { r: 120, g: 215, b: 196 },
        { r: 240, g: 252, b: 249 },
        { r: 132, g: 194, b: 242 },
      ];
      this.drawOrbitingGlowRibbon(ctx, fade * 0.82, pearlStops, phase, arcSpan);
    }

    if (p > 0.22) {
      const rp = (p - 0.22) / 0.78;
      const inset = Math.min(6, rp * 5.2);
      const ringAlpha = Math.pow(1 - rp, 1.95) * (isDark ? 0.54 : 0.42);

      ctx.save();
      ctx.beginPath();
      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.clip();

      ctx.strokeStyle = `rgba(116, 214, 190, ${ringAlpha.toFixed(3)})`;
      ctx.lineWidth = 2.1 * (1 - rp * 0.48);
      ctx.filter = `blur(${(1.2 + rp * 4.2).toFixed(2)}px)`;
      ctx.beginPath();
      traceRoundedRect(
        ctx,
        inset,
        inset,
        Math.max(4, w - inset * 2),
        Math.max(4, h - inset * 2),
        Math.max(2, r - inset),
      );
      ctx.stroke();

      const crestAlpha = Math.pow(1 - rp, 1.65) * (isDark ? 0.72 : 0.56);
      const crestW = Math.min(w - r * 1.6, 68 + easeOut * 168);
      const x0 = w * 0.5 - crestW * 0.5;
      const x1 = w * 0.5 + crestW * 0.5;
      const crestGrad = ctx.createLinearGradient(x0, 1.5, x1, 1.5);
      crestGrad.addColorStop(0, "rgba(116, 214, 190, 0)");
      crestGrad.addColorStop(0.5, `rgba(176, 238, 222, ${crestAlpha.toFixed(3)})`);
      crestGrad.addColorStop(1, "rgba(116, 214, 190, 0)");
      ctx.filter = "blur(2.2px)";
      ctx.strokeStyle = crestGrad;
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x0, 1.5);
      ctx.lineTo(x1, 1.5);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawIdleContextHorizon(
    ctx: CanvasRenderingContext2D,
    contextPercent: number,
    idleStrength: number,
    nowSec: number,
  ): void {
    const w = this.geom.cardW;
    const h = this.geom.cardH;
    if (w <= 48 || h <= 16) return;
    const ratio = Math.min(1, Math.max(0.08, contextPercent / 100));
    const span = Math.max(44, (w - 64) * ratio);
    const x0 = (w - span) * 0.5;
    const x1 = x0 + span;
    const y = h - 1.25;
    const isDark = this.geom.isDark;

    let color: Rgb;
    let alpha: number;
    if (contextPercent >= 85) {
      color = { r: 235, g: 82, b: 104 };
      const pulse = this.reducedMotion ? 0.72 : 0.52 + 0.24 * Math.sin(nowSec * 2.6);
      alpha = pulse * idleStrength;
    } else if (contextPercent >= 65) {
      color = { r: 223, g: 146, b: 32 };
      alpha = (isDark ? 0.52 : 0.44) * idleStrength;
    } else {
      color = isDark ? { r: 148, g: 163, b: 184 } : { r: 100, g: 116, b: 139 };
      alpha = (isDark ? 0.14 : 0.11) * idleStrength;
    }

    ctx.save();
    const grad = ctx.createLinearGradient(x0, y, x1, y);
    grad.addColorStop(0, `rgba(${color.r}, ${color.g}, ${color.b}, 0)`);
    grad.addColorStop(0.15, `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.85, `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(${color.r}, ${color.g}, ${color.b}, 0)`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = contextPercent >= 65 ? 1.8 : 1.3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();

    if (contextPercent >= 65) {
      ctx.filter = "blur(3.2px)";
      ctx.lineWidth = 3.4;
      ctx.stroke();
    }
    ctx.restore();
  }

  private readonly onFocusChange = (): void => {
    const nextFocused = this.surface.contains(document.activeElement);
    if (nextFocused !== this.isFocused) {
      this.isFocused = nextFocused;
      this.paintOnce();
    }
  };

  private readonly onWindowResize = (): void => {
    if (this.disposed) return;
    this.syncDimensions();
    this.paintOnce();
  };

  private readonly onVisibilityChange = (): void => {
    this.syncLoopAndRepaint();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);

    this.surface.removeEventListener("focusin", this.onFocusChange);
    this.surface.removeEventListener("focusout", this.onFocusChange);
    window.removeEventListener("resize", this.onWindowResize);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);

    this.unobserveSurface();
    this.unobserveRoof?.();
    this.unobserveFloorHost?.();
    this.unwatchReduced();

    this.outerCanvas.remove();
    this.glassBackCanvas.remove();
    this.glassMidCanvas.remove();
    this.bezelCanvas.remove();
    this.floorCanvas.remove();

    if (this.floorHost) {
      delete this.floorHost.dataset.weftFloorActive;
      this.floorHost = null;
    }

    delete this.surface.dataset.weftAtmosphereScene;
    delete this.surface.dataset.weftAtmosphereHour;
    delete this.surface.dataset.weftGlowActive;
    delete this.surface.dataset.weftGlowState;
    delete this.surface.dataset.weftGlowPalette;
  }
}

function hasRelevantMutation(
  records: readonly MutationRecord[],
  owned: (node: Node) => boolean,
): boolean {
  for (const record of records) {
    if (owned(record.target)) continue;
    if (record.type === "attributes") return true;
    for (const node of record.addedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && !owned(node)) return true;
    }
    for (const node of record.removedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && !owned(node)) return true;
    }
  }
  return false;
}

export function startComposerAtmosphere(root: ParentNode = document): () => void {
  if (typeof document === "undefined") return () => {};

  const instances = new Map<HTMLElement, ComposerAtmosphereInstance>();
  const observerTarget = root instanceof Document ? (root.body ?? root.documentElement) : root;
  let reconcileRaf: number | null = null;
  let disposed = false;

  const isOwned = (node: Node): boolean => {
    for (const instance of instances.values()) {
      if (instance.ownsNode(node)) return true;
    }
    return false;
  };

  const broadcastState = (): void => {
    const config = getComposerAtmosphereConfig();
    const atmosphere = resolveEffectiveAtmosphere(config, getLiveWeatherSnapshot());
    for (const instance of instances.values()) {
      instance.syncExternalState(config, atmosphere);
    }
  };

  const reconcile = (): void => {
    if (reconcileRaf !== null) {
      window.cancelAnimationFrame(reconcileRaf);
      reconcileRaf = null;
    }
    if (disposed) return;

    const surfaces = new Set(root.querySelectorAll<HTMLElement>(SURFACE_SELECTOR));
    for (const [surface, instance] of instances) {
      if (!surfaces.has(surface) || !surface.isConnected) {
        instance.dispose();
        instances.delete(surface);
      } else {
        instance.syncDomStructure();
      }
    }

    for (const surface of surfaces) {
      if (instances.has(surface)) continue;
      instances.set(surface, new ComposerAtmosphereInstance(surface));
    }
  };

  const domObserver =
    typeof MutationObserver === "function" && observerTarget
      ? new MutationObserver((records) => {
          if (disposed || reconcileRaf !== null) return;
          if (!hasRelevantMutation(records, isOwned)) return;
          reconcileRaf = window.requestAnimationFrame(() => {
            reconcileRaf = null;
            if (!disposed) reconcile();
          });
        })
      : null;

  if (domObserver && observerTarget) {
    domObserver.observe(observerTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "data-composer-action",
        "data-chat-composer-running",
        "data-weft-approval-card",
        "data-weft-child-approval-card",
        "data-weft-context-percent",
        "data-weft-thread-key",
      ],
    });
  }

  const unobserveTheme = observeWeftThemeChanges(() => {
    if (disposed) return;
    for (const instance of instances.values()) {
      instance.syncTheme();
    }
  });

  const unsubscribeConfig = subscribeComposerAtmosphereConfig(() => {
    if (disposed) return;
    const cfg = getComposerAtmosphereConfig();
    if (cfg.weatherMode === "auto") {
      void refreshLiveWeather();
    }
    broadcastState();
  });

  const unsubscribeWeather = subscribeLiveWeather(() => {
    if (!disposed) broadcastState();
  });

  reconcile();

  if (getComposerAtmosphereConfig().weatherMode === "auto") {
    void refreshLiveWeather();
  }
  const weatherTimer = window.setInterval(() => {
    if (!document.hidden && getComposerAtmosphereConfig().weatherMode === "auto") {
      void refreshLiveWeather();
    }
  }, WEATHER_REFRESH_INTERVAL_MS);

  const clockTimer = window.setInterval(() => {
    if (disposed || document.hidden) return;
    for (const instance of instances.values()) {
      instance.syncClock();
    }
  }, CLOCK_REFRESH_INTERVAL_MS);

  return () => {
    disposed = true;
    if (reconcileRaf !== null) window.cancelAnimationFrame(reconcileRaf);
    window.clearInterval(weatherTimer);
    window.clearInterval(clockTimer);
    domObserver?.disconnect();
    unobserveTheme();
    unsubscribeConfig();
    unsubscribeWeather();
    for (const instance of instances.values()) {
      instance.dispose();
    }
    instances.clear();
  };
}
