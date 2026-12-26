/**
 * Evie's top fixed sidebar navigation (Tasks, Workers, etc.), driven by `planSidebarSections()`.
 * Lives above the thread `<ul>` and carries no `data-sidebar-row` / `data-sidebar-parent`
 * attributes so weft indicators and thread list motion stay untouched.
 * Hidden while searching threads so search results start directly at the top.
 */
import { useLocation } from "@tanstack/react-router";

import { SidebarGroup, useSidebar } from "../components/ui/sidebar";
import { WEB_PRODUCT } from "../product/productEntry";
import { ProductSidebarNavigation, ProductSidebarSections } from "../product/ProductSlots";
import { planSidebarSections, type SidebarSectionPlan, type SidebarThreadRow } from "./plan";

const EMPTY_THREAD_LISTS = {
  pinnedThreads: [] as ReadonlyArray<SidebarThreadRow>,
  activeThreads: [] as ReadonlyArray<SidebarThreadRow>,
  workingThreads: [] as ReadonlyArray<SidebarThreadRow>,
  snoozedThreads: [] as ReadonlyArray<SidebarThreadRow>,
  settledThreads: [] as ReadonlyArray<SidebarThreadRow>,
};

const REGISTERED_NAVIGATION = WEB_PRODUCT.navigation.map((item) => ({
  id: item.id,
  label: item.label,
  path: item.path,
  ...(item.order === undefined ? {} : { order: item.order }),
}));

const NEVER_SCRATCH = () => false;

const HAS_SIDEBAR_SECTIONS = WEB_PRODUCT.features.some(
  (feature) => feature.sidebarSection !== undefined,
);

export interface SidebarFixedSectionsProps {
  readonly hidden?: boolean;
}

export function SidebarFixedSections({ hidden = false }: SidebarFixedSectionsProps) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();

  if (hidden) return null;

  const plan = planSidebarSections({
    navigation: REGISTERED_NAVIGATION,
    pathname,
    projects: [],
    isScratch: NEVER_SCRATCH,
    threads: EMPTY_THREAD_LISTS,
  });

  const navSection = plan.find(
    (section): section is Extract<SidebarSectionPlan, { kind: "nav" }> => section.kind === "nav",
  );

  if (navSection === undefined && !HAS_SIDEBAR_SECTIONS) return null;

  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <SidebarGroup data-testid="sidebar-fixed-sections" role="presentation">
      {HAS_SIDEBAR_SECTIONS ? (
        <div data-testid="sidebar-bots-slot">
          <ProductSidebarSections placement="top" />
        </div>
      ) : null}
      {HAS_SIDEBAR_SECTIONS && navSection !== undefined ? (
        <div
          aria-hidden
          data-testid="sidebar-bots-nav-divider"
          className="mx-2 my-1.5 h-px bg-sidebar-border"
        />
      ) : null}
      {navSection !== undefined ? (
        <div data-testid="sidebar-nav-section">
          <ProductSidebarNavigation rows={navSection.rows} onNavigate={closeMobileSidebar} />
        </div>
      ) : null}
      <div
        aria-hidden
        data-testid="sidebar-workspace-divider"
        className="mx-2 my-1.5 h-px bg-sidebar-border"
      />
    </SidebarGroup>
  );
}
