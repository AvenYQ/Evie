const FLIGHT_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const OPEN_MS = 340;
const CLOSE_MS = 240;
const SLIDE_MS = 320;
const SLIDE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const SLIDE_GAP_PX = 64;
/** If the next image takes longer than this to load, let the outgoing ghost finish sliding out. */
const LOAD_GRACE_MS = 250;

function viewOf(element: Element | null | undefined): Window {
  return element?.ownerDocument.defaultView ?? window;
}

function prefersReducedMotion(view: Window): boolean {
  return typeof view.matchMedia === "function"
    ? view.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/** Captures the clicked or focused thumbnail `<img>` to fly into/out of the expanded preview. */
export function captureThumbnailAt(
  target: EventTarget | null | undefined,
): HTMLImageElement | null {
  if (!(target instanceof Element)) return null;
  const view = viewOf(target);
  if (prefersReducedMotion(view)) return null;
  const host = target.closest('img, button, [role="button"]');
  return host instanceof HTMLImageElement ? host : (host?.querySelector("img") ?? null);
}

export function computeFlightKeyframe(
  image: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  thumbnail: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  radius: number,
  /** Thumbnail `object-position` anchor: 0 aligns top/left, 0.5 centers. */
  position: { readonly x: number; readonly y: number } = { x: 0.5, y: 0.5 },
) {
  const scale = Math.max(thumbnail.width / image.width, thumbnail.height / image.height);
  const cropX = image.width - thumbnail.width / scale;
  const cropY = image.height - thumbnail.height / scale;
  const left = cropX * position.x;
  const top = cropY * position.y;
  const x =
    thumbnail.x + thumbnail.width / 2 - (image.x + image.width / 2) - (left - cropX / 2) * scale;
  const y =
    thumbnail.y + thumbnail.height / 2 - (image.y + image.height / 2) - (top - cropY / 2) * scale;
  return {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    clipPath: `inset(${top}px ${cropX - left}px ${cropY - top}px ${left}px round ${radius / scale}px)`,
  };
}

function readCornerRadius(thumbnail: HTMLElement): number {
  const view = viewOf(thumbnail);
  let element: HTMLElement | null = thumbnail;
  for (let depth = 0; element && depth < 4; depth += 1, element = element.parentElement) {
    const radius = Number.parseFloat(view.getComputedStyle(element).borderTopLeftRadius);
    if (radius > 0) return radius;
  }
  return 0;
}

function resolveFlightKeyframe(image: HTMLElement, thumbnail: HTMLElement) {
  const view = viewOf(image);
  const from = image.getBoundingClientRect();
  const to = thumbnail.getBoundingClientRect();
  const offscreen = to.bottom <= 0 || to.top >= view.innerHeight;
  if (!thumbnail.isConnected || !from.width || !to.width || offscreen) return null;
  const inner = {
    x: to.x + thumbnail.clientLeft,
    y: to.y + thumbnail.clientTop,
    width: thumbnail.clientWidth || to.width,
    height: thumbnail.clientHeight || to.height,
  };
  const [x = 0.5, y = 0.5] = view
    .getComputedStyle(thumbnail)
    .objectPosition.split(" ")
    .map((part) => (part.endsWith("%") ? Number.parseFloat(part) / 100 : 0.5));
  return computeFlightKeyframe(from, inner, readCornerRadius(thumbnail), { x, y });
}

function readLightboxSurroundings(image: HTMLElement) {
  const viewport = image.closest('[data-slot="dialog-viewport"]');
  return {
    chrome: [...(viewport?.querySelectorAll("[data-media-chrome]") ?? [])],
    backdrop: viewport?.parentElement?.querySelector('[data-slot="dialog-backdrop"]') ?? null,
  };
}

// Negative inset preserves the expanded image's drop shadow after settling.
const SETTLED_KEYFRAME = { transform: "none", clipPath: "inset(-64px -64px round 8px)" };

function animateFlyIn(image: HTMLElement, thumbnail: HTMLElement): void {
  if (typeof image.animate !== "function") return;
  const start = resolveFlightKeyframe(image, thumbnail);
  if (!start) return;
  image.animate([start, SETTLED_KEYFRAME], { duration: OPEN_MS, easing: FLIGHT_EASE });
  for (const element of readLightboxSurroundings(image).chrome) {
    element.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 200,
      delay: 120,
      fill: "backwards",
    });
  }
}

function animateFlyOut(image: HTMLElement, thumbnail: HTMLElement): boolean {
  if (typeof image.animate !== "function") return false;
  const end = resolveFlightKeyframe(image, thumbnail);
  if (!end) return false;
  const timing = { duration: CLOSE_MS, easing: FLIGHT_EASE, fill: "forwards" } as const;
  image.animate([SETTLED_KEYFRAME, end], timing);
  const { chrome, backdrop } = readLightboxSurroundings(image);
  for (const element of chrome) element.animate([{ opacity: 0 }], { ...timing, duration: 80 });
  backdrop?.animate([{ opacity: 0 }], timing);
  backdrop?.setAttribute("data-image-leaving", "");
  return true;
}

/** Locates sibling thumbnails in the same gallery container so closing returns to the viewed slide. */
export function findSiblingThumbnails(thumbnail: HTMLElement, count: number): HTMLElement[] {
  let scope: HTMLElement | null = thumbnail;
  for (let depth = 0; scope && depth < 8; depth += 1, scope = scope.parentElement) {
    const images = [...scope.querySelectorAll("img")];
    if (images.length === count) return images;
    if (images.length > count) break;
  }
  return [];
}

