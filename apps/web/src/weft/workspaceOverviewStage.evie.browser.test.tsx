/**
 * Zero-mock browser regression tests for Evie's Overview Command Center:
 * layout persistence, multi-theme CSS contracts (evie-craft, evie, dune-*),
 * semantic status glyphs, and zero AI-template tropes (no colored left stripes).
 */
import "../index.css";
import "./overview-stage.css";
import "./sidebar-compact.css";
import "./weft.css";
import evieCraftSkinCss from "../../../../weft/themes/evie-craft/skin.css?raw";
import evieSkinCss from "../../../../weft/themes/evie/skin.css?raw";
import duneShellCss from "../../../../weft/themes/partials/dune-shell.css?raw";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import { setEvieAssistTransportForTest } from "./evieAssistClient";
import {
  OverviewDoneStagePane,
  resetDoneStageResourcesCacheForTests,
} from "./OverviewDoneStagePane";
import { OverviewPriorityGlyph } from "./OverviewPriorityGlyph";
import { OverviewStatusGlyph } from "./OverviewStatusGlyph";
import { resetOverviewTriageStateForTests } from "./overviewTriageStore";
import { resetThreadRecapStoreForTests } from "./threadRecapStore";
import WorkspaceOverviewPage from "./WorkspaceOverviewPage";

function mountThemeSkin(themeId: string, css: string, dark = false): Disposable {
  const style = document.createElement("style");
  style.dataset.testOverviewThemeSkin = themeId;
  style.textContent = css;
  document.head.appendChild(style);
  document.documentElement.setAttribute("data-theme-id", themeId);
  document.documentElement.classList.toggle("dark", dark);
  return {
    [Symbol.dispose]() {
      style.remove();
      document.documentElement.removeAttribute("data-theme-id");
      document.documentElement.classList.remove("dark");
    },
  };
}

