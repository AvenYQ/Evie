/**
 * Evie's fixed sidebar sections (navigation, Projects, feature sections such as Bots),
 * driven by `planSidebarSections()` and rendered with Evie's native sidebar primitives.
 * Lives outside the thread `<ul>` and carries no `data-sidebar-row` / `data-sidebar-parent`
 * attributes so weft indicators and thread list motion stay untouched.
 */
import type { ContextMenuSource } from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CheckIcon, ChevronUpIcon, EllipsisIcon, FolderIcon, PlusIcon } from "lucide-react";
import { useState, type MouseEvent as ReactMouseEvent } from "react";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { Button } from "../components/ui/button";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { contextMenuSourceOf } from "../contextMenuSource";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { WEB_PRODUCT } from "../product/productEntry";
import { ProductSidebarNavigation, ProductSidebarSections } from "../product/ProductSlots";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import {
  useIsPrimaryProjectGroup,
  useIsScratchProjectGroup,
} from "../sidebarProjects/sidebarProjectIcons";
import {
  ALL_PROJECTS_ROW_KEY,
  type SidebarProjectsRow,
} from "../sidebarProjects/sidebarProjects.logic";
import { useUiStateStore } from "../uiStateStore";
import {
  planSidebarSections,
  type SidebarSectionId,
  type SidebarSectionPlan,
  type SidebarThreadRow,
} from "./plan";
import { readSidebarSectionsOpen, setSidebarSectionOpen } from "./sectionOpenStore";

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

const REGISTERED_FEATURE_SECTIONS = WEB_PRODUCT.features.flatMap((feature) =>
  feature.sidebarSection ? [{ id: feature.id, rows: [], showEmpty: true }] : [],
);

function projectRowLabel(
  row: SidebarProjectsRow<SidebarProjectSnapshot>,
  gt: ReturnType<typeof useGT>,
): string {
  if (row.kind === "all") return gt("All projects");
  if (row.kind === "scratch") return gt("No project");
  return row.project.displayName;
}

export interface SidebarFixedSectionsProps {
  readonly projectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly projectScopeKeys: ReadonlyArray<string>;
  readonly onSelectProjectScope: (keys: ReadonlyArray<string>) => void;
  readonly onToggleProjectScope: (key: string) => void;
  readonly onAddProject: () => void;
  readonly onProjectContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}

