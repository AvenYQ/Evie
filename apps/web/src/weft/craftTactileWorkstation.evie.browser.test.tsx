/**
 * Zero-mock browser regression tests for Evie's refined sidebar geometry, single-slot trail invariant,
 * restored evie-craft milled grooves, and soft-tactile matte hardware composer (zero typewriter/paper).
 */
import "../index.css";
import "./sidebar-compact.css";
import "./weft.css";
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
  document.documentElement.setAttribute("data-theme-id", "evie-craft");
  document.documentElement.classList.toggle("dark", dark);
  return {
    [Symbol.dispose]() {
      style.remove();
      document.documentElement.removeAttribute("data-theme-id");
      document.documentElement.classList.remove("dark");
    },
  };
}

describe("Evie craft tactile workstation & refined sidebar (zero-mock)", () => {
  it("restores evie-craft 2px workspace groove and 5px vertical milled channel without section grooves", async () => {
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
    expect(guideStyle.width).toBe("5px");
    expect(guideStyle.boxShadow).not.toBe("none");

    const tick = screen.container.querySelector<HTMLElement>(
      '[data-weft-indicator="selected-tick"]',
    )!;
    const tickStyle = window.getComputedStyle(tick);
    expect(tickStyle.width).toBe("3px");
    expect(tickStyle.boxShadow).not.toBe("none");
  });

  it("styles evie-craft composer as a concentric soft-tactile matte console with zero paper grain or typewriter rail", async () => {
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
                <div data-chat-composer-footer="true" style={{ height: 36 }} />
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

    const hostStyle = window.getComputedStyle(host);
    expect(hostStyle.paddingTop).toBe("4px");
    expect(hostStyle.borderTopLeftRadius).toBe("18px");
    expect(hostStyle.boxShadow).not.toBe("none");

    const surfaceStyle = window.getComputedStyle(mainSurface);
    expect(surfaceStyle.borderTopLeftRadius).toBe("14px");
    expect(surfaceStyle.backgroundImage).toContain("linear-gradient");
    expect(surfaceStyle.backgroundImage).not.toContain("data:image/svg+xml");
    expect(surfaceStyle.boxShadow).not.toBe("none");

    const footerGrooveStyle = window.getComputedStyle(footer, "::before");
    expect(footerGrooveStyle.height).toBe("2px");
    expect(footerGrooveStyle.boxShadow).not.toBe("none");

    expect(mainSurface.querySelector("[data-weft-platen-layer]")).toBeNull();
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
