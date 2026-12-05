import duckAfternoonUrl from "./boot-ducks/duck-afternoon.webp";
import duckLunchUrl from "./boot-ducks/duck-lunch.webp";
import duckMorningUrl from "./boot-ducks/duck-morning.webp";
import duckNightUrl from "./boot-ducks/duck-night.webp";
import duckSurpriseUrl from "./boot-ducks/duck-surprise.webp";
import duckWorkUrl from "./boot-ducks/duck-work.webp";

export type BootDuckSceneId = "morning" | "work" | "lunch" | "afternoon" | "night" | "surprise";

interface BootDuckSceneSpec {
  readonly id: BootDuckSceneId;
  readonly assetUrl: string;
  readonly keyframes: Keyframe[];
  readonly fxMarkup?: string;
  readonly fxKeyframes?: Keyframe[];
}

// The body-level cover survives React replacing the shell without transforming the app beneath it.
const MARK_SIZE = 124;
const MOTION_DELAY_MS = 60;
const MOTION_DURATION_MS = 960;
const FADE_DELAY_MS = 1040;
const FADE_MS = 240;
const REDUCED_MS = 160;
const REVEAL_EASE = "cubic-bezier(.24,.76,.24,1)";
const WEEKDAY_SURPRISE_CHANCE = 0.12;
const WEEKEND_SURPRISE_CHANCE = 0.22;