export function SidebarFixedSections({
  projectGroups,
  projectScopeKeys,
  onSelectProjectScope,
  onToggleProjectScope,
  onAddProject,
  onProjectContextMenu,
}: SidebarFixedSectionsProps) {
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const sidebarProjectSortOrder = useClientSettings((settings) => settings.sidebarProjectSortOrder);
  const isScratch = useIsScratchProjectGroup();
  const isPrimary = useIsPrimaryProjectGroup();
  const [openBySection, setOpenBySection] = useState<Readonly<Record<string, boolean>>>(() =>
    readSidebarSectionsOpen(),
  );
  const [projectsOverflowOpen, setProjectsOverflowOpen] = useState(false);

  const toggleSection = (sectionId: SidebarSectionId, nextOpen: boolean) => {
    setOpenBySection(setSidebarSectionOpen(sectionId, nextOpen));
  };

  const plan = planSidebarSections({
    navigation: REGISTERED_NAVIGATION,
    pathname,
    projects: projectGroups,
    scopeKeys: projectScopeKeys,
    projectOrder,
    projectSortOrder: sidebarProjectSortOrder === "manual" ? "manual" : "activity",
    isScratch,
    isPrimary,
    features: REGISTERED_FEATURE_SECTIONS,
    threads: EMPTY_THREAD_LISTS,
    open: openBySection,
  });

  const fixedSections = plan.filter(
    (section): section is Extract<SidebarSectionPlan, { kind: "nav" | "projects" | "feature" }> =>
      section.kind === "nav" || section.kind === "projects" || section.kind === "feature",
  );

  if (fixedSections.length === 0) return null;

  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  const multiScopeActive = projectScopeKeys.length > 1;

  const renderProjectRow = (
    row: SidebarProjectsRow<SidebarProjectSnapshot>,
    selectedKey: string,
    fromOverflow: boolean,
  ) => {
    const isSelected = multiScopeActive
      ? row.kind !== "all" && projectScopeKeys.includes(row.key)
      : selectedKey === row.key;
    const label = projectRowLabel(row, gt);

    const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (row.kind === "all") {
        onSelectProjectScope([]);
      } else if (event.shiftKey) {
        onToggleProjectScope(row.key);
      } else {
        onSelectProjectScope([row.key]);
      }
      if (fromOverflow) setProjectsOverflowOpen(false);
    };

    const handleContextMenu =
      row.kind === "project"
        ? (event: ReactMouseEvent<HTMLButtonElement>) => {
            event.preventDefault();
            onProjectContextMenu(
              row.project,
              { x: event.clientX, y: event.clientY },
              contextMenuSourceOf(event),
            );
          }
        : undefined;

    return (
      <SidebarMenuItem key={row.key}>
        <SidebarMenuButton
          type="button"
          isActive={isSelected}
          aria-pressed={isSelected}
          onClick={handleClick}
          onContextMenu={handleContextMenu}
        >
          {row.kind === "all" ? (
            <span className={cn("flex shrink-0", isSelected && "text-primary")}>
              <FolderIcon aria-hidden className="size-4 shrink-0" />
            </span>
          ) : row.kind === "scratch" ? (
            <span
              className={cn("flex shrink-0 opacity-75", isSelected && "opacity-100 text-primary")}
            >
              <FolderIcon aria-hidden className="size-4 shrink-0" />
            </span>
          ) : (
            <span className="flex shrink-0">
              <ProjectFavicon project={row.project} className="size-4 shrink-0" />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {isSelected ? (
            <span className="ml-auto flex shrink-0 items-center text-primary">
              <CheckIcon aria-hidden className="size-3.5" />
            </span>
          ) : null}
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  return (
    <SidebarGroup data-testid="sidebar-fixed-sections" role="presentation">
      <div className="flex flex-col gap-1.5">
        {fixedSections.map((section) => {
          if (section.kind === "nav") {
            return (
              <div key={section.id} data-testid="sidebar-nav-section">
                <ProductSidebarNavigation rows={section.rows} onNavigate={closeMobileSidebar} />
              </div>
            );
          }

          if (section.kind === "projects") {
            const allRows = [...section.preview, ...section.overflow];
            const selectedRow =
              multiScopeActive || section.selectedKey === ALL_PROJECTS_ROW_KEY
                ? null
                : (allRows.find((row) => row.key === section.selectedKey) ?? null);
            const collapsedSummary = multiScopeActive
              ? gt("{count} selected", { count: projectScopeKeys.length })
              : selectedRow
                ? projectRowLabel(selectedRow, gt)
                : null;

            return (
              <div
                key={section.id}
                data-testid="sidebar-projects-section"
                className="flex flex-col gap-0.5"
              >
                <div className="group/projects-section-header relative">
                  <CollapsibleSectionHeader
                    expanded={section.open}
                    onClick={() => toggleSection("projects", !section.open)}
                    data-testid="sidebar-projects-section-toggle"
                    accessory={
                      !section.open && collapsedSummary !== null ? (
                        <span className="max-w-28 truncate font-normal text-primary group-hover/projects-section-header:invisible group-has-[[data-projects-add-button]:focus]/projects-section-header:invisible pointer-coarse:invisible">
                          {collapsedSummary}
                        </span>
                      ) : undefined
                    }
                  >
                    {gt("Projects")}
                  </CollapsibleSectionHeader>
                  <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/projects-section-header:opacity-100 pointer-coarse:opacity-100">
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            data-projects-add-button=""
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={gt("Add project")}
                            onClick={onAddProject}
                          >
                            <PlusIcon aria-hidden className="size-3.5" />
                          </Button>
                        }
                      />
                      <TooltipPopup side="top">{gt("Add project")}</TooltipPopup>
                    </Tooltip>
                  </span>
                </div>
                {section.open ? (
                  <SidebarMenu>
                    {section.preview.map((row) =>
                      renderProjectRow(row, section.selectedKey, false),
                    )}
                    {section.overflow.length > 0 ? (
                      projectsOverflowOpen ? (
                        <>
                          {section.overflow.map((row) =>
                            renderProjectRow(row, section.selectedKey, true),
                          )}
                          <SidebarMenuItem>
                            <SidebarMenuButton
                              type="button"
                              data-testid="sidebar-projects-overflow-toggle"
                              onClick={() => setProjectsOverflowOpen(false)}
                            >
                              <ChevronUpIcon aria-hidden className="size-4 shrink-0" />
                              <span className="min-w-0 flex-1 truncate">{gt("Show less")}</span>
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                        </>
                      ) : (
                        <SidebarMenuItem>
                          <SidebarMenuButton
                            type="button"
                            data-testid="sidebar-projects-overflow-toggle"
                            onClick={() => setProjectsOverflowOpen(true)}
                          >
                            <EllipsisIcon aria-hidden className="size-4 shrink-0" />
                            <span className="min-w-0 flex-1 truncate">{gt("More")}</span>
                            <span className="ml-auto shrink-0 text-xs tabular-nums text-sidebar-muted-foreground/75">
                              {section.overflow.length}
                            </span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      )
                    ) : null}
                  </SidebarMenu>
                ) : null}
              </div>
            );
          }

          return (
            <div key={section.id} data-testid={`sidebar-feature-section-${section.featureId}`}>
              <ProductSidebarSections featureId={section.featureId} />
            </div>
          );
        })}
      </div>
    </SidebarGroup>
  );
}
