import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  MessageCircleQuestionIcon,
  PlusIcon,
  SettingsIcon,
  ShieldQuestionIcon,
  UserRoundIcon,
} from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { BOTS_RPC_METHODS, type Bot } from "@t3tools/tasks-contracts/v1";
import * as Schema from "effect/Schema";
import {
  useConnectedEnvironmentIds,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import { useLocalStorage } from "../../../../apps/web/src/hooks/useLocalStorage.ts";
import { MenuItem, MenuPopup } from "../../../../apps/web/src/components/ui/menu.tsx";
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
import { SidebarListSectionHeader } from "../../../../apps/web/src/sidebarSections/SidebarListSectionHeader.tsx";
import {
  readSidebarSectionsOpen,
  setSidebarSectionOpen,
} from "../../../../apps/web/src/sidebarSections/sectionOpenStore.ts";
import { ProviderInstanceIcon } from "../../../../apps/web/src/components/chat/ProviderInstanceIcon.tsx";
import {
  deriveProviderInstanceEntries,
  shouldShowInstanceBadge,
} from "../../../../apps/web/src/providerInstances.ts";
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
import {
  readTasksWebAccess,
  useTasksWebAccess,
  useTasksWebAccessRevision,
} from "../environmentApi.ts";
import { useSidebarComputerScope } from "../../../../apps/web/src/sidebarComputers/sidebarComputerSelection.ts";
import { filterIdsToComputerScope } from "../../../../apps/web/src/sidebarComputers/sidebarComputers.logic.ts";
import { useComputerName } from "../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import {
  TaskThreadRunCounts,
  TaskThreadTasksButton,
  TaskThreadTasksSubmenu,
} from "../ui/TaskThreadRunCounts.tsx";
import { botRowMenuEntries } from "./botMenu.ts";
import { BOTS_ORDER_STORAGE_KEY, botOrderKey, orderBots } from "./botOrder.ts";
import { botsInProjectScope } from "./botProjectScope.ts";
import {
  botPage,
  errorReason,
  readBotsUnsupported,
  readShownBots,
  useBots,
  useBotSectionLists,
  useBotStatus,
  useRememberedBotChatKeys,
  useRememberedBotCount,
  type BotSectionList,
} from "./botData.tsx";

export { BOTS_ORDER_STORAGE_KEY, botOrderKey };

const BOTS_SECTION_ID = "feature:bots" as const;
const BOTS_FOLDER_ROW_ID = "folder:bots";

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
  return <Icon aria-hidden className="size-3 shrink-0" />;
}

/**
 * The bot lists the one Bots section merges: this computer first, then each connected one, as
 * far as the sidebar's Computers section shows them.
 */
function useBotLists() {
  const connected = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironmentId();
  const computerScope = useSidebarComputerScope();
  const environmentIds = filterIdsToComputerScope(
    [...new Set([...(primary ? [primary] : []), ...connected])],
    computerScope,
  );
  const lists = useBotSectionLists(environmentIds);
  // A loaded computer's chats are the Bots section's own claim; these cover the rest.
  const remembered = useRememberedBotChatKeys(environmentIds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the claims registry entry while mounted
  useEffect(
    () => claimSidebarThreads("bots:remembered", remembered ? remembered.split("\n") : []),
    [remembered],
  );
  return { lists, rememberedCount: useRememberedBotCount(environmentIds) };
}

/** Each computer's bots the sidebar's Projects filter leaves, merged in the lists' order. */
function useShownBots(lists: ReadonlyArray<BotSectionList>) {
  const scope = useSidebarProjectScope();
  return lists.flatMap(({ environmentId, bots }) =>
    botsInProjectScope(environmentId, bots, scope).map((bot) => ({ environmentId, bot })),
  );
}

/**
 * The Bots section's order, preserved across reloads.
 */
function useBotOrder() {
  return useLocalStorage(BOTS_ORDER_STORAGE_KEY, NO_ORDER, botOrderSchema);
}
const NO_ORDER: ReadonlyArray<string> = [];
const botOrderSchema = Schema.Array(Schema.String);

/** Whether a bot is the one on screen: its page or its chat. */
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
  const computerScope = useSidebarComputerScope();
  const selected = computerScope === null ? null : ([...computerScope][0] ?? null);
  if (selected !== null && !lists.some((list) => list.environmentId === selected)) {
    return <UnavailableComputerBots environmentId={selected} />;
  }
  if (lists.length > 0) return <BotsSection lists={lists} />;
  return rememberedCount === null ? null : <LoadingBotsSection rows={rememberedCount} />;
}

/**
 * The Bots section's header while its lists load, keeping section position stable inside the
 * thread `<ul>` without rendering placeholder avatars.
 */
