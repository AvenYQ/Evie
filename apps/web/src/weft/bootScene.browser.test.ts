import { describe, expect, it, vi } from "vite-plus/test";
import { fakeTimers } from "../../test/render";
import "./weft.css";
import { __resetBootDuckHandoffForTests } from "./bootDuckCatalog";
import { pickBootDuckScene, startWeftBootScene } from "./bootScene";

function mount({
  errorFirst = false,
  logoStyle = "width:180px;height:180px;display:block",
  preselectedScene,
  now = new Date(2026, 11, 7, 10, 30),
  roll = 0.5,
  usePreselected = false,
}: {
  errorFirst?: boolean;
  logoStyle?: string;
  preselectedScene?: string;
  now?: Date;
  roll?: number;
  usePreselected?: boolean;
} = {}) {
  __resetBootDuckHandoffForTests();
  if (preselectedScene !== undefined) {
    document.documentElement.dataset.weftBootScene = preselectedScene;
  } else {
    delete document.documentElement.dataset.weftBootScene;
  }

  document.body.style.backgroundColor = "rgb(12, 34, 56)";
  const root = document.createElement("div");
  root.id = "root";
  root.innerHTML = `<div id="boot-shell" style="background: inherit; display:flex; height: 300px; align-items:center; justify-content:center">
    <div id="boot-shell-card">${errorFirst ? `<div id="boot-error"></div>` : ""}<img id="boot-shell-logo" alt="Evie" style="${logoStyle}" /></div>
  </div>`;
  document.body.append(root);
  const stop = usePreselected
    ? startWeftBootScene(document)
    : startWeftBootScene(document, { now, roll });
  return {
    root,
    stop,
    cover: () => document.querySelector<HTMLElement>("[data-weft-boot]"),
    robot: () => document.querySelector<SVGElement>("[data-weft-boot-robot]"),
    appears: (html = `<aside data-app-sidebar><button>New</button></aside>`) => {
      root.innerHTML = html;
    },
    finishWake: () => {
      const cover = document.querySelector<HTMLElement>("[data-weft-boot]");
      if (!cover) return;
      for (const animation of cover.getAnimations({ subtree: true })) {
        animation.finish();
      }
    },
    [Symbol.dispose]() {
      stop();
      root.remove();
      document.body.style.backgroundColor = "";
      delete document.documentElement.dataset.weftBootScene;
      __resetBootDuckHandoffForTests();
      vi.restoreAllMocks();
    },
  };
}

const animationsIn = (element: Element) =>
  element
    .getAnimations({ subtree: true })
    .filter((animation) => !(animation instanceof CSSTransition));

const overlayAnimations = (cover: HTMLElement) =>
  cover.getAnimations().filter((animation) => !(animation instanceof CSSTransition));

