import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowLeftRightIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  FolderIcon,
  FolderPlusIcon,
  LaptopIcon,
  MessageCircleQuestionIcon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  ShieldQuestionIcon,
  Trash2Icon,
  UserRoundIcon,
} from "lucide-react";
import { isMsg, useGT, useMessages } from "gt-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BOTS_RPC_METHODS, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Schema from "effect/Schema";
import {
  useConnectedEnvironmentIds,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import { useLocalStorage } from "../../../../apps/web/src/hooks/useLocalStorage.ts";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../../../apps/web/src/components/ui/menu.tsx";
import {
  SidebarRowContextMenu,
  SidebarRowContextMenuTrigger,
} from "../../../../apps/web/src/sidebarThreadRow/SidebarRowContextMenu.ts";
import { useSidebarProjectScope } from "../../../../apps/web/src/sidebarProjects/sidebarProjectScope.ts";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { SidebarHeaderIconButton } from "../../../../apps/web/src/components/sidebar/SidebarThreadHeader.tsx";
import { SidebarRowTrail } from "../../../../apps/web/src/weft/SidebarRowTrail.tsx";
import {
  readSidebarSectionsOpen,
  setSidebarSectionOpen,
} from "../../../../apps/web/src/sidebarSections/sectionOpenStore.ts";
import type { ThreadStatusLabelKind } from "../../../../apps/web/src/sidebarThreadRow/ThreadStatusLabel.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { textDirection } from "../../../../apps/web/src/textDirection.ts";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { errorToastDescription } from "../../../../apps/web/src/components/errors/ErrorDetails.tsx";
import { useEnvironmentScope } from "../../../../apps/web/src/state/session.ts";
import { threadEnvironment } from "../../../../apps/web/src/state/threads.ts";
import { useOrchestrationCommand } from "../../../../apps/web/src/state/use-orchestration-command.ts";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { claimSidebarThreads } from "../../../../apps/web/src/product/sidebarThreadClaims.ts";
import { useTimelineMinimapByDay } from "../../../../apps/web/src/timelineMinimapDays/timelineMinimapDays.ts";
import { useCompactComposerChat } from "../../../../apps/web/src/composerFooter/compactComposer.ts";
import { useSidebarCompact } from "../../../../apps/web/src/adaptiveSidebar/adaptiveSidebar.tsx";
import { openCommandPalette } from "../../../../apps/web/src/commandPaletteBus.ts";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import {
  useComputerName,
  useComputerNames,
} from "../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import { BotAvatar, resetBotAvatarProximityForTests } from "./avatar/BotAvatar.tsx";
import {
  botStatusToAvatarState,
  resolveBotAvatarConfig,
  type BotAvatarState,
} from "./avatar/avatarCatalog.ts";
import { BOTS_ORDER_STORAGE_KEY, botOrderKey, moveBotInOrder, orderBots } from "./botOrder.ts";
import {
  BOTS_ORGANIZATION_STORAGE_KEY,
  assignBotToGroup,
  botGroupIdOf,
  botGroupNameOf,
  botRoomOrderKey,
  createBotGroup,
  deleteBotGroup,
  mergePinnedStageEntries,
  partitionBots,
  partitionRooms,
  renameBotGroup,
  reorderBotInGroup,
  reorderOrderedKeys,
  reorderPinnedBots,
  resetBotOrganizationCacheForTests,
  toggleBotGroupCollapsed,
  togglePinBot,
  updateBotOrganization,
  useBotOrganization,
  type BotGroup,
  type BotOrganizationState,
} from "./botOrganization.ts";
import { useBotLongPressReorder, type BotReorderItemBinding } from "./useBotLongPressReorder.ts";
import { setBotWorkbenchDismissed } from "./botWorkbenchPref.ts";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { evieBotRoomsRpc } from "../rpc/evieTasksRpc.ts";
import {
  removeBotRoomFromStore,
  upsertBotRoomInStore,
  useSidebarBotRooms,
  type SidebarBotRoomEntry,
} from "./rooms/botRoomsStore.ts";
import { BotRoomSidebarTile } from "./rooms/BotRoomAvatarCluster.tsx";
import { CompactBotRoomRailItem, SidebarBotRoomRow } from "./rooms/SidebarBotRoomRow.tsx";
import { botsInProjectScope } from "./botProjectScope.ts";
import {
  botPage,
  botsChanged,
  errorReason,
  resetBotsStoreForTests,
  useBots,
  useBotSectionLists,
  useBotStatus,
  useRememberedBotChatKeys,
  useRememberedBotCount,
  type BotSectionList,
} from "./botData.tsx";
import { seedTasksWebEnvironmentForTests } from "../environmentApi.ts";
import { botComposerRecipients } from "./botRecipients.ts";
import {
  BotCollaborationStripView,
  BotSubagentLiveStripView,
  BotTimelineLiveFooter,
} from "./BotCollaborationStrip.tsx";
import {
  isBotSubagentRunActive,
  mergeBotBackgroundRuns,
  resetBotSubagentRunsCacheForTests,
  resolveBotSubagentRunTitle,
  sortBotSubagentRuns,
  useBotSubagentRuns,
  visibleFooterBotSubagentRuns,
} from "./botSubagentRuns.ts";
import { BotTimelineExchangeCard } from "./BotTimelineExchangeCard.tsx";
import {
  BotConversationOverlay,
  BotConversationOverlayView,
  BotDialogueStream,
} from "./BotConversationOverlay.tsx";
import { buildPendingTaskDialogueState } from "./botConversationMessages.ts";
import { BotMentionNotificationCard } from "./BotMentionNotificationCard.tsx";
import {
  BotSubagentAvatar,
  BotSubagentFooter,
  BotSubagentTimelineCard,
  buildApplyBotSubagentResultPrompt,
  resetBotSubagentProposalsForTests,
} from "./BotSubagentCard.tsx";
import {
  deriveBotSubagentLiveActivity,
  deriveUserMemoryId,
  shouldCollapseReportPreview,
  stripDuplicateBotPrefix,
} from "./botSubagentActivity.ts";
import {
  closeBotConversation,
  useActiveBotConversation,
  type ActiveBotConversation,
} from "./botConversationStore.ts";
import { isActiveBotTaskRunStatus, type BotCharacterState } from "./botStatus.ts";
import {
  formatBotVisitAckKey,
  resolveBotOverlaySeenTimestamp,
  resolveBotRunSeenTimestamp,
  shouldAcknowledgeBotVisit,
  useAcknowledgeBotVisit,
} from "./botTaskSeen.ts";

export {
  BotAvatar,
  BotCollaborationStripView,
  BotSubagentLiveStripView,
  BotTimelineExchangeCard,
  BotTimelineLiveFooter,
  BotConversationOverlay,
  BotConversationOverlayView,
  BotDialogueStream,
  BotHeaderPill,
  BotMentionNotificationCard,
  BotSubagentAvatar,
  BotSubagentFooter,
  BotSubagentTimelineCard,
  BOTS_ORDER_STORAGE_KEY,
  BOTS_ORGANIZATION_STORAGE_KEY,
  botComposerRecipients,
  botOrderKey,
  botsChanged,
  buildApplyBotSubagentResultPrompt,
  buildPendingTaskDialogueState,
  deriveBotSubagentLiveActivity,
  deriveUserMemoryId,
  formatBotVisitAckKey,
  isBotSubagentRunActive,
  mergeBotBackgroundRuns,
  shouldCollapseReportPreview,
  sortBotSubagentRuns,
  stripDuplicateBotPrefix,
  resetBotAvatarProximityForTests,
  resetBotOrganizationCacheForTests,
  resetBotsStoreForTests,
  resetBotSubagentProposalsForTests,
  resetBotSubagentRunsCacheForTests,
  resolveBotOverlaySeenTimestamp,
  resolveBotRunSeenTimestamp,
  resolveBotSubagentRunTitle,
  seedTasksWebEnvironmentForTests,
  shouldAcknowledgeBotVisit,
  useAcknowledgeBotVisit,
  useBotSubagentRuns,
  visibleFooterBotSubagentRuns,
};

export const BOT_INSPECTOR_SURFACE_ID = "bot.inspector";

const BOTS_SECTION_ID = "feature:bots" as const;

const BOT_STATUS_ICONS: Record<ThreadStatusLabelKind, typeof CircleDashedIcon> = {
  preparing: CircleDashedIcon,
  working: CircleDashedIcon,
  waiting: CircleDotDashedIcon,
  approval: ShieldQuestionIcon,
  input: MessageCircleQuestionIcon,
  request: UserRoundIcon,
  done: CircleCheckIcon,
  failed: CircleAlertIcon,
  limited: CircleAlertIcon,
};

function BotStatusIcon(props: { readonly kind: ThreadStatusLabelKind }) {
  const Icon = BOT_STATUS_ICONS[props.kind];
  const spinning = props.kind === "working" || props.kind === "preparing";
  return (
    <Icon
      aria-hidden
      data-status-icon-spinning={spinning ? "true" : undefined}
      className={cn(
        "size-3 shrink-0",
        spinning && "animate-[spin_2.2s_linear_infinite] motion-reduce:animate-none",
      )}
    />
  );
}

function statusDotClassName(kind: string | null | undefined): string | null {
  switch (kind) {
    case "preparing":
    case "working":
      return "bg-sky-500 animate-pulse motion-reduce:animate-none";
    case "waiting":
    case "approval":
    case "input":
    case "request":
      return "bg-amber-500";
    case "done":
      return "bg-emerald-500";
    case "failed":
    case "limited":
      return "bg-rose-500";
    default:
      return null;
  }
}

function avatarGlowAppearance(
  avatarState: BotAvatarState,
  botColor: string,
): { readonly color: string; readonly pulse: boolean; readonly activeOpacity: string } {
  switch (avatarState) {
    case "working":
    case "thinking":
      return { color: "#38bdf8", pulse: true, activeOpacity: "opacity-90" };
    case "waiting":
      return { color: "#f59e0b", pulse: true, activeOpacity: "opacity-80" };
    case "done":
      return { color: "#10b981", pulse: false, activeOpacity: "opacity-75" };
    case "blocked":
      return { color: "#f43f5e", pulse: false, activeOpacity: "opacity-80" };
    case "idle":
      return { color: botColor, pulse: false, activeOpacity: "opacity-0" };
  }
}

export function botQueueBadgeLabel(bot: Bot, state: BotCharacterState): string | null {
  if (state === "idle") return null;
  const count = bot.openTaskCount ?? 0;
  const activeBg = isActiveBotTaskRunStatus(bot.latestTaskRun?.status) ? 1 : 0;
  const activeRefusal = activeBg === 0 && bot.notStartedTask != null ? 1 : 0;
  const extra = Math.max(0, count - activeBg - activeRefusal);
  if (state === "waiting") {
    return count > 1 ? String(count) : null;
  }
  return extra > 0 ? `+${String(extra)}` : null;
}

function formatBotStatusDetail(
  bot: Bot,
  rawDetail: string | null,
  m: ReturnType<typeof useMessages>,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (!rawDetail) return null;
  const notStartedReason = bot.notStartedTask?.reason.trim();
  if (notStartedReason && rawDetail === notStartedReason) {
    if (notStartedReason.includes("task's project is not one of its projects")) {
      return gt`Task not started: this task's project isn't in the bot's allowed projects. Add it in Bot settings.`;
    }
    return gt`Task not started: ${{ reason: notStartedReason }}`;
  }
  if (isMsg(rawDetail)) return m(rawDetail);
  if (!rawDetail.includes("{") && !rawDetail.includes("}")) {
    try {
      return m(rawDetail);
    } catch {
      return rawDetail;
    }
  }
  return rawDetail;
}

function useBotLists() {
  const connected = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironmentId();
  // Always load across all connected computers so switching projects across MacBook/Mac mini
  // never collapses or jumps the Bots section.
  const environmentIds = useMemo(
    () => [...new Set([...(primary ? [primary] : []), ...connected])],
    [connected, primary],
  );
  const lists = useBotSectionLists(environmentIds);
  const remembered = useRememberedBotChatKeys(environmentIds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the claims registry entry while mounted
  useEffect(
    () => claimSidebarThreads("bots:remembered", remembered ? remembered.split("\n") : []),
    [remembered],
  );
  return { lists, rememberedCount: useRememberedBotCount(environmentIds) };
}

function useShownBots(lists: ReadonlyArray<BotSectionList>) {
  const scope = useSidebarProjectScope();
  return lists.flatMap(({ environmentId, bots }) =>
    botsInProjectScope(environmentId, bots, scope).map((bot) => ({ environmentId, bot })),
  );
}

function useBotOrder() {
  return useLocalStorage(BOTS_ORDER_STORAGE_KEY, NO_ORDER, botOrderSchema);
}
const NO_ORDER: ReadonlyArray<string> = [];
const botOrderSchema = Schema.Array(Schema.String);

function useIsBotActive() {
  const params = useParams({ strict: false });
  const pageBot = useLocation({
    select: (location) => {
      if (location.pathname !== "/bots") return null;
      const search = location.search as Record<string, unknown>;
      return typeof search.environment === "string" && typeof search.bot === "string"
        ? `${search.environment}\t${search.bot}`
        : null;
    },
  });
  return (environmentId: EnvironmentId, bot: Bot) =>
    pageBot === `${environmentId}\t${bot.agent.id}` ||
    (params.threadId === bot.threadId && params.environmentId === environmentId);
}

function openBotChat(
  navigate: ReturnType<typeof useNavigate>,
  environmentId: EnvironmentId,
  bot: Bot,
) {
  void navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId, threadId: bot.threadId },
  });
}

