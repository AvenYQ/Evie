import { lazy, Suspense } from "react";
import { BotIcon, ListTodoIcon, UserIcon } from "lucide-react";
import { msg } from "gt-react";

// The pure host module, not the web extension API: the product entry imports
// this file while the connection runtime is still initializing, so nothing here
// may reach web state at module load. The UI below loads on first render.
import {
  defineExperimentalWebFeature,
  type ExperimentalWebNotificationCardProps,
  type ExperimentalWebThreadAccessoryProps,
} from "../../../apps/web/src/product/WebFeature.ts";
import { RememberedBotChatsHold } from "./bots/rememberedBotChats.ts";
import { useShowSidebarBots } from "../../../apps/web/src/product/sidebarBotsVisibility.ts";
import { TasksWebRpcGroup } from "./rpc/tasksRpcGroup.ts";

const LazyNavigationRunCounts = lazy(() =>
  import("./ui/TaskNavigationRunCounts.tsx").then((module) => ({
    default: module.TaskNavigationRunCounts,
  })),
);
const LazyThreadRunCounts = lazy(() =>
  import("./ui/TaskThreadRunCounts.tsx").then((module) => ({
    default: module.TaskThreadRunCounts,
  })),
);
const LazyThreadSeen = lazy(() =>
  import("./ui/TaskThreadRunCounts.tsx").then((module) => ({
    default: module.TaskThreadSeen,
  })),
);

// The thread menu asks synchronously, so its bot module loads with the Bots section, which
// every sidebar shows. Until then the menu simply has no bot entry.
let botMenu: typeof import("./bots/botMenu.ts") | undefined;
const LazySidebarBots = lazy(() =>
  Promise.all([import("./bots/Bots.tsx"), import("./bots/botMenu.ts")]).then(([bots, menu]) => {
    botMenu = menu;
    return { default: bots.SidebarBots };
  }),
);

// The composer's `@` asks synchronously too; an open composer loads this module and the list.
let botRecipients: typeof import("./bots/botRecipients.ts") | undefined;
function subscribeBotRecipients(
  environmentId: ExperimentalWebThreadAccessoryProps["environmentId"],
  onChange: () => void,
) {
  if (botRecipients !== undefined) {
    return botRecipients.subscribeBotRecipients(environmentId, onChange);
  }
  let stop: (() => void) | undefined;
  let stopped = false;
  void import("./bots/botRecipients.ts").then((module) => {
    botRecipients = module;
    if (stopped) return;
    stop = module.subscribeBotRecipients(environmentId, onChange);
    onChange();
  });
  return () => {
    stopped = true;
    stop?.();
  };
}

const LazyBotHeader = lazy(() =>
  import("./bots/Bots.tsx").then((module) => ({ default: module.BotHeader })),
);

const LazyBotMentionNotificationCard = lazy(() =>
  import("./bots/BotMentionNotificationCard.tsx").then((module) => ({
    default: module.BotMentionNotificationCard,
  })),
);

function BotMentionNotificationCardSlot(props: ExperimentalWebNotificationCardProps) {
  return (
    <Suspense fallback={null}>
      <LazyBotMentionNotificationCard {...props} />
    </Suspense>
  );
}

function SidebarBots() {
  const [shown] = useShowSidebarBots();
  if (!shown) return null;
  return (
    <Suspense fallback={<RememberedBotChatsHold />}>
      <LazySidebarBots />
    </Suspense>
  );
}

function NavigationRunCounts() {
  return (
    <Suspense fallback={null}>
      <LazyNavigationRunCounts />
    </Suspense>
  );
}

/**
 * The open chat's run counts after its title; nothing while it has none. Being mounted only
 * for the open chat, it also marks the chat's finished runs seen when the person leaves.
 */
function ChatHeaderRunCounts(props: ExperimentalWebThreadAccessoryProps) {
  return (
    <Suspense fallback={null}>
      <LazyThreadRunCounts {...props} fallback={null} />
      <LazyThreadSeen {...props} />
      <LazyBotHeader {...props} />
    </Suspense>
  );
}

/**
 * Trusted build-time registration for the bundled first-party Tasks & Bots UI.
 * Automations, schedule reminders, and instruction updates stay unregistered until Batch 4.
 */
export const TASKS_WEB_FEATURE = defineExperimentalWebFeature({
  id: "evie.tasks.web",
  version: 1,
  rpcGroups: [TasksWebRpcGroup],
  chatHeaderAccessory: ChatHeaderRunCounts,
  threadActions: (thread) => botMenu?.botThreadActions(thread) ?? [],
  composerRecipients: (context) => botRecipients?.botComposerRecipients(context) ?? [],
  subscribeComposerRecipients: subscribeBotRecipients,
  notificationCard: {
    kinds: ["bot_mention"],
    component: BotMentionNotificationCardSlot,
  },
  sidebarSection: SidebarBots,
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
    { id: "bots", path: "/bots", load: () => import("./bots/BotPage.tsx") },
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
