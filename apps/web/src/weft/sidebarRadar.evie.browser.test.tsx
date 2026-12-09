import { describe, expect, it, vi } from "vite-plus/test";
import {
  resetComposerAtmosphereConfigForTests,
  updateComposerAtmosphereConfig,
} from "./composerAtmosphereConfig";
import { resolveSidebarRadarState, startSidebarRadar } from "./sidebarRadar";

function createSidebarRadarFixture(): {
  readonly sidebar: HTMLElement;
  readonly workingRow: HTMLDivElement;
  readonly approvalRow: HTMLDivElement;
  readonly approvalStatus: HTMLSpanElement;
  readonly unreadRow: HTMLDivElement;
  readonly unreadTitle: HTMLSpanElement;
  readonly unreadStatus: HTMLSpanElement;
  readonly idleRow: HTMLDivElement;
  readonly stop: () => void;
  [Symbol.dispose](): void;
} {
  resetComposerAtmosphereConfigForTests();
  document.documentElement.dataset.weft = "";
  document.documentElement.classList.remove("dark");

  const sidebar = document.createElement("aside");
  sidebar.dataset.appSidebar = "true";
  sidebar.style.width = "240px";

  const makeRow = (
    id: string,
    titleText: string,
    radarState?: "working" | "approval" | "unread",
    statusIcon?: string,
    statusLabel?: string,
  ) => {
    const row = document.createElement("div");
    row.dataset.sidebarRow = id;
    row.style.height = "36px";
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.justifyContent = "space-between";
    if (radarState) row.dataset.weftRadarState = radarState;

    const title = document.createElement("span");
    title.dataset.threadTitle = "";
    title.textContent = titleText;

    const status = document.createElement("span");
    if (statusIcon) {
      status.dataset.weftRowStatus = statusIcon;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      status.append(svg, document.createTextNode(statusLabel ?? ""));
    } else {
      status.textContent = "3m";
    }

    row.append(title, status);
    sidebar.appendChild(row);
    return { row, title, status };
  };

  const working = makeRow("thread:1", "Working thread", "working", "working", "Working");
  const approval = makeRow("thread:2", "Approval thread", "approval", "approval", "Approval");
  const unread = makeRow("thread:3", "Unread thread", "unread", "done", "Done");
  const idle = makeRow("thread:4", "Idle thread");

  document.body.appendChild(sidebar);

  let stopFn: (() => void) | null = startSidebarRadar(document);
  const stop = () => {
    stopFn?.();
    stopFn = null;
  };

  return {
    sidebar,
    workingRow: working.row,
    approvalRow: approval.row,
    approvalStatus: approval.status,
    unreadRow: unread.row,
    unreadTitle: unread.title,
    unreadStatus: unread.status,
    idleRow: idle.row,
    stop,
    [Symbol.dispose]() {
      stop();
      sidebar.remove();
      delete document.documentElement.dataset.weft;
      document.documentElement.classList.remove("dark");
      resetComposerAtmosphereConfigForTests();
    },
  };
}

