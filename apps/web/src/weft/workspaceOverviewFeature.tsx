import { msg } from "gt-react";
import { ActivityIcon, FolderOpenIcon, ListTodoIcon } from "lucide-react";
import { lazy, Suspense } from "react";

// Pure feature manifest: `productEntry.ts` imports this module while the connection runtime is
// still initializing, so nothing here may import web state or stores at module load.
import {
  defineExperimentalWebFeature,
  type ExperimentalWebThreadAccessoryProps,
} from "../product/WebFeature";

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

const LazyThreadRecapCard = lazy(() =>
  import("./ThreadRecapCard").then((module) => ({
    default: module.ThreadRecapCard,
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

function ThreadRecapCardSlot(props: ExperimentalWebThreadAccessoryProps) {
  return (
    <Suspense fallback={null}>
      <LazyThreadRecapCard key={`${props.environmentId}:${props.threadId}`} {...props} />
    </Suspense>
  );
}

/**
 * Evie's global top sidebar navigation: unified In Progress / Completed workbench ("In Progress")
 * and "Todos" above the Bots section and device project tree. `/done` stays routed directly to the
 * unified workbench on the Completed tab so bookmarks and deep links continue to work.
 */
export const EVIE_WORKSPACE_WEB_FEATURE = defineExperimentalWebFeature({
  id: "evie.workspace",
  version: 1,
  timelineFooter: ThreadRecapCardSlot,
  rightPanelSurfaces: [
    {
      id: "evie.thread.resources",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Evie feature surface label kept outside upstream GT catalogs.
      label: "Outputs",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Evie feature surface description kept outside upstream GT catalogs.
      description: "Modified files, local URLs, web sources, and attachments from this thread.",
      shortcut: "R",
      icon: FolderOpenIcon,
      load: () => import("./ThreadResourcesPanel"),
    },
  ],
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
  ],
});
