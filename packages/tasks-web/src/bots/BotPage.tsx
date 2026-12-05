import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useCanGoBack, useLocation, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  DicesIcon,
  LockIcon,
  MessageSquareIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { n, part, plural, useGT, useMessages } from "gt-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { describeError } from "@t3tools/client-runtime/errors";
import {
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ModelSelection,
  type RuntimeMode,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  BOT_MEMORY_CONTEXT_BUDGET,
  BOTS_RPC_METHODS,
  botMemoryContext,
  defaultBotAppearance,
  TaskAgentId,
  type Bot,
  type BotAppearance,
  type BotAvatarEngineId,
  type BotMemory,
  type BotMemoryMode,
  type BotMemoryProposal,
  type BotWriteInput,
} from "@t3tools/tasks-contracts/v1";
import {
  useServerConfigs,
  useThreadShell,
  waitForThreadShell,
} from "../../../../apps/web/src/state/entities.ts";
import {
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import { usePrimarySettings } from "../../../../apps/web/src/hooks/useSettings.ts";
import {
  deriveProviderInstanceEntries,
  getDefaultProviderInstanceModel,
  resolveDefaultProviderModelSelection,
} from "../../../../apps/web/src/providerInstances.ts";
import { getAppModelOptionsForInstance } from "../../../../apps/web/src/modelSelection.ts";
import { ProviderModelPicker } from "../../../../apps/web/src/components/chat/ProviderModelPicker.tsx";
import { TraitsPicker } from "../../../../apps/web/src/components/chat/TraitsPicker.tsx";
import {
  runtimeModeConfig,
  runtimeModeOptions,
} from "../../../../apps/web/src/components/chat/runtimeModeConfig.ts";
import { ProjectFavicon } from "../../../../apps/web/src/components/ProjectFavicon.tsx";
import {
  ErrorDetails,
  errorToastDescription,
} from "../../../../apps/web/src/components/errors/ErrorDetails.tsx";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../../../apps/web/src/components/ui/alert-dialog.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../../../apps/web/src/components/ui/select.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import { formatRelativeTimeLabel } from "../../../../apps/web/src/timestampFormat.ts";
import { ensureLocalApi } from "../../../../apps/web/src/localApi.ts";
import { cn, randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import type { TasksWebProject } from "../ui/shared.ts";
import { pickerProjectFor, pickerProjects, taskProjectsOf } from "../ui/taskProjects.ts";
import { useSidebarProjectSnapshots } from "../ui/useWorkspaceData.ts";
import { WorkspaceViewLayout } from "../ui/WorkspaceViewLayout.tsx";
import { BotAvatar, BotShapePreview } from "./avatar/BotAvatar.tsx";
import {
  BOT_AVATAR_ENGINES,
  BOT_AVATAR_SWATCHES,
  hexToLegacyColor,
  resolveBotAvatarConfig,
  shapesForEngine,
  type BotAvatarState,
} from "./avatar/avatarCatalog.ts";
import { useAutosave } from "./botAutosave.ts";
import {
  BOT_BLUEPRINT_CATEGORIES,
  BOT_BLUEPRINTS,
  type BotBlueprint,
  type BotBlueprintCategory,
} from "./botBlueprints.ts";
import { botsChanged, errorCode, errorReason, errorText, useBots } from "./botData.tsx";
import { botOrderKey } from "./botOrder.ts";
import {
  assignBotToGroup,
  botGroupIdOf,
  togglePinBot,
  updateBotOrganization,
  useBotOrganization,
} from "./botOrganization.ts";
import { BOT_WORKBENCH_AUTO_OPEN_MIN_WIDTH, setBotWorkbenchDismissed } from "./botWorkbenchPref.ts";

const NO_SERVER_PROVIDERS: ReadonlyArray<ServerProvider> = [];

const AUDITION_STATES: ReadonlyArray<{ readonly id: BotAvatarState; readonly label: string }> = [
  { id: "idle", label: "待机" },
  { id: "thinking", label: "思考" },
  { id: "working", label: "执行" },
  { id: "done", label: "开心" },
  { id: "waiting", label: "待确认" },
];

type StudioTab = "profile" | "memory";

const readSearchString = (search: Record<string, unknown>, key: string) => {
  const value = search[key];
  return typeof value === "string" && value.length > 0 ? value : null;
};

/**
 * `/bots`: Evie Bot Studio. `bot` edits a saved bot, `thread` adopts an existing chat
 * into a bot, and neither opens the creation studio.
 */
export default function BotRoute() {
  const search = useLocation({ select: (location) => location.search as Record<string, unknown> });
  const primary = usePrimaryEnvironmentId();
  const environment = readSearchString(search, "environment");
  const environmentId = environment ? EnvironmentId.make(environment) : primary;
  if (!environmentId) return null;
  return (
    <BotRouteContent
      environmentId={environmentId}
      botId={readSearchString(search, "bot")}
      threadId={readSearchString(search, "thread")}
    />
  );
}

function BotRouteContent({
  environmentId,
  botId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: string | null;
  readonly threadId: string | null;
}) {
  const gt = useGT();
  const { bots, loaded, failed } = useBots(environmentId);
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  const bot = bots.find((item) =>
    botId ? item.agent.id === botId : threadId !== null && item.threadId === threadId,
  );
  const back = () => {
    if (canGoBack) window.history.back();
    else void navigate({ to: "/" });
  };
  if (bot) {
    return (
      <BotStudioForm key={bot.agent.id} environmentId={environmentId} bot={bot} onBack={back} />
    );
  }
  if (botId) {
    return (
      <WorkspaceViewLayout title={gt`Bot Studio`} onNavigateBack={back} navigateOnEscape={false}>
        <p className="py-12 text-center text-sm text-muted-foreground">
          {failed ? gt`Couldn't load bots.` : loaded ? gt`This bot no longer exists.` : ""}
        </p>
      </WorkspaceViewLayout>
    );
  }
  if (threadId && !loaded) return null;
  return (
    <BotStudioForm
      key={threadId ?? "new"}
      environmentId={environmentId}
      {...(threadId ? { threadId: ThreadId.make(threadId) } : {})}
      onBack={back}
    />
  );
}

function BotStudioForm({
  environmentId,
  bot,
  threadId,
  onBack,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot?: Bot;
  readonly threadId?: ThreadId;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const snapshots = useSidebarProjectSnapshots(false);
  const projects = useMemo(
    () => taskProjectsOf(snapshots).filter((project) => project.environmentId === environmentId),
    [environmentId, snapshots],
  );
  const projectOptions = pickerProjects(projects);
  const source = useThreadShell(threadId ? scopeThreadRef(environmentId, threadId) : null);
  const navigate = useNavigate();
  const client = readTasksWebClient(environmentId).bots;
  const organization = useBotOrganization();

  const [id] = useState(
    () => bot?.agent.id ?? TaskAgentId.make(threadId ? `bot:${threadId}` : `bot:${randomUUID()}`),
  );
  const botKey = botOrderKey(environmentId, { agent: { id } });

  const initialResolvedAvatar = useMemo(
    () => resolveBotAvatarConfig(id, bot?.appearance),
    [id, bot?.appearance],
  );
  const [avatarEngine, setAvatarEngine] = useState<BotAvatarEngineId>(initialResolvedAvatar.engine);
  const [avatarIcon, setAvatarIcon] = useState<string>(initialResolvedAvatar.icon);
  const [avatarColor, setAvatarColor] = useState<string>(initialResolvedAvatar.color);
  const [previewStateIndex, setPreviewStateIndex] = useState(0);
  const [activeBlueprintId, setActiveBlueprintId] = useState<string | null>(null);
  const [marketCategory, setMarketCategory] = useState<"all" | BotBlueprintCategory>("all");
  const [marketQuery, setMarketQuery] = useState("");
  const [marketExpanded, setMarketExpanded] = useState(false);
  const customizerRef = useRef<HTMLDivElement | null>(null);
  const [studioTab, setStudioTab] = useState<StudioTab>("profile");
  const [pinOnCreate, setPinOnCreate] = useState<boolean>(false);
  const [groupOnCreate, setGroupOnCreate] = useState<string | null>(null);

  const [name, setName] = useState(bot?.agent.name ?? source?.title ?? "");
  const [savedName, setSavedName] = useState(bot?.agent.name);
  if (bot && bot.agent.name !== savedName) {
    setSavedName(bot.agent.name);
    if (name === savedName) setName(bot.agent.name);
  }
  const [role, setRole] = useState(bot?.agent.config.role ?? "");
  const [instructions, setInstructions] = useState(
    bot?.agent.config.instructions ??
      "帮助我推进日常核心工作，主动沉淀关键规则与背景信息，汇报先给结论再列细节与待确认项。",
  );
  const initialProject = bot?.projectId ?? source?.projectId ?? projectOptions[0]?.id ?? null;
  const [projectId, setProjectId] = useState<ProjectId | null>(initialProject);
  const selectedProject = projects.find((project) => project.id === projectId);
  const selectedProjectOption = selectedProject
    ? pickerProjectFor(projectOptions, selectedProject)
    : undefined;
  const [selectedOverride, setSelection] = useState<ModelSelection | undefined>(
    bot?.agent.config.modelSelection ??
      source?.modelSelection ??
      projectOptions[0]?.defaultModelSelection ??
      undefined,
  );
  const [memoryMode, setMemoryMode] = useState<BotMemoryMode>(bot?.memoryMode ?? "evie");
  const [savedMemoryMode, setSavedMemoryMode] = useState(bot?.memoryMode);
  if (bot && bot.memoryMode !== savedMemoryMode) {
    setSavedMemoryMode(bot.memoryMode);
    if (bot.memoryMode !== undefined) setMemoryMode(bot.memoryMode);
  }
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>(
    bot?.agent.config.runtimeMode ?? source?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [adoptRefusal, setAdoptRefusal] = useState<string | null>(null);
  const [removal, setRemoval] = useState<number | null>(null);
  const canWrite = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.save);
  const providersByEnvironment = useEnvironmentProviders();
  const configs = useServerConfigs();
  const settings = usePrimarySettings();
  const serverProviders = providersByEnvironment.get(environmentId) ?? NO_SERVER_PROVIDERS;
  const providers = useMemo(
    () => deriveProviderInstanceEntries(serverProviders),
    [serverProviders],
  );
  const fallbackInstance = providers.find((entry) => entry.enabled)?.instanceId;
  const fallbackModel = fallbackInstance
    ? getDefaultProviderInstanceModel(serverProviders, fallbackInstance)
    : null;
  const selection =
    selectedOverride ??
    resolveDefaultProviderModelSelection(serverProviders, null) ??
    (fallbackInstance && fallbackModel
      ? { instanceId: fallbackInstance, model: fallbackModel }
      : undefined);
  const selectedProvider = selection
    ? providers.find((entry) => entry.instanceId === selection.instanceId)
    : undefined;
  const models = useMemo(
    () =>
      new Map(
        providers.map((entry) => [
          entry.instanceId,
          getAppModelOptionsForInstance(settings, entry),
        ]),
      ),
    [providers, settings],
  );
  const editable = canWrite && !busy;
  const PermissionIcon = runtimeModeConfig[runtimeMode].icon;
  const effectiveName = name.trim();
  const previewState = AUDITION_STATES[previewStateIndex % AUDITION_STATES.length]!;

  const appearance: BotAppearance = useMemo(() => {
    const base = bot?.appearance ?? defaultBotAppearance(id);
    return {
      ...base,
      color: hexToLegacyColor(avatarColor),
      avatarEngine,
      avatarIcon,
      avatarColor,
    };
  }, [bot?.appearance, id, avatarColor, avatarEngine, avatarIcon]);

  const draft: BotWriteInput | null =
    effectiveName !== "" &&
    instructions.trim() !== "" &&
    selection !== undefined &&
    projectId !== null
      ? {
          id,
          ...(threadId ? { threadId } : {}),
          projectId,
          allowedProjectIds: [projectId],
          name: effectiveName,
          memoryMode,
          appearance,
          config: {
            ...bot?.agent.config,
            role: role.trim() || gt`Personal assistant`,
            instructions,
            modelSelection: selection,
            runtimeMode,
          },
        }
      : null;

  const retrySave = useRef(() => {});
  const autosave = useAutosave(bot ? draft : null, async (input) => {
    try {
      await client.save(input);
      setError(null);
      botsChanged();
    } catch (cause) {
      setError(cause);
      toastManager.add({
        type: "error",
        title: gt`Couldn't save the bot`,
        description: errorToastDescription(
          cause,
          undefined,
          gt`Couldn't save ${{ name: input.name }}'s settings: ${{ reason: errorReason(cause, gt) }}. Try again.`,
        ),
        actionProps: { children: gt`Retry`, onClick: () => retrySave.current() },
      });
      throw cause;
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the retry handler ref aligned with the current autosave instance.
  useEffect(() => {
    retrySave.current = () => autosave.schedule(0);
  }, [autosave]);

  const textKey = JSON.stringify([name, role, instructions]);
  const choiceKey = JSON.stringify([
    selection,
    runtimeMode,
    projectId,
    memoryMode,
    avatarEngine,
    avatarIcon,
    avatarColor,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounces autosave while typing text fields.
  useEffect(() => {
    autosave.schedule(800);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- textKey summarizes the text edits that schedule a save.
  }, [autosave, textKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Saves discrete picker and avatar changes immediately.
  useEffect(() => {
    autosave.schedule(0);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- choiceKey summarizes discrete picks that trigger immediate save.
  }, [autosave, choiceKey]);
  const saveNow = () => autosave.schedule(0);

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await run();
      botsChanged();
    } catch (cause) {
      if (errorCode(cause) === "bot_chat_unavailable") setAdoptRefusal(errorText(cause, gt));
      else setError(cause);
    } finally {
      setBusy(false);
    }
  };

  const saveAndOpen = (input: BotWriteInput) => {
    void act(async () => {
      const saved = await client.save(input);
      const savedKey = botOrderKey(environmentId, saved);
      if (pinOnCreate || groupOnCreate) {
        updateBotOrganization((current) => {
          let next = current;
          if (pinOnCreate && !next.pinnedKeys.includes(savedKey)) {
            next = togglePinBot(next, savedKey);
          }
          if (groupOnCreate) {
            next = assignBotToGroup(next, savedKey, groupOnCreate);
          }
          return next;
        });
      }
      const threadRef = scopeThreadRef(environmentId, saved.threadId);
      const ready = await waitForThreadShell(threadRef);
      if (!ready) {
        throw new Error(
          gt`The bot was saved, but its chat has not reached this client. Reconnect and open it from Bots.`,
        );
      }
      setBotWorkbenchDismissed(scopedThreadKey(threadRef), false);
      if (typeof window !== "undefined" && window.innerWidth >= BOT_WORKBENCH_AUTO_OPEN_MIN_WIDTH) {
        useRightPanelStore.getState().openFeature(threadRef, "bot.inspector");
      }
      await navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: saved.threadId },
      });
    });
  };

  const create = () => {
    if (!draft) return;
    saveAndOpen(draft);
  };

  const createFromBlueprint = (blueprint: BotBlueprint) => {
    if (!editable || selection === undefined || projectId === null) return;
    const blueprintAppearance: BotAppearance = {
      ...defaultBotAppearance(id),
      color: hexToLegacyColor(blueprint.color),
      avatarEngine: blueprint.engine,
      avatarIcon: blueprint.icon,
      avatarColor: blueprint.color,
    };
    saveAndOpen({
      id,
      projectId,
      allowedProjectIds: [projectId],
      name: blueprint.name,
      memoryMode,
      appearance: blueprintAppearance,
      config: {
        role: blueprint.role,
        instructions: blueprint.instructions,
        modelSelection: selection,
        runtimeMode,
      },
    });
  };

  const applyBlueprint = (blueprint: BotBlueprint, scrollToCustomizer = false) => {
    setActiveBlueprintId(blueprint.id);
    setName(blueprint.name);
    setRole(blueprint.role);
    setInstructions(blueprint.instructions);
    setAvatarEngine(blueprint.engine);
    setAvatarIcon(blueprint.icon);
    setAvatarColor(blueprint.color);
    if (scrollToCustomizer) {
      customizerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleEngineChange = (nextEngine: BotAvatarEngineId) => {
    setAvatarEngine(nextEngine);
    const available = shapesForEngine(nextEngine);
    if (!available.some((shape) => shape.id === avatarIcon)) {
      setAvatarIcon(available[0]?.id ?? "cloud");
    }
  };

  const randomizeAvatar = () => {
    const engines = BOT_AVATAR_ENGINES;
    const nextEngine = engines[Math.floor(Math.random() * engines.length)]!.id;
    const shapes = shapesForEngine(nextEngine);
    const nextShape = shapes[Math.floor(Math.random() * shapes.length)]!.id;
    const nextSwatch =
      BOT_AVATAR_SWATCHES[Math.floor(Math.random() * BOT_AVATAR_SWATCHES.length)]!.hex;
    setAvatarEngine(nextEngine);
    setAvatarIcon(nextShape);
    setAvatarColor(nextSwatch);
  };

  const backgroundNotices = (
    configs.get(environmentId) as
      | {
          readonly backgroundNotices?: ReadonlyArray<{
            readonly id: string;
            readonly title: string;
            readonly message: string;
            readonly detail?: string;
          }>;
        }
      | undefined
  )?.backgroundNotices;
  const restoreNotices = (backgroundNotices ?? []).filter(
    (notice) => notice.id === `bots:restore:${id}` || notice.id === `bots:name:${id}`,
  );

  const remove = () => {
    if (!bot) return;
    const saving = autosave.stop();
    void act(async () => {
      await saving;
      await client.remove({ agentId: id }).catch((cause: unknown) => {
        autosave.resume();
        throw cause;
      });
      await navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: bot.threadId },
      });
    });
  };

  const isPinned = bot ? organization.pinnedKeys.includes(botKey) : pinOnCreate;
  const assignedGroupId = bot ? botGroupIdOf(organization, botKey) : groupOnCreate;
  const shapes = shapesForEngine(avatarEngine);

  return (
    <WorkspaceViewLayout
      title={bot ? bot.agent.name : threadId ? gt`Turn into bot` : gt`New bot`}
      onNavigateBack={onBack}
      navigateOnEscape={false}
      inset={false}
      leadingAction={{
        ariaLabel: gt`Back`,
        track: "bots.back",
        icon: <ArrowLeftIcon className="size-4" />,
        onClick: onBack,
      }}
      action={
        bot
          ? {
              ariaLabel: gt`Open chat`,
              track: "bots.open_chat",
              label: gt`Open chat`,
              icon: <MessageSquareIcon className="size-3.5" />,
              onClick: () => {
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: { environmentId, threadId: bot.threadId },
                });
              },
            }
          : {
              ariaLabel: gt`Create bot`,
              track: "bots.create_save",
              label: busy ? gt`Creating…` : gt`Create bot`,
              hideIcon: true,
              disabled: !editable || draft === null,
              onClick: create,
            }
      }
    >
      <div className="mx-auto flex w-full max-w-[820px] flex-col gap-6 px-5 pt-4 pb-16 sm:px-8">
        <BotError error={error} />

        {bot && restoreNotices.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
            {restoreNotices.map((notice) => (
              <div key={notice.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-sm font-medium text-foreground">{notice.title}</div>
                  <p className="text-xs text-muted-foreground">{notice.message}</p>
                  <ErrorDetails detail={notice.detail} />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!editable || draft === null}
                  onClick={() => {
                    if (draft) void act(() => client.save(draft));
                  }}
                >
                  {gt`Save again`}
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        {/* Existing Bot Mode Switcher: Profile vs Memory */}
        {bot ? (
          <div className="flex justify-center">
            <div
              role="tablist"
              aria-label={gt`Bot studio sections`}
              className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/45 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={studioTab === "profile"}
                onClick={() => setStudioTab("profile")}
                className={cn(
                  "cursor-pointer rounded-full px-4 py-1 text-xs font-medium transition-all",
                  studioTab === "profile"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {gt`Persona & Look`}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={studioTab === "memory"}
                onClick={() => setStudioTab("memory")}
                className={cn(
                  "cursor-pointer rounded-full px-4 py-1 text-xs font-medium transition-all",
                  studioTab === "memory"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {gt({ context: "bot memory" })`Memory`}
              </button>
            </div>
          </div>
        ) : null}

        {studioTab === "profile" ? (
          <>
            {/* Grok-Bot-Style Marketplace (Creation Mode Only) */}
            {!bot && !threadId ? (
              <BotMarketplaceSection
                activeBlueprintId={activeBlueprintId}
                category={marketCategory}
                query={marketQuery}
                expanded={marketExpanded}
                editable={editable}
                canQuickCreate={editable && selection !== undefined && projectId !== null}
                onCategoryChange={(next) => {
                  setMarketCategory(next);
                  if (next !== "all") setMarketExpanded(true);
                }}
                onQueryChange={setMarketQuery}
                onToggleExpanded={() => setMarketExpanded((prev) => !prev)}
                onSelect={(blueprint) => applyBlueprint(blueprint, true)}
                onQuickCreate={createFromBlueprint}
              />
            ) : null}

            {/* Open Centered Hero Stage: Live Interactive Avatar + Inline Editable Title */}
            <div ref={customizerRef} className="scroll-mt-4">
              {!bot && !threadId ? (
                <div className="mb-3 flex items-center gap-3">
                  <div className="h-px flex-1 bg-border/60" />
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {gt`Or customize your bot below`}
                  </span>
                  <div className="h-px flex-1 bg-border/60" />
                </div>
              ) : null}
              <section className="relative flex flex-col items-center pt-2 pb-1 text-center">
                <div
                  aria-hidden
                  style={{
                    background: `radial-gradient(circle, ${avatarColor}28 0%, ${avatarColor}0a 42%, transparent 72%)`,
                  }}
                  className="pointer-events-none absolute top-0 left-1/2 h-56 w-72 -translate-x-1/2 rounded-full blur-xl transition-all duration-500"
                />

                {/* Subtle Floating Controls (Top-Right of Stage) */}
                <div className="absolute top-0 right-0 flex items-center gap-1">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          aria-label={gt`Preview state: ${{ state: previewState.label }}`}
                          onClick={() =>
                            setPreviewStateIndex((prev) => (prev + 1) % AUDITION_STATES.length)
                          }
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-background/70 px-2.5 text-[11px] font-medium text-muted-foreground backdrop-blur-xs transition-colors hover:border-border hover:text-foreground"
                        />
                      }
                    >
                      <PlayIcon aria-hidden className="size-2.5" />
                      <span>{previewState.label}</span>
                    </TooltipTrigger>
                    <TooltipPopup side="bottom">{gt`Click to audition expressions`}</TooltipPopup>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={!editable}
                          aria-label={gt`Randomize avatar`}
                          onClick={randomizeAvatar}
                        >
                          <DicesIcon className="size-3.5 text-muted-foreground" />
                        </Button>
                      }
                    />
                    <TooltipPopup side="bottom">{gt`Randomize look`}</TooltipPopup>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={isPinned ? gt`Unpin bot` : gt`Pin to top`}
                          onClick={() => {
                            if (bot) {
                              updateBotOrganization((current) => togglePinBot(current, botKey));
                            } else {
                              setPinOnCreate((prev) => !prev);
                            }
                          }}
                        >
                          {isPinned ? (
                            <PinOffIcon className="size-3.5 text-foreground" />
                          ) : (
                            <PinIcon className="size-3.5 text-muted-foreground" />
                          )}
                        </Button>
                      }
                    />
                    <TooltipPopup side="bottom">
                      {isPinned ? gt`Unpin from top` : gt`Pin centered at top of sidebar`}
                    </TooltipPopup>
                  </Tooltip>
                </div>

                <div className="relative my-1 flex h-[154px] w-[154px] items-center justify-center">
                  <BotAvatar
                    botId={id}
                    appearance={appearance}
                    size={144}
                    state={previewState.id}
                    live
                    interactive
                  />
                </div>

                {/* Direct Inline Editable Hero Name & Role */}
                <input
                  value={name}
                  disabled={!editable}
                  aria-label={gt`Name`}
                  placeholder={gt`Give your bot a name...`}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={saveNow}
                  className="mt-2 w-full max-w-md rounded-xl bg-transparent px-3 py-1 text-center text-2xl font-semibold tracking-tight text-foreground outline-none transition-colors placeholder:text-muted-foreground/45 hover:bg-muted/35 focus:bg-muted/45"
                />
                <input
                  value={role}
                  disabled={!editable}
                  aria-label={gt`Role`}
                  placeholder={gt`Add a short role or specialty (optional)`}
                  onChange={(event) => setRole(event.target.value)}
                  onBlur={saveNow}
                  className="mt-0.5 w-full max-w-md rounded-lg bg-transparent px-3 py-0.5 text-center text-sm text-muted-foreground outline-none transition-colors placeholder:text-muted-foreground/40 hover:bg-muted/30 focus:bg-muted/40 focus:text-foreground"
                />
              </section>
            </div>

            {/* Visual Avatar Customizer: Segmented Style Bar + Color Orbs + Real SVG Shape Gallery */}
            <section className="flex flex-col gap-4 rounded-2xl border border-border/60 bg-card/45 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="radiogroup"
                  aria-label={gt`Avatar style`}
                  className="inline-flex items-center gap-0.5 rounded-full bg-muted/70 p-0.5"
                >
                  {BOT_AVATAR_ENGINES.map((engine) => {
                    const selected = avatarEngine === engine.id;
                    return (
                      <button
                        key={engine.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={!editable}
                        data-testid={`studio-engine-${engine.id}`}
                        onClick={() => handleEngineChange(engine.id)}
                        className={cn(
                          "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-all duration-150",
                          selected
                            ? "bg-background text-foreground shadow-2xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {engine.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  role="radiogroup"
                  aria-label={gt`Color`}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {BOT_AVATAR_SWATCHES.map((swatch) => {
                    const selected = avatarColor.toLowerCase() === swatch.hex.toLowerCase();
                    return (
                      <Tooltip key={swatch.id}>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={swatch.label}
                              disabled={!editable}
                              onClick={() => setAvatarColor(swatch.hex)}
                              style={{ backgroundColor: swatch.hex }}
                              className={cn(
                                "relative inline-flex size-5.5 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-115 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                                selected &&
                                  "scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-card",
                              )}
                            />
                          }
                        >
                          {selected ? (
                            <CheckIcon aria-hidden className="size-3 text-white drop-shadow-xs" />
                          ) : null}
                        </TooltipTrigger>
                        <TooltipPopup side="top">{swatch.label}</TooltipPopup>
                      </Tooltip>
                    );
                  })}
                </div>
              </div>

              {/* Real Visual Silhouette Shape Gallery */}
              <div
                role="radiogroup"
                aria-label={gt`Shape`}
                className={cn(
                  "grid grid-cols-6 gap-1.5",
                  shapes.length === 16 ? "sm:grid-cols-8" : "sm:grid-cols-9",
                )}
              >
                {shapes.map((shape) => {
                  const selected = avatarIcon === shape.id;
                  return (
                    <Tooltip key={shape.id}>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            aria-label={shape.label}
                            disabled={!editable}
                            data-testid={`studio-shape-${shape.id}`}
                            onClick={() => setAvatarIcon(shape.id)}
                            className={cn(
                              "flex h-12 w-full cursor-pointer items-center justify-center rounded-xl transition-all duration-150",
                              selected
                                ? "bg-accent shadow-2xs ring-1 ring-inset ring-foreground/25"
                                : "bg-background/50 opacity-85 hover:scale-105 hover:bg-accent/55 hover:opacity-100",
                            )}
                          />
                        }
                      >
                        <BotShapePreview
                          engine={avatarEngine}
                          icon={shape.id}
                          color={avatarColor}
                          size={32}
                        />
                      </TooltipTrigger>
                      <TooltipPopup side="bottom">{shape.label}</TooltipPopup>
                    </Tooltip>
                  );
                })}
              </div>
            </section>

            {/* Editorial SOUL Writing Surface */}
            <section className="flex flex-col rounded-2xl border border-border/60 bg-card/45 transition-colors focus-within:border-foreground/25 focus-within:bg-card/75">
              <div className="flex items-center justify-between px-4 pt-3.5 pb-1.5">
                <label
                  htmlFor="bot-studio-soul-input"
                  className="text-xs font-medium text-foreground/85"
                >
                  {gt`Soul instructions`}
                </label>
                <span className="text-[11px] text-muted-foreground">
                  {gt`Responsibilities, tone & standing rules`}
                </span>
              </div>
              <div className="px-4 pb-3.5 text-sm text-foreground [&_textarea]:max-h-96 [&_textarea]:min-h-[140px] [&_textarea]:resize-y [&_textarea]:px-0 [&_textarea]:py-1 [&_textarea]:leading-relaxed">
                <Textarea
                  id="bot-studio-soul-input"
                  unstyled
                  className="block w-full"
                  aria-label={gt`Instructions`}
                  placeholder={gt`Tell this bot what it owns, how it thinks, and how to report back...`}
                  value={instructions}
                  disabled={!editable}
                  aria-invalid={instructions.trim() === ""}
                  onChange={(event) => setInstructions(event.target.value)}
                  onBlur={saveNow}
                />
              </div>
            </section>

            {/* Unified Horizontal Capability & Workspace Bar */}
            <section className="grid divide-y divide-border/50 rounded-2xl border border-border/60 bg-card/45 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <div className="flex flex-col gap-1.5 p-3.5">
                <span className="text-[11px] font-medium text-muted-foreground">{gt`Model`}</span>
                {selection ? (
                  <div className="flex flex-wrap items-center gap-1">
                    <ProviderModelPicker
                      environmentId={environmentId}
                      activeInstanceId={selection.instanceId}
                      model={selection.model}
                      lockedProvider={null}
                      instanceEntries={providers}
                      modelOptionsByInstance={models}
                      disabled={!editable}
                      onInstanceModelChange={(instanceId, model) =>
                        setSelection({ instanceId, model })
                      }
                    />
                    {selectedProvider ? (
                      <TraitsPicker
                        provider={selectedProvider.driverKind}
                        instanceId={selection.instanceId}
                        models={selectedProvider.models}
                        model={selection.model}
                        modelOptions={selection.options}
                        onPromptEdit={setInstructions}
                        onModelOptionsChange={(options) =>
                          setSelection({
                            instanceId: selection.instanceId,
                            model: selection.model,
                            ...(options ? { options } : {}),
                          })
                        }
                        allowPromptInjectedEffort={false}
                      />
                    ) : null}
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {gt`Configure a provider first`}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1.5 p-3.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {gt`Permissions`}
                </span>
                <Select
                  value={runtimeMode}
                  disabled={!editable}
                  onValueChange={(value) => {
                    if (value) setRuntimeMode(value);
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Permissions`} className="w-full">
                    <PermissionIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <SelectValue>{m(runtimeModeConfig[runtimeMode].label)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="start" alignItemWithTrigger={false}>
                    {runtimeModeOptions.map((mode) => {
                      const option = runtimeModeConfig[mode];
                      const Icon = option.icon;
                      return (
                        <SelectItem key={mode} value={mode} className="min-w-60">
                          <div className="grid gap-0.5">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                              {m(option.label)}
                            </span>
                            <span className="text-xs leading-4 text-muted-foreground">
                              {m(option.description)}
                            </span>
                          </div>
                        </SelectItem>
                      );
                    })}
                  </SelectPopup>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5 p-3.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {gt`Workspace`}
                </span>
                <Select
                  value={selectedProjectOption?.id ?? projectId ?? ""}
                  disabled={!editable || projects.length === 0}
                  onValueChange={(value) => {
                    const next = projectOptions.find((project) => project.id === value);
                    if (next && next !== selectedProjectOption) setProjectId(next.id);
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Project`} className="w-full">
                    <SelectValue>
                      {selectedProject ? (
                        <ProjectLabel project={selectedProject} />
                      ) : (
                        gt`Choose a project`
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {projectOptions.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        <ProjectLabel project={project} />
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </section>

            {/* Optional Sidebar Group Selector + Quiet Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {organization.groups.length > 0 ? (
                  <Select
                    value={assignedGroupId ?? "__none__"}
                    onValueChange={(value) => {
                      const nextGroup = value === "__none__" ? null : (value ?? null);
                      if (bot) {
                        updateBotOrganization((current) =>
                          assignBotToGroup(current, botKey, nextGroup),
                        );
                      } else {
                        setGroupOnCreate(nextGroup);
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Sidebar group`} className="min-w-36">
                      <SelectValue>
                        {assignedGroupId
                          ? (organization.groups.find((g) => g.id === assignedGroupId)?.name ??
                            gt`Ungrouped`)
                          : gt`Ungrouped`}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="__none__">{gt`Ungrouped`}</SelectItem>
                      {organization.groups.map((group) => (
                        <SelectItem key={group.id} value={group.id}>
                          {group.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : null}

                {!bot ? (
                  <button
                    type="button"
                    onClick={() => setPinOnCreate((prev) => !prev)}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      pinOnCreate
                        ? "border-foreground/25 bg-accent text-foreground"
                        : "border-border/60 bg-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <PinIcon aria-hidden className="size-3" />
                    <span>{pinOnCreate ? gt`Pinned to top` : gt`Pin to sidebar top`}</span>
                  </button>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!editable}
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => {
                      void client.memory({ agentId: id }).then(
                        (entries) => setRemoval(entries.length),
                        (cause: unknown) => setError(cause),
                      );
                    }}
                  >
                    <Trash2Icon className="size-3.5" />
                    {gt`Remove bot`}
                  </Button>
                )}
              </div>

              {!bot ? (
                <Button
                  size="default"
                  disabled={!editable || draft === null}
                  onClick={create}
                  className="rounded-full px-6"
                >
                  {busy ? gt`Creating…` : gt`Create & start chatting`}
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {gt`Changes save automatically`}
                </span>
              )}
            </div>
          </>
        ) : bot ? (
          <MemoryStudioTab
            bot={bot}
            environmentId={environmentId}
            memoryMode={memoryMode}
            editable={editable}
            onMemoryModeChange={setMemoryMode}
          />
        ) : null}
      </div>

      <AlertDialog
        open={removal !== null}
        onOpenChange={(open) => {
          if (!open) setRemoval(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Delete bot and its memory?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`${{ name: bot?.agent.name ?? "" }} is a bot. Deleting it also deletes its ${plural({ count: removal ?? 0 }, { one: part`${n} memory`, other: part`${n} memories` })}, and its chat becomes a normal chat.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>{gt`Cancel`}</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setRemoval(null);
                remove();
              }}
            >
              {gt`Delete`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      <AlertDialog
        open={adoptRefusal !== null}
        onOpenChange={(open) => {
          if (!open) setAdoptRefusal(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Can't use this chat`}</AlertDialogTitle>
            <AlertDialogDescription>{adoptRefusal}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>{gt`OK`}</AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </WorkspaceViewLayout>
  );
}

function BotError({ error }: { readonly error: unknown }) {
  const gt = useGT();
  if (error === null) return null;
  return (
    <div
      role="alert"
      className="grid gap-1 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3"
    >
      <p className="text-sm text-destructive">{errorText(error, gt)}</p>
      <ErrorDetails detail={describeError(error).detail} />
    </div>
  );
}

function ProjectLabel({ project }: { readonly project: TasksWebProject }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ProjectFavicon project={project.favicon} className="size-4 shrink-0" />
      <span className="truncate">{project.name}</span>
    </span>
  );
}

function MemoryStudioTab({
  bot,
  environmentId,
  memoryMode,
  editable,
  onMemoryModeChange,
}: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly memoryMode: BotMemoryMode;
  readonly editable: boolean;
  readonly onMemoryModeChange: (mode: BotMemoryMode) => void;
}) {
  const gt = useGT();
  const managed = memoryMode === "agent";
  const client = readTasksWebClient(environmentId).bots;
  const canWrite = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.remember);
  const thread = useThreadShell(scopeThreadRef(environmentId, bot.threadId));
  const [entries, setEntries] = useState<ReadonlyArray<BotMemory> | null>(null);
  const [proposals, setProposals] = useState<ReadonlyArray<BotMemoryProposal>>([]);
  const [newMemoryText, setNewMemoryText] = useState("");
  const [error, setError] = useState<unknown>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads the bot's memories and pending proposals on mount and after runs finish.
  useEffect(() => {
    let disposed = false;
    void Promise.all([
      client.memory({ agentId: bot.agent.id }),
      client
        .proposals({ agentId: bot.agent.id })
        .catch(() => [] as ReadonlyArray<BotMemoryProposal>),
    ]).then(
      ([memory, nextProposals]) => {
        if (!disposed) {
          setEntries(memory);
          setProposals(nextProposals);
        }
      },
      (cause: unknown) => {
        if (!disposed) setError(cause);
      },
    );
    return () => {
      disposed = true;
    };
  }, [
    client,
    bot.agent.id,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Run changes refresh facts saved through MCP while this page stays open.
    thread?.latestRun?.runId,
    thread?.latestRun?.status,
  ]);

  const mutate = async (run: () => Promise<unknown>) => {
    setError(null);
    try {
      await run();
      const [memory, nextProposals] = await Promise.all([
        client.memory({ agentId: bot.agent.id }),
        client
          .proposals({ agentId: bot.agent.id })
          .catch(() => [] as ReadonlyArray<BotMemoryProposal>),
      ]);
      setEntries(memory);
      setProposals(nextProposals);
    } catch (cause) {
      setError(cause);
    }
  };

  const addMemory = () => {
    const trimmed = newMemoryText.trim();
    if (trimmed.length === 0 || !canWrite) return;
    setNewMemoryText("");
    void mutate(() =>
      client.remember({
        agentId: bot.agent.id,
        id: `user:${randomUUID()}`,
        projectId: null,
        text: trimmed.slice(0, 2000),
        source: "studio:manual",
      }),
    );
  };

  const context = botMemoryContext(entries ?? []);
  const inContext = new Set(context.selected.map((entry) => entry.id));
  const budgetPct = Math.min(100, Math.round((context.used / BOT_MEMORY_CONTEXT_BUDGET) * 100));

  return (
    <div className="flex flex-col gap-4">
      <BotError error={error} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card/45 p-4">
        <div className="space-y-0.5">
          <div className="text-sm font-medium text-foreground">{gt`Memory storage`}</div>
          <p className="text-xs text-muted-foreground">
            {managed
              ? gt`The agent manages its own memory.`
              : gt`Evie injects locked & learned facts on every turn. Type “记住：…” in chat to save instantly.`}
          </p>
        </div>
        <div className="inline-flex rounded-full bg-muted/70 p-0.5">
          {(["evie", "agent"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              disabled={!editable}
              onClick={() => onMemoryModeChange(mode)}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-all",
                memoryMode === mode
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {mode === "evie" ? gt`Evie memory` : gt`Agent managed`}
            </button>
          ))}
        </div>
      </div>

      {!managed ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-card/45 p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{gt`Context injection budget`}</span>
            <span className="tabular-nums">
              {context.used.toLocaleString()} / {BOT_MEMORY_CONTEXT_BUDGET.toLocaleString()}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              style={{ width: `${budgetPct}%` }}
              className="h-full rounded-full bg-foreground/75 transition-[width] duration-300"
            />
          </div>
          {canWrite ? (
            <div className="flex items-center gap-2 pt-1">
              <Input
                value={newMemoryText}
                placeholder={gt`Add a locked rule or fact...`}
                aria-label={gt`Add memory`}
                onChange={(event) => setNewMemoryText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    addMemory();
                  }
                }}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={newMemoryText.trim().length === 0}
                onClick={addMemory}
              >
                <PlusIcon className="size-3.5" />
                {gt`Add`}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {!managed && proposals.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
          <div className="text-xs font-medium text-foreground">
            {gt`Pending memory suggestions (${{ count: proposals.length }})`}
          </div>
          {proposals.map((proposal) => (
            <div
              key={proposal.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-border/70 bg-background p-3"
            >
              <p className="min-w-0 flex-1 whitespace-pre-wrap text-xs text-foreground">
                {proposal.text}
              </p>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!canWrite}
                  onClick={() =>
                    void mutate(() =>
                      client.acceptProposal({ agentId: bot.agent.id, id: proposal.id }),
                    )
                  }
                >
                  <CheckIcon className="size-3" />
                  {gt`Accept`}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!canWrite}
                  onClick={() =>
                    void mutate(() =>
                      client.rejectProposal({ agentId: bot.agent.id, id: proposal.id }),
                    )
                  }
                >
                  <XIcon className="size-3" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/60 bg-card/45">
        {context.entries.map((entry) => (
          <MemoryEntry
            key={`${entry.id}:${entry.updatedAt}`}
            entry={entry}
            inContext={!managed && inContext.has(entry.id)}
            disabled={!canWrite}
            onSave={(value) => {
              void mutate(() => client.remember({ ...entry, text: value }));
            }}
            onDelete={() => {
              const text = entry.text.length > 200 ? `${entry.text.slice(0, 199)}…` : entry.text;
              void ensureLocalApi()
                .dialogs.confirm(
                  gt`Delete this memory?
${{ text }}`,
                  {
                    variant: "destructive",
                  },
                )
                .then((confirmed) => {
                  if (confirmed)
                    void mutate(() => client.forget({ agentId: bot.agent.id, id: entry.id }));
                });
            }}
          />
        ))}
        {entries?.length === 0 && !managed ? (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            {gt`No memories yet. Add a locked rule above or type “记住：…” in chat.`}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function handleMemoryKey(
  event: ReactKeyboardEvent<HTMLTextAreaElement>,
  onSave: () => void,
  onCancel: () => void,
) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
    event.preventDefault();
    onSave();
  }
}

function MemoryEntry({
  entry,
  inContext,
  disabled,
  onSave,
  onDelete,
}: {
  readonly entry: BotMemory;
  readonly inContext: boolean;
  readonly disabled: boolean;
  readonly onSave: (text: string) => void;
  readonly onDelete: () => void;
}) {
  const gt = useGT();
  const [text, setText] = useState<string | null>(null);
  const open = useRef(false);
  const editing = text !== null;
  const edit = () => {
    open.current = true;
    setText(entry.text);
  };
  const close = (save: boolean) => {
    if (!open.current) return;
    open.current = false;
    const value = text?.trim() ?? "";
    setText(null);
    if (save && value !== "" && value !== entry.text) onSave(value);
  };
  return (
    <div
      className={cn(
        "group/memory flex items-start gap-3 px-4 py-3 transition-colors",
        editing && "bg-muted/40",
      )}
    >
      <div className="grid min-w-0 flex-1 gap-1">
        {editing ? (
          <div className="text-sm text-foreground [&_textarea]:min-h-0 [&_textarea]:resize-none [&_textarea]:p-0">
            <Textarea
              unstyled
              className="block w-full"
              aria-label={gt`Memory text`}
              autoFocus
              maxLength={2000}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onBlur={() => close(true)}
              onKeyDown={(event) =>
                handleMemoryKey(
                  event,
                  () => close(true),
                  () => close(false),
                )
              }
            />
          </div>
        ) : (
          <button
            type="button"
            disabled={disabled}
            className={cn(
              "cursor-text whitespace-pre-wrap break-words text-left text-sm leading-relaxed outline-none",
              !inContext && "text-muted-foreground",
            )}
            onClick={edit}
          >
            {entry.text}
          </button>
        )}
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {entry.owner === "user" ? (
            <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-foreground/75">
              <LockIcon aria-hidden className="size-2.5" />
              {gt`Locked`}
            </span>
          ) : null}
          <span className="truncate">
            {editing ? gt`Enter to save · Esc to cancel` : formatRelativeTimeLabel(entry.updatedAt)}
          </span>
        </div>
      </div>
      {editing ? null : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Delete memory`}
                disabled={disabled}
                className="opacity-0 group-focus-within/memory:opacity-100 group-any-hover/memory:opacity-100 pointer-coarse:opacity-100"
                onClick={onDelete}
              >
                <XIcon />
              </Button>
            }
          />
          <TooltipPopup side="top">{gt`Delete memory`}</TooltipPopup>
        </Tooltip>
      )}
    </div>
  );
}

const MARKETPLACE_COLLAPSED_COUNT = 6;

export function BotMarketplaceSection({
  activeBlueprintId,
  category,
  query,
  expanded,
  editable,
  canQuickCreate,
  onCategoryChange,
  onQueryChange,
  onToggleExpanded,
  onSelect,
  onQuickCreate,
}: {
  readonly activeBlueprintId: string | null;
  readonly category: "all" | BotBlueprintCategory;
  readonly query: string;
  readonly expanded: boolean;
  readonly editable: boolean;
  readonly canQuickCreate: boolean;
  readonly onCategoryChange: (next: "all" | BotBlueprintCategory) => void;
  readonly onQueryChange: (next: string) => void;
  readonly onToggleExpanded: () => void;
  readonly onSelect: (blueprint: BotBlueprint) => void;
  readonly onQuickCreate: (blueprint: BotBlueprint) => void;
}) {
  const gt = useGT();
  const normalizedQuery = query.trim().toLowerCase();
  const heroBlueprint = BOT_BLUEPRINTS.find((item) => item.featuredHero) ?? BOT_BLUEPRINTS[0]!;
  const showHeroCard =
    normalizedQuery === "" && (category === "all" || category === heroBlueprint.category);

  const catalogItems = useMemo(() => {
    return BOT_BLUEPRINTS.filter((item) => {
      if (showHeroCard && item.id === heroBlueprint.id) return false;
      if (category !== "all" && item.category !== category) return false;
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.tagline.toLowerCase().includes(normalizedQuery) ||
        item.role.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [category, heroBlueprint.id, normalizedQuery, showHeroCard]);

  const shouldSlice = category === "all" && normalizedQuery === "" && !expanded;
  const visibleItems = shouldSlice
    ? catalogItems.slice(0, MARKETPLACE_COLLAPSED_COUNT)
    : catalogItems;
  const hiddenCount = catalogItems.length - visibleItems.length;

  const categoryLabelOf = (id: BotBlueprintCategory) =>
    BOT_BLUEPRINT_CATEGORIES.find((entry) => entry.id === id)?.label ?? id;

  return (
    <section
      data-testid="bot-marketplace"
      className="flex flex-col gap-3.5 rounded-2xl border border-border/60 bg-card/35 p-4"
    >
      {/* Header + Inline Search */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <SparklesIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span>{gt`Bot Marketplace`}</span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {gt`Pick a ready-made specialist, or let Bot Builder design and create one for you.`}
          </p>
        </div>
        <div className="relative w-full sm:w-52">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={gt`Search templates...`}
            aria-label={gt`Search bot templates`}
            className="h-8 w-full rounded-lg border border-border/60 bg-background/70 pr-3 pl-8 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-foreground/30 focus:bg-background"
          />
        </div>
      </div>

      {/* #1 Featured Hero Card: Bot Builder */}
      {showHeroCard ? (
        <div
          data-testid={`studio-blueprint-${heroBlueprint.id}`}
          style={{
            background: `linear-gradient(135deg, ${heroBlueprint.color}14 0%, transparent 62%)`,
          }}
          className={cn(
            "relative flex flex-col gap-3 rounded-2xl border p-3.5 transition-all sm:flex-row sm:items-center sm:justify-between",
            activeBlueprintId === heroBlueprint.id
              ? "border-foreground/30 shadow-2xs"
              : "border-border/75 hover:border-foreground/20",
          )}
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex size-13 shrink-0 items-center justify-center rounded-2xl bg-background/80 shadow-2xs ring-1 ring-border/50">
              <BotShapePreview
                engine={heroBlueprint.engine}
                icon={heroBlueprint.icon}
                color={heroBlueprint.color}
                size={42}
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-semibold text-foreground">{heroBlueprint.name}</span>
                {heroBlueprint.badge ? (
                  <span
                    style={{
                      backgroundColor: `${heroBlueprint.color}1f`,
                      color: heroBlueprint.color,
                    }}
                    className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                  >
                    {heroBlueprint.badge}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {heroBlueprint.tagline}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:flex-col sm:items-stretch lg:flex-row lg:items-center">
            <Button
              size="sm"
              disabled={!canQuickCreate}
              data-testid={`studio-blueprint-quick-create-${heroBlueprint.id}`}
              onClick={() => onQuickCreate(heroBlueprint)}
              className="rounded-full px-3.5 text-xs"
            >
              {gt`Add & chat`}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!editable}
              onClick={() => onSelect(heroBlueprint)}
              className="rounded-full px-3 text-xs"
            >
              {gt`Customize`}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Category Filter Pills */}
      <div
        role="tablist"
        aria-label={gt`Bot marketplace categories`}
        className="flex flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={category === "all"}
          onClick={() => onCategoryChange("all")}
          className={cn(
            "cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
            category === "all"
              ? "bg-foreground text-background"
              : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {gt`All (${{ count: BOT_BLUEPRINTS.length }})`}
        </button>
        {BOT_BLUEPRINT_CATEGORIES.map((entry) => {
          const selected = category === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onCategoryChange(entry.id)}
              className={cn(
                "cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                selected
                  ? "bg-foreground text-background"
                  : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {entry.label}
            </button>
          );
        })}
      </div>

      {/* Template Grid */}
      {visibleItems.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((blueprint) => {
            const selected = activeBlueprintId === blueprint.id;
            return (
              <div
                key={blueprint.id}
                data-testid={`studio-blueprint-${blueprint.id}`}
                className={cn(
                  "group/card flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition-all duration-150",
                  selected
                    ? "border-foreground/30 bg-accent/65 shadow-2xs"
                    : "border-border/60 bg-background/60 hover:border-border hover:bg-accent/35",
                )}
              >
                <button
                  type="button"
                  disabled={!editable}
                  onClick={() => onSelect(blueprint)}
                  className="flex cursor-pointer items-start gap-2.5 text-left outline-none"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-card shadow-2xs ring-1 ring-border/50">
                    <BotShapePreview
                      engine={blueprint.engine}
                      icon={blueprint.icon}
                      color={blueprint.color}
                      size={28}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {blueprint.name}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                      {blueprint.tagline}
                    </p>
                  </div>
                </button>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="rounded-md bg-muted/65 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {blueprint.badge ?? categoryLabelOf(blueprint.category)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={() => onSelect(blueprint)}
                      className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45"
                    >
                      {gt`Use`}
                    </button>
                    <button
                      type="button"
                      disabled={!canQuickCreate}
                      onClick={() => onQuickCreate(blueprint)}
                      className="cursor-pointer rounded-md bg-foreground/90 px-2 py-0.5 text-[11px] font-medium text-background transition-colors hover:bg-foreground disabled:opacity-45"
                    >
                      {gt`Quick add`}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border/60 py-6 text-center text-xs text-muted-foreground">
          {gt`No matching templates found. Try another keyword or customize one below.`}
        </div>
      )}

      {/* Expand / Collapse Footer */}
      {category === "all" &&
      normalizedQuery === "" &&
      catalogItems.length > MARKETPLACE_COLLAPSED_COUNT ? (
        <div className="flex justify-center pt-0.5">
          <button
            type="button"
            data-testid="bot-marketplace-toggle-all"
            onClick={onToggleExpanded}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-background/70 px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-border hover:text-foreground"
          >
            <span>
              {expanded
                ? gt`Show fewer templates`
                : gt`Show all ${{ count: hiddenCount }} more templates`}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3 transition-transform", expanded && "rotate-180")}
            />
          </button>
        </div>
      ) : null}
    </section>
  );
}
