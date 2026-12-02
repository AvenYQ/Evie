import "../index.css";
import "./sidebar-compact.css";
import "./weft.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { createWeftSidebarIndicators } from "./sidebarIndicators";
import { createWeftSidebarListMotion } from "./sidebarListMotion";

function readVisual(el: HTMLElement) {
  const cs = getComputedStyle(el);
  const matrix = new DOMMatrix(cs.transform === "none" ? undefined : cs.transform);
  const baseH = parseFloat(el.style.height || cs.height || "0");
  return { y: matrix.f, h: baseH * matrix.d, opacity: Number(cs.opacity) };
}

function makeFixture(viewportHeight: number) {
  const root = document.createElement("div");
  root.dataset.appSidebar = "";
  root.style.cssText = "width: 240px; padding: 8px; position: relative;";
  const viewport = document.createElement("div");
  viewport.dataset.slot = "scroll-area-viewport";
  viewport.style.cssText = `height: ${viewportHeight}px; overflow-y: auto; position: relative;`;
  const group = document.createElement("div");
  group.dataset.sidebar = "group";
  const list = document.createElement("ul");
  list.setAttribute("role", "presentation");
  list.style.cssText =
    "position: relative; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column;";
  group.append(list);
  viewport.append(group);
  root.append(viewport);
  document.body.append(root);

  const mkFolder = (key: string) => {
    const li = document.createElement("li");
    li.dataset.testid = "sidebar-project-folder";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.sidebarRow = key;
    btn.setAttribute("aria-expanded", "true");
    btn.textContent = key;
    li.append(btn);
    return { li, btn };
  };
  const mkThread = (id: string, folderKey: string) => {
    const li = document.createElement("li");
    li.dataset.threadItem = id;
    const btn = document.createElement("div");
    btn.setAttribute("role", "button");
    btn.dataset.sidebarRow = id;
    btn.dataset.sidebarParent = folderKey;
    btn.className = "flex flex-col items-center";
    const inner = document.createElement("div");
    const title = document.createElement("span");
    title.dataset.threadTitle = "";
    title.textContent = `Thread ${id}`;
    inner.append(title);
    btn.append(inner);
    li.append(btn);
    return { li, btn };
  };
  const mkMore = (folderKey: string, label: string) => {
    const li = document.createElement("li");
    li.style.listStyle = "none";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.sidebarRow = `${folderKey}:more`;
    btn.dataset.sidebarParent = folderKey;
    btn.textContent = label;
    li.append(btn);
    return { li, btn };
  };

  return { root, viewport, list, mkFolder, mkThread, mkMore };
}

describe("selected capsule while show-more expands and collapses", () => {
  it("stays on its row, including a collapse at the scroll bottom that clamps scrollTop", async () => {
    await page.viewport(1280, 900);
    const { root, viewport, list, mkFolder, mkThread, mkMore } = makeFixture(260);
    const folderA = mkFolder("folder:alpha");
    const rows = Array.from({ length: 10 }, (_, i) => mkThread(`a-${i}`, "folder:alpha"));
    const moreA = mkMore("folder:alpha", "Show 3 more");
    // Initial: 0..5 + active tail row 7 + more
    rows[7]!.btn.setAttribute("aria-current", "page");
    list.append(folderA.li, ...rows.slice(0, 6).map((r) => r.li), rows[7]!.li, moreA.li);

    const indicators = createWeftSidebarIndicators(list);
    const motion = createWeftSidebarListMotion(list, indicators);
    motion.update(false);

    const selectedCapsule = list.querySelector<HTMLElement>(
      '[data-weft-indicator="selected-capsule"]',
    )!;
    const selectedTick = list.querySelector<HTMLElement>('[data-weft-indicator="selected-tick"]')!;
    await vi.waitFor(() => expect(selectedTick.style.opacity).toBe("1"));
    const settle = () => {
      for (const anim of list.getAnimations({ subtree: true })) anim.finish();
    };
    settle();

    // Steps every running animation through time and records how far the capsule is from its row.
    const sample = async (action: () => void) => {
      action();
      await Promise.resolve();
      const animations = list.getAnimations({ subtree: true });
      for (const anim of animations) anim.pause();
      let maxDev = 0;
      for (let ms = 0; ms <= 600; ms += 8) {
        for (const anim of animations) anim.currentTime = ms;
        const origin = list.getBoundingClientRect().top;
        const rowY = rows[7]!.btn.getBoundingClientRect().top - origin + 2;
        maxDev = Math.max(maxDev, Math.abs(readVisual(selectedCapsule).y - rowY));
      }
      settle();
      return maxDev;
    };

    // Expand: insert row 6 before row 7, rows 8,9 after row 7
    const expandTail = await sample(() => {
      moreA.btn.click();
      list.insertBefore(rows[6]!.li, rows[7]!.li);
      list.insertBefore(rows[8]!.li, moreA.li);
      list.insertBefore(rows[9]!.li, moreA.li);
      motion.update(true);
    });

    // Scroll all the way to bottom so collapsing triggers scrollTop clamping!
    viewport.scrollTop = viewport.scrollHeight;

    const collapseClamped = await sample(() => {
      moreA.btn.click();
      rows[6]!.li.remove();
      rows[8]!.li.remove();
      rows[9]!.li.remove();
      motion.update(true);
    });

    motion.dispose();
    indicators.dispose();
    root.remove();
    expect(expandTail).toBeLessThan(1.5);
    expect(collapseClamped).toBeLessThan(1.5);
  });
});
