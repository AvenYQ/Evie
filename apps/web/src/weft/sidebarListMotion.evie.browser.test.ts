import { describe, expect, it } from "vite-plus/test";
import "./weft.css";
import { createWeftSidebarListMotion } from "./sidebarListMotion";

function sectionHeader(name: string, expanded: boolean) {
  const li = document.createElement("li");
  li.dataset.weftSection = name;
  li.style.height = "28px";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-expanded", String(expanded));
  li.append(btn);
  return { li, btn };
}

function projectFolder(key: string) {
  const li = document.createElement("li");
  li.dataset.testid = "sidebar-project-folder";
  li.style.height = "39px";
  const btn = document.createElement("button");
  btn.dataset.sidebarRow = key;
  btn.setAttribute("aria-expanded", "true");
  li.append(btn);
  return li;
}

function thread(id: string, parent: string) {
  const li = document.createElement("li");
  li.style.height = "40px";
  const btn = document.createElement("button");
  btn.dataset.sidebarRow = id;
  btn.dataset.sidebarParent = parent;
  const title = document.createElement("span");
  title.dataset.threadTitle = "";
  btn.append(title);
  li.append(btn);
  return li;
}

function mount() {
  const list = document.createElement("ul");
  list.style.cssText = "position: relative; margin: 0; padding: 0; width: 260px;";
  document.body.append(list);
  const motion = createWeftSidebarListMotion(list);
  return {
    list,
    motion,
    [Symbol.dispose]() {
      motion.dispose();
      list.remove();
    },
  };
}

describe("section headers in weft list motion", () => {
  it("opening the Projects section cascades its projects and threads in staggered order", () => {
    using harness = mount();
    const { list, motion } = harness;
    const projects = sectionHeader("projects", false);
    const chats = sectionHeader("chats", true);
    list.append(projects.li, chats.li);
    motion.update(false);

    projects.btn.setAttribute("aria-expanded", "true");
    const rows = [projectFolder("folder:a"), thread("a0", "folder:a"), thread("a1", "folder:a")];
    for (const row of rows) list.insertBefore(row, chats.li);
    motion.update(true);

    const delays = rows.map((row) =>
      Number(row.getAnimations()[0]?.effect?.getTiming().delay ?? -1),
    );
    expect(delays).toEqual([0, 22, 44]);
  });

  it("closing a section drops its rows behind one clipped curtain under the header", () => {
    using harness = mount();
    const { list, motion } = harness;
    const projects = sectionHeader("projects", true);
    const rows = [projectFolder("folder:a"), thread("a0", "folder:a"), thread("a1", "folder:a")];
    const chats = sectionHeader("chats", true);
    list.append(projects.li, ...rows, chats.li);
    motion.update(false);

    projects.btn.setAttribute("aria-expanded", "false");
    for (const row of rows) row.remove();
    motion.update(true);

    const curtains = list.querySelectorAll("[data-weft-curtain]");
    expect(curtains).toHaveLength(1);
    expect((curtains[0] as HTMLElement).style.top).toBe("28px");
    expect(curtains[0]!.querySelectorAll(":scope > li")).toHaveLength(3);
    const curtainGuides = curtains[0]!.querySelectorAll<HTMLElement>(
      '[data-weft-guide-curtain="folder:a"]',
    );
    expect(curtainGuides).toHaveLength(1);
    expect(curtainGuides[0]!.style.top).toBe("39px");
    expect(curtainGuides[0]!.style.height).toBe("80px");
  });
});

describe("selected indicator during a collapse", () => {
  it("leaves with the selected row instead of staying on its copy in the curtain", async () => {
    const { createWeftSidebarIndicators } = await import("./sidebarIndicators");
    const list = document.createElement("ul");
    list.style.cssText = "position: relative; margin: 0; padding: 0; width: 260px;";
    document.body.append(list);
    const indicators = createWeftSidebarIndicators(list);
    const motion = createWeftSidebarListMotion(list, indicators);
    try {
      const projects = sectionHeader("projects", true);
      const folder = projectFolder("folder:a");
      const selected = thread("a0", "folder:a");
      selected.querySelector("button")!.setAttribute("aria-current", "page");
      list.append(projects.li, folder, selected);
      motion.update(false);
      const capsule = list.querySelector<HTMLElement>('[data-weft-indicator="selected-capsule"]')!;
      await expect.poll(() => capsule.style.opacity).toBe("1");

      projects.btn.setAttribute("aria-expanded", "false");
      folder.remove();
      selected.remove();
      motion.update(true);

      expect(list.querySelector("[data-weft-curtain] [aria-current]")).not.toBeNull();
      await expect.poll(() => capsule.style.opacity, { timeout: 100 }).toBe("0");
    } finally {
      motion.dispose();
      indicators.dispose();
      list.remove();
    }
  });
});