function useBotsSectionOpen() {
  const [open, setOpenState] = useState<boolean>(
    () => readSidebarSectionsOpen()[BOTS_SECTION_ID] ?? true,
  );
  const toggle = () => {
    const next = !open;
    setSidebarSectionOpen(BOTS_SECTION_ID, next);
    setOpenState(next);
  };
  return { open, toggle };
}

export function SidebarBots() {
  const { lists, rememberedCount } = useBotLists();
  if (lists.length > 0) return <BotsSection lists={lists} />;
  return rememberedCount === null ? null : <LoadingBotsSection rows={rememberedCount} />;
}

function LoadingBotsSection({ rows }: { readonly rows: number }) {
  const gt = useGT();
  const compact = useSidebarCompact();
  const [open] = useState<boolean>(() => readSidebarSectionsOpen()[BOTS_SECTION_ID] ?? true);
  if (compact) {
    return (
      <div
        data-testid="sidebar-bots-compact-rail"
        className="flex flex-col items-center gap-2 py-1"
      >
        {Array.from({ length: Math.min(rows, 4) }, (_, index) => (
          <div
            key={`compact-bot-loading-${String(index)}`}
            aria-hidden
            className="size-10 animate-pulse rounded-2xl bg-sidebar-row-hover/60"
          />
        ))}
      </div>
    );
  }
  return (
    <div data-testid="sidebar-bots-container" className="flex flex-col gap-0">
      <div
        data-testid="sidebar-bots-header"
        data-weft-section="sidebar-bots-header"
        className="group/sidebar-section relative flex h-7 items-center"
      >
        <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-lg ps-2 pe-9 text-xs font-medium text-sidebar-muted-foreground">
          <span data-sidebar-section-label="" className="min-w-0 truncate">
            {gt`Bots`}
          </span>
        </div>
        <SidebarRowTrail
          groupName="sidebar-section"
          action={
            <SidebarHeaderIconButton
              data-testid="sidebar-bots-new-button"
              data-track="bots.create"
              label={gt`New bot`}
              className="size-6"
              disabled
              onClick={() => {}}
            >
              <PlusIcon aria-hidden className="size-3.5" strokeWidth={1.75} />
            </SidebarHeaderIconButton>
          }
        />
      </div>
      {open && rows > 0
        ? Array.from({ length: Math.min(rows, 5) }, (_, index) => (
            <div
              key={`bot-loading-${String(index)}`}
              aria-hidden
              data-bots-loading=""
              className="mx-1.5 flex h-[34px] items-center gap-3 rounded-lg px-2"
            >
              <div className="size-6 animate-pulse rounded-full bg-sidebar-row-hover/70" />
              <div className="h-3 w-24 animate-pulse rounded bg-sidebar-row-hover/70" />
            </div>
          ))
        : null}
    </div>
  );
}

const BOT_DEVICE_OPEN_STORAGE_KEY = "evie:sidebar:bot-devices-open";

function readBotDevicesOpen(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BOT_DEVICE_OPEN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, boolean>;
  } catch {
    return {};
  }
}

function writeBotDeviceOpen(environmentId: EnvironmentId, open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    const next = { ...readBotDevicesOpen(), [environmentId]: open };
    window.localStorage.setItem(BOT_DEVICE_OPEN_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
}

function BotDeviceTag({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const name = useComputerName(environmentId);
  if (!name) return null;
  return (
    <span
      data-testid="sidebar-bots-device-tag"
      className="min-w-0 truncate text-[11px] font-normal text-sidebar-muted-foreground/75"
    >
      {name}
    </span>
  );
}

function BotsDeviceSubSection(props: {
  readonly environmentId: EnvironmentId;
  readonly isFirst: boolean;
  readonly canCreate?: boolean | undefined;
  readonly onCreateBot?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const isZh = useIsZhLocale();
  const name = useComputerName(props.environmentId) ?? String(props.environmentId);
  const [expanded, setExpanded] = useState<boolean>(
    () => readBotDevicesOpen()[props.environmentId] ?? true,
  );

  const toggle = () => {
    const next = !expanded;
    writeBotDeviceOpen(props.environmentId, next);
    setExpanded(next);
  };

  return (
    <div
      data-testid={`sidebar-bots-device-section-${props.environmentId}`}
      className={cn("flex flex-col gap-0.5", !props.isFirst && "mt-1.5")}
    >
      <div className="group/bot-device flex h-6 items-center gap-1 rounded-md px-1 hover:bg-sidebar-row-hover/65">
        <button
          type="button"
          aria-expanded={expanded}
          data-testid={`sidebar-bots-device-toggle-${props.environmentId}`}
          onClick={toggle}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 px-1 text-left text-[11px] font-medium text-sidebar-muted-foreground outline-none transition-colors hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 opacity-70 transition-transform duration-150",
              expanded && "rotate-90",
            )}
          />
          <span className="truncate">{name}</span>
        </button>
        {props.canCreate && props.onCreateBot ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-testid={`sidebar-bots-device-new-bot-${props.environmentId}`}
                  aria-label={zhEn(isZh, `在 ${name} 新建 Bot`, `New bot on ${name}`)}
                  onClick={props.onCreateBot}
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground opacity-0 outline-none transition-opacity hover:text-sidebar-foreground group-hover/bot-device:opacity-100 focus-visible:opacity-100"
                />
              }
            >
              <PlusIcon aria-hidden className="size-3" strokeWidth={2} />
            </TooltipTrigger>
            <TooltipPopup side="right">
              {zhEn(isZh, `在 ${name} 新建 Bot`, `New bot on ${name}`)}
            </TooltipPopup>
          </Tooltip>
        ) : null}
      </div>
      {expanded ? props.children : null}
    </div>
  );
}

interface PlacedBotEntry {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}

export const BOTS_MAX_HEIGHT_STORAGE_KEY = "evie:sidebar:bots-max-height";
export const BOT_ROOMS_ORDER_STORAGE_KEY = "evie:sidebar:bot-rooms-order";
const DEFAULT_BOTS_MAX_HEIGHT_PX = 224;
const MIN_BOTS_MAX_HEIGHT_PX = 104;
const MAX_BOTS_MAX_HEIGHT_PX = 960;
const DEFAULT_VISIBLE_UNGROUPED_BOTS = 4;

function clampBotsMaxHeight(height: number, maxPx = MAX_BOTS_MAX_HEIGHT_PX): number {
  if (!Number.isFinite(height)) return DEFAULT_BOTS_MAX_HEIGHT_PX;
  const bound = Math.max(
    MIN_BOTS_MAX_HEIGHT_PX,
    Math.min(MAX_BOTS_MAX_HEIGHT_PX, Math.round(maxPx)),
  );
  return Math.max(MIN_BOTS_MAX_HEIGHT_PX, Math.min(bound, Math.round(height)));
}

function isBotPriorityVisible(bot: Bot, active: boolean): boolean {
  return (
    active ||
    isActiveBotTaskRunStatus(bot.latestTaskRun?.status) ||
    (bot.activeTaskRunThreadIds?.length ?? 0) > 0 ||
    (bot.activeSubagentThreadIds?.length ?? 0) > 0 ||
    bot.notStartedTask != null ||
    (bot.openTaskCount ?? 0) > 0
  );
}

