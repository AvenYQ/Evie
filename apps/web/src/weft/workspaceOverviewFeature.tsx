import { msg } from "gt-react";
import { ActivityIcon, CheckCircle2Icon, ListTodoIcon } from "lucide-react";
import { lazy, Suspense } from "react";

// Pure feature manifest: `productEntry.ts` imports this module while the connection runtime is
// still initializing, so nothing here may import web state or stores at module load.
import { defineExperimentalWebFeature } from "../product/WebFeature";

const LazyOverviewNavAccessory = lazy(() =>
  import("./WorkspaceNavAccessories").then((module) => ({
    default: module.OverviewNavAccessory,
  })),
);

const LazyTodosNavAccessory = lazy(() =>
  import("./WorkspaceNavAccessories").then((module) => ({
    default: module.TodosNavAccessory,
  })),
);

function OverviewNavAccessorySlot() {
  return (
    <Suspense fallback={null}>
      <LazyOverviewNavAccessory />
    </Suspense>
  );
}

function TodosNavAccessorySlot() {
  return (
    <Suspense fallback={null}>
      <LazyTodosNavAccessory />
    </Suspense>
  );
}

/**
 * Evie's global top sidebar navigation: three device-agnostic task status views
 * ("In Progress", "Todos", "Completed") above the Bots section and device project tree.
 */
export const EVIE_WORKSPACE_WEB_FEATURE = defineExperimentalWebFeature({
  id: "evie.workspace",
  version: 1,
  routes: [
    {
      id: "overview",
      path: "/overview",
      load: () => import("./WorkspaceOverviewPage"),
    },
    {
      id: "todos",
      path: "/todos",
      load: () => import("./WorkspaceTodosPage"),
    },
    {
      id: "done",
      path: "/done",
      load: () => import("./WorkspaceDonePage"),
    },
  ],
  navigation: [
    {
      id: "overview",
      label: msg("In Progress"),
      path: "/overview",
      order: 10,
      icon: ActivityIcon,
      accessory: OverviewNavAccessorySlot,
    },
    {
      id: "todos",
      label: msg("Todos"),
      path: "/todos",
      order: 20,
      icon: ListTodoIcon,
      accessory: TodosNavAccessorySlot,
    },
    {
      id: "done",
      label: msg("Completed"),
      path: "/done",
      order: 30,
      icon: CheckCircle2Icon,
    },
  ],
});
