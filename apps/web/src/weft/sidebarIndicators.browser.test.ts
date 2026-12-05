import { describe, expect, it, vi } from "vite-plus/test";
import "./weft.css";
import { createWeftSidebarIndicators } from "./sidebarIndicators";

function threadRow(index: number) {
  const row = document.createElement("button");
  row.dataset.sidebarRow = `thread-${index}`;
  row.dataset.sidebarParent = "folder:p:/repo";
  const title = document.createElement("span");
  title.dataset.threadTitle = "";
  row.append(title);
  return row;
}

function mount(rowCount: number) {
  const style = document.createElement("style");
  style.textContent = `
    ul { position: relative; margin: 0; padding: 0; width: 260px; }
    li { list-style: none; }
    button[data-sidebar-row] { position: relative; display: block; width: 100%; margin-left: 0; height: 40px; --weft-guide-x: 15.5px; }
  `;
  document.head.append(style);
  const list = document.createElement("ul");
  const rows = Array.from({ length: rowCount }, (_, index) => {
    const li = document.createElement("li");
    const row = threadRow(index);
    li.append(row);
    list.append(li);
    return row;
  });
  document.body.append(list);
  const indicators = createWeftSidebarIndicators(list);
  const indicator = (slot: string) =>
    list.querySelector<HTMLElement>(`[data-weft-indicator="${slot}"]`)!;
  return {
    list,
    rows,
    indicators,
    indicator,
    [Symbol.dispose]() {
      indicators.dispose();
      list.remove();
      style.remove();
    },
  };
}

const translateY = (element: HTMLElement) =>
  Number(/translate\([^,]+,\s*([-\d.]+)px\)/.exec(element.style.transform)?.[1]);
const waapiAnimations = (element: HTMLElement) =>
  element.getAnimations().filter((animation) => !(animation instanceof CSSTransition));
// What is on screen, including a running transform animation.
const shown = (element: HTMLElement) => {
  const matrix = new DOMMatrix(getComputedStyle(element).transform);
  return { top: matrix.f, length: parseFloat(element.style.height) * matrix.d };
};