/** Evie Bots sidebar section with pinned stage, custom groups, bounded scroll pane, and resizer. */
export function BotsSection({ lists }: { readonly lists: ReadonlyArray<BotSectionList> }) {
  const gt = useGT();
  const isZh = useIsZhLocale();
  const computerNames = useComputerNames();
  const [order, setOrder] = useBotOrder();
  const [roomOrder, setRoomOrder] = useLocalStorage(
    BOT_ROOMS_ORDER_STORAGE_KEY,
    NO_ORDER,
    botOrderSchema,
  );
  const [storedMaxHeight, setStoredMaxHeight] = useLocalStorage(
    BOTS_MAX_HEIGHT_STORAGE_KEY,
    DEFAULT_BOTS_MAX_HEIGHT_PX,
    Schema.Number,
  );
  const organization = useBotOrganization();
  const compact = useSidebarCompact();
  const shown = orderBots(useShownBots(lists), order);
  const createOn = lists[0]!.environmentId;
  const preferredRoomEnvId = useMemo(() => {
    const withMultiple = lists.find((list) => list.bots.length >= 2);
    if (withMultiple) return withMultiple.environmentId;
    const withAny = lists.find((list) => list.bots.length > 0);
    return withAny?.environmentId ?? createOn;
  }, [createOn, lists]);
  const canWrite = useExperimentalFeatureRpcPermission(createOn, BOTS_RPC_METHODS.save);
  const canWriteRoom = useExperimentalFeatureRpcPermission(
    preferredRoomEnvId,
    BOTS_RPC_METHODS.save,
  );
  const canWriteAny = canWrite || canWriteRoom;
  const navigate = useNavigate();
  const isActive = useIsBotActive();
  const activeRoomLocation = useLocation({
    select: (location) => {
      if (location.pathname !== "/rooms") return null;
      const search = location.search as Record<string, unknown>;
      return {
        environmentId: typeof search.environment === "string" ? search.environment : null,
        roomId: typeof search.room === "string" ? search.room : null,
      };
    },
  });
  const envIds = useMemo(() => lists.map((list) => list.environmentId), [lists]);
  const rawSidebarRooms = useSidebarBotRooms(envIds);
  const sidebarRooms = useMemo(() => {
    if (roomOrder.length === 0) return rawSidebarRooms;
    const rank = new Map(roomOrder.map((key, index) => [key, index]));
    return [...rawSidebarRooms].toSorted((a, b) => {
      const aRank = rank.get(botRoomOrderKey(a.environmentId, a.room.id));
      const bRank = rank.get(botRoomOrderKey(b.environmentId, b.room.id));
      if (aRank !== undefined && bRank !== undefined) return aRank - bRank;
      if (aRank !== undefined) return -1;
      if (bRank !== undefined) return 1;
      return 0;
    });
  }, [rawSidebarRooms, roomOrder]);
  const partitionedRooms = useMemo(
    () =>
      partitionRooms(
        sidebarRooms,
        (entry) => botRoomOrderKey(entry.environmentId, entry.room.id),
        organization,
      ),
    [organization, sidebarRooms],
  );
  const botsByEnvAndId = useMemo(() => {
    const outer = new Map<EnvironmentId, Map<string, Bot>>();
    for (const { environmentId, bots } of lists) {
      outer.set(environmentId, new Map(bots.map((b) => [b.agent.id as string, b])));
    }
    return outer;
  }, [lists]);
  const { open, toggle } = useBotsSectionOpen();

  const [creatingGroup, setCreatingGroup] = useState<{
    readonly pendingBotKey: string | null;
  } | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [showAllUngrouped, setShowAllUngrouped] = useState(false);
  const [dragMaxHeight, setDragMaxHeight] = useState<number | null>(null);
  const [scrollState, setScrollState] = useState<{
    readonly overflows: boolean;
    readonly showBottomFade: boolean;
  }>({ overflows: false, showBottomFade: false });
  const scrollPaneRef = useRef<HTMLDivElement | null>(null);
  const effectiveMaxHeight = clampBotsMaxHeight(dragMaxHeight ?? storedMaxHeight);

  const chatKeys = lists
    .flatMap(({ environmentId, bots }) =>
      bots.map((bot) => scopedThreadKey(scopeThreadRef(environmentId, bot.threadId))),
    )
    .join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the claims registry entry while mounted
  useEffect(() => claimSidebarThreads("bots", chatKeys ? chatKeys.split("\n") : []), [chatKeys]);

  const partitioned = useMemo(
    () =>
      partitionBots(shown, (entry) => botOrderKey(entry.environmentId, entry.bot), organization),
    [shown, organization],
  );

  const visibleUngrouped = useMemo(() => {
    const entries = partitioned.ungrouped;
    if (showAllUngrouped || entries.length <= DEFAULT_VISIBLE_UNGROUPED_BOTS) {
      return entries;
    }
    const kept = new Set<string>();
    for (const entry of entries) {
      if (isBotPriorityVisible(entry.bot, isActive(entry.environmentId, entry.bot))) {
        kept.add(botOrderKey(entry.environmentId, entry.bot));
      }
    }
    for (const entry of entries) {
      if (kept.size >= DEFAULT_VISIBLE_UNGROUPED_BOTS) break;
      kept.add(botOrderKey(entry.environmentId, entry.bot));
    }
    return entries.filter((entry) => kept.has(botOrderKey(entry.environmentId, entry.bot)));
  }, [partitioned.ungrouped, showAllUngrouped, isActive]);

  const visibleUngroupedKeys = useMemo(
    () => new Set(visibleUngrouped.map((entry) => botOrderKey(entry.environmentId, entry.bot))),
    [visibleUngrouped],
  );

  const hiddenUngroupedCount = Math.max(0, partitioned.ungrouped.length - visibleUngrouped.length);
  const canCollapseUngrouped =
    showAllUngrouped && partitioned.ungrouped.length > DEFAULT_VISIBLE_UNGROUPED_BOTS;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks independent scroll overflow & bottom fade mask on the bounded Bots pane
  useEffect(() => {
    const pane = scrollPaneRef.current;
    if (!pane || !open || compact) {
      setScrollState((prev) =>
        prev.overflows || prev.showBottomFade ? { overflows: false, showBottomFade: false } : prev,
      );
      return;
    }
    const measure = () => {
      const overflows = pane.scrollHeight > pane.clientHeight + 2;
      const showBottomFade =
        overflows && pane.scrollTop + pane.clientHeight < pane.scrollHeight - 4;
      setScrollState((prev) =>
        prev.overflows === overflows && prev.showBottomFade === showBottomFade
          ? prev
          : { overflows, showBottomFade },
      );
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(pane);
    const mo = typeof MutationObserver !== "undefined" ? new MutationObserver(measure) : null;
    mo?.observe(pane, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    });
    pane.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      pane.removeEventListener("scroll", measure);
    };
  }, [open, compact]);

  const showResizer =
    open &&
    (shown.length > 0 || sidebarRooms.length > 0) &&
    (scrollState.overflows ||
      effectiveMaxHeight !== DEFAULT_BOTS_MAX_HEIGHT_PX ||
      shown.length + sidebarRooms.length > DEFAULT_VISIBLE_UNGROUPED_BOTS);

  const handleResizerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const pane = scrollPaneRef.current;
    const contentBound =
      pane && pane.scrollHeight > 0
        ? Math.max(DEFAULT_BOTS_MAX_HEIGHT_PX, pane.scrollHeight + 8)
        : MAX_BOTS_MAX_HEIGHT_PX;
    const startY = event.clientY;
    const renderedHeight =
      pane && pane.clientHeight > 0 ? Math.ceil(pane.clientHeight) : effectiveMaxHeight;
    const startHeight = Math.min(
      effectiveMaxHeight,
      Math.max(MIN_BOTS_MAX_HEIGHT_PX, renderedHeight),
    );
    let latestHeight = startHeight;
    const onMove = (moveEvent: PointerEvent) => {
      latestHeight = clampBotsMaxHeight(startHeight + (moveEvent.clientY - startY), contentBound);
      setDragMaxHeight(latestHeight);
    };
    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      setDragMaxHeight(null);
      setStoredMaxHeight(latestHeight);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const createOnEnv = (targetEnvId: EnvironmentId) => {
    void navigate(botPage(targetEnvId));
  };

  const create = () => {
    if (canWrite) createOnEnv(createOn);
  };

  const togglePinRoom = (entry: SidebarBotRoomEntry) => {
    const key = botRoomOrderKey(entry.environmentId, entry.room.id);
    updateBotOrganization((current) => togglePinBot(current, key));
  };

  const handleReorderRooms = (activeKey: string, overKey: string) => {
    const allRoomKeys = sidebarRooms.map((entry) =>
      botRoomOrderKey(entry.environmentId, entry.room.id),
    );
    setRoomOrder((prev) => reorderOrderedKeys(prev, allRoomKeys, activeKey, overKey));
  };

  const openRoom = (environmentId: EnvironmentId, roomId: string) => {
    void navigate({
      to: "/$",
      params: { _splat: "rooms" },
      search: { environment: environmentId, room: roomId } as never,
    });
  };

  const createRoom = (environmentId: EnvironmentId = preferredRoomEnvId) => {
    if (!canWriteAny) return;
    void navigate({
      to: "/$",
      params: { _splat: "rooms" },
      search: { environment: environmentId, create: "1" } as never,
    });
  };

  const toggleRoomPause = (entry: SidebarBotRoomEntry) => {
    const fn = entry.room.paused
      ? evieBotRoomsRpc.resume(entry.environmentId, entry.room.id)
      : evieBotRoomsRpc.pause(entry.environmentId, { roomId: entry.room.id });
    void fn.then((updated) => upsertBotRoomInStore(entry.environmentId, updated)).catch(() => {});
  };

  const archiveRoom = (entry: SidebarBotRoomEntry) => {
    void evieBotRoomsRpc
      .remove(entry.environmentId, entry.room.id)
      .then(() => {
        removeBotRoomFromStore(entry.environmentId, entry.room.id);
      })
      .catch(() => {});
  };

  const isRoomActive = (entry: SidebarBotRoomEntry) =>
    activeRoomLocation !== null &&
    activeRoomLocation.roomId === entry.room.id &&
    (activeRoomLocation.environmentId === null ||
      activeRoomLocation.environmentId === entry.environmentId);

  const commitNewGroup = () => {
    const trimmed = newGroupName.trim();
    if (trimmed.length > 0) {
      updateBotOrganization((current) =>
        createBotGroup(
          current,
          trimmed,
          creatingGroup?.pendingBotKey ? { initialBotKey: creatingGroup.pendingBotKey } : undefined,
        ),
      );
    }
    setCreatingGroup(null);
    setNewGroupName("");
  };

  const startCreateGroup = (pendingBotKey: string | null = null) => {
    setNewGroupName("");
    setCreatingGroup({ pendingBotKey });
  };

  const nonEmptyDeviceEnvs = useMemo(() => {
    const out: EnvironmentId[] = [];
    for (const { environmentId } of lists) {
      const hasBots = shown.some((entry) => entry.environmentId === environmentId);
      const hasRooms = sidebarRooms.some((entry) => entry.environmentId === environmentId);
      if (hasBots || hasRooms) out.push(environmentId);
    }
    return out;
  }, [lists, shown, sidebarRooms]);

  const handleReorderUngrouped = (activeKey: string, overKey: string) => {
    setOrder((prev) => moveBotInOrder({ order: prev, lists, activeKey, overKey }));
  };

  if (compact) {
    return (
      <CompactBotsRail
        pinned={partitioned.pinned}
        pinnedRooms={partitionedRooms.pinned}
        others={[...partitioned.groups.flatMap((entry) => entry.items), ...partitioned.ungrouped]}
        rooms={partitionedRooms.unpinned}
        botsByEnvAndId={botsByEnvAndId}
        organization={organization}
        isActive={isActive}
        isRoomActive={isRoomActive}
        canWrite={canWriteAny}
        onOpen={(environmentId, bot) => openBotChat(navigate, environmentId, bot)}
        onOpenRoom={(entry) => openRoom(entry.environmentId, entry.room.id)}
        onTogglePinRoom={togglePinRoom}
        onToggleRoomPause={toggleRoomPause}
        onArchiveRoom={archiveRoom}
        onReorderOther={handleReorderUngrouped}
        onReorderRooms={handleReorderRooms}
        onSettings={(environmentId, bot) => {
          void navigate(botPage(environmentId, { bot: bot.agent.id }));
        }}
        onCreate={create}
        onCreateRoom={() => createRoom(preferredRoomEnvId)}
        onStartCreateGroup={startCreateGroup}
      />
    );
  }

  const visibleDeviceEnvs = useMemo(() => {
    if (showAllUngrouped) return nonEmptyDeviceEnvs;
    return nonEmptyDeviceEnvs.filter((environmentId) => {
      if (sidebarRooms.some((entry) => entry.environmentId === environmentId)) return true;
      const deviceEntries = shown.filter((entry) => entry.environmentId === environmentId);
      const devicePartitioned = partitionBots(
        deviceEntries,
        (entry) => botOrderKey(entry.environmentId, entry.bot),
        organization,
      );
      if (devicePartitioned.pinned.length > 0 || devicePartitioned.groups.length > 0) return true;
      return devicePartitioned.ungrouped.some((entry) =>
        visibleUngroupedKeys.has(botOrderKey(entry.environmentId, entry.bot)),
      );
    });
  }, [
    nonEmptyDeviceEnvs,
    organization,
    shown,
    showAllUngrouped,
    sidebarRooms,
    visibleUngroupedKeys,
  ]);

  const multiActiveDevices = nonEmptyDeviceEnvs.length >= 2;
  const soleActiveDeviceEnvId =
    lists.length > 1 && nonEmptyDeviceEnvs.length === 1 ? nonEmptyDeviceEnvs[0]! : null;

  const hasAnyBots = shown.length > 0;
  const hasKnownBots =
    hasAnyBots || sidebarRooms.length > 0 || lists.some((list) => list.bots.length > 0);

  const renderDeviceContent = (
    deviceEntries: ReadonlyArray<PlacedBotEntry>,
    deviceRooms: ReadonlyArray<SidebarBotRoomEntry>,
  ) => {
    const devicePartitioned = partitionBots(
      deviceEntries,
      (entry) => botOrderKey(entry.environmentId, entry.bot),
      organization,
    );
    const devicePartitionedRooms = partitionRooms(
      deviceRooms,
      (entry) => botRoomOrderKey(entry.environmentId, entry.room.id),
      organization,
    );
    const deviceVisibleUngrouped = showAllUngrouped
      ? devicePartitioned.ungrouped
      : devicePartitioned.ungrouped.filter((entry) =>
          visibleUngroupedKeys.has(botOrderKey(entry.environmentId, entry.bot)),
        );
    const hasPinnedStage =
      devicePartitioned.pinned.length > 0 || devicePartitionedRooms.pinned.length > 0;
    const hasDeviceBody =
      devicePartitionedRooms.unpinned.length > 0 ||
      devicePartitioned.groups.length > 0 ||
      deviceVisibleUngrouped.length > 0;

    return (
      <div className="flex flex-col gap-1">
        {hasPinnedStage ? (
          <PinnedBotsStage
            entries={devicePartitioned.pinned}
            rooms={devicePartitionedRooms.pinned}
            botsByEnvAndId={botsByEnvAndId}
            organization={organization}
            isActive={isActive}
            isRoomActive={isRoomActive}
            onOpen={(environmentId, bot) => openBotChat(navigate, environmentId, bot)}
            onSettings={(environmentId, bot) => {
              void navigate(botPage(environmentId, { bot: bot.agent.id }));
            }}
            onOpenRoom={(entry) => openRoom(entry.environmentId, entry.room.id)}
            onTogglePinRoom={togglePinRoom}
            onCreateRoom={(environmentId) => createRoom(environmentId)}
            onToggleRoomPause={toggleRoomPause}
            onArchiveRoom={archiveRoom}
            onStartCreateGroup={startCreateGroup}
          />
        ) : null}

        {hasPinnedStage && hasDeviceBody ? (
          <div aria-hidden className="mx-3 h-px shrink-0 bg-sidebar-border/50" />
        ) : null}

        {devicePartitioned.groups.map(({ group, items }) => (
          <BotGroupBlock
            key={group.id}
            group={group}
            entries={items}
            scrollPaneRef={scrollPaneRef}
            organization={organization}
            isActive={isActive}
            onOpen={(environmentId, bot) => openBotChat(navigate, environmentId, bot)}
            onSettings={(environmentId, bot) => {
              void navigate(botPage(environmentId, { bot: bot.agent.id }));
            }}
            onStartCreateGroup={startCreateGroup}
          />
        ))}

        {devicePartitionedRooms.unpinned.length > 0 || deviceVisibleUngrouped.length > 0 ? (
          <SortableUngroupedBotsList
            deviceRooms={devicePartitionedRooms.unpinned}
            entries={deviceVisibleUngrouped}
            botsByEnvAndId={botsByEnvAndId}
            organization={organization}
            scrollPaneRef={scrollPaneRef}
            isActive={isActive}
            isRoomActive={isRoomActive}
            onOpen={(environmentId, bot) => openBotChat(navigate, environmentId, bot)}
            onSettings={(environmentId, bot) => {
              void navigate(botPage(environmentId, { bot: bot.agent.id }));
            }}
            onOpenRoom={(entry) => openRoom(entry.environmentId, entry.room.id)}
            onTogglePinRoom={togglePinRoom}
            onCreateRoom={(environmentId) => createRoom(environmentId)}
            onToggleRoomPause={toggleRoomPause}
            onArchiveRoom={archiveRoom}
            onStartCreateGroup={startCreateGroup}
            onReorder={handleReorderUngrouped}
            onReorderRooms={handleReorderRooms}
          />
        ) : null}
      </div>
    );
  };

  return (
    <div
      data-testid="sidebar-bots-container"
      data-evie-bots-section=""
      className="flex w-full flex-col gap-0"
    >
      <div
        data-testid="sidebar-bots-header"
        data-weft-section="sidebar-bots-header"
        className="group/sidebar-section relative flex h-7 items-center"
      >
        <button
          type="button"
          data-testid="sidebar-bots-toggle"
          aria-expanded={hasKnownBots ? open : undefined}
          onClick={() => {
            if (!hasKnownBots) {
              create();
              return;
            }
            if (open) {
              setCreatingGroup(null);
              setNewGroupName("");
            }
            toggle();
          }}
          className="group/sidebar-section-toggle flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg ps-2 pe-9 text-left text-xs font-medium text-sidebar-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
        >
          <span data-sidebar-section-label="" className="shrink-0 truncate">
            {gt`Bots`}
          </span>
          {soleActiveDeviceEnvId ? <BotDeviceTag environmentId={soleActiveDeviceEnvId} /> : null}
          {hasKnownBots ? (
            <ChevronDownIcon
              aria-hidden
              strokeWidth={2}
              className={cn(
                "size-3 shrink-0 text-sidebar-muted-foreground transition-[transform,opacity] duration-150 ease-out motion-reduce:transition-none",
                open
                  ? "opacity-0 group-hover/sidebar-section:opacity-75 group-focus-within/sidebar-section:opacity-75 pointer-coarse:opacity-65"
                  : "-rotate-90 opacity-55 group-hover/sidebar-section:opacity-85",
              )}
            />
          ) : null}
        </button>

        <SidebarRowTrail
          groupName="sidebar-section"
          action={
            <Menu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <MenuTrigger
                      render={
                        <button
                          type="button"
                          data-testid="sidebar-bots-new-button"
                          data-track="bots.create"
                          aria-label={zhEn(isZh, "新建群聊或 Bot", "New Room or Bot")}
                          disabled={!canWriteAny}
                          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 data-[popup-open]:bg-sidebar-row-hover data-[popup-open]:text-sidebar-foreground"
                        />
                      }
                    />
                  }
                >
                  <PlusIcon aria-hidden className="size-3.5" strokeWidth={1.75} />
                </TooltipTrigger>
                <TooltipPopup side="right">
                  {zhEn(isZh, "新建群聊或 Bot", "New Room or Bot")}
                </TooltipPopup>
              </Tooltip>
              <MenuPopup align="end" sideOffset={4}>
                {lists.length > 1 ? (
                  <>
                    {lists.map((list, index) => {
                      const label =
                        computerNames.get(list.environmentId) ?? String(list.environmentId);
                      return (
                        <MenuItem
                          key={list.environmentId}
                          data-testid={
                            index === 0
                              ? "sidebar-bots-menu-new-bot"
                              : `sidebar-bots-menu-new-bot-${list.environmentId}`
                          }
                          onClick={() => createOnEnv(list.environmentId)}
                        >
                          <LaptopIcon />
                          <span>{zhEn(isZh, `在 ${label} 新建 Bot`, `New bot on ${label}`)}</span>
                          {list.bots.length === 0 ? (
                            <span className="ml-auto text-[10.5px] text-muted-foreground">
                              {zhEn(isZh, "暂无", "Empty")}
                            </span>
                          ) : null}
                        </MenuItem>
                      );
                    })}
                    <MenuSeparator />
                    {lists.filter((list) => list.bots.length > 0).length > 1 ? (
                      <MenuSub>
                        <MenuSubTrigger data-testid="sidebar-bots-menu-new-room">
                          <MessageSquarePlusIcon />
                          {zhEn(isZh, "新建群聊", "New Bot Room")}
                        </MenuSubTrigger>
                        <MenuSubPopup>
                          {lists
                            .filter((list) => list.bots.length > 0)
                            .map((list) => {
                              const label =
                                computerNames.get(list.environmentId) ?? String(list.environmentId);
                              return (
                                <MenuItem
                                  key={list.environmentId}
                                  data-testid={`sidebar-bots-menu-new-room-${list.environmentId}`}
                                  onClick={() => createRoom(list.environmentId)}
                                >
                                  <LaptopIcon />
                                  {label}
                                </MenuItem>
                              );
                            })}
                        </MenuSubPopup>
                      </MenuSub>
                    ) : (
                      <MenuItem
                        data-testid="sidebar-bots-menu-new-room"
                        disabled={!canWriteRoom}
                        onClick={() => createRoom(preferredRoomEnvId)}
                      >
                        <MessageSquarePlusIcon />
                        {zhEn(
                          isZh,
                          `在 ${computerNames.get(preferredRoomEnvId) ?? String(preferredRoomEnvId)} 新建群聊`,
                          `New room on ${computerNames.get(preferredRoomEnvId) ?? String(preferredRoomEnvId)}`,
                        )}
                      </MenuItem>
                    )}
                  </>
                ) : (
                  <>
                    <MenuItem
                      data-testid="sidebar-bots-menu-new-room"
                      disabled={!canWriteRoom}
                      onClick={() => createRoom(preferredRoomEnvId)}
                    >
                      <MessageSquarePlusIcon />
                      {zhEn(isZh, "新建群聊", "New Bot Room")}
                    </MenuItem>
                    <MenuItem
                      data-testid="sidebar-bots-menu-new-bot"
                      disabled={!canWrite}
                      onClick={create}
                    >
                      <BotIcon />
                      {gt`New bot`}
                    </MenuItem>
                  </>
                )}
                {open && hasAnyBots ? (
                  <>
                    <MenuSeparator />
                    <MenuItem
                      data-testid="sidebar-bots-menu-new-group"
                      onClick={() => startCreateGroup(null)}
                    >
                      <FolderPlusIcon />
                      {gt`New group`}
                    </MenuItem>
                  </>
                ) : null}
              </MenuPopup>
            </Menu>
          }
        />
      </div>

      {hasKnownBots ? (
        <BotsDisclosureBody open={open}>
          <div
            ref={scrollPaneRef}
            data-testid="sidebar-bots-scroll-pane"
            data-bots-overflow={scrollState.overflows ? "true" : "false"}
            style={{ maxHeight: `${effectiveMaxHeight}px` }}
            className={cn(
              "flex flex-col gap-1 overflow-x-hidden overflow-y-auto overscroll-y-contain pt-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
              scrollState.showBottomFade &&
                "pb-3 [mask-image:linear-gradient(to_bottom,#000_calc(100%-14px),transparent_100%)]",
            )}
          >
            {creatingGroup !== null ? (
              <div
                data-testid="sidebar-bots-create-group-row"
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-sidebar-row-hover/60 px-2 py-1.5 ring-1 ring-inset ring-sidebar-border/70"
              >
                <FolderIcon
                  aria-hidden
                  className="size-3.5 shrink-0 text-sidebar-muted-foreground"
                />
                <input
                  autoFocus
                  value={newGroupName}
                  placeholder={gt`Group name...`}
                  aria-label={gt`Group name`}
                  onChange={(event) => setNewGroupName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitNewGroup();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setCreatingGroup(null);
                      setNewGroupName("");
                    }
                  }}
                  onBlur={commitNewGroup}
                  className="min-w-0 flex-1 bg-transparent text-xs text-sidebar-foreground outline-none placeholder:text-sidebar-muted-foreground/70"
                />
              </div>
            ) : null}

            {multiActiveDevices
              ? visibleDeviceEnvs.map((envId, idx) => (
                  <BotsDeviceSubSection
                    key={envId}
                    environmentId={envId}
                    isFirst={idx === 0}
                    canCreate={canWriteAny}
                    onCreateBot={() => createOnEnv(envId)}
                  >
                    {renderDeviceContent(
                      shown.filter((entry) => entry.environmentId === envId),
                      sidebarRooms.filter((entry) => entry.environmentId === envId),
                    )}
                  </BotsDeviceSubSection>
                ))
              : renderDeviceContent(shown, sidebarRooms)}

            {shown.length === 0 &&
            sidebarRooms.length === 0 &&
            lists.some((list) => list.bots.length > 0) ? (
              <div className="px-3 py-1.5 text-xs text-sidebar-muted-foreground">
                {gt`No bots in this project`}
              </div>
            ) : null}
          </div>

          {hiddenUngroupedCount > 0 || canCollapseUngrouped ? (
            <button
              type="button"
              data-testid="sidebar-bots-show-more"
              onClick={() => setShowAllUngrouped((current) => !current)}
              className="mt-0.5 flex h-7 w-full shrink-0 cursor-pointer items-center justify-between rounded-(--control-radius) px-(--sidebar-row-content-inset) text-[12px] text-sidebar-muted-foreground outline-none transition-colors duration-150 hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="truncate tabular-nums">
                {hiddenUngroupedCount > 0
                  ? gt`Show ${{ count: hiddenUngroupedCount }} more bots`
                  : gt`Show fewer bots`}
              </span>
              <ChevronDownIcon
                aria-hidden
                strokeWidth={2}
                className={cn(
                  "size-3 shrink-0 opacity-70 transition-transform duration-150 ease-out motion-reduce:transition-none",
                  canCollapseUngrouped && "rotate-180",
                )}
              />
            </button>
          ) : null}
        </BotsDisclosureBody>
      ) : null}

      {showResizer ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label={gt`Resize bots list`}
                aria-valuemin={MIN_BOTS_MAX_HEIGHT_PX}
                aria-valuemax={MAX_BOTS_MAX_HEIGHT_PX}
                aria-valuenow={effectiveMaxHeight}
                tabIndex={0}
                data-testid="sidebar-bots-resizer"
                data-resizing={dragMaxHeight !== null ? "true" : undefined}
                onPointerDown={handleResizerPointerDown}
                onDoubleClick={() => {
                  setDragMaxHeight(null);
                  setStoredMaxHeight(DEFAULT_BOTS_MAX_HEIGHT_PX);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setStoredMaxHeight(clampBotsMaxHeight(effectiveMaxHeight - 24));
                  } else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setStoredMaxHeight(clampBotsMaxHeight(effectiveMaxHeight + 24));
                  } else if (event.key === "Home") {
                    event.preventDefault();
                    setStoredMaxHeight(DEFAULT_BOTS_MAX_HEIGHT_PX);
                  }
                }}
                className="group/bots-resizer relative -mb-1 flex h-2.5 w-full cursor-ns-resize touch-none items-center justify-center outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
              />
            }
          >
            <span
              aria-hidden
              className={cn(
                "h-[3px] w-7 rounded-full bg-sidebar-border/80 transition-[width,background-color,opacity] duration-150 ease-out group-hover/bots-resizer:w-10 group-hover/bots-resizer:bg-sidebar-muted-foreground/70",
                dragMaxHeight !== null && "w-11 bg-ring",
              )}
            />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{gt`Drag to resize · Double-click to reset`}</TooltipPopup>
        </Tooltip>
      ) : null}
    </div>
  );
}

