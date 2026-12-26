import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { TaskId } from "@t3tools/tasks-contracts/v1";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { HonestReceiptBadge } from "../../../../packages/tasks-web/src/bots/HonestReceiptBadge";
import { TasksKanbanView } from "../../../../packages/tasks-web/src/ui/TasksKanbanView";
import { render } from "../../test/render";
import { setEvieAssistTransportForTest, type EvieAssistTransport } from "./evieAssistClient";
import { ThreadRecapCard } from "./ThreadRecapCard";
import ThreadResourcesPanel from "./ThreadResourcesPanel";

const envId = EnvironmentId.make("env-alma-browser-test");
const projectId = ProjectId.make("project-alma-browser-test");
const threadId = ThreadId.make("thread-alma-browser-test");

function withAssistTransport(transport: Partial<EvieAssistTransport>): Disposable {
  setEvieAssistTransportForTest({
    enhancePrompt: vi.fn(),
    translate: vi.fn(),
    ...transport,
  });
  return {
    [Symbol.dispose]() {
      setEvieAssistTransportForTest(null);
    },
  };
}

describe("Evie Alma Roadmap UI surfaces (Chromium browser verification)", () => {
  it("renders Outputs & Sources right panel with modified files, local URLs, web sources, and attachments", async () => {
    using _scope = withAssistTransport({
      threadResources: async () => ({
        files: [
          {
            path: TrimmedNonEmptyString.make("apps/web/src/weft/WorkspaceTodosPage.tsx"),
            kind: "modified",
            additions: 24,
            deletions: 4,
            count: 1,
          },
        ],
        urls: [
          {
            url: TrimmedNonEmptyString.make("http://localhost:5173/"),
            kind: "local",
            command: "vp run dev",
          },
          {
            url: TrimmedNonEmptyString.make("https://effect.website/docs"),
            kind: "web",
            label: "Effect Docs",
          },
        ],
        attachments: [
          {
            id: TrimmedNonEmptyString.make("att-1"),
            name: TrimmedNonEmptyString.make("architecture.pdf"),
            mimeType: "application/pdf",
          },
        ],
      }),
    });

    await using screen = await render(
      <ThreadResourcesPanel environmentId={envId} projectId={projectId} threadId={threadId} />,
    );

    await expect.element(screen.getByTestId("evie-thread-resources-panel")).toBeVisible();
    await expect
      .element(screen.getByText("apps/web/src/weft/WorkspaceTodosPage.tsx"))
      .toBeVisible();
    await expect.element(screen.getByText("http://localhost:5173/")).toBeVisible();
    await expect.element(screen.getByText("Effect Docs")).toBeVisible();
    await expect.element(screen.getByText("architecture.pdf")).toBeVisible();
  });

  it("loads and dismisses ThreadRecapCard without mutating thread history", async () => {
    using _scope = withAssistTransport({
      recapThread: async () => ({
        summary: "Phase 0-2 backend services and UI surfaces verified.",
        bullets: ["Bot Rooms SQLite isolation complete", "Prompt Apps Markdown runner ready"],
        anchorMessageId: "m-last",
        generatedAt: "2026-12-26T00:00:00.000Z",
        cached: false,
      }),
    });

    await using screen = await render(
      <ThreadRecapCard environmentId={envId} threadId={threadId} />,
    );

    await userEvent.click(screen.getByTestId("evie-thread-recap-trigger"));
    await expect.element(screen.getByTestId("evie-thread-recap-card")).toBeVisible();
    await expect
      .element(screen.getByText("Phase 0-2 backend services and UI surfaces verified."))
      .toBeVisible();
    await expect.element(screen.getByText("Bot Rooms SQLite isolation complete")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: /Dismiss recap|收起摘要/i }));
    await expect.element(screen.getByTestId("evie-thread-recap-card")).not.toBeInTheDocument();
  });

  it("isolates ThreadRecapCard state across thread and environment switches and ignores stale async responses", async () => {
    const macMiniEnvId = EnvironmentId.make("env-mac-mini");
    const macMiniThreadId = ThreadId.make("thread-mac-mini-pane");
    const pending: {
      resolve?: (
        value: Awaited<ReturnType<NonNullable<EvieAssistTransport["recapThread"]>>>,
      ) => void;
    } = {};
    let callCount = 0;

    using _scope = withAssistTransport({
      recapThread: async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            summary: "MacBook thread recap that must never leak to Mac mini.",
            bullets: ["Bot Rooms redesign finished"],
            anchorMessageId: "m-macbook",
            generatedAt: "2026-12-26T00:00:00.000Z",
            cached: false,
          };
        }
        return new Promise((resolve) => {
          pending.resolve = resolve;
        });
      },
    });

    await using screen = await render(
      <ThreadRecapCard environmentId={envId} threadId={threadId} />,
    );

    // Load recap on Thread A (MacBook)
    await userEvent.click(screen.getByTestId("evie-thread-recap-trigger"));
    await expect
      .element(screen.getByText("MacBook thread recap that must never leak to Mac mini."))
      .toBeVisible();

    // Switch to Thread B (Mac mini) without unmounting the component: Thread A's recap MUST vanish!
    await screen.rerender(
      <ThreadRecapCard environmentId={macMiniEnvId} threadId={macMiniThreadId} />,
    );
    await expect.element(screen.getByTestId("evie-thread-recap-card")).not.toBeInTheDocument();
    await expect.element(screen.getByTestId("evie-thread-recap-trigger")).toBeVisible();

    // Start slow recap on Thread B, then switch back to Thread A before Thread B finishes
    await userEvent.click(screen.getByTestId("evie-thread-recap-trigger"));
    await expect.element(screen.getByTestId("evie-thread-recap-card")).toBeVisible();
    await screen.rerender(<ThreadRecapCard environmentId={envId} threadId={threadId} />);

    // Resolve Thread B's late response while viewing Thread A — must NOT overwrite Thread A!
    pending.resolve?.({
      summary: "Late Mac mini recap",
      bullets: ["Should not paint onto MacBook thread"],
      anchorMessageId: "m-mini",
      generatedAt: "2026-12-26T00:01:00.000Z",
      cached: false,
    });
    await expect.element(screen.getByText("Late Mac mini recap")).not.toBeInTheDocument();
  });

  it("renders TasksKanbanView with forward and backward status transitions and HonestReceiptBadge", async () => {
    const moves: Array<{ readonly id: string; readonly status: string }> = [];
    const sampleTask = {
      id: TaskId.make("task-1"),
      environmentId: envId,
      projectId,
      projectName: "Evie",
      title: "Ship Bot Rooms",
      status: "In Progress",
      tags: ["evie:gathered"],
      sourceThreadId: threadId,
    } as never;

    await using screen = await render(
      <div>
        <HonestReceiptBadge
          events={[{ kind: "tool_failed", detail: "first attempt" }, { kind: "check_passed" }]}
        />
        <TasksKanbanView
          tasks={[sampleTask]}
          primaryEnvironmentId={envId}
          activeProjectId={projectId}
          onSelectTask={() => {}}
          onMoveTaskStatus={(task, nextStatus) => moves.push({ id: task.id, status: nextStatus })}
        />
      </div>,
    );

    await expect
      .element(screen.getByTestId("evie-honest-receipt"))
      .toHaveAttribute("data-glyph", "!");
    await expect.element(screen.getByTestId("evie-tasks-kanban-view")).toBeVisible();
    await expect.element(screen.getByText("Ship Bot Rooms")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Move to Review" }));
    await userEvent.click(screen.getByRole("button", { name: "Move to To Do" }));
    expect(moves).toEqual([
      { id: "task-1", status: "Review" },
      { id: "task-1", status: "To Do" },
    ]);
  });
});
