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
const FADE_MS = 220;
const SKIP_FADE_MS = 140;
const REDUCED_MS = 150;
const WAKE_SAFETY_PADDING_MS = 320;
const REVEAL_EASE = "cubic-bezier(.24,.76,.24,1)";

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
  "M35,23.5 L65,23.5 C80,23.5 87.5,31 87.5,50 C87.5,69 80,76.5 65,76.5 L35,76.5 C20,76.5 12.5,69 12.5,50 C12.5,31 20,23.5 35,23.5 Z";
const VISOR_INNER =
  "M35.5,25.6 L64.5,25.6 C78.5,25.6 85.4,32.5 85.4,50 C85.4,67.5 78.5,74.4 64.5,74.4 L35.5,74.4 C21.5,74.4 14.6,67.5 14.6,50 C14.6,32.5 21.5,25.6 35.5,25.6 Z";
const LEFT_EYE =
  "M 28.8 52.4 C 29 45.8 33 42.6 38.2 42.8 C 43 43 45.8 46 45.8 51.8 C 45.8 54.6 44.2 55.8 42.2 55.3 C 39.4 54.6 35.6 54.6 32.4 55.6 C 30.2 56.2 28.6 54.8 28.8 52.4 Z";
const RIGHT_EYE =
  "M 71.2 52.4 C 71 45.8 67 42.6 61.8 42.8 C 57 43 54.2 46 54.2 51.8 C 54.2 54.6 55.8 55.8 57.8 55.3 C 60.6 54.6 64.4 54.6 67.6 55.6 C 69.8 56.2 71.4 54.8 71.2 52.4 Z";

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
  readonly eyesGroup: SVGElement;
} {
  const svg = createSvgElement(doc, "svg", {
    viewBox: "0 0 100 100",
    width: "100%",
    height: "100%",
    "aria-hidden": "true",
    "data-weft-boot-robot": "",
  });

  const defs = createSvgElement(doc, "defs", {});
  const clipTile = createSvgElement(doc, "clipPath", { id: "wb-ct" });
  clipTile.append(createSvgElement(doc, "path", { d: SQ_PATH }));
  const clipVisor = createSvgElement(doc, "clipPath", { id: "wb-cv" });
  clipVisor.append(createSvgElement(doc, "path", { d: VISOR_INNER }));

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

  addGrad("wb-tile", { x1: "0%", y1: "0%", x2: "0%", y2: "100%" }, [
    ["0%", "#fcfcfa"],
    ["56%", "#f2f1ed"],
    ["100%", "#e3e2dc"],
  ]);
  addGrad("wb-bezel", { x1: "0%", y1: "0%", x2: "0%", y2: "100%" }, [
    ["0%", "#b9b8b0"],
    ["45%", "#d4d3cc"],
    ["100%", "#ffffff"],
  ]);
  addGrad("wb-visor", { x1: "20%", y1: "0%", x2: "80%", y2: "100%" }, [
    ["0%", "#1a2030"],
    ["45%", "#0b0e17"],
    ["100%", "#05070c"],
  ]);
  addGrad(
    "wb-eye",
    { x1: "50%", y1: "0%", x2: "50%", y2: "100%" },
    sceneId === "surprise"
      ? [
          ["0%", "#fff0f6"],
          ["45%", "#ff85b3"],
          ["100%", "#ff4d8d"],
        ]
      : [
          ["0%", "#f2ffff"],
          ["38%", "#7ceaff"],
          ["100%", "#1eaaff"],
        ],
  );
  addGrad("wb-dome", { x1: "35%", y1: "0%", x2: "65%", y2: "100%" }, [
    ["0%", "#ffffff", "0.22"],
    ["55%", "#b8dcff", "0.05"],
    ["100%", "#ffffff", "0"],
  ]);
  defs.append(clipTile, clipVisor);
  svg.append(defs);

  const bodyGroup = createSvgElement(doc, "g", { "data-weft-boot-body": "" });
  bodyGroup.style.transformBox = "fill-box";
  bodyGroup.style.transformOrigin = "50% 56%";

  bodyGroup.append(
    createSvgElement(doc, "path", {
      d: SQ_PATH,
      fill: "url(#wb-tile)",
      stroke: "#0f172a",
      "stroke-opacity": "0.12",
      "stroke-width": "1.2",
    }),
  );

  const inside = createSvgElement(doc, "g", { "clip-path": "url(#wb-ct)" });
  inside.append(createSvgElement(doc, "path", { d: VISOR_OUTER, fill: "url(#wb-bezel)" }));
  inside.append(createSvgElement(doc, "path", { d: VISOR_INNER, fill: "url(#wb-visor)" }));

  const visorInside = createSvgElement(doc, "g", { "clip-path": "url(#wb-cv)" });
  const eyesGroup = createSvgElement(doc, "g", { "data-weft-boot-eyes": "" });
  eyesGroup.style.transformBox = "fill-box";
  eyesGroup.style.transformOrigin = "50% 50%";

  eyesGroup.append(
    createSvgElement(doc, "path", {
      d: LEFT_EYE,
      fill: "url(#wb-eye)",
      transform: "rotate(-6 37.5 49.5)",
    }),
    createSvgElement(doc, "path", {
      d: RIGHT_EYE,
      fill: "url(#wb-eye)",
      transform: "rotate(6 62.5 49.5)",
    }),
  );

  visorInside.append(
    eyesGroup,
    createSvgElement(doc, "ellipse", {
      cx: "50",
      cy: "24",
      rx: "38",
      ry: "17",
      fill: "url(#wb-dome)",
    }),
  );

  inside.append(visorInside);
  bodyGroup.append(inside);
  svg.append(bodyGroup);

  return { svg, bodyGroup, eyesGroup };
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
  if (shell.querySelector("#boot-error") !== null) return () => {};
  if (doc.querySelector("[data-weft-boot]") !== null) return () => {};

  const sceneId = resolveBootSceneId(doc, options);
  const scene = BOOT_DUCK_MEDIA[sceneId];
  doc.documentElement.dataset.weftBootScene = sceneId;
  recordActiveBootScene(sceneId);

  const reducedMotion = view.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const overlay = doc.createElement("div");
  overlay.dataset.weftBoot = "";
  overlay.dataset.weftBootScene = sceneId;
  overlay.setAttribute("aria-hidden", "true");
  // #boot-shell inherits a transparent background when no theme is selected; take the first real color.
  overlay.style.backgroundColor = opaqueBackground(view, [
    shell,
    root,
    doc.body,
    doc.documentElement,
  ]);
  overlay.style.color = view.getComputedStyle(doc.documentElement).color || "currentColor";

  const mark = doc.createElement("div");
  mark.dataset.weftBootMark = "";
  const logoBox = logo?.getBoundingClientRect();
  const laidOut = logoBox !== undefined && logoBox.width > 0;
  const box = laidOut ? logoBox : shell.getBoundingClientRect();
  const size = laidOut ? logoBox.width : MARK_SIZE;
  const dx = box.left + box.width / 2 - view.innerWidth / 2;
  const dy = box.top + box.height / 2 - view.innerHeight / 2;
  mark.style.width = `${size}px`;
  mark.style.height = `${size}px`;
  mark.style.left = `calc(50% + ${dx - size / 2}px)`;
  mark.style.top = `calc(50% + ${dy - size / 2}px)`;

  const { svg, bodyGroup, eyesGroup } = buildBootRobotSvg(doc, sceneId);
  mark.append(svg);
  overlay.append(mark);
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

  const exit = (fadeMs: number) => {
    if (done || leaving) return;
    leaving = true;
    markBootSceneSettled(sceneId);
    cleanupListeners();
    try {
      // Animations, not CSS transitions: a theme refresh adds .no-transitions, which zeroes those.
      if (!reducedMotion) {
        playAnim(mark, [{ transform: "scale(1)" }, { transform: "scale(0.96)" }], {
          duration: fadeMs,
          easing: REVEAL_EASE,
        });
      }
      playAnim(overlay, [{ opacity: 1 }, { opacity: 0 }], {
        duration: fadeMs,
        easing: reducedMotion ? "ease-out" : REVEAL_EASE,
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
      exit(SKIP_FADE_MS);
      return;
    }
    if (wakeFinished) {
      frame = view.requestAnimationFrame(() => exit(FADE_MS));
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
    wakeSafetyTimer = view.setTimeout(onWakeDone, scene.durationMs + WAKE_SAFETY_PADDING_MS);
    try {
      const bodyAnim = playAnim(
        bodyGroup,
        [
          { transform: "translateY(5px) scale(0.94, 0.92)" },
          { transform: "translateY(-4px) scale(1.03, 1.04)", offset: 0.42 },
          { transform: "translateY(1px) rotate(-3deg) scale(1.01, 0.99)", offset: 0.7 },
          { transform: "translateY(0) rotate(0deg) scale(1, 1)" },
        ],
        { duration: scene.durationMs, easing: REVEAL_EASE },
      );
      playAnim(
        eyesGroup,
        [
          { transform: "scale(0.75, 0.08)", opacity: 0.2 },
          { transform: "scale(1.05, 0.16)", opacity: 1, offset: 0.25 },
          { transform: "scale(1.03, 1.1)", opacity: 1, offset: 0.52 },
          { transform: "scale(1.02, 0.14)", opacity: 1, offset: 0.74 },
          { transform: "scale(1, 1)", opacity: 1 },
        ],
        { duration: scene.durationMs, easing: REVEAL_EASE },
      );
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