const IOS_DRAWER_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const IOS_ARRIVAL_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/**
 * Unmounts live Bots children synchronously on collapse while animating a stripped
 * visual curtain from the last measured height to 0 so lower sections glide smoothly.
 */
function BotsDisclosureBody(props: { readonly open: boolean; readonly children: ReactNode }) {
  const { open, children } = props;
  const openBodyRef = useRef<HTMLDivElement | null>(null);
  const collapseHostRef = useRef<HTMLDivElement | null>(null);
  const lastOpenBodyRef = useRef<{ node: HTMLDivElement; height: number } | null>(null);
  const prevOpenRef = useRef<boolean | null>(null);
  const activeAnimsRef = useRef<Animation[]>([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives interruptible WAAPI height/curtain choreography on Bots section expand & collapse
  useLayoutEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const collapseHost = collapseHostRef.current;
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;

    if (!open) {
      const previous = lastOpenBodyRef.current;
      lastOpenBodyRef.current = null;
      if (
        wasOpen === true &&
        previous &&
        collapseHost &&
        collapseHost.isConnected &&
        !reducedMotion
      ) {
        startBotsCollapseCurtain(previous.node, previous.height, collapseHost, activeAnimsRef);
      }
      return;
    }

    const body = openBodyRef.current;
    if (!body) return;

    const recordHeight = () => {
      const nextHeight = body.getBoundingClientRect().height;
      if (nextHeight > 0) {
        lastOpenBodyRef.current = { node: body, height: nextHeight };
      }
    };

    let startHeight = 0;
    if (collapseHost) {
      startHeight = collapseHost.getBoundingClientRect().height;
      for (const anim of activeAnimsRef.current) anim.cancel();
      activeAnimsRef.current = [];
      collapseHost.replaceChildren();
      collapseHost.style.height = "";
      collapseHost.style.overflow = "";
    }

    const targetHeight = body.scrollHeight || body.getBoundingClientRect().height;
    lastOpenBodyRef.current = { node: body, height: targetHeight };

    if (wasOpen === false && !reducedMotion && targetHeight > 0) {
      body.style.overflow = "hidden";
      const heightAnim = body.animate(
        [{ height: `${startHeight}px` }, { height: `${targetHeight}px` }],
        { duration: 320, easing: IOS_DRAWER_EASE },
      );
      const resetBody = () => {
        body.style.overflow = "";
        recordHeight();
      };
      heightAnim.addEventListener("finish", resetBody, { once: true });
      heightAnim.addEventListener("cancel", resetBody, { once: true });
      activeAnimsRef.current.push(heightAnim);

      const contentRoot = body.firstElementChild;
      const rows = contentRoot ? Array.from(contentRoot.children) : [];
      rows.forEach((child, index) => {
        if (!(child instanceof HTMLElement)) return;
        const delay = Math.min(index * 20, 100);
        const anim = child.animate(
          [
            { opacity: 0, transform: "translate3d(0px, -8px, 0px) scale(0.985)" },
            { opacity: 1, transform: "translate3d(0px, 0px, 0px) scale(1)" },
          ],
          { duration: 300, delay, easing: IOS_ARRIVAL_EASE, fill: "backwards" },
        );
        activeAnimsRef.current.push(anim);
      });
    }

    const observer = new ResizeObserver(recordHeight);
    observer.observe(body);
    return () => observer.disconnect();
  }, [open]);

  return (
    <>
      {open ? (
        <div ref={openBodyRef} data-evie-bots-disclosure="open">
          {children}
        </div>
      ) : null}
      <div
        ref={collapseHostRef}
        aria-hidden="true"
        data-evie-bots-disclosure-curtain=""
        className="pointer-events-none"
      />
    </>
  );
}