describe("createWeftSidebarIndicators", () => {
  it("parks the selected tick on the guide of the current row", async () => {
    using harness = mount(4);
    const { list, rows, indicator } = harness;
    rows[2]!.setAttribute("aria-current", "page");
    const tick = indicator("selected-tick");
    await vi.waitFor(() => {
      expect(tick.style.opacity).toBe("1");
    });
    expect(translateY(tick)).toBeCloseTo(80 + (40 - 18) / 2, 0);
    expect(tick.style.transform).toContain("translate(14.5");
    const capsule = indicator("selected-capsule");
    expect(translateY(capsule)).toBeCloseTo(80 + 2, 0);
    expect(capsule.style.transform).toContain("translate(0px,");
    expect(capsule.style.width).toBe("260px");
    expect(capsule.style.height).toBe("36px");
    const guides = list.querySelectorAll<HTMLElement>('[data-weft-guide="folder:p:/repo"]');
    expect(guides).toHaveLength(1);
    expect(guides[0]!.style.top).toBe("0px");
    expect(guides[0]!.style.height).toBe("160px");
    expect(guides[0]!.style.left).toBe("15.5px");
  });

  it("grows an existing guide from its old end when more rows are revealed under it", async () => {
    using harness = mount(2);
    const { list, indicators } = harness;
    const guide = list.querySelector<HTMLElement>('[data-weft-guide="folder:p:/repo"]')!;
    await vi.waitFor(() => {
      expect(guide.style.height).toBe("80px");
    });
    const added = [2, 3].map((index) => {
      const li = document.createElement("li");
      li.append(threadRow(index));
      list.insertBefore(li, list.querySelector("[data-weft-layer]"));
      return li;
    });
    indicators.followShift(
      new Map(),
      new Map([[added[1]!, { travel: 6, duration: 200, delay: 60, easing: "linear" }]]),
    );
    expect(guide.style.height).toBe("160px");
    const [grow] = waapiAnimations(guide);
    expect(grow).toBeDefined();
    const [from] = (grow!.effect as KeyframeEffect).getKeyframes();
    expect(from!.clipPath).toBe("inset(0px 0px 80px)");
    expect((grow!.effect as KeyframeEffect).getTiming().duration).toBe(260);
  });

  it("keeps the selection and gives no tick to the show-more row", async () => {
    using harness = mount(3);
    const { list, rows, indicator } = harness;
    const moreLi = document.createElement("li");
    const more = document.createElement("button");
    more.dataset.sidebarRow = "folder:p:/repo:more";
    more.dataset.sidebarParent = "folder:p:/repo";
    moreLi.append(more);
    list.insertBefore(moreLi, list.querySelector("[data-weft-layer]"));
    rows[1]!.setAttribute("aria-current", "page");
    const capsule = indicator("selected-capsule");
    await vi.waitFor(() => {
      expect(translateY(capsule)).toBeCloseTo(40 + 2, 0);
    });

    more.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(indicator("hover-tick").style.opacity).not.toBe("1");

    more.click();
    expect(translateY(capsule)).toBeCloseTo(40 + 2, 0);
    expect(waapiAnimations(capsule)).toHaveLength(0);
  });

  it("lands on a row that is still sliding in when it becomes selected", async () => {
    using harness = mount(4);
    const { rows, indicator } = harness;
    // A new thread's row slides down into place for longer than the settle re-sync waits.
    const entry = rows[2]!
      .closest("li")!
      .animate([{ transform: "translateY(-10px)" }, { transform: "translateY(0)" }], {
        duration: 400,
      });
    rows[2]!.setAttribute("aria-current", "page");
    await entry.finished;
    const capsule = indicator("selected-capsule");
    await vi.waitFor(() => {
      expect(translateY(capsule)).toBeCloseTo(80 + 2, 0);
    });
  });

  it("never freezes -10px above a newly inserted working thread with an infinite spinner", async () => {
    using harness = mount(3);
    const { list, rows, indicator, indicators } = harness;
    const { createWeftSidebarListMotion } = await import("./sidebarListMotion");
    const motion = createWeftSidebarListMotion(list, indicators);
    try {
      // Seed existing selection on row 0 inside an already-open folder.
      const folder = document.createElement("li");
      folder.dataset.testid = "sidebar-project-folder";
      folder.style.height = "40px";
      const folderBtn = document.createElement("button");
      folderBtn.dataset.sidebarRow = "folder:p:/repo";
      folderBtn.setAttribute("aria-expanded", "true");
      folder.append(folderBtn);
      list.prepend(folder);
      rows[0]!.setAttribute("aria-current", "page");
      motion.update(false);

      const capsule = indicator("selected-capsule");
      const tick = indicator("selected-tick");
      await vi.waitFor(() => {
        expect(tick.style.opacity).toBe("1");
      });

      // Insert a brand-new active working thread at the top of the open folder (matches creating
      // a thread that immediately enters "working" with an infinite CSS spinner icon).
      const freshLi = document.createElement("li");
      const freshRow = threadRow(99);
      freshRow.setAttribute("aria-current", "page");
      const spinner = document.createElement("span");
      spinner.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], {
        duration: 1000,
        iterations: Number.POSITIVE_INFINITY,
      });
      freshRow.append(spinner);
      freshLi.append(freshRow);
      rows[0]!.removeAttribute("aria-current");
      folder.after(freshLi);

      // Frame 1: new thread enters with translateY(-10px) scale(0.985) over 280ms.
      motion.update(true);
      // Frame 2 (4ms later, mid-entrance): a second React commit re-runs update(true) while
      // `freshLi` is still visually near translateY(-10px) and has an infinite spinner inside.
      freshRow.querySelector("[data-thread-title]")!.textContent = "Blender MCP 3D Avatar Rigging";
      motion.update(true);

      // Finish finite entrance animations (leaving the infinite spinner running, just like "工作中").
      for (const anim of list.getAnimations({ subtree: true })) {
        const activeDuration = anim.effect?.getComputedTiming().activeDuration;
        if (typeof activeDuration === "number" && Number.isFinite(activeDuration)) anim.finish();
      }

      await vi.waitFor(() => {
        expect(translateY(capsule)).toBeCloseTo(40 + 2, 0);
        expect(translateY(tick)).toBeCloseTo(40 + (40 - 18) / 2, 0);
      });
      expect(shown(capsule).top).toBeCloseTo(40 + 2, 0);
      expect(shown(tick).top).toBeCloseTo(40 + (40 - 18) / 2, 0);
    } finally {
      motion.dispose();
    }
  });

  it("stretches the hover tick while it travels, then settles at tick length", async () => {
    using harness = mount(6);
    const { rows, indicator } = harness;
    rows[0]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    rows[5]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    const tick = indicator("hover-tick");
    // The motion is a browser animation, so it keeps playing while the main thread is busy.
    const animations = waapiAnimations(tick);
    expect(animations).toHaveLength(1);
    const anim = animations[0]!;
    anim.pause();
    let longest = 0;
    const duration = Number(anim.effect?.getTiming().duration ?? 0);
    for (let ms = 0; ms <= duration; ms += 16) {
      anim.currentTime = ms;
      longest = Math.max(longest, shown(tick).length);
    }
    anim.finish();
    expect(longest).toBeGreaterThan(30);
    expect(shown(tick).length).toBeCloseTo(18, 0);
    expect(shown(tick).top).toBeCloseTo(200 + 11, 0);
  });

  it("glides without trembling when the first frames after mount were janky", async () => {
    // Slow start-up frames (busy main thread) must not become the spring's step length.
    const realFrame = window.requestAnimationFrame;
    let stamp = 0;
    let frames = 0;
    window.requestAnimationFrame = (callback) => {
      frames++;
      queueMicrotask(() => callback((stamp += 35)));
      return frames;
    };
    using harness = mount(6);
    try {
      await vi.waitFor(() => expect(frames).toBeGreaterThanOrEqual(12));
    } finally {
      window.requestAnimationFrame = realFrame;
    }
    const { rows, indicator } = harness;
    rows[0]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    rows[5]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    const tick = indicator("hover-tick");
    const anim = waapiAnimations(tick)[0]!;
    anim.pause();
    const duration = Number(anim.effect?.getTiming().duration ?? 0);
    const tops: number[] = [];
    for (let ms = 0; ms <= duration; ms += 4) {
      anim.currentTime = ms;
      tops.push(shown(tick).top);
    }
    let reversals = 0;
    let direction = 0;
    for (let index = 1; index < tops.length; index++) {
      const step = tops[index]! - tops[index - 1]!;
      if (Math.abs(step) < 0.05) continue;
      const next = Math.sign(step);
      if (direction !== 0 && next !== direction) reversals++;
      direction = next;
    }
    expect(reversals).toBeLessThanOrEqual(1);
  });

  it("continues from where it is when the target changes mid-move", () => {
    using harness = mount(6);
    const { rows, indicator } = harness;
    rows[0]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    rows[5]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    const tick = indicator("hover-tick");
    const anim = waapiAnimations(tick)[0]!;
    anim.pause();
    anim.currentTime = 100;
    const before = shown(tick);
    rows[2]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    const after = shown(tick);
    expect(Math.abs(after.top - before.top)).toBeLessThan(1);
    expect(Math.abs(after.length - before.length)).toBeLessThan(1);
  });

  it("keeps the hover tick while the pointer crosses the gap between rows", () => {
    using harness = mount(3);
    const { list, rows, indicator } = harness;
    rows[0]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    const gapY = rows[0]!.getBoundingClientRect().bottom + 2;
    list.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientY: gapY }));
    expect(indicator("hover-tick").style.opacity).toBe("1");
    rows[1]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    // It slides over instead of reappearing on the next row.
    expect(waapiAnimations(indicator("hover-tick"))).toHaveLength(1);
  });

  it("starts the selected pieces toward a clicked row before the selection commits", async () => {
    using harness = mount(4);
    const { rows, indicator } = harness;
    rows[0]!.setAttribute("aria-current", "page");
    await vi.waitFor(() => {
      expect(indicator("selected-tick").style.opacity).toBe("1");
    });
    rows[3]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(waapiAnimations(indicator("selected-tick"))).toHaveLength(1);
    expect(translateY(indicator("selected-tick"))).toBeCloseTo(120 + 11, 0);
  });

  it("hides the hover pieces on the selected row and when the pointer leaves", async () => {
    using harness = mount(3);
    const { list, rows, indicator } = harness;
    rows[1]!.setAttribute("aria-current", "page");
    rows[1]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    await vi.waitFor(() => {
      expect(indicator("selected-tick").style.opacity).toBe("1");
    });
    expect(indicator("hover-tick").style.opacity).not.toBe("1");
    rows[0]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(indicator("hover-tick").style.opacity).toBe("1");
    list.dispatchEvent(new PointerEvent("pointerleave"));
    expect(indicator("hover-tick").style.opacity).toBe("0");
  });

  it("slides the hover tick out of the selected row instead of popping up at the next row", async () => {
    using harness = mount(3);
    const { rows, indicator } = harness;
    rows[1]!.setAttribute("aria-current", "page");
    await vi.waitFor(() => {
      expect(indicator("selected-tick").style.opacity).toBe("1");
    });
    const tick = indicator("hover-tick");
    rows[1]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(tick.style.opacity).toBe("0");
    expect(translateY(tick)).toBeCloseTo(40 + 11, 0);
    rows[2]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(tick.style.opacity).toBe("1");
    const slide = waapiAnimations(tick)[0]!;
    slide.pause();
    slide.currentTime = 0;
    expect(shown(tick).top).toBeCloseTo(40 + 11, 0);
  });

  it("leaves no fading copy when a hidden hover tick crosses into another folder", async () => {
    using harness = mount(6);
    const { list, rows, indicator } = harness;
    for (let index = 0; index < 3; index++) rows[index]!.dataset.sidebarParent = "folder:a";
    for (let index = 3; index < 6; index++) rows[index]!.dataset.sidebarParent = "folder:b";
    rows[0]!.setAttribute("aria-current", "page");
    await vi.waitFor(() => {
      expect(indicator("selected-tick").style.opacity).toBe("1");
    });
    rows[0]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    await vi.waitFor(() => {
      expect(getComputedStyle(indicator("hover-tick")).opacity).toBe("0");
    });
    rows[4]!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(
      list.querySelectorAll('[data-weft-ghost][data-weft-indicator="hover-tick"]'),
    ).toHaveLength(0);
    expect(indicator("hover-tick").style.opacity).toBe("1");
  });

  // The cross-fade is skipped under reduced motion, which CI's macOS runners report.
  it.skipIf(matchMedia("(prefers-reduced-motion: reduce)").matches)(
    "fades out and fades in without stretching when moving across different project folders",
    async () => {
      using harness = mount(6);
      const { list, rows, indicator } = harness;
      // Split into two separate project folders (rows 0-2 in folder A, rows 3-5 in folder B).
      for (let index = 0; index < 3; index++) rows[index]!.dataset.sidebarParent = "folder:a";
      for (let index = 3; index < 6; index++) rows[index]!.dataset.sidebarParent = "folder:b";

      rows[0]!.setAttribute("aria-current", "page");
      const tick = indicator("selected-tick");
      await vi.waitFor(() => {
        expect(getComputedStyle(tick).opacity).toBe("1");
      });

      // Click row 5 in folder B -> should cross-fade instead of stretching across the gap.
      rows[5]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const ghosts = list.querySelectorAll<HTMLElement>("[data-weft-ghost]");
      expect(ghosts.length).toBeGreaterThanOrEqual(1);

      const anim = waapiAnimations(tick)[0]!;
      anim.pause();
      anim.currentTime = 40;
      // Length stays at 18px (no rubber-band stretch across folders).
      expect(shown(tick).length).toBeCloseTo(18, 0);
      // Position is already near row 5 (200 + 11 = 211), not mid-flight near row 2.
      expect(shown(tick).top).toBeGreaterThan(200);

      // Finish animations -> ghosts clean up cleanly.
      anim.finish();
      for (const ghost of ghosts) {
        for (const ghostAnim of ghost.getAnimations()) ghostAnim.finish();
      }
      await vi.waitFor(() => {
        expect(list.querySelectorAll("[data-weft-ghost]")).toHaveLength(0);
      });
    },
  );

  it("uses translucent capsules so glass sidebar backgrounds show through", () => {
    using harness = mount(2);
    const { list, indicator } = harness;
    list.style.setProperty("--sidebar-foreground", "rgb(0, 0, 0)");
    const lightHoverBg = getComputedStyle(indicator("hover-capsule")).backgroundColor;
    const lightSelectedBg = getComputedStyle(indicator("selected-capsule")).backgroundColor;
    expect(lightHoverBg).toMatch(/0\.045|4\.5%/);
    expect(lightSelectedBg).toMatch(/0\.08\b|8%/);

    document.documentElement.classList.add("dark");
    try {
      list.style.setProperty("--sidebar-foreground", "rgb(255, 255, 255)");
      const darkHoverBg = getComputedStyle(indicator("hover-capsule")).backgroundColor;
      const darkSelectedBg = getComputedStyle(indicator("selected-capsule")).backgroundColor;
      expect(darkHoverBg).toMatch(/0\.06|6%/);
      expect(darkSelectedBg).toMatch(/0\.1\b|10%/);
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });
});
