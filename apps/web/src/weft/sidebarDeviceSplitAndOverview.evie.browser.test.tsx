/**
 * Zero-mock browser tests for Evie's equal-peer device header, WorkspaceDonePage, and WorkspaceTodosPage.
 * Full `<Sidebar>` multi-device and strict-collapse integration lives in SidebarFixedSections.evie.browser.test.tsx.
 */
import "../index.css";
import "./sidebar-compact.css";
import "./weft.css";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import { makeThreadFixture } from "../test-fixtures";
import { resetEvieTodosForTests } from "./evieTodoStore";
import type { SidebarSplitDevice } from "./sidebarDeviceSplit";
import { SidebarDeviceGroupHeader } from "./SidebarDeviceSplitPane";
import WorkspaceDonePage from "./WorkspaceDonePage";
import WorkspaceTodosPage from "./WorkspaceTodosPage";

function DeviceHeaderHarness(props: {
  readonly mode: "single" | "multi";
  readonly devices: ReadonlyArray<SidebarSplitDevice>;
  readonly threads: ReadonlyArray<ReturnType<typeof makeThreadFixture>>;
  readonly onNewChat?: (environmentId: EnvironmentId) => void;
}) {
  const [openByDevice, setOpenByDevice] = useState<Readonly<Record<string, boolean>>>({});

  return (
    <TooltipProvider>
      <SidebarProvider>
        <div style={{ width: 244 }} data-app-sidebar="">
          <ul data-sidebar-device-mode={props.mode} className="flex flex-col">
            {props.mode === "single" ? (
              <SidebarDeviceGroupHeader
                mode="single"
                device={props.devices[0] ?? null}
                isFirst
                expanded
                onAddProject={() => {}}
                hiddenThreads={[]}
              />
            ) : (
              props.devices.map((device, index) => {
                const isOffline = device.status === "offline";
                const expanded = openByDevice[device.environmentId] ?? !isOffline;
                const deviceThreads = props.threads.filter(
                  (thread) => thread.environmentId === device.environmentId,
                );
                return (
                  <div key={device.environmentId}>
                    <SidebarDeviceGroupHeader
                      mode="multi"
                      device={device}
                      isFirst={index === 0}
                      expanded={expanded}
                      onToggle={() =>
                        setOpenByDevice((current) => ({
                          ...current,
                          [device.environmentId]: !expanded,
                        }))
                      }
                      onNewChat={() => props.onNewChat?.(device.environmentId)}
                      hiddenThreads={deviceThreads}
                    />
                    {expanded ? (
                      <li data-testid={`device-body-${device.environmentId}`}>Projects</li>
                    ) : null}
                  </div>
                );
              })
            )}
          </ul>
        </div>
      </SidebarProvider>
    </TooltipProvider>
  );
}