const slideContainerOf = (image: HTMLElement) =>
  image.closest<HTMLElement>("[data-image-slide]") ?? image;

function spawnDepartingSlideGhost(image: HTMLElement): HTMLElement | null {
  const popup = image.closest<HTMLElement>(
    '[data-slot="media-dialog-popup"], [data-slot="dialog-popup"]',
  );
  if (!popup || !image.querySelector("img")?.complete) return null;
  const slide = slideContainerOf(image);
  const from = slide.getBoundingClientRect();
  const origin = popup.getBoundingClientRect();
  const ghost = slide.cloneNode(true) as HTMLElement;
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    position: "absolute",
    margin: "0",
    left: `${from.left - origin.left}px`,
    top: `${from.top - origin.top}px`,
    pointerEvents: "none",
  });
  popup.append(ghost);
  const frame = ghost.querySelector<HTMLElement>('[role="region"]');
  if (frame) {
    frame.style.overflow = "hidden";
    frame.scrollTo({ left: image.scrollLeft, top: image.scrollTop, behavior: "instant" });
  }
  return ghost;
}

export function createImageFlight(
  thumbnail: HTMLElement | null,
  startIndex: number,
  count: number,
) {
  const thumbnails = thumbnail ? findSiblingThumbnails(thumbnail, count) : [];
  const slideTiming = { duration: SLIDE_MS, easing: SLIDE_EASE } as const;
  let activeImage: HTMLElement | null = null;
  let currentIndex = startIndex;
  let direction: -1 | 1 = 1;
  let leaving = false;
  let pendingGhost: { ghost: HTMLElement; timer: number } | null = null;

  const dismissGhost = (nextWidth: number): number => {
    if (!pendingGhost) return 0;
    const { ghost, timer } = pendingGhost;
    pendingGhost = null;
    viewOf(ghost).clearTimeout(timer);
    const distance = (ghost.offsetWidth + nextWidth) / 2 + SLIDE_GAP_PX;
    if (typeof ghost.animate !== "function") {
      ghost.remove();
      return distance;
    }
    ghost
      .animate(
        [
          {},
          { opacity: 1, offset: 0.6 },
          { transform: `translateX(${-direction * distance}px)`, opacity: 0 },
        ],
        { ...slideTiming, fill: "forwards" },
      )
      .finished.then(
        () => ghost.remove(),
        () => ghost.remove(),
      );
    return distance;
  };

  return {
    fromThumbnail: thumbnail !== null,
    arrive(shown: HTMLElement) {
      if (shown === activeImage) return;
      const isFirst = activeImage === null;
      activeImage = shown;
      if (isFirst) {
        if (thumbnail) animateFlyIn(shown, thumbnail);
        return;
      }
      const slide = slideContainerOf(shown);
      const distance = dismissGhost(slide.offsetWidth) || SLIDE_GAP_PX;
      if (prefersReducedMotion(viewOf(shown)) || typeof slide.animate !== "function") return;
      slide.animate(
        [
          { transform: `translateX(${direction * distance}px)`, opacity: 0 },
          { opacity: 1, offset: 0.5 },
          {},
        ],
        slideTiming,
      );
    },
    depart(nextIndex: number) {
      direction = nextIndex > currentIndex ? 1 : -1;
      currentIndex = nextIndex;
      if (!activeImage?.isConnected) return;
      dismissGhost(0);
      const view = viewOf(activeImage);
      if (prefersReducedMotion(view)) return;
      const ghost = spawnDepartingSlideGhost(activeImage);
      if (!ghost) return;
      const timer = view.setTimeout(() => dismissGhost(ghost.offsetWidth), LOAD_GRACE_MS);
      pendingGhost = { ghost, timer };
    },
    leave(onDone: () => void) {
      if (leaving) return;
      const target = currentIndex === startIndex ? thumbnail : thumbnails[currentIndex];
      if (activeImage && typeof slideContainerOf(activeImage).getAnimations === "function") {
        for (const anim of slideContainerOf(activeImage).getAnimations()) anim.finish();
      }
      if (!activeImage?.isConnected || !target || !animateFlyOut(activeImage, target)) {
        onDone();
        return;
      }
      leaving = true;
      viewOf(activeImage).setTimeout(onDone, CLOSE_MS);
    },
  };
}

const SWIPE_DISTANCE_PX = 60;
const SWIPE_PAUSE_MS = 160;

/** Recognizes a single horizontal trackpad swipe gesture even across momentum wheel events. */
export function createGallerySwipe(onSwipe: (direction: -1 | 1) => void) {
  let totalDeltaX = 0;
  let lastTimestamp = 0;
  let triggered = false;
  return (event: { deltaX: number; deltaY: number; ctrlKey: boolean; timeStamp: number }) => {
    if (event.timeStamp - lastTimestamp > SWIPE_PAUSE_MS) {
      totalDeltaX = 0;
      triggered = false;
    }
    lastTimestamp = event.timeStamp;
    if (triggered || event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    totalDeltaX += event.deltaX;
    if (Math.abs(totalDeltaX) < SWIPE_DISTANCE_PX) return;
    triggered = true;
    onSwipe(totalDeltaX > 0 ? 1 : -1);
  };
}
