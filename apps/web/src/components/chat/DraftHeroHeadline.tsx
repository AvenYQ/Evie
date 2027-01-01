import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { DraftId } from "~/composerDraftStore";
import { useComposerDraftStore } from "~/composerDraftStore";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind, ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { T, useGT } from "gt-react";
import { FolderIcon, FolderPlusIcon, ListTreeIcon, XIcon } from "lucide-react";
import { useAtomValue } from "@effect/atom-react";
import { useRef, useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { shortcutLabelForCommand } from "~/keybindings";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useOrderWhileOpen } from "~/hooks/useOrderWhileOpen";
import { moveDraftToProject } from "~/lib/moveDraftToProject";
import { readNewThreadProject } from "~/lib/newThreadProject";
import { useProjectPin } from "~/hooks/useProjectGroupUpdate";
import { useScratchProject } from "~/hooks/useScratchProject";
import { textDirection } from "~/textDirection";
import { useClientSettings } from "~/hooks/useSettings";
import { isTriagePrompt } from "@t3tools/shared/triagePrompt";
import {
  groupIconFallbacks,
  isPickableProjectMember,
  pickableProjectGroups,
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  buildSidebarProjectPickerEntries,
  projectGroupsSpanEnvironments,
  type SidebarProjectPickerEntry,
  type SidebarProjectSnapshot,
} from "~/sidebarProjectGrouping";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { ProjectEnvironmentBadge } from "../ProjectEnvironmentBadge";
import { ProjectFavicon } from "../ProjectFavicon";
import { hasDefaultProjectIcon } from "../settings/ProjectSettingsPanel.logic";
import { isProjectPinShortcut, ProjectPinButton } from "../ProjectPinButton";
import { useSortedProjectGroups } from "../CommandPaletteLookups";
import { useVirtualizedCombobox, VirtualizedComboboxList } from "../VirtualizedComboboxList";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxPopup,
  ComboboxTrigger,
} from "../ui/combobox";
import { Tooltip, TooltipPopup, TooltipScrollDismissArea, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerContextLabel } from "../ComposerContextLabel";
import { ComposerControl } from "./ComposerControl";
import { DraftProjectName } from "./DraftProjectName";
import { TriageDraftHero } from "./TriageDraftHero";

import { EvieEmptyGreeting } from "~/weft/EvieEmptyGreeting";
import { useIsEvieTheme } from "~/weft/useIsEvieTheme";
import { useEvieComposerProjectSlot } from "~/weft/evieComposerProjectSlot";
import { useDeviceSeparatedProjectGroups } from "~/weft/sidebarDeviceSplit";
import { createPortal } from "react-dom";

const NO_PROJECT_VALUE = "no-project";
const ADD_PROJECT_VALUE = "add-project";

const EMPTY_STRING_LIST: readonly string[] = [];
const EMPTY_PICKER_ENTRY_MAP: ReadonlyMap<string, SidebarProjectPickerEntry> = new Map();

function identityKey(value: string) {
  return value;
}

interface DraftHeroHeadlineProps {
  readonly draftId: DraftId | null;
  readonly activeProjectRef: ScopedProjectRef | null;
  readonly activeProjectTitle: string | null;
}

