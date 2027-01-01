/**
 * Zero-mock browser regression tests for Evie's refined sidebar geometry, single-slot trail invariant,
 * restored evie-craft milled grooves, and soft-tactile matte hardware composer (zero typewriter/paper).
 */
import "../index.css";
import "./sidebar-compact.css";
import "./weft.css";
import "./t3-unified.css";
import evieCraftSkinCss from "../../../../weft/themes/evie-craft/skin.css?raw";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { SidebarProjectFolderHeader } from "../components/sidebar/SidebarProjectFolderHeader";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import {
  buildSidebarProjectSnapshots,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import type { SidebarSplitDevice } from "./sidebarDeviceSplit";
import { SidebarDeviceGroupHeader } from "./SidebarDeviceSplitPane";

function mountEvieCraftTheme(dark = false): Disposable {
  const style = document.createElement("style");
  style.dataset.testEvieCraftSkin = "true";
  style.textContent = evieCraftSkinCss;
  document.head.appendChild(style);
  document.documentElement.dataset.weft = "";
  document.documentElement.setAttribute("data-theme-id", "evie-craft");
  document.documentElement.classList.toggle("dark", dark);
  return {
    [Symbol.dispose]() {
      style.remove();
      delete document.documentElement.dataset.weft;
      document.documentElement.removeAttribute("data-theme-id");
      document.documentElement.classList.remove("dark");
    },
  };
}

describe("Evie craft tactile workstation & refined sidebar (zero-mock)", () => {
  it("restores evie-craft 2px horizontal workspace grooves and hides vertical guide/tick aligned with other themes", async () => {
    using _theme = mountEvieCraftTheme(true);

    await using screen = await render(
      <div data-app-sidebar="" style={{ width: 244 }}>
        <div data-weft-section="sidebar-bots-header" />
        <div data-testid="sidebar-bots-nav-divider" />
        <div data-testid="sidebar-workspace-divider" />
        <div data-weft-guide="folder:demo" />
        <div data-weft-indicator="selected-tick" />
      </div>,
    );

    for (const testId of ["sidebar-bots-nav-divider", "sidebar-workspace-divider"]) {
      const divider = screen.getByTestId(testId).element() as HTMLElement;
      const dividerStyle = window.getComputedStyle(divider);
      expect(dividerStyle.height).toBe("2px");
      expect(dividerStyle.boxShadow).not.toBe("none");
    }

    const sectionBefore = window.getComputedStyle(
      screen.container.querySelector('[data-weft-section="sidebar-bots-header"]')!,
      "::before",
    );
    expect(sectionBefore.display).toBe("none");

    const guide = screen.container.querySelector<HTMLElement>("[data-weft-guide]")!;
    const guideStyle = window.getComputedStyle(guide);
    expect(guideStyle.boxShadow).toBe("none");

    const tick = screen.container.querySelector<HTMLElement>(
      '[data-weft-indicator="selected-tick"]',
    )!;
    const tickStyle = window.getComputedStyle(tick);
    expect(tickStyle.visibility).toBe("hidden");
  });

  it("styles evie-craft composer as a restrained single-layer 16px matte card with locked 28px circular send/stop pill", async () => {
    using _theme = mountEvieCraftTheme(false);

    await using screen = await render(
      <div data-slot="composer-shell">
        <div data-slot="composer-host">
          <form data-chat-composer-form="true">
            <div data-chat-composer-main-surface="true">
              <div data-chat-composer-surface="true">
                <div className="composer-tiptap" style={{ minHeight: 44 }}>
                  Ask anything
                </div>
                <div
                  data-chat-composer-footer="true"
                  className="flex items-center justify-end gap-2 px-3 pb-2.5"
                >
                  <button type="submit" data-testid="craft-send" data-composer-action="send">
                    ↑
                  </button>
                  <button type="button" data-testid="craft-stop" data-composer-action="stop">
                    ■
                  </button>
                </div>
              </div>
            </div>
          </form>
        </div>
      </div>,
    );

    const host = screen.container.querySelector<HTMLElement>('[data-slot="composer-host"]')!;
    const mainSurface = screen.container.querySelector<HTMLElement>(
      '[data-chat-composer-main-surface="true"]',
    )!;
    const footer = screen.container.querySelector<HTMLElement>(
      '[data-chat-composer-footer="true"]',
    )!;
    const sendBtn = screen.getByTestId("craft-send").element() as HTMLElement;
    const stopBtn = screen.getByTestId("craft-stop").element() as HTMLElement;

    // Zero double-bezel 4px hardware cradle.
    const hostStyle = window.getComputedStyle(host);
    expect(hostStyle.paddingTop).toBe("0px");
    expect(hostStyle.boxShadow).toBe("none");

    // Restrained single-layer 16px matte card matching T3 Code design grammar.
    const surfaceStyle = window.getComputedStyle(mainSurface);
    expect(surfaceStyle.borderTopLeftRadius).toBe("16px");
    expect(surfaceStyle.borderTopWidth).toBe("1px");
    expect(surfaceStyle.backgroundColor).toBe("rgb(250, 249, 247)");
    expect(surfaceStyle.backgroundImage).toBe("none");

    // Zero grooved footer bar inside the composer.
    expect(window.getComputedStyle(footer, "::before").content).toBe("none");

    // Locked 28x28 solid matte charcoal circular Send/Stop action pill (zero 32px embossed keycap).
    expect(sendBtn.getBoundingClientRect().width).toBeCloseTo(28, 0);
    expect(sendBtn.getBoundingClientRect().height).toBeCloseTo(28, 0);
    expect(stopBtn.getBoundingClientRect().width).toBeCloseTo(28, 0);
    expect(stopBtn.getBoundingClientRect().height).toBeCloseTo(28, 0);
    expect(window.getComputedStyle(sendBtn).borderTopLeftRadius).toBe("9999px");
    expect(window.getComputedStyle(sendBtn).backgroundColor).toBe("rgb(34, 34, 36)");
    expect(window.getComputedStyle(sendBtn, "::before").content).toBe("none");
  });

  it("keeps evie-craft Bot stage header strictly inside the recessed L0 well below the 22px Electron top border with zero prose overlap", async () => {
    using _theme = mountEvieCraftTheme(false);

    await using screen = await render(
      <main
        data-slot="sidebar-inset"
        data-testid="craft-inset"
        className="relative flex flex-col"
        style={{ width: 720, height: 420 }}
      >
        <div data-chat-workspace-layout="" className="flex min-h-0 flex-1">
          <div data-chat-column="" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <header
              data-chat-header=""
              data-testid="craft-bot-drag-header"
              className="drag-region flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center"
            >
              <div data-bot-chat-header="true">Hidden</div>
            </header>
            <div data-testid="craft-well-canvas" className="relative flex min-h-0 min-w-0 flex-1">
              <div
                data-workspace-area="conversation"
                className="relative flex min-h-0 flex-1 flex-col bg-background"
              >
                <section
                  data-bot-stage-header="true"
                  data-bot-stage-size-preset="m"
                  data-testid="craft-bot-stage"
                  className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-2.5"
                >
                  <div className="flex flex-col items-center">
                    <div data-testid="craft-bot-avatar" style={{ width: 58, height: 58 }}>
                      Bot
                    </div>
                    <button type="button" data-frosted-capsule="true" data-testid="craft-bot-pill">
                      野生百科
                    </button>
                  </div>
                </section>
                <div
                  data-testid="craft-bot-timeline"
                  className="messages-timeline-scroll min-h-0 flex-1 overflow-y-auto"
                >
                  <p data-testid="craft-bot-prose">1. 安全投产（Safe Launch）</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>,
    );

    const inset = screen.getByTestId("craft-inset").element() as HTMLElement;
    const dragHeader = screen.getByTestId("craft-bot-drag-header").element() as HTMLElement;
    const wellCanvas = screen.getByTestId("craft-well-canvas").element() as HTMLElement;
    const botStage = screen.getByTestId("craft-bot-stage").element() as HTMLElement;
    const botAvatar = screen.getByTestId("craft-bot-avatar").element() as HTMLElement;
    const botPill = screen.getByTestId("craft-bot-pill").element() as HTMLElement;
    const timeline = screen.getByTestId("craft-bot-timeline").element() as HTMLElement;
    const prose = screen.getByTestId("craft-bot-prose").element() as HTMLElement;

    const insetRect = inset.getBoundingClientRect();
    const dragRect = dragHeader.getBoundingClientRect();
    const canvasRect = wellCanvas.getBoundingClientRect();
    const stageRect = botStage.getBoundingClientRect();
    const avatarRect = botAvatar.getBoundingClientRect();
    const timelineRect = timeline.getBoundingClientRect();
    const proseRect = prose.getBoundingClientRect();

    // 1. Electron drag strip stays in normal flex flow at exact 22px height (top L1 housing intact).
    expect(window.getComputedStyle(dragHeader).position).toBe("relative");
    expect(Math.round(dragRect.height)).toBe(22);

    // 2. Recessed L0 well canvas begins cleanly at y = inset.top + 22 and clips overflow inside 10px corners.
    expect(Math.round(canvasRect.top - insetRect.top)).toBe(22);
    expect(window.getComputedStyle(wellCanvas).overflow).toBe("hidden");
    expect(window.getComputedStyle(wellCanvas).borderTopLeftRadius).toBe("10px");

    // 3. Bot stage header & avatar sit strictly BELOW the y = 22px top border (zero border slicing).
    expect(window.getComputedStyle(botStage).position).toBe("relative");
    expect(stageRect.top).toBeGreaterThanOrEqual(insetRect.top + 22);
    expect(avatarRect.top).toBeGreaterThanOrEqual(insetRect.top + 32);

    // 4. Matte craft pill uses zero blur, and scrollable timeline prose starts strictly BELOW the Bot header.
    expect(window.getComputedStyle(botPill).backdropFilter).toBe("none");
    expect(timelineRect.top).toBeGreaterThanOrEqual(stageRect.bottom - 1);
    expect(proseRect.top).toBeGreaterThanOrEqual(stageRect.bottom);
  });

  it("renders device headers without machine icons and pinned project folders without static PinIcon", async () => {
    const envId = EnvironmentId.make("env-mini");
    const device: SidebarSplitDevice = {
      environmentId: envId,
      label: "Mac mini",
      machine: "mac-mini",
      primary: true,
      status: "online",
    };
    const projectId = ProjectId.make("proj-pane");
    const baseSnapshot = buildSidebarProjectSnapshots(
      {
        projects: [
          {
            id: projectId,
            environmentId: envId,
            title: "Pane",
            workspaceRoot: "/workspace/pane",
            repositoryIdentity: null,
            defaultModelSelection: null,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            scripts: [],
          },
        ],
        settings: {
          sidebarProjectGroupingMode: "separate",
          sidebarProjectGroupingOverrides: {},
        },
        primaryEnvironmentId: envId,
        resolveEnvironmentLabel: () => "Mac mini",
      },
      mSource,
    )[0]!;
    const pinnedSnapshot: SidebarProjectSnapshot = {
      ...baseSnapshot,
      pinned: true,
    };

    await using screen = await render(
      <TooltipProvider>
        <SidebarProvider>
          <div data-app-sidebar="" style={{ width: 244 }}>
            <ul data-sidebar-device-mode="multi">
              <SidebarDeviceGroupHeader
                mode="multi"
                device={device}
                isFirst
                expanded
                onToggle={() => {}}
                onNewChat={() => {}}
                hiddenThreads={[]}
              />
              <SidebarProjectFolderHeader
                group={pinnedSnapshot}
                collapsed
                hiddenThreads={[]}
                computerName={null}
                onToggle={() => {}}
                onNewThread={() => {}}
                onContextMenu={() => {}}
              />
            </ul>
          </div>
        </SidebarProvider>
      </TooltipProvider>,
    );

    // Device header keeps text-only Axis A identity (no machine icon SVG inside toggle button except inline chevron).
    const toggleButton = screen.getByTestId(`sidebar-device-toggle-${envId}`).element();
    expect(toggleButton.querySelectorAll("svg")).toHaveLength(1);
    expect(toggleButton.querySelector("svg.lucide-chevron-down")).not.toBeNull();

    // Pinned project folder never renders a static PinIcon overlapping the unified hover trail.
    const folderRow = screen.getByTestId("sidebar-project-folder").element();
    expect(folderRow.querySelector("svg.lucide-pin")).toBeNull();
    expect(folderRow.querySelector('[data-sidebar-row-trail=""]')).not.toBeNull();
  });
});