describe("sidebarRadar", () => {
  it("maps sidebar row statuses to Scheme A radar states deterministically", () => {
    expect(resolveSidebarRadarState("working", false, false)).toBe("working");
    expect(resolveSidebarRadarState("preparing", false, true)).toBe("working");
    expect(resolveSidebarRadarState("approval", false, false)).toBe("approval");
    expect(resolveSidebarRadarState("input", false, false)).toBe("approval");
    expect(resolveSidebarRadarState("request", false, false)).toBe("approval");
    expect(resolveSidebarRadarState("idle", true, false)).toBe("unread");
    expect(resolveSidebarRadarState("idle", true, true)).toBeUndefined();
    expect(resolveSidebarRadarState("idle", false, false)).toBeUndefined();
  });

  it("renders borderless Scheme A signals without touching row ::before/::after and dissolves unread pearl dots", async () => {
    using fixture = createSidebarRadarFixture();

    expect(document.documentElement.dataset.weftSidebarRadar).toBe("on");
    expect(document.documentElement.dataset.weftRadarStyle).toBe("hairline");
    expect(document.documentElement.dataset.weftRadarTint).toBe("monochrome");

    // Only working rows carry the dedicated ambient layer; idle/approval rows stay clean and borderless.
    expect(fixture.workingRow.querySelector("[data-weft-radar-layer]")).not.toBeNull();
    expect(fixture.approvalRow.querySelector("[data-weft-radar-layer]")).toBeNull();
    expect(fixture.idleRow.querySelector("[data-weft-radar-layer]")).toBeNull();

    // Never add colored row borders or hijack row ::before pseudo-elements (preserves folder guide lines).
    expect(getComputedStyle(fixture.approvalRow).borderTopWidth).toBe("0px");
    expect(getComputedStyle(fixture.workingRow).borderTopWidth).toBe("0px");
    expect(getComputedStyle(fixture.workingRow, "::before").content).toBe("none");

    // Approval status hides the shield svg and renders one single 6px amber jewel bead via ::after.
    expect(getComputedStyle(fixture.approvalStatus.querySelector("svg")!).display).toBe("none");
    const bead = getComputedStyle(fixture.approvalStatus, "::after");
    expect(bead.width).toBe("6px");
    expect(bead.height).toBe("6px");

    // Unread thread bumps title weight to 600 and replaces the green check + text with a 5.5px pearl dot.
    expect(getComputedStyle(fixture.unreadTitle).fontWeight).toBe("600");
    expect(getComputedStyle(fixture.unreadStatus).fontSize).toBe("0px");
    expect(getComputedStyle(fixture.unreadStatus.querySelector("svg")!).display).toBe("none");
    const pearl = getComputedStyle(fixture.unreadStatus, "::after");
    expect(pearl.width).toBe("5.5px");
    expect(pearl.height).toBe("5.5px");

    // Opening the unread thread triggers the dewdrop dissolve attribute on the dedicated layer.
    delete fixture.unreadRow.dataset.weftRadarState;
    await vi.waitFor(() => {
      expect(fixture.unreadRow.dataset.weftRadarDissolving).toBe("true");
      expect(fixture.unreadRow.querySelector("[data-weft-radar-layer]")).not.toBeNull();
    });

    // Style/tint toggles and disabling clean up cleanly.
    updateComposerAtmosphereConfig({
      sidebarRadarStyle: "mist",
      sidebarRadarTint: "follow",
    });
    expect(document.documentElement.dataset.weftRadarStyle).toBe("mist");
    expect(document.documentElement.dataset.weftRadarTint).toBe("follow");

    updateComposerAtmosphereConfig({ sidebarRadarEnabled: false });
    expect(document.documentElement.dataset.weftSidebarRadar).toBe("off");
    expect(fixture.workingRow.querySelector("[data-weft-radar-layer]")).toBeNull();
  });

  it("clips the folder-row radar layer to the offset capsule bounds on skins with a guide groove", () => {
    using fixture = createSidebarRadarFixture();
    fixture.workingRow.dataset.sidebarParent = "folder:demo";
    fixture.workingRow.style.height = "40px";
    document.documentElement.style.setProperty("--weft-capsule-inset-left", "22px");
    document.documentElement.style.setProperty("--weft-capsule-radius", "8px");

    try {
      const layer = fixture.workingRow.querySelector<HTMLElement>("[data-weft-radar-layer]")!;
      expect(layer).not.toBeNull();
      const rowRect = fixture.workingRow.getBoundingClientRect();
      const layerRect = layer.getBoundingClientRect();

      expect(Math.abs(layerRect.left - (rowRect.left + 22))).toBeLessThan(0.5);
      expect(Math.abs(layerRect.right - rowRect.right)).toBeLessThan(0.5);
      expect(Math.abs(layerRect.top - (rowRect.top + 2))).toBeLessThan(0.5);
      expect(Math.abs(layerRect.bottom - (rowRect.bottom - 2))).toBeLessThan(0.5);
      expect(getComputedStyle(layer).borderTopLeftRadius).toBe("8px");
    } finally {
      document.documentElement.style.removeProperty("--weft-capsule-inset-left");
      document.documentElement.style.removeProperty("--weft-capsule-radius");
    }
  });
});
