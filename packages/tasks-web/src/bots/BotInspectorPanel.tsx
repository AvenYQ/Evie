import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  CircleIcon,
  ExternalLinkIcon,
  FileTextIcon,
  PlayIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_RUNTIME_MODE } from "@t3tools/contracts/providerPolicy";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import {
  BOT_MEMORY_CONTEXT_BUDGET,
  BOTS_RPC_METHODS,
  TASKS_RPC_METHODS,
  botMemoryContext,
  sameTaskStatus,
  type Bot,
  type BotMemory,
  type BotMemoryMode,
  type BotMemoryProposal,
  type BotMemoryScope,
  type BotSubagentRunSummary,
  type TaskAgentRun,
} from "@t3tools/tasks-contracts/v1";
import type { ExperimentalWebRightPanelSurfaceProps } from "../../../../apps/web/src/product/WebFeature.ts";
import {
  useProjects,
  useQuietThreadShell,
  useServerConfigs,
} from "../../../../apps/web/src/state/entities.ts";
import {
  isPrivateBotWorkspaceProject,
  useSidebarProjectClaims,
} from "../../../../apps/web/src/product/sidebarProjectClaims.ts";
import { useEnvironment } from "../../../../apps/web/src/state/environments.ts";
import { useEnvironmentScope } from "../../../../apps/web/src/state/session.ts";
import { serverEnvironment } from "../../../../apps/web/src/state/server.ts";
import { useEnvironmentQuery } from "../../../../apps/web/src/state/query.ts";
import { useProjectPathSearch } from "../../../../apps/web/src/state/queries.ts";
import { useAtomCommand } from "../../../../apps/web/src/state/use-atom-command.ts";
import { useClientSettings } from "../../../../apps/web/src/hooks/useSettings.ts";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import { runtimeModeConfig } from "../../../../apps/web/src/components/chat/runtimeModeConfig.ts";
import { scheduleLabel } from "../../../../apps/web/src/components/settings/scheduledTasksSettings.logic.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Switch } from "../../../../apps/web/src/components/ui/switch.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { cn, randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import { BotStageSizeControl } from "./BotChatStageHeader.tsx";
import { botStatusToAvatarState, resolveBotAvatarConfig } from "./avatar/avatarCatalog.ts";
import {
  botPage,
  botsChanged,
  errorReason,
  notifyBotMemorySync,
  subscribeBotMemorySync,
  useBots,
  useBotStatus,
} from "./botData.tsx";
import {
  resolveUnstartedBlockedReason,
  useBotCollaborations,
  useBotTasksSnapshot,
  type BotCollaborationItem,
} from "./botCollaborations.ts";
import { openBotConversation } from "./botConversationStore.ts";
import {
  isBotSubagentRunActive,
  mergeBotBackgroundRuns,
  resolveBotSubagentRunTitle,
  useBotSubagentRuns,
} from "./botSubagentRuns.ts";
import { BotMountedFolders, countExtraMountedFolders } from "./BotMountedFolders.tsx";
import { BotConsultPopover } from "./BotConsultPopover.tsx";
import { BotMemoryToolsBar } from "./BotMemoryToolsBar.tsx";
import { formatBotMemoryMarkdown } from "./botWorkbenchPref.ts";
import {
  filterBotWorkbenchTasks,
  isTaskCompletedStatus,
  matchesFileCategory,
  nextToggledTaskStatus,
  splitFilePath,
  splitTaskTagsAndBots,
  type WorkbenchFileCategory,
  type WorkbenchTaskFilter,
  type WorkbenchTaskItem,
} from "./botWorkbenchHelpers.ts";

type CockpitTab = "overview" | "tasks" | "memory" | "materials";

export default function BotInspectorPanel({
  environmentId,
  threadId,
}: ExperimentalWebRightPanelSurfaceProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const { bots, loaded } = useBots(environmentId);
  const bot = useMemo(
    () => bots.find((candidate) => candidate.threadId === threadId) ?? null,
    [bots, threadId],
  );

  if (!loaded && bot === null) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-[13px] text-muted-foreground">
        {gt`Loading bot cockpit...`}
      </div>
    );
  }

  if (bot === null) {
    return (
      <div
        data-testid="bot-inspector-empty"
        className="flex h-full flex-col items-center justify-center gap-3 bg-sidebar/45 p-6 text-center text-[13px] antialiased"
      >
        <div className="flex size-12 items-center justify-center rounded-xl bg-muted/70 text-muted-foreground">
          <BotIcon aria-hidden className="size-6" />
        </div>
        <div className="max-w-xs space-y-1">
          <p className="text-[13px] font-semibold text-foreground">{gt`Not a bot conversation`}</p>
          <p className="text-[11.5px] leading-[1.45] text-muted-foreground">
            {gt`Turn this thread into a dedicated bot with its own avatar, memory, tasks, and schedules, or create a new bot.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void navigate(botPage(environmentId, { thread: threadId }))}
          >
            {gt`Turn into bot`}
          </Button>
          <Button size="sm" onClick={() => void navigate(botPage(environmentId))}>
            {gt`New bot`}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <BotCockpitContent key={bot.agent.id} environmentId={environmentId} bot={bot} bots={bots} />
  );
}

interface CachedBotMemory {
  readonly entries: ReadonlyArray<BotMemory>;
  readonly proposals: ReadonlyArray<BotMemoryProposal>;
}

const botMemoryCache = new Map<string, CachedBotMemory>();
const MAX_BOT_MEMORY_CACHE = 48;

function writeBotMemoryCache(key: string, value: CachedBotMemory) {
  if (botMemoryCache.size >= MAX_BOT_MEMORY_CACHE && !botMemoryCache.has(key)) {
    const oldest = botMemoryCache.keys().next().value;
    if (oldest !== undefined) botMemoryCache.delete(oldest);
  }
  botMemoryCache.set(key, value);
}

export function invalidateBotMemoryCache(environmentId: EnvironmentId, agentId: string) {
  botMemoryCache.delete(`${environmentId}:${agentId}`);
}

export function invalidateAllBotMemoryCaches(environmentId: EnvironmentId) {
  const prefix = `${environmentId}:`;
  for (const key of botMemoryCache.keys()) {
    if (key.startsWith(prefix)) botMemoryCache.delete(key);
  }
}

function useBotMemoryLive(environmentId: EnvironmentId, bot: Bot) {
  const client = readTasksWebClient(environmentId).bots;
  const thread = useQuietThreadShell(scopeThreadRef(environmentId, bot.threadId));
  const cacheKey = `${environmentId}:${bot.agent.id}`;
  const cached = botMemoryCache.get(cacheKey);
  const [memoryState, setMemoryState] = useState<{
    readonly key: string;
    readonly entries: ReadonlyArray<BotMemory>;
    readonly proposals: ReadonlyArray<BotMemoryProposal>;
    readonly loaded: boolean;
  }>(() => ({
    key: cacheKey,
    entries: cached?.entries ?? [],
    proposals: cached?.proposals ?? [],
    loaded: cached !== undefined,
  }));

  const reload = useCallback(async () => {
    const [nextEntries, nextProposals] = await Promise.all([
      client.memory({ agentId: bot.agent.id }).catch(() => [] as ReadonlyArray<BotMemory>),
      client
        .proposals({ agentId: bot.agent.id })
        .catch(() => [] as ReadonlyArray<BotMemoryProposal>),
    ]);
    writeBotMemoryCache(cacheKey, { entries: nextEntries, proposals: nextProposals });
    setMemoryState({
      key: cacheKey,
      entries: nextEntries,
      proposals: nextProposals,
      loaded: true,
    });
  }, [cacheKey, client, bot.agent.id]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes memories and proposals when bot mounts, turns finish, or sibling card mutates proposals
  useEffect(() => {
    let active = true;
    const fetchLatest = () => {
      void Promise.all([
        client.memory({ agentId: bot.agent.id }).catch(() => [] as ReadonlyArray<BotMemory>),
        client
          .proposals({ agentId: bot.agent.id })
          .catch(() => [] as ReadonlyArray<BotMemoryProposal>),
      ]).then(([nextEntries, nextProposals]) => {
        if (!active) return;
        writeBotMemoryCache(cacheKey, { entries: nextEntries, proposals: nextProposals });
        setMemoryState({
          key: cacheKey,
          entries: nextEntries,
          proposals: nextProposals,
          loaded: true,
        });
      });
    };
    fetchLatest();
    const stopSync = subscribeBotMemorySync(environmentId, bot.agent.id, fetchLatest);
    return () => {
      active = false;
      stopSync();
    };
  }, [
    cacheKey,
    client,
    environmentId,
    bot.agent.id,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refresh after turns finish
    thread?.latestRun?.runId,
    thread?.latestRun?.status,
  ]);

  const entries = memoryState.key === cacheKey ? memoryState.entries : (cached?.entries ?? []);
  const proposals =
    memoryState.key === cacheKey ? memoryState.proposals : (cached?.proposals ?? []);
  const loaded = memoryState.key === cacheKey ? memoryState.loaded : cached !== undefined;

  return { entries, proposals, loading: !loaded, reload };
}

export function BotCockpitContent({
  environmentId,
  bot,
  bots: botsProp,
  initialCollaborations,
  initialSubagentRuns,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly bots?: ReadonlyArray<Bot>;
  readonly initialCollaborations?: ReadonlyArray<BotCollaborationItem>;
  readonly initialSubagentRuns?: ReadonlyArray<BotSubagentRunSummary>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { bots: liveBots } = useBots(environmentId);
  const allBots = botsProp ?? liveBots;
  const botsByAgentId = useMemo(() => {
    const map = new Map<string, Bot>();
    map.set(bot.agent.id, bot);
    for (const entry of allBots) {
      map.set(entry.agent.id, entry);
    }
    return map;
  }, [bot, allBots]);
  const status = useBotStatus(environmentId, bot);
  const avatarState = botStatusToAvatarState(status.label?.kind);
  const resolvedAvatar = resolveBotAvatarConfig(bot.agent.id, bot.appearance);

  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const projectClaims = useSidebarProjectClaims();
  const scratchWorkspaceRoot = serverConfigs.get(environmentId)?.scratchWorkspaceRoot;
  const project = useMemo(
    () =>
      projects.find(
        (entry) => entry.environmentId === environmentId && entry.id === bot.projectId,
      ) ?? null,
    [projects, environmentId, bot.projectId],
  );
  const isScratchWorkspace = project !== null && isScratchProject(project, scratchWorkspaceRoot);
  const isPrivateWorkspace =
    project !== null &&
    !isScratchWorkspace &&
    (bot.privateWorkspace === true ||
      isPrivateBotWorkspaceProject(project, projectClaims, scratchWorkspaceRoot));
  const displayProjectTitle =
    project === null ? null : isScratchWorkspace ? gt`General sandbox` : project.title;
  const mountedFolderCount = isScratchWorkspace
    ? 0
    : countExtraMountedFolders(project?.trackedFolders);

  const [tab, setTab] = useState<CockpitTab>("overview");
  const [focusSoulOnMaterials, setFocusSoulOnMaterials] = useState(false);
  const [extracting, setExtracting] = useState(false);

  const tasksLive = useBotTasksSnapshot(environmentId, bot);
  const subagentRunsLive = useBotSubagentRuns(environmentId, bot);
  const subagentRuns =
    initialSubagentRuns !== undefined && subagentRunsLive.runs.length === 0
      ? initialSubagentRuns
      : subagentRunsLive.runs;
  const collaborationsLive = useBotCollaborations(environmentId, bot, {
    bots: allBots,
    tasks: tasksLive.tasks,
    runs: tasksLive.peerLookupRuns,
  });
  const collaborations =
    initialCollaborations !== undefined && collaborationsLive.items.length === 0
      ? initialCollaborations
      : collaborationsLive.items;
  const memoryLive = useBotMemoryLive(environmentId, bot);
  const scheduledQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const botSchedules = useMemo(
    () => (scheduledQuery.data?.tasks ?? []).filter((task) => task.threadId === bot.threadId),
    [scheduledQuery.data, bot.threadId],
  );
  const scheduleTimeZone = scheduledQuery.data?.timeZone;

  const openTaskCount = useMemo(
    () => tasksLive.tasks.filter((task) => !isTaskCompletedStatus(task.status)).length,
    [tasksLive.tasks],
  );
  const activeSubagentCount = useMemo(
    () => subagentRuns.filter((run) => isBotSubagentRunActive(run.status)).length,
    [subagentRuns],
  );
  const tasksBadgeCount = openTaskCount + activeSubagentCount;
  const proposalCount = memoryLive.proposals.length;

  const client = readTasksWebClient(environmentId).bots;
  const canExtract = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.extract);

  const handleExtractMemory = async () => {
    if (!canExtract || extracting) return;
    if (bot.memoryMode === "agent") {
      toastManager.add({
        type: "warning",
        title: gt`Switch to Evie memory first to extract facts`,
      });
      return;
    }
    setExtracting(true);
    try {
      await client.extract({ agentId: bot.agent.id, requestId: randomUUID() });
      toastManager.add({
        type: "success",
        title: gt`Queued memory extraction in ${{ name: bot.agent.name }}'s chat`,
      });
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't extract memories`,
        description: errorReason(cause, gt),
      });
    } finally {
      setExtracting(false);
    }
  };

  const tabs: ReadonlyArray<{
    readonly id: CockpitTab;
    readonly label: string;
    readonly badge?: number;
    readonly badgeTone?: "amber" | "muted";
  }> = [
    { id: "overview", label: gt`Overview` },
    {
      id: "tasks",
      label: gt`Tasks`,
      ...(tasksBadgeCount > 0 ? { badge: tasksBadgeCount, badgeTone: "muted" as const } : {}),
    },
    {
      id: "memory",
      label: gt({ context: "bot memory" })`Memory`,
      ...(proposalCount > 0 ? { badge: proposalCount, badgeTone: "amber" as const } : {}),
    },
    { id: "materials", label: gt`Files & Setup` },
  ];

  return (
    <div
      data-testid="bot-inspector-panel"
      className="flex h-full min-h-0 flex-col bg-sidebar/45 text-[13px] leading-[1.45] text-foreground antialiased"
    >
      {/* Calm, Minimal Grok-Bot-Style Centered Identity Header */}
      <div className="relative shrink-0 overflow-hidden border-b border-border/55 px-4 pt-3">
        <div
          aria-hidden
          style={{
            background: `radial-gradient(circle at 50% 18%, ${resolvedAvatar.color}1e 0%, transparent 66%)`,
          }}
          className="pointer-events-none absolute inset-0"
        />
        <div className="relative flex items-center justify-end gap-1">
          <BotConsultPopover environmentId={environmentId} bot={bot} />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Open Bot Studio`}
                  onClick={() => void navigate(botPage(environmentId, { bot: bot.agent.id }))}
                >
                  <SettingsIcon className="size-3.5 text-muted-foreground" />
                </Button>
              }
            />
            <TooltipPopup side="bottom">{gt`Bot Studio`}</TooltipPopup>
          </Tooltip>
        </div>
        <div className="relative -mt-1 flex flex-col items-center pb-3 text-center">
          <BotAvatar
            botId={bot.agent.id}
            appearance={bot.appearance}
            size={52}
            state={avatarState}
            live
            interactive
            brushable
          />
          <div className="mt-2 flex max-w-full items-center justify-center gap-1.5">
            <h3 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              {bot.agent.name}
            </h3>
            {status.label !== null && status.label.kind !== "draft" ? (
              <span
                className={cn(
                  "shrink-0 rounded-full bg-muted/80 px-1.5 py-0.5 text-[11px] font-medium",
                  status.label.className,
                )}
              >
                {m(status.label.label)}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 max-w-full truncate text-[12px] text-muted-foreground">
            {bot.agent.config.role || gt`Personal assistant`}
          </p>
        </div>

        {/* Clean Grok-Bot-Style Centered Underline Tab Bar: Overview · Tasks · Memory · Files & Setup */}
        <div
          role="tablist"
          aria-label={gt`Bot cockpit sections`}
          className="relative flex items-center justify-center gap-5"
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`bot-inspector-tab-${item.id}`}
                onClick={() => {
                  setTab(item.id);
                  if (item.id !== "materials") setFocusSoulOnMaterials(false);
                }}
                className={cn(
                  "relative inline-flex cursor-pointer items-center gap-1.5 pb-2.5 pt-0.5 text-[12px] font-medium transition-colors",
                  active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="truncate">{item.label}</span>
                {item.badge !== undefined ? (
                  <span
                    className={cn(
                      "inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums",
                      item.badgeTone === "amber"
                        ? "bg-amber-500 text-white"
                        : active
                          ? "bg-foreground/10 text-foreground"
                          : "bg-foreground/8 text-muted-foreground",
                    )}
                  >
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                ) : null}
                {active ? (
                  <span
                    aria-hidden
                    className="absolute right-0 bottom-0 left-0 h-[1.5px] rounded-full bg-foreground"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4">
        {tab === "overview" ? (
          <OverviewTab
            environmentId={environmentId}
            bot={bot}
            collaborations={collaborations}
            subagentRuns={subagentRuns}
            projectTitle={displayProjectTitle}
            isPrivateWorkspace={isPrivateWorkspace}
            mountedFolderCount={mountedFolderCount}
            proposals={memoryLive.proposals}
            onReloadMemory={memoryLive.reload}
            onGoToTab={(nextTab, options) => {
              setFocusSoulOnMaterials(options?.focusSoul === true);
              setTab(nextTab);
            }}
          />
        ) : null}

        {tab === "tasks" ? (
          <TasksAndRoutinesTab
            environmentId={environmentId}
            bot={bot}
            botsByAgentId={botsByAgentId}
            tasks={tasksLive.tasks}
            runs={tasksLive.runs}
            subagentRuns={subagentRuns}
            tasksLoading={tasksLive.loading}
            schedules={botSchedules}
            scheduleTimeZone={scheduleTimeZone}
            schedulesLoading={scheduledQuery.isPending}
            onReloadTasks={tasksLive.reload}
          />
        ) : null}

        {tab === "memory" ? (
          <MemoryTab
            environmentId={environmentId}
            bot={bot}
            entries={memoryLive.entries}
            proposals={memoryLive.proposals}
            loading={memoryLive.loading}
            extracting={extracting}
            canExtract={canExtract}
            onExtractMemory={() => void handleExtractMemory()}
            onReload={memoryLive.reload}
          />
        ) : null}

        {tab === "materials" ? (
          <MaterialsAndSoulTab
            environmentId={environmentId}
            bot={bot}
            projectTitle={displayProjectTitle}
            projectRoot={project?.workspaceRoot ?? null}
            isPrivateWorkspace={isPrivateWorkspace}
            isScratchWorkspace={isScratchWorkspace}
            focusSoul={focusSoulOnMaterials}
            onConsumedFocusSoul={() => setFocusSoulOnMaterials(false)}
          />
        ) : null}
      </div>
    </div>
  );
}

function OverviewTab({
  environmentId,
  bot,
  collaborations,
  subagentRuns,
  projectTitle,
  isPrivateWorkspace,
  mountedFolderCount,
  proposals,
  onReloadMemory,
  onGoToTab,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly collaborations: ReadonlyArray<BotCollaborationItem>;
  readonly subagentRuns: ReadonlyArray<BotSubagentRunSummary>;
  readonly projectTitle: string | null;
  readonly isPrivateWorkspace: boolean;
  readonly mountedFolderCount: number;
  readonly proposals: ReadonlyArray<BotMemoryProposal>;
  readonly onReloadMemory: () => Promise<void>;
  readonly onGoToTab: (tab: CockpitTab, options?: { readonly focusSoul?: boolean }) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const isZh = useIsZhLocale();
  const navigate = useNavigate();
  const client = readTasksWebClient(environmentId);
  const canWriteMemory = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.remember,
  );

  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId as ThreadId),
    [environmentId, bot.threadId],
  );
  const openThread = useRightPanelStore((state) => state.openThread);

  const [proposalBusy, setProposalBusy] = useState(false);

  const skills = bot.agent.config.skills ?? [];
  const runtimeMode = bot.agent.config.runtimeMode ?? DEFAULT_RUNTIME_MODE;

  const handleProposalAction = async (proposal: BotMemoryProposal, accept: boolean) => {
    if (!canWriteMemory || proposalBusy) return;
    setProposalBusy(true);
    try {
      if (accept) {
        await client.bots.acceptProposal({ agentId: bot.agent.id, id: proposal.id });
      } else {
        await client.bots.rejectProposal({ agentId: bot.agent.id, id: proposal.id });
      }
      invalidateBotMemoryCache(environmentId, bot.agent.id);
      await onReloadMemory();
      notifyBotMemorySync(environmentId, bot.agent.id);
    } catch (cause) {
      invalidateBotMemoryCache(environmentId, bot.agent.id);
      void onReloadMemory();
      notifyBotMemorySync(environmentId, bot.agent.id);
      toastManager.add({
        type: "error",
        title: gt`Memory action failed`,
        description: errorReason(cause, gt),
      });
    } finally {
      setProposalBusy(false);
    }
  };

  const topProposal = proposals[0] ?? null;

  return (
    <div className="flex flex-col gap-4">
      {/* 1. Conditional Memory Proposal Signal (0 height when calm) */}
      {topProposal !== null ? (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-500/30 bg-amber-500/8 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-foreground">
              {proposals.length > 1
                ? gt`Suggested memories (${{ count: proposals.length }})`
                : gt`Suggested memory`}
            </span>
            {proposals.length > 1 ? (
              <button
                type="button"
                onClick={() => onGoToTab("memory")}
                className="cursor-pointer text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
              >
                {gt`Review all`}
              </button>
            ) : null}
          </div>
          <p className="line-clamp-3 whitespace-pre-wrap text-[13px] leading-[1.45] text-foreground/90">
            {topProposal.text}
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <Button
              size="xs"
              variant="ghost"
              disabled={!canWriteMemory || proposalBusy}
              onClick={() => void handleProposalAction(topProposal, false)}
            >
              {gt`Dismiss`}
            </Button>
            <Button
              size="xs"
              disabled={!canWriteMemory || proposalBusy}
              onClick={() => void handleProposalAction(topProposal, true)}
            >
              {gt`Approve`}
            </Button>
          </div>
        </div>
      ) : null}

      {/* 2. Conditional Bot-to-Bot History (0 height when none) */}
      {collaborations.length > 0 ? (
        <section
          data-testid="bot-overview-collaborations-card"
          className="flex flex-col gap-1.5 rounded-xl border border-border/60 bg-background/80 p-3"
        >
          <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
            <span>{gt`Bot-to-Bot Chats`}</span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11.5px] tabular-nums text-muted-foreground">
              {collaborations.length}
            </span>
          </div>

          <div className="flex flex-col gap-0.5">
            {collaborations.slice(0, 5).map((item) => {
              const isLive = item.status === "live" || item.status === "waiting";
              const canOpen = item.targetThreadId !== null || Boolean(item.pendingTaskBrief);
              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid="bot-overview-collaboration-row"
                  disabled={!canOpen}
                  onClick={() => {
                    if (!canOpen) return;
                    openBotConversation({
                      environmentId,
                      hostThreadId: bot.threadId as ThreadId,
                      targetThreadId: item.targetThreadId,
                      currentBot: bot,
                      peerBot: item.peerBot,
                      peerName: item.peerName,
                      direction: item.direction,
                      pendingTaskBrief: item.pendingTaskBrief,
                      allowedOriginThreadIds: item.allowedOriginThreadIds,
                    });
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-accent/55 disabled:cursor-default disabled:opacity-65"
                >
                  <span className="relative flex size-5 shrink-0 items-center justify-center">
                    {item.peerBot ? (
                      <BotAvatar
                        botId={item.peerBot.agent.id}
                        appearance={item.peerBot.appearance}
                        size={18}
                        state={item.status === "live" ? "working" : "idle"}
                        live={isLive}
                      />
                    ) : (
                      <BotIcon aria-hidden className="size-3.5 text-muted-foreground" />
                    )}
                    {isLive ? (
                      <span
                        aria-hidden
                        className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-sky-500 ring-1 ring-card"
                      />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                    {item.direction === "incoming"
                      ? gt`From ${{ name: item.peerName }}`
                      : item.peerName}
                  </span>
                  {item.updatedAt ? (
                    <span className="shrink-0 text-[11.5px] text-muted-foreground">
                      {formatRelativeTimeLabel(item.updatedAt, m)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 3. Conditional Cross-thread Tasks (0 height when none) */}
      {subagentRuns.length > 0 ? (
        <section
          data-testid="bot-overview-subagent-runs-card"
          className="flex flex-col gap-1.5 rounded-xl border border-border/60 bg-background/80 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
              <span>{gt`Cross-thread tasks`}</span>
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11.5px] tabular-nums text-muted-foreground">
                {subagentRuns.length}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onGoToTab("tasks")}
              className="cursor-pointer text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {gt`All`}
            </button>
          </div>

          <div className="flex flex-col gap-0.5">
            {subagentRuns.slice(0, 5).map((run) => {
              const isRunning = isBotSubagentRunActive(run.status);
              const isFailed = !isRunning && run.status === "failed";
              const isStopped =
                !isRunning && (run.status === "interrupted" || run.status === "cancelled");
              const title = resolveBotSubagentRunTitle(run, bot.agent.name, gt`Cross-thread task`);
              const originLabel = run.originTitle?.trim()
                ? gt`From ${{ name: run.originTitle.trim() }}`
                : gt`From another chat`;
              return (
                <div
                  key={run.childThreadId}
                  data-testid="bot-overview-subagent-run-row"
                  className="flex items-center gap-1 rounded-lg transition-colors hover:bg-accent/55"
                >
                  <button
                    type="button"
                    onClick={() => openThread(threadRef, run.childThreadId)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-1.5 py-1.5 text-left"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        isRunning
                          ? "animate-pulse bg-sky-500"
                          : isFailed
                            ? "bg-destructive"
                            : isStopped
                              ? "bg-muted-foreground/50"
                              : "bg-emerald-500",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-foreground">
                        {title}
                      </span>
                      <span className="block truncate text-[11.5px] text-muted-foreground">
                        {originLabel}
                      </span>
                    </span>
                    {isRunning ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/12 px-1.5 py-0.5 text-[11.5px] font-medium text-sky-600 dark:text-sky-400">
                        <span className="size-1.5 animate-pulse rounded-full bg-sky-500" />
                        {gt`Live`}
                      </span>
                    ) : (
                      <span className="shrink-0 text-[11.5px] text-muted-foreground">
                        {formatRelativeTimeLabel(run.completedAt ?? run.startedAt, m)}
                      </span>
                    )}
                  </button>
                  {!run.originDeleted ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            data-testid="bot-overview-subagent-open-origin"
                            aria-label={gt`Open origin chat`}
                            onClick={() =>
                              void navigate({
                                to: "/$environmentId/$threadId",
                                params: { environmentId, threadId: run.originThreadId },
                              })
                            }
                          >
                            <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                          </Button>
                        }
                      />
                      <TooltipPopup side="top">{gt`Open origin chat`}</TooltipPopup>
                    </Tooltip>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 4. Core Role & Instructions (plain-language summary, zero duplication of sibling tabs) */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[12px] font-medium text-muted-foreground">{gt`Instructions`}</span>
          <button
            type="button"
            onClick={() => onGoToTab("materials", { focusSoul: true })}
            className="cursor-pointer text-[12px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {gt`Edit`}
          </button>
        </div>
        <div className="rounded-xl border border-border/60 bg-background/80 p-3.5">
          <p className="line-clamp-4 whitespace-pre-wrap text-[13px] leading-[1.55] text-foreground/90">
            {bot.agent.config.instructions}
          </p>
          {skills.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-border/45 pt-2.5">
              {skills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full bg-muted/75 px-2 py-0.5 text-[11.5px] text-muted-foreground"
                >
                  {skill}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      {/* 5. Calm Grouped Basics (Apple / Grok Settings rhythm, zero raw paths or jargon) */}
      <section className="flex flex-col gap-2">
        <span className="px-0.5 text-[12px] font-medium text-muted-foreground">
          {gt`Basic settings`}
        </span>
        <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-background/80">
          <button
            type="button"
            onClick={() => onGoToTab("materials")}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/45"
          >
            <span className="shrink-0 text-[13px] text-foreground">{gt`Workspace`}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted-foreground">
              <span className="truncate">{projectTitle ?? gt`General sandbox`}</span>
              {isPrivateWorkspace ? (
                <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.25 text-[11px] font-medium text-primary">
                  {gt({ context: "bot private workspace" })`Private`}
                </span>
              ) : null}
              {mountedFolderCount > 0 ? (
                <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.25 text-[11px] text-muted-foreground">
                  {gt`${{ count: mountedFolderCount }} folders`}
                </span>
              ) : null}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void navigate(botPage(environmentId, { bot: bot.agent.id }))}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/45"
          >
            <span className="shrink-0 text-[13px] text-foreground">{gt`Model`}</span>
            <span className="truncate text-[12.5px] text-muted-foreground">
              {bot.agent.config.modelSelection?.model ?? gt`Default model`}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void navigate(botPage(environmentId, { bot: bot.agent.id }))}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/45"
          >
            <span className="shrink-0 text-[13px] text-foreground">{gt`Permissions`}</span>
            <span className="truncate text-[12.5px] text-muted-foreground">
              {m(runtimeModeConfig[runtimeMode].label)}
            </span>
          </button>

          <div
            data-testid="bot-inspector-display-settings"
            className="flex items-center justify-between gap-3 px-3.5 py-2.5"
          >
            <span className="text-[13px] text-foreground">
              {zhEn(isZh, "顶部悬浮头像", "Floating avatar")}
            </span>
            <BotStageSizeControl />
          </div>
        </div>
      </section>

      {/* 6. Quiet Full Settings Entry */}
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        onClick={() => void navigate(botPage(environmentId, { bot: bot.agent.id }))}
      >
        {gt`Edit avatar & full settings`}
      </Button>
    </div>
  );
}

const WEEKDAY_OPTIONS: ReadonlyArray<{
  readonly value: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  readonly label: string;
}> = [
  { value: 1, label: "一" },
  { value: 2, label: "二" },
  { value: 3, label: "三" },
  { value: 4, label: "四" },
  { value: 5, label: "五" },
  { value: 6, label: "六" },
  { value: 0, label: "日" },
];

const INTERVAL_HOURS = [1, 2, 4, 6, 12] as const;

function TasksAndRoutinesTab({
  environmentId,
  bot,
  botsByAgentId,
  tasks,
  runs,
  subagentRuns,
  tasksLoading,
  schedules,
  scheduleTimeZone,
  schedulesLoading,
  onReloadTasks,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly botsByAgentId: ReadonlyMap<string, Bot>;
  readonly tasks: ReadonlyArray<WorkbenchTaskItem>;
  readonly runs: ReadonlyArray<TaskAgentRun>;
  readonly subagentRuns: ReadonlyArray<BotSubagentRunSummary>;
  readonly tasksLoading: boolean;
  readonly schedules: ReadonlyArray<ScheduledTask>;
  readonly scheduleTimeZone: string | undefined;
  readonly schedulesLoading: boolean;
  readonly onReloadTasks: () => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const environment = useEnvironment(environmentId);
  const client = readTasksWebClient(environmentId);
  const canAssign = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.assign);
  const canMutateTasks = useExperimentalFeatureRpcPermission(
    environmentId,
    TASKS_RPC_METHODS.create,
  );
  const canManageSchedules = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const toggleSchedule = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const runScheduleNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    reportFailure: false,
  });
  const deleteSchedule = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    reportFailure: false,
  });
  const upsertSchedule = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    reportFailure: false,
  });

  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId as ThreadId),
    [environmentId, bot.threadId],
  );
  const openThread = useRightPanelStore((state) => state.openThread);

  // Task queue state
  const [filter, setFilter] = useState<WorkbenchTaskFilter>("open");
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskMode, setTaskMode] = useState<"assign" | "todo">("assign");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskBusy, setTaskBusy] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  // Routine state
  const [creatingRoutine, setCreatingRoutine] = useState(false);
  const [routineTitle, setRoutineTitle] = useState("");
  const [routinePrompt, setRoutinePrompt] = useState("");
  const [timeOfDay, setTimeOfDay] = useState("09:00");
  const [cadence, setCadence] = useState<"weekdays" | "daily" | "weekly" | "interval">("weekdays");
  const [weekday, setWeekday] = useState<0 | 1 | 2 | 3 | 4 | 5 | 6>(5);
  const [intervalHours, setIntervalHours] = useState<number>(4);
  const [savingRoutine, setSavingRoutine] = useState(false);

  // Runs state (combines background task runs + cross-thread subagent runs)
  const mergedRuns = useMemo(
    () => mergeBotBackgroundRuns(runs, subagentRuns),
    [runs, subagentRuns],
  );
  const hasActiveRun = useMemo(() => mergedRuns.some((entry) => entry.active), [mergedRuns]);
  const [runsExpandedChoice, setRunsExpandedChoice] = useState<boolean | null>(null);
  const runsExpanded = runsExpandedChoice ?? hasActiveRun;

  const filteredTasks = useMemo(() => filterBotWorkbenchTasks(tasks, filter), [tasks, filter]);
  const openCount = useMemo(
    () => tasks.filter((task) => !isTaskCompletedStatus(task.status)).length,
    [tasks],
  );
  const doneCount = tasks.length - openCount;

  const supportsThreadModes =
    environment?.serverConfig?.environment.capabilities.scheduledTaskThreadModes === true;

  const handleCreateTask = async () => {
    const trimmedTitle = taskTitle.trim();
    if (trimmedTitle.length === 0 || taskBusy) return;
    setTaskBusy(true);
    try {
      if (taskMode === "assign" && canAssign) {
        await client.bots.assign({
          agentId: bot.agent.id,
          requestId: randomUUID(),
          title: trimmedTitle,
          description: taskDescription.trim() || trimmedTitle,
        });
        toastManager.add({
          type: "success",
          title: gt`Dispatched task to ${{ name: bot.agent.name }}`,
        });
      } else {
        await client.tasks.create({
          projectId: bot.projectId,
          title: trimmedTitle,
          description: taskDescription.trim(),
          status: "To Do",
          audience: "person",
          sourceThreadId: bot.threadId,
        });
        toastManager.add({ type: "success", title: gt`Task added` });
      }
      setTaskTitle("");
      setTaskDescription("");
      setCreatingTask(false);
      await onReloadTasks();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't create task`,
        description: errorReason(cause, gt),
      });
    } finally {
      setTaskBusy(false);
    }
  };

  const handleToggleTaskStatus = async (task: WorkbenchTaskItem) => {
    if (!canMutateTasks || taskBusy) return;
    setTaskBusy(true);
    try {
      await client.tasks.update({
        id: task.id,
        status: nextToggledTaskStatus(task.status),
      });
      await onReloadTasks();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't update task`,
        description: errorReason(cause, gt),
      });
    } finally {
      setTaskBusy(false);
    }
  };

  const handleDeleteTask = async (task: WorkbenchTaskItem) => {
    if (!canMutateTasks || taskBusy) return;
    setTaskBusy(true);
    try {
      await client.tasks.delete({ id: task.id });
      await onReloadTasks();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't delete task`,
        description: errorReason(cause, gt),
      });
    } finally {
      setTaskBusy(false);
    }
  };

  const handleCreateSchedule = async () => {
    if (
      !canManageSchedules ||
      routineTitle.trim().length === 0 ||
      routinePrompt.trim().length === 0
    )
      return;
    if (!bot.agent.config.modelSelection) {
      toastManager.add({
        type: "warning",
        title: gt`Configure a model for this bot first`,
      });
      return;
    }
    setSavingRoutine(true);
    const schedule: ScheduledTaskUpsertInput["schedule"] =
      cadence === "interval"
        ? { type: "interval", everyMs: intervalHours * 60 * 60 * 1000 }
        : cadence === "weekly"
          ? { type: "fixed_time", timeOfDay, weekdays: [weekday] }
          : cadence === "weekdays"
            ? { type: "fixed_time", timeOfDay, weekdays: [1, 2, 3, 4, 5] }
            : { type: "fixed_time", timeOfDay };

    const input: ScheduledTaskUpsertInput = {
      title: routineTitle.trim(),
      prompt: routinePrompt.trim(),
      enabled: true,
      schedule,
      projectId: bot.projectId,
      threadId: bot.threadId,
      ...(supportsThreadModes ? { threadMode: "continue" as const } : {}),
      workspaceStrategy: { type: "root" },
      modelSelection: bot.agent.config.modelSelection,
      runtimeMode: bot.agent.config.runtimeMode ?? DEFAULT_RUNTIME_MODE,
      interactionMode: bot.agent.config.interactionMode ?? "default",
      creationSource: "web",
    };
    const result = await upsertSchedule({ environmentId, input });
    setSavingRoutine(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't create scheduled task`,
        description: String(squashAtomCommandFailure(result)),
      });
      return;
    }
    setRoutineTitle("");
    setRoutinePrompt("");
    setCreatingRoutine(false);
    toastManager.add({
      type: "success",
      title: gt`Scheduled task added for ${{ name: bot.agent.name }}`,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* SECTION 1 — Task Queue */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[12px] font-medium text-muted-foreground">
            {openCount > 0 ? gt`Tasks (${{ count: openCount }})` : gt`Tasks`}
          </span>
          {(canAssign || canMutateTasks) && !creatingTask ? (
            <button
              type="button"
              onClick={() => setCreatingTask(true)}
              className="cursor-pointer text-[12px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {gt`New task`}
            </button>
          ) : null}
        </div>

        {creatingTask ? (
          <div className="flex flex-col gap-2.5 rounded-xl border border-border/60 bg-background/80 p-3">
            {canAssign && canMutateTasks ? (
              <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-muted/65 p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setTaskMode("assign")}
                  className={cn(
                    "cursor-pointer rounded-md px-2 py-1 font-medium transition-colors",
                    taskMode === "assign"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {gt`Run in background`}
                </button>
                <button
                  type="button"
                  onClick={() => setTaskMode("todo")}
                  className={cn(
                    "cursor-pointer rounded-md px-2 py-1 font-medium transition-colors",
                    taskMode === "todo"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {gt`Checklist item`}
                </button>
              </div>
            ) : null}

            <Input
              size="compact"
              value={taskTitle}
              autoFocus
              placeholder={
                taskMode === "assign"
                  ? gt`e.g. Audit Q4 BOM quotes and update summary`
                  : gt`e.g. Confirm salt-spray test report with supplier`
              }
              aria-label={gt`Task title`}
              onChange={(event) => setTaskTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && !event.shiftKey) {
                  event.preventDefault();
                  void handleCreateTask();
                }
              }}
              className="text-[13px] sm:text-[13px]"
            />
            <div className="[&_textarea]:min-h-[68px] [&_textarea]:text-[13px] [&_textarea]:leading-[1.45]">
              <Textarea
                value={taskDescription}
                placeholder={gt`Optional context, target files, or acceptance criteria...`}
                aria-label={gt`Task details`}
                onChange={(event) => setTaskDescription(event.target.value)}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11.5px] text-muted-foreground">
                {taskMode === "assign"
                  ? gt`Runs asynchronously and reports back here`
                  : gt`Tracked in this bot's checklist`}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <Button size="xs" variant="ghost" onClick={() => setCreatingTask(false)}>
                  {gt`Cancel`}
                </Button>
                <Button
                  size="xs"
                  disabled={taskBusy || taskTitle.trim().length === 0}
                  onClick={() => void handleCreateTask()}
                >
                  {taskBusy ? gt`Saving...` : taskMode === "assign" ? gt`Dispatch` : gt`Add`}
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {tasks.length > 0 && (doneCount > 0 || filter !== "open" || tasks.length >= 4) ? (
          <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-muted/65 p-0.5 text-[11.5px]">
            {(
              [
                { id: "open", label: gt`Open (${{ count: openCount }})` },
                { id: "all", label: gt`All` },
                { id: "done", label: gt`Done (${{ count: doneCount }})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={cn(
                  "cursor-pointer rounded-md px-2 py-1 font-medium transition-colors",
                  filter === item.id
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-background/80">
          {tasksLoading && tasks.length === 0 ? (
            <p className="px-3.5 py-4 text-center text-[12px] text-muted-foreground">{gt`Loading tasks...`}</p>
          ) : filteredTasks.length === 0 ? (
            <p className="px-3.5 py-4 text-center text-[12px] text-muted-foreground">
              {filter === "done" ? gt`No completed tasks yet.` : gt`No open tasks yet.`}
            </p>
          ) : (
            filteredTasks.map((task) => {
              const done = sameTaskStatus(task.status, "Done");
              const expanded = expandedTaskId === task.id;
              const { assignedBots, plainTags } = splitTaskTagsAndBots(
                task.tags,
                botsByAgentId,
                task.latestRun?.agentId,
              );
              const runActive = task.latestRun !== undefined && task.latestRun.completedAt === null;
              return (
                <div
                  key={task.id}
                  className="group/wb-task flex flex-col gap-1.5 px-3.5 py-2.5 transition-colors hover:bg-accent/30"
                >
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      disabled={!canMutateTasks || taskBusy}
                      aria-label={done ? gt`Reopen task` : gt`Mark done`}
                      onClick={() => void handleToggleTaskStatus(task)}
                      className="mt-0.5 shrink-0 cursor-pointer text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
                    >
                      {done ? (
                        <CheckCircle2Icon className="size-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <CircleIcon className="size-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedTaskId(expanded ? null : task.id)}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <div
                        className={cn(
                          "text-[13px] font-medium leading-[1.4] text-foreground",
                          done && "text-muted-foreground line-through",
                        )}
                      >
                        {task.title}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 font-medium",
                            runActive
                              ? "text-sky-600 dark:text-sky-400"
                              : sameTaskStatus(task.status, "Failed") ||
                                  sameTaskStatus(task.status, "Blocked")
                                ? "text-destructive"
                                : "text-muted-foreground",
                          )}
                        >
                          {runActive ? (
                            <span className="size-1.5 animate-pulse rounded-full bg-sky-500" />
                          ) : null}
                          {task.status}
                        </span>
                        {assignedBots.map((assignee) => (
                          <span
                            key={assignee.agentId}
                            data-testid="task-assignee-bot-pill"
                            className="inline-flex max-w-44 items-center gap-1 text-foreground/80"
                          >
                            {assignee.bot ? (
                              <BotAvatar
                                botId={assignee.bot.agent.id}
                                appearance={assignee.bot.appearance}
                                size={13}
                              />
                            ) : (
                              <BotIcon
                                aria-hidden
                                className="size-3 shrink-0 text-muted-foreground"
                              />
                            )}
                            <span className="truncate">
                              {assignee.bot?.agent.name ?? gt`Removed bot`}
                            </span>
                          </span>
                        ))}
                        {plainTags.slice(0, 3).map((tag) => (
                          <span key={tag}>#{tag}</span>
                        ))}
                        <span>{formatRelativeTimeLabel(task.updatedAt, m)}</span>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {(() => {
                        const peerAssignee = assignedBots.find(
                          (entry) => entry.agentId !== bot.agent.id && entry.bot !== null,
                        )?.bot;
                        const runThreadId = task.latestRun?.threadId ?? null;
                        if (!peerAssignee && !runThreadId) return null;
                        return (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  aria-label={
                                    runThreadId ? gt`Open background run` : gt`View task brief`
                                  }
                                  onClick={() => {
                                    if (peerAssignee) {
                                      const blockedReason = resolveUnstartedBlockedReason(
                                        task,
                                        peerAssignee,
                                      );
                                      openBotConversation({
                                        environmentId,
                                        hostThreadId: bot.threadId as ThreadId,
                                        targetThreadId: runThreadId,
                                        currentBot: bot,
                                        peerBot: peerAssignee,
                                        peerName: peerAssignee.agent.name,
                                        direction: "outgoing",
                                        pendingTaskBrief:
                                          runThreadId === null
                                            ? {
                                                taskId: task.id,
                                                title: task.title,
                                                description: task.description.trim() || null,
                                                statusLabel: task.status,
                                                blockedReason,
                                                updatedAt: task.updatedAt,
                                              }
                                            : null,
                                      });
                                    } else if (runThreadId) {
                                      openThread(threadRef, runThreadId);
                                    }
                                  }}
                                >
                                  <ExternalLinkIcon className="size-3 text-muted-foreground" />
                                </Button>
                              }
                            />
                            <TooltipPopup side="top">
                              {runThreadId ? gt`Inspect run thread` : gt`View task brief`}
                            </TooltipPopup>
                          </Tooltip>
                        );
                      })()}
                      {canMutateTasks ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                aria-label={gt`Delete task`}
                                disabled={taskBusy}
                                className="opacity-0 transition-opacity group-hover/wb-task:opacity-100 focus-visible:opacity-100"
                                onClick={() => void handleDeleteTask(task)}
                              >
                                <Trash2Icon className="size-3 text-muted-foreground" />
                              </Button>
                            }
                          />
                          <TooltipPopup side="top">{gt`Delete task`}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                    </div>
                  </div>

                  <div
                    inert={!expanded}
                    className={cn(
                      "grid transition-[grid-template-rows,opacity] duration-300 ease-drawer motion-reduce:transition-none",
                      expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                    )}
                  >
                    <div
                      className={cn(
                        "overflow-hidden transition-transform duration-300 ease-drawer motion-reduce:transition-none",
                        expanded ? "translate-y-0 scale-100" : "-translate-y-1.5 scale-98",
                      )}
                    >
                      {task.description.trim().length > 0 ||
                      (task.output && task.output.trim().length > 0) ? (
                        <div className="mt-1 space-y-2 border-t border-border/45 pt-2 pl-6 text-[11.5px]">
                          {task.description.trim().length > 0 ? (
                            <p className="whitespace-pre-wrap text-muted-foreground">
                              {task.description}
                            </p>
                          ) : null}
                          {task.output && task.output.trim().length > 0 ? (
                            <div className="rounded-lg border border-border/60 bg-background p-2">
                              <div className="mb-1 text-[11.5px] font-medium text-muted-foreground">
                                {gt`Output`}
                              </div>
                              <p className="line-clamp-6 whitespace-pre-wrap text-[11.5px] text-foreground">
                                {task.output}
                              </p>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* SECTION 2 — Scheduled Tasks */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[12px] font-medium text-muted-foreground">
            {schedules.length > 0
              ? gt`Scheduled tasks (${{ count: schedules.length }})`
              : gt`Scheduled tasks`}
          </span>
          {canManageSchedules && !creatingRoutine ? (
            <button
              type="button"
              onClick={() => setCreatingRoutine(true)}
              className="cursor-pointer text-[12px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {gt`New schedule`}
            </button>
          ) : null}
        </div>

        {creatingRoutine ? (
          <div className="flex flex-col gap-2.5 rounded-xl border border-border/60 bg-background/80 p-3">
            <Input
              size="compact"
              value={routineTitle}
              placeholder={gt`e.g. Daily VAVE table refresh`}
              aria-label={gt`Scheduled task title`}
              onChange={(event) => setRoutineTitle(event.target.value)}
              className="text-[13px] sm:text-[13px]"
            />
            <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-muted/65 p-0.5 text-[11.5px]">
              {(
                [
                  { id: "weekdays", label: gt`Weekdays` },
                  { id: "daily", label: gt`Daily` },
                  { id: "weekly", label: gt`Weekly` },
                  { id: "interval", label: gt`Interval` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCadence(opt.id)}
                  className={cn(
                    "cursor-pointer rounded-md px-1.5 py-1 font-medium transition-colors",
                    cadence === opt.id
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {cadence === "interval" ? (
              <div className="grid grid-cols-5 gap-1">
                {INTERVAL_HOURS.map((hours) => (
                  <button
                    key={hours}
                    type="button"
                    onClick={() => setIntervalHours(hours)}
                    className={cn(
                      "cursor-pointer rounded-lg border py-1 text-[11.5px] font-medium transition-colors",
                      intervalHours === hours
                        ? "border-foreground/25 bg-accent text-foreground"
                        : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {hours}h
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {cadence === "weekly" ? (
                  <div className="grid flex-1 grid-cols-7 gap-1">
                    {WEEKDAY_OPTIONS.map((day) => (
                      <button
                        key={day.value}
                        type="button"
                        onClick={() => setWeekday(day.value)}
                        className={cn(
                          "flex h-7 cursor-pointer items-center justify-center rounded-lg border text-[11.5px] font-medium transition-colors",
                          weekday === day.value
                            ? "border-foreground/25 bg-accent text-foreground"
                            : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {day.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                <Input
                  size="compact"
                  type="time"
                  value={timeOfDay}
                  aria-label={gt`Run time`}
                  onChange={(event) => setTimeOfDay(event.target.value)}
                  className="w-28 text-[13px] sm:text-[13px]"
                />
              </div>
            )}

            <div className="[&_textarea]:min-h-[80px] [&_textarea]:text-[13px] [&_textarea]:leading-[1.45]">
              <Textarea
                value={routinePrompt}
                placeholder={gt`What should this bot run automatically in this chat?`}
                aria-label={gt`Scheduled task instructions`}
                onChange={(event) => setRoutinePrompt(event.target.value)}
              />
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => setCreatingRoutine(false)}>
                {gt`Cancel`}
              </Button>
              <Button
                size="xs"
                disabled={
                  savingRoutine ||
                  routineTitle.trim().length === 0 ||
                  routinePrompt.trim().length === 0
                }
                onClick={() => void handleCreateSchedule()}
              >
                {savingRoutine ? gt`Saving...` : gt`Save schedule`}
              </Button>
            </div>
          </div>
        ) : null}

        <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-background/80">
          {schedulesLoading && schedules.length === 0 ? (
            <p className="px-3.5 py-4 text-center text-[12px] text-muted-foreground">
              {gt`Loading scheduled tasks...`}
            </p>
          ) : schedules.length === 0 ? (
            <p className="px-3.5 py-4 text-center text-[12px] text-muted-foreground">
              {gt`No scheduled tasks yet.`}
            </p>
          ) : (
            schedules.map((task) => (
              <div
                key={task.id}
                className="group/wb-sched flex flex-col gap-1.5 px-3.5 py-3 transition-colors hover:bg-accent/30"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          task.lastRunStatus === "running"
                            ? "animate-pulse bg-sky-500"
                            : task.lastRunStatus === "succeeded"
                              ? "bg-emerald-500"
                              : task.lastRunStatus === "failed"
                                ? "bg-destructive"
                                : "bg-muted-foreground/40",
                        )}
                      />
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {task.title}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                      {scheduleLabel(
                        task.schedule,
                        timestampFormat,
                        scheduleTimeZone,
                        task.nextRunAt,
                      )}
                    </div>
                  </div>
                  <Switch
                    size="sm"
                    checked={task.enabled}
                    disabled={!canManageSchedules}
                    aria-label={gt`Toggle ${{ title: task.title }}`}
                    onCheckedChange={(checked) => {
                      void toggleSchedule({
                        environmentId,
                        input: { id: task.id, enabled: checked },
                      });
                    }}
                  />
                </div>
                <p className="line-clamp-2 text-[12px] leading-[1.45] text-muted-foreground">
                  {task.prompt}
                </p>
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[11.5px] text-muted-foreground">
                    {task.lastRunAt
                      ? gt`Last ran ${{ time: formatRelativeTimeLabel(task.lastRunAt, m) }}`
                      : gt`Never ran yet`}
                  </span>
                  <div className="flex items-center gap-0.5 opacity-60 transition-opacity group-hover/wb-sched:opacity-100 focus-within:opacity-100">
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={gt`Run now`}
                            disabled={!canManageSchedules}
                            onClick={() => {
                              void runScheduleNow({ environmentId, input: { id: task.id } }).then(
                                () => {
                                  toastManager.add({
                                    type: "info",
                                    title: gt`Started scheduled task: ${{ title: task.title }}`,
                                  });
                                },
                              );
                            }}
                          >
                            <PlayIcon className="size-3 text-muted-foreground" />
                          </Button>
                        }
                      />
                      <TooltipPopup side="top">{gt`Run now`}</TooltipPopup>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={gt`Delete scheduled task`}
                            disabled={!canManageSchedules}
                            onClick={() => {
                              void deleteSchedule({ environmentId, input: { id: task.id } });
                            }}
                          >
                            <Trash2Icon className="size-3 text-muted-foreground" />
                          </Button>
                        }
                      />
                      <TooltipPopup side="top">{gt`Delete scheduled task`}</TooltipPopup>
                    </Tooltip>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* SECTION 3 — Background Runs History (task runs + cross-thread subagents) */}
      {mergedRuns.length > 0 ? (
        <section className="overflow-hidden rounded-xl border border-border/60 bg-background/80">
          <button
            type="button"
            data-testid="bot-tasks-background-runs-toggle"
            aria-expanded={runsExpanded}
            onClick={() => setRunsExpandedChoice(!runsExpanded)}
            className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              <ChevronRightIcon
                aria-hidden
                className={cn(
                  "size-3.5 transition-transform duration-250 ease-drawer motion-reduce:transition-none",
                  runsExpanded && "rotate-90",
                )}
              />
              <span>{gt`Background runs (${{ count: mergedRuns.length }})`}</span>
            </span>
          </button>
          <div
            inert={!runsExpanded}
            className={cn(
              "grid transition-[grid-template-rows,opacity] duration-300 ease-drawer motion-reduce:transition-none",
              runsExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
            )}
          >
            <div
              className={cn(
                "overflow-hidden transition-transform duration-300 ease-drawer motion-reduce:transition-none",
                runsExpanded ? "translate-y-0 scale-100" : "-translate-y-1.5 scale-98",
              )}
            >
              <div className="divide-y divide-border/45 border-t border-border/45">
                {mergedRuns.slice(0, 12).map((entry) => {
                  if (entry.kind === "task_run") {
                    const { run } = entry;
                    const isRunning = run.completedAt === null;
                    const runBot = botsByAgentId.get(run.agentId) ?? null;
                    const runTask = tasks.find((taskItem) => taskItem.id === run.taskId) ?? null;
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => openThread(threadRef, run.threadId)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-[13px] transition-colors hover:bg-accent/55"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              "size-1.5 shrink-0 rounded-full",
                              isRunning
                                ? "animate-pulse bg-sky-500"
                                : run.status === "failed" || run.status === "blocked"
                                  ? "bg-destructive"
                                  : "bg-emerald-500",
                            )}
                          />
                          {runBot ? (
                            <span className="shrink-0 font-medium text-foreground">
                              {runBot.agent.name}
                            </span>
                          ) : null}
                          <span className="truncate text-muted-foreground">
                            {runTask ? runTask.title : run.status}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          <span>{formatRelativeTimeLabel(run.startedAt, m)}</span>
                          <ExternalLinkIcon className="size-3" />
                        </span>
                      </button>
                    );
                  }

                  const { run } = entry;
                  const isRunning = entry.active;
                  const isFailed = !isRunning && run.status === "failed";
                  const isStopped =
                    !isRunning && (run.status === "interrupted" || run.status === "cancelled");
                  const title = resolveBotSubagentRunTitle(
                    run,
                    bot.agent.name,
                    gt`Cross-thread task`,
                  );
                  const originLabel = run.originTitle?.trim()
                    ? gt`From ${{ name: run.originTitle.trim() }}`
                    : gt`From another chat`;
                  const showProject =
                    Boolean(run.projectTitle?.trim()) &&
                    run.projectTitle!.trim() !== run.originTitle?.trim();
                  return (
                    <div
                      key={entry.key}
                      data-testid="bot-tasks-subagent-run-row"
                      className="flex items-center gap-1 transition-colors hover:bg-accent/55"
                    >
                      <button
                        type="button"
                        onClick={() => openThread(threadRef, run.childThreadId)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-[13px]"
                      >
                        <span className="flex min-w-0 items-start gap-2">
                          <span
                            className={cn(
                              "mt-1.5 size-1.5 shrink-0 rounded-full",
                              isRunning
                                ? "animate-pulse bg-sky-500"
                                : isFailed
                                  ? "bg-destructive"
                                  : isStopped
                                    ? "bg-muted-foreground/50"
                                    : "bg-emerald-500",
                            )}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-foreground">
                              {title}
                            </span>
                            <span className="block truncate text-[11.5px] text-muted-foreground">
                              {showProject ? `${originLabel} · ${run.projectTitle}` : originLabel}
                            </span>
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          {isRunning ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/12 px-1.5 py-0.5 text-[11.5px] font-medium text-sky-600 dark:text-sky-400">
                              {gt`Live`}
                            </span>
                          ) : (
                            <span>
                              {formatRelativeTimeLabel(run.completedAt ?? run.startedAt, m)}
                            </span>
                          )}
                          <ExternalLinkIcon className="size-3" />
                        </span>
                      </button>
                      {!run.originDeleted ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                data-testid="bot-tasks-subagent-open-origin"
                                aria-label={gt`Open origin chat`}
                                className="me-1.5 shrink-0"
                                onClick={() =>
                                  void navigate({
                                    to: "/$environmentId/$threadId",
                                    params: { environmentId, threadId: run.originThreadId },
                                  })
                                }
                              >
                                <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                              </Button>
                            }
                          />
                          <TooltipPopup side="top">{gt`Open origin chat`}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function MemoryTab({
  environmentId,
  bot,
  entries,
  proposals,
  loading,
  extracting,
  canExtract,
  onExtractMemory,
  onReload,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly entries: ReadonlyArray<BotMemory>;
  readonly proposals: ReadonlyArray<BotMemoryProposal>;
  readonly loading: boolean;
  readonly extracting: boolean;
  readonly canExtract: boolean;
  readonly onExtractMemory: () => void;
  readonly onReload: () => Promise<void>;
}) {
  const gt = useGT();
  const client = readTasksWebClient(environmentId).bots;
  const canWrite = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.remember);
  const canSaveBot = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.save);

  const [draftText, setDraftText] = useState("");
  const [draftScope, setDraftScope] = useState<BotMemoryScope>("bot");
  const [searchQuery, setSearchQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<"all" | BotMemoryScope>("all");
  const [toolsExpandedChoice, setToolsExpandedChoice] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const mutate = async (work: () => Promise<unknown>, shared = false) => {
    setBusy(true);
    try {
      await work();
      if (shared) {
        invalidateAllBotMemoryCaches(environmentId);
      } else {
        invalidateBotMemoryCache(environmentId, bot.agent.id);
      }
      await onReload();
      notifyBotMemorySync(environmentId, bot.agent.id);
    } catch (cause) {
      if (shared) {
        invalidateAllBotMemoryCaches(environmentId);
      } else {
        invalidateBotMemoryCache(environmentId, bot.agent.id);
      }
      void onReload();
      notifyBotMemorySync(environmentId, bot.agent.id);
      toastManager.add({
        type: "error",
        title: gt`Memory action failed`,
        description: errorReason(cause, gt),
      });
    } finally {
      setBusy(false);
    }
  };

  const addLockedMemory = () => {
    const trimmed = draftText.trim();
    if (!canWrite || trimmed.length === 0 || busy) return;
    const scope = draftScope;
    setDraftText("");
    void mutate(
      () =>
        client.remember({
          agentId: bot.agent.id,
          id: `user:${randomUUID()}`,
          projectId: scope === "project" ? bot.projectId : null,
          text: trimmed.slice(0, 2000),
          source: "workbench:manual",
          scope,
        }),
      scope !== "bot",
    );
  };

  const switchMemoryMode = (nextMode: BotMemoryMode) => {
    if (!canSaveBot || busy || bot.memoryMode === nextMode) return;
    void mutate(async () => {
      await client.save({
        id: bot.agent.id,
        projectId: bot.projectId,
        allowedProjectIds: [bot.projectId],
        name: bot.agent.name,
        memoryMode: nextMode,
        ...(bot.appearance !== undefined ? { appearance: bot.appearance } : {}),
        config: bot.agent.config,
      });
      botsChanged();
    });
  };

  const context = botMemoryContext(entries);
  const budgetPct = Math.min(100, Math.round((context.used / BOT_MEMORY_CONTEXT_BUDGET) * 100));
  const truncatedCount = Math.max(0, context.entries.length - context.selected.length);
  const showFilters = context.entries.length >= 4;
  const showScopePicker = draftText.trim().length > 0;
  const toolsExpanded = toolsExpandedChoice ?? truncatedCount > 0;

  const filteredEntries = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return context.entries.filter((entry) => {
      const entryScope: BotMemoryScope = entry.scope ?? "bot";
      if (showFilters && scopeFilter !== "all" && entryScope !== scopeFilter) return false;
      if (showFilters && needle.length > 0 && !entry.text.toLowerCase().includes(needle))
        return false;
      return true;
    });
  }, [context.entries, scopeFilter, searchQuery, showFilters]);

  const copyMemoryMarkdown = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    const markdown = formatBotMemoryMarkdown({
      botName: bot.agent.name,
      role: bot.agent.config.role,
      entries: context.entries,
    });
    void navigator.clipboard.writeText(markdown).then(() => {
      toastManager.add({ type: "success", title: gt`Copied memories` });
    });
  };

  if (bot.memoryMode === "agent") {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-border/60 bg-background/80 p-4 text-[13px]">
        <p className="text-muted-foreground">
          {gt`This bot currently manages its own memory files.`}
        </p>
        {canSaveBot ? (
          <div>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => switchMemoryMode("evie")}
            >
              {gt`Switch to Evie memory`}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Pending Proposals (0 height when none) */}
      {proposals.length > 0 ? (
        <section className="flex flex-col gap-2">
          <span className="px-0.5 text-[12px] font-medium text-muted-foreground">
            {gt`Suggested memories (${{ count: proposals.length }})`}
          </span>
          <div className="divide-y divide-amber-500/20 overflow-hidden rounded-xl border border-amber-500/30 bg-amber-500/8">
            {proposals.map((proposal) => (
              <div key={proposal.id} className="flex flex-col gap-2 p-3">
                <p className="whitespace-pre-wrap text-[13px] leading-[1.5] text-foreground">
                  {proposal.text}
                </p>
                {proposal.reason ? (
                  <p className="text-[11.5px] text-muted-foreground">{proposal.reason}</p>
                ) : null}
                {proposal.quote ? (
                  <blockquote className="border-l-2 border-border pl-2.5 text-[11.5px] text-muted-foreground">
                    “{proposal.quote}”
                  </blockquote>
                ) : null}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!canWrite || busy}
                    onClick={() =>
                      void mutate(() =>
                        client.rejectProposal({ agentId: bot.agent.id, id: proposal.id }),
                      )
                    }
                  >
                    {gt`Dismiss`}
                  </Button>
                  <Button
                    size="xs"
                    disabled={!canWrite || busy}
                    onClick={() =>
                      void mutate(() =>
                        client.acceptProposal({ agentId: bot.agent.id, id: proposal.id }),
                      )
                    }
                  >
                    {gt`Approve`}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Main Memory Section: Aligned Header + Single Unified Card (Inline Add + Progressive Filters + Memory List) */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[12px] font-medium text-muted-foreground">
            {context.entries.length > 0
              ? gt`Saved memories (${{ count: context.entries.length }})`
              : gt({ context: "bot memory" })`Memory`}
          </span>
          <button
            type="button"
            disabled={!canExtract || extracting}
            onClick={onExtractMemory}
            className="cursor-pointer text-[12px] text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-45"
          >
            {extracting ? gt`Extracting...` : gt`Extract from chat`}
          </button>
        </div>

        <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-background/80">
          {/* Inline Quick-Add Row (zero nested border; scope picker reveals cleanly as user types) */}
          {canWrite ? (
            <div className="flex flex-col gap-2.5 px-3.5 py-2.5 transition-colors focus-within:bg-accent/20">
              <div className="flex items-center gap-2">
                <Input
                  unstyled
                  value={draftText}
                  disabled={busy}
                  placeholder={gt`Tell this bot something to remember...`}
                  aria-label={gt`Add locked memory`}
                  onChange={(event) => setDraftText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      addLockedMemory();
                    }
                  }}
                  className="min-w-0 flex-1 [&_input]:h-auto [&_input]:px-0 [&_input]:py-0.5 [&_input]:text-[13px] [&_input]:leading-[1.45]"
                />
                <button
                  type="button"
                  disabled={busy || draftText.trim().length === 0}
                  onClick={addLockedMemory}
                  className={cn(
                    "shrink-0 cursor-pointer text-[12px] font-medium transition-colors disabled:cursor-default",
                    draftText.trim().length > 0
                      ? "text-foreground hover:opacity-80"
                      : "text-muted-foreground/55",
                  )}
                >
                  {gt`Add`}
                </button>
              </div>
              {showScopePicker ? (
                <div
                  role="radiogroup"
                  aria-label={gt`Memory visibility`}
                  data-testid="bot-memory-draft-scope"
                  className="grid grid-cols-3 gap-0.5 rounded-lg bg-muted/65 p-0.5 text-[11.5px]"
                >
                  {(
                    [
                      { id: "bot", label: gt`This bot` },
                      { id: "project", label: gt`Project` },
                      { id: "global", label: gt`All bots` },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={draftScope === option.id}
                      data-testid={`bot-memory-draft-scope-${option.id}`}
                      onClick={() => setDraftScope(option.id)}
                      className={cn(
                        "cursor-pointer rounded-md px-2 py-1 font-medium transition-colors",
                        draftScope === option.id
                          ? "bg-background text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Progressive Filter & Search (only appears once 4+ memories exist, flush equal grid) */}
          {showFilters ? (
            <div className="flex flex-col gap-2 px-3.5 py-2.5">
              <div className="relative flex items-center gap-2">
                <SearchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <Input
                  unstyled
                  value={searchQuery}
                  placeholder={gt`Search memories...`}
                  aria-label={gt`Search memories`}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  className="min-w-0 flex-1 [&_input]:h-auto [&_input]:px-0 [&_input]:py-0.5 [&_input]:text-[13px] [&_input]:leading-[1.45]"
                />
              </div>
              <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-muted/65 p-0.5 text-[11.5px]">
                {(
                  [
                    { id: "all", label: gt`All` },
                    { id: "global", label: gt`All bots` },
                    { id: "project", label: gt`Project` },
                    { id: "bot", label: gt`This bot` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`bot-memory-scope-filter-${item.id}`}
                    onClick={() => setScopeFilter(item.id)}
                    className={cn(
                      "cursor-pointer rounded-md px-1.5 py-1 font-medium transition-colors",
                      scopeFilter === item.id
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Memory Entries */}
          {loading ? (
            <p className="px-3.5 py-5 text-center text-[12px] text-muted-foreground">{gt`Loading memories...`}</p>
          ) : filteredEntries.length === 0 ? (
            <p className="px-3.5 py-5 text-center text-[12px] text-muted-foreground">
              {context.entries.length === 0
                ? gt`No saved memories yet.`
                : gt`No matching memories.`}
            </p>
          ) : (
            filteredEntries.map((entry) => (
              <EditableMemoryCard
                key={entry.id}
                entry={entry}
                disabled={!canWrite || busy}
                onSave={(nextText) =>
                  void mutate(
                    () =>
                      client.remember({
                        agentId: bot.agent.id,
                        id: entry.id,
                        projectId: entry.projectId,
                        text: nextText.slice(0, 2000),
                        source: entry.source,
                        ...(entry.scope === undefined ? {} : { scope: entry.scope }),
                      }),
                    entry.scope === "global" || entry.scope === "project",
                  )
                }
                onDelete={() =>
                  void mutate(
                    () => client.forget({ agentId: bot.agent.id, id: entry.id }),
                    entry.scope === "global" || entry.scope === "project",
                  )
                }
              />
            ))
          )}
        </div>
      </section>

      {/* Quiet Collapsible Advanced Tools (collapsed by default unless truncated) */}
      <section className="overflow-hidden rounded-xl border border-border/60 bg-background/80">
        <button
          type="button"
          data-testid="bot-memory-more-tools-toggle"
          aria-expanded={toolsExpanded}
          onClick={() => setToolsExpandedChoice(!toolsExpanded)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <span className="inline-flex items-center gap-1.5">
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-3.5 transition-transform duration-200",
                toolsExpanded && "rotate-90",
              )}
            />
            <span>{gt`More options`}</span>
          </span>
          <span className="tabular-nums text-[11.5px] text-muted-foreground/80">
            {truncatedCount > 0 ? gt`${{ count: truncatedCount }} overflow` : `${budgetPct}%`}
          </span>
        </button>

        {toolsExpanded ? (
          <div className="flex flex-col gap-3 border-t border-border/50 p-3.5">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
                <span>{gt`Memory capacity`}</span>
                <span className="tabular-nums">
                  {context.used.toLocaleString()} / {BOT_MEMORY_CONTEXT_BUDGET.toLocaleString()}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  style={{ width: `${budgetPct}%` }}
                  className="h-full rounded-full bg-foreground/70 transition-[width] duration-300"
                />
              </div>
            </div>

            <BotMemoryToolsBar
              environmentId={environmentId}
              bot={bot}
              entries={entries}
              onProposalsChanged={() => notifyBotMemorySync(environmentId, bot.agent.id)}
            />

            <div className="flex items-center justify-between border-t border-border/50 pt-2.5 text-[12px]">
              <button
                type="button"
                onClick={copyMemoryMarkdown}
                className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
              >
                {gt`Copy memories`}
              </button>
              {canSaveBot ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => switchMemoryMode("agent")}
                  className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
                >
                  {gt`Use agent memory`}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function EditableMemoryCard({
  entry,
  disabled,
  onSave,
  onDelete,
}: {
  readonly entry: BotMemory;
  readonly disabled: boolean;
  readonly onSave: (text: string) => void;
  readonly onDelete: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draft, setDraft] = useState<string | null>(null);
  const openRef = useRef(false);
  const editing = draft !== null;

  const commit = (save: boolean) => {
    if (!openRef.current) return;
    openRef.current = false;
    const trimmed = draft?.trim() ?? "";
    setDraft(null);
    if (save && trimmed.length > 0 && trimmed !== entry.text) {
      onSave(trimmed);
    }
  };

  return (
    <div
      className={cn(
        "group/wb-mem flex items-start justify-between gap-2 px-3.5 py-3 transition-colors",
        editing ? "bg-accent/25" : "hover:bg-accent/25",
      )}
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        {editing ? (
          <div className="text-[13px] text-foreground [&_textarea]:min-h-0 [&_textarea]:resize-none [&_textarea]:p-0 [&_textarea]:text-[13px] [&_textarea]:leading-[1.5]">
            <Textarea
              unstyled
              className="block w-full"
              autoFocus
              aria-label={gt`Edit memory`}
              maxLength={2000}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => commit(true)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  commit(false);
                } else if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  commit(true);
                }
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              openRef.current = true;
              setDraft(entry.text);
            }}
            className="w-full cursor-text text-left whitespace-pre-wrap break-words text-[13px] leading-[1.5] text-foreground outline-none"
          >
            {entry.text}
          </button>
        )}
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-muted-foreground">
          {entry.scope === "global" ? (
            <>
              <span
                data-testid="bot-memory-scope-badge-global"
                className="font-medium text-primary/90"
              >
                {gt`All bots`}
              </span>
              <span aria-hidden className="text-muted-foreground/45">
                ·
              </span>
            </>
          ) : entry.scope === "project" ? (
            <>
              <span
                data-testid="bot-memory-scope-badge-project"
                className="font-medium text-foreground/80"
              >
                {gt`Project`}
              </span>
              <span aria-hidden className="text-muted-foreground/45">
                ·
              </span>
            </>
          ) : null}
          <span>{entry.owner === "user" ? gt`Locked` : gt`Learned`}</span>
          <span aria-hidden className="text-muted-foreground/45">
            ·
          </span>
          <span>
            {editing
              ? gt`Enter to save · Esc to cancel`
              : formatRelativeTimeLabel(entry.updatedAt, m)}
          </span>
        </div>
      </div>
      {!disabled && !editing ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Delete memory`}
                className="opacity-0 transition-opacity group-hover/wb-mem:opacity-100 focus-visible:opacity-100"
                onClick={onDelete}
              >
                <XIcon className="size-3" />
              </Button>
            }
          />
          <TooltipPopup side="top">{gt`Delete memory`}</TooltipPopup>
        </Tooltip>
      ) : null}
    </div>
  );
}

function MaterialsAndSoulTab({
  environmentId,
  bot,
  projectTitle,
  projectRoot,
  isPrivateWorkspace,
  isScratchWorkspace,
  focusSoul,
  onConsumedFocusSoul,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly projectTitle: string | null;
  readonly projectRoot: string | null;
  readonly isPrivateWorkspace: boolean;
  readonly isScratchWorkspace: boolean;
  readonly focusSoul: boolean;
  readonly onConsumedFocusSoul: () => void;
}) {
  const gt = useGT();
  const canWrite = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.save);
  const client = readTasksWebClient(environmentId).bots;
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId as ThreadId),
    [environmentId, bot.threadId],
  );
  const openFile = useRightPanelStore((state) => state.openFile);
  const openPanel = useRightPanelStore((state) => state.open);

  const soulSectionRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<WorkbenchFileCategory>("all");
  const [soulDraft, setSoulDraft] = useState<string | null>(null);
  const [savingSoul, setSavingSoul] = useState(false);
  const [skillDraft, setSkillDraft] = useState("");
  const [savingSkills, setSavingSkills] = useState(false);

  const instructions = soulDraft ?? bot.agent.config.instructions;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to SOUL.md when user clicks Edit from Overview
  useEffect(() => {
    if (!focusSoul) return;
    soulSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    onConsumedFocusSoul();
  }, [focusSoul, onConsumedFocusSoul]);

  const search = useProjectPathSearch(
    {
      environmentId,
      cwd: projectRoot,
      query,
      kind: "file",
    },
    60,
    { allowEmptyQuery: true },
  );

  const filteredFiles = useMemo(
    () => search.entries.filter((entry) => matchesFileCategory(entry.path, category)).slice(0, 30),
    [search.entries, category],
  );

  const dirtySoul = instructions.trim() !== bot.agent.config.instructions.trim();
  const skills = bot.agent.config.skills ?? [];
  const compactRoot = projectRoot
    ? projectRoot.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~")
    : null;
  const showFileControls = search.entries.length > 0 || query.trim().length > 0;

  const saveConfigPatch = async (patch: Partial<Bot["agent"]["config"]>, successTitle: string) => {
    if (!canWrite) return;
    await client.save({
      id: bot.agent.id,
      projectId: bot.projectId,
      allowedProjectIds: [bot.projectId],
      name: bot.agent.name,
      ...(bot.memoryMode ? { memoryMode: bot.memoryMode } : {}),
      ...(bot.appearance !== undefined ? { appearance: bot.appearance } : {}),
      config: {
        ...bot.agent.config,
        ...patch,
      },
    });
    botsChanged();
    toastManager.add({ type: "success", title: successTitle });
  };

  const handleSaveSoul = async () => {
    const trimmed = instructions.trim();
    if (!canWrite || trimmed.length === 0 || !dirtySoul || savingSoul) return;
    setSavingSoul(true);
    try {
      await saveConfigPatch({ instructions: trimmed }, gt`Instructions updated`);
      setSoulDraft(null);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't save instructions`,
        description: errorReason(cause, gt),
      });
    } finally {
      setSavingSoul(false);
    }
  };

  const handleUpdateSkills = async (nextSkills: readonly string[]) => {
    if (!canWrite || savingSkills) return;
    setSavingSkills(true);
    try {
      await saveConfigPatch({ skills: [...nextSkills] }, gt`Skills updated`);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't update skills`,
        description: errorReason(cause, gt),
      });
    } finally {
      setSavingSkills(false);
    }
  };

  const addSkill = () => {
    const cleaned = skillDraft.trim();
    if (cleaned.length === 0 || skills.includes(cleaned)) {
      setSkillDraft("");
      return;
    }
    setSkillDraft("");
    void handleUpdateSkills([...skills, cleaned]);
  };

  const copySoul = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(instructions).then(() => {
      toastManager.add({ type: "success", title: gt`Copied instructions` });
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* SECTION 1 — Instructions (First! Matches Overview -> Edit flow) */}
      <section ref={soulSectionRef} className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[12px] font-medium text-muted-foreground">{gt`Instructions`}</span>
          <div className="flex items-center gap-3 text-[12px]">
            <button
              type="button"
              onClick={copySoul}
              className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
            >
              {gt`Copy`}
            </button>
            {dirtySoul ? (
              <button
                type="button"
                disabled={!canWrite || savingSoul || instructions.trim().length === 0}
                onClick={() => void handleSaveSoul()}
                className="cursor-pointer font-medium text-foreground transition-opacity hover:opacity-80 disabled:opacity-45"
              >
                {savingSoul ? gt`Saving...` : gt`Save`}
              </button>
            ) : (
              <span className="text-muted-foreground/75">{gt`Synced`}</span>
            )}
          </div>
        </div>
        <div className="rounded-xl border border-border/60 bg-background/80 p-3.5 transition-colors focus-within:border-foreground/25 focus-within:bg-background">
          <div className="text-[13px] text-foreground [&_textarea]:max-h-[360px] [&_textarea]:min-h-[140px] [&_textarea]:resize-y [&_textarea]:p-0 [&_textarea]:pb-3 [&_textarea]:text-[13px] [&_textarea]:leading-[1.55]">
            <Textarea
              unstyled
              className="block w-full"
              aria-label={gt`Instructions`}
              value={instructions}
              disabled={!canWrite || savingSoul}
              onChange={(event) => setSoulDraft(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault();
                  void handleSaveSoul();
                }
              }}
            />
          </div>
        </div>
      </section>

      {/* SECTION 2 — Workspace & Files */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[12px] font-medium text-muted-foreground">{gt`Workspace`}</span>
          <div className="flex items-center gap-3 text-[12px]">
            <button
              type="button"
              onClick={() => openPanel(threadRef, "files")}
              className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
            >
              {gt`File tree`}
            </button>
            <button
              type="button"
              onClick={() => openPanel(threadRef, "diff")}
              className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
            >
              {gt`Diff`}
            </button>
          </div>
        </div>

        <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-background/80">
          <div className="flex flex-col gap-0.5 px-3.5 py-3">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
              <span className="truncate">{projectTitle ?? gt`Workspace files`}</span>
              {isPrivateWorkspace ? (
                <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.25 text-[11px] font-medium text-primary">
                  {gt({ context: "bot private workspace" })`Private`}
                </span>
              ) : null}
            </div>
            {compactRoot ? (
              <div className="truncate text-[11.5px] text-muted-foreground">{compactRoot}</div>
            ) : null}
          </div>

          <div className="px-3.5 py-3">
            <BotMountedFolders
              environmentId={environmentId}
              projectId={bot.projectId}
              workspaceRoot={projectRoot}
              isScratch={isScratchWorkspace}
              variant="cockpit"
            />
          </div>

          <div className="flex flex-col gap-2.5 px-3.5 py-3">
            {showFileControls ? (
              <>
                <div className="relative">
                  <SearchIcon
                    aria-hidden
                    className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    size="compact"
                    value={query}
                    placeholder={gt`Filter workspace files...`}
                    aria-label={gt`Filter workspace files`}
                    onChange={(event) => setQuery(event.target.value)}
                    className="pl-8 text-[13px] sm:text-[13px]"
                  />
                </div>
                <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-muted/65 p-0.5 text-[11.5px]">
                  {(
                    [
                      { id: "all", label: gt`All` },
                      { id: "docs", label: gt`Docs` },
                      { id: "data", label: gt`Data` },
                      { id: "code", label: gt`Code` },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCategory(item.id)}
                      className={cn(
                        "cursor-pointer rounded-md px-1.5 py-1 font-medium transition-colors",
                        category === item.id
                          ? "bg-background text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            {search.error ? (
              <p className="text-[12px] text-muted-foreground">{search.error}</p>
            ) : search.isPending && search.entries.length === 0 ? (
              <p className="py-1 text-center text-[12px] text-muted-foreground">{gt`Loading files...`}</p>
            ) : filteredFiles.length === 0 ? (
              <p className="py-1 text-center text-[12px] text-muted-foreground">
                {gt`No matching files in this workspace.`}
              </p>
            ) : (
              <div className="-mx-1.5 flex max-h-56 flex-col gap-0.5 overflow-y-auto px-0.5">
                {filteredFiles.map((entry) => {
                  const { name, dir } = splitFilePath(entry.path);
                  return (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => openFile(threadRef, entry.path)}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-foreground/90 transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <FileTextIcon
                        aria-hidden
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{name}</div>
                        {dir ? (
                          <div className="truncate text-[11.5px] text-muted-foreground">{dir}</div>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 3 — Attached Skills */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[12px] font-medium text-muted-foreground">{gt`Skills`}</span>
          <span className="text-[12px] text-muted-foreground/80">
            {skills.length > 0 ? gt`${{ count: skills.length }} active` : gt`Optional`}
          </span>
        </div>
        <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-background/80">
          {skills.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 px-3.5 py-2.5">
              {skills.map((skill) => (
                <span
                  key={skill}
                  className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-2.5 py-0.5 text-[11.5px] font-medium text-foreground"
                >
                  <span>{skill}</span>
                  {canWrite ? (
                    <button
                      type="button"
                      aria-label={gt`Remove ${{ skill }}`}
                      disabled={savingSkills}
                      onClick={() =>
                        void handleUpdateSkills(skills.filter((item) => item !== skill))
                      }
                      className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <XIcon className="size-2.5" />
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
          ) : null}
          {canWrite ? (
            <div className="flex items-center gap-2 px-3.5 py-2.5 transition-colors focus-within:bg-accent/20">
              <Input
                unstyled
                value={skillDraft}
                disabled={savingSkills}
                placeholder={gt`Attach skill (e.g. pdf, vave-audit)...`}
                aria-label={gt`Add skill`}
                onChange={(event) => setSkillDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    addSkill();
                  }
                }}
                className="min-w-0 flex-1 [&_input]:h-auto [&_input]:px-0 [&_input]:py-0.5 [&_input]:text-[13px] [&_input]:leading-[1.45]"
              />
              <button
                type="button"
                disabled={savingSkills || skillDraft.trim().length === 0}
                onClick={addSkill}
                className={cn(
                  "shrink-0 cursor-pointer text-[12px] font-medium transition-colors disabled:cursor-default",
                  skillDraft.trim().length > 0
                    ? "text-foreground hover:opacity-80"
                    : "text-muted-foreground/55",
                )}
              >
                {gt`Add`}
              </button>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