describe("Evie Overview Command Center (zero-mock)", () => {
  it("renders unified All/Needs-you/Working/Completed tabs, persists layout, and keeps a single header + well sibling", async () => {
    window.localStorage.removeItem("evie:overview-layout:v2");

    await using screen = await render(
      <SidebarProvider>
        <WorkspaceOverviewPage />
      </SidebarProvider>,
      { router: "/overview" },
    );

    const pageRoot = screen.getByTestId("workspace-overview-page").element();
    const header = pageRoot.querySelector("header");
    expect(header).not.toBeNull();
    // Single direct sibling after header so evie-craft's `header + *` L0 recessed well frames all layouts.
    const well = header?.nextElementSibling as HTMLElement | null;
    expect(well?.hasAttribute("data-weft-overview-well")).toBe(true);
    expect(well?.nextElementSibling).toBeNull();

    const allTab = screen.getByTestId("overview-bucket-all");
    const needsYouTab = screen.getByTestId("overview-bucket-needs-you");
    const workingTab = screen.getByTestId("overview-bucket-working");
    const doneTab = screen.getByTestId("overview-bucket-done");
    const splitTab = screen.getByTestId("overview-layout-split");
    const streamTab = screen.getByTestId("overview-layout-stream");
    const projectsTab = screen.getByTestId("overview-layout-projects");

    await expect.element(allTab).toHaveAttribute("aria-selected", "true");
    await expect.element(needsYouTab).toHaveAttribute("aria-selected", "false");
    await expect.element(workingTab).toHaveAttribute("aria-selected", "false");
    await expect.element(doneTab).toHaveAttribute("aria-selected", "false");
    await expect.element(splitTab).toHaveAttribute("aria-selected", "true");
    await expect.element(screen.getByTestId("overview-empty-state")).toBeVisible();

    await userEvent.click(needsYouTab);
    await expect.element(needsYouTab).toHaveAttribute("aria-selected", "true");
    await expect.element(allTab).toHaveAttribute("aria-selected", "false");
    await expect.element(screen.getByTestId("overview-empty-state")).toBeVisible();

    await userEvent.click(workingTab);
    await expect.element(workingTab).toHaveAttribute("aria-selected", "true");
    await expect.element(needsYouTab).toHaveAttribute("aria-selected", "false");
    await expect.element(screen.getByTestId("overview-empty-state")).toBeVisible();

    await userEvent.click(doneTab);
    await expect.element(doneTab).toHaveAttribute("aria-selected", "true");
    await expect.element(workingTab).toHaveAttribute("aria-selected", "false");
    await expect.element(screen.getByTestId("done-empty-state")).toBeVisible();

    await userEvent.click(streamTab);
    await expect.element(streamTab).toHaveAttribute("aria-selected", "true");
    expect(window.localStorage.getItem("evie:overview-layout:v2")).toBe("stream");

    await userEvent.click(projectsTab);
    await expect.element(projectsTab).toHaveAttribute("aria-selected", "true");
    await expect.element(doneTab).toHaveAttribute("aria-selected", "false");
    await expect.element(screen.getByTestId("overview-projects-layout")).toBeVisible();
    expect(window.localStorage.getItem("evie:overview-layout:v2")).toBe("projects");

    // Clicking a bucket tab from All Projects restores the previous queue layout (stream).
    await userEvent.click(allTab);
    await expect.element(allTab).toHaveAttribute("aria-selected", "true");
    await expect.element(streamTab).toHaveAttribute("aria-selected", "true");

    window.localStorage.removeItem("evie:overview-layout:v2");
  });

  it("adapts Overview stage surfaces cleanly across evie-craft, evie, and dune-* without left accent stripes", async () => {
    const overviewShellFixture = (
      <div data-slot="sidebar-inset" style={{ height: 480 }}>
        <div data-weft-overview-page="">
          <header className="h-[var(--workspace-topbar-height)]" />
          <div data-weft-overview-well="">
            <aside data-weft-overview-rail="" className="border-r border-border">
              <div
                data-weft-overview-row=""
                data-selected="true"
                className="rounded-lg px-2.5 py-2"
              >
                Active Row
              </div>
              <div
                data-weft-overview-row=""
                data-selected="false"
                className="rounded-lg px-2.5 py-2"
              >
                Idle Row
              </div>
            </aside>
            <section data-weft-overview-stage="">
              <div data-weft-overview-stage-header="">Header</div>
              <div data-chat-workspace-layout="">Chat Stage</div>
            </section>
          </div>
        </div>
      </div>
    );

    // 1. evie-craft: embedded ChatView keeps L0 var(--background) instead of L1 var(--sidebar), zero left border.
    {
      using _craft = mountThemeSkin(
        "evie-craft",
        `:root { --app-theme-canvas: rgb(236, 236, 235); --app-theme-sidebar: rgb(244, 244, 243); }\n${evieCraftSkinCss}`,
      );
      await using screen = await render(overviewShellFixture);
      const chatLayout = screen.container.querySelector<HTMLElement>(
        "[data-chat-workspace-layout]",
      )!;
      expect(window.getComputedStyle(chatLayout).backgroundColor).toBe("rgb(236, 236, 235)");

      const activeRow = screen.container.querySelector<HTMLElement>(
        '[data-weft-overview-row][data-selected="true"]',
      )!;
      expect(window.getComputedStyle(activeRow).borderLeftWidth).toBe("0px");
    }

    // 2. evie sticker theme: concentric 9px outer card radius + 9px lime beak corner on active row.
    {
      using _evie = mountThemeSkin(
        "evie",
        `:root { --evie-lime: rgb(189, 247, 43); }\n${evieSkinCss}`,
      );
      await using screen = await render(overviewShellFixture);
      const insetStyle = window.getComputedStyle(
        screen.container.querySelector('[data-slot="sidebar-inset"]')!,
      );
      expect(insetStyle.borderTopLeftRadius).toBe("9px");
      expect(insetStyle.borderBottomLeftRadius).toBe("9px");

      const activeAfter = window.getComputedStyle(
        screen.container.querySelector('[data-weft-overview-row][data-selected="true"]')!,
        "::after",
      );
      expect(activeAfter.width).toBe("9px");
      expect(activeAfter.height).toBe("9px");
      expect(activeAfter.backgroundColor).toBe("rgb(189, 247, 43)");

      const idleAfter = window.getComputedStyle(
        screen.container.querySelector('[data-weft-overview-row][data-selected="false"]')!,
        "::after",
      );
      expect(idleAfter.content).toBe("none");
    }

    // 3. dune-* atmospheric themes: well renders fixed tide canvas, rail frosts, stage stays transparent.
    {
      using _dune = mountThemeSkin(
        "dune-halftone",
        `:root { --tide-paper: rgba(245, 240, 230, 0.85); --tide-scene: linear-gradient(180deg, #dde4ee, #e8e0d5); --tide-glass-tint: rgb(250, 248, 244); --glass-blur: 16px; }\n${duneShellCss}`,
      );
      await using screen = await render(overviewShellFixture);
      const well = screen.container.querySelector<HTMLElement>("[data-weft-overview-well]")!;
      expect(window.getComputedStyle(well).backgroundAttachment).toContain("fixed");

      const rail = screen.container.querySelector<HTMLElement>("[data-weft-overview-rail]")!;
      expect(window.getComputedStyle(rail).backdropFilter).toContain("blur(");

      const stageHeader = screen.container.querySelector<HTMLElement>(
        "[data-weft-overview-stage-header]",
      )!;
      expect(window.getComputedStyle(stageHeader).backgroundColor).toBe("rgba(0, 0, 0, 0)");

      const chatLayout = screen.container.querySelector<HTMLElement>(
        "[data-chat-workspace-layout]",
      )!;
      expect(window.getComputedStyle(chatLayout).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    }
  });

  it("renders aligned 14px semantic status glyphs across all five urgency states", async () => {
    await using screen = await render(
      <div className="flex items-center gap-2">
        <OverviewStatusGlyph urgency="approval" />
        <OverviewStatusGlyph urgency="working" />
        <OverviewStatusGlyph urgency="failed" />
        <OverviewStatusGlyph urgency="unread" />
        <OverviewStatusGlyph urgency="idle" />
      </div>,
    );

    for (const kind of ["attention", "working", "failed", "unread", "idle"] as const) {
      const glyph = screen.container.querySelector<HTMLElement>(
        `[data-weft-overview-glyph="${kind}"]`,
      );
      expect(glyph).not.toBeNull();
      const rect = glyph!.getBoundingClientRect();
      expect(Math.round(rect.width)).toBe(14);
      expect(Math.round(rect.height)).toBe(14);
    }

    expect(screen.container.querySelector("[data-weft-overview-pulse]")).not.toBeNull();
    expect(screen.container.querySelector("[data-weft-overview-spinner]")).not.toBeNull();
  });

  it("renders 4-bar priority glyphs across all 4 levels and manages triage preference rules via popover", async () => {
    resetOverviewTriageStateForTests();
    await using glyphScreen = await render(
      <div className="flex items-center gap-2">
        <OverviewPriorityGlyph level="urgent" />
        <OverviewPriorityGlyph level="high" />
        <OverviewPriorityGlyph level="medium" />
        <OverviewPriorityGlyph level="low" />
      </div>,
    );

    for (const level of ["urgent", "high", "medium", "low"] as const) {
      const glyph = glyphScreen.container.querySelector<HTMLElement>(
        `[data-weft-priority-glyph="${level}"]`,
      );
      expect(glyph).not.toBeNull();
      expect(glyph!.querySelectorAll("rect")).toHaveLength(4);
      const rect = glyph!.getBoundingClientRect();
      expect(Math.round(rect.width)).toBe(14);
      expect(Math.round(rect.height)).toBe(14);
    }

    await using pageScreen = await render(
      <SidebarProvider>
        <WorkspaceOverviewPage />
      </SidebarProvider>,
      { router: "/overview" },
    );

    await userEvent.click(pageScreen.getByTestId("overview-triage-memory-trigger"));
    await expect.element(page.getByTestId("overview-triage-memory-popover")).toBeVisible();
    await expect.element(page.getByTestId("overview-triage-open-model-settings")).toBeVisible();

    await userEvent.type(
      page.getByTestId("overview-triage-rule-input"),
      "Prioritize release blocker approvals",
    );
    await userEvent.click(page.getByTestId("overview-triage-rule-submit"));
    await expect.element(page.getByText("Prioritize release blocker approvals")).toBeVisible();

    resetOverviewTriageStateForTests();
  });

  it("applies dune frosted surface styling cleanly to Decision Card and floating action dock", async () => {
    using _dune = mountThemeSkin(
      "dune-halftone",
      `:root { --tide-paper: rgba(245, 240, 230, 0.85); --tide-scene: linear-gradient(180deg, #dde4ee, #e8e0d5); --tide-glass-tint: rgb(250, 248, 244); --glass-blur: 16px; }\n${duneShellCss}`,
    );
    await using screen = await render(
      <div data-weft-overview-page="">
        <header className="h-[var(--workspace-topbar-height)]" />
        <div data-weft-overview-well="">
          <article data-weft-decision-card="">Decision Card</article>
          <div data-weft-decision-dock="">Action Capsule</div>
        </div>
      </div>,
    );

    const card = screen.container.querySelector<HTMLElement>("[data-weft-decision-card]")!;
    const dock = screen.container.querySelector<HTMLElement>("[data-weft-decision-dock]")!;
    expect(window.getComputedStyle(card).backdropFilter).toContain("blur(");
    expect(window.getComputedStyle(dock).backdropFilter).toContain("blur(");
  });

  it("auto-loads, persists, and displays Completed session summary and outputs in OverviewDoneStagePane", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      setEvieAssistTransportForTest(null);
      resetThreadRecapStoreForTests();
      resetDoneStageResourcesCacheForTests();
    });
    resetThreadRecapStoreForTests();
    resetDoneStageResourcesCacheForTests();

    const envId = EnvironmentId.make("env-done-stage");
    const projectId = ProjectId.make("proj-done-stage");
    const threadId = ThreadId.make("thread-done-stage");
    const recapSpy = vi.fn(async () => ({
      summary: "Fixed comet caret relocation lag and collapsed sidebar layout.",
      bullets: ["Snaps caret on viewport relocation", "Hides duplicate search header"],
      anchorMessageId: "msg-last",
      generatedAt: "2026-12-26T06:40:00.000Z",
      cached: false,
    }));
    const resourcesSpy = vi.fn(async () => ({
      files: [
        {
          path: "apps/web/src/weft/cometCaret.ts",
          kind: "modified" as const,
          additions: 62,
          deletions: 2,
          count: 1,
        },
      ],
      urls: [{ url: "http://localhost:5173", kind: "local" as const, label: "Local preview" }],
      attachments: [],
    }));
    setEvieAssistTransportForTest({
      enhancePrompt: async () => ({ enhanced: "", contextTags: [] }),
      translate: async () => ({ translated: "" }),
      recapThread: recapSpy,
      threadResources: resourcesSpy,
    });

    const thread = {
      ...makeThreadFixture({
        id: threadId,
        projectId,
        title: "Sidebar & caret polish",
        settledOverride: "settled",
      }),
      environmentId: envId,
    };
    const project: Project = {
      id: projectId,
      environmentId: envId,
      title: "EVIE",
      workspaceRoot: "/tmp/evie",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-12-26T00:00:00.000Z",
      updatedAt: "2026-12-26T00:00:00.000Z",
    };

    const onStageModeChange = vi.fn();
    const onRestore = vi.fn();
    const onOpenFull = vi.fn();

    await using screen = await render(
      <OverviewDoneStagePane
        entry={{
          key: `${envId}:${threadId}`,
          thread,
          project,
          device: {
            environmentId: envId,
            label: "MacBook",
            machine: "laptop",
            primary: true,
            status: "online",
          },
        }}
        stageMode="card"
        showDeviceName={false}
        onStageModeChange={onStageModeChange}
        onRestore={onRestore}
        onOpenFull={onOpenFull}
      />,
      { router: "/overview" },
    );

    await expect.element(screen.getByTestId("done-summary-body")).toBeVisible();
    await expect
      .element(screen.getByText("Fixed comet caret relocation lag and collapsed sidebar layout."))
      .toBeVisible();
    await expect.element(screen.getByTestId("done-outputs-card")).toBeVisible();
    await expect.element(screen.getByText("apps/web/src/weft/cometCaret.ts")).toBeVisible();
    expect(recapSpy).toHaveBeenCalledTimes(1);

    // Re-mounting the same completed thread reuses the persisted recap with zero extra LLM call.
    await using secondScreen = await render(
      <OverviewDoneStagePane
        entry={{
          key: `${envId}:${threadId}`,
          thread,
          project,
          device: {
            environmentId: envId,
            label: "MacBook",
            machine: "laptop",
            primary: true,
            status: "online",
          },
        }}
        stageMode="card"
        showDeviceName={false}
        onStageModeChange={onStageModeChange}
        onRestore={onRestore}
        onOpenFull={onOpenFull}
      />,
      { router: "/overview" },
    );

    await expect
      .element(
        secondScreen.getByText("Fixed comet caret relocation lag and collapsed sidebar layout."),
      )
      .toBeVisible();
    expect(recapSpy).toHaveBeenCalledTimes(1);

    await userEvent.click(secondScreen.getByTestId("overview-done-mode-chat"));
    expect(onStageModeChange).toHaveBeenCalledWith("chat");
  });
});
