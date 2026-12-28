import {
  BOOT_DUCK_MEDIA,
  isBootDuckSceneId,
  markBootSceneSettled,
  pickBootDuckScene,
  recordActiveBootScene,
  type BootDuckSceneId,
} from "./bootDuckCatalog";

export { pickBootDuckScene, type BootDuckSceneId };

// The body-level cover survives React replacing the shell without transforming the app beneath it.
const MARK_SIZE = 180;
const PORTAL_DIVE_MS = 640;
const SKIP_DIVE_MS = 220;
const REDUCED_MS = 150;
const WAKE_SAFETY_PADDING_MS = 320;
const WAKE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const DIVE_EASE = "cubic-bezier(0.64, 0.04, 0.26, 1)";
const DIVE_SAMPLES = 24;

function sampleDiveCurve(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * 0.42;
  const bx = 3 * (0.18 - 0.42) - cx;
  const ax = 1 - cx - bx;
  let t = x;
  for (let i = 0; i < 6; i++) {
    const err = ((ax * t + bx) * t + cx) * t - x;
    const slope = (3 * ax * t + 2 * bx) * t + cx;
    if (Math.abs(err) < 1e-5 || Math.abs(slope) < 1e-6) break;
    t = Math.min(1, Math.max(0, t - err / slope));
  }
  const by = 3;
  const ay = -2;
  return (ay * t + by) * t * t;
}

function buildExponentialScaleKeyframes(portalScale: number): Keyframe[] {
  const frames: Keyframe[] = [];
  for (let i = 0; i <= DIVE_SAMPLES; i++) {
    const t = i / DIVE_SAMPLES;
    const s = Math.pow(portalScale, sampleDiveCurve(t));
    frames.push({ offset: t, transform: `scale(${s.toFixed(4)})` });
  }
  return frames;
}

// Some first screens render nothing while they decide (FirstRunGate waits up to 4s after settings
// hydrate); after this long the cover leaves anyway.
const MAX_WAIT_AFTER_MOUNT_MS = 5000;
const READY =
  "[data-app-sidebar], main, [role='main'], [role='alert'], button, input, textarea, a[href], h1, h2";
const isShown = (element: Element) =>
  element.getClientRects().length > 0 && element.closest("[hidden], [aria-hidden='true']") === null;

const SVG_NS = "http://www.w3.org/2000/svg";

const SQ_PATH =
  "M28,4 L72,4 C90,4 96,10 96,28 L96,72 C96,90 90,96 72,96 L28,96 C10,96 4,90 4,72 L4,28 C4,10 10,4 28,4 Z";
const VISOR_OUTER =
  "M32.8,13.4 L67.2,13.4 C82,13.4 88,19.4 88,34.2 L88,65.8 C88,80.6 82,86.6 67.2,86.6 L32.8,86.6 C18,86.6 12,80.6 12,65.8 L12,34.2 C12,19.4 18,13.4 32.8,13.4 Z";
const VISOR_INNER =
  "M33.6,15.6 L66.4,15.6 C79.8,15.6 85.8,21.4 85.8,35 L85.8,65 C85.8,78.6 79.8,84.4 66.4,84.4 L33.6,84.4 C20.2,84.4 14.2,78.6 14.2,65 L14.2,35 C14.2,21.4 20.2,15.6 33.6,15.6 Z";

declare global {
  interface Window {
    __evieDesktopLaunchStageDone?: boolean;
  }
}

function createSvgElement(
  doc: Document,
  tag: string,
  attrs: Readonly<Record<string, string>>,
): SVGElement {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, value);
  }
  return node;
}

