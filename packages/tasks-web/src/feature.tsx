import { lazy, Suspense } from "react";
import { BotIcon } from "lucide-react";
import { msg } from "gt-react";

// The pure host module, not the web extension API: the product entry imports
// this file while the connection runtime is still initializing, so nothing here
// may reach web state at module load. The UI below loads on first render.
import {
  defineExperimentalWebFeature,
  type ExperimentalWebNotificationCardProps,
  type ExperimentalWebPeerExchangeCardProps,
  type ExperimentalWebSubagentAvatarProps,
  type ExperimentalWebSubagentCardProps,
  type ExperimentalWebSubagentFooterProps,
  type ExperimentalWebThreadAccessoryProps,
} from "../../../apps/web/src/product/WebFeature.ts";
import { RememberedBotChatsHold } from "./bots/rememberedBotChats.ts";
import { TasksWebRpcGroup } from "./rpc/tasksRpcGroup.ts";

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

const LazyBotCollaborationStrip = lazy(() =>
  import("./bots/BotCollaborationStrip.tsx").then((module) => ({
    default: module.BotCollaborationStrip,
  })),
);

function BotCollaborationStripSlot(props: ExperimentalWebThreadAccessoryProps) {
  return (
    <Suspense fallback={null}>
      <LazyBotCollaborationStrip {...props} />
    </Suspense>
  );
}

const LazyBotTimelineLiveFooter = lazy(() =>
  import("./bots/BotCollaborationStrip.tsx").then((module) => ({
    default: module.BotTimelineLiveFooter,
  })),
);

function BotTimelineLiveFooterSlot(props: ExperimentalWebThreadAccessoryProps) {
  return (
    <Suspense fallback={null}>
      <LazyBotTimelineLiveFooter {...props} />
    </Suspense>
  );
}

const LazyBotPeerExchangeCard = lazy(() =>
  import("./bots/BotPeerExchangeCard.tsx").then((module) => ({
    default: module.BotPeerExchangeCard,
  })),
);

function BotPeerExchangeCardSlot(props: ExperimentalWebPeerExchangeCardProps) {
  return (
    <Suspense fallback={null}>
      <LazyBotPeerExchangeCard {...props} />
    </Suspense>
  );
}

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

const LazyBotSubagentAvatar = lazy(() =>
  import("./bots/BotSubagentCard.tsx").then((module) => ({
    default: module.BotSubagentAvatar,
  })),
);

function BotSubagentAvatarSlot(props: ExperimentalWebSubagentAvatarProps) {
  return (
    <Suspense fallback={<span className="inline-flex size-6 shrink-0" />}>
      <LazyBotSubagentAvatar {...props} />
    </Suspense>
  );
}

const LazyBotSubagentCard = lazy(() =>
  import("./bots/BotSubagentCard.tsx").then((module) => ({
    default: module.BotSubagentTimelineCard,
  })),
);

function BotSubagentCardSlot(props: ExperimentalWebSubagentCardProps) {
  return (
    <Suspense fallback={null}>
      <LazyBotSubagentCard {...props} />
    </Suspense>
  );
}

const LazyBotSubagentFooter = lazy(() =>
  import("./bots/BotSubagentCard.tsx").then((module) => ({
    default: module.BotSubagentFooter,
  })),
);

function BotSubagentFooterSlot(props: ExperimentalWebSubagentFooterProps) {
  return (
    <Suspense fallback={null}>
      <LazyBotSubagentFooter {...props} />
    </Suspense>
  );
}

function SidebarBots() {
  return (
    <Suspense fallback={<RememberedBotChatsHold />}>
      <LazySidebarBots />
    </Suspense>
  );
}

/**
 * The open chat's run counts after its title and the bot identity pill on bot chats.
 */
function ChatHeaderRunCounts(props: ExperimentalWebThreadAccessoryProps) {
  return (
    <Suspense fallback={null}>
      <LazyThreadSeen {...props} />
      <LazyBotHeader {...props} fallback={<LazyThreadRunCounts {...props} fallback={null} />} />
    </Suspense>
  );
}

/**
 * Trusted build-time registration for Evie's first-party Bots UI.
 * Tasks & Workers navigation and right-panel tabs stay hidden in UI while keeping backend routes intact.
 */
export const TASKS_WEB_FEATURE = defineExperimentalWebFeature({
  id: "evie.tasks.web",
  version: 1,
  rpcGroups: [TasksWebRpcGroup],
  chatHeaderAccessory: ChatHeaderRunCounts,
  chatSubheader: BotCollaborationStripSlot,
  timelineFooter: BotTimelineLiveFooterSlot,
  peerExchangeCard: BotPeerExchangeCardSlot,
  threadActions: (thread) => botMenu?.botThreadActions(thread) ?? [],
  composerRecipients: (context) => botRecipients?.botComposerRecipients(context) ?? [],
  subscribeComposerRecipients: subscribeBotRecipients,
  notificationCard: {
    kinds: ["bot_mention", "task_agent_run"],
    component: BotMentionNotificationCardSlot,
  },
  subagentCard: {
    avatar: BotSubagentAvatarSlot,
    card: BotSubagentCardSlot,
    footer: BotSubagentFooterSlot,
  },
  sidebarSection: SidebarBots,
  rightPanelSurfaces: [
    {
      id: "bot.inspector",
      label: msg("Bot"),
      description: msg("Overview, tasks, routines, memory, files, and SOUL.md for this bot."),
      shortcut: "O",
      icon: BotIcon,
      load: () => import("./bots/BotInspectorPanel.tsx"),
    },
  ],
  routes: [
    { id: "tasks", path: "/tasks", load: () => import("./ui/TasksRoute.tsx") },
    { id: "workers", path: "/workers", load: () => import("./ui/AgentsRoute.tsx") },
    { id: "agents", path: "/agents", load: () => import("./ui/AgentsRedirectRoute.tsx") },
    { id: "bots", path: "/bots", load: () => import("./bots/BotPage.tsx") },
    { id: "rooms", path: "/rooms", load: () => import("./bots/rooms/BotRoomsRoute.tsx") },
    {
      id: "prompt-apps",
      path: "/prompt-apps",
      load: () => import("./promptApps/PromptAppsRoute.tsx"),
    },
  ],
  navigation: [],
});