const settleObservers = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe("startWeftBootScene", () => {
  it("covers the shell with a real color and aligns the pure-SVG Evie Visor robot at the logo's exact spot", () => {
    using scene = mount();
    const logo = document.getElementById("boot-shell-logo")!.getBoundingClientRect();
    const cover = scene.cover()!;
    expect(getComputedStyle(cover).backgroundColor).toBe("rgb(12, 34, 56)");
    const mark = cover.querySelector("[data-weft-boot-mark]")!.getBoundingClientRect();
    expect(Math.abs(mark.left - logo.left)).toBeLessThan(1);
    expect(Math.abs(mark.top - logo.top)).toBeLessThan(1);
    expect(mark.width).toBe(logo.width);
    expect(getComputedStyle(cover).pointerEvents).toBe("none");
    const robot = scene.robot();
    expect(robot).not.toBeNull();
    expect(robot?.getAttribute("data-weft-boot-style")).toBe("dot-matrix");
    expect(robot?.querySelector("#wb-dots")).not.toBeNull();
    expect(robot?.querySelector("#wb-dotmask")).not.toBeNull();
    expect(robot?.querySelector("#wb-frame-cutout")).not.toBeNull();
    expect(cover.querySelector("[data-weft-boot-hole]")).not.toBeNull();
    expect(cover.querySelector("[data-weft-boot-ring]")).not.toBeNull();
  });

  it("reuses the preselected html scene so startup stays consistent", () => {
    using scene = mount({ preselectedScene: "surprise", usePreselected: true });
    expect(scene.cover()!.dataset.weftBootScene).toBe("surprise");
  });

  it("selects distinct time-of-day scenes and occasional surprise scenes", () => {
    expect(pickBootDuckScene(new Date(2026, 11, 7, 7, 30), 0.5)).toBe("morning");
    expect(pickBootDuckScene(new Date(2026, 11, 7, 10, 30), 0.5)).toBe("work");
    expect(pickBootDuckScene(new Date(2026, 11, 7, 12, 30), 0.5)).toBe("lunch");
    expect(pickBootDuckScene(new Date(2026, 11, 7, 16, 0), 0.5)).toBe("afternoon");
    expect(pickBootDuckScene(new Date(2026, 11, 7, 22, 30), 0.5)).toBe("night");
    expect(pickBootDuckScene(new Date(2026, 11, 7, 2, 15), 0.5)).toBe("night");
    expect(pickBootDuckScene(new Date(2026, 11, 7, 10, 30), 0.05)).toBe("surprise");
  });

  it("waits for both app readiness and the single-pass wake animation before fading out", async () => {
    using scene = mount({ now: new Date(2026, 11, 7, 22, 30), roll: 0.5 });
    const cover = scene.cover()!;
    expect(cover.dataset.weftBootScene).toBe("night");
    scene.appears("<div></div>");
    await settleObservers();
    expect(overlayAnimations(cover)).toHaveLength(0);

    // App mounts, but wake animation has not ended yet: cover stays on screen.
    scene.appears();
    await settleObservers();
    expect(overlayAnimations(cover)).toHaveLength(0);

    // Wake animation completes: cover fades cleanly into the app.
    scene.finishWake();
    await vi.waitFor(() => {
      expect(overlayAnimations(cover).length).toBeGreaterThanOrEqual(1);
    });
    expect(getComputedStyle(scene.root).transform).toBe("none");
    expect(getComputedStyle(scene.root).opacity).toBe("1");

    for (const animation of animationsIn(cover)) animation.finish();
    await vi.waitFor(() => {
      expect(scene.cover()).toBeNull();
    });
  });

  it("allows skipping once the app is ready via click or Escape", async () => {
    using scene = mount();
    const cover = scene.cover()!;
    scene.appears();
    await settleObservers();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await vi.waitFor(() => {
      expect(overlayAnimations(cover).length).toBeGreaterThanOrEqual(1);
    });
    for (const animation of animationsIn(cover)) animation.finish();
    await vi.waitFor(() => {
      expect(scene.cover()).toBeNull();
    });
  });

  it("keeps fading smoothly when a theme refresh turns transitions off", async () => {
    using scene = mount();
    const cover = scene.cover()!;
    scene.appears();
    scene.finishWake();
    await vi.waitFor(() => {
      expect(overlayAnimations(cover).length).toBeGreaterThan(0);
    });
    const style = document.createElement("style");
    style.textContent =
      ".no-transitions, .no-transitions * { transition-duration: 0s !important; animation-duration: 0s !important; }";
    document.head.append(style);
    document.documentElement.classList.add("no-transitions");
    try {
      const overlayAnimation = overlayAnimations(cover)[0]!;
      expect(overlayAnimation.playState).toBe("running");
      expect(Number(overlayAnimation.effect?.getComputedTiming().duration)).toBeGreaterThan(0);
    } finally {
      document.documentElement.classList.remove("no-transitions");
      style.remove();
    }
  });

  it("gets out of the way at once when startup fails", async () => {
    using scene = mount();
    expect(scene.cover()).not.toBeNull();
    const error = document.createElement("div");
    error.id = "boot-error";
    document.getElementById("boot-shell")!.replaceChildren(error);
    await vi.waitFor(() => {
      expect(scene.cover()).toBeNull();
    });
  });

  it("never covers an error page that is already there", () => {
    using scene = mount({ errorFirst: true });
    expect(scene.cover()).toBeNull();
  });

  it("skips wake motion and only fades when reduced motion is on", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: query.includes("reduce"), media: query }) as MediaQueryList,
    );
    using scene = mount();
    const cover = scene.cover()!;
    expect(animationsIn(cover)).toHaveLength(0);
    scene.appears();
    await vi.waitFor(() => {
      expect(overlayAnimations(cover)).toHaveLength(1);
    });
    const fade = overlayAnimations(cover)[0]!;
    expect(fade.effect?.getTiming().fill).toBe("both");
    fade.finish();
    await vi.waitFor(() => {
      expect(scene.cover()).toBeNull();
    });
  });

  it("does not count hidden content as the app being ready", async () => {
    using scene = mount();
    const cover = scene.cover()!;
    scene.appears(
      `<button hidden>a</button><div hidden><button>b</button></div><div aria-hidden="true"><a href="#">c</a></div><div style="display:none"><h1>d</h1></div>`,
    );
    scene.finishWake();
    await settleObservers();
    expect(overlayAnimations(cover)).toHaveLength(0);
  });

  it("leaves on its own if the app never draws anything", async () => {
    using _clock = fakeTimers();
    using scene = mount();
    const cover = scene.cover()!;
    scene.appears("<div></div>");
    await settleObservers();
    vi.advanceTimersByTime(4900);
    expect(overlayAnimations(cover)).toHaveLength(0);
    vi.advanceTimersByTime(300);
    expect(overlayAnimations(cover).length).toBeGreaterThanOrEqual(1);
  });

  it("centers the mark at 180px when the logo has not been laid out yet", () => {
    using scene = mount({ logoStyle: "width:0;height:0;display:block" });
    const shell = document.getElementById("boot-shell")!.getBoundingClientRect();
    const mark = scene.cover()!.querySelector("[data-weft-boot-mark]")!.getBoundingClientRect();
    expect(mark.width).toBe(180);
    expect(Math.abs(mark.left + mark.width / 2 - (shell.left + shell.width / 2))).toBeLessThan(1);
    expect(Math.abs(mark.top + mark.height / 2 - (shell.top + shell.height / 2))).toBeLessThan(1);
  });

  it("waits for the window to be visible before playing and exiting", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    using scene = mount();
    const cover = scene.cover()!;
    expect(animationsIn(cover)).toHaveLength(0);
    scene.appears();
    await settleObservers();
    expect(overlayAnimations(cover)).toHaveLength(0);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(animationsIn(cover).length).toBeGreaterThan(0);
    scene.finishWake();
    await vi.waitFor(() => {
      expect(overlayAnimations(cover).length).toBeGreaterThanOrEqual(1);
    });
  });

  it("never locks the app behind the cover if animations fail", async () => {
    vi.spyOn(Element.prototype, "animate").mockImplementation(() => {
      throw new Error("no animations");
    });
    using scene = mount();
    scene.appears();
    await vi.waitFor(() => {
      expect(scene.cover()).toBeNull();
    });
  });

  it("takes over only once and cleans up when disposed (hot reload)", () => {
    using scene = mount();
    const again = startWeftBootScene();
    expect(document.querySelectorAll("[data-weft-boot]")).toHaveLength(1);
    again();
    expect(scene.cover()).not.toBeNull();
    scene.stop();
    expect(scene.cover()).toBeNull();
  });

  it("skips duplicate in-window boot cover when macOS desktop launch stage already handed off", () => {
    window.__evieDesktopLaunchStageDone = true;
    try {
      using scene = mount();
      expect(scene.cover()).toBeNull();
    } finally {
      delete window.__evieDesktopLaunchStageDone;
    }
  });
});
