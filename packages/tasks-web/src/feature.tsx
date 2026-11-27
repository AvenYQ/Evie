import { lazy, Suspense } from "react";
import { BotIcon, ListTodoIcon, UserIcon } from "lucide-react";
import { msg } from "gt-react";

// The pure host module, not the web extension API: the product entry imports
// this file while the connection runtime is still initializing, so nothing here
// may reach web state at module load. The UI below loads on first render.
import { defineExperimentalWebFeature } from "../../../apps/web/src/product/WebFeature.ts";
import { TasksWebRpcGroup } from "./rpc/tasksRpcGroup.ts";

const LazyNavigationRunCounts = lazy(() =>
  import("./ui/TaskNavigationRunCounts.tsx").then((module) => ({
    default: module.TaskNavigationRunCounts,
  })),
);

function NavigationRunCounts() {
  return (
    <Suspense fallback={null}>
      <LazyNavigationRunCounts />
    </Suspense>
  );
}

/**
 * Trusted build-time registration for the bundled first-party Tasks UI (Batch 2).
 * Bots, automations, schedule reminders, and instruction updates stay unregistered here.
 */
export const TASKS_WEB_FEATURE = defineExperimentalWebFeature({
  id: "evie.tasks.web",
  version: 1,
  rpcGroups: [TasksWebRpcGroup],
  rightPanelSurfaces: [
    {
      id: "tasks",
      label: msg("Tasks"),
      description: msg("Every view in one tab, with its switches on top."),
      shortcut: "K",
      icon: ListTodoIcon,
      load: () => import("./ui/TasksPanel.tsx"),
    },
    // One entry per Tasks view, each without the switches' header. Letters free of core's.
    {
      id: "tasks.mine",
      label: msg("My tasks"),
      description: msg("Your own tasks, with the week on top."),
      shortcut: "Y",
      icon: UserIcon,
      load: () =>
        import("./ui/TasksPanel.tsx").then((module) => ({ default: module.MyTasksPanel })),
    },
    {
      id: "tasks.workers",
      label: msg("Worker tasks"),
      description: msg("The tasks your workers do."),
      shortcut: "W",
      icon: BotIcon,
      load: () =>
        import("./ui/TasksPanel.tsx").then((module) => ({ default: module.WorkerTasksPanel })),
    },
  ],
  routes: [
    { id: "tasks", path: "/tasks", load: () => import("./ui/TasksRoute.tsx") },
    { id: "workers", path: "/workers", load: () => import("./ui/AgentsRoute.tsx") },
    { id: "agents", path: "/agents", load: () => import("./ui/AgentsRedirectRoute.tsx") },
  ],
  navigation: [
    {
      id: "tasks",
      label: msg("Tasks"),
      path: "/tasks",
      order: 20,
      icon: ListTodoIcon,
      accessory: NavigationRunCounts,
    },
    {
      id: "agents",
      label: msg("Workers"),
      path: "/workers",
      order: 30,
      icon: BotIcon,
      placement: "footer",
    },
  ],
});