// Grounded, character-faithful micro-choreography anchored at the duck's feet (no cartoon bouncing).
const SCENES: Readonly<Record<BootDuckSceneId, BootDuckSceneSpec>> = {
  morning: {
    id: "morning",
    assetUrl: duckMorningUrl,
    keyframes: [
      {
        transform: "translate(0px, 0px) scale(1, 1) rotate(0deg)",
        offset: 0,
        easing: "ease-in-out",
      },
      {
        transform: "translate(0px, -3px) scale(0.975, 1.04) rotate(-2.2deg)",
        offset: 0.42,
        easing: "ease-in-out",
      },
      {
        transform: "translate(0px, 1px) scale(1.015, 0.99) rotate(1.4deg)",
        offset: 0.78,
        easing: "ease-out",
      },
      { transform: "translate(0px, 0px) scale(1, 1) rotate(0deg)", offset: 1 },
    ],
    fxMarkup: `<g data-evie-part="fx" opacity="0">
      <path d="M236 226 C230 212, 242 200, 236 186" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
      <path d="M254 230 C248 216, 260 204, 254 190" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity="0.72"/>
    </g>`,
    fxKeyframes: [
      { opacity: 0, transform: "translate(0px, 12px)", offset: 0, easing: "ease-out" },
      { opacity: 0.65, transform: "translate(2px, -4px)", offset: 0.5, easing: "ease-in-out" },
      { opacity: 0, transform: "translate(4px, -18px)", offset: 1 },
    ],
  },
  work: {
    id: "work",
    assetUrl: duckWorkUrl,
    keyframes: [
      {
        transform: "translate(0px, 0px) scale(1, 1) rotate(0deg)",
        offset: 0,
        easing: "ease-in-out",
      },
      {
        transform: "translate(0px, 2px) scale(1.01, 0.99) rotate(-1.8deg)",
        offset: 0.36,
        easing: "ease-in-out",
      },
      {
        transform: "translate(0px, -2px) scale(0.995, 1.015) rotate(1.3deg)",
        offset: 0.72,
        easing: "ease-out",
      },
      { transform: "translate(0px, 0px) scale(1, 1) rotate(0deg)", offset: 1 },
    ],
  },
  lunch: {
    id: "lunch",
    assetUrl: duckLunchUrl,
    keyframes: [
      { transform: "translate(0px, 0px) rotate(0deg)", offset: 0, easing: "ease-in-out" },
      { transform: "translate(0px, -2px) rotate(-2.8deg)", offset: 0.38, easing: "ease-in-out" },
      { transform: "translate(0px, 0px) rotate(2deg)", offset: 0.74, easing: "ease-out" },
      { transform: "translate(0px, 0px) rotate(0deg)", offset: 1 },
    ],
    fxMarkup: `<g data-evie-part="fx" opacity="0">
      <path d="M214 236 C208 222, 220 210, 214 196" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
      <path d="M232 238 C226 224, 238 212, 232 198" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity="0.72"/>
    </g>`,
    fxKeyframes: [
      { opacity: 0, transform: "translate(0px, 10px)", offset: 0, easing: "ease-out" },
      { opacity: 0.62, transform: "translate(1px, -5px)", offset: 0.5, easing: "ease-in-out" },
      { opacity: 0, transform: "translate(3px, -18px)", offset: 1 },
    ],
  },
  afternoon: {
    id: "afternoon",
    assetUrl: duckAfternoonUrl,
    keyframes: [
      { transform: "translate(0px, 0px) rotate(-1.5deg)", offset: 0, easing: "ease-in-out" },
      { transform: "translate(0px, -2px) rotate(2.8deg)", offset: 0.48, easing: "ease-in-out" },
      { transform: "translate(0px, 0px) rotate(-1.2deg)", offset: 0.84, easing: "ease-out" },
      { transform: "translate(0px, 0px) rotate(0deg)", offset: 1 },
    ],
    fxMarkup: `<g data-evie-part="fx" opacity="0">
      <path d="M312 96 V58 L336 52 V86" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="305" cy="98" r="7.5" fill="currentColor"/>
      <circle cx="329" cy="88" r="7.5" fill="currentColor"/>
    </g>`,
    fxKeyframes: [
      {
        opacity: 0,
        transform: "translate(-4px, 14px) rotate(-8deg)",
        offset: 0,
        easing: "ease-out",
      },
      {
        opacity: 0.68,
        transform: "translate(4px, -4px) rotate(6deg)",
        offset: 0.5,
        easing: "ease-in-out",
      },
      { opacity: 0, transform: "translate(10px, -20px) rotate(-4deg)", offset: 1 },
    ],
  },
  night: {
    id: "night",
    assetUrl: duckNightUrl,
    // Dozes quietly at first, then gives a tiny adorable startled wake-up tilt.
    keyframes: [
      {
        transform: "translate(0px, 3px) scale(1.025, 0.965) rotate(-2.5deg)",
        offset: 0,
        easing: "ease-in-out",
      },
      {
        transform: "translate(0px, 4px) scale(1.03, 0.96) rotate(-3.2deg)",
        offset: 0.34,
        easing: "cubic-bezier(.22,1.15,.36,1)",
      },
      {
        transform: "translate(0px, -6px) scale(0.97, 1.035) rotate(2.8deg)",
        offset: 0.54,
        easing: "ease-out",
      },
      {
        transform: "translate(0px, 1px) scale(1.008, 0.992) rotate(-1deg)",
        offset: 0.78,
        easing: "ease-out",
      },
      { transform: "translate(0px, 0px) scale(1, 1) rotate(0deg)", offset: 1 },
    ],
    fxMarkup: `<g data-evie-part="fx" opacity="0" fill="currentColor" font-family="system-ui, -apple-system, sans-serif" font-weight="700">
      <text x="292" y="102" font-size="22">z</text>
      <text x="312" y="82" font-size="28">Z</text>
    </g>`,
    fxKeyframes: [
      { opacity: 0, transform: "translate(-4px, 10px) scale(0.86)", offset: 0, easing: "ease-out" },
      {
        opacity: 0.72,
        transform: "translate(4px, -4px) scale(1)",
        offset: 0.34,
        easing: "ease-out",
      },
      { opacity: 0, transform: "translate(12px, -22px) scale(1.08)", offset: 0.62 },
      { opacity: 0, transform: "translate(12px, -22px) scale(1.08)", offset: 1 },
    ],
  },
  surprise: {
    id: "surprise",
    assetUrl: duckSurpriseUrl,
    keyframes: [
      {
        transform: "translate(0px, 0px) scale(0.99) rotate(-1.5deg)",
        offset: 0,
        easing: "ease-out",
      },
      {
        transform: "translate(0px, -3px) scale(1.03) rotate(3.4deg)",
        offset: 0.46,
        easing: "ease-in-out",
      },
      {
        transform: "translate(0px, 0px) scale(1) rotate(0deg)",
        offset: 1,
      },
    ],
    fxMarkup: `<g data-evie-part="fx" opacity="0" fill="currentColor">
      <path d="M312 64 L317 78 L331 83 L317 88 L312 102 L307 88 L293 83 L307 78 Z"/>
    </g>`,
    fxKeyframes: [
      { opacity: 0, transform: "scale(0.5) rotate(-20deg)", offset: 0, easing: "ease-out" },
      {
        opacity: 0.75,
        transform: "scale(1.05) rotate(10deg)",
        offset: 0.45,
        easing: "ease-in-out",
      },
      { opacity: 0, transform: "scale(0.7) rotate(30deg)", offset: 1 },
    ],
  },
};

export function pickBootDuckScene(
  now: Date = new Date(),
  roll: number = Math.random(),
): BootDuckSceneId {
  const day = now.getDay();
  const isWeekend = day === 0 || day === 6;
  const surpriseThreshold = isWeekend ? WEEKEND_SURPRISE_CHANCE : WEEKDAY_SURPRISE_CHANCE;
  if (roll >= 0 && roll < surpriseThreshold) return "surprise";

  const hour = now.getHours();
  if (hour >= 5 && hour < 10) return "morning";
  if (hour >= 10 && hour < 12) return "work";
  if (hour >= 12 && hour < 14) return "lunch";
  if (hour >= 14 && hour < 19) return "afternoon";
  return "night";
}