function buildBootRobotSvg(
  doc: Document,
  sceneId: BootDuckSceneId,
): {
  readonly svg: SVGElement;
  readonly bodyGroup: SVGElement;
  readonly visorGroup: SVGElement;
  readonly visorScreenLayer: SVGElement;
  readonly visorRimLayer: SVGElement;
  readonly eyesGroup: SVGElement;
  readonly rightEye: SVGElement;
} {
  const isSurprise = sceneId === "surprise";
  const accentGlowColor = isSurprise ? "#ff6ea8" : "#4b92ff";

  const svg = createSvgElement(doc, "svg", {
    viewBox: "0 0 100 100",
    width: "100%",
    height: "100%",
    "aria-hidden": "true",
    "data-weft-boot-robot": "",
    "data-weft-boot-style": "dot-matrix",
  });
  svg.style.overflow = "visible";

  const defs = createSvgElement(doc, "defs", {});
  const clipTile = createSvgElement(doc, "clipPath", { id: "wb-ct" });
  clipTile.append(createSvgElement(doc, "path", { d: SQ_PATH }));
  const clipVisor = createSvgElement(doc, "clipPath", { id: "wb-cv" });
  clipVisor.append(createSvgElement(doc, "path", { d: VISOR_INNER }));

  // Hollow mask for the white ceramic chassis + metallic bezel so when the visor glass dissolves,
  // the real Evie workspace shines directly through the robot's open visor frame!
  const bezelFrameMask = createSvgElement(doc, "mask", { id: "wb-frame-cutout" });
  bezelFrameMask.append(
    createSvgElement(doc, "rect", { x: "0", y: "0", width: "100", height: "100", fill: "#ffffff" }),
    createSvgElement(doc, "path", { d: VISOR_INNER, fill: "#000000" }),
  );

  const glowFilter = createSvgElement(doc, "filter", {
    id: "wb-glow",
    x: "-50%",
    y: "-50%",
    width: "200%",
    height: "200%",
  });
  glowFilter.append(
    createSvgElement(doc, "feGaussianBlur", {
      in: "SourceAlpha",
      stdDeviation: "2.6",
      result: "gb",
    }),
    createSvgElement(doc, "feFlood", {
      "flood-color": accentGlowColor,
      "flood-opacity": "0.86",
      result: "gc",
    }),
    createSvgElement(doc, "feComposite", {
      in: "gc",
      in2: "gb",
      operator: "in",
      result: "glow",
    }),
  );
  const merge = createSvgElement(doc, "feMerge", {});
  merge.append(
    createSvgElement(doc, "feMergeNode", { in: "glow" }),
    createSvgElement(doc, "feMergeNode", { in: "SourceGraphic" }),
  );
  glowFilter.append(merge);

  const dotGridPattern = createSvgElement(doc, "pattern", {
    id: "wb-dots",
    width: "3.2",
    height: "3.2",
    patternUnits: "userSpaceOnUse",
  });
  dotGridPattern.append(
    createSvgElement(doc, "circle", {
      cx: "1.6",
      cy: "1.6",
      r: "0.82",
      fill: "#5e82bd",
      "fill-opacity": "0.22",
    }),
  );

  const dotMaskPattern = createSvgElement(doc, "pattern", {
    id: "wb-dotmask-pat",
    width: "3.2",
    height: "3.2",
    patternUnits: "userSpaceOnUse",
  });
  dotMaskPattern.append(
    createSvgElement(doc, "circle", {
      cx: "1.6",
      cy: "1.6",
      r: "1.06",
      fill: "#ffffff",
    }),
  );

  const dotMask = createSvgElement(doc, "mask", { id: "wb-dotmask" });
  dotMask.append(
    createSvgElement(doc, "rect", { x: "0", y: "0", width: "100", height: "100", fill: "#000000" }),
    createSvgElement(doc, "rect", {
      x: "10",
      y: "14",
      width: "80",
      height: "72",
      fill: "url(#wb-dotmask-pat)",
    }),
  );

  const addGrad = (
    id: string,
    coords: Readonly<Record<string, string>>,
    stops: ReadonlyArray<readonly [string, string, string?]>,
  ) => {
    const g = createSvgElement(doc, "linearGradient", { id, ...coords });
    for (const [offset, color, opacity] of stops) {
      const attrs: Record<string, string> = { offset, "stop-color": color };
      if (opacity !== undefined) attrs["stop-opacity"] = opacity;
      g.append(createSvgElement(doc, "stop", attrs));
    }
    defs.append(g);
  };

  const addRadialGrad = (
    id: string,
    coords: Readonly<Record<string, string>>,
    stops: ReadonlyArray<readonly [string, string, string?]>,
  ) => {
    const g = createSvgElement(doc, "radialGradient", { id, ...coords });
    for (const [offset, color, opacity] of stops) {
      const attrs: Record<string, string> = { offset, "stop-color": color };
      if (opacity !== undefined) attrs["stop-opacity"] = opacity;
      g.append(createSvgElement(doc, "stop", attrs));
    }
    defs.append(g);
  };

  addGrad("wb-tile", { x1: "0%", y1: "0%", x2: "0%", y2: "100%" }, [
    ["0%", "#ffffff"],
    ["60%", "#f7f7f5"],
    ["100%", "#ecebe6"],
  ]);
  addRadialGrad("wb-sheen", { cx: "50%", cy: "6%", r: "62%" }, [
    ["0%", "#ffffff", "0.95"],
    ["100%", "#ffffff", "0"],
  ]);
  addGrad("wb-bezel", { x1: "25%", y1: "0%", x2: "75%", y2: "100%" }, [
    ["0%", "#617599"],
    ["18%", "#2c374d"],
    ["54%", "#141a27"],
    ["86%", "#263146"],
    ["100%", "#4e6080"],
  ]);
  addRadialGrad("wb-visor", { cx: "50%", cy: "48%", r: "64%" }, [
    ["0%", "#172338"],
    ["58%", "#0d1423"],
    ["100%", "#060911"],
  ]);
  addRadialGrad("wb-amb", { cx: "50%", cy: "52%", r: "48%" }, [
    ["0%", accentGlowColor, "0.32"],
    ["100%", "#060911", "0"],
  ]);
  addGrad(
    "wb-eye",
    { x1: "50%", y1: "0%", x2: "50%", y2: "100%" },
    isSurprise
      ? [
          ["0%", "#fff0f6"],
          ["45%", "#ff85b3"],
          ["100%", "#ff4d8d"],
        ]
      : [
          ["0%", "#eef8ff"],
          ["45%", "#9bd2ff"],
          ["100%", "#5ea4ff"],
        ],
  );
  addGrad("wb-rim", { x1: "0%", y1: "0%", x2: "0%", y2: "100%" }, [
    ["0%", "#ffffff", "0.96"],
    ["50%", "#0f172a", "0.06"],
    ["100%", "#0f172a", "0.18"],
  ]);
  defs.append(
    clipTile,
    clipVisor,
    bezelFrameMask,
    glowFilter,
    dotGridPattern,
    dotMaskPattern,
    dotMask,
  );
  svg.append(defs);

  const bodyGroup = createSvgElement(doc, "g", { "data-weft-boot-body": "" });
  bodyGroup.style.transformBox = "fill-box";
  bodyGroup.style.transformOrigin = "50% 56%";

  // Outer white ceramic chassis + metallic visor frame, masked hollow at VISOR_INNER so the
  // dark dot-matrix glass can dissolve independently to reveal the live world right through it.
  const frameGroup = createSvgElement(doc, "g", {
    mask: "url(#wb-frame-cutout)",
    "data-weft-boot-frame": "",
  });
  frameGroup.append(createSvgElement(doc, "path", { d: SQ_PATH, fill: "url(#wb-tile)" }));

  const insideFrame = createSvgElement(doc, "g", { "clip-path": "url(#wb-ct)" });
  insideFrame.append(
    createSvgElement(doc, "rect", {
      x: "4",
      y: "4",
      width: "92",
      height: "92",
      fill: "url(#wb-sheen)",
    }),
    createSvgElement(doc, "path", {
      d: VISOR_OUTER,
      fill: "#0a0f1d",
      "fill-opacity": "0.16",
      transform: "translate(0 1.2)",
    }),
    createSvgElement(doc, "path", { d: VISOR_OUTER, fill: "url(#wb-bezel)" }),
    createSvgElement(doc, "path", {
      d: SQ_PATH,
      fill: "none",
      stroke: "url(#wb-rim)",
      "stroke-width": "1.3",
    }),
  );
  frameGroup.append(insideFrame);

  // Inner dark dot-matrix visor glass & luminous LED eyes (shifts with 3-layer parallax in Act 1,
  // then flares and dissolves away in Act 2 as the camera dives right through the visor!).
  const visorGroup = createSvgElement(doc, "g", { "data-weft-boot-visor": "" });
  visorGroup.style.transformBox = "fill-box";
  visorGroup.style.transformOrigin = "50% 50%";

  const visorInside = createSvgElement(doc, "g", { "clip-path": "url(#wb-cv)" });

  const visorScreenLayer = createSvgElement(doc, "g", { "data-weft-boot-screen": "" });
  visorScreenLayer.style.transformBox = "fill-box";
  visorScreenLayer.style.transformOrigin = "50% 50%";
  visorScreenLayer.append(
    createSvgElement(doc, "path", { d: VISOR_INNER, fill: "url(#wb-visor)" }),
    createSvgElement(doc, "rect", {
      x: "12",
      y: "16",
      width: "76",
      height: "68",
      fill: "url(#wb-amb)",
    }),
    createSvgElement(doc, "rect", {
      x: "12",
      y: "16",
      width: "76",
      height: "68",
      fill: "url(#wb-dots)",
    }),
  );

  const eyesGroup = createSvgElement(doc, "g", {
    "data-weft-boot-eyes": "",
    filter: "url(#wb-glow)",
    mask: "url(#wb-dotmask)",
  });
  eyesGroup.style.transformBox = "fill-box";
  eyesGroup.style.transformOrigin = "50% 50%";

  const leftEye = createSvgElement(doc, "rect", {
    x: "32.6",
    y: "37.9",
    width: "12.8",
    height: "25.2",
    rx: "6.4",
    fill: "url(#wb-eye)",
  });
  leftEye.style.transformBox = "fill-box";
  leftEye.style.transformOrigin = "50% 50%";

  const rightEye = createSvgElement(doc, "rect", {
    x: "54.6",
    y: "37.9",
    width: "12.8",
    height: "25.2",
    rx: "6.4",
    fill: "url(#wb-eye)",
  });
  rightEye.style.transformBox = "fill-box";
  rightEye.style.transformOrigin = "50% 50%";

  eyesGroup.append(leftEye, rightEye);

  const visorRimLayer = createSvgElement(doc, "g", { "data-weft-boot-visor-rim": "" });
  visorRimLayer.append(
    createSvgElement(doc, "path", {
      d: VISOR_INNER,
      fill: "none",
      stroke: "#000000",
      "stroke-opacity": "0.58",
      "stroke-width": "1.2",
      transform: "translate(0 0.5)",
    }),
    createSvgElement(doc, "path", {
      d: VISOR_INNER,
      fill: "none",
      stroke: "#8fb3e8",
      "stroke-opacity": "0.22",
      "stroke-width": "0.7",
    }),
  );

  visorInside.append(visorScreenLayer, eyesGroup, visorRimLayer);
  visorGroup.append(visorInside);
  bodyGroup.append(visorGroup, frameGroup);
  svg.append(bodyGroup);

  return { svg, bodyGroup, visorGroup, visorScreenLayer, visorRimLayer, eyesGroup, rightEye };
}