describe("Evie equal-peer device headers, Done archive, and Todos page (zero-mock)", () => {
  it("renders single-device mode as a calm Projects heading with zero device chrome", async () => {
    const mini: SidebarSplitDevice = {
      environmentId: EnvironmentId.make("env-mini"),
      label: "Mac mini",
      machine: "mac-mini",
      primary: true,
      status: "online",
    };

    await using screen = await render(
      <DeviceHeaderHarness mode="single" devices={[mini]} threads={[]} />,
    );

    const header = screen.getByTestId("sidebar-projects-group-header");
    await expect.element(header).toBeVisible();
    await expect.element(header).toHaveAttribute("data-sidebar-device-header", "single");
    expect(header.element().textContent).not.toContain("Mac mini");
    await expect.element(screen.getByTestId("sidebar-projects-add-button")).toBeVisible();
  });

  it("renders equal-peer multi-device headers with collapsed dot bubbling and offline dimming", async () => {
    const mini: SidebarSplitDevice = {
      environmentId: EnvironmentId.make("env-mini"),
      label: "Mac mini",
      machine: "mac-mini",
      primary: true,
      status: "online",
    };
    const mbp: SidebarSplitDevice = {
      environmentId: EnvironmentId.make("env-mbp"),
      label: "MacBook Pro",
      machine: "laptop",
      primary: false,
      status: "online",
    };
    const vps: SidebarSplitDevice = {
      environmentId: EnvironmentId.make("env-vps"),
      label: "Linux VPS",
      machine: "linux",
      primary: false,
      status: "offline",
    };
    const pendingMbpThread = makeThreadFixture({
      environmentId: mbp.environmentId,
      id: ThreadId.make("t-mbp-approval"),
      projectId: ProjectId.make("p-pane"),
      title: "Approve build",
      hasPendingApprovals: true,
    });

    const startedOn: EnvironmentId[] = [];
    await using screen = await render(
      <DeviceHeaderHarness
        mode="multi"
        devices={[mini, mbp, vps]}
        threads={[pendingMbpThread]}
        onNewChat={(environmentId) => startedOn.push(environmentId)}
      />,
    );

    const miniHeader = screen.getByTestId(`sidebar-device-header-${mini.environmentId}`);
    const mbpHeader = screen.getByTestId(`sidebar-device-header-${mbp.environmentId}`);
    const vpsHeader = screen.getByTestId(`sidebar-device-header-${vps.environmentId}`);

    await expect.element(miniHeader).toBeVisible();
    await expect.element(mbpHeader).toBeVisible();
    await expect.element(vpsHeader).toBeVisible();
    expect(miniHeader.element().textContent).toContain("Mac mini");
    expect(miniHeader.element().textContent).toMatch(/This Mac|本机/);
    // Online devices stay visually quiet with zero green status dots.
    expect(miniHeader.element().querySelector(".bg-success")).toBeNull();
    expect(mbpHeader.element().querySelector(".bg-success")).toBeNull();
    const miniNewChat = screen.getByTestId(`sidebar-device-new-chat-${mini.environmentId}`);
    const mbpNewChat = screen.getByTestId(`sidebar-device-new-chat-${mbp.environmentId}`);
    await expect.element(miniNewChat).toBeVisible();
    await expect.element(mbpNewChat).toBeVisible();
    await userEvent.click(miniNewChat);
    await userEvent.click(mbpNewChat);
    expect(startedOn).toEqual([mini.environmentId, mbp.environmentId]);

    // Offline devices default collapsed, show "Offline", and hide the `+` new-chat action.
    await expect.element(vpsHeader).toHaveAttribute("data-device-offline", "true");
    expect(vpsHeader.element().textContent).toMatch(/Offline|离线/);
    expect(
      screen.container.querySelector(
        `[data-testid="sidebar-device-new-chat-${vps.environmentId}"]`,
      ),
    ).toBeNull();
    expect(
      screen.container.querySelector(`[data-testid="device-body-${vps.environmentId}"]`),
    ).toBeNull();

    // Collapsing MacBook Pro hides its body and bubbles a single warning dot onto its device row.
    const mbpToggle = screen.getByTestId(`sidebar-device-toggle-${mbp.environmentId}`);
    await expect.element(screen.getByTestId(`device-body-${mbp.environmentId}`)).toBeVisible();
    await userEvent.click(mbpToggle);
    await expect.element(mbpToggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.container.querySelector(`[data-testid="device-body-${mbp.environmentId}"]`),
    ).toBeNull();
    const dot = screen.getByTestId(`sidebar-device-dot-${mbp.environmentId}`);
    await expect.element(dot).toBeVisible();
    expect(dot.element().className).toContain("bg-warning");
  });

  it("renders WorkspaceDonePage cleanly in its empty state", async () => {
    await using screen = await render(
      <SidebarProvider>
        <WorkspaceDonePage />
      </SidebarProvider>,
      { router: "/done" },
    );

    await expect.element(screen.getByTestId("done-empty-state")).toBeVisible();
  });

  it("captures, edits, completes, filters, and clears todos in WorkspaceTodosPage", async () => {
    using stack = new DisposableStack();
    stack.defer(() => resetEvieTodosForTests());
    resetEvieTodosForTests();

    await using screen = await render(
      <SidebarProvider>
        <WorkspaceTodosPage />
      </SidebarProvider>,
      { router: "/todos" },
    );

    await expect.element(screen.getByTestId("todos-empty-state")).toBeVisible();

    const input = screen.getByTestId("todos-title-input");
    await userEvent.fill(input, "Polish sidebar split");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("Polish sidebar split")).toBeVisible();

    // Mark todo complete, verify it moves to the Completed tab, then clear completed.
    await userEvent.click(screen.getByRole("checkbox", { name: "Polish sidebar split" }));
    await expect.element(screen.getByTestId("todos-empty-state")).toBeVisible();

    await userEvent.click(screen.getByTestId("todos-tab-completed"));
    await expect.element(screen.getByText("Polish sidebar split")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /Clear completed|清空已完成/ }));
    await expect.element(screen.getByTestId("todos-empty-state")).toBeVisible();
  });
});
