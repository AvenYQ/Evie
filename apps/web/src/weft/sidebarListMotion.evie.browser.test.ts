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

function showMoreRow(parent: string) {
  const li = document.createElement("li");
  li.style.height = "40px";
  const btn = document.createElement("button");
  btn.dataset.sidebarRow = `${parent}:more`;
  btn.dataset.sidebarParent = parent;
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

describe("shelf headers and show-more cascades in weft list motion", () => {
  it("cascades shelf rows on open and collapses them behind a clipped curtain on close", () => {
    using harness = mount();
    const { list, motion } = harness;
    const shelfLi = document.createElement("li");
    shelfLi.dataset.testid = "sidebar-settled-header";
    shelfLi.style.height = "32px";
    const shelfBtn = document.createElement("button");
    shelfBtn.type = "button";
    shelfBtn.dataset.sidebarRow = "shelf:settled";
    shelfBtn.setAttribute("aria-expanded", "false");
    shelfLi.append(shelfBtn);
    list.append(shelfLi);
    motion.update(false);

    // Open shelf -> rows cascade with 22ms stagger
    shelfBtn.setAttribute("aria-expanded", "true");
    const rows = [thread("s0", "shelf:settled"), thread("s1", "shelf:settled")];
    for (const row of rows) list.append(row);
    motion.update(true);

    const delays = rows.map((row) =>
      Number(row.getAnimations()[0]?.effect?.getTiming().delay ?? -1),
    );
    expect(delays).toEqual([0, 22]);

    // Close shelf -> rows collapse behind one clipped curtain anchored below shelf header
    shelfBtn.setAttribute("aria-expanded", "false");
    for (const row of rows) row.remove();
    motion.update(true);

    const curtains = list.querySelectorAll("[data-weft-curtain]");
    expect(curtains).toHaveLength(1);
    expect((curtains[0] as HTMLElement).style.top).toBe("32px");
  });

  it("cascades multiple rows revealed by Show more without marking old threads fresh", () => {
    using harness = mount();
    const { list, motion } = harness;
    const folder = projectFolder("folder:a");
    const initial = thread("a0", "folder:a");
    list.append(folder, initial);
    motion.update(false);

    const revealed = [thread("a1", "folder:a"), thread("a2", "folder:a"), thread("a3", "folder:a")];
    for (const row of revealed) list.append(row);
    motion.update(true);

    const delays = revealed.map((row) =>
      Number(row.getAnimations()[0]?.effect?.getTiming().delay ?? -1),
    );
    expect(delays).toEqual([0, 22, 44]);
    for (const row of revealed) {
      expect(row.querySelector("button")!.dataset.weftFresh).toBeUndefined();
    }
  });
});

describe("folder guide retraction during collapse", () => {
  it("keeps the guide visible while rows sweep up and finishes hiding it once the top row text clears", () => {
    using harness = mount();
    const { list, motion } = harness;
    const folder = projectFolder("folder:a");
    const folderBtn = folder.querySelector("button")!;
    const rows = [thread("a0", "folder:a"), thread("a1", "folder:a"), thread("a2", "folder:a")];
    const below = projectFolder("folder:b");
    list.append(folder, ...rows, below);
    motion.update(false);

    folderBtn.setAttribute("aria-expanded", "false");
    for (const row of rows) row.remove();
    motion.update(true);

    const curtain = list.querySelector<HTMLElement>("[data-weft-curtain]")!;
    const guide = curtain.querySelector<HTMLElement>('[data-weft-guide-curtain="folder:a"]')!;
    expect(guide).not.toBeNull();

    const animations = list.getAnimations({ subtree: true });
    for (const animation of animations) animation.pause();

    // Mid-sweep (30ms): rows are still present so the guide stays opaque.
    for (const animation of animations) animation.currentTime = 30;
    expect(Number(getComputedStyle(guide).opacity)).toBeCloseTo(1, 2);

    // Tail (105ms, ~8px remaining above Row 0's text under 240ms collapse): content has retracted,
    // so the guide must no longer linger as an opaque stub.
    for (const animation of animations) animation.currentTime = 105;
    expect(Number(getComputedStyle(guide).opacity)).toBe(0);
    expect(getComputedStyle(guide).clipPath).toBe("inset(0px 0px 120px)");

    for (const animation of animations) animation.finish();
  });

  it("retracts the guide with the top row even when a trailing show-more button extends the curtain", () => {
    using harness = mount();
    const { list, motion } = harness;
    const folder = projectFolder("folder:a");
    const folderBtn = folder.querySelector("button")!;
    const threads = Array.from({ length: 6 }, (_, index) => thread(`a${index}`, "folder:a"));
    const more = showMoreRow("folder:a");
    const below = projectFolder("folder:b");
    list.append(folder, ...threads, more, below);
    motion.update(false);

    folderBtn.setAttribute("aria-expanded", "false");
    for (const row of threads) row.remove();
    more.remove();
    motion.update(true);

    const curtain = list.querySelector<HTMLElement>("[data-weft-curtain]")!;
    const guide = curtain.querySelector<HTMLElement>('[data-weft-guide-curtain="folder:a"]')!;
    expect(guide.style.height).toBe("240px");

    const animations = list.getAnimations({ subtree: true });
    for (const animation of animations) animation.pause();

    // At 60ms, Row 0 is still visible so the guide remains opaque.
    for (const animation of animations) animation.currentTime = 60;
    expect(Number(getComputedStyle(guide).opacity)).toBeCloseTo(1, 2);

    // At 140ms (~8px remaining under 240ms collapse), the guide must already be hidden.
    for (const animation of animations) animation.currentTime = 140;
    expect(Number(getComputedStyle(guide).opacity)).toBe(0);
    expect(getComputedStyle(guide).clipPath).toBe("inset(0px 0px 240px)");

    for (const animation of animations) animation.finish();
  });

  it("does not spawn a curtain guide when only a show-more row is removed", () => {
    using harness = mount();
    const { list, motion } = harness;
    const folder = projectFolder("folder:a");
    const row = thread("a0", "folder:a");
    const more = showMoreRow("folder:a");
    list.append(folder, row, more);
    motion.update(false);

    more.remove();
    motion.update(true);

    const curtain = list.querySelector<HTMLElement>("[data-weft-curtain]");
    expect(curtain).not.toBeNull();
    expect(curtain!.querySelector("[data-weft-guide-curtain]")).toBeNull();
  });
});
