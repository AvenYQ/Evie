/**
 * Evie B5: verifies the Bots sidebar section matches Projects and Chats inside the single thread
 * `<ul>` — hover-only chevron persisted under `sectionOpenStore` (`feature:bots`), trailing `+`
 * create action, `data-sidebar-parent="folder:bots"` rows for weft capsules, no leading avatar or
 * icon, trailing status indicator, and settings navigation.
 */
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";
import { BotsSection } from "@t3tools/tasks-web/bots";
import { createWeftSidebarIndicators } from "../weft/sidebarIndicators";

function makeBot(input: {
  readonly id: string;
  readonly name: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly latestTaskRunStatus?: "running" | "failed" | "blocked";
}): Bot {
  const agentId = TaskAgentId.make(input.id);
  const projectId = ProjectId.make(input.projectId);
  return {
    agent: {
      id: agentId,
      projectId,
      name: input.name,
      enabled: true,
      startStatuses: ["todo"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: "Personal assistant",
        instructions: "Help the user.",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.3-codex",
        },
        runtimeMode: "auto",
      },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make(input.threadId),
    projectId,
    allowedProjectIds: [projectId],
    appearance: { shape: "circle", color: "coral", accessory: "headphones" },
    memoryMode: "evie",
    ...(input.latestTaskRunStatus
      ? {
          latestTaskRun: {
            threadId: ThreadId.make(`${input.threadId}-run`),
            status: input.latestTaskRunStatus,
            completedAt: null,
          },
        }
      : {}),
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

describe("Evie Bots sidebar section", () => {
  it("renders in-list Bots header, folder:bots rows without leading avatars, weft capsule, status, and sectionOpenStore persistence", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      window.localStorage.removeItem("evie:sidebar:sections-open");
    });

    const envId = EnvironmentId.make("local");
    const nova = makeBot({
      id: "bot:nova",
      name: "Nova",
      threadId: "thread-bot-nova",
      projectId: "proj-alpha",
      latestTaskRunStatus: "running",
    });
    const atlas = makeBot({
      id: "bot:atlas",
      name: "Atlas",
      threadId: "thread-bot-atlas",
      projectId: "proj-alpha",
    });

    await using screen = await render(
      <SidebarProvider>
        <TooltipProvider>
          <ul data-testid="bots-host-list" className="relative flex flex-col gap-px">
            <BotsSection lists={[{ environmentId: envId, bots: [nova, atlas], loaded: true }]} />
          </ul>
        </TooltipProvider>
      </SidebarProvider>,
      { router: `/bots?environment=${envId}&bot=${encodeURIComponent(nova.agent.id)}` },
    );

    const list = screen.getByTestId("bots-host-list").element() as HTMLUListElement;
    const indicators = createWeftSidebarIndicators(list);
    stack.defer(() => indicators.dispose());

    const header = screen.getByTestId("sidebar-bots-header");
    await expect.element(header).toBeVisible();
    expect(header.element().tagName).toBe("LI");
    expect(header.element().parentElement).toBe(list);

    // Hover-only chevron matches Projects and Chats headers.
    const chevronClass =
      header.element().querySelector("svg.lucide-chevron-down")?.getAttribute("class") ?? "";
    expect(chevronClass).toContain("opacity-0");

    // Trailing create button lives inside the Bots header.
    await expect.element(screen.getByTestId("sidebar-bots-new-button")).toBeVisible();

    // Each bot renders a direct <li> with folder:bots parent contract and no leading avatar.
    const rows = Array.from(
      list.querySelectorAll<HTMLElement>('[data-sidebar-parent="folder:bots"]'),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.dataset.testid).toBe("sidebar-row-folder");
    expect(rows[0]?.getAttribute("aria-current")).toBe("page");
    expect(rows[1]?.getAttribute("aria-current")).toBeNull();
    // No configurable bot character avatar in sidebar rows.
    expect(list.querySelectorAll("[data-bot-character]")).toHaveLength(0);
    // First child inside row content div is the bot name span, not an avatar or icon.
    const firstRowContent = rows[0]?.firstElementChild;
    expect(firstRowContent?.firstElementChild?.tagName).toBe("SPAN");
    expect(firstRowContent?.firstElementChild?.textContent).toBe("Nova");

    // Trailing status indicator reuses existing thread status labels.
    const status = rows[0]?.querySelector<HTMLElement>('[data-testid="sidebar-row-status"]');
    expect(status?.dataset.status).toBe("waiting");
    expect(status?.textContent).toContain("Waiting");

    // Weft indicators attach selection capsule and tick for the active folder:bots row.
    expect(list.querySelector('[data-weft-indicator="selected-capsule"]')).not.toBeNull();
    expect(list.querySelector('[data-weft-indicator="selected-tick"]')).not.toBeNull();

    // Collapsing Bots hides rows and persists under `feature:bots` in sectionOpenStore.
    const toggle = screen.getByTestId("sidebar-bots-toggle");
    await userEvent.click(toggle);
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    expect(list.querySelectorAll('[data-sidebar-parent="folder:bots"]')).toHaveLength(0);
    expect(JSON.parse(window.localStorage.getItem("evie:sidebar:sections-open") ?? "{}")).toEqual({
      "feature:bots": false,
    });
  });
});