function LoadingBotsSection({ rows }: { readonly rows: number }) {
  const gt = useGT();
  const [open] = useState<boolean>(() => readSidebarSectionsOpen()[BOTS_SECTION_ID] ?? true);
  return (
    <>
      <SidebarListSectionHeader
        testId="sidebar-bots-header"
        toggleTestId="sidebar-bots-toggle"
        className="mt-2"
        label={gt("Bots")}
        expanded={open}
        onToggle={() => {}}
        actions={
          <SidebarHeaderIconButton
            data-testid="sidebar-bots-new-button"
            data-track="bots.create"
            label={gt("New bot")}
            className="size-6"
            disabled
            onClick={() => {}}
          >
            <PlusIcon aria-hidden className="size-3.5" />
          </SidebarHeaderIconButton>
        }
      />
      {open && rows > 0
        ? Array.from({ length: rows }, (_, index) => (
            <li
              key={`bot-loading-${index}`}
              aria-hidden
              data-bots-loading=""
              data-thread-selection-safe=""
              className="list-none"
            >
              <div className="flex h-9 items-center px-2.5 ps-9" />
            </li>
          ))
        : null}
    </>
  );
}

/**
 * The Bots section of a picked computer that shows none: offline, its last known bots dimmed;
 * connected but too old for bots, a note saying so.
 */