function startBotsCollapseCurtain(
  body: HTMLElement,
  fallbackHeight: number,
  collapseHost: HTMLElement,
  activeAnimsRef: { current: Animation[] },
) {
  const height = body.getBoundingClientRect().height || fallbackHeight;
  for (const anim of activeAnimsRef.current) anim.cancel();
  activeAnimsRef.current = [];
  collapseHost.replaceChildren();
  if (height <= 0) return;

  const clone = body.cloneNode(true) as HTMLElement;
  clone.removeAttribute("data-evie-bots-disclosure");
  clone.setAttribute("aria-hidden", "true");
  clone.inert = true;
  clone.style.pointerEvents = "none";
  clone.style.overflow = "visible";
  for (const el of [clone, ...clone.querySelectorAll("*")]) {
    if (el.namespaceURI !== "http://www.w3.org/2000/svg") el.removeAttribute("id");
    el.removeAttribute("data-testid");
    el.removeAttribute("aria-current");
  }

  collapseHost.style.overflow = "hidden";
  collapseHost.append(clone);

  const heightAnim = collapseHost.animate([{ height: `${height}px` }, { height: "0px" }], {
    duration: 260,
    easing: IOS_DRAWER_EASE,
    fill: "forwards",
  });
  const contentAnim = clone.animate(
    [
      { opacity: 1, transform: "translate3d(0px, 0px, 0px) scale(1)" },
      { opacity: 0, transform: "translate3d(0px, -8px, 0px) scale(0.985)" },
    ],
    { duration: 220, easing: IOS_DRAWER_EASE, fill: "forwards" },
  );
  activeAnimsRef.current.push(heightAnim, contentAnim);

  const cleanup = () => {
    if (activeAnimsRef.current.includes(heightAnim)) {
      collapseHost.replaceChildren();
      collapseHost.style.overflow = "";
      collapseHost.style.height = "";
      activeAnimsRef.current = [];
    }
  };
  heightAnim.addEventListener("finish", cleanup, { once: true });
}

function SortableUngroupedBotsList(props: {
  readonly deviceRooms: ReadonlyArray<SidebarBotRoomEntry>;
  readonly entries: ReadonlyArray<PlacedBotEntry>;
  readonly botsByEnvAndId: ReadonlyMap<EnvironmentId, ReadonlyMap<string, Bot>>;
  readonly organization: BotOrganizationState;
  readonly scrollPaneRef: RefObject<HTMLDivElement | null>;
  readonly isActive: (environmentId: EnvironmentId, bot: Bot) => boolean;
  readonly isRoomActive: (entry: SidebarBotRoomEntry) => boolean;
  readonly onOpen: (environmentId: EnvironmentId, bot: Bot) => void;
  readonly onSettings: (environmentId: EnvironmentId, bot: Bot) => void;
  readonly onOpenRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onTogglePinRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onCreateRoom: (environmentId: EnvironmentId) => void;
  readonly onToggleRoomPause: (entry: SidebarBotRoomEntry) => void;
  readonly onArchiveRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onStartCreateGroup: (botKey: string) => void;
  readonly onReorder: (activeKey: string, overKey: string) => void;
  readonly onReorderRooms: (activeKey: string, overKey: string) => void;
}) {
  const keys = useMemo(
    () => props.entries.map(({ environmentId, bot }) => botOrderKey(environmentId, bot)),
    [props.entries],
  );
  const roomKeys = useMemo(
    () => props.deviceRooms.map((entry) => botRoomOrderKey(entry.environmentId, entry.room.id)),
    [props.deviceRooms],
  );
  const reorder = useBotLongPressReorder({
    keys,
    axis: "y",
    scrollContainerRef: props.scrollPaneRef,
    onReorder: props.onReorder,
  });
  const roomReorder = useBotLongPressReorder({
    keys: roomKeys,
    axis: "y",
    scrollContainerRef: props.scrollPaneRef,
    onReorder: props.onReorderRooms,
  });

  return (
    <ul
      data-testid="sidebar-bot-rooms-and-list"
      data-bot-reordering={reorder.isReordering || roomReorder.isReordering ? "true" : undefined}
      className="flex flex-col gap-0.5"
    >
      {props.deviceRooms.map((entry) => {
        const roomKey = botRoomOrderKey(entry.environmentId, entry.room.id);
        return (
          <SidebarBotRoomRow
            key={`${entry.environmentId}:${entry.room.id}`}
            environmentId={entry.environmentId}
            room={entry.room}
            botById={props.botsByEnvAndId.get(entry.environmentId) ?? EMPTY_BOT_MAP}
            active={props.isRoomActive(entry)}
            pinned={false}
            reorder={roomReorder.bindItem(roomKey)}
            onOpen={() => props.onOpenRoom(entry)}
            onTogglePin={() => props.onTogglePinRoom(entry)}
            onCreateRoom={() => props.onCreateRoom(entry.environmentId)}
            onTogglePause={() => props.onToggleRoomPause(entry)}
            onArchive={() => props.onArchiveRoom(entry)}
          />
        );
      })}
      {props.entries.map(({ environmentId, bot }) => {
        const key = botOrderKey(environmentId, bot);
        return (
          <BotRow
            key={key}
            environmentId={environmentId}
            bot={bot}
            active={props.isActive(environmentId, bot)}
            organization={props.organization}
            reorder={reorder.bindItem(key)}
            onOpen={() => props.onOpen(environmentId, bot)}
            onSettings={() => props.onSettings(environmentId, bot)}
            onStartCreateGroup={props.onStartCreateGroup}
          />
        );
      })}
    </ul>
  );
}

/**
 * Grok-Bot-style centered Pinned stage (supports both pinned Bots and pinned Bot Rooms
 * with unified long-press drag-to-reorder).
 */
function PinnedBotsStage(props: {
  readonly entries: ReadonlyArray<PlacedBotEntry>;
  readonly rooms: ReadonlyArray<SidebarBotRoomEntry>;
  readonly botsByEnvAndId: ReadonlyMap<EnvironmentId, ReadonlyMap<string, Bot>>;
  readonly organization: BotOrganizationState;
  readonly isActive: (environmentId: EnvironmentId, bot: Bot) => boolean;
  readonly isRoomActive: (entry: SidebarBotRoomEntry) => boolean;
  readonly onOpen: (environmentId: EnvironmentId, bot: Bot) => void;
  readonly onSettings: (environmentId: EnvironmentId, bot: Bot) => void;
  readonly onOpenRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onTogglePinRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onCreateRoom: (environmentId: EnvironmentId) => void;
  readonly onToggleRoomPause: (entry: SidebarBotRoomEntry) => void;
  readonly onArchiveRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onStartCreateGroup: (botKey: string) => void;
}) {
  const merged = useMemo(
    () =>
      mergePinnedStageEntries(
        props.entries,
        props.rooms,
        ({ environmentId, bot }) => botOrderKey(environmentId, bot),
        (entry) => botRoomOrderKey(entry.environmentId, entry.room.id),
        props.organization,
      ),
    [props.entries, props.organization, props.rooms],
  );
  const keys = useMemo(() => merged.map((entry) => entry.key), [merged]);
  const reorder = useBotLongPressReorder({
    keys,
    axis: "grid",
    onReorder: (activeKey, overKey) => {
      updateBotOrganization((current) => reorderPinnedBots(current, activeKey, overKey));
    },
  });
  const count = merged.length;
  const avatarSize = count === 1 ? 48 : count === 2 ? 42 : 36;
  const tileWidthClass =
    count === 1
      ? "w-[128px] px-2.5 py-1.5"
      : count === 2
        ? "w-[92px] px-1.5 py-1.5"
        : "w-[68px] px-1 py-1.5";

  return (
    <div
      data-testid="sidebar-bots-pinned-stage"
      data-pinned-count={count}
      data-bot-reordering={reorder.isReordering ? "true" : undefined}
      className={cn(
        "flex flex-wrap items-start justify-center px-1.5 py-1",
        count === 1 ? "gap-0" : count === 2 ? "gap-1.5" : "gap-1",
      )}
    >
      {merged.map((entry) =>
        entry.kind === "bot" ? (
          <PinnedBotTile
            key={entry.key}
            environmentId={entry.item.environmentId}
            bot={entry.item.bot}
            active={props.isActive(entry.item.environmentId, entry.item.bot)}
            avatarSize={avatarSize}
            tileWidthClass={tileWidthClass}
            isHero={count === 1}
            organization={props.organization}
            reorder={reorder.bindItem(entry.key)}
            onOpen={() => props.onOpen(entry.item.environmentId, entry.item.bot)}
            onSettings={() => props.onSettings(entry.item.environmentId, entry.item.bot)}
            onStartCreateGroup={props.onStartCreateGroup}
          />
        ) : (
          <PinnedRoomTile
            key={entry.key}
            entry={entry.item}
            botById={props.botsByEnvAndId.get(entry.item.environmentId) ?? EMPTY_BOT_MAP}
            active={props.isRoomActive(entry.item)}
            avatarSize={avatarSize}
            tileWidthClass={tileWidthClass}
            isHero={count === 1}
            reorder={reorder.bindItem(entry.key)}
            onOpen={() => props.onOpenRoom(entry.item)}
            onTogglePin={() => props.onTogglePinRoom(entry.item)}
            onCreateRoom={() => props.onCreateRoom(entry.item.environmentId)}
            onTogglePause={() => props.onToggleRoomPause(entry.item)}
            onArchive={() => props.onArchiveRoom(entry.item)}
          />
        ),
      )}
    </div>
  );
}

