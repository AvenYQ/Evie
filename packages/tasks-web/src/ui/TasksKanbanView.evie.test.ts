import { describe, expect, it } from "vite-plus/test";

import { mapTaskStatusToKanbanColumn } from "./TasksKanbanView.tsx";

describe("mapTaskStatusToKanbanColumn", () => {
  it("maps standard and custom task statuses into the 4 Kanban columns", () => {
    expect(mapTaskStatusToKanbanColumn("To Do")).toBe("To Do");
    expect(mapTaskStatusToKanbanColumn("Backlog")).toBe("To Do");
    expect(mapTaskStatusToKanbanColumn("In Progress")).toBe("In Progress");
    expect(mapTaskStatusToKanbanColumn("Running")).toBe("In Progress");
    expect(mapTaskStatusToKanbanColumn("Review")).toBe("Review");
    expect(mapTaskStatusToKanbanColumn("Waiting")).toBe("Review");
    expect(mapTaskStatusToKanbanColumn("Done")).toBe("Done");
    expect(mapTaskStatusToKanbanColumn("Completed")).toBe("Done");
  });
});