/**
 * Full-viewport SVG backdrop curtain with a portal cutout locked pixel-for-pixel to the robot's
 * inner dark visor (`VISOR_INNER`: 71.6% x 68.8% of the mark). Scaling the hole and the hollow
 * robot frame together flies the user straight through the robot's visor into Evie's workspace.
 */
function buildPortalCurtainSvg(
  doc: Document,
  geometry: {
    readonly width: number;
    readonly height: number;
    readonly cx: number;
    readonly cy: number;
    readonly size: number;
    readonly fill: string;
  },
): {
  readonly svg: SVGElement;
  readonly hole: SVGElement;
  readonly holeWidth: number;
  readonly holeHeight: number;
} {
  const vw = Math.max(1, Math.round(geometry.width));
  const vh = Math.max(1, Math.round(geometry.height));
  const holeWidth = Math.max(20, geometry.size * 0.716);
  const holeHeight = Math.max(20, geometry.size * 0.688);

  const svg = createSvgElement(doc, "svg", {
    viewBox: `0 0 ${vw} ${vh}`,
    preserveAspectRatio: "none",
    "aria-hidden": "true",
    "data-weft-boot-curtain": "",
  });
  svg.style.opacity = "0";

  const defs = createSvgElement(doc, "defs", {});
  const mask = createSvgElement(doc, "mask", { id: "wb-portal-mask" });
  mask.append(
    createSvgElement(doc, "rect", {
      x: "0",
      y: "0",
      width: String(vw),
      height: String(vh),
      fill: "#ffffff",
    }),
  );
  const hole = createSvgElement(doc, "path", {
    d: VISOR_INNER,
    fill: "#000000",
    "data-weft-boot-hole": "",
  });
  hole.style.transformBox = "fill-box";
  hole.style.transformOrigin = "50% 50%";
  hole.style.transform = "scale(0)";

  // Match the robot's exact VISOR_INNER squircle, trapped 1.2% inside the opaque dark metallic
  // bezel so no sub-pixel seam ever appears between the opening visor and the backdrop curtain.
  const visorScale = (geometry.size / 100) * 1.012;
  const holePosition = createSvgElement(doc, "g", {
    transform: `translate(${geometry.cx.toFixed(2)} ${geometry.cy.toFixed(2)}) scale(${visorScale.toFixed(5)}) translate(-50 -50)`,
  });
  holePosition.append(hole);

  mask.append(holePosition);
  defs.append(mask);
  svg.append(
    defs,
    createSvgElement(doc, "rect", {
      x: "0",
      y: "0",
      width: String(vw),
      height: String(vh),
      fill: geometry.fill,
      mask: "url(#wb-portal-mask)",
    }),
  );

  return { svg, hole, holeWidth, holeHeight };
}