export function DraftHeroHeadline({
  draftId,
  activeProjectRef,
  activeProjectTitle,
}: DraftHeroHeadlineProps) {
  const isEvieTheme = useIsEvieTheme();
  const projectSlot = useEvieComposerProjectSlot();
  const gt = useGT();
  const projects = useProjects();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  // A boolean, so typing in a draft does not re-render the hero.
  const isTriageDraftPrompt = useComposerDraftStore((store) =>
    draftId ? isTriagePrompt(store.getComposerDraft(draftId)?.prompt ?? "") : false,
  );
  const groupName = useComposerDraftStore((store) =>
    draftId ? (store.getDraftSession(draftId)?.group?.name ?? null) : null,
  );
  // A machine with Thread groups off starts the thread ungrouped, so the draft names no group.
  const sendsToGroup =
    environments.find((entry) => entry.environmentId === activeProjectRef?.environmentId)
      ?.serverConfig?.settings.threadGroupsEnabled === true;
  const openAddProject = () =>
    openCommandPalette({
      open: "add-project",
      draftId,
      ...(activeProjectRef ? { environmentId: activeProjectRef.environmentId } : {}),
    });
  const { resolveScratchEnvironmentFor, scratchWorkspaceRootFor, openScratchProject } =
    useScratchProject();
  const openProjectDraft = useNewThreadHandler();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);

  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const allProjectGroups = useSortedProjectGroups(environmentLabelById);
  const deviceSeparatedProjectGroups = useDeviceSeparatedProjectGroups();
  const projectGroups =
    activeProjectRef === null
      ? allProjectGroups
      : deviceSeparatedProjectGroups.filter(
          (group) => group.environmentId === activeProjectRef.environmentId,
        );
  const pickableGroups = pickableProjectGroups(projectGroups);
  const showProjectEnvironments =
    activeProjectRef === null && projectGroupsSpanEnvironments(projectGroups);
  const environmentMachineById = new Map(
    environments.map(
      (environment) =>
        [
          environment.environmentId,
          resolveEnvironmentMachineKind(environment.serverConfig),
        ] as const,
    ),
  );
  const activeProjectGroup =
    activeProjectRef === null
      ? null
      : (projectGroups.find((group) =>
          group.memberProjectRefs.some(
            (projectRef) => scopedProjectKey(projectRef) === scopedProjectKey(activeProjectRef),
          ),
        ) ?? null);
  const activeProjectKey = activeProjectGroup?.projectKey ?? "";
  const canChooseProject = pickableGroups.some((group) =>
    group.memberProjects.some(isPickableProjectMember),
  );
  const activeProject =
    activeProjectRef === null
      ? null
      : (projects.find(
          (project) =>
            project.environmentId === activeProjectRef.environmentId &&
            project.id === activeProjectRef.projectId,
        ) ?? null);
  const resolvedProjectTitle = activeProject
    ? (activeProjectGroup?.displayName ??
      resolveProjectDisplayTitle(activeProject, projects, projectGroupingSettings))
    : activeProjectTitle;
  const scratchTargetEnvironmentId = resolveScratchEnvironmentFor(
    activeProjectRef?.environmentId ?? null,
  );
  const scratchWorkspaceRoot = scratchWorkspaceRootFor(scratchTargetEnvironmentId);
  const isScratchDraft =
    activeProject !== null &&
    isScratchProject(activeProject, scratchWorkspaceRootFor(activeProject.environmentId));
  const shouldShowProjectMenu = canChooseProject || isScratchDraft || scratchWorkspaceRoot !== null;

  // The picker can change the draft's target while the no-project home is
  // still being opened; a stale continuation must not retarget it again. Picking
  // a project clears the pending request, and the draft session is compared
  // against the store when the scratch project arrives.
  const pendingScratchRef = useRef<symbol | null>(null);
  const draftTargetKey = () => {
    const session = draftId ? useComposerDraftStore.getState().getDraftSession(draftId) : null;
    return session
      ? `${session.environmentId}:${session.projectId}:${session.logicalProjectKey}`
      : null;
  };
  const selectProject = (project: (typeof projects)[number]) => {
    if (!draftId) {
      return;
    }
    pendingScratchRef.current = null;
    if (!moveDraftToProject(draftId, project)) {
      const projectRef = scopeProjectRef(project.environmentId, project.id);
      const group = useComposerDraftStore.getState().getDraftSession(draftId)?.group;
      return group ? openProjectDraft(projectRef, { group }) : openProjectDraft(projectRef);
    }
  };
  const startScratch = async (): Promise<boolean> => {
    if (scratchTargetEnvironmentId === null || isScratchDraft) {
      return false;
    }
    const request = Symbol("scratch");
    pendingScratchRef.current = request;
    const requestedTarget = draftTargetKey();
    const project = await openScratchProject(scratchTargetEnvironmentId);
    if (!project || pendingScratchRef.current !== request || draftTargetKey() !== requestedTarget) {
      return false;
    }
    pendingScratchRef.current = null;
    await selectProject(project);
    return true;
  };

  const projectSelector = shouldShowProjectMenu ? (
    <DraftHeroProjectPicker
      pickableGroups={pickableGroups}
      activeProjectRef={activeProjectRef}
      activeProjectKey={activeProjectKey}
      resolvedProjectTitle={resolvedProjectTitle}
      isScratchDraft={isScratchDraft}
      showProjectEnvironments={showProjectEnvironments}
      primaryEnvironmentId={primaryEnvironmentId}
      environmentMachineById={environmentMachineById}
      keybindings={keybindings}
      scratchWorkspaceRootFor={scratchWorkspaceRootFor}
      canStartScratch={scratchWorkspaceRoot !== null}
      onSelectNoProject={() => {
        void startScratch();
      }}
      onSelectProject={selectProject}
      onOpenAddProject={openAddProject}
    />
  ) : (
    <ComposerControl
      size="xs"
      onClick={openAddProject}
      data-composer-context-control
      className="pointer-events-auto min-w-0 max-w-full"
    >
      <FolderPlusIcon aria-hidden="true" className="size-3 shrink-0" />
      <ComposerContextLabel>
        <DraftProjectName value={resolvedProjectTitle ?? gt`Add a project`} singleLine />
      </ComposerContextLabel>
    </ComposerControl>
  );

  if (isScratchDraft && isTriageDraftPrompt) {
    const environment = environments.find(
      (entry) => entry.environmentId === activeProject.environmentId,
    );
    return (
      <TriageDraftHero
        machineLabel={environment?.label ?? null}
        serverVersion={environment?.serverConfig?.environment.serverVersion ?? null}
        connected={environment?.connection.phase === "connected"}
      />
    );
  }

  const projectControl =
    projectSlot === null ? (
      <div className="mt-2 flex max-w-full flex-wrap items-center justify-center gap-x-2 text-xs">
        {projectSelector}
      </div>
    ) : (
      createPortal(projectSelector, projectSlot)
    );

  if (isEvieTheme) {
    return (
      <EvieEmptyGreeting key={draftId} target={draftId}>
        {projectControl}
      </EvieEmptyGreeting>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col items-center">
      <h1 className="w-full text-center font-semibold text-2xl text-foreground tracking-tight sm:text-3xl">
        <T>What should we work on?</T>
      </h1>
      {projectControl}
      {groupName === null || !sendsToGroup ? null : (
        <p className="mt-2 flex max-w-full items-center justify-center gap-1.5 text-muted-foreground text-sm">
          <ListTreeIcon aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{gt`In group ${{ name: groupName }}`}</span>
        </p>
      )}
    </div>
  );
}