function buildBootMarkSvg(scene: BootDuckSceneSpec): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 384" width="384" height="384"><g data-evie-part="duck"><image href="${scene.assetUrl}" x="0" y="0" width="384" height="384" preserveAspectRatio="xMidYMid meet"/></g>${scene.fxMarkup ?? ""}</svg>`;
}

// Some first screens render nothing while they decide (FirstRunGate waits up to 4s after settings
// hydrate); after this long the cover leaves anyway.
const MAX_WAIT_AFTER_MOUNT_MS = 5000;
const READY =
  "[data-app-sidebar], main, [role='main'], [role='alert'], button, input, textarea, a[href], h1, h2";
// Only content that is actually on screen counts (not inside a hidden or aria-hidden container).
const isShown = (element: Element) =>
  element.getClientRects().length > 0 && element.closest("[hidden], [aria-hidden='true']") === null;

function opaqueBackground(view: Window, elements: ReadonlyArray<Element | null>) {
  for (const element of elements) {
    if (element === null) continue;
    const color = view.getComputedStyle(element).backgroundColor;
    if (color && color !== "transparent" && !/[,/]\s*0(?:\.0+)?\)$/.test(color)) return color;
  }
  // oxlint-disable-next-line t3code/no-untranslated-copy -- CSS system color keyword, not copy.
  return "Canvas";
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

  const sceneId = pickBootDuckScene(options?.now, options?.roll);
  const scene = SCENES[sceneId];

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
  // Placed relative to the viewport center (where the shell centers the logo), so it stays on the
  // logo's spot if the window is resized while the app loads.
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
  mark.innerHTML = buildBootMarkSvg(scene);
  overlay.append(mark);
  doc.body.append(overlay);

  let done = false;
  let leaving = false;
  let fallback = 0;
  let frame = 0;
  const animations: Animation[] = [];

  const finish = () => {
    if (done) return;
    done = true;
    observer.disconnect();
    view.clearTimeout(fallback);
    view.cancelAnimationFrame(frame);
    doc.removeEventListener("visibilitychange", onVisible);
    for (const animation of animations) animation.cancel();
    overlay.remove();
  };

  const play = (element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
    const animation = element.animate(keyframes, { fill: "both", ...options });
    animations.push(animation);
    return animation;
  };

  const playPart = (part: string, frames: Keyframe[], options: KeyframeAnimationOptions) => {
    const element = mark.querySelector(`[data-evie-part="${part}"]`);
    if (element !== null) play(element, frames, { easing: REVEAL_EASE, ...options });
  };

  const exit = () => {
    if (done || leaving) return;
    leaving = true;
    observer.disconnect();
    view.clearTimeout(fallback);
    try {
      // Animations, not CSS transitions: a theme refresh adds .no-transitions, which zeroes those.
      if (view.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        play(overlay, [{ opacity: 1 }, { opacity: 0 }], {
          duration: REDUCED_MS,
          easing: "ease-out",
        }).finished.then(finish, finish);
        return;
      }
      playPart("duck", scene.keyframes, {
        duration: MOTION_DURATION_MS,
        delay: MOTION_DELAY_MS,
        easing: "linear",
      });
      if (scene.fxKeyframes) {
        playPart("fx", scene.fxKeyframes, {
          duration: MOTION_DURATION_MS,
          delay: MOTION_DELAY_MS,
          easing: "linear",
        });
      }
      play(overlay, [{ opacity: 1 }, { opacity: 0 }], {
        duration: FADE_MS,
        delay: FADE_DELAY_MS,
        easing: REVEAL_EASE,
      }).finished.then(finish, finish);
    } catch {
      finish();
    }
  };

  // Play only once the window is on screen and the app has painted, so the scene is actually seen.
  const onVisible = () => {
    if (done || doc.visibilityState !== "visible") return;
    doc.removeEventListener("visibilitychange", onVisible);
    frame = view.requestAnimationFrame(() => {
      frame = view.requestAnimationFrame(exit);
    });
  };
  const leaveWhenVisible = () => {
    observer.disconnect();
    view.clearTimeout(fallback);
    doc.addEventListener("visibilitychange", onVisible);
    onVisible();
  };
  const check = () => {
    if (done || leaving) return;
    // A startup failure renders into the shell; never cover the error page.
    if (doc.getElementById("boot-error") !== null) return finish();
    if (shell.isConnected) return;
    if (fallback === 0) fallback = view.setTimeout(leaveWhenVisible, MAX_WAIT_AFTER_MOUNT_MS);
    if (Array.from(root.querySelectorAll(READY)).some(isShown)) leaveWhenVisible();
  };
  const observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true });
  check();

  return finish;
}