function PinnedRoomTile(props: {
  readonly entry: SidebarBotRoomEntry;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly active: boolean;
  readonly avatarSize: number;
  readonly tileWidthClass: string;
  readonly isHero: boolean;
  readonly reorder?: BotReorderItemBinding | undefined;
  readonly onOpen: () => void;
  readonly onTogglePin: () => void;
  readonly onCreateRoom: () => void;
  readonly onTogglePause: () => void;
  readonly onArchive: () => void;
}) {
  const isZh = useIsZhLocale();
  const { room } = props.entry;
  const isDiscussing = room.runtime.active;
  const activeWorkCount = room.runtime.activeWorkCount ?? 0;
  const isBusy = isDiscussing || activeWorkCount > 0;

  const surface = (
    <div
      role="button"
      tabIndex={0}
      data-testid="sidebar-bot-room-pinned-tile"
      data-room-id={room.id}
      data-room-pinned="true"
      aria-current={props.active ? "page" : undefined}
      aria-label={room.title}
      onClick={props.onOpen}
      onPointerDown={props.reorder?.onPointerDown}
      onKeyDown={(event) => {
        props.reorder?.onKeyDown(event);
        if (event.defaultPrevented) return;
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        props.onOpen();
      }}
      className={cn(
        "group/pinned-bot relative flex cursor-pointer flex-col items-center rounded-2xl text-center outline-none select-none transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.tileWidthClass,
        props.active
          ? "bg-sidebar-row-active/90 text-sidebar-foreground shadow-xs ring-1 ring-inset ring-sidebar-border/80"
          : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover/75",
      )}
    >
      <div className="relative flex items-center justify-center">
        <BotRoomSidebarTile
          members={room.members}
          botById={props.botById}
          thinkingBotIds={isDiscussing ? room.runtime.thinkingBotIds : []}
          size={props.avatarSize}
          active={props.active}
        />
        {isBusy ? (
          <span
            aria-hidden
            className={cn(
              "absolute right-0.5 bottom-0.5 size-2.5 animate-pulse rounded-full bg-primary ring-2",
              props.active ? "ring-sidebar-row-active" : "ring-sidebar",
            )}
          />
        ) : null}
      </div>
      <span
        dir={textDirection(room.title)}
        className={cn(
          "mt-1 max-w-full truncate leading-tight transition-colors",
          props.isHero ? "text-[13px] font-medium" : "text-xs font-medium",
          props.active
            ? "text-foreground"
            : "text-foreground/85 group-hover/pinned-bot:text-foreground",
        )}
      >
        {room.title}
      </span>
      {props.isHero && isBusy ? (
        <span className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-primary">
          <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-primary" />
          <span>
            {isDiscussing ? zhEn(isZh, "讨论中", "Live") : zhEn(isZh, "执行中", "Working")}
          </span>
        </span>
      ) : null}
    </div>
  );

  return (
    <div
      ref={props.reorder?.ref}
      style={props.reorder?.style}
      data-bot-reorder-item=""
      data-bot-reorder-state={props.reorder?.visualState ?? "idle"}
      className="shrink-0"
    >
      <SidebarRowContextMenu>
        <SidebarRowContextMenuTrigger render={surface} />
        <MenuPopup align="start" sideOffset={2}>
          <MenuItem data-testid="sidebar-bot-room-pin-action" onClick={props.onTogglePin}>
            <PinOffIcon />
            {zhEn(isZh, "取消置顶群聊", "Unpin room")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={props.onOpen}>
            <MessagesSquareIcon />
            {zhEn(isZh, "打开群聊", "Open room")}
          </MenuItem>
          <MenuItem onClick={props.onCreateRoom}>
            <MessageSquarePlusIcon />
            {zhEn(isZh, "新建群聊", "New room")}
          </MenuItem>
          <MenuItem onClick={props.onTogglePause}>
            {room.paused ? <PlayIcon /> : <PauseIcon />}
            {room.paused
              ? zhEn(isZh, "恢复群聊响应", "Resume room")
              : zhEn(isZh, "静音群聊", "Pause room")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={props.onArchive}>
            <Trash2Icon />
            {zhEn(isZh, "归档删除群聊", "Archive room")}
          </MenuItem>
        </MenuPopup>
      </SidebarRowContextMenu>
    </div>
  );
}

function PinnedBotTile(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly active: boolean;
  readonly avatarSize: number;
  readonly tileWidthClass: string;
  readonly isHero: boolean;
  readonly organization: BotOrganizationState;
  readonly reorder?: BotReorderItemBinding | undefined;
  readonly onOpen: () => void;
  readonly onSettings: () => void;
  readonly onStartCreateGroup: (botKey: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const status = useBotStatus(props.environmentId, props.bot);
  const avatarState = botStatusToAvatarState(status.label?.kind);
  const dotClass = statusDotClassName(status.label?.kind);
  const resolved = resolveBotAvatarConfig(props.bot.agent.id, props.bot.appearance);
  const glow = avatarGlowAppearance(avatarState, resolved.color);
  const detail = formatBotStatusDetail(props.bot, status.detail, m, gt);
  const queueBadge = botQueueBadgeLabel(props.bot, status.state);
  const key = botOrderKey(props.environmentId, props.bot);

  const surface = (
    <div
      role="button"
      tabIndex={0}
      data-testid="sidebar-bot-pinned-tile"
      data-bot-id={props.bot.agent.id}
      data-bot-pinned="true"
      aria-current={props.active ? "page" : undefined}
      aria-label={
        status.label !== null
          ? `${props.bot.agent.name}, ${m(status.label.label)}`
          : props.bot.agent.name
      }
      onClick={props.onOpen}
      onPointerDown={props.reorder?.onPointerDown}
      onKeyDown={(event) => {
        props.reorder?.onKeyDown(event);
        if (event.defaultPrevented) return;
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        props.onOpen();
      }}
      className={cn(
        "group/pinned-bot relative flex cursor-pointer flex-col items-center rounded-2xl text-center outline-none select-none transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.tileWidthClass,
        props.active
          ? "bg-sidebar-row-active/90 text-sidebar-foreground shadow-xs ring-1 ring-inset ring-sidebar-border/80"
          : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover/75",
      )}
    >
      <div className="relative flex items-center justify-center">
        <div
          aria-hidden
          data-evie-bot-glow={avatarState}
          style={{
            background: `radial-gradient(circle, ${glow.color}36 0%, transparent 72%)`,
          }}
          className={cn(
            "pointer-events-none absolute -inset-2 rounded-full opacity-35 transition-opacity duration-300 group-hover/pinned-bot:opacity-65",
            (props.active || avatarState !== "idle") && "opacity-90",
            glow.pulse && "animate-pulse motion-reduce:animate-none",
          )}
        />
        <div className="relative inline-flex">
          <BotAvatar
            botId={props.bot.agent.id}
            appearance={props.bot.appearance}
            size={props.avatarSize}
            state={avatarState}
            live
            interactive
          />
          {dotClass ? (
            <span
              aria-hidden
              className={cn(
                "absolute right-0.5 bottom-0.5 size-2.5 rounded-full ring-2",
                props.active ? "ring-sidebar-row-active" : "ring-sidebar",
                dotClass,
              )}
            />
          ) : null}
        </div>
      </div>

      {detail ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                dir={textDirection(props.bot.agent.name)}
                className={cn(
                  "mt-1 max-w-full truncate leading-tight transition-colors",
                  props.isHero ? "text-[13px] font-medium" : "text-xs font-medium",
                  props.active
                    ? "text-foreground"
                    : "text-foreground/85 group-hover/pinned-bot:text-foreground",
                )}
              />
            }
          >
            {props.bot.agent.name}
          </TooltipTrigger>
          <TooltipPopup side="bottom">{detail}</TooltipPopup>
        </Tooltip>
      ) : (
        <span
          dir={textDirection(props.bot.agent.name)}
          className={cn(
            "mt-1 max-w-full truncate leading-tight transition-colors",
            props.isHero ? "text-[13px] font-medium" : "text-xs font-medium",
            props.active
              ? "text-foreground"
              : "text-foreground/85 group-hover/pinned-bot:text-foreground",
          )}
        >
          {props.bot.agent.name}
        </span>
      )}

      {props.isHero && status.label !== null && status.label.kind !== "draft" ? (
        <span
          role="status"
          data-testid="sidebar-row-status"
          data-status={status.label.kind}
          className={cn(
            "mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-medium",
            status.label.className,
          )}
        >
          <BotStatusIcon kind={status.label.kind} />
          <span>{m(status.label.label)}</span>
          {queueBadge !== null ? (
            <span
              data-testid="sidebar-bot-queue-badge"
              className="font-normal text-sidebar-muted-foreground/80 tabular-nums"
            >
              {`· ${queueBadge}`}
            </span>
          ) : null}
        </span>
      ) : !props.isHero && queueBadge !== null ? (
        <span
          data-testid="sidebar-bot-queue-badge"
          className="mt-0.5 text-[10px] leading-tight font-normal text-sidebar-muted-foreground/80 tabular-nums"
        >
          {queueBadge}
        </span>
      ) : null}
    </div>
  );

  return (
    <div
      ref={props.reorder?.ref}
      style={props.reorder?.style}
      data-bot-reorder-item=""
      data-bot-reorder-state={props.reorder?.visualState ?? "idle"}
      className="shrink-0"
    >
      <SidebarRowContextMenu>
        <SidebarRowContextMenuTrigger render={surface} />
        <BotContextMenuPopup
          botKey={key}
          isPinned
          organization={props.organization}
          onSettings={props.onSettings}
          onStartCreateGroup={props.onStartCreateGroup}
        />
      </SidebarRowContextMenu>
    </div>
  );
}

function BotGroupBlock(props: {
  readonly group: BotGroup;
  readonly entries: ReadonlyArray<PlacedBotEntry>;
  readonly scrollPaneRef: RefObject<HTMLDivElement | null>;
  readonly organization: BotOrganizationState;
  readonly isActive: (environmentId: EnvironmentId, bot: Bot) => boolean;
  readonly onOpen: (environmentId: EnvironmentId, bot: Bot) => void;
  readonly onSettings: (environmentId: EnvironmentId, bot: Bot) => void;
  readonly onStartCreateGroup: (botKey: string) => void;
}) {
  const gt = useGT();
  const [renaming, setRenaming] = useState<string | null>(null);
  const groupKeys = useMemo(
    () => props.entries.map(({ environmentId, bot }) => botOrderKey(environmentId, bot)),
    [props.entries],
  );
  const groupReorder = useBotLongPressReorder({
    keys: groupKeys,
    axis: "y",
    disabled: props.group.collapsed,
    scrollContainerRef: props.scrollPaneRef,
    onReorder: (activeKey, overKey) => {
      updateBotOrganization((current) =>
        reorderBotInGroup(current, props.group.id, activeKey, overKey),
      );
    },
  });

  const commitRename = () => {
    if (renaming !== null) {
      const trimmed = renaming.trim();
      if (trimmed.length > 0 && trimmed !== props.group.name) {
        updateBotOrganization((current) => renameBotGroup(current, props.group.id, trimmed));
      }
      setRenaming(null);
    }
  };

  return (
    <div data-testid="sidebar-bot-group" data-group-id={props.group.id} className="flex flex-col">
      <div className="group/bot-group flex h-6.5 items-center justify-between gap-1 rounded-md px-2">
        {renaming !== null ? (
          <input
            autoFocus
            value={renaming}
            aria-label={gt`Group name`}
            onChange={(event) => setRenaming(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter") {
                event.preventDefault();
                commitRename();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setRenaming(null);
              }
            }}
            onBlur={commitRename}
            className="min-w-0 flex-1 rounded bg-card px-1.5 py-0.5 text-[11px] font-medium text-card-foreground outline-none ring-1 ring-inset ring-input"
          />
        ) : (
          <button
            type="button"
            data-testid={`sidebar-bot-group-toggle-${props.group.id}`}
            aria-expanded={!props.group.collapsed}
            onClick={() =>
              updateBotOrganization((current) => toggleBotGroupCollapsed(current, props.group.id))
            }
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left text-[11px] font-medium text-sidebar-muted-foreground outline-none transition-colors hover:text-sidebar-foreground"
          >
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-3 shrink-0 transition-transform duration-250 ease-drawer motion-reduce:transition-none",
                !props.group.collapsed && "rotate-90",
              )}
            />
            <span className="truncate">{props.group.name}</span>
            <span className="text-[10px] tabular-nums text-sidebar-muted-foreground/65">
              {props.entries.length}
            </span>
          </button>
        )}

        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                aria-label={gt`Group options`}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground opacity-0 outline-none transition-opacity hover:text-sidebar-foreground group-hover/bot-group:opacity-100 focus-visible:opacity-100"
              />
            }
          >
            <MoreHorizontalIcon aria-hidden className="size-3.5" />
          </MenuTrigger>
          <MenuPopup align="end" sideOffset={2}>
            <MenuItem onClick={() => setRenaming(props.group.name)}>
              <PencilIcon />
              {gt`Rename group`}
            </MenuItem>
            <MenuItem
              variant="destructive"
              onClick={() =>
                updateBotOrganization((current) => deleteBotGroup(current, props.group.id))
              }
            >
              <Trash2Icon />
              {gt`Delete group`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>

      <div
        inert={props.group.collapsed}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 ease-drawer motion-reduce:transition-none",
          props.group.collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
        )}
      >
        <div
          className={cn(
            "overflow-hidden transition-transform duration-300 ease-drawer motion-reduce:transition-none",
            props.group.collapsed ? "-translate-y-1.5 scale-98" : "translate-y-0 scale-100",
          )}
        >
          {props.entries.length > 0 ? (
            <ul
              data-bot-reordering={groupReorder.isReordering ? "true" : undefined}
              className="flex flex-col gap-0.5 pt-0.5"
            >
              {props.entries.map(({ environmentId, bot }) => {
                const key = botOrderKey(environmentId, bot);
                return (
                  <BotRow
                    key={key}
                    environmentId={environmentId}
                    bot={bot}
                    active={props.isActive(environmentId, bot)}
                    organization={props.organization}
                    reorder={groupReorder.bindItem(key)}
                    onOpen={() => props.onOpen(environmentId, bot)}
                    onSettings={() => props.onSettings(environmentId, bot)}
                    onStartCreateGroup={props.onStartCreateGroup}
                  />
                );
              })}
            </ul>
          ) : (
            <div className="px-6 py-1 text-[11px] text-sidebar-muted-foreground/65">
              {gt`Right-click a bot to move here`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const EMPTY_BOT_MAP: ReadonlyMap<string, Bot> = new Map();

/**
 * Slim vertical icon-rail Bots view when the sidebar collapses to a narrow strip.
 * Keeps Pinned Bots larger and prominent at the top, followed by group rooms, regular bots, and create actions.
 */
function CompactBotsRail(props: {
  readonly pinned: ReadonlyArray<PlacedBotEntry>;
  readonly pinnedRooms: ReadonlyArray<SidebarBotRoomEntry>;
  readonly others: ReadonlyArray<PlacedBotEntry>;
  readonly rooms: ReadonlyArray<SidebarBotRoomEntry>;
  readonly botsByEnvAndId: ReadonlyMap<EnvironmentId, ReadonlyMap<string, Bot>>;
  readonly organization: BotOrganizationState;
  readonly isActive: (environmentId: EnvironmentId, bot: Bot) => boolean;
  readonly isRoomActive: (entry: SidebarBotRoomEntry) => boolean;
  readonly canWrite: boolean;
  readonly onOpen: (environmentId: EnvironmentId, bot: Bot) => void;
  readonly onOpenRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onTogglePinRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onToggleRoomPause: (entry: SidebarBotRoomEntry) => void;
  readonly onArchiveRoom: (entry: SidebarBotRoomEntry) => void;
  readonly onReorderOther: (activeKey: string, overKey: string) => void;
  readonly onReorderRooms: (activeKey: string, overKey: string) => void;
  readonly onSettings: (environmentId: EnvironmentId, bot: Bot) => void;
  readonly onCreate: () => void;
  readonly onCreateRoom: () => void;
  readonly onStartCreateGroup: (botKey: string) => void;
}) {
  const gt = useGT();
  const isZh = useIsZhLocale();
  const mergedPinned = useMemo(
    () =>
      mergePinnedStageEntries(
        props.pinned,
        props.pinnedRooms,
        ({ environmentId, bot }) => botOrderKey(environmentId, bot),
        (entry) => botRoomOrderKey(entry.environmentId, entry.room.id),
        props.organization,
      ),
    [props.organization, props.pinned, props.pinnedRooms],
  );
  const pinnedKeys = useMemo(() => mergedPinned.map((entry) => entry.key), [mergedPinned]);
  const unpinnedRoomKeys = useMemo(
    () => props.rooms.map((entry) => botRoomOrderKey(entry.environmentId, entry.room.id)),
    [props.rooms],
  );
  const otherKeys = useMemo(
    () => props.others.map(({ environmentId, bot }) => botOrderKey(environmentId, bot)),
    [props.others],
  );
  const pinnedReorder = useBotLongPressReorder({
    keys: pinnedKeys,
    axis: "y",
    onReorder: (activeKey, overKey) => {
      updateBotOrganization((current) => reorderPinnedBots(current, activeKey, overKey));
    },
  });
  const roomReorder = useBotLongPressReorder({
    keys: unpinnedRoomKeys,
    axis: "y",
    onReorder: props.onReorderRooms,
  });
  const otherReorder = useBotLongPressReorder({
    keys: otherKeys,
    axis: "y",
    onReorder: props.onReorderOther,
  });
  return (
    <div
      data-testid="sidebar-bots-compact-rail"
      className="flex flex-col items-center gap-1.5 px-1 py-1"
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={gt`Search`}
              data-testid="compact-rail-search"
              onClick={() => openCommandPalette()}
              className="inline-flex size-10 cursor-pointer items-center justify-center rounded-xl text-sidebar-muted-foreground outline-none transition-[transform,color,background-color] duration-150 ease-drawer [-webkit-app-region:no-drag] hover:bg-sidebar-row-hover hover:text-sidebar-foreground active:scale-95 focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        >
          <SearchIcon aria-hidden className="size-4" strokeWidth={1.75} />
        </TooltipTrigger>
        <TooltipPopup side="right">{gt`Search`}</TooltipPopup>
      </Tooltip>

      {mergedPinned.length > 0 || props.others.length > 0 || props.rooms.length > 0 ? (
        <div aria-hidden className="h-px w-6 bg-sidebar-border/60" />
      ) : null}

      {mergedPinned.map((entry) =>
        entry.kind === "bot" ? (
          <CompactBotRailItem
            key={entry.key}
            environmentId={entry.item.environmentId}
            bot={entry.item.bot}
            pinned
            active={props.isActive(entry.item.environmentId, entry.item.bot)}
            organization={props.organization}
            reorder={pinnedReorder.bindItem(entry.key)}
            onOpen={() => props.onOpen(entry.item.environmentId, entry.item.bot)}
            onSettings={() => props.onSettings(entry.item.environmentId, entry.item.bot)}
            onStartCreateGroup={props.onStartCreateGroup}
          />
        ) : (
          <CompactBotRoomRailItem
            key={entry.key}
            room={entry.item.room}
            botById={props.botsByEnvAndId.get(entry.item.environmentId) ?? EMPTY_BOT_MAP}
            active={props.isRoomActive(entry.item)}
            pinned
            reorder={pinnedReorder.bindItem(entry.key)}
            onOpen={() => props.onOpenRoom(entry.item)}
            onTogglePin={() => props.onTogglePinRoom(entry.item)}
            onCreateRoom={props.onCreateRoom}
            onTogglePause={() => props.onToggleRoomPause(entry.item)}
            onArchive={() => props.onArchiveRoom(entry.item)}
          />
        ),
      )}

      {mergedPinned.length > 0 && (props.others.length > 0 || props.rooms.length > 0) ? (
        <div aria-hidden className="h-px w-5 bg-sidebar-border/55" />
      ) : null}

      {props.rooms.map((entry) => {
        const roomKey = botRoomOrderKey(entry.environmentId, entry.room.id);
        return (
          <CompactBotRoomRailItem
            key={`${entry.environmentId}:${entry.room.id}`}
            room={entry.room}
            botById={props.botsByEnvAndId.get(entry.environmentId) ?? EMPTY_BOT_MAP}
            active={props.isRoomActive(entry)}
            pinned={false}
            reorder={roomReorder.bindItem(roomKey)}
            onOpen={() => props.onOpenRoom(entry)}
            onTogglePin={() => props.onTogglePinRoom(entry)}
            onCreateRoom={props.onCreateRoom}
            onTogglePause={() => props.onToggleRoomPause(entry)}
            onArchive={() => props.onArchiveRoom(entry)}
          />
        );
      })}

      {props.others.map(({ environmentId, bot }) => {
        const key = botOrderKey(environmentId, bot);
        return (
          <CompactBotRailItem
            key={key}
            environmentId={environmentId}
            bot={bot}
            pinned={false}
            active={props.isActive(environmentId, bot)}
            organization={props.organization}
            reorder={otherReorder.bindItem(key)}
            onOpen={() => props.onOpen(environmentId, bot)}
            onSettings={() => props.onSettings(environmentId, bot)}
            onStartCreateGroup={props.onStartCreateGroup}
          />
        );
      })}

      {props.canWrite ? (
        <>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={zhEn(isZh, "新建群聊", "New Bot Room")}
                  data-testid="sidebar-bots-new-room-button"
                  onClick={props.onCreateRoom}
                  className="mt-0.5 inline-flex size-10 cursor-pointer items-center justify-center rounded-xl border border-dashed border-sidebar-border/75 text-sidebar-muted-foreground outline-none transition-all hover:border-sidebar-border hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            >
              <MessageSquarePlusIcon aria-hidden className="size-4" />
            </TooltipTrigger>
            <TooltipPopup side="right">{zhEn(isZh, "新建群聊", "New Bot Room")}</TooltipPopup>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={gt`New bot`}
                  data-testid="sidebar-bots-new-button"
                  onClick={props.onCreate}
                  className="inline-flex size-10 cursor-pointer items-center justify-center rounded-xl border border-dashed border-sidebar-border/75 text-sidebar-muted-foreground outline-none transition-all hover:border-sidebar-border hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            >
              <PlusIcon aria-hidden className="size-4" />
            </TooltipTrigger>
            <TooltipPopup side="right">{gt`New bot`}</TooltipPopup>
          </Tooltip>
        </>
      ) : null}
    </div>
  );
}

function CompactBotRailItem(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly pinned: boolean;
  readonly active: boolean;
  readonly organization: BotOrganizationState;
  readonly reorder?: BotReorderItemBinding | undefined;
  readonly onOpen: () => void;
  readonly onSettings: () => void;
  readonly onStartCreateGroup: (botKey: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const status = useBotStatus(props.environmentId, props.bot);
  const avatarState = botStatusToAvatarState(status.label?.kind);
  const dotClass = statusDotClassName(status.label?.kind);
  const resolved = resolveBotAvatarConfig(props.bot.agent.id, props.bot.appearance);
  const glow = avatarGlowAppearance(avatarState, resolved.color);
  const detail = formatBotStatusDetail(props.bot, status.detail, m, gt);
  const queueBadge = botQueueBadgeLabel(props.bot, status.state);
  const key = botOrderKey(props.environmentId, props.bot);
  const groupName = botGroupNameOf(props.organization, key);

  const button = (
    <button
      type="button"
      data-testid={props.pinned ? "compact-bot-pinned-item" : "compact-bot-item"}
      data-bot-id={props.bot.agent.id}
      data-bot-pinned={props.pinned ? "true" : "false"}
      aria-current={props.active ? "page" : undefined}
      aria-label={
        status.label !== null
          ? `${props.bot.agent.name}, ${m(status.label.label)}`
          : props.bot.agent.name
      }
      onClick={props.onOpen}
      onPointerDown={props.reorder?.onPointerDown}
      onKeyDown={props.reorder?.onKeyDown}
      className={cn(
        "group/compact-bot relative inline-flex cursor-pointer items-center justify-center outline-none transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring",
        props.pinned ? "size-12 rounded-2xl" : "size-10 rounded-xl",
        props.active
          ? "bg-sidebar-row-active shadow-xs ring-1 ring-inset ring-sidebar-border/80"
          : "hover:bg-sidebar-row-hover/85",
      )}
    >
      <div
        aria-hidden
        data-evie-bot-glow={avatarState}
        style={{
          background: `radial-gradient(circle, ${glow.color}40 0%, ${glow.color}16 48%, transparent 74%)`,
        }}
        className={cn(
          "pointer-events-none absolute inset-0 rounded-full transition-opacity duration-300",
          avatarState !== "idle"
            ? cn(glow.activeOpacity, glow.pulse && "animate-pulse motion-reduce:animate-none")
            : props.active
              ? "opacity-50"
              : "opacity-0 group-hover/compact-bot:opacity-45",
        )}
      />
      <BotAvatar
        botId={props.bot.agent.id}
        appearance={props.bot.appearance}
        size={props.pinned ? 38 : 32}
        state={avatarState}
        live={props.pinned || props.active}
        interactive
      />
      {dotClass ? (
        <span
          aria-hidden
          className={cn(
            "absolute right-1 bottom-1 size-2.5 rounded-full ring-2 ring-sidebar",
            dotClass,
          )}
        />
      ) : null}
    </button>
  );

  return (
    <div
      ref={props.reorder?.ref}
      style={props.reorder?.style}
      data-bot-reorder-item=""
      data-bot-reorder-state={props.reorder?.visualState ?? "idle"}
      className="shrink-0"
    >
      <SidebarRowContextMenu>
        <Tooltip>
          <TooltipTrigger render={<SidebarRowContextMenuTrigger render={button} />} />
          <TooltipPopup side="right" className="flex max-w-64 flex-col gap-0.5">
            <span className="font-medium">{props.bot.agent.name}</span>
            {groupName || (status.label !== null && status.label.kind !== "draft") ? (
              <span className="inline-flex items-center gap-1 text-[11px] opacity-75 tabular-nums">
                <span>
                  {[
                    groupName,
                    status.label !== null && status.label.kind !== "draft"
                      ? m(status.label.label)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {queueBadge !== null ? (
                  <span data-testid="sidebar-bot-queue-badge">{`· ${queueBadge}`}</span>
                ) : null}
              </span>
            ) : null}
            {detail ? <span className="text-[11px] opacity-75">{detail}</span> : null}
          </TooltipPopup>
        </Tooltip>
        <BotContextMenuPopup
          botKey={key}
          isPinned={props.pinned}
          organization={props.organization}
          onSettings={props.onSettings}
          onStartCreateGroup={props.onStartCreateGroup}
        />
      </SidebarRowContextMenu>
    </div>
  );
}

function BotContextMenuPopup(props: {
  readonly botKey: string;
  readonly isPinned: boolean;
  readonly organization: BotOrganizationState;
  readonly onSettings: () => void;
  readonly onStartCreateGroup: (botKey: string) => void;
}) {
  const gt = useGT();
  const currentGroupId = botGroupIdOf(props.organization, props.botKey);
  return (
    <MenuPopup align="start" sideOffset={2}>
      <MenuItem
        onClick={() => updateBotOrganization((current) => togglePinBot(current, props.botKey))}
      >
        {props.isPinned ? <PinOffIcon /> : <PinIcon />}
        {props.isPinned ? gt`Unpin bot` : gt`Pin to top`}
      </MenuItem>
      <MenuSub>
        <MenuSubTrigger>
          <FolderIcon />
          {gt`Move to group`}
        </MenuSubTrigger>
        <MenuSubPopup>
          {props.organization.groups.map((group) => (
            <MenuItem
              key={group.id}
              onClick={() =>
                updateBotOrganization((current) =>
                  assignBotToGroup(current, props.botKey, group.id),
                )
              }
            >
              {currentGroupId === group.id ? (
                <CheckIcon />
              ) : (
                <span aria-hidden className="inline-block size-4" />
              )}
              {group.name}
            </MenuItem>
          ))}
          {currentGroupId !== null ? (
            <MenuItem
              onClick={() =>
                updateBotOrganization((current) => assignBotToGroup(current, props.botKey, null))
              }
            >
              <span aria-hidden className="inline-block size-4" />
              {gt`Ungrouped`}
            </MenuItem>
          ) : null}
          {props.organization.groups.length > 0 ? <MenuSeparator /> : null}
          <MenuItem onClick={() => props.onStartCreateGroup(props.botKey)}>
            <FolderPlusIcon />
            {gt`New group...`}
          </MenuItem>
        </MenuSubPopup>
      </MenuSub>
      <MenuSeparator />
      <MenuItem onClick={props.onSettings}>
        <SettingsIcon />
        {gt`Bot Studio`}
      </MenuItem>
    </MenuPopup>
  );
}

export function BotRow({
  environmentId,
  bot,
  active,
  organization,
  reorder,
  onOpen,
  onSettings,
  onStartCreateGroup,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly active: boolean;
  readonly organization?: BotOrganizationState;
  readonly reorder?: BotReorderItemBinding | undefined;
  readonly onOpen: () => void;
  readonly onSettings: () => void;
  readonly onStartCreateGroup?: (botKey: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const fallbackOrganization = useBotOrganization();
  const activeOrganization = organization ?? fallbackOrganization;
  const status = useBotStatus(environmentId, bot);
  const avatarState = botStatusToAvatarState(status.label?.kind);
  const dotClass = statusDotClassName(status.label?.kind);
  const resolved = resolveBotAvatarConfig(bot.agent.id, bot.appearance);
  const glow = avatarGlowAppearance(avatarState, resolved.color);
  const detail = formatBotStatusDetail(bot, status.detail, m, gt);
  const queueBadge = botQueueBadgeLabel(bot, status.state);
  const compact = useSidebarCompact();
  const canRename = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope) && !compact;
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState<string | null>(null);
  const renameDone = useRef(false);
  const threadKey = scopedThreadKey(scopeThreadRef(environmentId, bot.threadId));
  const key = botOrderKey(environmentId, bot);
  const isPinned = activeOrganization.pinnedKeys.includes(key);

  const commitRename = (title: string) => {
    renameDone.current = true;
    setRenaming(null);
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      toastManager.add({ type: "warning", title: gt`Bot name cannot be empty` });
      return;
    }
    if (trimmed === bot.agent.name) return;
    void updateThreadMetadata({
      environmentId,
      input: { threadId: bot.threadId, title: trimmed },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Couldn't save the bot`,
          description: errorToastDescription(
            error,
            undefined,
            gt`Couldn't save ${{ name: bot.agent.name }}'s settings: ${{ reason: errorReason(error, gt) }}. Try again.`,
          ),
          actionProps: { children: gt`Retry`, onClick: () => commitRename(trimmed) },
        });
      }
    });
  };

  const isRowEvent = (event: ReactMouseEvent | ReactKeyboardEvent) =>
    (event.target as Element).closest("button, input") === null;

  const trailingStatus =
    status.label !== null && status.label.kind !== "draft" ? (
      <span
        role="status"
        data-testid="sidebar-row-status"
        data-status={status.label.kind}
        className={cn(
          "inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap",
          status.label.className,
        )}
      >
        <BotStatusIcon kind={status.label.kind} />
        <span>{m(status.label.label)}</span>
        {queueBadge !== null ? (
          <span
            data-testid="sidebar-bot-queue-badge"
            className="font-normal text-sidebar-muted-foreground/80 tabular-nums"
          >
            {`· ${queueBadge}`}
          </span>
        ) : null}
      </span>
    ) : null;

  const rowSurface = (
    <div
      role="button"
      tabIndex={0}
      data-testid="sidebar-bot-row"
      data-bot-id={bot.agent.id}
      aria-label={
        status.label !== null ? `${bot.agent.name}, ${m(status.label.label)}` : bot.agent.name
      }
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/sidebar-row relative flex h-[34px] w-full cursor-pointer items-center gap-3 overflow-x-clip rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none select-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
          : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover",
      )}
      onClick={(event) => {
        if (isRowEvent(event)) onOpen();
      }}
      onPointerDown={(event) => {
        if (renaming === null) reorder?.onPointerDown(event);
      }}
      onDoubleClick={(event) => {
        if (!canRename || renaming !== null || !isRowEvent(event)) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        renameDone.current = false;
        setRenaming(bot.agent.name);
      }}
      onKeyDown={(event) => {
        if (renaming === null) {
          reorder?.onKeyDown(event);
          if (event.defaultPrevented) return;
        }
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onOpen();
      }}
    >
      <div className="relative flex size-[26px] shrink-0 items-center justify-center">
        <div
          aria-hidden
          data-evie-bot-glow={avatarState}
          style={{
            background: `radial-gradient(circle, ${glow.color}42 0%, ${glow.color}18 46%, transparent 74%)`,
          }}
          className={cn(
            "pointer-events-none absolute -inset-1.5 rounded-full transition-opacity duration-300",
            avatarState !== "idle"
              ? cn(glow.activeOpacity, glow.pulse && "animate-pulse motion-reduce:animate-none")
              : active
                ? "opacity-50"
                : "opacity-0 group-hover/sidebar-row:opacity-40",
          )}
        />
        <div className="relative flex size-[26px] items-center justify-center">
          <BotAvatar
            botId={bot.agent.id}
            appearance={bot.appearance}
            size={26}
            state={avatarState}
            live={active}
            interactive
          />
          {dotClass ? (
            <span
              aria-hidden
              data-evie-bot-row-dot={status.label?.kind}
              className={cn(
                "absolute right-0 bottom-0 size-[7px] rounded-full ring-[1.5px]",
                active ? "ring-sidebar-row-active" : "ring-sidebar",
                dotClass,
              )}
            />
          ) : null}
        </div>
      </div>
      <div className="flex h-6 min-w-0 flex-1 items-center gap-2">
        {renaming !== null ? (
          <input
            autoFocus
            value={renaming}
            dir="auto"
            aria-label={gt`Bot name`}
            onChange={(event) => setRenaming(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter") {
                event.preventDefault();
                commitRename(renaming);
              } else if (event.key === "Escape") {
                event.preventDefault();
                renameDone.current = true;
                setRenaming(null);
              }
            }}
            onBlur={() => {
              if (!renameDone.current) commitRename(renaming);
            }}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            className="-mx-1 min-w-0 flex-1 rounded-sm bg-card px-1 text-sm font-medium text-card-foreground outline-none ring-1 ring-inset ring-input focus:ring-foreground"
          />
        ) : detail ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-start text-[13px] transition-colors",
                    active
                      ? "font-medium text-foreground"
                      : "font-normal text-foreground/85 group-hover/sidebar-row:text-foreground",
                  )}
                  dir={textDirection(bot.agent.name)}
                />
              }
            >
              {bot.agent.name}
            </TooltipTrigger>
            <TooltipPopup side="top">{detail}</TooltipPopup>
          </Tooltip>
        ) : (
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-start text-[13px] transition-colors",
              active
                ? "font-medium text-foreground"
                : "font-normal text-foreground/85 group-hover/sidebar-row:text-foreground",
            )}
            dir={textDirection(bot.agent.name)}
          >
            {bot.agent.name}
          </span>
        )}

        {trailingStatus !== null ? (
          <span className="ml-auto inline-flex h-6 shrink-0 items-center justify-end gap-1 tabular-nums text-secondary-label">
            {trailingStatus}
          </span>
        ) : null}
      </div>
    </div>
  );

  return (
    <li
      ref={reorder?.ref}
      style={reorder?.style}
      data-thread-item={threadKey}
      data-bot-reorder-item=""
      data-bot-reorder-state={reorder?.visualState ?? "idle"}
      className="list-none"
    >
      <SidebarRowContextMenu disabled={renaming !== null}>
        <SidebarRowContextMenuTrigger render={rowSurface} />
        <BotContextMenuPopup
          botKey={key}
          isPinned={isPinned}
          organization={activeOrganization}
          onSettings={onSettings}
          onStartCreateGroup={(botKey) => onStartCreateGroup?.(botKey)}
        />
      </SidebarRowContextMenu>
    </li>
  );
}