export function DraftHeroProjectPicker({
  pickableGroups,
  activeProjectRef,
  activeProjectKey,
  resolvedProjectTitle,
  isScratchDraft,
  showProjectEnvironments,
  primaryEnvironmentId,
  environmentMachineById,
  keybindings,
  scratchWorkspaceRootFor,
  canStartScratch,
  onSelectNoProject,
  onSelectProject,
  onOpenAddProject,
}: {
  readonly pickableGroups: readonly SidebarProjectSnapshot[];
  readonly activeProjectRef: ScopedProjectRef | null;
  readonly activeProjectKey: string;
  readonly resolvedProjectTitle: string | null;
  readonly isScratchDraft: boolean;
  readonly showProjectEnvironments: boolean;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly environmentMachineById: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly scratchWorkspaceRootFor: (environmentId: EnvironmentId) => string | null;
  readonly canStartScratch: boolean;
  readonly onSelectNoProject: () => void;
  readonly onSelectProject: (project: EnvironmentProject) => void;
  readonly onOpenAddProject: () => void;
}) {
  const gt = useGT();
  const noProjectLabel = gt`No project`;
  const triggerLabel = isScratchDraft
    ? noProjectLabel
    : (resolvedProjectTitle ?? gt`Choose a project`);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [popupMounted, setPopupMounted] = useState(false);
  const hasPopupContent = pickerOpen || popupMounted;
  const [pickerQuery, setPickerQuery] = useState("");
  const baseFilter = ComboboxPrimitive.useFilter();
  const combobox = useVirtualizedCombobox();
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();

  const projectPickerEntries = hasPopupContent
    ? buildSidebarProjectPickerEntries({
        groups: pickableGroups,
        preferredProjectRef: activeProjectRef,
      })
    : [];
  const projectEntryByKey: ReadonlyMap<string, SidebarProjectPickerEntry> = hasPopupContent
    ? new Map(projectPickerEntries.map((entry) => [entry.group.projectKey, entry] as const))
    : EMPTY_PICKER_ENTRY_MAP;
  const menuEntries = hasPopupContent
    ? projectPickerEntries.filter(
        ({ targetProject }) =>
          !isScratchProject(targetProject, scratchWorkspaceRootFor(targetProject.environmentId)),
      )
    : [];
  // The active project always leads buildSidebarProjectPickerEntries, so seeding it while closed
  // lets Base UI resolve selectedIndex = 0 before open without building every picker entry.
  const baseKeys: readonly string[] = hasPopupContent
    ? [
        ...menuEntries.map(({ group }) => group.projectKey),
        ...(canStartScratch ? [NO_PROJECT_VALUE] : []),
        ADD_PROJECT_VALUE,
      ]
    : isScratchDraft && canStartScratch
      ? [NO_PROJECT_VALUE]
      : activeProjectKey.length > 0
        ? [activeProjectKey]
        : EMPTY_STRING_LIST;

  // Pinning from a row keeps rows in place while the picker is open.
  const orderedKeys = useOrderWhileOpen(baseKeys, identityKey, hasPopupContent);

  const pickerSearch = hasPopupContent ? pickerQuery.trim().normalize("NFC") : "";
  const filteredKeys =
    !hasPopupContent || pickerSearch.length === 0
      ? orderedKeys
      : orderedKeys.filter((key) => {
          if (key === ADD_PROJECT_VALUE) return false;
          if (key === NO_PROJECT_VALUE) {
            return baseFilter.contains(noProjectLabel.normalize("NFC"), pickerSearch);
          }
          const entry = projectEntryByKey.get(key);
          return (
            entry !== undefined &&
            baseFilter.contains(entry.group.displayName.normalize("NFC"), pickerSearch)
          );
        });
  const labelForKey = (key: string) =>
    key === ADD_PROJECT_VALUE
      ? gt`Add project`
      : key === NO_PROJECT_VALUE
        ? noProjectLabel
        : (projectEntryByKey.get(key)?.group.displayName ?? key);
  const selectedKey =
    isScratchDraft && canStartScratch && orderedKeys.includes(NO_PROJECT_VALUE)
      ? NO_PROJECT_VALUE
      : activeProjectKey.length > 0 && orderedKeys.includes(activeProjectKey)
        ? activeProjectKey
        : null;
  const initialSelectedIndex =
    hasPopupContent && selectedKey !== null ? orderedKeys.indexOf(selectedKey) : -1;
  const pinShortcutLabel = hasPopupContent
    ? shortcutLabelForCommand(keybindings, "thread.pin")
    : null;

  const commitSelection = (key: string) => {
    setPickerOpen(false);
    setPickerQuery("");
    combobox.clearHighlight();
    if (key === ADD_PROJECT_VALUE) {
      onOpenAddProject();
      return;
    }
    if (key === NO_PROJECT_VALUE) {
      if (!isScratchDraft) onSelectNoProject();
      return;
    }
    const entry = projectEntryByKey.get(key);
    if (!entry || key === activeProjectKey) {
      return;
    }
    onSelectProject(readNewThreadProject(entry.targetProject));
  };

  const firstActionIndex = filteredKeys.findIndex(
    (key) => key === NO_PROJECT_VALUE || key === ADD_PROJECT_VALUE,
  );
  const canClearSelectedProject = !isScratchDraft && canStartScratch;
  const activeProjectGroup = !isScratchDraft
    ? (pickableGroups.find((group) => group.projectKey === activeProjectKey) ??
      (activeProjectRef
        ? pickableGroups.find((group) =>
            group.memberProjects.some(
              (member) =>
                member.environmentId === activeProjectRef.environmentId &&
                member.id === activeProjectRef.projectId,
            ),
          )
        : undefined) ??
      null)
    : null;
  const hasActiveCustomIcon =
    activeProjectGroup !== null &&
    (!hasDefaultProjectIcon(activeProjectGroup) ||
      activeProjectGroup.memberProjects.some((member) => !hasDefaultProjectIcon(member)));

  const listExtraData = {
    showProjectEnvironments,
    primaryEnvironmentId,
    environmentMachineById,
    pinShortcutLabel,
    pickableGroups,
    firstActionIndex,
  };

  return (
    <Combobox
      items={orderedKeys}
      filteredItems={filteredKeys}
      autoHighlight
      virtualized
      itemToStringLabel={labelForKey}
      open={pickerOpen}
      onItemHighlighted={(key, eventDetails) => {
        combobox.onItemHighlighted(pickerOpen, key, eventDetails);
      }}
      onOpenChange={(open) => {
        setPickerOpen(open);
        if (open) setPopupMounted(true);
        setPickerQuery("");
        if (!open) combobox.clearHighlight();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) setPopupMounted(false);
      }}
      value={selectedKey}
      onValueChange={(key) => {
        if (!key) return;
        commitSelection(key);
      }}
    >
      <span
        data-draft-project-chip=""
        data-clearable={canClearSelectedProject ? "true" : undefined}
        data-open={pickerOpen ? "true" : undefined}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <ComboboxTrigger
                render={
                  <ComposerControl
                    size="xs"
                    data-composer-context-control
                    className="pointer-events-auto min-w-0 max-w-full"
                  />
                }
                // A combobox is named only by attributes, never by the project name inside it.
                aria-label={triggerLabel}
                data-draft-project-trigger=""
              />
            }
          >
            <span
              data-draft-project-icon=""
              className="inline-flex size-3.5 shrink-0 items-center justify-center"
            >
              {hasActiveCustomIcon && activeProjectGroup ? (
                <ProjectFavicon
                  project={activeProjectGroup}
                  fallbackProjects={groupIconFallbacks(
                    activeProjectGroup.memberProjects,
                    activeProjectGroup,
                  )}
                  className="size-3.5 shrink-0"
                />
              ) : (
                <FolderIcon
                  aria-hidden="true"
                  strokeWidth={1.65}
                  className={isScratchDraft ? "size-3.5 shrink-0 opacity-65" : "size-3.5 shrink-0"}
                />
              )}
            </span>
            <ComposerContextLabel>
              <DraftProjectName value={triggerLabel} singleLine />
            </ComposerContextLabel>
          </TooltipTrigger>
          {resolvedProjectTitle && !isScratchDraft ? (
            <TooltipPopup side="top">
              <span className="inline-flex items-center gap-1.5">
                <span>{gt`Change Project`}</span>
                <span aria-hidden="true" className="opacity-50">
                  ·
                </span>
                <span dir={textDirection(resolvedProjectTitle)}>{resolvedProjectTitle}</span>
              </span>
            </TooltipPopup>
          ) : (
            <TooltipPopup side="top">{gt`Choose Project`}</TooltipPopup>
          )}
        </Tooltip>
        {canClearSelectedProject && !pickerOpen ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-draft-project-clear=""
                  aria-label={gt`Clear project`}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onSelectNoProject();
                  }}
                />
              }
            >
              <XIcon aria-hidden="true" strokeWidth={2.5} className="size-2.5" />
            </TooltipTrigger>
            <TooltipPopup side="top">{gt`Clear project`}</TooltipPopup>
          </Tooltip>
        ) : null}
      </span>
      <ComboboxPopup
        side="top"
        align="start"
        sideOffset={8}
        data-draft-project-popup=""
        className="w-68 overflow-hidden"
        render={<TooltipScrollDismissArea holdPositionOnExit />}
      >
        <ComboboxEmpty>
          <T>No matching projects.</T>
        </ComboboxEmpty>
        <VirtualizedComboboxList
          items={filteredKeys}
          controller={combobox}
          extraData={listExtraData}
          estimatedItemSize={34}
          initialSelectedIndex={initialSelectedIndex}
          searchQuery={pickerQuery}
          renderItem={(key, index) => {
            const label = labelForKey(key);
            const entry = projectEntryByKey.get(key);
            const showActionDivider = firstActionIndex > 0 && index === firstActionIndex;
            const item = (
              <ComboboxItem
                key={key}
                index={index}
                aria-posinset={index + 1}
                aria-setsize={filteredKeys.length}
                hideIndicator
                value={key}
              >
                {key === ADD_PROJECT_VALUE ? (
                  <FolderPlusIcon strokeWidth={1.65} className="size-4 shrink-0" />
                ) : key === NO_PROJECT_VALUE ? (
                  <FolderIcon
                    strokeWidth={1.65}
                    className="size-4 shrink-0 text-muted-foreground/70"
                  />
                ) : entry &&
                  (!hasDefaultProjectIcon(entry.group) ||
                    entry.group.memberProjects.some((member) => !hasDefaultProjectIcon(member))) ? (
                  <ProjectFavicon
                    project={entry.group}
                    fallbackProjects={groupIconFallbacks(entry.group.memberProjects, entry.group)}
                    className="size-4 shrink-0"
                    defer
                  />
                ) : (
                  <FolderIcon strokeWidth={1.65} className="size-4 shrink-0" />
                )}
                <SharedTooltipTrigger
                  render={<span className="min-w-0 flex-1 text-sm" />}
                  label={label}
                >
                  <DraftProjectName value={label} />
                </SharedTooltipTrigger>
                {entry && canPinProjectGroup(entry.group) ? (
                  <ProjectPinButton
                    name={entry.group.displayName}
                    pinned={entry.group.pinned}
                    shortcutLabel={pinShortcutLabel}
                    onToggle={() => toggleProjectGroupPin(entry.group)}
                  />
                ) : null}
                {entry && showProjectEnvironments ? (
                  <ProjectEnvironmentBadge
                    group={entry.group}
                    primaryEnvironmentId={primaryEnvironmentId}
                    machineByEnvironmentId={environmentMachineById}
                  />
                ) : null}
              </ComboboxItem>
            );
            if (!showActionDivider) return item;
            return (
              <div key={key} data-draft-project-divider="">
                {item}
              </div>
            );
          }}
        />
        <label data-draft-project-search="" className="block min-w-0 shrink-0 cursor-text">
          <ComboboxInput
            aria-label={gt`Search projects`}
            placeholder={gt`Search projects...`}
            value={pickerQuery}
            onChange={(event) => setPickerQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              const highlighted = combobox.getHighlightedKey();
              const group = highlighted ? projectEntryByKey.get(highlighted)?.group : undefined;
              if (group && canPinProjectGroup(group) && isProjectPinShortcut(event, keybindings)) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) toggleProjectGroupPin(group);
              }
            }}
            showTrigger={false}
            size="sm"
            unstyled
          />
        </label>
      </ComboboxPopup>
    </Combobox>
  );
}
