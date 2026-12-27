/**
 * Zero-mock browser tests for DraftHeroProjectPicker's "No project" option, search filtering,
 * empty-device scratch mode, and selection callbacks.
 */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { DraftHeroProjectPicker } from "../components/chat/DraftHeroHeadline";
import { TooltipProvider } from "../components/ui/tooltip";
import {
  buildSidebarProjectSnapshots,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";

function makeSnapshot(
  environmentId: EnvironmentId,
  id: string,
  title: string,
): SidebarProjectSnapshot {
  const projectId = ProjectId.make(id);
  return buildSidebarProjectSnapshots(
    {
      projects: [
        {
          id: projectId,
          environmentId,
          title,
          workspaceRoot: `/Users/dev/${title}`,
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
      primaryEnvironmentId: environmentId,
      resolveEnvironmentLabel: () => "MacBook Pro",
    },
    mSource,
  )[0]!;
}

describe("DraftHeroProjectPicker No project option (zero-mock)", () => {
  it("lists No project first, supports searching it, and routes selections cleanly", async () => {
    const mbp = EnvironmentId.make("env-mbp");
    const desktop = makeSnapshot(mbp, "p-desktop", "Desktop");
    const print3d = makeSnapshot(mbp, "p-print", "3D Print");
    const events: string[] = [];

    await using _screen = await render(
      <TooltipProvider>
        <DraftHeroProjectPicker
          pickableGroups={[desktop, print3d]}
          activeProjectRef={scopeProjectRef(mbp, desktop.id)}
          activeProjectKey={desktop.projectKey}
          resolvedProjectTitle="Desktop"
          isScratchDraft={false}
          showProjectEnvironments={false}
          primaryEnvironmentId={mbp}
          environmentMachineById={new Map([[mbp, "laptop"]])}
          keybindings={[]}
          scratchWorkspaceRootFor={() => "/Users/mbp/.evie/scratch"}
          canStartScratch
          onSelectNoProject={() => events.push("no-project")}
          onSelectProject={(project) => events.push(`project:${project.title}`)}
          onOpenAddProject={() => events.push("add-project")}
        />
      </TooltipProvider>,
    );

    const trigger = page.getByRole("combobox", { name: "Desktop" });
    await userEvent.click(trigger);

    await expect.element(page.getByRole("option", { name: "No project" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Desktop" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "3D Print" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Add project" })).toBeVisible();

    // Searching "No pro" keeps the No project option reachable.
    await userEvent.fill(page.getByPlaceholder("Search projects..."), "No pro");
    await expect.element(page.getByRole("option", { name: "No project" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Desktop" })).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("option", { name: "No project" }));
    expect(events).toEqual(["no-project"]);

    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("option", { name: "3D Print" }));
    expect(events).toEqual(["no-project", "project:3D Print"]);

    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("option", { name: "Add project" }));
    expect(events).toEqual(["no-project", "project:3D Print", "add-project"]);
  });

  it("still opens No project + Add project when a device has no real projects yet", async () => {
    const mbp = EnvironmentId.make("env-mbp-empty");
    let openedAdd = 0;

    await using _screen = await render(
      <TooltipProvider>
        <DraftHeroProjectPicker
          pickableGroups={[]}
          activeProjectRef={scopeProjectRef(mbp, ProjectId.make("p-scratch"))}
          activeProjectKey=""
          resolvedProjectTitle="scratch"
          isScratchDraft
          showProjectEnvironments={false}
          primaryEnvironmentId={mbp}
          environmentMachineById={new Map([[mbp, "laptop"]])}
          keybindings={[]}
          scratchWorkspaceRootFor={() => "/Users/mbp/.evie/scratch"}
          canStartScratch
          onSelectNoProject={() => {}}
          onSelectProject={() => {}}
          onOpenAddProject={() => {
            openedAdd += 1;
          }}
        />
      </TooltipProvider>,
    );

    const trigger = page.getByRole("combobox", { name: "No project" });
    await expect.element(trigger).toBeVisible();
    await userEvent.click(trigger);
    await expect.element(page.getByRole("option", { name: "No project" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Add project" })).toBeVisible();
    await userEvent.click(page.getByRole("option", { name: "Add project" }));
    expect(openedAdd).toBe(1);
  });

  it("clears the selected project back to No project in one click via the hover clear button", async () => {
    const mbp = EnvironmentId.make("env-mbp-clear");
    const desktop = makeSnapshot(mbp, "p-desktop", "Desktop");
    let cleared = 0;

    await using _screen = await render(
      <TooltipProvider>
        <DraftHeroProjectPicker
          pickableGroups={[desktop]}
          activeProjectRef={scopeProjectRef(mbp, desktop.id)}
          activeProjectKey={desktop.projectKey}
          resolvedProjectTitle="Desktop"
          isScratchDraft={false}
          showProjectEnvironments={false}
          primaryEnvironmentId={mbp}
          environmentMachineById={new Map([[mbp, "laptop"]])}
          keybindings={[]}
          scratchWorkspaceRootFor={() => "/Users/mbp/.evie/scratch"}
          canStartScratch
          onSelectNoProject={() => {
            cleared += 1;
          }}
          onSelectProject={() => {}}
          onOpenAddProject={() => {}}
        />
      </TooltipProvider>,
    );

    const trigger = page.getByRole("combobox", { name: "Desktop" });
    await userEvent.hover(trigger);
    const clearButton = page.getByRole("button", { name: "Clear project" });
    await expect.element(clearButton).toBeVisible();
    await userEvent.click(clearButton);

    expect(cleared).toBe(1);
    await expect.element(page.getByPlaceholder("Search projects...")).not.toBeInTheDocument();
  });
});
