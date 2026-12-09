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
const FADE_MS = 240;
const SKIP_FADE_MS = 160;
const REDUCED_MS = 160;
const VIDEO_SAFETY_PADDING_MS = 700;
const REVEAL_EASE = "cubic-bezier(.24,.76,.24,1)";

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

  // Frame-0 transparent poster matches #boot-shell-logo pixel-for-pixel so there is zero swap flash.
  const poster = doc.createElement("img");
  poster.dataset.weftBootPoster = "";
  poster.alt = "";
  poster.decoding = "sync";
  poster.src = scene.firstFrameUrl;
  mark.append(poster);

  let video: HTMLVideoElement | null = null;
  if (!reducedMotion) {
    video = doc.createElement("video");
    video.dataset.weftBootVideo = "";
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.loop = false;
    video.preload = "auto";
    video.poster = scene.firstFrameUrl;
    video.src = scene.videoUrl;
    mark.append(video);
  }

  overlay.append(mark);
  doc.body.append(overlay);

  let done = false;
  let leaving = false;
  let appReady = false;
  let videoStarted = false;
  let videoFinished = reducedMotion;
  let readyFallback = 0;
  let videoSafetyTimer = 0;
  let frame = 0;
  const animations: Animation[] = [];

  const cleanupListeners = () => {
    observer.disconnect();
    view.clearTimeout(readyFallback);
    view.clearTimeout(videoSafetyTimer);
    view.cancelAnimationFrame(frame);
    doc.removeEventListener("visibilitychange", onVisible);
    view.removeEventListener("pointerdown", onSkipPointer, true);
    view.removeEventListener("keydown", onSkipKey, true);
    if (video !== null) {
      video.removeEventListener("playing", onVideoPlaying);
      video.removeEventListener("ended", onVideoDone);
      video.removeEventListener("error", onVideoDone);
    }
  };

  const finish = () => {
    if (done) return;
    done = true;
    cleanupListeners();
    if (video !== null) {
      try {
        video.pause();
      } catch {}
    }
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
    if (videoFinished) {
      frame = view.requestAnimationFrame(() => exit(FADE_MS));
    }
  };

  const onVideoPlaying = () => {
    if (video !== null) video.dataset.weftBootPlaying = "true";
  };

  const onVideoDone = () => {
    if (done || videoFinished) return;
    videoFinished = true;
    view.clearTimeout(videoSafetyTimer);
    maybeExit(false);
  };

  const startVideoIfVisible = () => {
    if (done || leaving || reducedMotion || video === null || videoStarted) return;
    if (doc.visibilityState !== "visible") return;
    videoStarted = true;
    videoSafetyTimer = view.setTimeout(onVideoDone, scene.durationMs + VIDEO_SAFETY_PADDING_MS);
    try {
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(onVideoDone);
      }
    } catch {
      onVideoDone();
    }
  };

  const onVisible = () => {
    if (done || doc.visibilityState !== "visible") return;
    startVideoIfVisible();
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

  if (video !== null) {
    video.addEventListener("playing", onVideoPlaying);
    video.addEventListener("ended", onVideoDone);
    video.addEventListener("error", onVideoDone);
  }
  doc.addEventListener("visibilitychange", onVisible);
  view.addEventListener("pointerdown", onSkipPointer, true);
  view.addEventListener("keydown", onSkipKey, true);

  const observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true });
  startVideoIfVisible();
  check();

  return finish;
}
