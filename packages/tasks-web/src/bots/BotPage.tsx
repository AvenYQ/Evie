import { useEffect, useMemo, useRef, useState } from "react";
import { useCanGoBack, useLocation, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  BoxIcon,
  CheckIcon,
  ChevronDownIcon,
  DicesIcon,
  FolderLockIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  LaptopIcon,
  MessageSquareIcon,
  PinIcon,
  PinOffIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { n, part, plural, useGT, useMessages } from "gt-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { describeError } from "@t3tools/client-runtime/errors";
import {
  inferProjectTitleFromPath,
  isScratchProject,
} from "@t3tools/client-runtime/state/projects";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_RUNTIME_MODE, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  BOTS_RPC_METHODS,
  defaultBotAppearance,
  TaskAgentId,
  type Bot,
  type BotAppearance,
  type BotAvatarEngineId,
  type BotAvatarExpressionId,
  type BotDelegateCompletionPolicy,
  type BotWriteInput,
} from "@t3tools/tasks-contracts/v1";
import {
  useServerConfigs,
  useThreadShell,
  waitForThreadShell,
} from "../../../../apps/web/src/state/entities.ts";
import {
  useConnectedEnvironmentIds,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import { useComputerNames } from "../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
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
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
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
import { readLocalApi } from "../../../../apps/web/src/localApi.ts";
import {
  claimPendingBotWorkspacePath,
  isPrivateBotWorkspaceProject,
  rememberBotPrivateWorkspace,
  useSidebarProjectClaims,
} from "../../../../apps/web/src/product/sidebarProjectClaims.ts";
import { cn, randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import type { TasksWebProject } from "../ui/shared.ts";
import { pickerProjectFor, pickerProjects, taskProjectsOf } from "../ui/taskProjects.ts";
import { useSidebarProjectSnapshots } from "../ui/useWorkspaceData.ts";
import { WorkspaceViewLayout } from "../ui/WorkspaceViewLayout.tsx";
import { BotAvatar, BotShapePreview } from "./avatar/BotAvatar.tsx";
import {
  BOT_AVATAR_EXPRESSIONS,
  BOT_AVATAR_SWATCHES,
  BOT_STUDIO_MATERIAL_TABS,
  hexToLegacyColor,
  materialTabForEngine,
  resolveBotAvatarConfig,
  resolveMaterialTabSwitch,
  shapeGroupsForMaterialTab,
  type BotAvatarState,
  type BotStudioMaterialTabId,
} from "./avatar/avatarCatalog.ts";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { useAutosave } from "./botAutosave.ts";
import {
  BOT_BLUEPRINT_CATEGORIES,
  BOT_BLUEPRINTS,
  buildConversationalCharterInstructions,
  composeThreePartCharter,
  parseThreePartCharter,
  resolveDefaultBlankBotProjectId,
  resolveDefaultProjectIdForBlueprint,
  type BotBlueprint,
  type BotBlueprintCategory,
  type BotCharterDraft,
} from "./botBlueprints.ts";
import { botsChanged, errorCode, errorReason, errorText, useBots } from "./botData.tsx";
import { BotMountedFolders } from "./BotMountedFolders.tsx";
import { botOrderKey } from "./botOrder.ts";

export { BotMountedFolders };
import {
  assignBotToGroup,
  botGroupIdOf,
  togglePinBot,
  updateBotOrganization,
  useBotOrganization,
} from "./botOrganization.ts";
import { BOT_WORKBENCH_AUTO_OPEN_MIN_WIDTH, setBotWorkbenchDismissed } from "./botWorkbenchPref.ts";

const NO_SERVER_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const CREATE_PRIVATE_WORKSPACE_VALUE = "__evie_create_private_workspace__";
const PICK_LOCAL_FOLDER_VALUE = "__evie_pick_local_folder__";

function normalizeWorkspacePath(value: string): string {
  const slashes = value.trim().replaceAll("\\", "/").replace(/\/+$/g, "");
  return slashes.length === 0 ? "/" : slashes;
}

function compactWorkspacePath(value: string): string {
  return value.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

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
      key={`${environmentId}:${threadId ?? "new"}`}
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
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const computerNames = useComputerNames();
  const availableEnvironments = useMemo(
    () =>
      [
        ...new Set([
          ...(primaryEnvironmentId ? [primaryEnvironmentId] : []),
          ...connectedEnvironmentIds,
          environmentId,
        ]),
      ] as ReadonlyArray<EnvironmentId>,
    [connectedEnvironmentIds, environmentId, primaryEnvironmentId],
  );
  const currentComputerName = computerNames.get(environmentId) ?? null;
  const configs = useServerConfigs();
  const projectClaims = useSidebarProjectClaims();
  const scratchWorkspaceRoot = configs.get(environmentId)?.scratchWorkspaceRoot;
  const snapshots = useSidebarProjectSnapshots(false, { includePrivateBotWorkspaces: true });
  const [createdWorkspaces, setCreatedWorkspaces] = useState<
    ReadonlyArray<TasksWebProject & { readonly defaultModelSelection: ModelSelection | null }>
  >([]);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const botIsPrivateWorkspace = bot?.privateWorkspace === true;
  const botProjectId = bot?.projectId;
  const projects = useMemo(() => {
    const base = taskProjectsOf(snapshots)
      .filter((project) => project.environmentId === environmentId)
      .map((project) => {
        const scratch =
          project.isScratch === true ||
          isScratchProject(
            {
              workspaceRoot: project.workspaceRoot,
              ...(project.isScratch ? { isScratch: true as const } : {}),
            },
            scratchWorkspaceRoot,
          );
        const privateBot =
          !scratch &&
          ((botIsPrivateWorkspace && botProjectId === project.id) ||
            isPrivateBotWorkspaceProject(project, projectClaims, scratchWorkspaceRoot));
        return {
          ...project,
          ...(scratch ? { isScratch: true } : {}),
          ...(privateBot ? { isPrivateBotWorkspace: true } : {}),
        };
      });
    if (createdWorkspaces.length === 0) return base;
    const known = new Set(base.map((project) => project.id));
    const extras = createdWorkspaces.filter((workspace) => !known.has(workspace.id));
    return extras.length === 0 ? base : [...base, ...extras];
  }, [
    botIsPrivateWorkspace,
    botProjectId,
    createdWorkspaces,
    environmentId,
    projectClaims,
    scratchWorkspaceRoot,
    snapshots,
  ]);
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
  const [avatarExpression, setAvatarExpression] = useState<BotAvatarExpressionId>(
    initialResolvedAvatar.expression,
  );
  const [previewState, setPreviewState] = useState<BotAvatarState>("idle");
  const isZh = useIsZhLocale();
  const [activeBlueprintId, setActiveBlueprintId] = useState<string | null>(null);
  const [marketCategory, setMarketCategory] = useState<"all" | BotBlueprintCategory>("all");
  const [marketQuery, setMarketQuery] = useState("");
  const [marketExpanded, setMarketExpanded] = useState(false);
  const customizerRef = useRef<HTMLDivElement | null>(null);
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
  const [soulEditorMode, setSoulEditorMode] = useState<"freeform" | "charter">("freeform");
  const [quickGoal, setQuickGoal] = useState("");
  const charterParts = useMemo(() => parseThreePartCharter(instructions), [instructions]);
  const updateCharterPart = (key: keyof BotCharterDraft, value: string) => {
    setInstructions(composeThreePartCharter({ ...charterParts, [key]: value }));
  };
  const [explicitProjectId, setExplicitProjectId] = useState<ProjectId | null>(
    bot?.projectId ?? source?.projectId ?? null,
  );
  const [workspaceTouched, setWorkspaceTouched] = useState(
    bot !== undefined || threadId !== undefined,
  );
  const projectId = explicitProjectId ?? resolveDefaultBlankBotProjectId(projectOptions);
  const selectedProject = projects.find((project) => project.id === projectId);
  const selectedProjectOption = selectedProject
    ? pickerProjectFor(projectOptions, selectedProject)
    : undefined;
  const [selectedOverride, setSelection] = useState<ModelSelection | undefined>(
    bot?.agent.config.modelSelection ??
      source?.modelSelection ??
      projectOptions.find((project) => project.defaultModelSelection)?.defaultModelSelection ??
      undefined,
  );
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>(
    bot?.agent.config.runtimeMode ?? source?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
  );
  const [delegateCompletionPolicy, setDelegateCompletionPolicy] =
    useState<BotDelegateCompletionPolicy>(
      bot?.agent.config.delegateCompletionPolicy ?? "pause_for_user",
    );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [adoptRefusal, setAdoptRefusal] = useState<string | null>(null);
  const [removal, setRemoval] = useState<number | null>(null);
  const canWrite = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.save);
  const canCreateWorkspace = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.createWorkspace,
  );
  const canPickLocalFolder =
    canCreateWorkspace &&
    environmentId === primaryEnvironmentId &&
    typeof window !== "undefined" &&
    window.desktopBridge !== undefined;
  const providersByEnvironment = useEnvironmentProviders();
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

  const appearance: BotAppearance = useMemo(() => {
    const base = bot?.appearance ?? defaultBotAppearance(id);
    return {
      ...base,
      color: hexToLegacyColor(avatarColor),
      avatarEngine,
      avatarIcon,
      avatarColor,
      avatarExpression,
    };
  }, [bot?.appearance, id, avatarColor, avatarEngine, avatarExpression, avatarIcon]);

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
          memoryMode: bot?.memoryMode ?? "evie",
          appearance,
          config: {
            ...bot?.agent.config,
            role: role.trim() || gt`Personal assistant`,
            instructions,
            modelSelection: selection,
            runtimeMode,
            delegateCompletionPolicy,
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
    delegateCompletionPolicy,
    projectId,
    avatarEngine,
    avatarIcon,
    avatarColor,
    avatarExpression,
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

  const createWithCharterInterview = () => {
    const trimmedGoal = quickGoal.trim();
    if (!editable || !trimmedGoal || selection === undefined || projectId === null) return;
    const derivedName =
      name.trim() ||
      trimmedGoal
        .replace(/^(?:帮我|请帮我|我想做一个|创建一个|新建一个|做一个|负责)\s*/u, "")
        .split(/[，。,.!！?？\n]/u)[0]
        ?.trim()
        .slice(0, 14) ||
      gt`New Bot`;
    saveAndOpen({
      id,
      projectId,
      allowedProjectIds: [projectId],
      name: derivedName,
      memoryMode: "evie",
      appearance,
      config: {
        role: role.trim() || trimmedGoal.slice(0, 40),
        instructions: buildConversationalCharterInstructions(trimmedGoal, derivedName),
        modelSelection: selection,
        runtimeMode,
        delegateCompletionPolicy,
      },
    });
  };

  const registerCreatedWorkspace = (result: {
    readonly projectId: ProjectId;
    readonly title: string;
    readonly workspaceRoot: string;
    readonly privateWorkspace: boolean;
  }) => {
    if (result.privateWorkspace) {
      rememberBotPrivateWorkspace(environmentId, result.projectId);
    }
    const optimistic: TasksWebProject & { readonly defaultModelSelection: ModelSelection | null } =
      {
        environmentId,
        id: result.projectId,
        name: result.title,
        workspaceRoot: result.workspaceRoot,
        favicon: {
          environmentId,
          title: result.title,
          workspaceRoot: result.workspaceRoot,
        },
        groupKey: `${environmentId}\0bot-workspace:${result.projectId}`,
        pickId: result.projectId,
        defaultModelSelection: null,
        ...(result.privateWorkspace ? { isPrivateBotWorkspace: true } : {}),
      };
    setCreatedWorkspaces((current) => [
      ...current.filter((item) => item.id !== result.projectId),
      optimistic,
    ]);
    setExplicitProjectId(result.projectId);
    setWorkspaceTouched(true);
  };

  const handleCreatePrivateWorkspace = async () => {
    if (!editable || !canCreateWorkspace || creatingWorkspace) return;
    setCreatingWorkspace(true);
    setError(null);
    try {
      const workspaceName = effectiveName || gt`Bot workspace`;
      const created = await client.createWorkspace({ name: workspaceName });
      registerCreatedWorkspace(created);
      toastManager.add({
        type: "success",
        title: gt`Created private workspace`,
        description: compactWorkspacePath(created.workspaceRoot),
      });
    } catch (cause) {
      setError(cause);
      toastManager.add({
        type: "error",
        title: gt`Couldn't create private workspace`,
        description: errorToastDescription(
          cause,
          undefined,
          gt`Couldn't create private workspace: ${{ reason: errorReason(cause, gt) }}. Try again.`,
        ),
      });
    } finally {
      setCreatingWorkspace(false);
    }
  };

  const handlePickLocalFolder = async () => {
    if (!editable || !canPickLocalFolder || creatingWorkspace) return;
    const api = readLocalApi();
    if (!api) return;
    const pickedPath = await api.dialogs.pickFolder().catch(() => null);
    if (!pickedPath) return;
    const normalizedPicked = normalizeWorkspacePath(pickedPath);
    const existing = projects.find(
      (project) => normalizeWorkspacePath(project.workspaceRoot) === normalizedPicked,
    );
    if (existing) {
      setExplicitProjectId(existing.id);
      setWorkspaceTouched(true);
      return;
    }
    setCreatingWorkspace(true);
    setError(null);
    const releasePending = claimPendingBotWorkspacePath(environmentId, pickedPath);
    try {
      const folderName =
        inferProjectTitleFromPath(pickedPath) || effectiveName || gt`Bot workspace`;
      const created = await client.createWorkspace({
        name: folderName,
        workspaceRoot: pickedPath,
      });
      registerCreatedWorkspace(created);
      toastManager.add({
        type: "success",
        title: created.privateWorkspace
          ? gt`Bound private local folder`
          : gt`Selected project folder`,
        description: compactWorkspacePath(created.workspaceRoot),
      });
    } catch (cause) {
      setError(cause);
      toastManager.add({
        type: "error",
        title: gt`Couldn't bind local folder`,
        description: errorToastDescription(
          cause,
          undefined,
          gt`Couldn't bind local folder: ${{ reason: errorReason(cause, gt) }}. Try again.`,
        ),
      });
    } finally {
      releasePending();
      setCreatingWorkspace(false);
    }
  };

  const createFromBlueprint = (blueprint: BotBlueprint) => {
    const targetProjectId = workspaceTouched
      ? projectId
      : (resolveDefaultProjectIdForBlueprint(blueprint, projectOptions) ?? projectId);
    if (!editable || selection === undefined || targetProjectId === null) return;
    const blueprintAppearance: BotAppearance = {
      ...defaultBotAppearance(id),
      color: hexToLegacyColor(blueprint.color),
      avatarEngine: blueprint.engine,
      avatarIcon: blueprint.icon,
      avatarColor: blueprint.color,
      ...(blueprint.expression ? { avatarExpression: blueprint.expression } : {}),
    };
    saveAndOpen({
      id,
      projectId: targetProjectId,
      allowedProjectIds: [targetProjectId],
      name: blueprint.name,
      memoryMode: "evie",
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
    setAvatarExpression(blueprint.expression ?? "natural");
    setPreviewState("idle");
    if (!workspaceTouched) {
      const smartDefault = resolveDefaultProjectIdForBlueprint(blueprint, projectOptions);
      if (smartDefault !== null) setExplicitProjectId(smartDefault);
    }
    if (scrollToCustomizer) {
      customizerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const activeMaterialTab = materialTabForEngine(avatarEngine);
  const shapeGroups = shapeGroupsForMaterialTab(activeMaterialTab);

  const handleMaterialTabChange = (nextTab: BotStudioMaterialTabId) => {
    const resolved = resolveMaterialTabSwitch(nextTab, avatarIcon);
    setAvatarEngine(resolved.engine);
    setAvatarIcon(resolved.icon);
  };

  const randomizeAvatar = () => {
    const tabs = BOT_STUDIO_MATERIAL_TABS;
    const nextTab = tabs[Math.floor(Math.random() * tabs.length)]!;
    const groups = shapeGroupsForMaterialTab(nextTab.id);
    const allShapes = groups.flatMap((group) =>
      group.shapes.map((shape) => ({ engine: shape.engine ?? group.engine, id: shape.id })),
    );
    const picked = allShapes[Math.floor(Math.random() * allShapes.length)]!;
    const nextSwatch =
      BOT_AVATAR_SWATCHES[Math.floor(Math.random() * BOT_AVATAR_SWATCHES.length)]!.hex;
    const nextExpression =
      BOT_AVATAR_EXPRESSIONS[Math.floor(Math.random() * BOT_AVATAR_EXPRESSIONS.length)]!.id;
    setAvatarEngine(picked.engine);
    setAvatarIcon(picked.id);
    setAvatarColor(nextSwatch);
    setAvatarExpression(nextExpression);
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

  return (
    <WorkspaceViewLayout
      title={
        bot
          ? bot.agent.name
          : threadId
            ? gt`Turn into bot`
            : availableEnvironments.length > 1 && currentComputerName
              ? gt`New bot · ${{ computer: currentComputerName }}`
              : gt`New bot`
      }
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

        {/* Target Computer Picker (Creation Mode when multiple computers are connected) */}
        {!bot && !threadId && availableEnvironments.length > 1 ? (
          <section
            data-testid="bot-studio-target-computer"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border/65 bg-card/55 px-4 py-2.5"
          >
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
              <LaptopIcon aria-hidden className="size-3.5 text-muted-foreground" />
              <span>{gt`Create on computer`}</span>
            </span>
            <div
              role="radiogroup"
              aria-label={gt`Target computer`}
              className="inline-flex flex-wrap items-center gap-1 rounded-full bg-muted/70 p-0.5 text-[11.5px]"
            >
              {availableEnvironments.map((envId) => {
                const selected = envId === environmentId;
                const label = computerNames.get(envId) ?? String(envId);
                return (
                  <button
                    key={envId}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`bot-studio-target-env-${envId}`}
                    onClick={() => {
                      if (!selected) {
                        void navigate({
                          to: "/bots",
                          search: { environment: envId },
                          replace: true,
                        } as never);
                      }
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-all duration-150",
                      selected
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {selected ? <CheckIcon aria-hidden className="size-3 text-primary" /> : null}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {bot && restoreNotices.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
            {restoreNotices.map((notice) => (
              <div key={notice.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-[13px] font-medium text-foreground">{notice.title}</div>
                  <p className="text-[11.5px] text-muted-foreground">{notice.message}</p>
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

        {/* Grok-Bot-Style Marketplace + 1-Sentence Conversational Charter Studio (Creation Mode Only) */}
        {!bot && !threadId ? (
          <>
            <section
              data-testid="bot-quick-interview-card"
              className="flex flex-col gap-2.5 rounded-xl border border-primary/25 bg-primary/[0.04] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                  <SparklesIcon aria-hidden className="size-3.5 text-primary" />
                  <span>{gt`1-sentence create & interview`}</span>
                </div>
                <span className="text-[11.5px] text-muted-foreground">
                  {gt`Bot asks 2-3 quick questions in chat to lock its 3-part Charter`}
                </span>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  value={quickGoal}
                  disabled={!editable || busy}
                  data-testid="bot-quick-interview-input"
                  aria-label={gt`Describe what this bot should own`}
                  placeholder={gt`e.g. Track competitor updates every Monday morning and send a cited brief...`}
                  onChange={(event) => setQuickGoal(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.nativeEvent.isComposing &&
                      quickGoal.trim().length > 0
                    ) {
                      event.preventDefault();
                      createWithCharterInterview();
                    }
                  }}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3 text-[13px] text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-primary/50"
                />
                <Button
                  size="sm"
                  data-testid="bot-quick-interview-submit"
                  disabled={
                    !editable ||
                    busy ||
                    quickGoal.trim().length === 0 ||
                    selection === undefined ||
                    projectId === null
                  }
                  onClick={createWithCharterInterview}
                >
                  <MessageSquareIcon className="size-3.5" />
                  {gt`Create & interview`}
                </Button>
              </div>
            </section>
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
          </>
        ) : null}

        {/* Open Centered Hero Stage: Live Interactive Avatar + Inline Editable Title */}
        <div ref={customizerRef} className="scroll-mt-4">
          {!bot && !threadId ? (
            <div className="mb-3 flex items-center gap-3">
              <div className="h-px flex-1 bg-border/60" />
              <span className="text-[11.5px] font-medium text-muted-foreground">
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
                state={previewState}
                live
                interactive
                brushable
              />
            </div>

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span className="text-[11.5px] text-muted-foreground/75">
                {avatarEngine === "bloub-plush"
                  ? zhEn(isZh, "拖拽可撸毛 · 点击试试互动", "Drag to brush fur · Click to interact")
                  : zhEn(isZh, "点击头像试试互动", "Click avatar to interact")}
              </span>
              <span aria-hidden className="text-[11.5px] text-muted-foreground/35">
                ·
              </span>
              <div
                role="radiogroup"
                aria-label={zhEn(isZh, "预览状态", "Preview state")}
                className="inline-flex items-center gap-0.5 rounded-full bg-muted/55 p-0.5"
              >
                {(
                  [
                    ["idle", zhEn(isZh, "待机", "Idle")],
                    ["thinking", zhEn(isZh, "思考", "Think")],
                    ["working", zhEn(isZh, "工作", "Work")],
                    ["done", zhEn(isZh, "完成", "Done")],
                    ["blocked", zhEn(isZh, "卡住", "Blocked")],
                  ] as const
                ).map(([stateId, stateLabel]) => (
                  <button
                    key={stateId}
                    type="button"
                    role="radio"
                    aria-checked={previewState === stateId}
                    data-testid={`studio-preview-state-${stateId}`}
                    onClick={() => setPreviewState(stateId)}
                    className={cn(
                      "cursor-pointer rounded-full px-2 py-0.5 text-[11.5px] font-medium transition-colors",
                      previewState === stateId
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {stateLabel}
                  </button>
                ))}
              </div>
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
              className="mt-0.5 w-full max-w-md rounded-lg bg-transparent px-3 py-0.5 text-center text-[13px] text-muted-foreground outline-none transition-colors placeholder:text-muted-foreground/40 hover:bg-muted/30 focus:bg-muted/40 focus:text-foreground"
            />
          </section>
        </div>

        {/* Visual Avatar Customizer: 4 Curated Materials + Color Orbs + Resting Expression + Real SVG Shape Gallery */}
        <section className="flex flex-col gap-3.5 rounded-xl border border-border/60 bg-card/45 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="radiogroup"
              aria-label={gt`Avatar style`}
              className="inline-flex items-center gap-0.5 rounded-full bg-muted/70 p-0.5"
            >
              {BOT_STUDIO_MATERIAL_TABS.map((tab) => {
                const selected = activeMaterialTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={!editable}
                    data-testid={`studio-material-${tab.id}`}
                    onClick={() => handleMaterialTabChange(tab.id)}
                    className={cn(
                      "cursor-pointer rounded-full px-3 py-1 text-[11.5px] font-medium transition-all duration-150",
                      selected
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tab.label}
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

          {/* Resting Personality Expression Strip (universal across all 4 materials) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-0.5 text-[11.5px] font-medium text-muted-foreground">
              {zhEn(isZh, "常驻表情", "Expression")}
            </span>
            <div
              role="radiogroup"
              aria-label={zhEn(isZh, "常驻表情", "Resting expression")}
              className="flex flex-wrap items-center gap-1"
            >
              {BOT_AVATAR_EXPRESSIONS.map((item) => {
                const selected = avatarExpression === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={!editable}
                    data-testid={`studio-expression-${item.id}`}
                    onClick={() => {
                      setAvatarExpression(item.id);
                      setPreviewState("idle");
                    }}
                    className={cn(
                      "cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-medium transition-all duration-150",
                      selected
                        ? "bg-foreground text-background shadow-2xs"
                        : "bg-muted/55 text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Real Visual Silhouette Shape Gallery */}
          <div role="radiogroup" aria-label={gt`Shape`} className="flex flex-col gap-3">
            {shapeGroups.map((group) => (
              <div key={group.id} className="flex flex-col gap-1.5">
                {shapeGroups.length > 1 ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11.5px] font-medium text-muted-foreground">
                      {group.label}
                    </span>
                    {group.hint ? (
                      <span className="rounded-full bg-muted/75 px-1.5 py-0.25 text-[11.5px] text-muted-foreground">
                        {group.hint}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <div
                  className={cn(
                    "grid grid-cols-6 gap-1.5",
                    group.shapes.length <= 12 ? "sm:grid-cols-6" : "sm:grid-cols-7",
                  )}
                >
                  {group.shapes.map((shape) => {
                    const shapeEngine = shape.engine ?? group.engine;
                    const selected = avatarEngine === shapeEngine && avatarIcon === shape.id;
                    return (
                      <Tooltip key={`${shapeEngine}:${shape.id}`}>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={shape.label}
                              disabled={!editable}
                              data-testid={`studio-shape-${shape.id}`}
                              onClick={() => {
                                setAvatarEngine(shapeEngine);
                                setAvatarIcon(shape.id);
                              }}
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
                            engine={shapeEngine}
                            icon={shape.id}
                            color={avatarColor}
                            expression={avatarExpression}
                            size={32}
                          />
                        </TooltipTrigger>
                        <TooltipPopup side="bottom">{shape.label}</TooltipPopup>
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Editorial SOUL Writing Surface (Freeform or 3-Part Charter) */}
        <section className="flex flex-col rounded-xl border border-border/60 bg-card/45 transition-colors focus-within:border-foreground/25 focus-within:bg-card/75">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3.5 pb-1.5">
            <label
              htmlFor="bot-studio-soul-input"
              className="text-[13px] font-medium text-foreground"
            >
              {gt`Soul instructions`}
            </label>
            <div
              role="radiogroup"
              aria-label={gt`Instruction editor mode`}
              className="inline-flex items-center gap-0.5 rounded-full bg-muted/70 p-0.5 text-[11.5px]"
            >
              <button
                type="button"
                role="radio"
                aria-checked={soulEditorMode === "charter"}
                data-testid="bot-soul-mode-charter"
                onClick={() => setSoulEditorMode("charter")}
                className={cn(
                  "cursor-pointer rounded-full px-2.5 py-0.5 font-medium transition-colors",
                  soulEditorMode === "charter"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {gt`3-Part Charter`}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={soulEditorMode === "freeform"}
                data-testid="bot-soul-mode-freeform"
                onClick={() => setSoulEditorMode("freeform")}
                className={cn(
                  "cursor-pointer rounded-full px-2.5 py-0.5 font-medium transition-colors",
                  soulEditorMode === "freeform"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {gt`Freeform`}
              </button>
            </div>
          </div>

          {soulEditorMode === "charter" ? (
            <div
              data-testid="bot-charter-editor"
              className="flex flex-col gap-3 px-4 pt-1 pb-4 text-[13px]"
            >
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] font-medium text-muted-foreground">{gt`Core mission`}</span>
                <Textarea
                  rows={2}
                  value={charterParts.mission}
                  disabled={!editable}
                  placeholder={gt`What single clear role does this bot own?`}
                  onChange={(event) => updateCharterPart("mission", event.target.value)}
                  onBlur={saveNow}
                  className="min-h-14 text-[13px] leading-[1.45] sm:text-[13px]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300">
                  {gt`1. Autonomous reversible zone (run without asking)`}
                </span>
                <Textarea
                  rows={2}
                  value={charterParts.autonomousZone}
                  disabled={!editable}
                  onChange={(event) => updateCharterPart("autonomousZone", event.target.value)}
                  onBlur={saveNow}
                  className="min-h-14 text-[13px] leading-[1.45] sm:text-[13px]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] font-medium text-sky-700 dark:text-sky-300">
                  {gt`2. Deliverable standard & evidence receipt`}
                </span>
                <Textarea
                  rows={2}
                  value={charterParts.deliverableStandards}
                  disabled={!editable}
                  onChange={(event) =>
                    updateCharterPart("deliverableStandards", event.target.value)
                  }
                  onBlur={saveNow}
                  className="min-h-14 text-[13px] leading-[1.45] sm:text-[13px]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] font-medium text-amber-700 dark:text-amber-300">
                  {gt`3. Irreversible stop boundaries (confirm first)`}
                </span>
                <Textarea
                  rows={2}
                  value={charterParts.stopBoundaries}
                  disabled={!editable}
                  onChange={(event) => updateCharterPart("stopBoundaries", event.target.value)}
                  onBlur={saveNow}
                  className="min-h-14 text-[13px] leading-[1.45] sm:text-[13px]"
                />
              </label>
            </div>
          ) : (
            <div className="px-4 pb-3.5 text-[13px] text-foreground [&_textarea]:max-h-96 [&_textarea]:min-h-[140px] [&_textarea]:resize-y [&_textarea]:px-0 [&_textarea]:py-1 [&_textarea]:text-[13px] [&_textarea]:leading-[1.5]">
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
          )}
        </section>

        {/* Unified Horizontal Capability & Workspace Bar + Mounted Folders */}
        <section className="overflow-hidden rounded-xl border border-border/60 bg-card/45">
          <div className="grid divide-y divide-border/50 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="flex flex-col gap-1.5 p-3.5">
              <span className="text-[11.5px] font-medium text-muted-foreground">{gt`Model`}</span>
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
                <span className="text-[13px] text-muted-foreground">
                  {gt`Configure a provider first`}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1.5 p-3.5">
              <span className="text-[11.5px] font-medium text-muted-foreground">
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
                          <span className="text-[11.5px] leading-4 text-muted-foreground">
                            {m(option.description)}
                          </span>
                        </div>
                      </SelectItem>
                    );
                  })}
                </SelectPopup>
              </Select>
            </div>

            <BotWorkspaceField
              projectOptions={projectOptions}
              selectedProject={selectedProject}
              selectedProjectOption={selectedProjectOption}
              projectId={projectId}
              editable={editable}
              creatingWorkspace={creatingWorkspace}
              canCreateWorkspace={canCreateWorkspace}
              canPickLocalFolder={canPickLocalFolder}
              onSelectProject={(nextId) => {
                setExplicitProjectId(nextId);
                setWorkspaceTouched(true);
              }}
              onCreatePrivateWorkspace={() => {
                void handleCreatePrivateWorkspace();
              }}
              onPickLocalFolder={() => {
                void handlePickLocalFolder();
              }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 px-3.5 py-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[13px] font-medium text-foreground">
                {gt`When called from a project chat`}
              </span>
              <span className="text-[11.5px] text-muted-foreground">
                {delegateCompletionPolicy === "pause_for_user"
                  ? gt`Show full findings and pause for your review before the main chat makes changes.`
                  : gt`Automatically hand findings back and wake the main chat to continue.`}
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label={gt`When called from a project chat`}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted/70 p-0.5"
            >
              {(
                [
                  { id: "pause_for_user", label: gt`Pause for review` },
                  { id: "auto_wake", label: gt`Auto-resume chat` },
                ] as const
              ).map((option) => {
                const selected = delegateCompletionPolicy === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={!editable}
                    data-testid={`studio-delegate-policy-${option.id}`}
                    onClick={() => setDelegateCompletionPolicy(option.id)}
                    className={cn(
                      "cursor-pointer rounded-full px-3 py-1 text-[11.5px] font-medium transition-all duration-150",
                      selected
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <BotMountedFolders
            environmentId={environmentId}
            projectId={projectId}
            workspaceRoot={selectedProject?.workspaceRoot ?? null}
            isScratch={selectedProject?.isScratch === true}
            disabled={!editable}
            variant="studio"
          />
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
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors",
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

          {bot ? (
            <span className="text-[11.5px] text-muted-foreground">{gt`Changes save automatically`}</span>
          ) : null}
        </div>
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

export function BotWorkspaceField({
  projectOptions,
  selectedProject,
  selectedProjectOption,
  projectId,
  editable,
  creatingWorkspace,
  canCreateWorkspace,
  canPickLocalFolder,
  onSelectProject,
  onCreatePrivateWorkspace,
  onPickLocalFolder,
}: {
  readonly projectOptions: ReadonlyArray<TasksWebProject>;
  readonly selectedProject: TasksWebProject | undefined;
  readonly selectedProjectOption: TasksWebProject | undefined;
  readonly projectId: ProjectId | null;
  readonly editable: boolean;
  readonly creatingWorkspace: boolean;
  readonly canCreateWorkspace: boolean;
  readonly canPickLocalFolder: boolean;
  readonly onSelectProject: (projectId: ProjectId) => void;
  readonly onCreatePrivateWorkspace: () => void;
  readonly onPickLocalFolder: () => void;
}) {
  const gt = useGT();
  const scratchOptions = projectOptions.filter((project) => project.isScratch === true);
  const privateWorkspaceOptions = projectOptions.filter(
    (project) => project.isScratch !== true && project.isPrivateBotWorkspace === true,
  );
  const regularProjectOptions = projectOptions.filter(
    (project) => project.isScratch !== true && project.isPrivateBotWorkspace !== true,
  );

  return (
    <div className="flex flex-col gap-1.5 p-3.5" data-testid="bot-workspace-field">
      <span className="text-[11.5px] font-medium text-muted-foreground">{gt`Workspace`}</span>
      <Select
        value={selectedProjectOption?.id ?? projectId ?? ""}
        disabled={
          !editable || creatingWorkspace || (projectOptions.length === 0 && !canCreateWorkspace)
        }
        onValueChange={(value) => {
          if (value === CREATE_PRIVATE_WORKSPACE_VALUE) {
            onCreatePrivateWorkspace();
            return;
          }
          if (value === PICK_LOCAL_FOLDER_VALUE) {
            onPickLocalFolder();
            return;
          }
          const next = projectOptions.find((project) => project.id === value);
          if (next && next !== selectedProjectOption) {
            onSelectProject(next.id);
          }
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label={gt`Workspace`}
          data-testid="bot-workspace-select"
          className="w-full"
        >
          <SelectValue>
            {creatingWorkspace ? (
              <span className="truncate text-muted-foreground">{gt`Creating workspace…`}</span>
            ) : selectedProject ? (
              <ProjectLabel project={selectedProject} compact />
            ) : (
              gt`Choose a workspace`
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup
          align="start"
          alignItemWithTrigger={false}
          matchTriggerWidth={false}
          className="min-w-64"
        >
          {scratchOptions.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              <ProjectLabel project={project} />
            </SelectItem>
          ))}
          {privateWorkspaceOptions.length > 0 ? (
            <SelectGroup>
              <SelectGroupLabel>{gt`Private workspaces`}</SelectGroupLabel>
              {privateWorkspaceOptions.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  <ProjectLabel project={project} />
                </SelectItem>
              ))}
            </SelectGroup>
          ) : null}
          {regularProjectOptions.length > 0 ? (
            <SelectGroup>
              <SelectGroupLabel>{gt`Projects`}</SelectGroupLabel>
              {regularProjectOptions.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  <ProjectLabel project={project} />
                </SelectItem>
              ))}
            </SelectGroup>
          ) : null}
          {canCreateWorkspace ? (
            <>
              {projectOptions.length > 0 ? (
                <div role="separator" className="my-1 h-px bg-border/60" />
              ) : null}
              <SelectItem
                value={CREATE_PRIVATE_WORKSPACE_VALUE}
                data-testid="bot-workspace-create-private"
              >
                <span className="flex min-w-0 items-center gap-2 text-foreground">
                  <FolderPlusIcon aria-hidden className="size-4 shrink-0 text-primary" />
                  <span className="truncate font-medium">{gt`New private workspace`}</span>
                </span>
              </SelectItem>
              {canPickLocalFolder ? (
                <SelectItem value={PICK_LOCAL_FOLDER_VALUE} data-testid="bot-workspace-pick-folder">
                  <span className="flex min-w-0 items-center gap-2 text-foreground">
                    <FolderOpenIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{gt`Choose local folder…`}</span>
                  </span>
                </SelectItem>
              ) : null}
            </>
          ) : null}
        </SelectPopup>
      </Select>
      {selectedProject?.isPrivateBotWorkspace ? (
        <Tooltip>
          <TooltipTrigger
            render={<span className="truncate text-[11.5px] text-muted-foreground" />}
          >
            {gt`Private · hidden from sidebar`} ·{" "}
            {compactWorkspacePath(selectedProject.workspaceRoot)}
          </TooltipTrigger>
          <TooltipPopup>{selectedProject.workspaceRoot}</TooltipPopup>
        </Tooltip>
      ) : selectedProject?.isScratch ? (
        <span className="truncate text-[11.5px] text-muted-foreground">
          {gt`Runs in a shared sandbox without binding a project`}
        </span>
      ) : null}
    </div>
  );
}

function ProjectLabel({
  project,
  compact = false,
}: {
  readonly project: TasksWebProject;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  if (project.isScratch) {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <BoxIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">
          {compact ? gt`General sandbox` : gt`General sandbox (no project)`}
        </span>
      </span>
    );
  }
  if (project.isPrivateBotWorkspace) {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <FolderLockIcon aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="truncate">{project.name}</span>
        <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.25 text-[11.5px] font-medium text-primary">
          {gt({ context: "bot private workspace" })`Private`}
        </span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ProjectFavicon project={project.favicon} className="size-4 shrink-0" />
      <span className="truncate">{project.name}</span>
    </span>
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
      className="flex flex-col gap-3.5 rounded-xl border border-border/60 bg-card/35 p-4"
    >
      {/* Header + Inline Search */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <SparklesIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span>{gt`Bot Marketplace`}</span>
          </div>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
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
            className="h-8 w-full rounded-lg border border-border/60 bg-background/70 pr-3 pl-8 text-[13px] text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-foreground/30 focus:bg-background"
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
            "relative flex flex-col gap-3 rounded-xl border p-3.5 transition-all sm:flex-row sm:items-center sm:justify-between",
            activeBlueprintId === heroBlueprint.id
              ? "border-foreground/30 shadow-2xs"
              : "border-border/75 hover:border-foreground/20",
          )}
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex size-13 shrink-0 items-center justify-center rounded-xl bg-background/80 shadow-2xs ring-1 ring-border/50">
              <BotShapePreview
                engine={heroBlueprint.engine}
                icon={heroBlueprint.icon}
                color={heroBlueprint.color}
                expression={heroBlueprint.expression}
                size={42}
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[13px] font-semibold text-foreground">
                  {heroBlueprint.name}
                </span>
                {heroBlueprint.badge ? (
                  <span
                    style={{
                      backgroundColor: `${heroBlueprint.color}1f`,
                      color: heroBlueprint.color,
                    }}
                    className="rounded-full px-2 py-0.5 text-[11.5px] font-medium"
                  >
                    {heroBlueprint.badge}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-[11.5px] leading-[1.45] text-muted-foreground">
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
              className="rounded-full px-3.5 text-[11.5px]"
            >
              {gt`Add & chat`}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!editable}
              onClick={() => onSelect(heroBlueprint)}
              className="rounded-full px-3 text-[11.5px]"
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
            "cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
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
                "cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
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
                      expression={blueprint.expression}
                      size={28}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-semibold text-foreground">
                        {blueprint.name}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.45] text-muted-foreground">
                      {blueprint.tagline}
                    </p>
                  </div>
                </button>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="rounded-md bg-muted/65 px-1.5 py-0.5 text-[11.5px] text-muted-foreground">
                    {blueprint.badge ?? categoryLabelOf(blueprint.category)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={() => onSelect(blueprint)}
                      className="cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45"
                    >
                      {gt`Use`}
                    </button>
                    <button
                      type="button"
                      disabled={!canQuickCreate}
                      onClick={() => onQuickCreate(blueprint)}
                      className="cursor-pointer rounded-md bg-foreground/90 px-2 py-0.5 text-[11.5px] font-medium text-background transition-colors hover:bg-foreground disabled:opacity-45"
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
        <div className="rounded-xl border border-dashed border-border/60 py-6 text-center text-[11.5px] text-muted-foreground">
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
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-background/70 px-3 py-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:border-border hover:text-foreground"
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
