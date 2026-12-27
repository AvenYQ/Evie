import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChartNoAxesColumnIcon,
  PanelLeftCloseIcon,
  PanelLeftIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
  GiftIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { T, useGT } from "gt-react";
import { memo } from "react";
import { Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { useAtomValue } from "@effect/atom-react";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { openCommandPalette } from "../../commandPaletteBus";
import { isHomeDraftOpen } from "../../homeDraft";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { hasMcpFailuresAtom } from "../../state/presentation";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useWrappedUnopened } from "../../state/wrappedNotice";
import { cn } from "../../lib/utils";
import {
  toggleSidebarCompact,
  useSidebarCompact,
  useSidebarFooterTooltipSide,
} from "../../adaptiveSidebar/adaptiveSidebar";
import { productSurface } from "../../product/productFlags";
import { useIssuesSupported, usePullRequestsSupported } from "../../state/environments";
import { EvieWordmark } from "~/weft/EvieMark";
import { APP_BASE_NAME } from "../../branding";
import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebarMobile,
} from "../ui/sidebar";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { observeResize } from "~/lib/observeResize";
import { useActiveSidebarDevice } from "~/weft/sidebarDeviceSplit";
import { SidebarDeviceSwitcher } from "~/weft/SidebarDeviceSplitPane";
import { useWeftMessages } from "~/weft/i18n";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
  onNewThread,
}: {
  isElectron: boolean;
  onNewThread?: (() => void) | undefined;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const gt = useGT();
  const weftMessages = useWeftMessages();
  const { activeDevice, split } = useActiveSidebarDevice();
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    environmentIdentificationMode,
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;
  const isEvieSidebar = productSurface("sidebarLayout") === "evie";
  const searchShortcutLabel = shortcutLabelForCommand(keybindings, "commandPalette.toggle");
  const newThreadLabel =
    split.isSplit && activeDevice
      ? weftMessages.sidebarNewChatOnDevice(activeDevice.label)
      : gt`New thread`;

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-2.5",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant={backdropVariant ? "media-navigation" : "ghost"}
          className="relative top-auto translate-y-0"
          aria-label={gt`Toggle main sidebar`}
        />
      </div>
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5">
        {!isEvieSidebar ? (
          <div className="flex shrink-0 items-center gap-1">
            <SidebarBrand onBackdrop={backdropVariant !== null} />
            {isElectron ? (
              <div className="hidden items-center md:flex">
                <HistoryNavigationButton direction="back" onBackdrop={backdropVariant !== null} />
                <HistoryNavigationButton
                  direction="forward"
                  onBackdrop={backdropVariant !== null}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        {!isEvieSidebar && pillLabel ? (
          <div className="ml-1 flex h-7 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
      </div>
      {isEvieSidebar ? (
        <div className="relative z-10 hidden shrink-0 items-center gap-0.5 md:flex">
          <SharedTooltipTrigger
            render={
              backdropVariant ? (
                <Button
                  aria-label={gt`Search`}
                  data-testid="sidebar-header-search-button"
                  className="relative top-auto translate-y-0 [-webkit-app-region:no-drag]"
                  onClick={() => openCommandPalette()}
                  size="icon-sm"
                  variant="media-navigation"
                />
              ) : (
                <SidebarMenuButton
                  aria-label={gt`Search`}
                  data-testid="sidebar-header-search-button"
                  className="[-webkit-app-region:no-drag]"
                  onClick={() => openCommandPalette()}
                  size="icon"
                />
              )
            }
            label={
              <>
                {gt`Search`}
                {searchShortcutLabel ? ` (${searchShortcutLabel})` : ""}
              </>
            }
            side="bottom"
          >
            <SearchIcon aria-hidden className="size-4" strokeWidth={1.75} />
          </SharedTooltipTrigger>
          {onNewThread ? (
            <SharedTooltipTrigger
              render={
                backdropVariant ? (
                  <Button
                    aria-label={newThreadLabel}
                    data-testid="sidebar-header-new-thread-button"
                    className="relative top-auto translate-y-0 [-webkit-app-region:no-drag]"
                    onClick={onNewThread}
                    size="icon-sm"
                    variant="media-navigation"
                  />
                ) : (
                  <SidebarMenuButton
                    aria-label={newThreadLabel}
                    data-testid="sidebar-header-new-thread-button"
                    className="[-webkit-app-region:no-drag]"
                    onClick={onNewThread}
                    size="icon"
                  />
                )
              }
              label={newThreadLabel}
              side="bottom"
            >
              <SquarePenIcon aria-hidden className="size-4" strokeWidth={1.75} />
            </SharedTooltipTrigger>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

export function SidebarBrandWidthProbe({
  isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const isEvieSidebar = productSurface("sidebarLayout") === "evie";
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };
  if (isEvieSidebar) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex gap-1">
        <SidebarBrandMark onBackdrop={false} />
        {isElectron ? <div className="w-[calc(2*var(--workspace-titlebar-control-size))]" /> : null}
      </div>
    </div>
  );
}

function HistoryNavigationButton({
  direction,
  onBackdrop,
}: {
  direction: HistoryDirection;
  onBackdrop: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const enabled = useCanNavigateHistory(direction);
  const gt = useGT();
  const label = direction === "back" ? gt`Go back` : gt`Go forward`;
  const shortcutLabel = shortcutLabelForCommand(
    keybindings,
    direction === "back" ? "navigation.back" : "navigation.forward",
  );
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className={cn(
            "[-webkit-app-region:no-drag]",
            onBackdrop && "relative top-auto translate-y-0",
          )}
          disabled={!enabled}
          onClick={() => navigateHistory(direction)}
          size="icon-sm"
          variant={onBackdrop ? "media-navigation" : "ghost"}
        />
      }
      label={
        <>
          {label}
          {shortcutLabel ? ` (${shortcutLabel})` : ""}
        </>
      }
      side="bottom"
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function SidebarBrand({ onBackdrop }: { onBackdrop: boolean }) {
  const gt = useGT();
  const router = useRouter();
  return (
    <Link
      aria-label={gt`${{ appName: APP_BASE_NAME }} home`}
      className={cn(
        "relative z-10 ml-[var(--workspace-titlebar-content-left)] hidden h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset md:flex",
        onBackdrop ? "text-white" : "text-foreground",
      )}
      onClick={(event) => {
        // Modified clicks open another tab or window.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Home would replace itself with this same draft, leaving a duplicate Back stop.
        if (isHomeDraftOpen(router)) event.preventDefault();
      }}
      to="/"
    >
      <SidebarBrandMark onBackdrop={onBackdrop} />
    </Link>
  );
}

function SidebarBrandMark({ onBackdrop }: { onBackdrop: boolean }) {
  return (
    <EvieWordmark
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 py-1 text-sm font-semibold tracking-tight",
        onBackdrop && "text-white",
      )}
    />
  );
}

function SidebarUtilityItem({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    // Shrinks only when the footer row runs out of room.
    <SidebarMenuItem className="min-w-0 *:max-w-full">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton aria-label={label} onClick={onClick} size="icon">
            {icon}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const hasMcpFailures = useAtomValue(hasMcpFailuresAtom);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const isWrappedUnopened = useWrappedUnopened();
  const pullRequestsSupported = usePullRequestsSupported();
  const issuesSupported = useIssuesSupported();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const compact = useSidebarCompact();
  const footerTooltipSide = useSidebarFooterTooltipSide();
  const isEvieSidebar = productSurface("sidebarLayout") === "evie";
  const toggleShortcutLabel = shortcutLabelForCommand(keybindings, "sidebar.toggle");
  const toggleLabel = compact ? gt`Expand sidebar` : gt`Toggle main sidebar`;
  const toggleTooltip = compact
    ? toggleLabel
    : toggleShortcutLabel
      ? gt`Toggle main sidebar (${{ shortcut: toggleShortcutLabel }})`
      : toggleLabel;
  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };
  const handlePullRequestsClick = () => {
    closeMobileSidebar();
    void navigate({
      to: "/pull-requests",
      search: readPullRequestListPreferences(),
    });
  };
  const handleIssuesClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/issues", search: readIssueListPreferences() });
  };
  const handleSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };

  const handleUsageClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  };

  const handleWrappedClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/wrapped" });
  };

  const handleBackClick = () => {
    closeMobileSidebar();
    void navigateToMainApp();
  };

  return (
    // Keep room for undo and updates at the minimum sidebar width.
    <SidebarMenu className="flex-row items-center @max-[14.5rem]:has-[[data-host-pressure]]:[&_[data-size=icon]]:max-w-6">
      {!isMobile && isEvieSidebar && !compact ? (
        <SidebarMenuItem className="min-w-0 shrink empty:hidden">
          <SidebarDeviceSwitcher tooltipSide={footerTooltipSide} />
        </SidebarMenuItem>
      ) : null}
      {isOnUtilityPage ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <>
          <SidebarUtilityItem
            icon={
              <>
                <SettingsIcon className="size-4" strokeWidth={1.75} />
                {hasMcpFailures ? (
                  <span
                    aria-hidden
                    className="absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-sidebar"
                  />
                ) : null}
              </>
            }
            label={gt`Settings`}
            onClick={handleSettingsClick}
          />
          {!isEvieSidebar && pullRequestsSupported && !hiddenEntries.includes("pullRequests") ? (
            <SidebarUtilityItem
              icon={<PullRequestGlyph.pullRequest />}
              label={gt`Pull requests`}
              onClick={handlePullRequestsClick}
            />
          ) : null}
          {!isEvieSidebar && issuesSupported && !hiddenEntries.includes("issues") ? (
            <SidebarUtilityItem
              icon={<IssueGlyph.issue />}
              label={gt({ context: "sidebar link to the list of issues" })`Issues`}
              onClick={handleIssuesClick}
            />
          ) : null}
          {!hiddenEntries.includes("usage") ? (
            <SidebarUtilityItem
              icon={<ChartNoAxesColumnIcon className="size-4" strokeWidth={1.75} />}
              label={gt`Usage`}
              onClick={handleUsageClick}
            />
          ) : null}
          {!isEvieSidebar ? (
            <SidebarUtilityItem
              icon={
                <>
                  <GiftIcon className="size-4" strokeWidth={1.75} />
                  {isWrappedUnopened ? (
                    <span
                      aria-hidden
                      className="absolute right-1 top-1 size-2 rounded-full bg-primary ring-2 ring-sidebar"
                    />
                  ) : null}
                </>
              }
              label={gt`Wrapped 2026`}
              onClick={handleWrappedClick}
            />
          ) : null}
        </>
      )}
      {!isMobile && isEvieSidebar ? (
        <SidebarMenuItem className="min-w-0 *:max-w-full">
          <SharedTooltipTrigger
            render={
              <SidebarMenuButton
                aria-label={toggleLabel}
                aria-pressed={!compact}
                className="[-webkit-app-region:no-drag]"
                data-sidebar="trigger"
                data-slot="sidebar-trigger"
                data-testid="sidebar-footer-collapse-button"
                onClick={toggleSidebarCompact}
                size="icon"
              >
                {compact ? (
                  <PanelLeftIcon className="size-4" strokeWidth={1.75} />
                ) : (
                  <PanelLeftCloseIcon className="size-4" strokeWidth={1.75} />
                )}
              </SidebarMenuButton>
            }
            label={toggleTooltip}
            side={footerTooltipSide}
          />
        </SidebarMenuItem>
      ) : null}
      <SidebarThreadUndoNotice />
      <SidebarHostPressureWarning />
      <SidebarUpdatePill />
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter({
  isElectron,
}: {
  isElectron: boolean;
}) {
  return (
    <SidebarFooter className="@container">
      {/* Half the footer's gap: the icon buttons below already have space above their icons. */}
      <div className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarProviderUpdatePill />
        <SidebarUpdateArchitectureWarning />
      </div>
      <div className={cn(isElectron && "drag-region")}>
        <SidebarUtilityMenu />
      </div>
    </SidebarFooter>
  );
});