let botInspectorPreloadPromise: Promise<unknown> | null = null;
function preloadBotInspectorChunk() {
  if (botInspectorPreloadPromise !== null) return;
  botInspectorPreloadPromise = import("./BotInspectorPanel.tsx").catch(() => {
    botInspectorPreloadPromise = null;
  });
}

/**
 * Chat header accessory for a bot's permanent thread:
 * shows a live mini avatar, current status, and a 1-click toggle for the Bot right-sidebar workbench.
 */
export function BotHeader({
  environmentId,
  threadId,
  fallback = null,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly fallback?: ReactNode;
}) {
  const gt = useGT();
  const { bots, loaded, enabled } = useBots(environmentId);
  const bot = useMemo(
    () =>
      enabled && loaded
        ? (bots.find((candidate) => candidate.threadId === threadId) ?? null)
        : null,
    [bots, enabled, loaded, threadId],
  );
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, threadId),
    [environmentId, threadId],
  );
  const chatKey = bot !== null ? scopedThreadKey(threadRef) : null;
  useTimelineMinimapByDay(chatKey);
  useCompactComposerChat(chatKey);

  const panelState = useRightPanelStore((state) =>
    chatKey ? state.byThreadKey[chatKey] : undefined,
  );
  const closeRevision = useRightPanelStore((state) =>
    chatKey ? (state.closeRevisionByThreadKey[chatKey] ?? 0) : 0,
  );
  const openFeature = useRightPanelStore((state) => state.openFeature);
  const closePanel = useRightPanelStore((state) => state.close);

  const prevCloseRevisionRef = useRef<{ key: string; rev: number } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- populates Bot Cockpit only if the user explicitly opens an empty right panel
  useEffect(() => {
    if (chatKey === null || bot === null) return;

    if (
      prevCloseRevisionRef.current !== null &&
      prevCloseRevisionRef.current.key === chatKey &&
      closeRevision > prevCloseRevisionRef.current.rev
    ) {
      setBotWorkbenchDismissed(chatKey, true);
      prevCloseRevisionRef.current = { key: chatKey, rev: closeRevision };
      return;
    }
    prevCloseRevisionRef.current = { key: chatKey, rev: closeRevision };

    // If user clicked T3's native right-panel button on an empty Bot chat panel, populate Bot Cockpit.
    if (panelState?.isOpen === true && panelState.surfaces.length === 0) {
      setBotWorkbenchDismissed(chatKey, false);
      openFeature(threadRef, BOT_INSPECTOR_SURFACE_ID);
    }
  }, [bot, chatKey, closeRevision, openFeature, panelState, threadRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- warms the lazy BotInspectorPanel chunk during idle time on bot chats so clicking the top pill opens immediately without a blank Suspense frame
  useEffect(() => {
    if (bot === null) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(() => preloadBotInspectorChunk(), { timeout: 1200 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => preloadBotInspectorChunk(), 300);
    return () => window.clearTimeout(timer);
  }, [bot]);

  if (!enabled || (loaded && bot === null)) return fallback;
  if (bot === null) return null;

  const inspectorSurfaceId = `feature:${BOT_INSPECTOR_SURFACE_ID}`;
  const inspectorOpen =
    panelState?.isOpen === true && panelState.activeSurfaceId === inspectorSurfaceId;

  const toggleInspector = () => {
    if (inspectorOpen) {
      if (chatKey) setBotWorkbenchDismissed(chatKey, true);
      closePanel(threadRef);
      return;
    }
    if (chatKey) setBotWorkbenchDismissed(chatKey, false);
    openFeature(threadRef, BOT_INSPECTOR_SURFACE_ID);
  };

  return (
    <BotHeaderBadge
      key={`${environmentId}:${bot.threadId}`}
      environmentId={environmentId}
      bot={bot}
      inspectorOpen={inspectorOpen}
      onToggleInspector={toggleInspector}
      workbenchLabel={gt`Bot settings & cockpit`}
    />
  );
}

/**
 * Serene GrokBot-style centered header pill for Bot chats:
 * - Normal mode: ONE single `[avatar + Bot name]` pill (click toggles the right Cockpit panel).
 * - Bot-to-Bot overlay mode: `[avatar Bot A] ⇄ [avatar Bot B]` (click returns to main chat).
 */
function BotHeaderPill({
  bot,
  avatarState,
  inspectorOpen,
  activeConversation,
  workbenchLabel,
  onToggleInspector,
  onCloseConversation,
}: {
  readonly bot: Bot;
  readonly avatarState: ReturnType<typeof botStatusToAvatarState>;
  readonly inspectorOpen: boolean;
  readonly activeConversation: Pick<
    ActiveBotConversation,
    "peerBot" | "peerName" | "direction"
  > | null;
  readonly workbenchLabel: string;
  readonly onToggleInspector: () => void;
  readonly onCloseConversation: () => void;
}) {
  if (activeConversation !== null) {
    const isIncoming = activeConversation.direction === "incoming";
    const leftBot = isIncoming ? activeConversation.peerBot : bot;
    const leftName = isIncoming ? activeConversation.peerName : bot.agent.name;
    const rightBot = isIncoming ? bot : activeConversation.peerBot;
    const rightName = isIncoming ? bot.agent.name : activeConversation.peerName;
    return (
      <div
        data-bot-chat-header="true"
        data-testid="bot-chat-header-badge"
        className="inline-flex shrink-0 items-center gap-2"
      >
        <button
          type="button"
          data-bot-chat-header-trigger="true"
          data-testid="bot-chat-header-dual-pill"
          onClick={onCloseConversation}
          className="inline-flex h-8 max-w-lg cursor-pointer items-center gap-2 rounded-full border border-border/60 bg-card/80 px-3.5 text-xs font-medium text-foreground shadow-sm backdrop-blur-xl outline-none transition-colors duration-150 hover:border-border hover:bg-accent/65 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {leftBot ? (
              <BotAvatar
                botId={leftBot.agent.id}
                appearance={leftBot.appearance}
                size={18}
                state="idle"
              />
            ) : (
              <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="max-w-44 truncate">{leftName}</span>
          </span>
          <ArrowLeftRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/80" />
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {rightBot ? (
              <BotAvatar
                botId={rightBot.agent.id}
                appearance={rightBot.appearance}
                size={18}
                state="idle"
              />
            ) : (
              <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="max-w-44 truncate">{rightName}</span>
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-bot-chat-header="true"
      data-testid="bot-chat-header-badge"
      className="inline-flex shrink-0 items-center"
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              data-bot-chat-header-trigger="true"
              data-testid="bot-chat-header-workbench-toggle"
              aria-label={workbenchLabel}
              aria-pressed={inspectorOpen}
              onPointerEnter={preloadBotInspectorChunk}
              onFocus={preloadBotInspectorChunk}
              onClick={onToggleInspector}
              className={cn(
                "inline-flex h-8 max-w-64 cursor-pointer items-center gap-2 rounded-full border px-3 text-xs font-medium text-foreground outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                inspectorOpen
                  ? "border-border bg-accent"
                  : "border-border/60 bg-card/70 hover:border-border hover:bg-accent/55",
              )}
            />
          }
        >
          <BotAvatar
            botId={bot.agent.id}
            appearance={bot.appearance}
            size={20}
            state={avatarState}
            live
            interactive
          />
          <span className="truncate">{bot.agent.name}</span>
        </TooltipTrigger>
        <TooltipPopup side="bottom">{workbenchLabel}</TooltipPopup>
      </Tooltip>
    </div>
  );
}

function BotHeaderBadge(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly inspectorOpen: boolean;
  readonly onToggleInspector: () => void;
  readonly workbenchLabel: string;
}) {
  useAcknowledgeBotVisit(
    props.environmentId,
    props.bot.threadId,
    resolveBotRunSeenTimestamp(props.bot),
  );
  const status = useBotStatus(props.environmentId, props.bot);
  const avatarState = botStatusToAvatarState(status.label?.kind);
  const activeConversation = useActiveBotConversation(props.environmentId, props.bot.threadId);
  return (
    <BotHeaderPill
      bot={props.bot}
      avatarState={avatarState}
      inspectorOpen={props.inspectorOpen}
      activeConversation={activeConversation}
      workbenchLabel={props.workbenchLabel}
      onToggleInspector={props.onToggleInspector}
      onCloseConversation={closeBotConversation}
    />
  );
}