function UnavailableComputerBots({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const access = useTasksWebAccess(environmentId);
  useTasksWebAccessRevision();
  const name = useComputerName(environmentId);
  const [order] = useBotOrder();
  const unsupported =
    connected && (readBotsUnsupported(environmentId) || access.availability === "unavailable");
  if (connected && !unsupported) return null;
  const lastBots = connected
    ? []
    : orderBots(
        (readShownBots(environmentId) ?? []).map((bot) => ({ environmentId, bot })),
        order,
      ).map(({ bot }) => bot);
  if (!connected && lastBots.length === 0) return null;
  return (
    <>
      <SidebarListSectionHeader
        testId="sidebar-bots-header"
        toggleTestId="sidebar-bots-toggle"
        className="mt-2"
        label={gt("Bots")}
        expanded
        onToggle={() => {}}
      />
      {connected ? (
        <li
          data-computer-bots="unsupported"
          data-thread-selection-safe=""
          className="list-none px-3 py-1 text-xs text-sidebar-muted-foreground"
        >
          {name
            ? gt("Bots need a newer Evie on {name}.", { name })
            : gt("Bots need a newer Evie on this computer.")}
        </li>
      ) : (
        lastBots.map((bot) => (
          <li
            key={bot.agent.id}
            data-computer-bots="offline"
            data-thread-selection-safe=""
            aria-disabled
            className="list-none opacity-55"
          >
            <div className="flex h-9 items-center gap-2.5 px-2.5 ps-9 text-sm text-sidebar-foreground">
              <span className="min-w-0 flex-1 truncate">{bot.agent.name}</span>
            </div>
          </li>
        ))
      )}
    </>
  );
}

/**
 * Evie's in-list Bots section: renders `<SidebarListSectionHeader>` and each bot `<li>` directly
 * into the sidebar's single `<ul>` with `data-sidebar-parent="folder:bots"` so weft selection and
 * hover capsules work identically to Projects and Chats rows.
 */
export function BotsSection({ lists }: { readonly lists: ReadonlyArray<BotSectionList> }) {
  const gt = useGT();
  const [order] = useBotOrder();
  const shown = orderBots(useShownBots(lists), order);
  // New bots go to the first computer shown: this one in All computers.
  const createOn = lists[0]!.environmentId;
  const canWrite = useExperimentalFeatureRpcPermission(createOn, BOTS_RPC_METHODS.save);
  const navigate = useNavigate();
  const isActive = useIsBotActive();
  const { open, toggle } = useBotsSectionOpen();
  // Each bot's chat belongs here, so Threads leaves it out, even while the
  // Projects filter hides its bot; a removed bot's chat returns there with the next list.
  const chatKeys = lists
    .flatMap(({ environmentId, bots }) =>
      bots.map((bot) => scopedThreadKey(scopeThreadRef(environmentId, bot.threadId))),
    )
    .join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the claims registry entry while mounted
  useEffect(() => claimSidebarThreads("bots", chatKeys ? chatKeys.split("\n") : []), [chatKeys]);
  const create = () => {
    if (canWrite) void navigate(botPage(createOn));
  };
  return (
    <>
      <SidebarListSectionHeader
        testId="sidebar-bots-header"
        toggleTestId="sidebar-bots-toggle"
        className="mt-2"
        label={gt("Bots")}
        expanded={open}
        onToggle={toggle}
        actions={
          <SidebarHeaderIconButton
            data-testid="sidebar-bots-new-button"
            data-track="bots.create"
            label={gt("New bot")}
            className="size-6"
            disabled={!canWrite}
            onClick={create}
          >
            <PlusIcon aria-hidden className="size-3.5" />
          </SidebarHeaderIconButton>
        }
      />
      {open ? (
        <>
          {shown.map(({ environmentId, bot }) => (
            <BotRow
              key={botOrderKey(environmentId, bot)}
              environmentId={environmentId}
              bot={bot}
              active={isActive(environmentId, bot)}
              onOpen={() => openBotChat(navigate, environmentId, bot)}
              onSettings={() => {
                void navigate(botPage(environmentId, { bot: bot.agent.id }));
              }}
            />
          ))}
          {shown.length === 0 && lists.some((list) => list.bots.length > 0) ? (
            <li
              data-thread-selection-safe=""
              className="list-none px-9 py-1.5 text-xs text-sidebar-muted-foreground"
            >
              {gt("No bots in this project")}
            </li>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function BotProviderIcon(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const providersByEnvironment = useEnvironmentProviders();
  const instanceId = props.bot.agent.config.modelSelection?.instanceId;
  const entry = useMemo(() => {
    if (!instanceId) return null;
    const entries = deriveProviderInstanceEntries(
      providersByEnvironment.get(props.environmentId) ?? [],
    );
    const current = entries.find((candidate) => candidate.instanceId === instanceId) ?? null;
    if (current === null) return null;
    return {
      current,
      showBadge: shouldShowInstanceBadge(current, entries),
    };
  }, [instanceId, props.environmentId, providersByEnvironment]);

  if (entry === null) return null;
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center">
      <ProviderInstanceIcon
        driverKind={entry.current.driverKind}
        displayName={entry.current.displayName}
        accentColor={entry.current.accentColor}
        acpRegistryAgentId={entry.current.acpRegistryAgentId}
        acpRegistryIconUrl={entry.current.acpRegistryIconUrl}
        showBadge={entry.showBadge}
        size="compact"
        iconClassName="size-3 opacity-60"
      />
    </span>
  );
}

/**
 * A bot's sidebar row matching Evie's folder-style thread row (`data-sidebar-parent="folder:bots"`):
 * no leading avatar or colored icon; trailing slot shows existing status indicators or model icon,
 * and reveals the settings button on hover/focus. Double-click renames; right-click opens Settings
 * and Tasks.
 */
export function BotRow({
  environmentId,
  bot,
  active,
  onOpen,
  onSettings,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly active: boolean;
  readonly onOpen: () => void;
  readonly onSettings: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const status = useBotStatus(environmentId, bot);
  const detail = status.detail ? m(status.detail) : null;
  const compact = useSidebarCompact();
  const canRename = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope) && !compact;
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [tasksMenuOpen, setTasksMenuOpen] = useState(false);
  useTasksWebAccessRevision();
  const menuEntries = botRowMenuEntries(readTasksWebAccess(environmentId).canReadTasks);
  const renameDone = useRef(false);
  const threadKey = scopedThreadKey(scopeThreadRef(environmentId, bot.threadId));

  const commitRename = (title: string) => {
    renameDone.current = true;
    setRenaming(null);
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      toastManager.add({ type: "warning", title: gt("Bot name cannot be empty") });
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
          title: gt("Couldn't save the bot"),
          description: errorToastDescription(
            error,
            undefined,
            gt("Couldn't save {name}'s settings: {reason}. Try again.", {
              name: bot.agent.name,
              reason: errorReason(error, gt),
            }),
          ),
          actionProps: { children: gt("Retry"), onClick: () => commitRename(trimmed) },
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
          "inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap",
          status.label.className,
        )}
      >
        <BotStatusIcon kind={status.label.kind} />
        {m(status.label.label)}
      </span>
    ) : (
      <TaskThreadRunCounts
        environmentId={environmentId}
        threadId={bot.threadId}
        fallback={<BotProviderIcon environmentId={environmentId} bot={bot} />}
      />
    );

  const rowSurface = (
    <div
      role="button"
      tabIndex={0}
      data-sidebar-row={threadKey}
      data-sidebar-parent={BOTS_FOLDER_ROW_ID}
      data-testid="sidebar-row-folder"
      data-bot-id={bot.agent.id}
      aria-label={
        status.label !== null ? `${bot.agent.name}, ${m(status.label.label)}` : bot.agent.name
      }
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/sidebar-row relative flex h-9 w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-md px-2.5 ps-9 text-left outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
          : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover",
      )}
      onClick={(event) => {
        if (isRowEvent(event)) onOpen();
      }}
      onDoubleClick={(event) => {
        if (!canRename || renaming !== null || !isRowEvent(event)) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        renameDone.current = false;
        setRenaming(bot.agent.name);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onOpen();
      }}
    >
      {/* First child div enables weft.css hover nudge identically to folder thread rows. */}
      <div className="flex h-6 min-w-0 flex-1 items-center gap-2.5">
        {renaming !== null ? (
          <input
            autoFocus
            value={renaming}
            dir="auto"
            aria-label={gt("Bot name")}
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
                    "min-w-0 flex-1 truncate text-start text-sm transition-opacity motion-reduce:transition-none",
                    active
                      ? "font-medium text-foreground"
                      : "font-normal text-foreground/75 group-hover/sidebar-row:text-foreground group-focus-visible/sidebar-row:text-foreground",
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
              "min-w-0 flex-1 truncate text-start text-sm transition-opacity motion-reduce:transition-none",
              active
                ? "font-medium text-foreground"
                : "font-normal text-foreground/75 group-hover/sidebar-row:text-foreground group-focus-visible/sidebar-row:text-foreground",
            )}
            dir={textDirection(bot.agent.name)}
          >
            {bot.agent.name}
          </span>
        )}
        <span className="relative ml-auto flex h-6 min-w-6 shrink-0 items-center justify-end">
          <span
            className={cn(
              "inline-flex items-center justify-end gap-1 tabular-nums text-secondary-label transition-opacity",
              tasksMenuOpen
                ? "opacity-0"
                : "group-any-hover/sidebar-row:opacity-0 group-focus-visible/sidebar-row:opacity-0 group-has-[:focus-visible]/sidebar-row:opacity-0",
            )}
          >
            {trailingStatus}
          </span>
          <span
            className={cn(
              "absolute inset-y-0 right-0 flex items-center gap-0.5 transition-opacity",
              tasksMenuOpen
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:opacity-100 group-focus-visible/sidebar-row:pointer-events-auto group-focus-visible/sidebar-row:opacity-100 group-has-[:focus-visible]/sidebar-row:pointer-events-auto group-has-[:focus-visible]/sidebar-row:opacity-100",
            )}
          >
            {bot.chatHasTasks ? (
              <TaskThreadTasksButton
                environmentId={environmentId}
                threadId={bot.threadId}
                label={gt("Tasks for {name}", { name: bot.agent.name })}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                onOpenChange={setTasksMenuOpen}
              />
            ) : null}
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Settings for {name}", { name: bot.agent.name })}
                    data-testid={`sidebar-bot-settings-${bot.agent.id}`}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={(event) => {
                      event.stopPropagation();
                      onSettings();
                    }}
                    onDoubleClick={(event) => event.stopPropagation()}
                  />
                }
              >
                <SettingsIcon aria-hidden className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="top">
                {gt("Settings for {name}", { name: bot.agent.name })}
              </TooltipPopup>
            </Tooltip>
          </span>
        </span>
      </div>
    </div>
  );

  return (
    <li
      data-thread-item={threadKey}
      className="list-none [content-visibility:auto] [contain-intrinsic-size:auto_--spacing(9)]"
    >
      <SidebarRowContextMenu disabled={renaming !== null}>
        <SidebarRowContextMenuTrigger render={rowSurface} />
        {/* A sibling of the row: clicks in the portaled menu do not bubble to the row. */}
        <MenuPopup align="start" sideOffset={2}>
          {menuEntries.map((entry) =>
            entry === "settings" ? (
              <MenuItem key={entry} onClick={onSettings}>
                <SettingsIcon />
                {gt("Settings")}
              </MenuItem>
            ) : (
              <TaskThreadTasksSubmenu
                key={entry}
                environmentId={environmentId}
                threadId={bot.threadId}
              />
            ),
          )}
        </MenuPopup>
      </SidebarRowContextMenu>
    </li>
  );
}

/**
 * The chat header accessory for a bot's permanent chat. Keeps Evie's native chat header
 * while marking the chat for day-grouped minimap ticks and compact composer preferences.
 */
export function BotHeader({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const { bots, loaded, enabled } = useBots(environmentId);
  const isBotChat = enabled && loaded && bots.some((bot) => bot.threadId === threadId);
  const chatKey = isBotChat ? scopedThreadKey(scopeThreadRef(environmentId, threadId)) : null;
  // A bot chat runs for days: its minimap shows one tick per day.
  useTimelineMinimapByDay(chatKey);
  useCompactComposerChat(chatKey);
  return null;
}