function opaqueBackground(view: Window, elements: ReadonlyArray<Element | null>) {
  for (const element of elements) {
    if (element === null) continue;
    const color = view.getComputedStyle(element).backgroundColor;
    if (color && color !== "transparent" && !/[,/]\s*0(?:\.0+)?\)$/.test(color)) return color;
  }
  // oxlint-disable-next-line t3code/no-untranslated-copy -- CSS system color keyword, not copy.
  return "Canvas";
}

function resolveBootSceneId(
  doc: Document,
  options?: { readonly now?: Date; readonly roll?: number },
): BootDuckSceneId {
  if (options?.now === undefined && options?.roll === undefined) {
    const preselected = doc.documentElement.dataset.weftBootScene;
    if (isBootDuckSceneId(preselected)) return preselected;
  }
  return pickBootDuckScene(options?.now, options?.roll);
}

function isIgnorableModifierKey(event: KeyboardEvent): boolean {
  return (
    event.key === "Shift" || event.key === "Control" || event.key === "Alt" || event.key === "Meta"
  );
}

export function startWeftBootScene(
  doc: Document = document,
  options?: { readonly now?: Date; readonly roll?: number },
) {
  const shell = doc.getElementById("boot-shell");
  const root = doc.getElementById("root");
  const logo = doc.getElementById("boot-shell-logo");
  const view = doc.defaultView;
  if (shell === null || root === null || view === null) return () => {};
  if (view.__evieDesktopLaunchStageDone === true) return () => {};
  if (shell.querySelector("#boot-error") !== null) return () => {};
  if (doc.querySelector("[data-weft-boot]") !== null) return () => {};

  const sceneId = resolveBootSceneId(doc, options);
  const scene = BOOT_DUCK_MEDIA[sceneId];
  doc.documentElement.dataset.weftBootScene = sceneId;
  recordActiveBootScene(sceneId);

  const reducedMotion = view.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const bgColor = opaqueBackground(view, [shell, root, doc.body, doc.documentElement]);

  const overlay = doc.createElement("div");
  overlay.dataset.weftBoot = "";
  overlay.dataset.weftBootScene = sceneId;
  overlay.setAttribute("aria-hidden", "true");
  // #boot-shell inherits a transparent background when no theme is selected; take the first real color.
  overlay.style.backgroundColor = bgColor;
  overlay.style.color = view.getComputedStyle(doc.documentElement).color || "currentColor";

  const mark = doc.createElement("div");
  mark.dataset.weftBootMark = "";
  const logoBox = logo?.getBoundingClientRect();
  const laidOut = logoBox !== undefined && logoBox.width > 0;
  const box = laidOut ? logoBox : shell.getBoundingClientRect();
  const size = laidOut ? logoBox.width : MARK_SIZE;
  const centerX = box.left + box.width / 2;
  const centerY = box.top + box.height / 2;
  const dx = centerX - view.innerWidth / 2;
  const dy = centerY - view.innerHeight / 2;
  mark.style.width = `${size}px`;
  mark.style.height = `${size}px`;
  mark.style.left = `calc(50% + ${dx - size / 2}px)`;
  mark.style.top = `calc(50% + ${dy - size / 2}px)`;

  const portalCurtain = buildPortalCurtainSvg(doc, {
    width: view.innerWidth || 1280,
    height: view.innerHeight || 800,
    cx: centerX || (view.innerWidth || 1280) / 2,
    cy: centerY || (view.innerHeight || 800) / 2,
    size,
    fill: bgColor,
  });

  const ring = doc.createElement("div");
  ring.dataset.weftBootRing = "";
  ring.setAttribute("aria-hidden", "true");

  const { svg, bodyGroup, visorGroup, visorScreenLayer, eyesGroup, rightEye } = buildBootRobotSvg(
    doc,
    sceneId,
  );
  mark.append(ring, svg);
  overlay.append(portalCurtain.svg, mark);
  doc.body.append(overlay);

  let done = false;
  let leaving = false;
  let appReady = false;
  let wakeStarted = false;
  let wakeFinished = reducedMotion;
  let readyFallback = 0;
  let wakeSafetyTimer = 0;
  let frame = 0;
  const animations: Animation[] = [];

  const cleanupListeners = () => {
    observer.disconnect();
    view.clearTimeout(readyFallback);
    view.clearTimeout(wakeSafetyTimer);
    view.cancelAnimationFrame(frame);
    doc.removeEventListener("visibilitychange", onVisible);
    view.removeEventListener("pointerdown", onSkipPointer, true);
    view.removeEventListener("keydown", onSkipKey, true);
  };

  const finish = () => {
    if (done) return;
    done = true;
    cleanupListeners();
    for (const animation of animations) animation.cancel();
    overlay.remove();
  };

  const playAnim = (element: Element, keyframes: Keyframe[], opts: KeyframeAnimationOptions) => {
    const animation = element.animate(keyframes, { fill: "both", ...opts });
    animations.push(animation);
    return animation;
  };

  const exit = (revealMs: number) => {
    if (done || leaving) return;
    leaving = true;
    markBootSceneSettled(sceneId);
    cleanupListeners();
    for (const animation of animations) animation.cancel();
    animations.length = 0;
    try {
      // Animations, not CSS transitions: a theme refresh adds .no-transitions, which zeroes those.
      if (reducedMotion) {
        playAnim(overlay, [{ opacity: 1 }, { opacity: 0 }], {
          duration: revealMs,
          easing: "ease-out",
        }).finished.then(finish, finish);
        return;
      }

      // Act 2: Visor Portal Dive — lock the SVG portal hole to the robot's exact inner visor so
      // the white ceramic bezel rushes past all 4 edges while the dark dot-matrix glass & glowing
      // LED eyes bloom and dissolve, flying the user directly through the visor into Evie's world.
      svg.style.filter = "none";
      portalCurtain.svg.style.opacity = "1";
      overlay.style.backgroundColor = "transparent";

      const vw = Math.max(1, view.innerWidth || 1280);
      const vh = Math.max(1, view.innerHeight || 800);
      const maxX = Math.max(centerX, vw - centerX);
      const maxY = Math.max(centerY, vh - centerY);
      const scaleX = (maxX * 2) / portalCurtain.holeWidth;
      const scaleY = (maxY * 2) / portalCurtain.holeHeight;
      const portalScale = Math.max(6.5, Math.min(15, Math.hypot(scaleX, scaleY) * 1.18));
      const scaleFrames = buildExponentialScaleKeyframes(portalScale);

      // 1. Expanding visor cutout hole + hollow ceramic robot chassis share the exact same
      //    exponential scale curve so the metallic bezel glides continuously off-screen.
      playAnim(portalCurtain.hole, scaleFrames, { duration: revealMs, easing: "linear" });

      playAnim(mark, scaleFrames, { duration: revealMs, easing: "linear" });

      playAnim(
        mark,
        [
          { opacity: 1 },
          { opacity: 1, offset: 0.68 },
          { opacity: 0, offset: 0.94 },
          { opacity: 0 },
        ],
        {
          duration: revealMs,
          easing: "linear",
        },
      );

      // 2. Dark dot-matrix visor screen turns translucent from center outward right as we dive in,
      //    letting the real Evie workspace shine directly through the dark glass.
      playAnim(
        visorScreenLayer,
        [
          { opacity: 1 },
          { opacity: 0.68, offset: 0.24 },
          { opacity: 0.14, offset: 0.56 },
          { opacity: 0, offset: 0.74 },
          { opacity: 0 },
        ],
        { duration: revealMs, easing: "linear" },
      );

      // 3. Glowing LED dot-matrix eyes flash awake with an extra depth-parallax surge past the lens.
      playAnim(
        eyesGroup,
        [
          { transform: "scale(1)", opacity: 1, easing: "ease-out" },
          { transform: "scale(1.18)", opacity: 1, offset: 0.24, easing: "ease-in" },
          { transform: "scale(1.52)", opacity: 0, offset: 0.56 },
          { transform: "scale(1.52)", opacity: 0 },
        ],
        { duration: revealMs, easing: "linear" },
      );

      // 4. Luminous cobalt-ice visor rim light kisses the expanding portal lip and dissipates.
      playAnim(
        ring,
        [
          { transform: "scale(0.96)", opacity: 0.8 },
          { transform: "scale(1.06)", opacity: 0.5, offset: 0.44 },
          { transform: "scale(1.15)", opacity: 0 },
        ],
        { duration: Math.round(revealMs * 0.8), easing: DIVE_EASE },
      );

      playAnim(overlay, [{ opacity: 1 }, { opacity: 1, offset: 0.84 }, { opacity: 0 }], {
        duration: revealMs,
        easing: DIVE_EASE,
      }).finished.then(finish, finish);
    } catch {
      finish();
    }
  };

  const maybeExit = (skip = false) => {
    if (done || leaving || !appReady || doc.visibilityState !== "visible") return;
    if (reducedMotion) {
      frame = view.requestAnimationFrame(() => {
        frame = view.requestAnimationFrame(() => exit(REDUCED_MS));
      });
      return;
    }
    if (skip) {
      exit(SKIP_DIVE_MS);
      return;
    }
    if (wakeFinished) {
      frame = view.requestAnimationFrame(() => exit(PORTAL_DIVE_MS));
    }
  };

  const onWakeDone = () => {
    if (done || wakeFinished) return;
    wakeFinished = true;
    view.clearTimeout(wakeSafetyTimer);
    maybeExit(false);
  };

  const startWakeIfVisible = () => {
    if (done || leaving || reducedMotion || wakeStarted) return;
    if (doc.visibilityState !== "visible") return;
    wakeStarted = true;
    const duration = scene.durationMs;
    wakeSafetyTimer = view.setTimeout(onWakeDone, duration + WAKE_SAFETY_PADDING_MS);
    try {
      // Act 1: poised float-in -> curious head-tilt -> upright anticipation -> wide-open awake spark.
      const bodyAnim = playAnim(
        bodyGroup,
        [
          { transform: "translateY(6px) rotate(0deg) scale(0.92, 0.90)", easing: WAKE_EASE },
          {
            transform: "translateY(-1px) rotate(0deg) scale(1.01, 1.02)",
            offset: 0.21,
            easing: "ease-in-out",
          },
          {
            transform: "translateY(-3px) rotate(-6.5deg) scale(1.01, 1.01)",
            offset: 0.48,
            easing: "ease-in-out",
          },
          {
            transform: "translateY(0.5px) rotate(1.4deg) scale(0.99, 0.99)",
            offset: 0.76,
            easing: WAKE_EASE,
          },
          { transform: "translateY(0px) rotate(0deg) scale(1, 1)" },
        ],
        { duration, easing: "linear" },
      );

      playAnim(
        visorGroup,
        [
          { transform: "translate(0px, 0px)", easing: WAKE_EASE },
          { transform: "translate(0px, 0px)", offset: 0.21, easing: "ease-in-out" },
          { transform: "translate(-1.5px, -0.7px)", offset: 0.48, easing: "ease-in-out" },
          { transform: "translate(0.5px, 0.2px)", offset: 0.76, easing: WAKE_EASE },
          { transform: "translate(0px, 0px)" },
        ],
        { duration, easing: "linear" },
      );

      playAnim(
        eyesGroup,
        [
          {
            transform: "translate(0px, 0px) scale(0.84, 0.08)",
            opacity: 0.25,
            easing: WAKE_EASE,
          },
          {
            transform: "translate(0px, 0px) scale(1.02, 1.04)",
            opacity: 1,
            offset: 0.21,
            easing: "ease-in-out",
          },
          {
            transform: "translate(-2.6px, -1px) scale(1, 1)",
            opacity: 1,
            offset: 0.38,
            easing: "ease-in-out",
          },
          {
            transform: "translate(-2.6px, -1px) scale(1.03, 0.09)",
            opacity: 0.95,
            offset: 0.45,
            easing: "ease-in-out",
          },
          {
            transform: "translate(-2.4px, -0.9px) scale(1, 1.02)",
            opacity: 1,
            offset: 0.54,
            easing: "ease-in-out",
          },
          {
            transform: "translate(0px, 0px) scale(1.02, 0.07)",
            opacity: 0.92,
            offset: 0.75,
            easing: WAKE_EASE,
          },
          {
            transform: "translate(0px, 0px) scale(1.07, 1.12)",
            opacity: 1,
            offset: 0.9,
            easing: WAKE_EASE,
          },
          { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
        ],
        { duration, easing: "linear" },
      );

      if (sceneId === "lunch") {
        playAnim(
          rightEye,
          [
            { transform: "scaleY(1)" },
            { transform: "scaleY(1)", offset: 0.34, easing: "ease-in-out" },
            { transform: "scaleY(0.14)", offset: 0.48, easing: "ease-in-out" },
            { transform: "scaleY(1)", offset: 0.62 },
            { transform: "scaleY(1)" },
          ],
          { duration, easing: "linear" },
        );
      }

      bodyAnim.finished.then(onWakeDone, onWakeDone);
    } catch {
      onWakeDone();
    }
  };

  const onVisible = () => {
    if (done || doc.visibilityState !== "visible") return;
    startWakeIfVisible();
    maybeExit(false);
  };

  const onSkipPointer = () => {
    if (appReady) maybeExit(true);
  };

  const onSkipKey = (event: KeyboardEvent) => {
    if (!appReady || isIgnorableModifierKey(event)) return;
    maybeExit(true);
  };

  const markAppReady = () => {
    if (done || appReady) return;
    appReady = true;
    observer.disconnect();
    view.clearTimeout(readyFallback);
    maybeExit(false);
  };

  const check = () => {
    if (done || leaving) return;
    // A startup failure renders into the shell; never cover the error page.
    if (doc.getElementById("boot-error") !== null) return finish();
    if (shell.isConnected) return;
    if (readyFallback === 0) {
      readyFallback = view.setTimeout(markAppReady, MAX_WAIT_AFTER_MOUNT_MS);
    }
    if (Array.from(root.querySelectorAll(READY)).some(isShown)) markAppReady();
  };

  doc.addEventListener("visibilitychange", onVisible);
  view.addEventListener("pointerdown", onSkipPointer, true);
  view.addEventListener("keydown", onSkipKey, true);

  const observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true });
  startWakeIfVisible();
  check();

  return finish;
}
