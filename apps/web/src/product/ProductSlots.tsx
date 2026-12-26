/**
 * Host slots for build-time web features (routes, settings, navigation, coordinators, accessories).
 * Adapted from Up.computer (`apps/web/src/product/ProductSlots.tsx`, MIT License, krl-gr/upcomputer).
 */
import { createElement, lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";

import { BlankWorkspacePage } from "../components/BlankWorkspacePage";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import type { SidebarNavigationRowPlan } from "../sidebarSections/plan";
import { WEB_PRODUCT } from "./productEntry";
import { useHiddenRightPanelSurfaces } from "./rightPanelSurfaceVisibility";
import type {
  ExperimentalWebPeerExchangeCardProps,
  ExperimentalWebRightPanelSurfaceContribution,
  ExperimentalWebRightPanelSurfaceProps,
  ExperimentalWebThreadAccessoryProps,
  ExperimentalWebThreadRowAccessoryProps,
} from "./WebFeature";
import {
  findExperimentalWebRightPanelSurface,
  isExperimentalWebNavigationActive,
  type ExperimentalWebProductComposition,
} from "./WebProduct";

/** Each feature's row accessory wraps the next one's, ending at the timestamp. */
export function threadRowAccessoryElement(
  product: ExperimentalWebProductComposition,
  props: ExperimentalWebThreadRowAccessoryProps,
): ReactNode {
  return product.features.reduceRight<ReactNode>(
    (fallback, feature) =>
      feature.threadRowAccessory
        ? createElement(feature.threadRowAccessory, { ...props, fallback, key: feature.id })
        : fallback,
    props.fallback,
  );
}

export function chatHeaderAccessoryElements(
  product: ExperimentalWebProductComposition,
  props: ExperimentalWebThreadAccessoryProps,
): ReadonlyArray<ReactNode> {
  return product.features.flatMap((feature) =>
    feature.chatHeaderAccessory
      ? [createElement(feature.chatHeaderAccessory, { ...props, key: feature.id })]
      : [],
  );
}

function chatSubheaderElements(
  product: ExperimentalWebProductComposition,
  props: ExperimentalWebThreadAccessoryProps,
): ReadonlyArray<ReactNode> {
  return product.features.flatMap((feature) =>
    feature.chatSubheader
      ? [createElement(feature.chatSubheader, { ...props, key: feature.id })]
      : [],
  );
}

const rowNavigation = WEB_PRODUCT.navigation.filter((item) => item.placement === undefined);
const footerNavigation = WEB_PRODUCT.navigation.filter((item) => item.placement === "footer");

function useNavigateTo() {
  const navigate = useNavigate();
  return (path: string) => {
    void navigate({ to: "/$", params: { _splat: path.slice(1) } });
  };
}

const navigationById = new Map(WEB_PRODUCT.navigation.map((item) => [item.id, item] as const));

/** Feature entries in the sidebar's primary navigation. */
export function ProductSidebarNavigation(props?: {
  readonly rows?: ReadonlyArray<SidebarNavigationRowPlan>;
  readonly onNavigate?: () => void;
}) {
  const m = useMessages();
  const navigateTo = useNavigateTo();
  const pathname = useLocation({ select: (location) => location.pathname });
  const entries =
    props?.rows !== undefined
      ? props.rows.flatMap((row) => {
          const item = navigationById.get(row.id);
          return item ? [{ item, active: row.active }] : [];
        })
      : rowNavigation.map((item) => ({
          item,
          active: isExperimentalWebNavigationActive(item, pathname),
        }));
  if (entries.length === 0) return null;
  return (
    <SidebarMenu>
      {entries.map(({ item, active }) => {
        const Icon = item.icon;
        const Accessory = item.accessory;
        return (
          <SidebarMenuItem key={item.id}>
            <SidebarMenuButton
              type="button"
              variant="nav"
              tooltip={m(item.label)}
              data-track={`nav.${item.id}`}
              isActive={active}
              onClick={() => {
                props?.onNavigate?.();
                navigateTo(item.path);
              }}
            >
              {Icon ? (
                <span
                  className={cn(
                    "flex w-[26px] shrink-0 items-center justify-center",
                    active && "text-sidebar-foreground",
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                </span>
              ) : null}
              <span className="flex-1 truncate">{m(item.label)}</span>
              {Accessory ? (
                <span className="ml-auto shrink-0 tabular-nums">
                  <Accessory />
                </span>
              ) : null}
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

/** Feature entries placed in the sidebar footer, as its utility buttons are. */
export function ProductSidebarFooterNavigation() {
  const m = useMessages();
  const navigateTo = useNavigateTo();
  const pathname = useLocation({ select: (location) => location.pathname });
  return footerNavigation.map((item) => {
    const Icon = item.icon;
    return (
      <SidebarMenuItem key={item.id} className="shrink-0">
        <Tooltip>
          <TooltipTrigger
            render={
              <SidebarMenuButton
                aria-label={m(item.label)}
                data-track={`nav.${item.id}`}
                isActive={isExperimentalWebNavigationActive(item, pathname)}
                onClick={() => navigateTo(item.path)}
                size="icon"
              >
                {Icon ? <Icon /> : null}
              </SidebarMenuButton>
            }
          />
          <TooltipPopup side="top">{m(item.label)}</TooltipPopup>
        </Tooltip>
      </SidebarMenuItem>
    );
  });
}

/** Feature settings sections, after core's in the settings navigation. */
export function ProductSettingsNavItems(props: { readonly pathname: string }) {
  const m = useMessages();
  const navigate = useNavigate();
  return WEB_PRODUCT.settings.map((page) => {
    const Icon = page.icon;
    return (
      <SidebarMenuItem key={page.path}>
        <SidebarMenuButton
          data-track={`settings.nav.${page.id}`}
          data-settings-section={page.path}
          aria-current={props.pathname === page.path ? "page" : undefined}
          isActive={props.pathname === page.path}
          onClick={() => {
            void navigate({
              to: "/settings/$section",
              params: { section: page.path.slice("/settings/".length) },
              hash: "",
              replace: true,
              hashScrollIntoView: false,
            });
          }}
        >
          {Icon ? <Icon /> : null}
          <span className="truncate">{m(page.label)}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  });
}

export function ProductThreadRowAccessory(props: ExperimentalWebThreadRowAccessoryProps) {
  return threadRowAccessoryElement(WEB_PRODUCT, props);
}

export function ProductChatHeaderAccessory(props: ExperimentalWebThreadAccessoryProps) {
  return chatHeaderAccessoryElements(WEB_PRODUCT, props);
}

export function ProductChatSubheader(props: ExperimentalWebThreadAccessoryProps) {
  return chatSubheaderElements(WEB_PRODUCT, props);
}

export function ProductTimelineFooter(props: ExperimentalWebThreadAccessoryProps) {
  return WEB_PRODUCT.features.flatMap((feature) =>
    feature.timelineFooter
      ? [createElement(feature.timelineFooter, { ...props, key: feature.id })]
      : [],
  );
}

export function ProductPeerExchangeCard(props: ExperimentalWebPeerExchangeCardProps) {
  const feature = WEB_PRODUCT.features.find(
    (candidate) => candidate.peerExchangeCard !== undefined,
  );
  if (!feature?.peerExchangeCard) return null;
  return createElement(feature.peerExchangeCard, props);
}

export function ProductSidebarSections(props?: {
  readonly featureId?: string;
  readonly placement?: "top" | "inline";
}) {
  // Evie renders feature sidebar sections (Bots) in the top SidebarFixedSections slot so
  // upstream Sidebar.tsx's inline call needs no edits and never renders duplicates.
  if (props?.placement !== "top") return null;
  return WEB_PRODUCT.features.flatMap((feature) =>
    feature.sidebarSection && (props?.featureId === undefined || feature.id === props.featureId)
      ? [createElement(feature.sidebarSection, { key: feature.id })]
      : [],
  );
}

/** Every feature's app-wide coordinator. */
export function ProductCoordinators() {
  return WEB_PRODUCT.features.flatMap((feature) =>
    feature.coordinator ? [createElement(feature.coordinator, { key: feature.id })] : [],
  );
}

// One lazy component per page, created once for the build's product.
const routePages = new Map<string, ComponentType>(
  WEB_PRODUCT.routes.map((route) => [route.path, lazy(route.load)]),
);
const settingsPages = new Map<string, ComponentType>(
  WEB_PRODUCT.settings.map((page) => [page.path, lazy(page.load)]),
);
const rightPanelSurfaces = new Map<string, ComponentType<ExperimentalWebRightPanelSurfaceProps>>(
  WEB_PRODUCT.rightPanelSurfaces.map((surface) => [surface.id, lazy(surface.load)]),
);

function ProductPage(props: {
  readonly page: ComponentType | undefined;
  readonly fallback: ReactNode;
}) {
  const Page = props.page;
  // The path moved on to another route that is still loading.
  if (Page === undefined) return props.fallback;
  return (
    <Suspense fallback={props.fallback}>
      <Page />
    </Suspense>
  );
}

/** The feature page at a top-level path; the route has already checked it exists. */
export function ProductRoutePage(props: { readonly pathname: string }) {
  // A page sets its own background, so it loads on a blank page. Keyed by
  // path, so the previous page never stays up under the next one's nav item.
  // The pathname is the location's, which moves before the next route loads.
  return (
    <ProductPage
      key={props.pathname}
      page={routePages.get(props.pathname)}
      fallback={<BlankWorkspacePage />}
    />
  );
}

/** The feature settings section at a path; the route has already checked it exists. */
export function ProductSettingsPage(props: { readonly pathname: string }) {
  return (
    <ProductPage key={props.pathname} page={settingsPages.get(props.pathname)} fallback={null} />
  );
}

/** Feature surfaces the right panel beside a thread offers after core's. */
export function productRightPanelSurfaces(): ReadonlyArray<ExperimentalWebRightPanelSurfaceContribution> {
  return WEB_PRODUCT.rightPanelSurfaces;
}

/** Feature surfaces currently shown in the right panel launcher and "+" menu. */
export function useShownProductRightPanelSurfaces(): ReadonlyArray<ExperimentalWebRightPanelSurfaceContribution> {
  const { hidden } = useHiddenRightPanelSurfaces();
  return WEB_PRODUCT.rightPanelSurfaces.filter((surface) => !hidden.includes(surface.id));
}

export function productRightPanelSurface(
  id: string,
): ExperimentalWebRightPanelSurfaceContribution | undefined {
  return findExperimentalWebRightPanelSurface(WEB_PRODUCT, id);
}

/** A feature surface's content; nothing for a surface this build does not have. */
export function ProductRightPanelSurface(
  props: ExperimentalWebRightPanelSurfaceProps & { readonly featureSurfaceId: string },
) {
  const surface = rightPanelSurfaces.get(props.featureSurfaceId);
  if (surface === undefined) return null;
  return (
    <Suspense fallback={null}>
      {createElement(surface, {
        environmentId: props.environmentId,
        threadId: props.threadId,
        projectId: props.projectId,
      })}
    </Suspense>
  );
}
